/**
 * 回声测距实测台.html 端到端验收测试
 *
 * 与 test_dashboard.js 同一套思路：
 * 1) 页面脚本执行前，把 getUserMedia 换成「播放已知 WAV → MediaStreamDestination」
 * 2) 拦截站点公共脚本（auth-check / protect / supabase / script），避免 VIP 跳转和站外请求
 * 3) 用真实鼠标点击（el.click() 不给用户手势，AudioContext 起不来）
 *
 * 运行：node tools/sensor_lab/test_echo.js
 * 前置：node tools/sensor_lab/make_test_wavs.js
 */
const puppeteer = require('puppeteer');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const WAV = '/tmp/sensor_lab_wav';
const PORT = 8129;
const PAGE = '回声测距实测台.html';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.wav': 'audio/wav', '.svg': 'image/svg+xml' };
const BLOCKED = /(auth-check|protect|supabase|script)\.js/;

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

(async () => {
  const srv = serve();
  const browser = await puppeteer.launch({
    headless: 'shell',           // 本机 new-headless 不出帧（rAF 不触发、截图超时）
    protocolTimeout: 30000,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 980, height: 1400 });

  await page.evaluateOnNewDocument(() => {
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    window.cancelAnimationFrame = (id) => clearTimeout(id);
    navigator.mediaDevices = navigator.mediaDevices || {};
    navigator.mediaDevices.getUserMedia = async () => {
      const buf = await (await fetch('/wav/clap10m.wav')).arrayBuffer();
      const c = new AudioContext();
      const ab = await c.decodeAudioData(buf);
      const src = c.createBufferSource();
      src.buffer = ab; src.loop = true;
      const dest = c.createMediaStreamDestination();
      src.connect(dest); src.start();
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
  page.on('pageerror', (e) => errs.push(e.message.slice(0, 140)));

  let pass = 0, fail = 0;
  const check = (b, what) => { if (b) pass++; else { fail++; if (what) console.log('   ❌ ' + what); } };

  console.log('=== 回声测距实测台：10.00 m 真值（Δt 58.31 ms） ===');
  await page.goto(`http://127.0.0.1:${PORT}/${encodeURIComponent(PAGE)}`, { waitUntil: 'domcontentloaded' });

  await hit(page, '#btnMic');
  await sleep(900);
  console.log('   麦克风：' + (await txt(page, 'micStatus')));

  await hit(page, '#btnCal');
  await sleep(1800);
  const hintAfterCal = await txt(page, 'echoHint');
  console.log('   校准：' + hintAfterCal.replace(/\s+/g, ' ').slice(0, 60));

  const t0 = Date.now();
  await hit(page, '#btnEcho');
  await sleep(4200);           // 倒计时 4×560 + 听 900 + 收尾
  const dist = await txt(page, 'eDist');
  const dt = await txt(page, 'eDt');
  const db = await txt(page, 'eDb');
  const conf = await txt(page, 'eConf');
  console.log(`   结果（${Date.now() - t0} ms）：距离 ${dist}　Δt ${dt}　回波 ${db}　可信度 ${conf}`);

  const d = parseFloat(dist), t = parseFloat(dt);
  check(Math.abs(d - 10) <= 0.2, '距离 ' + d + ' m，应 10.00 ± 0.20');
  check(Math.abs(t - 58.3) <= 1.2, 'Δt ' + t + ' ms，应 58.3 ± 1.2');
  check(Math.abs(parseFloat(db) + 18) <= 4, '回波 ' + db + '，应约 -18 dB');
  check(/高|中/.test(conf), '可信度 ' + conf);

  // 记三笔 → 统计行
  await page.evaluate(() => { document.getElementById('recLabel').value = '走廊尽头'; });
  await hit(page, '#btnRec');
  await sleep(300);
  await hit(page, '#btnRec');
  await sleep(300);
  await hit(page, '#btnRec');
  await sleep(400);
  const rows = await page.evaluate(() => document.querySelectorAll('#tblRec tbody tr').length);
  const stat = await txt(page, 'statLine');
  console.log(`   记录表：${rows} 行　统计：${stat}`);
  check(rows === 3, '记录表行数 ' + rows + '，应 3');
  check(/平均/.test(stat), '统计行没出来：' + stat);

  // 回放按钮可用
  const playOk = await page.evaluate(() => !document.getElementById('btnPlay').disabled);
  check(playOk, '回放按钮没启用');

  // 截图
  try { await page.screenshot({ path: '/tmp/echo_page.png', captureBeyondViewport: false }); console.log('   截图 ok'); }
  catch (e) { console.log('   截图失败：' + e.message.slice(0, 40)); }

  if (errs.length) console.log('   ⚠ 页面报错：' + errs.join(' | '));
  await browser.close();
  srv.close();
  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试崩溃：', e.message); process.exit(2); });
