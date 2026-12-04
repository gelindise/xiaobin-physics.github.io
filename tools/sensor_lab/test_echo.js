/**
 * 回声测距实测台.html 端到端验收测试（完整版：多反射面）
 *
 * 三层验证：
 *   A. 静态一致性：页面内联的 ECHO ALGO 块必须与 tools/sensor_lab/echo_algo.js 逐字节相同
 *   B. 三个已知答案场景（换 WAV 跑同一页）：单墙 / 双墙房间 / 走廊多次往返
 *   C. 交互：回波清单行数、认领切换、记录表统计、回放按钮
 *
 * 与 test_dashboard.js 同一套测试技巧：
 * 1) 页面脚本执行前把 getUserMedia 换成「播放已知 WAV → MediaStreamDestination」
 * 2) 拦截站点公共脚本（auth-check / protect / supabase / script），避免 VIP 跳转
 * 3) 用真实鼠标点击（el.click() 不给用户手势，AudioContext 起不来）
 * 4) headless:'shell'（本机 new-headless 不出帧）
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
const B = '/* ==== ECHO ALGO BEGIN ==== */';
const E = '/* ==== ECHO ALGO END ==== */';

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

/** 读出回波清单 */
const peakRows = (page) => page.evaluate(() => Array.from(document.querySelectorAll('#tblPeak tbody tr')).map((tr) => {
  const c = tr.querySelectorAll('td');
  return {
    n: c[0].textContent.trim(),
    dt: parseFloat(c[1].textContent),
    dist: parseFloat(c[2].textContent),
    db: parseFloat(c[3].textContent),
    tag: c[4].textContent.trim(),
    claimed: tr.classList.contains('claimed'),
    btn: c[5].textContent.trim(),
  };
}));

// ---------- A. 静态一致性 ----------
console.log('=== A. 页面内联算法 vs echo_algo.js ===');
const html = fs.readFileSync(path.join(ROOT, PAGE), 'utf8');
const algSrc = fs.readFileSync(path.join(ROOT, 'tools/sensor_lab/echo_algo.js'), 'utf8');
const bi = html.indexOf(B), ei = html.indexOf(E);
const bj = algSrc.indexOf(B), ej = algSrc.indexOf(E);
check(bi > 0 && ei > bi, '页面里没有 ECHO ALGO 标记');
check(bj > 0 && ej > bj, 'echo_algo.js 里没有 ECHO ALGO 标记');
const pageBlock = html.slice(bi, ei + E.length);
const refBlock = algSrc.slice(bj, ej + E.length);
check(pageBlock === refBlock, '页面内联算法与 echo_algo.js 不一致（' + pageBlock.length + ' vs ' + refBlock.length + '）');
console.log(`   一致性：${pageBlock === refBlock ? '逐字节相同 ✓' : '不一致 ✗'}（${pageBlock.length} 字符）`);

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
      // 用查询参数选场景：?w=clap10m.wav / clap_room.wav / clap_corridor.wav
      // （不能只用 hash：同页换 hash 不会重新导航，页面还留着上一次的结果）
      const m = /[?&]w=([^&#]+)/.exec(location.search);
      const name = (m && m[1]) || 'clap10m.wav';
      const buf = await (await fetch('/wav/' + name)).arrayBuffer();
      const c = new AudioContext();
      const ab = await c.decodeAudioData(buf);
      const src = c.createBufferSource();
      src.buffer = ab; src.loop = true;
      const dest = c.createMediaStreamDestination();
      src.connect(dest);
      // 关键：光接 MediaStreamDestination 时 Chrome 不拉图，流里全是静音（实测峰值 0.0015）。
      // 再经 0 增益接一次真实输出，图才会跑起来，流里才有声音。
      const sink = c.createGain(); sink.gain.value = 0;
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
  page.on('pageerror', (e) => errs.push(e.message.slice(0, 140)));

  /** 打开场景 → 开麦 →（可选校准）→ 拍手 → 读清单 */
  async function run(wav, { cal = false, shot = null } = {}) {
    const url = `http://127.0.0.1:${PORT}/${encodeURIComponent(PAGE)}?w=${wav}`;
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await sleep(300);
    await hit(page, '#btnMic');
    await sleep(2000);        // 假麦克风需要 1~2 s 预热，太早点采集会拿到静音（实测峰值 0.0015）
    if (cal) {
      await hit(page, '#btnCal');
      await sleep(1800);
      console.log('   校准：' + (await txt(page, 'echoHint')).replace(/\s+/g, ' ').slice(0, 52));
    }
    await hit(page, '#btnEcho');
    await sleep(4300);                       // 倒计时 4×560 + 听 900 + 收尾
    if (shot) { try { await page.screenshot({ path: shot, captureBeyondViewport: false }); console.log('   截图 ' + shot); } catch (e) { console.log('   截图失败：' + e.message.slice(0, 40)); } }
    return {
      rows: await peakRows(page),
      dist: await txt(page, 'eDist'),
      dt: await txt(page, 'eDt'),
      count: await txt(page, 'eCount'),
      verdict: await txt(page, 'eVerdict'),
      hint: (await txt(page, 'echoHint')).replace(/\s+/g, ' '),
      playOk: await page.evaluate(() => !document.getElementById('btnPlay').disabled),
      dbg: await page.evaluate(() => window.__echoLast || null),
    };
  }

  // ---------- B1. 单墙 10 m ----------
  console.log('\n=== B1. 单墙 10.00 m（真值） ===');
  const a = await run('clap10m.wav', { cal: true, shot: '/tmp/echo_single.png' });
  console.log(`   采集：${a.dbg && a.dbg.sec}s / 峰值 ${a.dbg && a.dbg.peak.toFixed(3)}`);
  console.log(`   峰 ${a.rows.length} 个：` + a.rows.map((r) => `${r.dist}m/${r.dt}ms/${r.tag}`).join('　'));
  console.log(`   读数：${a.dist}　${a.dt}　共 ${a.count}　结构 ${a.verdict}`);
  check(a.rows.length === 1, '单墙场景峰数 ' + a.rows.length + '，应 1');
  check(Math.abs(parseFloat(a.dist) - 10) <= 0.2, '主读数 ' + a.dist + '，应 10.00 ± 0.20');
  check(Math.abs(parseFloat(a.dt) - 58.3) <= 1.2, 'Δt ' + a.dt + '，应 58.3 ± 1.2');
  check(/单次/.test(a.rows[0] && a.rows[0].tag), '单墙判定 ' + (a.rows[0] || {}).tag);
  check(a.playOk, '回放按钮未启用');

  // ---------- B2. 双墙房间 ----------
  console.log('\n=== B2. 双反射面（侧墙 4.50 m + 后墙 7.10 m） ===');
  const b = await run('clap_room.wav', { shot: '/tmp/echo_room.png' });
  console.log(`   采集：${b.dbg && b.dbg.sec}s / 峰值 ${b.dbg && b.dbg.peak.toFixed(3)}`);
  console.log(`   峰 ${b.rows.length} 个：` + b.rows.map((r) => `${r.dist}m/${r.dt}ms/${r.tag}`).join('　'));
  console.log(`   读数：${b.dist}　${b.dt}　共 ${b.count}　结构 ${b.verdict}`);
  check(b.rows.length === 2, '双墙场景峰数 ' + b.rows.length + '，应 2');
  const ds = b.rows.map((r) => r.dist);
  check(Math.abs(ds[0] - 4.5) <= 0.2, '第 1 峰 ' + ds[0] + '，应 4.50 ± 0.20');
  check(Math.abs(ds[1] - 7.1) <= 0.25, '第 2 峰 ' + ds[1] + '，应 7.10 ± 0.25');
  check(b.rows.every((r) => /单次/.test(r.tag)), '两个峰都应是单次反射：' + b.rows.map((r) => r.tag).join('/'));

  // 认领第 2 个峰 → 主读数应跟着变
  console.log('   —— 认领第 2 个峰（后墙）');
  await page.evaluate(() => { document.querySelectorAll('#tblPeak button.pick')[1].click(); });
  await sleep(400);
  const d2 = await txt(page, 'eDist'), t2 = await txt(page, 'eDt');
  const claimedRow = (await peakRows(page)).findIndex((r) => r.claimed);
  console.log(`   认领后：${d2}　${t2}　高亮行 ${claimedRow + 1}`);
  check(Math.abs(parseFloat(d2) - 7.1) <= 0.25, '认领后主读数 ' + d2 + '，应 7.10 ± 0.25');
  check(claimedRow === 1, '高亮行 ' + (claimedRow + 1) + '，应第 2 行');

  // 记三笔 → 统计
  await page.evaluate(() => { document.getElementById('recLabel').value = '教室后墙'; });
  await hit(page, '#btnRec'); await sleep(250);
  await hit(page, '#btnRec'); await sleep(250);
  await hit(page, '#btnRec'); await sleep(350);
  const recRows = await page.evaluate(() => document.querySelectorAll('#tblRec tbody tr').length);
  const stat = await txt(page, 'statLine');
  console.log(`   记录表 ${recRows} 行　统计：${stat}`);
  check(recRows === 3, '记录表行数 ' + recRows + '，应 3');
  check(/平均/.test(stat), '统计行没出来：' + stat);
  check(/7\.1/.test(await page.evaluate(() => document.getElementById('tblRec').textContent)), '记录的距离不是认领的那个峰');

  // ---------- B3. 走廊多次往返 ----------
  console.log('\n=== B3. 走廊平行面往返（面间距 4.00 m） ===');
  const c = await run('clap_corridor.wav', { shot: '/tmp/echo_corridor.png' });
  console.log(`   采集：${c.dbg && c.dbg.sec}s / 峰值 ${c.dbg && c.dbg.peak.toFixed(3)}`);
  console.log(`   峰 ${c.rows.length} 个：` + c.rows.map((r) => `${r.dist}m/${r.tag}`).join('　'));
  console.log(`   读数：${c.dist}　共 ${c.count}　结构 ${c.verdict}`);
  check(c.rows.length >= 3, '走廊场景峰数 ' + c.rows.length + '，应 ≥3');
  const cd = c.rows.map((r) => r.dist);
  [4, 8, 12].forEach((want, i) => {
    check(cd.some((v) => Math.abs(v - want) <= 0.3), '缺第 ' + (i + 1) + ' 个往返峰（应约 ' + want + ' m）：' + cd.join('/'));
  });
  check(/往返/.test(c.rows.map((r) => r.tag).join('/')), '没有任何峰被判为多次往返：' + c.rows.map((r) => r.tag).join('/'));
  check(/平行面往返/.test(c.verdict), '结构读数 ' + c.verdict + '，应显示"平行面往返"');
  check(/2[2-4]\.[0-9]/.test(c.verdict), '结构读数 ' + c.verdict + '，Δt₀ 应约 23.3 ms');

  if (errs.length) console.log('\n   ⚠ 页面报错：' + errs.join(' | '));
  check(errs.length === 0, '页面有 ' + errs.length + ' 处 JS 报错');

  await browser.close();
  srv.close();
  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试崩溃：', e.message); process.exit(2); });
