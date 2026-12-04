/**
 * 自由落体测重力加速度.html 端到端验收测试（VIP 页）
 *
 * 三层验证：
 *   A. 静态：内联 SENSOR_ONSET 与 onset.js 逐字节相同；页面带 build 版本号；**不在免费白名单里**；目录里是 lock 卡
 *   B. 已知答案：drops_3.wav 里内置了 0.20 s 松手延迟与 0.5/1.0/1.5 m 三个高度
 *        单点法 g = 2h/t² 应该算出 3.7 / 4.7 / 5.3（全偏低，这就是本页要讲的事）
 *        √h–t 回归应该同时还原 g ≈ 9.80 与 δ ≈ 0.200 s
 *   C. 交互：撤销、清空、灵敏度切换、状态机复位
 *
 * 运行：node tools/sensor_lab/test_fall.js
 * 前置：node tools/sensor_lab/make_test_wavs.js
 */
const puppeteer = require('puppeteer');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const WAV = '/tmp/sensor_lab_wav';
const PORT = 8143;
const PAGE = '自由落体测重力加速度.html';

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
  check(/auth-check\.js\?build=2026/.test(html), '页面没带 auth-check build 版本号（会被边缘缓存判成 VIP）');

  const auth = fs.readFileSync(path.join(ROOT, 'auth-check.js'), 'utf8');
  const freeList = (auth.match(/FREE_EXPERIMENTS\s*=\s*\[([\s\S]*?)\]/) || [])[1] || '';
  check(!/自由落体测重力加速度/.test(freeList), 'VIP 页不该出现在免费白名单里');
  const expHtml = fs.readFileSync(path.join(ROOT, 'experiments.html'), 'utf8');
  check(/class="card lock" onclick="checkVip\('自由落体测重力加速度\.html'\)/.test(expHtml), '目录里应是 lock + checkVip 的 VIP 卡');
  check(/g = 2k²/.test(html), '页面里没有 g = 2k² 的推导结论');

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
      const buf = await (await fetch('/wav/drops_3.wav')).arrayBuffer();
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

  const rowsOf = () => page.evaluate(() => Array.from(document.querySelectorAll('#tblRows tbody tr')).map((tr) => {
    const c = tr.querySelectorAll('td');
    if (c.length < 4) return null;
    return { n: c[0].textContent.trim(), h: parseFloat(c[1].textContent), t: parseFloat(c[2].textContent), g: parseFloat(c[3].textContent) };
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
  const setH = (v) => page.evaluate((x) => { const i = document.getElementById('inpH'); i.value = String(x); i.dispatchEvent(new Event('input')); }, v);
  /** 等第 n 行出现（最多 12 s：三组一循环 7.4 s） */
  async function waitRow(n) {
    for (let i = 0; i < 140; i++) {
      if ((await rowsOf()).length >= n) return rowsOf();
      await sleep(100);
    }
    return rowsOf();
  }

  // ---------- B. 三组已知答案 ----------
  console.log('\n=== B. drops_3.wav（内置 δ = 0.20 s，h = 0.5 / 1.0 / 1.5 m） ===');
  await page.goto(`http://127.0.0.1:${PORT}/${encodeURIComponent(PAGE)}`, { waitUntil: 'domcontentloaded' });
  await sleep(300);
  await setH(0.5);
  await hit('#btnMic');
  await sleep(1200);

  const r1 = await waitRow(1);
  console.log(`   第 1 组：${JSON.stringify(r1[0] || null)}（应 t ≈ 0.520 s、单点 g ≈ 3.7）`);
  check(r1.length === 1, '应记 1 组，实际 ' + r1.length);
  check(r1[0] && Math.abs(r1[0].t - 0.520) <= 0.02, 't ' + (r1[0] || {}).t + '，应 0.520 ± 0.020 s');
  check(r1[0] && Math.abs(r1[0].g - 3.7) <= 0.5, '单点 g ' + (r1[0] || {}).g + '，应 3.7 ± 0.5（2×0.5/0.52²）');
  await setH(1.0);

  const r2 = await waitRow(2);
  console.log(`   第 2 组：${JSON.stringify(r2[1] || null)}（应 t ≈ 0.652 s、单点 g ≈ 4.7）`);
  check(r2.length === 2, '应记 2 组，实际 ' + r2.length);
  check(r2[1] && Math.abs(r2[1].t - 0.652) <= 0.02, 't ' + (r2[1] || {}).t + '，应 0.652 ± 0.020 s');
  check(r2[1] && Math.abs(r2[1].g - 4.7) <= 0.5, '单点 g ' + (r2[1] || {}).g + '，应 4.7 ± 0.5');
  check(r2[1] && r2[1].h === 1, '第 2 组高度 ' + (r2[1] || {}).h + '，应 1');
  await setH(1.5);

  const r3 = await waitRow(3);
  console.log(`   第 3 组：${JSON.stringify(r3[2] || null)}（应 t ≈ 0.753 s、单点 g ≈ 5.3）`);
  check(r3.length === 3, '应记 3 组，实际 ' + r3.length);
  check(r3[2] && Math.abs(r3[2].t - 0.753) <= 0.02, 't ' + (r3[2] || {}).t + '，应 0.753 ± 0.020 s');
  check(r3[2] && Math.abs(r3[2].g - 5.3) <= 0.5, '单点 g ' + (r3[2] || {}).g + '，应 5.3 ± 0.5');
  check(r3.every((r) => r.g < 9.8), '单点法应该每一组都偏低（这就是要讲的事）：' + r3.map((r) => r.g).join('/'));

  const dbg = await page.evaluate(() => window.__fall || null);
  const gFit = await txt(page, 'gFit'), delta = await txt(page, 'delta'), nR = await txt(page, 'nRows');
  console.log(`   回归：gFit = ${gFit}　δ = ${delta}　不同高度 ${nR} 个（${dbg && dbg.gFit && dbg.gFit.toFixed(2)} / ${dbg && dbg.delta && dbg.delta.toFixed(3)}）`);
  check(Math.abs(parseFloat(gFit) - 9.80) <= 0.25, '√h–t 回归 g ' + gFit + '，应 9.80 ± 0.25');
  check(Math.abs(parseFloat(delta) - 0.200) <= 0.05, 'δ ' + delta + '，应 0.200 ± 0.050 s');
  check(nR === '3', '不同高度数 ' + nR + '，应 3');
  check(dbg && dbg.state === 'wait', '一组结束后状态机没复位：' + (dbg && dbg.state));

  await page.screenshot({ path: '/tmp/fall_page.png', captureBeyondViewport: false }).catch(() => {});

  // ---------- C. 交互 ----------
  console.log('\n=== C. 撤销 / 清空 / 灵敏度 ===');
  await page.evaluate(() => document.getElementById('btnUndo').scrollIntoView({ block: 'center' }));
  await sleep(150);
  await hit('#btnUndo');
  await sleep(400);
  const r4 = await rowsOf();
  console.log('   撤销后剩 ' + r4.length + ' 组，gFit = ' + (await txt(page, 'gFit')));
  check(r4.length === 2, '撤销后应剩 2 组，实际 ' + r4.length);
  check(await page.evaluate(() => /2/.test(document.getElementById('nRows').textContent)), '撤销后"不同高度"没跟着减');
  // 数据是完美的（同一个 δ），两组也能精确定出一条直线 —— 所以撤掉一组后 g 仍在 9.8 附近
  const gAfterUndo = parseFloat(await txt(page, 'gFit'));
  console.log('   撤销后两组重算 g = ' + gAfterUndo);
  check(Math.abs(gAfterUndo - 9.80) <= 0.25, '撤销后两组重算 g ' + gAfterUndo + '，应仍在 9.80 ± 0.25');

  await page.evaluate(() => document.getElementById('btnClear').scrollIntoView({ block: 'center' }));
  await sleep(150);
  await hit('#btnClear');
  await sleep(400);
  check((await rowsOf()).length === 0, '清空后还有数据');
  check((await txt(page, 'gFit')) === '--', '清空后 gFit 没复位：' + (await txt(page, 'gFit')));
  check((await txt(page, 'tNow')).indexOf('--') === 0, '清空后下落时间没复位');

  const gateOk = await page.evaluate(() => {
    const s = document.getElementById('selGate');
    s.value = '0.02'; s.dispatchEvent(new Event('change'));
    return s.value === '0.02';
  });
  check(gateOk, '灵敏度下拉改不动');

  // ---------- D. 无报错 ----------
  console.log('\n=== D. 运行时错误 ===');
  check(errs.length === 0, '页面报错：' + errs.join(' / '));

  console.log(`\n=== 结果：${pass} 通过 / ${fail} 失败 ===`);
  await browser.close();
  srv.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试崩溃：', e); process.exit(1); });
