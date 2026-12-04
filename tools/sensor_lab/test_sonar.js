/**
 * 声呐.html 端到端验收测试（VIP 页）
 *
 * 三层验证：
 *   A. 静态：内联 SONAR ALGO 与 sonar_algo.js 逐字节相同；带 build 版本号；不在免费白名单；目录里是 lock 卡
 *   B. 已知答案：sonar_room.wav = 直达啾 + 1.2 m 墙（−12 dB）+ 3.0 m 墙（−18 dB）
 *        页面应报出 1.20 m 与 3.00 m 两个回波（±0.15 m），且近的那面更响；
 *        盲区应 ≈0.77 m（拍手回声是 3.4 m）
 *   C. 只有底噪的那一段不许报回波（"无中生有"是这套算法的头号敌人）
 *   D. 清空复位、无运行时错误、两块画布真的画出了东西
 *
 * 关键测试技巧：假麦克风的 wav 每 2 s 才出现一次啾，而页面按自己的节奏（250 ms）发收听。
 * 所以不能点完就开始断言，必须**轮询等**到某一次扫描正好框住啾 —— 这是"取景"问题，不是页面问题。
 *
 * 运行：node tools/sensor_lab/test_sonar.js
 * 前置：node tools/sensor_lab/make_test_wavs.js
 */
const puppeteer = require('puppeteer');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const WAV = '/tmp/sensor_lab_wav';
const PORT = 8149;
const PAGE = '声呐.html';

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

const blockOf = (src, b, e) => { const i = src.indexOf(b), j = src.indexOf(e); return (i < 0 || j < 0) ? null : src.slice(i, j + e.length); };

(async () => {
  // ---------- A. 静态 ----------
  console.log('=== A. 静态检查 ===');
  const html = fs.readFileSync(path.join(ROOT, PAGE), 'utf8');
  const algo = fs.readFileSync(path.join(ROOT, 'tools/sensor_lab/sonar_algo.js'), 'utf8');
  const pA = blockOf(html, '/* ==== SONAR ALGO BEGIN ==== */', '/* ==== SONAR ALGO END ==== */');
  const rA = blockOf(algo, '/* ==== SONAR ALGO BEGIN ==== */', '/* ==== SONAR ALGO END ==== */');
  check(!!pA && pA === rA, '内联 SONAR ALGO 块与 sonar_algo.js 不一致');
  console.log(`   sonar algo ${pA && pA.length} 字符 ${pA === rA ? '逐字节相同 ✓' : '✗'}`);
  check(/auth-check\.js\?build=20261204-sonar/.test(html), '页面没带 auth-check build 版本号');
  check(/d = v·Δt\/2/.test(html), '页面里没有 d = v·Δt/2');
  check(/匹配滤波/.test(html), '页面里没讲匹配滤波');
  check(/echoCancellation: false/.test(html), '开麦参数必须关掉回声消除（否则自己的啾会被消掉）');
  const auth = fs.readFileSync(path.join(ROOT, 'auth-check.js'), 'utf8');
  const freeList = (auth.match(/FREE_EXPERIMENTS\s*=\s*\[([\s\S]*?)\]/) || [])[1] || '';
  check(!/声呐/.test(freeList), 'VIP 页不该进免费白名单');
  check(/class="card lock" onclick="checkVip\('声呐\.html'\)/.test(
    fs.readFileSync(path.join(ROOT, 'experiments.html'), 'utf8')), '目录里应是 lock + checkVip');

  // ---------- 起服务 ----------
  const srv = serve();
  const browser = await puppeteer.launch({
    headless: 'shell',
    protocolTimeout: 60000,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 980, height: 1600 });

  await page.evaluateOnNewDocument(() => {
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    window.cancelAnimationFrame = (id) => clearTimeout(id);
    navigator.mediaDevices = navigator.mediaDevices || {};
    navigator.mediaDevices.getUserMedia = async () => {
      const buf = await (await fetch('/wav/sonar_room.wav')).arrayBuffer();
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

  await page.goto('http://127.0.0.1:' + PORT + '/' + encodeURIComponent(PAGE), { waitUntil: 'domcontentloaded' });
  await sleep(300);

  console.log('\n=== B. 已知答案：1.2 m 与 3.0 m 两面墙 ===');
  await hit('#btnMic');
  await page.waitForFunction(() => window.__sonar && window.__sonar.fs > 0, { timeout: 8000 });
  const fsHz = await page.evaluate(() => window.__sonar.fs);
  console.log('   采样率 ' + fsHz + ' Hz');

  // 单声：发一声，等分析
  await hit('#btnShot');
  await sleep(600);

  // 连续扫描，等某一次正好框住啾
  await hit('#btnScan');
  // 多收几行：单看一行抓不到"个别窗口框歪了"的错（那种错是偶发的），
  // 攒到 6 行、最多等 25 秒，逐行一起查。
  let got = null;
  for (let i = 0; i < 100; i++) {
    await sleep(250);
    const st = await page.evaluate(() => ({ hits: window.__sonar.hits, rows: window.__sonar.rows, scans: window.__sonar.scans }));
    if (st.rows.length) got = st;
    if (st.rows.length >= 6) break;
  }
  await hit('#btnScan');   // 停下
  check(!!got, '15 秒内没扫到任何回波（假麦克风的啾每 2 s 才出现一次，多半是分析窗没框住）');
  if (got) {
    const r = got.rows[got.rows.length - 1];
    const ds = r.peaks.map((p) => p.d);
    console.log('   回波 ' + r.peaks.length + ' 个：' + r.peaks.map((p) => p.d.toFixed(2) + 'm/' + p.db.toFixed(0) + 'dB').join('　'));
    check(r.peaks.length === 2, '应正好认出 2 个回波（1.2 与 3.0），实际 ' + r.peaks.length + '：' + ds.map((d) => d.toFixed(2)).join('/'));
    check(ds[0] !== undefined && Math.abs(ds[0] - 1.2) < 0.15, '第一个回波应 ≈1.20 m，实际 ' + (ds[0] && ds[0].toFixed(2)));
    check(ds[1] !== undefined && Math.abs(ds[1] - 3.0) < 0.15, '第二个回波应 ≈3.00 m，实际 ' + (ds[1] && ds[1].toFixed(2)));
    check(r.peaks[0] && r.peaks[1] && r.peaks[0].db > r.peaks[1].db, '近的墙应该更响（−12 dB 强于 −18 dB）');
  }

  // 每一行都得干净：0.60 s 的循环里只该有 1.20 与 3.00 两面墙。
  // 曾经出现过 1.80 m 的假读数（前端没框住直达声，零点挪到了 1.2 m 的墙上，3.0−1.2=1.8），
  // 只看"最后一行"是抓不到的 —— 必须逐行查。
  const allRows = got ? got.rows : [];
  let badRows = 0, badEx = '';
  allRows.forEach((r) => {
    const ds = r.peaks.map((p) => p.d);
    const okRow = ds.every((d) => Math.abs(d - 1.2) < 0.15 || Math.abs(d - 3.0) < 0.15);
    if (!okRow) { badRows++; badEx = ds.map((d) => d.toFixed(2)).join('/'); }
  });
  console.log(`   逐行检查 ${allRows.length} 行，异常 ${badRows} 行` + (badRows ? '（如 ' + badEx + '）' : ''));
  check(badRows === 0, '有 ' + badRows + ' 行出现了假墙（如 ' + badEx + '）——多半是把墙当成时间零点');

  const blind = await page.evaluate(() => window.__sonar.blind);
  console.log('   盲区 ' + blind.toFixed(2) + ' m');
  check(blind > 0.5 && blind < 0.9, '盲区应 ≈0.77 m（拍手回声是 3.4 m），实际 ' + blind.toFixed(2));

  console.log('\n=== C. 页面读数与表格 ===');
  const dNow = (await page.evaluate(() => document.getElementById('dNow').textContent)).trim();
  const nNow = (await page.evaluate(() => document.getElementById('nNow').textContent)).trim();
  console.log('   大读数 ' + dNow + '　回波数 ' + nNow);
  check(/^\d+\.\d{2}m$/.test(dNow.replace(/\s/g, '')), '大读数应是"x.xx m"，实际 ' + dNow);
  check(/^\d+个$/.test(nNow.replace(/\s/g, '')), '回波数应是"N 个"，实际 ' + nNow);

  const rowHtml = await page.evaluate(() => Array.from(document.querySelectorAll('#tblRows tbody tr')).map((tr) => tr.textContent.replace(/\s+/g, ' ').trim()));
  console.log('   表格 ' + rowHtml.length + ' 行：' + (rowHtml[rowHtml.length - 1] || '(空)'));
  check(rowHtml.length > 0 && !/还没有扫描记录/.test(rowHtml.join('')), '表格里应有扫描记录');
  check(rowHtml.length <= 12, '表格最多留 12 行，实际 ' + rowHtml.length);

  console.log('\n=== D. 画布真的画出了东西 ===');
  const inkA = await page.evaluate(() => {
    const c = document.getElementById('cvA');
    const g = c.getContext('2d');
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 120) n++;
    return n;
  });
  const inkF = await page.evaluate(() => {
    const c = document.getElementById('cvFall');
    const g = c.getContext('2d');
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 120) n++;
    return n;
  });
  console.log('   A 型 ' + inkA + ' 像素　距离-时间 ' + inkF + ' 像素');
  check(inkA > 200, 'A 型显示画布几乎是空的（' + inkA + '）');
  check(inkF > 200, '距离-时间图画布几乎是空的（' + inkF + '）');

  console.log('\n=== E. 清空复位 ===');
  await hit('#btnClear');
  await sleep(200);
  const after = await page.evaluate(() => ({
    d: document.getElementById('dNow').textContent.trim(),
    rows: document.querySelectorAll('#tblRows tbody tr').length,
    txt: document.querySelector('#tblRows tbody tr').textContent
  }));
  check(after.d === '--m' || /^--/.test(after.d.replace(/\s/g, '')), '清空后大读数应回到 --，实际 ' + after.d);
  check(/还没有扫描记录/.test(after.txt), '清空后表格应回到空态');

  console.log('\n=== F. 运行时错误 ===');
  if (errs.length) errs.forEach((e) => console.log('   ❌ ' + e)); else console.log('   无');
  check(errs.length === 0, '页面有 ' + errs.length + ' 个运行时错误');

  await browser.close();
  srv.close();
  console.log(`\n=== 结果：${pass} 通过 / ${fail} 失败 ===`);
  process.exit(fail ? 1 : 0);
})();
