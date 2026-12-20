#!/usr/bin/env node
/* 图13.2-5甲、乙原图动态复刻：正例、反例、复位、桌面/手机与Canvas像素验收。 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const puppeteer = require('puppeteer');
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'docs/实验巡检/九年级全一册/第十三章内能/做功改变内能原图复刻');
const SHOTS = path.join(OUT, '截图');
const BASE = process.env.BASE || 'http://127.0.0.1:8123';
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const urlFor = (name, query = 'trial=1') => `${BASE}/${encodeURIComponent(name)}?${query}`;
const results = { generatedAt: new Date().toISOString(), checks: [], screenshots: [], errors: [] };
function ok(name, detail = true) { results.checks.push({ name, ok: true, detail }); console.log('PASS', name, typeof detail === 'object' ? JSON.stringify(detail) : detail); }
async function canvasHealth(page) {
  return page.evaluate(() => {
    const c = document.querySelector('canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const colors = new Set(); let opaque = 0, samples = 0;
    for (let y = 0; y < 32; y++) for (let x = 0; x < 48; x++) {
      const px = Math.min(c.width - 1, Math.floor((x + .5) * c.width / 48));
      const py = Math.min(c.height - 1, Math.floor((y + .5) * c.height / 32));
      const k = (py * c.width + px) * 4;
      colors.add(`${d[k]},${d[k + 1]},${d[k + 2]},${d[k + 3]}`);
      if (d[k + 3] > 10) opaque++;
      samples++;
    }
    return { width: c.width, height: c.height, unique: colors.size, opaqueRatio: opaque / samples };
  });
}
async function noOverflow(page, label) {
  const layout = await page.evaluate(() => ({ viewport: innerWidth, scroll: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), client: document.documentElement.clientWidth }));
  assert(layout.scroll <= layout.client + 2, `${label} 横向溢出 ${JSON.stringify(layout)}`);
  ok(`${label} 无横向溢出`, layout);
}
async function saveCanvas(page, filename) {
  const data = await page.evaluate(() => document.querySelector('canvas').toDataURL('image/png'));
  fs.writeFileSync(path.join(SHOTS, filename), Buffer.from(data.split(',')[1], 'base64'));
  results.screenshots.push(path.relative(ROOT, path.join(SHOTS, filename)));
}
async function fullShot(page, filename) {
  await page.screenshot({ path: path.join(SHOTS, filename), fullPage: true });
  results.screenshots.push(path.relative(ROOT, path.join(SHOTS, filename)));
}
function watch(page, label) {
  page.on('pageerror', e => results.errors.push(`${label} JS: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') results.errors.push(`${label} console: ${m.text()}`); });
}
async function open(page, name, viewport = { width: 1440, height: 1000, deviceScaleFactor: 1 }, query = 'trial=1') {
  await page.setViewport(viewport);
  const response = await page.goto(urlFor(name, query), { waitUntil: 'domcontentloaded' });
  assert(response.status() < 400, `HTTP ${response.status()}`);
  await page.waitForSelector('canvas');
  await sleep(200);
}
(async () => {
  const catalog = fs.readFileSync(path.join(ROOT, 'experiments.html'), 'utf8');
  for (const name of ['压缩空气引火仪_原图动态模拟.html', '空气推动瓶塞_原图动态模拟.html']) {
    assert(catalog.includes(`checkVip('${name}')`), `目录缺少 ${name}`);
    assert(fs.existsSync(path.join(ROOT, name)), `入口文件不存在 ${name}`);
  }
  ok('第十三章第2节两个目录入口与文件一一对应');
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(12000);
    watch(page, '引火仪');
    const compression = '压缩空气引火仪_原图动态模拟.html';
    await open(page, compression);
    let health = await canvasHealth(page);
    assert(health.unique > 30 && health.opaqueRatio > .99, JSON.stringify(health));
    ok('甲图默认Canvas非空', health);
    await noOverflow(page, '甲图桌面');
    await saveCanvas(page, '甲_默认Canvas.png');
    await fullShot(page, '甲_桌面默认.png');

    await page.click('#fastBtn');
    await page.waitForFunction(() => { const s = window.__compressionLab.state; return s.ignited && Math.abs(s.c - 12) < .02; }, { timeout: 2000 });
    let state = await page.evaluate(() => ({ ...window.__compressionLab.state }));
    assert(state.ignited && state.ignitionT >= 453.15 && Math.abs(state.c - 12) < .02, JSON.stringify(state));
    ok('甲图正例：快速下压点燃硝化棉', { c: state.c, ignitionT: state.ignitionT, ignitionC: state.ignitionT - 273.15 });
    await saveCanvas(page, '甲_快压点燃Canvas.png'); await fullShot(page, '甲_快压点燃.png');
    await page.click('#resetBtn');
    state = await page.evaluate(() => ({ ...window.__compressionLab.state }));
    assert(!state.ignited && state.c === 1 && Math.abs(state.T - 293.15) < .001);
    ok('甲图快压后复位');
    await page.click('#slowBtn');
    await page.waitForFunction(() => window.__compressionLab.state.c >= 11.999, { timeout: 6000 });
    state = await page.evaluate(() => ({ ...window.__compressionLab.state }));
    assert(!state.ignited && Math.abs(state.c - 12) < .02, JSON.stringify(state));
    ok('甲图反例：缓慢压到底不点燃', { c: state.c, endC: state.T - 273.15 });
    await saveCanvas(page, '甲_慢压未燃Canvas.png');
    await page.click('#resetBtn');

    const rect = await page.evaluate(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return { x: r.x, y: r.y, scale: r.width / 400 }; });
    await page.mouse.move(rect.x + 205 * rect.scale, rect.y + 128 * rect.scale);
    await page.mouse.down();
    await page.mouse.move(rect.x + 205 * rect.scale, rect.y + 232 * rect.scale, { steps: 5 });
    await sleep(260); await page.mouse.up();
    state = await page.evaluate(() => ({ ...window.__compressionLab.state }));
    assert(state.c > 10 && state.ignited, JSON.stringify(state));
    ok('甲图手柄拖拽与活塞联动', { c: state.c, ignited: state.ignited });
    const rigid = await page.evaluate(() => {
      const L = window.__compressionLab, G = L.G;
      const rodLength = c => (L.pistonY(c) - G.piston.headH) - (G.handle.restY + L.pistonY(c) - G.piston.restBottom + 7);
      return { rest: rodLength(1), max: rodLength(12), pistonAtMax: L.pistonY(12), gasBottom: G.tube.gasBottom };
    });
    assert(Math.abs(rigid.rest - rigid.max) < 1e-8 && rigid.pistonAtMax < rigid.gasBottom);
    ok('甲图活塞杆刚性且活塞不穿底板', rigid);
    await open(page, compression, { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await noOverflow(page, '甲图手机'); await fullShot(page, '甲_手机默认.png');

    watch(page, '瓶塞');
    const bottle = '空气推动瓶塞_原图动态模拟.html';
    await open(page, bottle);
    health = await canvasHealth(page);
    assert(health.unique > 30 && health.opaqueRatio > .99, JSON.stringify(health));
    ok('乙图默认Canvas非空', health);
    await noOverflow(page, '乙图桌面'); await saveCanvas(page, '乙_默认Canvas.png'); await fullShot(page, '乙_桌面默认.png');
    let mechanism = await page.evaluate(() => window.__bottleLab.hoseMetrics());
    assert(mechanism.startGap < .001 && mechanism.endGap < .001 && mechanism.maxSegmentRatio < 1.01 && mechanism.pointCount === 111, JSON.stringify(mechanism));
    ok('乙图静止软管为一根连续等长管线', mechanism);
    await page.click('#leakCheck');
    for (let i = 0; i < 6; i++) await page.click('#pumpBtn');
    await sleep(250);
    state = await page.evaluate(() => ({ ...window.__bottleLab.state }));
    assert(!state.popped && state.mist === 0 && state.p < 60, JSON.stringify(state));
    ok('乙图反例：导管漏气不跳塞、不生雾', { pumps: state.pumps, p: state.p, popped: state.popped });
    await page.click('#resetBtn'); await page.click('#leakCheck');
    for (let i = 0; i < 4; i++) await page.click('#pumpBtn');
    state = await page.evaluate(() => ({ ...window.__bottleLab.state }));
    assert(!state.popped && state.p === 48 && state.mist === 0, JSON.stringify(state));
    ok('乙图跳塞前无白雾', { pumps: state.pumps, p: state.p, mist: state.mist });
    await page.click('#pumpBtn'); await sleep(650);
    state = await page.evaluate(() => ({ ...window.__bottleLab.state }));
    assert(state.popped && state.p === 0 && state.T < 279.15 && state.mist > .05, JSON.stringify(state));
    ok('乙图正例：第5次打气跳塞，降温后生雾', { pumps: state.pumps, p: state.p, afterC: state.T - 273.15, mist: state.mist });
    mechanism = await page.evaluate(() => {
      const L = window.__bottleLab, G = L.G;
      const restSpan = Math.hypot(G.hose.start[0] - 140, G.hose.start[1] - 181);
      const cork = L.assemblyPoint([140, 181]), joint = L.assemblyPoint(G.hose.start);
      return { metrics: L.hoseMetrics(), restSpan, movingSpan: Math.hypot(joint[0] - cork[0], joint[1] - cork[1]), tubeTopY: L.assemblyPoint([140, G.glass.top])[1], corkY: cork[1], jointY: joint[1] };
    });
    assert(mechanism.metrics.startGap < .001 && mechanism.metrics.endGap < .001, JSON.stringify(mechanism));
    assert(mechanism.metrics.lengthError < .02 && mechanism.metrics.maxSegmentRatio < 1.08, JSON.stringify(mechanism));
    assert(Math.abs(mechanism.restSpan - mechanism.movingSpan) < .001 && mechanism.tubeTopY > 0, JSON.stringify(mechanism));
    ok('乙图冲塞后瓶塞与玻璃导管刚性整体运动', mechanism);
    ok('乙图冲塞后软管两端连接且长度保持', mechanism.metrics);
    await saveCanvas(page, '乙_跳塞生雾Canvas.png'); await fullShot(page, '乙_跳塞生雾.png');
    await page.click('#resetBtn');
    state = await page.evaluate(() => ({ ...window.__bottleLab.state }));
    assert(!state.popped && state.pumps === 0 && state.p === 0 && state.mist === 0);
    ok('乙图复位恢复瓶塞、气压和白雾');
    await open(page, bottle, { width: 1440, height: 1000, deviceScaleFactor: 1 }, 'trial=1&auto=1');
    await sleep(3400);
    state = await page.evaluate(() => ({ ...window.__bottleLab.state }));
    assert(state.popped && state.pumps === 5, JSON.stringify(state));
    ok('乙图auto=1自动完成完整因果链', { pumps: state.pumps, popped: state.popped });
    await open(page, bottle, { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await noOverflow(page, '乙图手机'); await fullShot(page, '乙_手机默认.png');

    assert.deepStrictEqual(results.errors, []);
    ok('两页浏览器Console与pageerror均为0');
    fs.writeFileSync(path.join(OUT, '验收结果.json'), JSON.stringify(results, null, 2));
    console.log(`\n${results.checks.length}项验收全部通过，结果：${path.relative(ROOT, OUT)}`);
  } catch (error) {
    results.failure = error.stack;
    fs.writeFileSync(path.join(OUT, '验收结果.json'), JSON.stringify(results, null, 2));
    console.error(error); process.exitCode = 1;
  } finally { await browser.close(); }
})();
