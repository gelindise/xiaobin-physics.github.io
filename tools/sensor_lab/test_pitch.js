/**
 * 音高曲线.html 端到端验收测试
 *
 * 与 test_scope / test_dashboard 同一套技巧：
 *   假麦克风（播放已知 WAV → MediaStreamDestination，再经 0 增益接一次输出，
 *   否则 Chrome 不拉音频图、流里全是静音）+ 顶掉站点公共脚本 + 真鼠标点击 +
 *   headless:'shell' + rAF 垫片。
 *
 * 运行：node tools/sensor_lab/test_pitch.js
 * 前置：node tools/sensor_lab/make_test_wavs.js
 */
const puppeteer = require('puppeteer');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const WAV = '/tmp/sensor_lab_wav';
const PORT = 8135;
const PAGE = '音高曲线.html';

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
const num = async (page, id) => parseFloat((await txt(page, id)).replace(/[^\d.\-]/g, ''));

(async () => {
  const srv = serve();
  const browser = await puppeteer.launch({
    headless: 'shell',
    protocolTimeout: 30000,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 980, height: 1600 });

  await page.evaluateOnNewDocument(() => {
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    window.cancelAnimationFrame = (id) => clearTimeout(id);
    navigator.mediaDevices = navigator.mediaDevices || {};
    navigator.mediaDevices.getUserMedia = async () => {
      const m = /[?&]w=([^&#]+)/.exec(location.search);
      const name = (m && m[1]) || 'tone440.wav';
      const buf = await (await fetch('/wav/' + name)).arrayBuffer();
      const c = new AudioContext();
      const ab = await c.decodeAudioData(buf);
      const src = c.createBufferSource();
      src.buffer = ab; src.loop = true;
      const dest = c.createMediaStreamDestination();
      src.connect(dest);
      const sink = c.createGain(); sink.gain.value = 0;   // 关键：不接 destination 就没声音进流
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

  async function open(wav) {
    await page.goto(`http://127.0.0.1:${PORT}/${encodeURIComponent(PAGE)}?w=${wav}`, { waitUntil: 'domcontentloaded' });
    await sleep(250);
  }
  const hook = () => page.evaluate(() => window.__pitch || null);

  // ---------- A. 440 Hz 纯音 ----------
  console.log('=== A. 440 Hz 纯音（真值 f0 = 440，音名 A4） ===');
  await open('tone440.wav');
  await hit(page, '#btnMic');
  await sleep(2400);
  check(/已开/.test(await txt(page, 'micStatus')), '麦克风没开：' + (await txt(page, 'micStatus')));
  await sleep(800);

  const f0 = await num(page, 'pNow'), fft = await num(page, 'pFft'), note = await txt(page, 'pNote');
  const h1 = await hook();
  console.log(`   基频 ${f0} Hz　最响成分 ${fft} Hz　音名 ${note}　曲线点 ${h1 && h1.pts}`);
  check(Math.abs(f0 - 440) <= 8, '基频 ' + f0 + '，应 440 ± 8');
  check(Math.abs(fft - 440) <= 14, '最响成分 ' + fft + '，应 440 ± 14（纯音只有一个成分）');
  check(/A4/.test(note), '音名 ' + note + '，应 A4');
  check(h1 && h1.pts > 15, '曲线点只有 ' + (h1 && h1.pts) + ' 个，画不出线');

  // 画布上真的有一条蓝线（不是空白）
  const blue = await page.evaluate(() => {
    const c = document.getElementById('cvPitch');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 170 && d[i + 1] > 120 && d[i] < 120) n++;
    return n;
  });
  console.log('   画布上近 #38bdf8 的像素 ' + blue);
  check(blue > 500, '曲线上几乎没有蓝色像素（' + blue + '），可能没画出来');

  const keys440 = await page.evaluate(() => window.__keys || null);
  console.log('   键盘：A4 应落在 69 号键，实际 ' + (keys440 && keys440.curMidi) + '（音域 ' + (keys440 && keys440.lo) + '~' + (keys440 && keys440.hi) + '，白键 ' + (keys440 && keys440.whites) + ' 个）');
  check(keys440 && keys440.curMidi === 69, '440 Hz 没落到 A4（69 号键），实际 ' + (keys440 && keys440.curMidi));
  await page.screenshot({ path: '/tmp/pitch_tone.png', captureBeyondViewport: false });
  console.log('   截图 /tmp/pitch_tone.png');

  // ---------- B. 人声：基频与最响成分必须分家 ----------
  console.log('\n=== B. 人声样本（F0 = 120 Hz，3 次谐波最响 → FFT 应跳 360） ===');
  await open('voice120.wav');
  await hit(page, '#btnMic');
  await sleep(2400);
  await sleep(800);
  const f0v = await num(page, 'pNow'), fftv = await num(page, 'pFft');
  console.log(`   基频 ${f0v} Hz　最响成分 ${fftv} Hz`);
  check(Math.abs(f0v - 120) <= 5, '基频 ' + f0v + '，应 120 ± 5');
  check(Math.abs(fftv - 360) <= 22, '最响成分 ' + fftv + '，应 360 ± 22（3 次谐波）');
  check(fftv / f0v > 2.2, '两条线没有分开，说明"基频 vs 最强谐波"这个教学点没成立');
  const keys120 = await page.evaluate(() => window.__keys || null);
  console.log('   键盘：120 Hz 应落在 B2（47 号键），实际 ' + (keys120 && keys120.curMidi));
  check(keys120 && keys120.curMidi === 47, '120 Hz 的键位不对：' + (keys120 && keys120.curMidi) + '（音域要从 C2 起，否则男低音没有落点）');

  // ---------- C. 打点记录表 ----------
  console.log('\n=== C. 记下这个音 → 记录表 ===');
  await page.$eval('#markLabel', (el) => { el.value = '长音啊'; });
  await hit(page, '#btnMark');
  await sleep(400);
  const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#tblMarks tbody tr')).map((tr) => tr.textContent.replace(/\s+/g, ' ').trim()));
  console.log('   表格：' + rows.join(' | '));
  check(rows.length === 1, '记录表应 1 行，实际 ' + rows.length);
  check(/长音啊/.test(rows[0] || ''), '标签没进表');
  check(/3 倍/.test(rows[0] || ''), '"两者关系"应报 3 倍谐波，实际：' + rows[0]);
  const hm = await hook();
  check(hm && hm.marks === 1, 'marks 计数不对：' + (hm && hm.marks));

  // 再记一个，验证多行与序号
  await page.$eval('#markLabel', (el) => { el.value = '再唱一次'; });
  await hit(page, '#btnMark');
  await sleep(300);
  const rows2 = await page.evaluate(() => document.querySelectorAll('#tblMarks tbody tr').length);
  console.log('   再记一个后行数：' + rows2);
  check(rows2 === 2, '第二笔没加上，行数 ' + rows2);

  // ---------- D. 定格：曲线不再增长 ----------
  console.log('\n=== D. 定格 ===');
  await hit(page, '#btnFreeze');
  await sleep(300);
  const pA = (await hook()).pts;
  await sleep(1200);
  const hD = await hook();
  console.log(`   定格前 ${pA} 点 → 1.2 s 后 ${hD.pts} 点　按钮 "${await txt(page, 'btnFreeze')}"`);
  check(hD.pts === pA, '定格后曲线还在长（' + pA + ' → ' + hD.pts + '）');
  check(/继续/.test(await txt(page, 'btnFreeze')), '按钮文案应变成"继续"');
  await hit(page, '#btnFreeze');
  await sleep(400);
  const pB = (await hook()).pts;
  check(pB > pA, '取消定格后曲线没恢复（' + pA + ' → ' + pB + '）');

  // ---------- E. 对数坐标 / 时间窗 ----------
  console.log('\n=== E. 对数纵轴 + 40 秒窗 ===');
  await page.select('#selScale', 'log');
  await page.select('#selWin', '40');
  await sleep(700);
  const blue2 = await page.evaluate(() => {
    const c = document.getElementById('cvPitch');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 170 && d[i + 1] > 120 && d[i] < 120) n++;
    return n;
  });
  console.log('   对数坐标下蓝色像素 ' + blue2);
  check(blue2 > 300, '切到对数坐标后曲线消失（' + blue2 + ' 像素）');
  await page.screenshot({ path: '/tmp/pitch_voice.png', captureBeyondViewport: false });
  console.log('   截图 /tmp/pitch_voice.png');

  if (errs.length) console.log('\n   ⚠ 页面报错：' + errs.join(' | '));
  check(errs.length === 0, '页面有 ' + errs.length + ' 处 JS 报错');

  await browser.close();
  srv.close();
  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试崩溃：', e.message); process.exit(2); });
