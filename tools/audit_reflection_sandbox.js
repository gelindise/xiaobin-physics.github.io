#!/usr/bin/env node
/**
 * 第四章《光现象》新增实验巡检脚本（光的反射演示仪.html + 光学沙盒.html）
 *
 * 用法：
 *   node tools/audit_reflection_sandbox.js
 *
 * 覆盖：
 *  1. 纯物理内核定律断言（Node 直接 require assets/optics-sandbox-physics.js，无需浏览器）。
 *  2. 自带临时 HTTP 静态服务器（随机本地端口，finally 自动关闭），在真实 HTTP 环境下验证
 *     FREE_EXPERIMENTS 免费白名单放行（不带 ?trial=1、未登录也不跳 login.html）。
 *  3. 正例、反例、重置回归、真实鼠标从器材栏拖入平面镜、撤销、多器材接力、像素非空与手机端零横向溢出。
 *
 * 依据 AGENTS.md「教材场景主动巡检」与 docs/实验巡检/主动巡检工作流.md 编写。
 */
'use strict';

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');

const ROOT = path.resolve(__dirname, '..');
const P = require(path.join(ROOT, 'assets/optics-sandbox-physics.js'));
const DEG = Math.PI / 180;

function mk(type, x, z, angle, extra) {
  return Object.assign({ id: `${type}_${Math.random().toString(36).slice(2, 8)}`, type, x, z, angle: angle || 0 }, extra || {});
}

// ============================================================================
// 第一部分：纯物理内核定律断言
// ============================================================================
function runPhysicsAssertions() {
  // 1. 反射定律：5°–80° 全区间扫描 i = r，且入射角测量精确等于设定角
  for (let a = 5; a <= 80; a += 5) {
    // 镜面在原点 angle=180（外法线沿 -X，面向 x<0 一侧）；激光从 (-240, 240*tan a) 射向原点 (0,0)
    const x0 = -240, z0 = 240 * Math.tan(a * DEG);
    // P.dirFromAngle(deg)：dx=cos(deg), dz=-sin(deg)。目标位移 (dx=240, dz=-z0) -> deg = atan2(z0, 240)
    const degFromDir = Math.atan2(z0, -x0) / DEG;
    const t = P.traceScene([
      mk('laser', x0, z0, degFromDir, { color: 'red', on: true }),
      mk('mirror', 0, 0, 180, { wMm: 500 }) // 镜面正面朝 -X，激光从 (-240, z0) 向右打到镜面
    ], { beamY: 72 });
    const evs = t.reflections.filter(e => e.itemId);
    assert(evs.length >= 1, `mirror reflection must occur at angle ${a}`);
    for (const e of evs) {
      assert(Math.abs(e.angleInDeg - e.angleOutDeg) < 1e-9, `i=r violated at ${a}: ${e.angleInDeg} vs ${e.angleOutDeg}`);
      assert(Math.abs(e.angleInDeg - a) < 1e-6, `angleIn mismatch at ${a}: got ${e.angleInDeg}`);
    }
  }
  console.log('PASS [物理1] 5°–80° 反射定律 i=r 与角度测量精确成立（误差 < 1e-6°）');

  // 2. 平面镜镜像点几何对称（关于前镀膜面严格对称、横向坐标不变）
  {
    const plate = mk('halfGlass', 10, -20, 30, { thk: 3 });
    const wx = 60, wz = 80;
    const off = plate.thk / 2;
    const locObj = P.worldToLocal(plate, wx, wz);
    const img = P.mirrorImagePoint(plate, wx, wz, off);
    const locImg = P.worldToLocal(plate, img.x, img.z);
    assert(Math.abs((locObj.lx - off) + (locImg.lx - off)) < 1e-9, 'symmetry distance to coating face');
    assert(Math.abs(locObj.lz - locImg.lz) < 1e-9, 'lateral alignment invariant');
  }
  console.log('PASS [物理2] 平面镜前镀膜面镜像对称几何精确成立');

  // 3. 平行平板玻璃 Snell 折射 + 侧移与厚度成正比 + 出射与入射严格平行
  const lateralShiftOf = (thk) => {
    const slab = mk('halfGlass', 0, 0, 60, { thk, wMm: 220, reflRate: 0.5, doubleCoat: false });
    const t = P.traceScene([mk('laser', -200, 0, 0, { color: 'red', on: true }), slab], { beamY: 72 });
    const segs = [];
    for (const p of t.paths) {
      for (let i = 0; i < p.pts.length - 1; i++) {
        const A = p.pts[i], B = p.pts[i + 1];
        const dx = B.x - A.x, dz = B.z - A.z, len = Math.hypot(dx, dz);
        segs.push({ A, B, dx, dz, len });
      }
    }
    const inSeg = segs.find(s => s.A.x < -180 && s.dx > 50 && s.len > 40);
    const outCands = segs.filter(s => s !== inSeg && s.A.x > -40 && s.A.x < 80 && s.dx > 40 && s.len > 40);
    outCands.sort((a, b) => b.len - a.len);
    const outSeg = outCands[0];
    assert(inSeg && outSeg, 'both incident and transmitted segments exist');
    const ux = outSeg.dx / outSeg.len, uz = outSeg.dz / outSeg.len;
    // 入射线沿 z≈0 方向 (1,0)，两平行线间精确垂直距离 = |(outA - inA) x u_out|
    const vx = outSeg.A.x - inSeg.A.x, vz = outSeg.A.z - inSeg.A.z;
    const absOffset = Math.abs(vx * uz - vz * ux);
    const dot = (inSeg.dx * outSeg.dx + inSeg.dz * outSeg.dz) / (inSeg.len * outSeg.len);
    return { absOffset, dot };
  };
  const g3 = lateralShiftOf(3), g20 = lateralShiftOf(20);
  assert(g3.dot > 0.99999 && g20.dot > 0.99999, `outgoing parallel to incident: ${g3.dot}, ${g20.dot}`);
  const ratio = g20.absOffset / g3.absOffset;
  assert(Math.abs(ratio - 20 / 3) / (20 / 3) < 0.05, `lateral shift proportional to thickness: ratio=${ratio}`);
  // Snell 理论值：玻璃 angle=60 使法线与 +X 成 60°，入射光沿 +X 相对法线的入射角 i = 60°（与板面夹角才是 30°），n = 1.5
  const iDeg = 60, rSnell = Math.asin(Math.sin(iDeg * DEG) / 1.5) / DEG;
  const expected3 = 3 * Math.sin((iDeg - rSnell) * DEG) / Math.cos(rSnell * DEG);
  assert(Math.abs(g3.absOffset - expected3) < 0.005, `Snell lateral shift theory ${expected3.toFixed(4)} vs traced ${g3.absOffset.toFixed(4)}`);
  // 直接用 glassEvents 界面记录检验 n1*sin(i) = n2*sin(r)
  {
    const tSnell = P.traceScene([mk('laser', -200, 0, 0, { color: 'red', on: true }), mk('halfGlass', 0, 0, 60, { thk: 3, wMm: 220, reflRate: 0.5, doubleCoat: false })], { beamY: 72 });
    const evs = (tSnell.glassEvents || []).filter(e => e.enteringGlass && e.n1 && e.n2);
    assert(evs.length >= 1, 'glassEvents recorded entering interface');
    // 找玻璃内部折线段，计算其方向角并与法线求夹角
    const innerSegAngles = [];
    for (const p of tSnell.paths) {
      for (let k = 0; k < p.pts.length - 1; k++) {
        const A = p.pts[k], B = p.pts[k + 1];
        if (A.x > -30 && B.x < 30 && Math.hypot(B.x - A.x, B.z - A.z) < 20 && Math.hypot(B.x - A.x, B.z - A.z) > 0.5) {
          innerSegAngles.push(Math.atan2(-(B.z - A.z), B.x - A.x) / DEG);
        }
      }
    }
    const e0 = evs[0];
    const normalDeg = 60; // 法线局部 +X 的世界方向角
    const bestDiff = Math.min(...innerSegAngles.map(a => {
      const rDeg = Math.abs(((a - normalDeg + 540) % 360) - 180); // 方向角与法线夹角（取折入锐角/钝角归一）
      const rSmall = rDeg > 90 ? 180 - rDeg : rDeg;
      return Math.abs(e0.n1 * Math.sin(e0.angleInDeg * DEG) - e0.n2 * Math.sin(rSmall * DEG));
    }));
    assert(bestDiff < 1e-6, `Snell n1*sin(i)=n2*sin(r) residual=${bestDiff}`);
  }
  console.log(`PASS [物理3] 玻璃 Snell 折射平行侧移与厚度成正比（3mm: ${g3.absOffset.toFixed(3)}mm，20mm: ${g20.absOffset.toFixed(3)}mm，Snell 理论 ${expected3.toFixed(3)}mm）`);

  // 4. 薄透镜成像五区公式
  {
    const f = 150;
    const i1 = P.lensImagingInfo(f, 450);
    const i2 = P.lensImagingInfo(f, 300);
    const i3 = P.lensImagingInfo(f, 225);
    const i4 = P.lensImagingInfo(f, 150);
    const i5 = P.lensImagingInfo(f, 100);
    assert(i1.real && Math.abs(i1.v - 225) < 1e-6 && Math.abs(i1.m) < 1, 'u>2f real diminished');
    assert(i2.real && Math.abs(i2.v - 300) < 1e-6 && Math.abs(Math.abs(i2.m) - 1) < 1e-6, 'u=2f equal');
    assert(i3.real && Math.abs(i3.v - 450) < 1e-6 && Math.abs(i3.m) > 1.9, 'f<u<2f enlarged real');
    assert(!i4.real, 'u=f no real image');
    assert(!i5.real && i5.v < 0 && Math.abs(i5.m) > 1, 'u<f virtual magnified');
  }
  console.log('PASS [物理4] 薄透镜五区成像规律（u>2f / u=2f / f<u<2f / u=f / u<f）全部正确');

  // 5. 光屏不透光反例：正对光屏打激光，光被截停在屏面，不穿到屏后区域
  {
    const t = P.traceScene([
      mk('laser', 200, 0, 180, { color: 'red', on: true }), // 从 x=200 朝 -X 射向屏
      mk('screen', 0, 0, 0)                                 // 屏外法线 +X 迎向激光
    ], { beamY: 72 });
    assert(Object.keys(t.screenHits).length === 1, 'front screen receives laser');
    for (const p of t.paths) {
      for (const pt of p.pts) {
        assert(!(pt.x < -8 && Math.abs(pt.z) < 60), `ray leaked behind opaque screen to (${pt.x},${pt.z})`);
      }
    }
  }
  console.log('PASS [物理5] 光屏不透光承接反例成立（光束被屏截住，不穿到屏后）');

  // 6. 平铺测量工具不挡光（高度远低于 beamY=72）
  {
    const t = P.traceScene([
      mk('laser', -200, 0, 0, { color: 'red', on: true }),
      mk('gridPaper', 0, 0, 0), mk('ruler', 0, 0, 0), mk('protractor', 0, 0, 0),
      mk('triangleRuler', 0, 0, 0), mk('pencil', 0, 0, 5),
      mk('screen', 200, 0, 180)
    ], { beamY: 72 });
    const scrId = Object.keys(t.screenHits).find(id => id.startsWith('screen_'));
    assert(scrId && t.screenHits[scrId].length >= 1, 'flat tools must not block horizontal beam');
    assert(Math.max(...t.screenHits[scrId].map(h => Math.abs(h.localZ))) < 0.1, 'beam still straight along z=0');
  }
  console.log('PASS [物理6] 方格纸/直尺/量角器/三角尺/铅笔平铺桌面不挡光');

  // 7. 多器材接力端到端：laser3 -> 45° 平面镜 -> 半反玻璃 -> 透镜会聚 + 侧屏 3 光斑
  {
    const items = [
      mk('laser3', -180, 150, 0, { color: 'green', on: true, spacing: 13 }),
      mk('mirror', -40, 150, 135, { wMm: 130 }),
      mk('halfGlass', -40, 55, 135, { thk: 3, wMm: 150, reflRate: 0.5, doubleCoat: false }),
      mk('deskScreen', 155, 55, 180),
      mk('lens', -40, -45, 90, { f: 100, aperture: 44, concave: false }),
      mk('screen', -40, -145, -90)
    ];
    const t = P.traceScene(items, { beamY: 72, boundX: 880, boundZ: 600 });
    const m = items[1], ds = items[3], scr = items[5];
    const mRefl = t.reflections.filter(e => e.itemId === m.id);
    assert.strictEqual(mRefl.length, 3, 'M1 reflects 3 rays');
    assert(mRefl.every(e => Math.abs(e.angleInDeg - e.angleOutDeg) < 1e-9 && Math.abs(e.angleInDeg - 45) < 1e-6), 'M1 i=r=45');
    const mainHits = (t.screenHits[scr.id] || []).filter(h => h.intensity > 0.1);
    assert.strictEqual(mainHits.length, 3, 'main screen receives 3 primary rays');
    assert(Math.max(...mainHits.map(h => Math.abs(h.localZ))) < 1e-6, 'main rays converge to focal point localZ=0');
    const sideHits = (t.screenHits[ds.id] || []).filter(h => h.intensity > 0.1);
    assert.strictEqual(sideHits.length, 3, 'side screen receives 3 primary reflected rays');
    assert(mainHits[0].intensity + sideHits[0].intensity <= 1.0 + 1e-6, 'energy split <= input');
  }
  console.log('PASS [物理7] 多器材接力链（转向→分光→会聚）数值与能量守恒正确');
}

// ============================================================================
// 第二部分：临时 HTTP 静态服务器 + 浏览器全链路验收
// ============================================================================
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml'
};

function startStaticServer() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      if (urlPath === '/favicon.ico') { res.writeHead(204); res.end(); return; }
      const rel = urlPath === '/' ? '/index.html' : urlPath;
      const file = path.normalize(path.join(ROOT, rel));
      if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
      fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); res.end('Not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function waitUntil(page, fnStr, timeoutMs = 45000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const ok = await page.evaluate(fnStr);
    if (ok) return;
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('waitUntil timeout: ' + fnStr);
}

async function runBrowserAssertions(baseUrl) {
  const browser = await puppeteer.launch({
    headless: 'new', protocolTimeout: 90000,
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader', '--use-angle=swiftshader']
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 940, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('console', m => {
      if (m.type() === 'error') {
        const txt = m.text();
        if (/404|favicon|Failed to load resource/i.test(txt)) return;
        errors.push('console: ' + txt.slice(0, 200));
      }
    });

    // ---- A. 光的反射演示仪 ----
    const resp1 = await page.goto(`${baseUrl}/${encodeURIComponent('光的反射演示仪.html')}`, { waitUntil: 'load', timeout: 60000 });
    assert.strictEqual(resp1.status(), 200, '光的反射演示仪 HTTP 200');
    await waitUntil(page, '!!window.__reflDemo');
    assert(!page.url().includes('login.html'), '演示仪免费白名单：不带 ?trial 且未登录不跳 login');
    console.log('PASS [演示仪] HTTP 访问 200、免费白名单放行未跳登录');

    const st0 = await page.evaluate(() => {
      const d = window.__reflDemo;
      d.reset();
      const s = d.getState();
      d.canvasStats();
      return { s, urlLen: document.getElementById('simCanvas').toDataURL('image/png').length };
    });
    assert(Math.abs(st0.s.iDeg - 40) < 0.01 && Math.abs(st0.s.rDeg - 40) < 0.01, 'default i=r=40');
    assert(st0.urlLen > 30000, '3D canvas non-empty render');

    const foldCheck = await page.evaluate(() => {
      const d = window.__reflDemo;
      const s0 = d.getState();
      d.setFold(45);
      const s1 = d.getState();
      return { f1: s1.traceIntensity, dOutSame: Math.hypot(s1.dOut.x - s0.dOut.x, s1.dOut.y - s0.dOut.y, s1.dOut.z - s0.dOut.z) < 1e-9 };
    });
    assert(foldCheck.f1 < 1e-4 && foldCheck.dOutSame, 'fold right panel removes board trace while spatial beam unchanged: ' + JSON.stringify(foldCheck));

    const revCheck = await page.evaluate(() => {
      const d = window.__reflDemo;
      d.setFold(0);
      d.toggleReverse(true, false);
      const s = d.getState();
      d.reset();
      const sr = d.getState();
      return { revDeg: s.reverse, afterFold: sr.foldDeg, afterRevOn: sr.reverseOn };
    });
    assert(revCheck.revDeg != null && revCheck.revDeg < 1e-6, 'reversibility coaxial deviation < 1e-6°');
    assert.strictEqual(revCheck.afterFold, 0, 'reset fold=0');
    assert.strictEqual(revCheck.afterRevOn, false, 'reset reverse off');
    console.log('PASS [演示仪] 正例共面、反例折板、光路可逆、一键重置全部通过');

    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await new Promise(r => setTimeout(r, 800));
    const mRefl = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, ww: window.innerWidth }));
    assert(mRefl.sw <= mRefl.ww + 2, `演示仪手机端横向溢出: ${JSON.stringify(mRefl)}`);
    await page.setViewport({ width: 1440, height: 940, deviceScaleFactor: 1 });
    console.log('PASS [演示仪] 手机端 390×844 无横向溢出');

    // ---- B. 光学沙盒 ----
    const resp2 = await page.goto(`${baseUrl}/${encodeURIComponent('光学沙盒.html')}`, { waitUntil: 'load', timeout: 60000 });
    assert.strictEqual(resp2.status(), 200, '光学沙盒 HTTP 200');
    await waitUntil(page, '!!(window.__sandbox && window.__sandbox.state.lastTrace)');
    assert(!page.url().includes('login.html'), '光学沙盒免费白名单放行未跳登录');
    await waitUntil(page, 'window.__sandbox.thumbUrls && window.__sandbox.catalog && Object.keys(window.__sandbox.thumbUrls).length >= window.__sandbox.catalog.length', 60000);
    console.log('PASS [沙盒] HTTP 访问 200、免费白名单放行、全部器材卡缩略图按目录卡数完整生成');

    // 真实鼠标从器材栏拖入平面镜 + 撤销
    await page.evaluate(() => document.querySelector('#presetsBar .preset-btn[data-preset="空实验台"]').click());
    await page.evaluate(() => window.__sandbox.setPaused(true));
    const cardBox = await page.evaluate(() => {
      const el = document.querySelector('.tool-card[data-type="mirror"]');
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 40) };
    });
    const targetClient = await page.evaluate(() => {
      const c = document.getElementById('simCanvas').getBoundingClientRect();
      const p = window.__sandbox.project(120, 0, -80);
      return { x: c.left + p.x, y: c.top + p.y };
    });
    await page.mouse.move(cardBox.x, cardBox.y);
    await page.mouse.down();
    for (let k = 1; k <= 8; k++) {
      await page.mouse.move(cardBox.x + (targetClient.x - cardBox.x) * k / 8, cardBox.y + (targetClient.y - cardBox.y) * k / 8);
      await new Promise(r => setTimeout(r, 25));
    }
    await page.mouse.up();
    await page.evaluate(() => { window.__sandbox.traceNow(); window.__sandbox.renderNow(); });
    const afterLibDrag = await page.evaluate(() => {
      const m = window.__sandbox.state.items.find(i => i.type === 'mirror');
      return { count: window.__sandbox.state.items.length, mirrorPos: m ? { x: m.x, z: m.z } : null };
    });
    assert(afterLibDrag.count === 1 && afterLibDrag.mirrorPos, 'Mirror added via catalog drag onto 0-item empty bench: ' + JSON.stringify(afterLibDrag));
    assert(Math.hypot(afterLibDrag.mirrorPos.x - 120, afterLibDrag.mirrorPos.z - (-80)) < 45, 'dropped near target world point');

    await page.evaluate(() => document.querySelector('#undoBtn').click());
    await page.evaluate(() => window.__sandbox.setPaused(true));
    const afterUndo = await page.evaluate(() => window.__sandbox.state.items.length);
    assert.strictEqual(afterUndo, 0, 'Undo restores blank 0-item bench');
    console.log('PASS [沙盒] 真实鼠标从器材栏拖入平面镜 + 撤销恢复正常');

    // 多器材接力联动 + 三维像素非空
    await page.evaluate(() => document.querySelector('#presetsBar .preset-btn[data-preset="多器材接力"]').click());
    await page.evaluate(() => { window.__sandbox.setPaused(true); window.__sandbox.traceNow(); window.__sandbox.renderNow(); });
    await new Promise(r => setTimeout(r, 400));
    const relay = await page.evaluate(() => {
      const sb = window.__sandbox;
      sb.renderNow();
      const gl = sb.renderer.getContext();
      const px = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let lit = 0, green = 0;
      for (let i = 0; i < px.length; i += 16) {
        if (px[i] + px[i + 1] + px[i + 2] > 120) lit++;
        if (px[i + 1] > 170 && px[i] < 120) green++;
      }
      const scr = sb.state.items.find(i => i.type === 'screen');
      const hits = (sb.state.lastTrace.screenHits[scr.id] || []).filter(h => h.intensity > 0.1);
      return { lit, green, mainMaxLz: Math.max(...hits.map(h => Math.abs(h.localZ))), mainN: hits.length };
    });
    assert(relay.mainN === 3 && relay.mainMaxLz < 0.1, 'relay focus on main screen: ' + JSON.stringify(relay));
    assert(relay.lit > 5000 && relay.green > 40, '3D canvas renders bright instrument pixels and green beam pixels: ' + JSON.stringify(relay));
    console.log('PASS [沙盒] 多器材接力主屏焦点精确汇聚 + 三维像素非空且含绿色光束像素');

    // 三处体验修复回归：默认空白 0 件、顶栏 Logo 不溢出、全屏只留器材栏+画布
    const triFix = await page.evaluate(async () => {
      const sb = window.__sandbox;
      sb.preset('空实验台');
      sb.setPaused(true);
      const logoR = document.querySelector('header.bin-topbar img').getBoundingClientRect();
      const defaultItems = sb.state.items.length;
      const defaultPreset = sb.state.activePreset;
      sb.enterFullscreen();
      await new Promise(r => setTimeout(r, 150));
      const vis = sel => getComputedStyle(document.querySelector(sel)).display !== 'none';
      const fsState = {
        isFs: sb.isFullscreen(),
        libVis: vis('.lib-panel'), stageVis: vis('#stageCol'),
        sideHidden: !vis('.side-panel'), headHidden: !vis('.bench-head'), barHidden: !vis('header.bin-topbar')
      };
      sb.exitFullscreen();
      return { logoH: logoR.height, logoW: logoR.width, defaultItems, defaultPreset, fsState, exitOk: !sb.isFullscreen() };
    });
    assert(triFix.logoH <= 40 && triFix.logoW <= 240, 'topbar logo constrained: ' + JSON.stringify(triFix));
    assert(triFix.defaultItems === 0 && triFix.defaultPreset === '空实验台', 'default bench must be blank: ' + JSON.stringify(triFix));
    assert(triFix.fsState.isFs && triFix.fsState.libVis && triFix.fsState.stageVis &&
      triFix.fsState.sideHidden && triFix.fsState.headHidden && triFix.fsState.barHidden && triFix.exitOk,
      'fullscreen only lib+stage: ' + JSON.stringify(triFix));
    console.log('PASS [沙盒三修复] 默认 0 件空实验台、Logo 尺寸受控、全屏仅器材栏+画布且可退出');

    // 手机端
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await new Promise(r => setTimeout(r, 900));
    const mSb = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, ww: window.innerWidth }));
    assert(mSb.sw <= mSb.ww + 2, `沙盒手机端横向溢出: ${JSON.stringify(mSb)}`);
    console.log('PASS [沙盒] 手机端 390×844 无横向溢出');

    assert.strictEqual(errors.length, 0, 'Browser JS/console errors must be 0: ' + errors.join(' | '));
    console.log('PASS 全程 0 JS 报错、0 未预期 console error');
  } finally {
    await browser.close();
  }
}

(async () => {
  runPhysicsAssertions();
  if (process.argv.includes('--physics-only')) {
    console.log('\n✅ 纯物理内核 7 项断言全部通过（--physics-only）');
    return;
  }
  const server = await startStaticServer();
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`临时静态服务器已启动: ${baseUrl}（测试结束自动关闭）`);
  try {
    await runBrowserAssertions(baseUrl);
  } finally {
    server.close();
  }
  console.log('\n✅ 光的反射演示仪 & 光学沙盒 全部巡检通过（物理定律 + HTTP 免费门禁 + 正反例 + 重置 + 交互 + 手机端 + 0 报错）');
})().catch(err => {
  console.error('巡检失败:', err);
  process.exit(1);
});
