/**
 * 声音测量仪表盘.html 端到端验收测试
 *
 * 做法：不用 Chrome 的假麦克风设备（不可靠、会静音），
 * 而是在页面脚本执行前用 evaluateOnNewDocument 把
 * navigator.mediaDevices.getUserMedia 替换成「播放已知 WAV + MediaStreamDestination」，
 * 得到一条真实可读的 MediaStream，喂给页面自己的采集链路。
 *
 * 运行：node tools/sensor_lab/test_dashboard.js
 * 前置：node tools/sensor_lab/make_test_wavs.js   （生成 /tmp/sensor_lab_wav/*.wav）
 */
const puppeteer = require('puppeteer');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const WAV = '/tmp/sensor_lab_wav';
const PORT = 8127;
const SHOT = '/tmp';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.wav': 'audio/wav', '.svg': 'image/svg+xml' };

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

/** 真实鼠标点击（page.click 在长页面上会卡住，用坐标点） */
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

const txt = (page, id) => page.evaluate((i) => (document.getElementById(i) || {}).textContent, id);

async function open(page, wavName) {
  // 本机 Chrome 不出帧（rAF 一次都不触发、截图超时），用定时器垫片让页面的动画循环跑起来
  await page.evaluateOnNewDocument(() => {
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    window.cancelAnimationFrame = (id) => clearTimeout(id);
  });
  await page.evaluateOnNewDocument((wav) => {
    if (!navigator.mediaDevices) navigator.mediaDevices = {};
    navigator.mediaDevices.getUserMedia = async () => {
      const buf = await (await fetch('/wav/' + wav)).arrayBuffer();
      const c = new (window.AudioContext || window.webkitAudioContext)();
      const ab = await c.decodeAudioData(buf);
      const src = c.createBufferSource();
      src.buffer = ab; src.loop = true;
      const dest = c.createMediaStreamDestination();
      src.connect(dest); src.start();
      window.__fixtureCtx = c; window.__fixtureSrc = src;
      return dest.stream;
    };
    navigator.mediaDevices.enumerateDevices = async () => [];
  }, wavName);

  await page.setViewport({ width: 980, height: 1400 });
  await page.setRequestInterception(true);
  page.on('request', (r) => (r.url().startsWith('http://127.0.0.1') ? r.continue() : r.abort()));
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message.slice(0, 120)));
  await page.goto(`http://127.0.0.1:${PORT}/${encodeURIComponent('声音测量仪表盘.html')}?trial=1`, { waitUntil: 'domcontentloaded' });
  await hit(page, '#btnMic');
  return errs;
}

async function shot(page, name) {
  try { await page.screenshot({ path: path.join(SHOT, name), captureBeyondViewport: false }); return true; }
  catch (e) { console.log('   （截图失败：' + e.message.slice(0, 40) + '）'); return false; }
}

(async () => {
  const srv = serve();
  const browser = await puppeteer.launch({
    headless: 'shell',            // 本机 new-headless 不出帧，改用旧无头内核（截图可用）
    protocolTimeout: 25000,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  });

  let pass = 0, fail = 0;
  const check = (b, what) => { if (b) pass++; else { fail++; if (what) console.log('   ❌ ' + what); } };

  // ---------- ① 440 Hz 纯音：声级 + 主频 ----------
  console.log('=== ① 440 Hz 纯音：声级应 ≈ -12 dBFS，YIN 与 FFT 都该是 440，音名 A4 ===');
  {
    const page = await browser.newPage();
    const errs = await open(page, 'tone440.wav');
    await sleep(1600);
    const dbfs = parseFloat(await txt(page, 'lvFs'));
    const now = parseFloat(await txt(page, 'lvNow'));
    const maxv = parseFloat(await txt(page, 'lvMax'));
    const dba = parseFloat(await txt(page, 'lvA'));
    console.log(`   声级：瞬时 ${now} dB  峰值 ${maxv} dB  dB(A) ${dba}  dBFS ${dbfs}`);
    check(dbfs > -22 && dbfs < -6, 'dBFS 不在 -22…-6 之间，说明采集幅度不对: ' + dbfs);
    check(now > 60, '瞬时读数为 ' + now + '，100 偏移下应明显大于 60');
    check(maxv >= now - 0.5, '最大值小于瞬时值');
    // 440 Hz 的 A 计权修正约 -4.1 dB（1000 Hz 才是 0 dB），据此校验 dB(A) 是否真的按频率加权
    check(Math.abs((now - dba) - 4.1) < 1.5, `dB(A) 与瞬时差 ${(now - dba).toFixed(1)} dB，440 Hz 应约 4.1`);

    await hit(page, '[data-tab="pitch"]');
    await sleep(2600);
    const yin = parseFloat(await txt(page, 'pYin'));
    const fft = parseFloat(await txt(page, 'pFft'));
    const note = await txt(page, 'pNote');
    const clar = await txt(page, 'pClar');
    console.log(`   主频：YIN ${yin} Hz  FFT峰 ${fft} Hz  音名 ${note}  清晰度 ${clar}`);
    check(Math.abs(yin - 440) <= 1.5, 'YIN = ' + yin + '，应 440±1.5');
    check(Math.abs(fft - 440) <= 2, 'FFT = ' + fft + '，应 440±2');
    check(/A4/.test(note || ''), '音名 = ' + note + '，应 A4');
    await shot(page, 'dash_pitch.png');
    if (errs.length) console.log('   ⚠ 页面报错：' + errs.join(' | '));
    await page.close();
  }

  // ---------- ② 人声 120 Hz：YIN 对、FFT 错，这个"不一致"就是教学点 ----------
  console.log('=== ② 人声 120 Hz（3 次谐波最强）：YIN 应 120，FFT 峰会跳到 360 ===');
  {
    const page = await browser.newPage();
    await open(page, 'voice120.wav');
    await sleep(1200);
    await hit(page, '[data-tab="pitch"]');
    await sleep(2600);
    const yin = parseFloat(await txt(page, 'pYin'));
    const fft = parseFloat(await txt(page, 'pFft'));
    const note = await txt(page, 'pNote');
    console.log(`   YIN ${yin} Hz  FFT峰 ${fft} Hz  音名 ${note}`);
    check(Math.abs(yin - 120) <= 1.5, 'YIN = ' + yin + '，应 120±1.5');
    check(fft > 300 && fft < 420, 'FFT = ' + fft + '，应被 3 次谐波带跑到 300-420');
    check(/B2/.test(note || ''), '音名 = ' + note + '，应 B2');
    await shot(page, 'dash_pitch_voice.png');
    await page.close();
  }

  // ---------- ③ 实验记录表：两笔差值列 ----------
  console.log('=== ③ 实验记录表：记两笔（校准偏移差 6 dB），差值列应出现 6.0 ===');
  {
    const page = await browser.newPage();
    await open(page, 'tone440.wav');
    await sleep(1500);
    await hit(page, '#btnRec');
    await sleep(600);
    const rows1 = await page.evaluate(() => document.querySelectorAll('#tblRec tbody tr').length);
    await page.evaluate(() => { const r = document.getElementById('calib'); r.value = 94; r.dispatchEvent(new Event('input')); });
    await sleep(900);
    await hit(page, '#btnRec');
    await sleep(600);
    const table = await page.evaluate(() => {
      const trs = [...document.querySelectorAll('#tblRec tbody tr')];
      return trs.map((tr) => [...tr.children].map((td) => td.textContent.trim()));
    });
    console.log('   表格：' + JSON.stringify(table));
    check(rows1 === 1, '第一笔没记上（行数 ' + rows1 + '）');
    check(table.length === 2, '总行数 ' + table.length + '，应 2');
    check(/6\.0/.test(JSON.stringify(table[1] || [])), '差值列没出现 6.0: ' + JSON.stringify(table[1]));
    await shot(page, 'dash_level.png');
    await page.close();
  }

  // ---------- ④ 声源发生器：播放/停止 ----------
  console.log('=== ④ 声源发生器：选正弦 440 Hz → 播放 → 停止 ===');
  {
    const page = await browser.newPage();
    await open(page, 'tone440.wav');
    await sleep(1000);
    await hit(page, '[data-tab="src"]');
    await sleep(400);
    await page.select('#srcWave', 'sine');
    await page.evaluate(() => { const f = document.getElementById('srcFreq'); f.value = 440; f.dispatchEvent(new Event('input')); });
    await sleep(300);
    const fv = await txt(page, 'srcFreqVal');
    await hit(page, '#btnPlay');
    await sleep(900);
    const playing = await txt(page, 'btnPlay');
    await hit(page, '#btnPlay');
    await sleep(400);
    const stopped = await txt(page, 'btnPlay');
    console.log(`   频率显示 ${fv}  播放中按钮「${playing}」  停止后「${stopped}」`);
    check(/440/.test(fv || ''), '频率显示 ' + fv);
    check(playing !== stopped, '播放前后按钮文案没变化：' + playing);
    await shot(page, 'dash_src.png');
    await page.close();
  }

  await browser.close();
  srv.close();
  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试崩溃：', e.message); process.exit(2); });
