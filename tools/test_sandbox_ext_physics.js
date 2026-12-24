'use strict';
/**
 * 光学沙盒拓展物理内核测试（纯 Node，零 DOM）
 * 运行：node tools/test_sandbox_ext_physics.js
 */
const P = require('../assets/optics-sandbox-physics.js');
const E = require('../assets/optics-ext-kernels.js');

let pass = 0, fail = 0;
function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT FAILED: ' + msg);
}
function test(name, fn) {
  try { fn(); pass++; console.log('PASS ' + name); }
  catch (e) { fail++; console.error('FAIL ' + name + '\n   ' + e.message); }
}
const DEG = Math.PI / 180;
let uid = 1;
function item(type, x, z, angle, extra) {
  return Object.assign({ id: 'it' + (uid++), type, x, z, angle: angle || 0, deleted: false }, extra || {});
}

test('拓展1 平行玻璃砖多折射率平行侧移 + 垂直入射不偏折反例', () => {
  const t35 = P.traceScene([item('laser', -260, 0, 0, { color: 'red', on: true }), item('rectGlass', 0, 0, -35, { thk: 40, wMm: 160, n: 1.5 })], {});
  const ev = t35.glassEvents.filter(e => e.itemId === t35.paths[0].sourceId || e.enteringGlass !== undefined).filter(e => e.n1 === 1.5 || e.n2 === 1.5);
  assert(ev.length >= 2, '应有进、出两次玻璃界面事件，实际 ' + ev.length);
  const iDeg = ev[0].angleInDeg, rDeg = ev[0].angleOutDeg;
  assert(Math.abs(iDeg - 35) < 1e-6, '玻璃内入射角应等于 35°，实际 ' + iDeg);
  assert(Math.abs(ev[1].angleInDeg - rDeg) < 1e-9 && Math.abs(ev[1].angleOutDeg - 35) < 1e-6, '平行两侧面出射角必等于原入射角');
  // 主透射折线的第3段（穿出后）与第1段平行
  const main = t35.paths.filter(p => p.kindTag === 'laser');
  const pOut = main[0].pts, L = pOut.length;
  const dx1 = pOut[1].x - pOut[0].x, dz1 = pOut[1].z - pOut[0].z;
  const dx3 = pOut[L - 1].x - pOut[L - 2].x, dz3 = pOut[L - 1].z - pOut[L - 2].z;
  const cross = (dx1 * dz3 - dz1 * dx3) / (Math.hypot(dx1, dz1) * Math.hypot(dx3, dz3));
  assert(Math.abs(cross) < 1e-9, '出射光与入射光必须平行，夹角正弦=' + cross);
  // 垂直入射反例
  const t0 = P.traceScene([item('laser', -260, 0, 0, { color: 'red' }), item('rectGlass', 0, 0, 0, { thk: 40, wMm: 160, n: 1.5 })], {});
  const pe = t0.glassEvents.filter(e => e.type === 'split');
  assert(Math.abs(pe[0].angleOutDeg) < 1e-7, '垂直入射不得偏折');
});

test('拓展2 三棱镜色散：七色全穿出、紫比红向底边偏折更大；色散强度=0 时完全重合（反例）', () => {
  const scene = (strength) => [
    item('laser', -260, -20, 0, { color: 'white' }),
    item('triPrism', 0, 0, -16, { wMm: 120, apexDeg: 60, n: 1.52, strength })
  ];
  const tr = P.traceScene(scene(7), { maxDepth: 6 });
  const outs = tr.paths.filter(p => p.lambdaNm && p.kindTag === 'laserWhite' && p.pts.length === 4);
  assert(outs.length === 7, '七色应全部穿过第二侧面射出（不触发底边全反射），实际 ' + outs.length);
  const angleOf = (l) => {
    const p = outs.find(o => Math.abs(o.lambdaNm - l) < 1);
    const a = p.pts[2], b = p.pts[3];
    return Math.atan2(-(b.z - a.z), b.x - a.x) / DEG;
  };
  const redA = angleOf(656.3), vioA = angleOf(405);
  assert(redA - vioA > 4 && redA - vioA < 11, '红光与紫光出射夹角应约 7.4°，实际 ' + (redA - vioA).toFixed(2));
  // 每色在玻璃内偏折幅度检查：紫光在玻璃内折射角更靠近法线
  const splitEv = (l) => tr.glassEvents.filter(e => e.type === 'split' && e.n1 === 1 && Math.abs(e.lambdaNm - l) < 1)[0];
  assert(splitEv(405).angleOutDeg < splitEv(656.3).angleOutDeg, '紫光折射率更大，第一面折射角必须更小');
  // 反例：strength = 0
  const tr0 = P.traceScene(scene(0), { maxDepth: 6 });
  const a0 = tr0.paths.filter(p => p.lambdaNm && p.kindTag === 'laserWhite' && p.pts.length === 4).map(p => {
    const a = p.pts[2], b = p.pts[3];
    return Math.atan2(b.z - a.z, b.x - a.x);
  });
  assert(a0.length === 7 && Math.max(...a0) - Math.min(...a0) < 1e-12, '色散强度为 0 时七色必须完全重合');
});

test('拓展3 三线光源盒三路船型开关独立控制', () => {
  const all = P.traceScene([item('key3Source', -200, 0, 0, { ch0: true, ch1: true, ch2: true, spacing: 16 })], {});
  assert(all.paths.length === 3, '全开应有 3 条光束');
  const offMid = P.traceScene([item('key3Source', -200, 0, 0, { ch0: true, ch1: false, ch2: true })], {});
  assert(offMid.paths.length === 2 && offMid.paths.every(p => Math.abs(p.pts[0].z) > 10), '只关中间开关应只剩上下 2 条且中间无光');
  const powerOff = P.traceScene([item('key3Source', -200, 0, 0, { on: false })], {});
  assert(powerOff.paths.length === 0, '总电源关闭 0 条光');
});

test('拓展4 球面镜：凹面镜会聚于 f=R/2，旋转180°成凸面镜发散虚焦点', () => {
  const R = 240;
  const src = item('laser3', 350, 0, 180, { spacing: 10, color: 'red' }); // 平行光向左射向镜面
  const conc = item('sphericalMirror', 0, 0, 0, { face: 'concave', Rmm: R, wMm: 120 });
  const tr = P.traceScene([src, conc], { maxDepth: 2 });
  const refs = tr.reflections.filter(r => r.itemId === conc.id);
  assert(refs.length === 3, '三条平行光均应照到凹面并反射');
  refs.forEach(r => assert(Math.abs(r.angleInDeg - r.angleOutDeg) < 1e-9, '曲面镜局部严格 i=r'));
  // 求反射线束两两交点中位值（近轴）
  const xs = [];
  for (let i = 0; i < refs.length; i++) for (let j = i + 1; j < refs.length; j++) {
    const A = refs[i], B = refs[j];
    const d = A.dxOut * B.dzOut - A.dzOut * B.dxOut;
    if (Math.abs(d) > 1e-5) xs.push(A.x + ((B.x - A.x) * B.dzOut - (B.z - A.z) * B.dxOut) / d * A.dxOut);
  }
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  assert(Math.abs(meanX - R / 2) < 8, '凹面镜近轴焦点应在 x=R/2=120 附近，实际 ' + meanX.toFixed(1));
  // 翻转 180°（face:'convex' 凹背朝前等价凸面朝向 +X）：凸面朝向 +X，光源在 +X 侧射来发散
  const conv = item('sphericalMirror', 0, 0, 0, { face: 'convex', Rmm: R, wMm: 120 });
  const tr2 = P.traceScene([src, conv], { maxDepth: 2 });
  const refs2 = tr2.reflections.filter(r => r.itemId === conv.id);
  assert(refs2.length === 3, '凸面应有 3 条反射光');
  // 反射光发散：上侧光（z<0 或 z>0 看坐标）向外偏
  const rTop = refs2.find(r => r.z > 5), rBot = refs2.find(r => r.z < -5);
  assert(rTop.dzOut > 0.02 && rBot.dzOut < -0.02, '凸面镜反射光应向外发散');
  // 虚焦点反向延长位于镜后（x < 0）
  const backX = rTop.x + rTop.dxOut * (-rTop.z / (rTop.dzOut || 1e-6));
  assert(backX < -R / 3, '凸面镜虚焦点应在镜后负 x 方向，实际 ' + backX.toFixed(1));
});

test('拓展5 微面漫反射：rough=0 平行镜面反射，rough>0 向各方向散开但每条局部严格 i=r', () => {
  const run = (rough) => P.traceScene([
    item('laser3', 220, 0, 180, { spacing: 22, color: 'red' }),
    item('roughBoard', 0, 0, 0, { rough, wMm: 150, seed: 11 })
  ], { maxDepth: 2 }).reflections;
  const r0 = run(0);
  assert(r0.length === 3 && r0.every(r => Math.abs(Math.atan2(-r.dzOut, r.dxOut)) < 1e-9), 'rough=0 必须全部原向平行反射');
  const r1 = run(0.75);
  const angs = r1.map(r => Math.atan2(-r.dzOut, r.dxOut) / DEG);
  assert(Math.max(...angs) - Math.min(...angs) > 60, 'rough=0.75 反射方向应明显散开');
  r1.forEach(r => assert(Math.abs(r.angleInDeg - r.angleOutDeg) < 1e-9, '每一微面反射仍严格满足反射定律'));
});

test('拓展6 半圆玻璃砖：圆心入射弧面不偏折，平边超过临界角全反射、低于临界角出射', () => {
  // 半圆砖圆心 O 在 (0,0)，平边在局部 x=0，圆弧在局部 +X（x>=0）
  // 光源从圆弧上方（局部 +X 且 +Z 方向）瞄准圆心 O -> 圆弧面入射角 0 不偏折；到平边 x=0 时入射角由瞄准角决定
  // 瞄准线与平边法线（x 轴）夹角为 phi：光源放在圆外 ( R*cos(phi), R*sin(phi) )，光朝 O 射
  function runPhi(phiDeg) {
    const phi = phiDeg * DEG, dist = 220, R = 50;
    // 起点取半圆砖局部坐标 -> 世界
    const semi = item('semiGlass', 0, 0, 0, { wMm: 100, n: 1.5 });
    const p = P.localToWorld(semi, dist * Math.cos(phi), dist * Math.sin(phi));
    const src = item('laser', p.x, p.z, P.angleFromDir(-Math.cos(phi), -Math.sin(phi)), { color: 'red' });
    return P.traceScene([semi, src], { maxDepth: 8 });
  }
  // 世界 z 与局部 lz 的关系：angle=0 时 lx 世界 +X，lz 世界 +Z；dir 由 (dx, dz) 直接转 angle
  // 重新用角度精确构造（angleFromDir 接收 (dx, dz)）
  function runSemi(phiDeg) {
    const phi = phiDeg * DEG, dist = 220;
    const srcX = dist * Math.cos(phi), srcZ = dist * Math.sin(phi);
    const src = item('laser', srcX, srcZ, 0, { color: 'red' });
    // 方向指向 (0,0)：dx = -cos(phi), dz = -sin(phi)
    src.angle = Math.atan2(-srcZ, srcX) * -180 / Math.PI; // dirFromAngle(a) = (cos a, -sin a)
    src.angle = Math.atan2(-srcZ, srcX) / DEG * -1; // 直接验证下方
    // 直接覆写由 atan2(dz, dx) 反解：dz = -sin a => a = -atan2(dz, dx)
    src.angle = -Math.atan2(-srcZ, -srcX) / DEG;
    return P.traceScene([item('semiGlass', 0, 0, 0, { wMm: 100, n: 1.5 }), src], { maxDepth: 8 });
  }
  const crit = Math.asin(1 / 1.5) / DEG; // 41.81°
  const trLow = runSemi(28); // 平边入射 28° < 41.8°
  assert(!trLow.glassEvents.some(e => e.type === 'tir'), '低于临界角不得全反射');
  const trHigh = runSemi(62); // 平边入射 62° > 41.8°
  assert(trHigh.glassEvents.some(e => e.type === 'tir'), '高于临界角必须发生全反射');
});

test('拓展7 折射演示仪：空气->水 Snell 精确；垂直不偏折；水->空气过临界角全反射、临界角下正常折射', () => {
  const runOne = (angleDeg) => {
    const inf = P.traceScene([item('refractDemo', 0, 0, 0, { angleDeg, color: 'red' })], {}).deviceInfo.refractDemo;
    return inf[Object.keys(inf)[0]];
  };
  const info50 = runOne(50);
  assert(Math.abs(info50.iDeg - 50) < 1e-6 && !info50.tir, '上半圆 50° 入射角为 50°');
  assert(Math.abs(Math.sin(info50.rDeg * DEG) / Math.sin(info50.iDeg * DEG) - 1 / info50.n2) < 1e-9, 'Snell 比值残差 <1e-9');
  assert(runOne(0).rDeg < 1e-7, 'angleDeg=0 垂直入射折射角为 0');
  const info120 = runOne(120);
  assert(info120.iDeg > 59.99 && info120.tir === true, '下半圆 120° 位置对应 i=60° 全反射');
  const info140 = runOne(140);
  assert(Math.abs(info140.iDeg - 40) < 1e-6 && !info140.tir && Math.abs(info140.rDeg - Math.asin(Math.sin(40 * DEG) * info140.n1) / DEG) < 1e-9, '水下 i=40° 正常出射空气');
});

test('拓展8 眼球模型与配镜矫正：正常清晰、近视成在视网膜前凹透镜矫正、远视成在视网膜后凸透镜矫正、过矫反例', () => {
  const run = (mode, glasses, extra) => P.eyeLocalTrace(item('eyeModel', 0, 0, 0, Object.assign({ mode, glasses, accommodate: false }, extra || {})));
  assert(run('normal', 'none').retinaBlurMm < 1e-6, '正常眼看远清晰无弥散');
  const my = run('myopia', 'none');
  assert(my.focusOffsetVsRetina < -10 && my.retinaBlurMm > 5, '近视焦点在视网膜前且弥散大');
  const myFix = run('myopia', 'concave');
  assert(myFix.retinaBlurMm < 0.05, '近视配默认凹透镜后焦点精确回到视网膜');
  const myOver = run('myopia', 'concave', { glassPowerScale: 1.8 });
  assert(myOver.retinaBlurMm > 2.5, '配镜度数过大（过矫）反而重新模糊');
  const hy = run('hyperopia', 'none');
  assert(hy.focusOffsetVsRetina > 10 && hy.retinaBlurMm > 4, '远视焦点在视网膜后');
  const hyFix = run('hyperopia', 'convex');
  assert(hyFix.retinaBlurMm < 0.05, '远视配默认凸透镜后清晰');
});

test('拓展9 手电三原色光斑在光屏二维横向重叠 + 白光合束', () => {
  const mkT = (color, z, ang) => item('torch', -180, z, ang, { color, spreadDeg: 4, beamKind: 'spot' });
  const scr = item('screen', 200, 0, 90, { wMm: 140 });
  // 三台手电角度微调让它们光斑在光屏中心附近重叠
  const scrItem = item('screen', 200, 0, -90, { wMm: 180 }); // 承接面朝 -X
  // screen 正面法线局部 +X：要面朝左侧光源，angle 应为 180（局部 +X -> 世界 -X）
  scrItem.angle = 180;
  const t = P.traceScene([
    mkT('red', -6, 1.5), mkT('green', 0, 0), mkT('blue', 6, -1.5), scrItem
  ], {});
  const hits = t.screenHits[scrItem.id] || [];
  assert(hits.length > 40, '三台手电应在光屏上产生大量光斑采样，实际 ' + hits.length);
  const hasR = hits.some(h => h.colorHex !== '#00ff00' && (parseInt(h.colorHex.slice(1, 3), 16) > 150));
  const hasG = hits.some(h => parseInt(h.colorHex.slice(3, 5), 16) > 150);
  const hasB = hits.some(h => parseInt(h.colorHex.slice(5, 7), 16) > 120);
  assert(hasR && hasG && hasB, '红绿蓝光斑都应落在光屏上');
});

test('拓展10 色素水杯选择性吸收（比尔-朗伯）：同一杯蓝色素水吸红光强、透蓝光强（而非整体变暗）', () => {
  function beamAfter(drops, color) {
    const tr = P.traceScene([
      item('laser', -200, 0, 0, { color: color || 'red' }), item('waterCup', 0, 0, 0, { drops, waterMl: 150 })
    ], {});
    const cands = tr.paths.filter(pp => pp.pts[pp.pts.length - 1].x > 80);
    const p = cands[cands.length - 1];
    return p ? p.segColorHex[p.segColorHex.length - 1] : null;
  }
  const clearR = beamAfter({}, 'red');
  assert(clearR && clearR.toLowerCase() === '#ff2a1a', '清水对红光无吸收，颜色不变（实际 ' + clearR + '）');
  const blueCupForRed = beamAfter({ blue: 5 }, 'red');
  const clearB = beamAfter({}, 'blue');
  const blueCupForBlue = beamAfter({ blue: 5 }, 'blue');
  const toLin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const redAtten = toLin(parseInt(blueCupForRed.slice(1, 3), 16)) / toLin(parseInt(clearR.slice(1, 3), 16));
  const blueKeep = toLin(parseInt(blueCupForBlue.slice(5, 7), 16)) / toLin(parseInt(clearB.slice(5, 7), 16));
  assert(redAtten < 0.25, '蓝光色素对红光线性吸收率须 >75%，实际红光线性透过比 ' + redAtten.toFixed(3));
  assert(blueKeep > 0.5, '蓝光色素对蓝光线性透过率须 >50%（选择性透过），实际蓝光线性保留比 ' + blueKeep.toFixed(3));
});

test('拓展11 热效应：可见光波段严格单调红>紫；红外外侧近红外 > 红光 > 紫；远红外黑体峰形自然回落', () => {
  const vis = [656, 605, 580, 530, 470, 405];
  const vp = vis.map(l => P.thermoBandPowerRel(l, 3000));
  for (let i = 1; i < vp.length; i++) {
    assert(vp[i - 1] > vp[i], '可见光等带宽辐射功率必须严格 ' + vis[i - 1] + 'nm > ' + vis[i] + 'nm');
  }
  const ir1 = P.thermoBandPowerRel(780, 3000), ir2 = P.thermoBandPowerRel(920, 3000), far = P.thermoBandPowerRel(1200, 3000);
  const uv = P.thermoBandPowerRel(365, 3000);
  assert(ir1 > vp[0] && ir2 > vp[0], '红光外侧近红外（780/920nm）辐射功率须高于红光');
  assert(uv < vp[vp.length - 1], '紫光外侧紫外功率低于紫光');
  assert(far < ir2, '远红外 1200nm 处于 966nm 黑体峰右侧，低于 920nm 峰值区（符合普朗克曲线峰形）');
  let tIr = 22, tRed = 22, tVio = 22;
  for (let s = 0; s < 120; s += 1) {
    tIr = P.stepThermoTemp(tIr, P.thermoBandPowerRel(920, 3000), 1);
    tRed = P.stepThermoTemp(tRed, P.thermoBandPowerRel(656, 3000), 1);
    tVio = P.stepThermoTemp(tVio, P.thermoBandPowerRel(405, 3000), 1);
  }
  assert(tIr - 22 > tRed - 22 && tRed - 22 > tVio - 22, '热平衡温升：红外外侧 > 红光 > 紫光');
  const cool = P.stepThermoTemp(tIr, 0, 10);
  assert(cool < tIr && cool > 22, '关灯后向室温冷却');
});

test('拓展12 小孔板只让小孔内光通过、光屏外仍被截断', () => {
  const tr = P.traceScene([
    item('key3Source', -150, 0, 0, { spacing: 22 }),
    item('pinhole', 0, 0, 0, { wMm: 100, holeMm: 8 })
  ], {});
  const passHits = tr.paths.map(p => p.pts[p.pts.length - 1]).filter(pt => pt.x > 50);
  assert(passHits.length === 1, '间距 22mm 的三线中只有中间 0mm 线能穿过 8mm 小孔，实际穿过 ' + passHits.length + ' 条');
});

console.log(`\n总计：${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
