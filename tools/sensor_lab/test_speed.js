/**
 * 声速测量.html 端到端验收测试
 *
 * 三层验证：
 *   A. 静态一致性：页面内联的 SENSOR_ONSET / ECHO ALGO 两块必须与 tools/sensor_lab/ 下源文件逐字节相同
 *   B. 三个已知答案场景：单墙 10 m / 双墙房间 4.5 m 与 7.1 m（必须人认领，不许自动记账）/ 两距离作图求斜率
 *   C. 交互：认领文案、温度理论值、失败不清读数、清空、无运行时错误
 *
 * 物理基准（make_test_wavs.js 生成时按 v=343 m/s 算）：
 *   clap10m.wav    拍手 + 10.0 m 墙回波      Δt = 58.3 ms  → v = 2×10/0.0583 = 343
 *   clap_room.wav  4.5 m 墙 + 7.1 m 墙       Δt = 26.2 / 41.4 ms → 4.5 m 与 7.1 m 时都应是 343
 *
 * 运行：node tools/sensor_lab/test_speed.js
 * 前置：node tools/sensor_lab/make_test_wavs.js
 */
const puppeteer = require('puppeteer');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const WAV = '/tmp/sensor_lab_wav';
const PORT = 8139;
const PAGE = '声速测量.html';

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
  const echoSrc = fs.readFileSync(path.join(ROOT, 'tools/sensor_lab/echo_algo.js'), 'utf8');
  const pOn = blockOf(html, '/* ==== SENSOR_ONSET_BEGIN ==== */', '/* ==== SENSOR_ONSET_END ==== */');
  const pEc = blockOf(html, '/* ==== ECHO ALGO BEGIN ==== */', '/* ==== ECHO ALGO END ==== */');
  const rOn = blockOf(onsetSrc, '/* ==== SENSOR_ONSET_BEGIN ==== */', '/* ==== SENSOR_ONSET_END ==== */');
  const rEc = blockOf(echoSrc, '/* ==== ECHO ALGO BEGIN ==== */', '/* ==== ECHO ALGO END ==== */');
  check(!!pOn && pOn === rOn, '内联 onset 块与 onset.js 不一致');
  check(!!pEc && pEc === rEc, '内联 echo 块与 echo_algo.js 不一致');
  console.log(`   onset ${pOn && pOn.length} 字符 ${pOn === rOn ? '逐字节相同 ✓' : '✗'}／echo ${pEc && pEc.length} 字符 ${pEc === rEc ? '逐字节相同 ✓' : '✗'}`);
  check(/auth-check\.js\?build=2026/.test(html), '页面没带 auth-check build 版本号（会被边缘缓存判成 VIP）');
  check(/v = 2s/.test(html), '页面里没有 v=2s/Δt 的说明');
  check(/"声速测量\.html"/.test(fs.readFileSync(path.join(ROOT, 'auth-check.js'), 'utf8')), 'auth-check.js 白名单里没有 声速测量.html');
  check(/openLab\('声速测量\.html'\)/.test(fs.readFileSync(path.join(ROOT, 'experiments.html'), 'utf8')), 'experiments.html 里没有免费入口');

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
      const m = /[?&]w=([^&#]+)/.exec(location.search);
      const name = (m && m[1]) || 'clap10m.wav';
      const buf = await (await fetch('/wav/' + name)).arrayBuffer();
      const c = new AudioContext();
      const ab = await c.decodeAudioData(buf);
      const src = c.createBufferSource();
      src.buffer = ab; src.loop = true;
      const dest = c.createMediaStreamDestination();
      src.connect(dest);
      const sink = c.createGain(); sink.gain.value = 0;   // 不接这一下，Chrome 不拉音频图，流里全是静音
      src.connect(sink); sink.connect(c.destination);
      src.start();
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

  /** 只算真实数据行（占位行只有一个 td） */
  const rowsOf = () => page.evaluate(() => Array.from(document.querySelectorAll('#tblRows tbody tr')).map((tr) => {
    const c = tr.querySelectorAll('td');
    if (c.length < 4) return null;
    return {
      n: c[0].textContent.trim(), s: parseFloat(c[1].textContent), dt: parseFloat(c[2].textContent),
      v: parseInt(c[3].textContent, 10), diff: c[4].textContent.trim(),
    };
  }).filter(Boolean));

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

  async function open(wav, sVal) {
    await page.goto(`http://127.0.0.1:${PORT}/${encodeURIComponent(PAGE)}?w=${wav}`, { waitUntil: 'domcontentloaded' });
    await sleep(300);
    await page.evaluate((v) => { const i = document.getElementById('inpS'); i.value = String(v); i.dispatchEvent(new Event('input')); }, sVal);
    await sleep(120);
    await hit('#btnMic');
    await sleep(2000);
  }

  const picks = () => page.evaluate(() => Array.from(document.querySelectorAll('#pickList button.pick'))
    .map((b) => b.textContent.replace(/\s+/g, ' ').trim()));

  /** 等认领按钮出现（最多 8 s）：每收到一声拍手，页面就重建这个列表 */
  async function waitPick(want) {
    for (let i = 0; i < 80; i++) {
      const n = await picks();
      if (n.length >= (want || 1)) return n;
      await sleep(100);
    }
    return picks();
  }

  async function clickPick(i) {
    const box = await page.evaluate((k) => {
      const b = document.querySelectorAll('#pickList button.pick')[k];
      if (!b) return null;
      b.scrollIntoView({ block: 'center' });
      const r = b.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    }, i);
    if (!box) throw new Error('没有第 ' + i + ' 个认领按钮');
    await page.mouse.click(box.x, box.y);
    await sleep(450);
  }

  // ---------- B1. 单墙 10 m ----------
  console.log('\n=== B1. 单墙 10.0 m（clap10m.wav，s=10） ===');
  await open('clap10m.wav', 10);
  const p1 = await waitPick(1);
  const dbg1 = await page.evaluate(() => window.__speedLast || null);
  console.log(`   回波 ${dbg1 && dbg1.peaks} 个：${dbg1 && dbg1.dts ? dbg1.dts.map((d) => (d * 1000).toFixed(1)).join('/') + ' ms' : '--'}`);
  console.log('   认领按钮：' + p1.join('　'));
  check(p1.length === 1, '单墙应只出 1 个认领按钮，实际 ' + p1.length);
  check((await rowsOf()).length === 0, '没点确认就记账了');
  check(/确认是/.test(await txt(page, 'pickTitle')), '单回波时文案应是"确认"：' + (await txt(page, 'pickTitle')));
  await clickPick(0);
  const r1 = await rowsOf();
  const dt1 = await txt(page, 'dtNow'), v1 = await txt(page, 'vNow');
  console.log(`   读数：Δt ${dt1}　v ${v1}　表 ${r1.length} 行 ${JSON.stringify(r1[0] || null)}`);
  check(r1.length === 1, '应记 1 行，实际 ' + r1.length);
  check(Math.abs(parseFloat(dt1) - 58.3) <= 1.5, 'Δt ' + dt1 + '，应 58.3 ± 1.5 ms');
  check(Math.abs(parseInt(v1, 10) - 343) <= 15, 'v ' + v1 + '，应 343 ± 15 m/s（2×10/0.0583）');
  check(r1[0] && Math.abs(r1[0].dt - 58.3) <= 1.5, '表里 Δt ' + (r1[0] || {}).dt);
  check(r1[0] && Math.abs(r1[0].v - 343) <= 15, '表里 v ' + (r1[0] || {}).v);
  const th0 = await txt(page, 'vTheory');
  check(Math.abs(parseInt(th0, 10) - 343) <= 1, '20 ℃ 理论值 ' + th0 + '，应 343');
  await sleep(3000);                 // 跨过几个"可能失败"的拍手：失败不该把上一次读数擦掉
  check((await txt(page, 'dtNow')).indexOf('58') === 0, '后续失败的分析把读数擦了：' + (await txt(page, 'dtNow')));

  // ---------- B2. 双墙房间 ----------
  console.log('\n=== B2. 双墙房间 4.5 m + 7.1 m（clap_room.wav，s=4.5） ===');
  await open('clap_room.wav', 4.5);
  const p2 = await waitPick(2);
  console.log(`   认领按钮 ${p2.length} 个：` + p2.join('　'));
  check(p2.length >= 2, '双墙场景应出现 ≥2 个认领按钮，实际 ' + p2.length);
  check((await rowsOf()).length === 0, '没点确认就记账了');
  check(/不止一堵墙/.test(await txt(page, 'pickTitle')), '认领区没说明"房间不止一堵墙"');
  await clickPick(0);                // 第一个 = 4.5 m 那面墙
  const r2 = await rowsOf();
  console.log('   认领 4.5 m：' + JSON.stringify(r2[0] || null));
  check(r2.length === 1, '认领后应 1 行，实际 ' + r2.length);
  check(r2[0] && Math.abs(r2[0].v - 343) <= 20, 'v ' + (r2[0] || {}).v + '，应 343 ± 20（2×4.5/0.0262）');
  check(await page.evaluate(() => getComputedStyle(document.getElementById('pickWrap')).display === 'none'), '认领后没收起认领区');

  // ---------- B3. 第二个距离 → 斜率 ----------
  console.log('\n=== B3. 换个距离 7.1 m → 2s-Δt 直线斜率 ===');
  await page.evaluate(() => { const i = document.getElementById('inpS'); i.value = '7.1'; i.dispatchEvent(new Event('input')); });
  await sleep(1700);
  const p3 = await waitPick(1);
  console.log('   第二组认领按钮：' + p3.join('　'));
  const idx7 = await page.evaluate(() => {
    const bs = document.querySelectorAll('#pickList button.pick');
    let best = 0, bestDt = -1;
    bs.forEach((b, i) => { const m = /Δt\s*([\d.]+)\s*ms/.exec(b.textContent); if (m && parseFloat(m[1]) > bestDt) { bestDt = parseFloat(m[1]); best = i; } });
    return best;
  });
  check(parseFloat(p3[idx7].match(/Δt\s*([\d.]+)/)[1]) > 35, '7.1 m 的回波应在 41 ms 附近：' + p3[idx7]);
  await clickPick(idx7);
  const r3 = await rowsOf();
  const vFit = await txt(page, 'vFit');
  const dbg3 = await page.evaluate(() => window.__speed || null);
  console.log(`   表 ${JSON.stringify(r3)}`);
  console.log(`   斜率 vFit = ${vFit}（${dbg3 && dbg3.vFit.toFixed(1)}，rows=${dbg3 && dbg3.rows}）`);
  check(r3.length === 2, '应有 2 行，实际 ' + r3.length);
  check(r3[1] && Math.abs(r3[1].v - 343) <= 20, '第二行 v ' + (r3[1] || {}).v + '，应 343 ± 20（2×7.1/0.0414）');
  check(Math.abs(parseInt(vFit, 10) - 343) <= 20, '作图斜率 ' + vFit + '，应 343 ± 20（量纲错误会显示成 0）');
  check(r3.every((r) => /^([+\-]?\d+ m\/s)( ⚠ 认错了墙？)?$/.test(r.diff)), '差值列格式不对：' + r3.map((r) => r.diff).join('/'));
  check(r3.every((r) => !/认错了墙/.test(r.diff)), '343 m/s 的两次测量不该被判成认错墙：' + r3.map((r) => r.diff).join('/'));

  // ---------- B4. 温度 → 理论值 ----------
  console.log('\n=== B4. 温度 → 理论值 v ≈ 331.4 + 0.6T ===');
  for (const [t, want] of [[0, 331], [20, 343], [30, 349]]) {
    await page.evaluate((tv) => { const i = document.getElementById('inpT'); i.value = String(tv); i.dispatchEvent(new Event('input')); }, t);
    await sleep(150);
    const got = await txt(page, 'vTheory');
    console.log(`   ${t} ℃ → ${got}（应 ${want}）`);
    check(Math.abs(parseInt(got, 10) - want) <= 1, t + ' ℃ 理论值 ' + got + '，应 ' + want + '（0 ℃ 曾被 || 20 吃成 20 ℃）');
  }

  // ---------- B5. 清空 ----------
  console.log('\n=== B5. 清空 ===');
  await page.evaluate(() => document.getElementById('btnClear').scrollIntoView({ block: 'center' }));
  await sleep(120);
  await hit('#btnClear');
  await sleep(400);
  check((await rowsOf()).length === 0, '清空后还有行');
  check((await txt(page, 'vNow')).indexOf('--') === 0, '清空后大读数没复位：' + (await txt(page, 'vNow')));
  check((await txt(page, 'vFit')) === '--', '清空后斜率没复位：' + (await txt(page, 'vFit')));
  check((await txt(page, 'dtNow')).indexOf('--') === 0, '清空后 Δt 没复位');

  // ---------- C. 无报错 ----------
  console.log('\n=== C. 运行时错误 ===');
  check(errs.length === 0, '页面报错：' + errs.join(' / '));

  await page.screenshot({ path: '/tmp/speed_page.png', captureBeyondViewport: false }).catch(() => {});
  console.log(`\n=== 结果：${pass} 通过 / ${fail} 失败 ===`);
  await browser.close();
  srv.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试崩溃：', e); process.exit(1); });
