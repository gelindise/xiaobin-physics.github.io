#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'docs/实验巡检/九年级全一册/既有核心场景');
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
function check(name, pass, detail) { results.push({ name, pass: !!pass, detail }); }
(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  async function pageFor(file, hook) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setViewport({ width: 1440, height: 1000 });
    await page.goto('http://127.0.0.1:8123/' + encodeURIComponent(file) + '?trial=1', { waitUntil: 'networkidle0' });
    await page.waitForFunction(h => !!window[h], {}, hook);
    return { page, errors };
  }
  async function finish(file, page, errors) {
    check(file + '：无脚本错误', errors.length === 0, errors);
    await page.setViewport({ width: 390, height: 844 });
    await new Promise(r => setTimeout(r, 250));
    const mobile = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth > innerWidth, controls: document.querySelectorAll('button,input,select').length }));
    check(file + '：390px 无横向溢出且控件保留', !mobile.overflow && mobile.controls > 0, mobile);
    await page.close();
  }
  {
    const { page, errors } = await pageFor('分子热运动立体模型.html', '__mtm');
    await page.evaluate(() => { __mtm.resetAll(); [...document.querySelectorAll('button')].find(b => b.textContent.includes('低温 100 K')).click(); });
    await new Promise(r => setTimeout(r, 300));
    const low = await page.evaluate(() => ({ T: __mtm.gasTempK(), v: __mtm.vrmsOf(__mtm.gasTempC()) }));
    await page.evaluate(() => { [...document.querySelectorAll('button')].find(b => b.textContent.includes('高温 1000 K')).click(); });
    await new Promise(r => setTimeout(r, 300));
    const high = await page.evaluate(() => ({ T: __mtm.gasTempK(), v: __mtm.vrmsOf(__mtm.gasTempC()) }));
    check('分子热运动：高温下分子平均速率增大', near(low.T, 100, .2) && near(high.T, 1000, .2) && high.v > low.v, { low, high });
    const force = await page.evaluate(() => { __mtm.setPhase('force'); const r = __mtm.CONST.R0; return { near: __mtm.fNetOf(r * .8), far: __mtm.fNetOf(r * 1.2), r }; });
    check('分子热运动：近距排斥、远距吸引', force.near > 0 && force.far < 0, force);
    await finish('分子热运动立体模型.html', page, errors);
  }
  {
    const { page, errors } = await pageFor('改变内能的方式立体模型.html', '__ice');
    const press = await page.evaluate(() => {
      __ice.resetAll(); __ice.autoPress(true); const fastRun = __ice.runUntil(() => !__ice.state.auto, 6);
      const fast = { burnt: __ice.state.cottonBurnt, T: __ice.state.T, run: fastRun };
      __ice.autoPress(false); const slowRun = __ice.runUntil(() => !__ice.state.auto, 6);
      return { fast, slow: { burnt: __ice.state.cottonBurnt, T: __ice.state.T, run: slowRun } };
    });
    check('做功改变内能：快速压缩点燃、缓慢压缩形成反例', press.fast.burnt && !press.slow.burnt && press.fast.T > press.slow.T, press);
    const bottle = await page.evaluate(() => {
      __ice.setMode('bottle'); const before = __ice.state.Tb; let n = 0;
      while (!__ice.state.corkOff && n++ < 20) __ice.pumpOnce();
      const popped = __ice.state.corkOff, after = __ice.state.Tb;
      const mist = __ice.runUntil(() => __ice.state.mist > .1, 5);
      return { before, after, popped, n, mist: __ice.state.mist, run: mist };
    });
    check('气体对外做功：冲塞后降温并出现白雾', bottle.popped && bottle.after < bottle.before && bottle.mist > .1, bottle);
    check('做功改变内能：复位可重新实验', await page.evaluate(() => { __ice.setMode('compress'); __ice.resetAll(); return !__ice.state.cottonBurnt && __ice.state.T === __ice.CONST.T0K && __ice.state.c === 1; }), null);
    await finish('改变内能的方式立体模型.html', page, errors);
  }
  {
    const { page, errors } = await pageFor('比热容立体模型.html', '__shc');
    const heat = await page.evaluate(() => {
      __shc.setMode('material'); const keys = Object.keys(__shc.MATS).sort((a, b) => __shc.MATS[b].c - __shc.MATS[a].c);
      __shc.setMat(1, keys[0]); __shc.setMat(2, keys[keys.length - 1]);
      const control = __shc.controlCheck(); __shc.startHeat(); const run = __shc.finishRun();
      return { highC: keys[0], lowC: keys[keys.length - 1], control, run, dHigh: run.T1 - __shc.CONST.T0, dLow: run.T2 - __shc.CONST.T0 };
    });
    check('比热容：同质量同功率同时间，高比热容物质升温更小', heat.control.ok && heat.dLow > heat.dHigh && heat.dHigh > 0, heat);
    const invalid = await page.evaluate(() => { __shc.setMat(2, __shc.state.mat1); return __shc.controlCheck(); });
    check('比热容：同种物质不能冒充材料对照', !invalid.ok && invalid.issues.some(x => x.includes('同一种物质')), invalid);
    check('比热容：复位后控制条件恢复', await page.evaluate(() => { __shc.resetAll(); return __shc.controlCheck().ok && __shc.state.t === 0; }), null);
    await finish('比热容立体模型.html', page, errors);
  }
  {
    const { page, errors } = await pageFor('串并联电路中电流的规律立体模型.html', '__CCK');
    const x = await page.evaluate(() => {
      __CCK.resetAll(); __CCK.setSwitch(true); const series = __CCK.currents();
      __CCK.toggleLamp('L1'); const broken = __CCK.currents(); __CCK.resetAll();
      __CCK.setMode('parallel'); __CCK.setSwitch(true); const parallel = __CCK.currents();
      __CCK.setSwitch(false); const open = __CCK.currents();
      return { series, broken, parallel, open, reset: (__CCK.resetAll(), __CCK.currents()) };
    });
    check('电流规律：串联处处相等', x.series.A > 0 && near(x.series.A, x.series.B) && near(x.series.B, x.series.C), x.series);
    check('电流规律：并联干路等于支路之和', x.parallel.A > 0 && near(x.parallel.A, x.parallel.B + x.parallel.C), x.parallel);
    check('电流规律：拧下串联灯泡与断开开关均使电流为零', [x.broken, x.open].every(c => c.A === 0 && c.B === 0 && c.C === 0), { broken: x.broken, open: x.open });
    check('电流规律：复位回到安全初态', x.reset.A === 0 && x.reset.B === 0 && x.reset.C === 0, x.reset);
    await finish('串并联电路中电流的规律立体模型.html', page, errors);
  }
  {
    const { page, errors } = await pageFor('串并联电路中电压的规律立体模型.html', '__VLT');
    const x = await page.evaluate(() => {
      __VLT.resetAll(); __VLT.setSwitch(true); const series = { L1: __VLT.voltsOf('L1'), L2: __VLT.voltsOf('L2'), S: __VLT.voltsOf('SRC') };
      __VLT.setMode('parallel'); const parallel = { L1: __VLT.voltsOf('L1'), L2: __VLT.voltsOf('L2'), S: __VLT.voltsOf('SRC') };
      __VLT.setSwitch(false); const open = { L1: __VLT.voltsOf('L1'), L2: __VLT.voltsOf('L2'), S: __VLT.voltsOf('SRC') };
      return { series, parallel, open, reset: (__VLT.resetAll(), { closed: __VLT.state.swClosed, outL1: __VLT.state.outL1, outL2: __VLT.state.outL2, probe: __VLT.state.probe }) };
    });
    check('电压规律：串联各用电器电压之和等于电源电压', near(x.series.L1 + x.series.L2, x.series.S) && x.series.S > 0, x.series);
    check('电压规律：并联各支路电压等于电源电压', near(x.parallel.L1, x.parallel.S) && near(x.parallel.L2, x.parallel.S), x.parallel);
    check('电压规律：断路时灯压为零而电源电压仍在', x.open.L1 === 0 && x.open.L2 === 0 && x.open.S > 0, x.open);
    check('电压规律：复位当前实验并恢复断路', !x.reset.closed && !x.reset.outL1 && !x.reset.outL2 && x.reset.probe === 'L1', x.reset);
    await finish('串并联电路中电压的规律立体模型.html', page, errors);
  }
  {
    const { page, errors } = await pageFor('电流与电压和电阻的关系立体模型.html', '__OVL');
    const x = await page.evaluate(() => {
      __OVL.resetAll(); const r = __OVL.state.R, slide = __OVL.state.slide, wire = __OVL.state.wire;
      __OVL.setCells(1); const one = { U: __OVL.readingU(), I: __OVL.readingI() };
      __OVL.setCells(2); const two = { U: __OVL.readingU(), I: __OVL.readingI() };
      __OVL.setCells(3); const three = { U: __OVL.readingU(), I: __OVL.readingI() };
      __OVL.setClosed(false); const open = { U: __OVL.readingU(), I: __OVL.readingI() };
      __OVL.resetAll(); return { r, slide, wire, one, two, three, open, reset: { cells: __OVL.state.cells, closed: __OVL.state.closed } };
    });
    const ratio = (a, b) => near(a.U * 2, b.U, 1e-6) && near(a.I * 2, b.I, 1e-6);
    check('欧姆探究：电阻及变阻器不变时，U 与 I 同步成倍变化', ratio(x.one, x.two) && x.two.U > 0 && near(x.three.U / x.two.U, 1.5), x);
    check('欧姆探究：断路反例电流为零', x.open.I === 0, x.open);
    check('欧姆探究：复位恢复默认对照', x.reset.cells === 2 && x.reset.closed, x.reset);
    await finish('电流与电压和电阻的关系立体模型.html', page, errors);
  }
  {
    const { page, errors } = await pageFor('电流过大的原因立体模型.html', '__JTC');
    const x = await page.evaluate(() => {
      __JTC.resetAll(); __JTC.setSwitch('main', true); __JTC.setSwitch('air', true); __JTC.setAllLoads(false);
      const off = { I: __JTC.mainCurrent(), P: __JTC.connectedPowerW() };
      __JTC.setAllLoads(true); const loads = { I: __JTC.mainCurrent(), P: __JTC.connectedPowerW() };
      __JTC.setSwitch('short', true); const short = { I: __JTC.mainCurrent(), shortI: __JTC.shortCurrentA() };
      __JTC.setSwitch('main', false); const cut = { I: __JTC.mainCurrent(), P: __JTC.meterPowerW() };
      __JTC.resetAll(); return { off, loads, short, cut, resetMain: __JTC.state.sw.main };
    });
    check('生活用电：用电器总功率增大使干路电流增大', x.loads.P > x.off.P && x.loads.I > x.off.I && x.off.I === 0, x);
    check('生活用电：短路电流远大于正常负载电流', x.short.I > x.loads.I && x.short.shortI > x.loads.I, x.short);
    check('生活用电：断开总开关与复位可用', x.cut.I === 0 && x.cut.P === 0 && x.resetMain, x.cut);
    await finish('电流过大的原因立体模型.html', page, errors);
  }
  {
    const { page, errors } = await pageFor('电能表与空气开关.html', '__wb');
    const x = await page.evaluate(() => {
      __wb.resetAll(); __wb.setClosed(true); const id = Object.keys(__wb.LOADS)[0]; __wb.setLoad(id, true);
      const before = __wb.readingOf(); __wb.advance(10); const run = { reading: __wb.readingOf(), I: __wb.effCurrent(), P: __wb.powerW() };
      __wb.setClosed(false); const stopped = __wb.readingOf(); __wb.advance(10);
      return { id, before, run, stopped, afterOpen: __wb.readingOf(), openI: __wb.effCurrent(), openP: __wb.powerW() };
    });
    check('电能表：负载通电后电能累计且 P=UI', x.run.reading > x.before && x.run.I > 0 && near(x.run.P, 220 * x.run.I, 1e-6), x);
    check('电能表：断路后读数与功率停止变化', x.afterOpen === x.stopped && x.openI === 0 && x.openP === 0, x);
    await finish('电能表与空气开关.html', page, errors);
  }
  {
    const { page, errors } = await pageFor('电功率立体模型.html', '__PL');
    const x = await page.evaluate(() => { __PL.resetAll(); const values = [2, 2.5, 3].map(U => { __PL.setU(U); return { U: __PL.U, I: __PL.I, P: __PL.P }; }); __PL.setClosed(false); const open = { I: __PL.I, P: __PL.P }; return { values, open }; });
    check('电功率：0.8U、U、1.2U 三档 P=UI', x.values.every(v => near(v.P, v.U * v.I, 1e-9)) && x.values[0].P < x.values[1].P && x.values[1].P < x.values[2].P, x.values);
    check('电功率：断开后电流和功率均为零', x.open.I === 0 && x.open.P === 0, x.open);
    await page.setViewport({ width: 390, height: 844 }); await new Promise(r => setTimeout(r, 250));
    const layout = await page.evaluate(() => { const c = document.querySelector('#pl-canvas').getBoundingClientRect(), b = document.querySelector('.stage-bar').getBoundingClientRect(); return { gap: Math.abs(c.bottom - b.top), overflow: document.documentElement.scrollWidth > innerWidth, barHeight: b.height }; });
    check('电功率：手机画布不覆盖底部操作条', layout.gap <= 2.1 && !layout.overflow && layout.barHeight >= 60, layout);
    check('电功率立体模型.html：无脚本错误', errors.length === 0, errors); await page.close();
  }
  {
    const { page, errors } = await pageFor('javalab_输电模拟.html', '__transmissionLab');
    const x = await page.evaluate(() => {
      const L = __transmissionLab; L.reset(); const initial = L.getState();
      L.set(0, 220, 220); const raised = L.getState();
      L.reset(); L.set(0, 110, 440); const resistance = L.getState(); L.reset();
      return { initial, raised, resistance, reset: L.getState() };
    });
    check('高压输电：升压后线路损耗按电流平方下降', x.raised[0].loss < x.initial[0].loss && near(x.raised[0].loss, 2.2), x);
    check('高压输电：电阻加倍时同电流下损耗加倍', near(x.resistance[0].loss, x.initial[0].loss * 2), x.resistance[0]);
    check('高压输电：复位恢复默认对照', x.reset[0].voltage === x.initial[0].voltage && near(x.reset[0].loss, x.initial[0].loss), x.reset[0]);
    await finish('javalab_输电模拟.html', page, errors);
  }
  await browser.close();
  const summary = { total: results.length, passed: results.filter(r => r.pass).length, failed: results.filter(r => !r.pass).length, results };
  fs.writeFileSync(path.join(OUT, '场景验证结果.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  if (summary.failed) process.exitCode = 1;
})().catch(e => { console.error(e); process.exit(1); });
