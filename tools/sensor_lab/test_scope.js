/**
 * 声学示波器.html 端到端验收测试
 *
 * 与 test_dashboard / test_echo 同一套测试技巧：
 * 1) 页面脚本执行前把 getUserMedia 换成「播放已知 WAV → MediaStreamDestination」，
 *    且必须再经 0 增益接一次真实输出，否则 Chrome 不拉音频图、流里全是静音
 * 2) 拦截站点公共脚本（auth-check / protect / supabase / script），避免 VIP 跳转
 * 3) 真实鼠标点击（el.click() 不给用户手势，AudioContext 起不来）
 * 4) headless:'shell'（本机 new-headless 不出帧）
 *
 * 运行：node tools/sensor_lab/test_scope.js
 * 前置：node tools/sensor_lab/make_test_wavs.js
 */
const puppeteer = require('puppeteer');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const WAV = '/tmp/sensor_lab_wav';
const PORT = 8133;
const PAGE = '声学示波器.html';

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
    headless: 'shell',           // 本机 new-headless 不出帧（rAF 不触发、截图超时）
    protocolTimeout: 30000,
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
      const name = (m && m[1]) || 'tone440.wav';
      const buf = await (await fetch('/wav/' + name)).arrayBuffer();
      const c = new AudioContext();
      let ab = await c.decodeAudioData(buf);
      // 只留前 1 s 再循环：真人拍手是"隔一会儿拍一下"，这样 1.4 s 的历史缓冲里总有一次拍手；
      // 直接用 4 s 整段循环，拍手每 4 s 才来一次，抓拍大概率扑空（这是测试造的假象，不是页面 bug）
      if (ab.duration > 1.05) {
        const n = Math.round(1.0 * ab.sampleRate);
        const nb = c.createBuffer(1, n, ab.sampleRate);
        nb.copyToChannel(ab.getChannelData(0).subarray(0, n), 0);
        ab = nb;
      }
      const src = c.createBufferSource();
      src.buffer = ab; src.loop = true;
      const dest = c.createMediaStreamDestination();
      src.connect(dest);
      // 关键：只接 MediaStreamDestination 时 Chrome 不拉图，流里全是静音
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
  page.on('pageerror', (e) => errs.push(e.message.slice(0, 160)));

  async function open(wav) {
    await page.goto(`http://127.0.0.1:${PORT}/${encodeURIComponent(PAGE)}?w=${wav}`, { waitUntil: 'domcontentloaded' });
    await sleep(250);
  }

  // ---------- A. 440 Hz 纯音：读数必须对 ----------
  console.log('=== A. 440 Hz 纯音（真值 T=2.273 ms，f=440 Hz） ===');
  await open('tone440.wav');
  await hit(page, '#btnMic');
  await sleep(2200);                        // 假麦克风预热
  check(/已开/.test(await txt(page, 'micStatus')), '麦克风没开：' + (await txt(page, 'micStatus')));
  await sleep(900);                         // 让 rAF 跑几帧

  const T1 = await num(page, 'sT'), f1 = await num(page, 'sF'), v1 = await num(page, 'sV'), lock1 = await txt(page, 'sLock');
  console.log(`   周期 ${T1} ms　频率 ${f1} Hz　振幅 ${v1}%　稳定性 ${lock1}`);
  check(Math.abs(f1 - 440) <= 12, '频率 ' + f1 + ' Hz，应 440 ± 12');
  check(Math.abs(T1 - 2.273) <= 0.06, '周期 ' + T1 + ' ms，应 2.273 ± 0.06');
  check(v1 > 20, '振幅 ' + v1 + '%，纯音应明显张开');
  check(/稳定/.test(lock1), '稳定性 ' + lock1 + '，应"稳定 ✓"');

  await page.screenshot({ path: '/tmp/scope_tone.png', captureBeyondViewport: false });
  console.log('   截图 /tmp/scope_tone.png');

  // ---------- B. 关掉触发 → 波形乱跑 ----------
  console.log('\n=== B. 关掉自动触发 ===');
  await hit(page, '#btnAuto');
  await sleep(500);
  const lock2 = await txt(page, 'sLock');
  const btn2 = await txt(page, '#btnAuto'.slice(1));
  const autoTxt = await txt(page, 'btnAuto');
  console.log('   稳定性 ' + lock2 + '　按钮 ' + autoTxt);
  check(/未触发/.test(lock2), '稳定性 ' + lock2 + '，应"未触发（会跑）"');
  check(/不触发/.test(autoTxt), '按钮文案 ' + autoTxt + '，应"不触发"');
  await hit(page, '#btnAuto');              // 恢复
  await sleep(400);

  // ---------- C. 定格 ----------
  console.log('\n=== C. 定格 / 继续 ===');
  await hit(page, '#btnFreeze');
  await sleep(500);
  const lock3 = await txt(page, 'sLock');
  const f3 = await num(page, 'sF');
  const frzTxt = await txt(page, 'btnFreeze');
  console.log(`   稳定性 ${lock3}　频率 ${f3} Hz（定格后应保持）　按钮 ${frzTxt}`);
  check(/已定格/.test(lock3), '稳定性 ' + lock3 + '，应"已定格"');
  check(Math.abs(f3 - 440) <= 12, '定格后频率 ' + f3 + '，应仍是 440 附近');
  await page.screenshot({ path: '/tmp/scope_freeze.png', captureBeyondViewport: false });
  console.log('   截图 /tmp/scope_freeze.png');
  await hit(page, '#btnFreeze');
  await sleep(400);

  // ---------- D. 换时基，读数应仍成立 ----------
  console.log('\n=== D. 时基 1 / 10 ms per div ===');
  // 0.5 ms/格 只有 5 ms 窗口，装不下 440 Hz 的两个完整周期（2.27 ms×2），
  // 页面会诚实地显示 --，所以这里测 1 ms 与 10 ms 两档
  for (const tb of ['1', '10']) {
    await page.select('#timebase', tb);
    await sleep(700);
    const T = await num(page, 'sT'), f = await num(page, 'sF');
    console.log(`   时基 ${tb} ms/格 → 周期 ${T} ms，频率 ${f} Hz`);
    check(Math.abs(f - 440) <= 15, `时基 ${tb} 时频率 ${f}，应仍约 440`);
  }
  await page.select('#timebase', '2');
  await sleep(500);

  // ---------- E. 拍手：尖脉冲，没有周期 ----------
  console.log('\n=== E. 拍手（非周期性） ===');
  await open('clap10m.wav');
  await hit(page, '#btnMic');
  await sleep(2200);
  await sleep(900);
  console.log('   麦克风：' + (await txt(page, 'micStatus')) + '　设备：' + (await txt(page, 'devInfo')));
  // 无音频设备时假 AudioContext 不按实时渲染（1 s 的内容要播好几秒），
  // 所以要等历史缓冲里真的有那一声（__scope.histPeak 起来）再点抓拍，
  // 否则测到的是"这一秒恰好没拍手"的假象。
  let hp = 0;
  for (let i = 0; i < 40; i++) {
    hp = await page.evaluate(() => (window.__scope ? window.__scope.histPeak : 0));
    if (hp > 0.3) break;
    await sleep(200);
  }
  console.log('   历史缓冲里最响 ' + hp.toFixed(2));
  check(hp > 0.3, '历史缓冲里始终没有一声明显的动静（peak ' + hp.toFixed(2) + '）');
  const vLive = await num(page, 'sV');
  await hit(page, '#btnOne');               // 抓拍刚才那一声
  await sleep(500);
  const vc = await num(page, 'sV'), Tc = await txt(page, 'sT');
  const tbNow = await page.evaluate(() => document.getElementById('timebase').value);
  console.log(`   实时窗口振幅 ${vLive}%（很短的一声常常错过）　抓拍后：振幅 ${vc}%　周期 ${Tc}　时基 ${tbNow}`);
  console.log('   提示：' + (await txt(page, 'scopeHint')).slice(0, 70));
  check(vc > 80, '抓拍后振幅 ' + vc + '%，应接近满幅');
  check(tbNow === '5', '抓拍应自动把时基放宽到 5 ms/格，实际 ' + tbNow);
  check(/^--/.test(Tc), '拍手不该读出稳定周期，实际 ' + Tc);
  await page.screenshot({ path: '/tmp/scope_clap.png', captureBeyondViewport: false });
  console.log('   截图 /tmp/scope_clap.png');

  if (errs.length) console.log('\n   ⚠ 页面报错：' + errs.join(' | '));
  check(errs.length === 0, '页面有 ' + errs.length + ' 处 JS 报错');

  await browser.close();
  srv.close();
  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试崩溃：', e.message); process.exit(2); });
