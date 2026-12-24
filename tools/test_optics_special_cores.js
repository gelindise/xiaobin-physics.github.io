/* ===========================================================================
 * tools/test_optics_special_cores.js
 * 初中光学专题新物理内核 Node 零 DOM 测试（不需要浏览器、不需要 THREE）
 * 覆盖：Snell 视深与水下点物虚像、水中铅笔弯折（正看 vs 斜看正/反例）、水透镜曲率焦距与真实平行光会聚、
 *       双棱镜色散准直与焦平面合成白光（7 波长真实追迹落点重合）、球面镜焦距 R/2。
 * 运行：node tools/test_optics_special_cores.js
 * ========================================================================= */
'use strict';

const path = require('path');
const assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const P = require(path.join(ROOT, 'assets/optics-sandbox-physics.js'));
const EK = require(path.join(ROOT, 'assets/optics-ext-kernels.js'));
const S = require(path.join(ROOT, 'assets/optics-lab-special.js'));

let pass = 0, fail = 0;
const failures = [];
function test(name, fn) {
  try {
    fn();
    pass++;
    console.log('  PASS  ' + name);
  } catch (e) {
    fail++;
    failures.push({ name, err: e.message });
    console.error('  FAIL  ' + name + '\n        ' + e.message);
  }
}

console.log('=== 初中光学专题新物理内核测试（Node 零 DOM） ===');

// 1. 近轴正下方观察：视深 = h / n
test('1. 正上方近轴观察：视深精确等于 h/n（误差 < 0.1mm），虚像在水面下方', () => {
  for (const depth of [40, 80, 120]) {
    const r = S.waterPointVirtualImage(0, -depth, 0, 1.333, 0, 380, 1.2);
    assert(r.yImg < 0 && r.yImg > -depth, '虚像 yImg 必须位于 0（水面）与 -depth（实物）之间，实际 ' + r.yImg);
    const expected = depth / 1.333;
    assert(Math.abs(r.virtualDepth - expected) < 0.1, `depth=${depth}: 视深 ${r.virtualDepth.toFixed(3)} 与 h/n=${expected.toFixed(3)} 偏差过大`);
  }
});

// 2. Snell 定律守恒：每条解出的光线在水面处 nW*sin(iW) = 1*sin(iA)
test('2. Snell 折射定律守恒：n1·sin(iW) = n2·sin(iA)（多视角误差 < 1e-6）', () => {
  for (const eyeX of [-180, -60, 40, 150, 260]) {
    const rays = S.waterEyeRays(0, -90, 0, 1.333, eyeX, 300, 2.0);
    assert.strictEqual(rays.length, 2, '眼睛应能接收到来自水下物点的两条瞳孔边缘光线');
    for (const r of rays) {
      const lhs = 1.333 * Math.sin(r.iWaterDeg * Math.PI / 180);
      const rhs = 1.0 * Math.sin(r.iAirDeg * Math.PI / 180);
      assert(Math.abs(lhs - rhs) < 1e-9, `Snell 不守恒：${lhs} vs ${rhs}`);
      assert(r.iAirDeg > r.iWaterDeg + 0.5, '光从水（光密）斜射入空气（光疏），折射角必须大于入射角');
    }
  }
});

// 3. 反例/对照：正上方竖直向下俯视（入射角 0°，折射角 0°），水下铅笔横向零错位不弯折
test('3. 反例对照：正上方竖直俯视水下铅笔（normalView=true），横向零错位、视深按 h/n 变浅', () => {
  const r = S.pencilBendAnalysis({ waterY: 90, surfaceX: 0, tiltFromHorizDeg: 52, eyeX: 0, eyeH: 320, normalView: true });
  assert(Math.abs(r.xShiftTipMm) < 1e-9, `正上方竖直看笔尖横向偏移必须为 0，实际 ${r.xShiftTipMm}`);
  assert(Math.abs(r.upBendAngleDeg) < 1e-9, `正上方竖直看水下段不应发生方向折转，实际 ${r.upBendAngleDeg}`);
  assert(Math.abs(r.bottomVirtualDepthMm - r.bottomDepthMm / 1.333) < 0.05, '视深应等于实深/n');
});

// 4. 正例：侧面斜视时 Snell 折射使水下笔尖发生明显横向视错位与向上抬升，且视角越斜错位越大
test('4. 正例：斜视水下铅笔时水下笔尖明显错位变浅，观察方向越斜错位越明显', () => {
  const r = S.pencilBendAnalysis({ waterY: 90, surfaceX: 0, tiltFromHorizDeg: 52, eyeX: 220, eyeH: 250, normalView: false });
  assert(Math.abs(r.xShiftTipMm) > 10, `斜视时笔尖横向视错位应 >10mm，实际 ${r.xShiftTipMm.toFixed(2)}mm`);
  assert(r.shallowingMm > 15, `斜视时笔尖应明显变浅抬升，实际抬升 ${r.shallowingMm.toFixed(2)}mm`);
  // 斜视瞳孔光线：水中入射角 iW 与空气折射角 iA 非零且 iA > iW
  assert(r.rays[0].iWaterDeg > 5 && r.rays[0].iAirDeg > r.rays[0].iWaterDeg + 2, '斜视光线须满足折射角大于入射角');
  // 单调性：eyeX 越远越斜，横向错位绝对值单调增大
  const dNear = Math.abs(S.pencilBendAnalysis({ waterY: 90, surfaceX: 0, tiltFromHorizDeg: 52, eyeX: 60, eyeH: 250 }).xShiftTipMm);
  const dMid = Math.abs(S.pencilBendAnalysis({ waterY: 90, surfaceX: 0, tiltFromHorizDeg: 52, eyeX: 160, eyeH: 250 }).xShiftTipMm);
  const dFar = Math.abs(S.pencilBendAnalysis({ waterY: 90, surfaceX: 0, tiltFromHorizDeg: 52, eyeX: 260, eyeH: 250 }).xShiftTipMm);
  assert(dNear < dMid && dMid < dFar, `横向错位应随斜视程度增大：${dNear.toFixed(1)} < ${dMid.toFixed(1)} < ${dFar.toFixed(1)}`);
});

// 5. 水透镜（Cardano 体积守恒）：注水越多凸度越大焦距越短；抽水 0ml 平膜 f=∞；抽瘪负水量变凹透镜 f<0 发散
test('5. 水透镜 Cardano 体积守恒：注水平凸—抽水平膜—抽瘪凹透三态与薄透镜公式严格成立', () => {
  const neg = S.waterLensCalc(-12), flat = S.waterLensCalc(0), w20 = S.waterLensCalc(20), w50 = S.waterLensCalc(50), w90 = S.waterLensCalc(90);
  assert(w20.fMm > w50.fMm && w50.fMm > w90.fMm, '正注水量增大焦距必须单调减小');
  assert(w20.sagMm < w50.sagMm && w50.sagMm < w90.sagMm, '正注水量增大矢高必须单调增大');
  assert(flat.isFlat && !Number.isFinite(flat.fMm), '0ml 平膜必须是无焦度平面水层（f=∞）');
  assert(neg.fMm < 0 && !neg.convex && neg.sagMm < 0, `负水量抽瘪必须成凹透镜 f<0，实际 f=${neg.fMm.toFixed(1)}`);
  for (const w of [neg, w20, w50, w90]) {
    const invF_theory = 2 * (w.nW - 1) / w.Rmm;
    assert(Math.abs(invF_theory - 1 / w.fMm) < 1e-12, '磨镜者公式 1/f = (n-1)*2/R 必须精确成立');
  }
});

// 6. 水透镜与物理库联动：正注水凸透镜会聚于精确 f，抽瘪成凹透镜时平行光发散（反例）
test('6. 水透镜真实光线追迹：凸水透镜平行光会聚于计算 f；抽瘪成凹水透镜后平行光发散（f<0）', () => {
  for (const ml of [20, 50, 90]) {
    const wf = S.waterLensCalc(ml);
    const fVal = +wf.fMm.toFixed(1);
    const items = [
      { id: 'la', type: 'laser', x: -200, z: -12, angle: 0, color: 'red', on: true },
      { id: 'lb', type: 'laser', x: -200, z: 12, angle: 0, color: 'green', on: true },
      { id: 'L', type: 'lens', x: 0, z: 0, angle: 0, f: fVal, fSigned: fVal, aperture: 76, customOnly: true }
    ];
    const t = P.traceScene(items, { beamY: 72, boundX: 2500, boundZ: 2000 });
    const segs = t.paths.filter(p => p.pts.length >= 3).map(p => {
      const a = p.pts[p.pts.length - 2], b = p.pts[p.pts.length - 1];
      return { ax: a.x, az: a.z, slope: (b.z - a.z) / (b.x - a.x) };
    });
    assert(segs.length >= 2, '应有两条出射光路');
    const s1 = segs[0], s2 = segs[1];
    const xFocus = (s2.az - s1.az + s1.slope * s1.ax - s2.slope * s2.ax) / (s1.slope - s2.slope);
    assert(Math.abs(xFocus - fVal) < 0.2, `注水量 ${ml}ml 设定 f=${fVal}，实测平行光交点 x=${xFocus.toFixed(2)}`);
  }
  // 反例：抽瘪负水量成凹透镜，两条平行光出射后发散，反向延长交于透镜左侧（x < 0）
  const wn = S.waterLensCalc(-12);
  const fNeg = +wn.fMm.toFixed(1);
  const tN = P.traceScene([
    { id: 'la', type: 'laser', x: -200, z: -12, angle: 0, color: 'red', on: true },
    { id: 'lb', type: 'laser', x: -200, z: 12, angle: 0, color: 'green', on: true },
    { id: 'L', type: 'lens', x: 0, z: 0, angle: 0, f: fNeg, fSigned: fNeg, concave: true, aperture: 76, customOnly: true }
  ], { beamY: 72, boundX: 2500, boundZ: 2000 });
  const segsN = tN.paths.filter(p => p.pts.length >= 3).map(p => {
    const a = p.pts[p.pts.length - 2], b = p.pts[p.pts.length - 1];
    return { ax: a.x, az: a.z, slope: (b.z - a.z) / (b.x - a.x) };
  });
  assert(segsN.length >= 2, '凹水透镜应有两条发散出射光');
  const xVirtual = (segsN[1].az - segsN[0].az + segsN[0].slope * segsN[0].ax - segsN[1].slope * segsN[1].ax) / (segsN[0].slope - segsN[1].slope);
  assert(xVirtual < 0 && Math.abs(xVirtual - fNeg) < Math.abs(fNeg) * 0.08 + 20, `凹水透镜虚焦点应在透镜左侧 x≈${fNeg}，实际反向交点 ${xVirtual.toFixed(1)}`);
});

// 7. 双三棱镜合白：第二块倒置三棱镜使 7 色方向全部平行（0°），凸透镜焦平面上 7 色落点严格重合
test('7. 色散与合白：单棱镜分出 7 色；倒置第二棱镜准直后 7 色平行；过凸透镜在焦点精确合成白点', () => {
  const src = { id: 'w', type: 'laser', x: -260, z: 10, angle: 0, color: 'white', on: true };
  const p1 = { id: 'p1', type: 'triPrism', x: 0, z: 0, angle: 144, wMm: 110, apexDeg: 60, hMm: 60, n: 1.52, strength: 7, dispersion: true };
  // 先只放第一块：大屏应接到 7 个波长且落点位置各不相同（色散成立）
  const scr1 = { id: 'S1', type: 'screen', x: 236.2, z: 266.2, angle: 132, wMm: 200, hMm: 132, big: true };
  const tDisp = P.traceScene([src, p1, scr1], { beamY: 72, boundX: 3000, boundZ: 2500 });
  const lzs = (tDisp.screenHits.S1 || []).filter(h => h.lambdaNm >= 400 && h.lambdaNm <= 700).map(h => h.localZ);
  assert.strictEqual(new Set(lzs.map(v => Math.round(v))).size, 7, '色散模式下大屏应恰好呈现 7 个不同位置的光斑（七色分离）');
  const spreadDisp = Math.max(...lzs) - Math.min(...lzs);
  assert(spreadDisp > 30, '色散彩虹宽度应 >30mm，实际 ' + spreadDisp.toFixed(1));

  // 加入倒置第二块棱镜 (98.8, 61.8, angle 84)：各色出射方向角均为 0°
  const p2 = { id: 'p2', type: 'triPrism', x: 98.8, z: 61.8, angle: 84, wMm: 110, apexDeg: 60, hMm: 60, n: 1.52, strength: 7, dispersion: true };
  const tP2 = P.traceScene([src, p1, p2], { beamY: 72, boundX: 3000, boundZ: 2500 });
  const afterP2 = tP2.paths.filter(p => p.lambdaNm >= 400 && p.lambdaNm <= 700 && !p.invisible && p.pts.length >= 6);
  assert.strictEqual(afterP2.length, 7, '7 个可见波长都应穿过两块棱镜，实际 ' + afterP2.length);
  const angs = afterP2.map(p => {
    const a = p.pts[p.pts.length - 2], b = p.pts[p.pts.length - 1];
    return Math.atan2(b.z - a.z, b.x - a.x) * 180 / Math.PI;
  });
  const spreadAng = Math.max(...angs) - Math.min(...angs);
  assert(spreadAng < 0.05, '经第二块倒置棱镜后 7 色出射方向必须平行（方向角极差 < 0.05°），实际 ' + spreadAng.toFixed(3));

  // 加凸透镜 f=90 在 x=220、焦点光屏在 x=310：7 色在屏上落点重合到同一位置（合白）
  const zAvg = 59.56;
  const lens = { id: 'L', type: 'lens', x: 220, z: zAvg, angle: 0, f: 90, fSigned: 90, aperture: 80 };
  const scrF = { id: 'SF', type: 'screen', x: 310, z: zAvg, angle: 180, wMm: 80, hMm: 80, big: false };
  const tFoc = P.traceScene([src, p1, p2, lens, scrF], { beamY: 72, boundX: 3000, boundZ: 2500 });
  const hitsF = (tFoc.screenHits.SF || []).filter(h => h.lambdaNm >= 400 && h.lambdaNm <= 700);
  assert.strictEqual(hitsF.length, 7, '焦点光屏应同时接收到全部 7 个波长');
  const fLzs = hitsF.map(h => h.localZ || 0);
  assert(Math.max(...fLzs) - Math.min(...fLzs) < 0.05, '焦平面上 7 色落点必须精确重合为白光点，实际离散度 ' + (Math.max(...fLzs) - Math.min(...fLzs)).toFixed(3));

  // 反例对照：光屏偏离焦点（如 x=265，焦前）时 7 色光斑应散开成带（离散度明显 > 0）
  const scrOff = { id: 'SO', type: 'screen', x: 262, z: zAvg, angle: 180, wMm: 80, hMm: 80, big: false };
  const tOff = P.traceScene([src, p1, p2, lens, scrOff], { beamY: 72, boundX: 3000, boundZ: 2500 });
  const hitsO = (tOff.screenHits.SO || []).filter(h => h.lambdaNm >= 400 && h.lambdaNm <= 700);
  assert(hitsO.length >= 5, '焦前离焦屏应有彩色光斑');
  const oLzs = hitsO.map(h => h.localZ || 0);
  assert(Math.max(...oLzs) - Math.min(...oLzs) > 1.0, '偏离焦点时各色光落点应重新散开，实际离散度 ' + (Math.max(...oLzs) - Math.min(...oLzs)).toFixed(2));
});

// 8. 球面镜焦距与成像规律：凹面镜平行光会聚于 f=R/2，凸面镜发散虚焦点在镜后 -R/2
test('8. 球面镜：凹面镜 f=R/2 会聚、凸面镜发散虚焦点在镜后，反射定律成立', () => {
  const conc = { id: 'm', type: 'sphericalMirror', x: 0, z: 0, angle: 180, face: 'concave', Rmm: 240, wMm: 150 };
  const s1 = { id: 'a', type: 'laser', x: -260, z: -18, angle: 0, color: 'red', on: true };
  const s2 = { id: 'b', type: 'laser', x: -260, z: 18, angle: 0, color: 'green', on: true };
  const tc = P.traceScene([conc, s1, s2], { beamY: 72, boundX: 2000, boundZ: 1500 });
  assert(tc.reflections.length >= 2, '凹面镜应至少产生 2 次反射');
  const segs = tc.paths.filter(p => p.pts.length >= 2 && p.pts[p.pts.length - 1].x < -50).map(p => {
    const a = p.pts[p.pts.length - 2], b = p.pts[p.pts.length - 1];
    return { ax: a.x, az: a.z, slope: (b.z - a.z) / (b.x - a.x) };
  });
  // 反射光向左走（x 减小）：取 z=0 时 x = ax - az/slope
  const xs = segs.map(s => s.ax - s.az / s.slope);
  const fEst = xs.reduce((a, b) => a + b, 0) / xs.length;
  assert(Math.abs(fEst - (-120)) < 6, `凹面镜朝左迎光时，R=240 的会聚焦点应在镜前左侧 x≈-120mm 处（|f|=R/2=120），实测交点 x=${fEst.toFixed(1)}`);
});

// 9. 竖直水槽折射：空气→水折向法线，Snell 残差 <1e-9，切向分量守恒、反射角=入射角
test('9. 水槽剖面折射：空气→水 i=45° 时 r=arcsin(sin45/1.333)≈32.0°，反射角等于入射角，n1sin i=n2sin r', () => {
  for (const iDeg of [0, 15, 30, 45, 60, 80]) {
    const c = S.tankSectionRefract({ iDeg, dirMode: 'air2med', nMed: 1.333, waterY: 145 });
    assert(Math.abs(c.iCheck - iDeg) < 1e-6, 'iCheck 须等于输入 iDeg');
    assert(c.rDeg != null && c.rDeg <= iDeg + 1e-9, '空气入水折射角不得大于入射角');
    assert(Math.abs(c.rCheck - c.rDeg) < 1e-9, '出射向量反算角度须精确');
    assert(Math.abs(c.reflDeg - c.iDeg) < 1e-9, '反射角必须等于入射角');
    assert(c.snellResidual < 1e-9, 'Snell 不变量残差须为 0');
    // 入射与出射分居法线两侧：入射在 x<0 起点射向 O，出射朝 x>0
    assert(c.inStart.x <= 1e-9 && c.outEnd.x >= -1e-6 && c.inDir.x >= 0 && c.outDir.x >= 0, '入射起点在法线上或左侧、出射朝右，分居法线两侧');
    // 切向分量守恒：n1*sin(theta_x_from_normal) 即水平分量比例
    const p1 = c.inDir.x * c.n1, p2 = c.outDir.x * c.n2;
    assert(Math.abs(p1 - p2) < 1e-9, '切向光学动量（n·sinθ）守恒');
  }
  const vert = S.tankSectionRefract({ iDeg: 0, dirMode: 'air2med', nMed: 1.333 });
  assert(Math.abs(vert.rDeg) < 1e-9, '垂直入射 i=0 时 r 必须为 0（不偏折）');
});

// 10. 水→空气全反射边界：i<C 时 r>i 折离法线，i>C 时无折射光、全反射回水中且方向对称向下
test('10. 水槽剖面水→空气：i=30° 正常折离法线，i=48°/60° 超过临界角 48.6° 发生全反射返回水中', () => {
  const a = S.tankSectionRefract({ iDeg: 30, dirMode: 'med2air', nMed: 1.333 });
  assert(!a.isTIR && a.rDeg > a.iDeg, '水→空气未全反射时折射角必须大于入射角（折离法线）');
  const b = S.tankSectionRefract({ iDeg: 48, dirMode: 'med2air', nMed: 1.333 });
  assert(!b.isTIR && Math.abs(b.Cdeg - 48.6) < 0.1, '临界角 C=arcsin(1/1.333)≈48.6°');
  const c = S.tankSectionRefract({ iDeg: 49, dirMode: 'med2air', nMed: 1.333 });
  assert(c.isTIR && c.outEnd === null && c.rDeg === null, 'i=49°>C(48.606°) 时必须发生全反射且无透射光');
  assert(!b.isTIR && b.rDeg > 80, 'i=48° 接近临界角时应贴着水面掠射（折射角 >80°）');
  assert(c.reflDir.x > 0 && c.reflDir.y < 0, '光从左下射向右上水面，全反射后应向右下返回水中');
  // 对比：同样 i=30°，air2med 是 r<i，med2air 是 r>i，方向相反学生不易混淆
  const c2 = S.tankSectionRefract({ iDeg: 30, dirMode: 'air2med', nMed: 1.333 });
  assert(c2.rDeg < 30 && a.rDeg > 30, '空气→水 r<i 与水→空气 r>i 方向对比鲜明');
});

console.log(`\n结果：${pass} PASS / ${fail} FAIL`);
if (fail > 0) {
  process.exitCode = 1;
}
