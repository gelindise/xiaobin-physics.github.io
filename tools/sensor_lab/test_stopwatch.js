/**
 * 声学秒表.html 端到端验收测试
 *
 * 假麦克风喂 claps_3.wav（0.50 / 1.20 / 2.00 s 三声拍手，间隔 700 / 800 ms），
 * 循环播放 —— 所以"任意两次相邻触发"的间隔只能是 700 / 800 / 1500 ms 三者之一。
 *
 * 运行：node tools/sensor_lab/test_stopwatch.js
 * 前置：node tools/sensor_lab/make_test_wavs.js
 */
const puppeteer = require('puppeteer');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const WAV = '/tmp/sensor_lab_wav';
const PORT = 8137;
const PAGE = '声学秒表.html';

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

async function hit(page, sel) {
  const box = await page.evaluate((s) => {
    const e = document.querySelector(s);
    if (!e) throw new Error('找不到元素 ' + s);
    e.scrollIntoView({ block: 'center' });
    const r = e.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }, sel);
  await page.mouse.click(box.x, box.y);
}
const txt = (page, id) => page.evaluate((i) => (document.getElementById(i) || {}).textContent.trim(), id);

async function waitFor(page, fn, timeout = 8000, step = 100) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const v = await page.evaluate(fn);
    if (v) return v;
    await sleep(step);
  }
  return null;
}

(async () => {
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
      const name = (m && m[1]) || 'claps_3.wav';
      const buf = await (await fetch('/wav/' + name)).arrayBuffer();
      const c = new AudioContext();
      const ab = await c.decodeAudioData(buf);
      const src = c.createBufferSource();
      src.buffer = ab; src.loop = true;
      const dest = c.createMediaStreamDestination();
      src.connect(dest);
      const sink = c.createGain(); sink.gain.value = 0;   // 不接 destination 就没声音进流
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
  page.on('pageerror', (e) => errs.push(e.message.slice(0, 180)));

  await page.goto(`http://127.0.0.1:${PORT}/${encodeURIComponent(PAGE)}?w=claps_3.wav`, { waitUntil: 'domcontentloaded' });
  await sleep(250);
  const hook = () => page.evaluate(() => window.__sw || null);

  // ---------- A. 单次计时：拍一下开始、再拍一下停 ----------
  console.log('=== A. 单次计时（两次触发间隔只能是 700 / 800 / 1500 ms） ===');
  await hit(page, '#btnMic');
  await sleep(2400);
  check(/已开/.test(await txt(page, 'micStatus')), '麦克风没开：' + (await txt(page, 'micStatus')));
  console.log('   设备：' + (await txt(page, 'devInfo')));
  const h0 = await hook();
  check(h0 && h0.micOn, '麦克风没起来');
  check(h0 && /ms\/采样/.test(await txt(page, 'devInfo')), '采样分辨率没显示');

  await hit(page, '#btnArm');
  await sleep(200);
  check((await hook()).armed, '点「开始」后没进入 armed 状态');

  const ran = await waitFor(page, () => window.__sw && window.__sw.running, 6000);
  check(!!ran, '等了 6 s 还没开始计时（第一声没被抓到）');
  const stopped = await waitFor(page, () => window.__sw && !window.__sw.running && window.__sw.lastIv !== null, 6000);
  check(!!stopped, '第二声没把秒表停下来');
  const hs = await hook();
  const iv = hs && hs.lastIv !== null ? hs.lastIv * 1000 : NaN;
  console.log('   测到间隔 ' + iv.toFixed(1) + ' ms（应落在 700/800/1500 之一）');
  const okIv = [700, 800, 1500].some((w) => Math.abs(iv - w) <= 25);
  check(okIv, '间隔 ' + iv.toFixed(1) + ' ms，不是 700/800/1500 之一');
  const bigT = await txt(page, 'bigT');
  console.log('   大数字：' + bigT + '　状态：' + (await txt(page, 'stA')));
  check(Math.abs(parseFloat(bigT) * 1000 - iv) < 1.5, '大数字 ' + bigT + ' 与间隔 ' + iv.toFixed(1) + ' ms 不一致');
  await page.screenshot({ path: '/tmp/sw_single.png', captureBeyondViewport: false });
  console.log('   截图 /tmp/sw_single.png');

  // ---------- B. 连续触发：每一段间隔都要对上 ----------
  console.log('\n=== B. 连续触发 ===');
  await hit(page, '#tabB');
  await sleep(200);
  check((await hook()).mode === 'multi', '没切到连续模式');
  await hit(page, '#btnResetB');
  await sleep(5200);
  const h1 = await hook();
  console.log('   触发 ' + (h1.count) + ' 次，时刻 ' + h1.times.map((t) => (t * 1000).toFixed(0)).join(' / '));
  check(h1.count >= 4, '5 秒内只触发 ' + h1.count + ' 次，应 ≥ 4（3 声/3 秒 + 余量）');
  const diffs = [];
  for (let i = 1; i < h1.times.length; i++) diffs.push(+((h1.times[i] - h1.times[i - 1]) * 1000).toFixed(1));
  console.log('   间隔：' + diffs.join(' / '));
  check(diffs.every((d) => [700, 800, 1500].some((w) => Math.abs(d - w) <= 6)), '有间隔对不上真值：' + diffs.join('/'));
  const rows = await page.evaluate(() => document.querySelectorAll('#tblIv tbody tr').length);
  check(rows === h1.count, '表格行数 ' + rows + ' 与触发次数 ' + h1.count + ' 不一致');
  console.log('   最近间隔 / 平均：' + (await txt(page, 'nLast')) + ' / ' + (await txt(page, 'nAvg')));
  await page.screenshot({ path: '/tmp/sw_multi.png', captureBeyondViewport: false });
  console.log('   截图 /tmp/sw_multi.png');

  // ---------- C. 去抖参数真的传进算法 ----------
  console.log('\n=== C. 最小间隔 / 灵敏度 ===');
  await page.select('#selGap', '60');
  await sleep(300);
  let h2 = await hook();
  console.log('   最小间隔 → ' + h2.gap + ' ms');
  check(h2.gap === 60, '最小间隔没传给检测器：' + h2.gap);
  await page.select('#selGate', '0.02');
  await sleep(300);
  h2 = await hook();
  console.log('   灵敏度门限 → ' + h2.gate);
  check(Math.abs(h2.gate - 0.02) < 1e-6, '灵敏度没传给检测器：' + h2.gate);
  await page.select('#selGap', '120');
  await page.select('#selGate', '0.006');
  await sleep(300);

  // ---------- D. 反应大挑战 ----------
  console.log('\n=== D. 反应大挑战 ===');
  await hit(page, '#btnReact');
  const beeped = await waitFor(page, () => document.getElementById('btnReact').textContent.includes('听到了'), 6000);
  check(!!beeped, '6 s 内没有"D 嘀"一声（按钮没变"我听到了"）');
  if (beeped) {
    await hit(page, '#btnReact');
    await sleep(300);
    const rv = await txt(page, 'rVal'), rn = await txt(page, 'rNote');
    const rms = parseFloat(rv);
    console.log('   反应 ' + rv + '　' + rn.slice(0, 60));
    check(rms > 0 && rms < 3000, '反应时间读数不合理：' + rv);
  }

  // ---------- E. 页面内联算法必须与 tools/sensor_lab/onset.js 逐字节一致 ----------
  console.log('\n=== E. 内联算法一致性 ===');
  const mod = fs.readFileSync(path.join(__dirname, 'onset.js'), 'utf8');
  const block = mod.match(/\/\* ==== SENSOR_ONSET_BEGIN ==== \*\/[\s\S]*?\/\* ==== SENSOR_ONSET_END ==== \*\//)[0];
  const html = fs.readFileSync(path.join(ROOT, PAGE), 'utf8');
  console.log('   模块 ' + block.length + ' 字节；页面里' + (html.includes(block) ? '逐字节一致 ✓' : '不一致 ✗'));
  check(html.includes(block), '页面里的 onset 算法与 onset.js 不一致（改了一边忘了另一边）');

  if (errs.length) console.log('\n   ⚠ 页面报错：' + errs.join(' | '));
  check(errs.length === 0, '页面有 ' + errs.length + ' 处 JS 报错');

  await browser.close();
  srv.close();
  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试崩溃：', e.message); process.exit(2); });
