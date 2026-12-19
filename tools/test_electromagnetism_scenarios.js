#!/usr/bin/env node
/* 第二十章《电与磁》核心教材场景回归。需先启动 127.0.0.1:8123。 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'docs/实验巡检/第二十章电与磁');
const BASE = 'http://127.0.0.1:8123/';
const report = { generatedAt: new Date().toISOString(), checks: [], errors: [], screenshotWarnings: [], screenshots: [] };
function check(name, ok, actual) { report.checks.push({ name, ok: !!ok, actual }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`, actual === undefined ? '' : JSON.stringify(actual)); }
async function open(browser, file, viewport = { width: 1440, height: 1000 }) {
  const page = await browser.newPage();
  await page.setViewport(viewport);
  page.on('pageerror', e => report.errors.push(`${file}: ${e.message}`));
  await page.goto(BASE + encodeURIComponent(file) + '?trial=1', { waitUntil: 'domcontentloaded', timeout: 35000 });
  await page.waitForFunction(() => document.readyState === 'complete');
  return page;
}
async function shot(page, name) {
  const p = path.join(OUT, '截图', name + '.png');
  try {
    await page.screenshot({ path: p, fullPage: false });
    report.screenshots.push(path.relative(ROOT, p));
  } catch (e) { report.screenshotWarnings.push(`${name}: ${e.message}`); }
}
(async () => {
  fs.mkdirSync(path.join(OUT, '截图'), { recursive: true });
  const browser = await puppeteer.launch({ headless: true, protocolTimeout: 30000, args: ['--no-sandbox'] });
  try {
    let page = await open(browser, '磁极间的相互作用.html');
    await page.waitForFunction(() => !!window.__poleInteraction);
    for (const [preset, expected, facing] of [['NN','排斥','NN'],['SS','排斥','SS'],['NS','吸引','NS'],['SN','吸引','SN']]) {
      const actual = await page.evaluate(p => {
        const map = { NN:['SN','NS'], SS:['NS','SN'], NS:['SN','SN'], SN:['NS','NS'] };
        window.__poleInteraction.setPoles(map[p][0], map[p][1]);
        window.__poleInteraction.release(); window.__poleInteraction.step(.02);
        return window.__poleInteraction.getState();
      }, preset);
      check(`磁极 ${facing}：${expected}`, actual.kind === expected && actual.facing === facing && (expected === '排斥' ? actual.v1 < 0 && actual.v2 > 0 : actual.v1 > 0 && actual.v2 < 0), actual);
    }
    await page.evaluate(() => { window.__poleInteraction.setPoles('SN','NS'); window.__poleInteraction.release(); });
    await new Promise(r => setTimeout(r, 350));
    await shot(page, '回归_磁极间相互作用_桌面');
    check('磁极实验桌面无横向溢出', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2));
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await new Promise(r => setTimeout(r, 300));
    check('磁极实验手机无横向溢出', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2));
    await shot(page, '回归_磁极间相互作用_手机'); await page.close();

    page = await open(browser, '什么情况下磁可以生电.html');
    await page.waitForFunction(() => !!window.__inductionLab);
    async function induction(setup) { return page.evaluate(setup); }
    let s = await induction(() => { const l=window.__inductionLab;l.reset();l.step(.02);return l.getState(); });
    check('磁生电：闭合但静止，电流为零', s.current === 0, s);
    s = await induction(() => { const l=window.__inductionLab;l.reset();l.setClosed(false);l.startMotion('right');l.step(.02);return l.getState(); });
    check('磁生电：断路切割，电流为零', s.current === 0 && s.moving, s);
    s = await induction(() => { const l=window.__inductionLab;l.reset();l.startMotion('up');l.step(.02);return l.getState(); });
    check('磁生电：顺/逆磁感线运动，电流为零', s.current === 0 && s.moving, s);
    s = await induction(() => { const l=window.__inductionLab;l.reset();l.startMotion('right');l.step(.02);return l.getState(); });
    check('磁生电：闭合且向右切割，产生正向电流', s.current > 0, s);
    const baseline = s.current;
    s = await induction(() => { const l=window.__inductionLab;l.reset();l.startMotion('right');l.step(.8);return l.getState(); });
    check('磁生电：运动停止后电流回零', s.current === 0 && !s.moving, s);
    s = await induction(() => { const l=window.__inductionLab;l.reset();l.startMotion('left');l.step(.02);return l.getState(); });
    check('磁生电：运动反向，电流反向', s.current < 0, s);
    s = await induction(() => { const l=window.__inductionLab;l.reset();l.flipMagnet();l.startMotion('right');l.step(.02);return l.getState(); });
    check('磁生电：只对调磁极，电流反向', s.current < 0, s);
    s = await induction(() => { const l=window.__inductionLab;l.reset();l.flipMagnet();l.startMotion('left');l.step(.02);return l.getState(); });
    check('磁生电：磁场与运动同时反向，电流方向不变', s.current > 0 && Math.abs(s.current-baseline)<1e-9, s);
    const amplitudes = await induction(() => { const l=window.__inductionLab,out=[];for(const v of [.5,2]){l.reset();l.setSpeed(v);l.startMotion('right');l.step(.02);out.push(l.getState().current)}return out; });
    check('磁生电：速度增大只增大偏转，不改变方向', amplitudes[0] === .5 && amplitudes[1] === 2, amplitudes);
    await induction(() => { const l=window.__inductionLab;l.reset();l.startMotion('right');l.step(.12);l.record(); });
    await shot(page, '回归_磁生电条件_桌面');
    check('磁生电桌面无横向溢出', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2));
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await new Promise(r => setTimeout(r, 300));
    check('磁生电手机无横向溢出', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2));
    await shot(page, '回归_磁生电条件_手机'); await page.close();

    page = await open(browser, 'javalab_洛伦兹力.html');
    await page.waitForFunction(() => !!window.__forceLab);
    s = await page.evaluate(() => window.__forceLab.getState());
    check('通电导体受力：初始方向', s.aRod === 1, s);
    s = await page.evaluate(() => { const l=window.__forceLab;l.reset();l.flipCurrent();return l.getState(); });
    check('通电导体受力：只反向电流，受力反向', s.aRod === -1, s);
    s = await page.evaluate(() => { const l=window.__forceLab;l.reset();l.flipMagnet();return l.getState(); });
    check('通电导体受力：只反向磁场，受力反向', s.aRod === -1, s);
    s = await page.evaluate(() => { const l=window.__forceLab;l.reset();l.flipCurrent();l.flipMagnet();return l.getState(); });
    check('通电导体受力：两者同时反向，受力方向不变', s.aRod === 1, s);
    await shot(page, '回归_通电导体受力_双反向'); await page.close();

    page = await open(browser, 'javalab_奥斯特实验.html');
    await new Promise(r => setTimeout(r, 800));
    const layout = await page.evaluate(() => {
      const b=document.getElementById('buttonBattery').getBoundingClientRect();
      const c=document.getElementById('myP5Canvas').getBoundingClientRect();
      return { controlsBottom: Math.round(b.bottom), canvasWidth: Math.round(c.width), viewport: innerHeight, overflow: document.documentElement.scrollWidth > innerWidth + 2 };
    });
    check('奥斯特实验：首屏可见电池方向控件', layout.controlsBottom < layout.viewport, layout);
    check('奥斯特实验：桌面无横向溢出', !layout.overflow, layout);
    await shot(page, '回归_奥斯特实验_优化后'); await page.close();
  } finally { await browser.close(); }
  report.errors = [...new Set(report.errors)];
  report.passed = report.checks.filter(x => x.ok).length;
  report.failed = report.checks.filter(x => !x.ok).length;
  fs.writeFileSync(path.join(OUT, '场景回归结果.json'), JSON.stringify(report, null, 2));
  console.log(`\n场景断言：${report.passed} 通过，${report.failed} 失败；JS错误 ${report.errors.length}`);
  if (report.failed || report.errors.length) process.exitCode = 1;
})().catch(e => { console.error(e.stack || e); process.exit(1); });
