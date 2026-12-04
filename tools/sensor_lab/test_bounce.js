/**
 * 弹跳球能量损失.html 端到端验收测试（VIP 页）
 *
 * 三层验证：
 *   A. 静态：内联 SENSOR_ONSET 与 onset.js 逐字节相同；带 build 版本号；不在免费白名单；目录里是 lock 卡
 *   B. 已知答案：bounce_1m.wav = h₀ 1 m、e 0.80 的一串 8 次撞击
 *        间隔应为 722.8 / 578.2 / 462.6 / 370.1 / 296.1 / 236.8 / 189.5 ms
 *        页面应算出 e ≈ 0.800、每次剩 64%、h₁ ≈ 0.64 m
 *   C. 清空复位、无运行时错误
 *
 * 关键测试技巧：假麦克风把"当前播放到循环的第几秒"暴露成 window.__fake.phase()，
 * 测试先等到静音段（阶段 < 1.6 s）再点"准备好了"，这样每次都能收到完整的一串撞击 ——
 * 否则点在撞击序列中间，只会收到后半串（页面没错，是测试取景不对）。
 *
 * 运行：node tools/sensor_lab/test_bounce.js
 * 前置：node tools/sensor_lab/make_test_wavs.js
 */
const puppeteer = require('puppeteer');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const WAV = '/tmp/sensor_lab_wav';
const PORT = 8147;
const PAGE = '弹跳球能量损失.html';
const EXPECT_DTS = [722.8, 578.2, 462.6, 370.1, 296.1, 236.8, 189.5];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.wav': 'audio/wav', '.svg': 'image/svg+xml' };
const BLOCKED = /(auth-check|protect|supabase|script)\.js/;

let pass = 0, fail = 0;
const check = (b, what) => { if (b) pass++; else { fail++; if (what) console.log('   ❌ ' + what); } };

function serve() {
  return http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    const file = url.startsWith('/wav/') ? path.join(WAV, url.slice(5)) : path.join(ROOT, url);
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end('404'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    });
  }).listen(PORT);
}

const txt = (page, id) => page.evaluate((i) => (document.getElementById(i) || {}).textContent.trim(), id);
const blockOf = (src, b, e) => { const i = src.indexOf(b), j = src.indexOf(e); return (i < 0 || j < 0) ? null : src.slice(i, j + e.length); };

(async () => {
  // ---------- A. 静态 ----------
  console.log('=== A. 静态检查 ===');
  const html = fs.readFileSync(path.join(ROOT, PAGE), 'utf8');
  const onsetSrc = fs.readFileSync(path.join(ROOT, 'tools/sensor_lab/onset.js'), 'utf8');
  const pOn = blockOf(html, '/* ==== SENSOR_ONSET_BEGIN ==== */', '/* ==== SENSOR_ONSET_END ==== */');
  const rOn = blockOf(onsetSrc, '/* ==== SENSOR_ONSET_BEGIN ==== */', '/* ==== SENSOR_ONSET_END ==== */');
  check(!!pOn && pOn === rOn, '内联 onset 块与 onset.js 不一致');
  console.log(`   onset ${pOn && pOn.length} 字符 ${pOn === rOn ? '逐字节相同 ✓' : '✗'}`);
  check(/auth-check\.js\?build=2026/.test(html), '页面没带 auth-check build 版本号');
  check(/g·Δt² \/ 8/.test(html) || /g·Δt²/.test(html), '页面里没有 h = g·Δt²/8');
  const auth = fs.readFileSync(path.join(ROOT, 'auth-check.js'), 'utf8');
  const freeList = (auth.match(/FREE_EXPERIMENTS\s*=\s*\[([\s\S]*?)\]/) || [])[1] || '';
  check(!/弹跳球能量损失/.test(freeList), 'VIP 页不该进免费白名单');
  check(/class="card lock" onclick="checkVip\('弹跳球能量损失\.html'\)/.test(
    fs.readFileSync(path.join(ROOT, 'experiments.html'), 'utf8')), '目录里应是 lock + checkVip');

  const srv = serve();
  const browser = await puppeteer.launch({
    headless: 'shell',
    protocolTimeout: 40000,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 980, height: 1500 });

  await page.evaluateOnNewDocument(() => {
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    window.cancelAnimationFrame = (id) => clearTimeout(id);
    navigator.mediaDevices = navigator.mediaDevices || {};
    navigator.mediaDevices.getUserMedia = async () => {
      const buf = await (await fetch('/wav/bounce_1m.wav')).arrayBuffer();
      const c = new AudioContext();
      const ab = await c.decodeAudioData(buf);
      const src = c.createBufferSource();
      src.buffer = ab; src.loop = true;
      const dest = c.createMediaStreamDestination();
      src.connect(dest);
      const sink = c.createGain(); sink.gain.value = 0;   // 不接这一下，Chrome 不拉音频图，流里全是静音
      src.connect(sink); sink.connect(c.destination);
      const t0 = c.currentTime;
      src.start();
      // 把"当前播到循环的第几秒"暴露出去，测试才能卡在静音段点开始
      window.__fake = { phase: () => (((c.currentTime - t0) % ab.duration) + ab.duration) % ab.duration, dur: ab.duration };
      return dest.stream;
    };
  });

  await page.setRequestInterception(true);
  page.on('request', (r) => {
    const u = r.url();
    if (BLOCKED.test(u)) return r.respond({ status: 200, contentType: 'text/javascript', body: '/* blocked in test */' });
    if (u.startsWith('http://127.0.0.1')) return r.continue();
    return r.abort();
  });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message.slice(0, 160)));

  async function hit(sel) {
    const box = await page.evaluate((s) => {
      const e = document.querySelector(s);
      if (!e) throw new Error('找不到元素 ' + s);
      e.scrollIntoView({ block: 'center' });
      const r = e.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    }, sel);
    await page.mouse.click(box.x, box.y);
  }
  const rowsOf = () => page.evaluate(() => Array.from(document.querySelectorAll('#tblRows tbody tr')).map((tr) => {
    const c = tr.querySelectorAll('td');
    if (c.length < 4) return null;
    return { n: c[0].textContent.trim(), dt: parseFloat(c[1].textContent), h: parseFloat(c[2].textContent) };
  }).filter(Boolean));

  // ---------- B. 完整一串 ----------
  console.log('\n=== B. bounce_1m.wav（h₀=1 m, e=0.80, 8 次撞击） ===');
  await page.goto(`http://127.0.0.1:${PORT}/${encodeURIComponent(PAGE)}`, { waitUntil: 'domcontentloaded' });
  await sleep(350);
  await page.evaluate(() => { const i = document.getElementById('inpH'); i.value = '1'; i.dispatchEvent(new Event('input')); });
  await hit('#btnMic');
  await sleep(1200);

  // 等静音段（撞击在循环 2.2 s 起）再点开始
  let phase = 9;
  for (let i = 0; i < 200; i++) {
    phase = await page.evaluate(() => (window.__fake ? window.__fake.phase() : 9));
    if (phase > 0.2 && phase < 1.6) break;
    await sleep(50);
  }
  console.log('   点开始时循环相位 ' + phase.toFixed(2) + ' s（静音段）');
  check(phase > 0.2 && phase < 1.6, '没卡到静音段：' + phase);

  await hit('#btnArm');
  let dbg = null;
  for (let i = 0; i < 100; i++) {
    dbg = await page.evaluate(() => window.__bounce || null);
    if (dbg && dbg.n > 0) break;
    await sleep(120);
  }
  const nHits = await txt(page, 'nHits');
  console.log(`   撞击 ${nHits}　${dbg && dbg.hs ? '间隔(ms) ' + dbg.dts.map((d) => (d * 1000).toFixed(0)).join('/') : ''}`);
  check(nHits.indexOf('8') === 0, '应听清 8 次撞击，实际 ' + nHits);
  check(dbg && dbg.dts && dbg.dts.length === 7, '应有 7 个间隔，实际 ' + (dbg && dbg.dts && dbg.dts.length));
  if (dbg && dbg.dts) {
    const ok = dbg.dts.every((d, i) => Math.abs(d * 1000 - EXPECT_DTS[i]) <= 8);
    console.log('   间隔误差(ms) ' + dbg.dts.map((d, i) => (d * 1000 - EXPECT_DTS[i]).toFixed(1)).join('/'));
    check(ok, '间隔与真值差超过 8 ms');
  }
  const e = await txt(page, 'eVal'), e2 = await txt(page, 'e2Val'), h1 = await txt(page, 'h1Val'), loss = await txt(page, 'lossVal');
  console.log(`   读数：e ${e}　e² ${e2}　h₁ ${h1}　第一次丢掉 ${loss}`);
  check(Math.abs(parseFloat(e) - 0.80) <= 0.02, 'e ' + e + '，应 0.800 ± 0.020');
  check(e2.indexOf('64') === 0, 'e² 应显示 64%，实际 ' + e2);
  check(Math.abs(parseFloat(h1) - 0.64) <= 0.03, 'h₁ ' + h1 + '，应 0.64 ± 0.03 m（g·0.7228²/8）');
  check(loss.indexOf('36') === 0, '第一次丢掉应 36%，实际 ' + loss);

  const rr = await rowsOf();
  console.log('   表格 ' + rr.length + ' 行：' + rr.map((r) => r.h.toFixed(2) + 'm/' + r.dt + 'ms').join('　'));
  check(rr.length === 7, '表格应 7 行，实际 ' + rr.length);
  check(rr.every((r, i) => Math.abs(r.dt - EXPECT_DTS[i]) <= 8), '表格 Δt 与真值差超过 8 ms');
  check(rr.every((r, i) => Math.abs(r.h - 9.8 * Math.pow(r.dt / 1000, 2) / 8) < 0.02), '表格高度不符合 h = gΔt²/8');
  check(rr[0].h < 1 && rr[rr.length - 1].h < rr[0].h, '高度应一路变矮：' + rr.map((r) => r.h).join('/'));
  // 等比：相邻高度比应恒为 e²（用全精度 hs 算 —— 表格里的 0.07/0.04 是四舍五入过的，
  // 拿显示值相除会得到 0.57，看起来像"不等比"，其实是显示精度不够）
  const hsFull = (dbg && dbg.hs) || [];
  const ratios = hsFull.slice(1).map((h, i) => h / hsFull[i]);
  console.log('   相邻高度比 ' + ratios.map((x) => x.toFixed(2)).join('/') + '（应都 ≈0.64）');
  check(ratios.every((x) => Math.abs(x - 0.64) <= 0.06), '相邻高度比不是常数 0.64：' + ratios.map((x) => x.toFixed(2)).join('/'));

  await page.screenshot({ path: '/tmp/bounce_page.png', captureBeyondViewport: false }).catch(() => {});

  // ---------- C. 清空 ----------
  console.log('\n=== C. 清空 ===');
  await page.evaluate(() => document.getElementById('btnClear').scrollIntoView({ block: 'center' }));
  await sleep(150);
  await hit('#btnClear');
  await sleep(400);
  check((await rowsOf()).length === 0, '清空后还有表格行');
  check((await txt(page, 'eVal')) === '--', '清空后 e 没复位：' + (await txt(page, 'eVal')));
  check((await txt(page, 'nHits')).indexOf('--') === 0, '清空后撞击次数没复位');

  // ---------- D. 无报错 ----------
  console.log('\n=== D. 运行时错误 ===');
  check(errs.length === 0, '页面报错：' + errs.join(' / '));

  console.log(`\n=== 结果：${pass} 通过 / ${fail} 失败 ===`);
  await browser.close();
  srv.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试崩溃：', e); process.exit(1); });
