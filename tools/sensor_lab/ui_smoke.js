#!/usr/bin/env node
/**
 * 技术验证台端到端测试：用「已知答案的 WAV」喂 Chrome 假麦克风，
 * 检查页面里跑出来的数字对不对 —— 不需要真人对着电脑喊。
 *
 *   node tools/sensor_lab/make_test_wavs.js     # 先生成样本
 *   node tools/sensor_lab/ui_smoke.js           # 再跑本脚本
 *
 * 覆盖：三个标签页的读数、AudioWorklet 采集链路、扬声器频响表。
 */
const puppeteer = require('../../node_modules/puppeteer');
const { spawn } = require('child_process');
const path = require('path');

const PORT = 8124;
const FILE = '传感器实验室_技术验证台.html';
const ROOT = path.resolve(__dirname, '../..');
const WAV = '/tmp/sensor_lab_wav';

async function withPage(wav, fn) {
  const browser = await puppeteer.launch({
    headless: 'new',
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
      '--no-sandbox',
      ...(wav ? [`--use-file-for-fake-audio-capture=${wav}`] : []),
    ],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 900, height: 1100, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
  await browser.defaultBrowserContext().overridePermissions(`http://127.0.0.1:${PORT}`, ['microphone']);
  await page.goto(`http://127.0.0.1:${PORT}/${encodeURIComponent(FILE)}`, { waitUntil: 'load' });
  await page.click('#btnMic');
  await new Promise(r => setTimeout(r, 1500));
  try { await fn(page); } finally {
    if (errors.length) console.log('   ⚠ 页面报错：', errors.slice(0, 3));
    await browser.close();
  }
}
const txt = (page, sel) => page.$eval(sel, el => el.innerText.trim()).catch(() => '(miss)');
const tab = (page, name) => page.evaluate(n => document.querySelector(`[data-tab="${n}"]`).click(), name);
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const server = spawn('python3', ['-m', 'http.server', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
  await wait(900);

  console.log('\n=== ① 纯 440 Hz：主频仪该读 440.0 ===');
  await withPage(`${WAV}/tone440.wav`, async page => {
    await tab(page, 'pitch'); await wait(2500);
    console.log(`   YIN=${await txt(page, '#pYin')}  FFT峰=${await txt(page, '#pFft')}  音名=${await txt(page, '#pNote')}`);
    await page.screenshot({ path: '/tmp/sensor_lab_pitch.png' });
  });

  console.log('\n=== ② 人声样本：真值 120 Hz，YIN 该读 120，FFT 峰该跳到 360 ===');
  await withPage(`${WAV}/voice120.wav`, async page => {
    await tab(page, 'pitch'); await wait(2500);
    console.log(`   YIN=${await txt(page, '#pYin')}  FFT峰=${await txt(page, '#pFft')}  音名=${await txt(page, '#pNote')}`);
    await page.screenshot({ path: '/tmp/sensor_lab_pitch.png' });
    await tab(page, 'level'); await wait(1500);
    console.log(`   声级计：瞬时=${await txt(page, '#lvNow')}  dB(A)=${await txt(page, '#lvA')}  dBFS=${await txt(page, '#lvFs')}`);
    await page.screenshot({ path: '/tmp/sensor_lab_level.png' });
  });

  console.log('\n=== ③ 拍手 + 10 m 回波（Δt=58.3 ms）：回声测距该读 10.0 m ===');
  await withPage(`${WAV}/clap10m.wav`, async page => {
    await tab(page, 'echo'); await wait(300);
    await page.click('#btnEcho');
    await wait(5200);
    console.log(`   距离=${await txt(page, '#eDist')}  Δt=${await txt(page, '#eDt')}  回波=${await txt(page, '#eDb')}  可信度=${await txt(page, '#eConf')}`);
    await page.screenshot({ path: '/tmp/sensor_lab_echo.png' });
  });

  console.log('\n=== ④ 设备自检（含扬声器频响）===');
  await withPage(`${WAV}/tone440.wav`, async page => {
    await tab(page, 'diag'); await wait(300);
    await page.click('#btnFloor'); await wait(2800);
    console.log(`   采样率=${await txt(page, '#dRate')}  AEC=${await txt(page, '#dAec')}  AGC=${await txt(page, '#dAgc')}  本底=${await txt(page, '#dFloor')}`);
    await page.click('#btnSpk'); await wait(7000);
    const rows = await page.$$eval('#tblSpk tbody tr', rs => rs.map(r => r.innerText.replace(/\s+/g, ' ').trim()));
    rows.forEach(r => console.log('   ' + r));
    await page.screenshot({ path: '/tmp/sensor_lab_diag.png' });
  });

  server.kill();
  console.log('\n截图：/tmp/sensor_lab_{pitch,level,echo,diag}.png');
})();
