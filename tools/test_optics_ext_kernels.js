/**
 * test_optics_ext_kernels.js — 拓展光学纯物理内核单元测试（Node 直接运行，零 DOM / 零 WebGL）
 * 运行：node tools/test_optics_ext_kernels.js
 */
'use strict';
const assert = require('assert');
const K = require('../assets/optics-ext-kernels.js');

let pass = 0;
function ok(name, fn) {
  fn();
  pass++;
  console.log('PASS [' + String(pass).padStart(2, '0') + '] ' + name);
}
const near = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg || ''} | got ${a}, expect ${b} (tol ${tol})`);

// 1. 基本向量反射与 Snell 折射互逆、全反射阈值
ok('Snell 折射公式与光路可逆性、全反射临界判定', () => {
  const n1 = 1.0, n2 = 1.333;
  for (const iDeg of [0, 15, 30, 50, 75]) {
    const iR = iDeg * K.DEG;
    const r = K.refract2(Math.sin(iR), -Math.cos(iR), 0, 1, n1, n2);
    assert(r !== null);
    const rDeg = Math.asin(Math.sin(iR) / n2) / K.DEG;
    near(Math.asin(-r.y * 0 + Math.abs(r.x)) / K.DEG, rDeg, 1e-9, '折射角');
    near(r.x * 0 + (-r.x * 0 + Math.hypot(r.x, r.y)), 1, 1e-12, '单位向量');
    // 逆向：从水中以 -r 方向返回空气
    const back = K.refract2(-r.x, -r.y, 0, -1, n2, n1);
    near(-back.x, Math.sin(iR), 1e-9, '光路可逆 dx');
    near(back.y, Math.cos(iR), 1e-9, '光路可逆 dy');
  }
  // 玻璃 1.5 -> 空气临界角 41.81°
  const cCrit = Math.asin(1 / 1.5) * K.RAD;
  assert.strictEqual(K.refract2(Math.sin((cCrit + 1) * K.DEG), -Math.cos((cCrit + 1) * K.DEG), 0, 1, 1.5, 1.0), null, '超过临界角必全反射');
  assert(K.refract2(Math.sin((cCrit - 1) * K.DEG), -Math.cos((cCrit - 1) * K.DEG), 0, 1, 1.5, 1.0) !== null, '小于临界角可折射');
});

// 2. 轮廓顶点闭合合法、不越界、点数稳定
ok('rectGlass / triPrism / semiGlass / rough 局部轮廓与变换自洽', () => {
  const r = K.rectGlassLocal({ thk: 24, wMm: 150 });
  assert.strictEqual(r.pts.length, 4);
  near(r.pts[1][0], 12, 1e-9);
  const t = K.triPrismLocal({ apexDeg: 60, baseMm: 120 });
  near(K.pointInPoly(0, 0, t.pts) ? 1 : 0, 1, 0, '三棱镜形心在原点多边形内部');
  assert.strictEqual(t.pts.length, 3);
  near(t.baseMm, 120, 1e-9);
  const s = K.semiGlassLocal({ Rmm: 80 });
  assert(K.pointInPoly(30, 0, s.pts), '半圆内部点在 +X 侧');
  assert(!K.pointInPoly(-20, 0, s.pts), '-X 侧在玻璃外（平边在 lx=0）');
  const rough0 = K.roughLocal({ rough: 0, wMm: 140 });
  rough0.pts.forEach(p => near(p[0], 0, 1e-9, 'rough=0 时是理想平面镜'));
  const rough1 = K.roughLocal({ rough: 0.8, wMm: 140 });
  assert(rough1.amp > 1, '粗糙度大使锯齿振幅非零');
});

// 3. traceOptical2D：平行玻璃砖两次折射后严格平行且侧移符合公式，薄平行透明砖不发散
ok('平行玻璃砖追迹：出射光与入射光严格平行，侧移与理论公式一致', () => {
  const item = { thk: 24, wMm: 160, angle: 0, x: 0, z: 0 };
  const loc = K.rectGlassLocal(item);
  const ptsW = loc.pts.map(([lx, lz]) => { const w = K.localToWorld(item, lx, lz); return [w.x, w.z]; });
  const body = { id: 'g', shape: 'poly', pts: ptsW, n: 1.5, R: 0 };
  const iDeg = 40, iR = iDeg * K.DEG;
  // 玻璃砖前表面在 x = +12，法线 +X；让激光从右侧（+x）朝左（-x）斜向下射向砖心 (0,0)
  // 更简单：令砖 angle=180 使前表面朝左？直接令光从 +X 侧射来：光源在 (200, 200*tan(i))，d = (-cos i, -sin i)? 确保打在 z≈0
  const dx = -Math.cos(iR), dy = -Math.sin(iR);
  // 光从 x=200 出发，要到达 (12, 0)：t = 188 / cos i -> y0 = 0 - t*dy = 188*tan(i)
  const y0 = 12 * 0 + (188 * Math.tan(iR));
  const tr = K.traceOptical2D({ sources: [{ x: 200, y: y0, dx, dy, colorHex: '#ff2a1a' }], bodies: [body], bound: { x: 600, y: 600 } });
  assert(tr.segments.length >= 3, '应有空气前段、玻璃内段、空气出射段，实得 ' + tr.segments.length);
  const s0 = tr.segments[0], s1 = tr.segments[1], s2 = tr.segments[2];
  near(Math.atan2(s1.y2 - s1.y1, s1.x2 - s1.x1), Math.atan2(s0.y2 - s0.y1, s0.x2 - s0.x1) * 0 + Math.atan2(-Math.sin(Math.asin(Math.sin(iR) / 1.5)), -Math.cos(Math.asin(Math.sin(iR) / 1.5))), 1e-6, '玻璃内折射角');
  const ang0 = Math.atan2(s0.y2 - s0.y1, s0.x2 - s0.x1);
  const ang2 = Math.atan2(s2.y2 - s2.y1, s2.x2 - s2.x1);
  near(ang0, ang2, 1e-7, '出射方向与入射方向平行');
  // 垂直距离公式验证
  const metric = K.slabMetrics(24, 40, 1.5);
  // 延长入射线与出射线求垂直距离
  const pOut = { x: s2.x1, y: s2.y1 }, dOut = { x: s2.x2 - s2.x1, y: s2.y2 - s2.y1 };
  const tProj = (pOut.x - s0.x1) * s0dx(s0) + (pOut.y - s0.y1) * s0dy(s0);
  function s0dx(s) { const l = Math.hypot(s.x2 - s.x1, s.y2 - s.y1); return (s.x2 - s.x1) / l; }
  function s0dy(s) { const l = Math.hypot(s.x2 - s.x1, s.y2 - s.y1); return (s.y2 - s.y1) / l; }
  const projX = s0.x1 + tProj * s0dx(s0), projY = s0.y1 + tProj * s0dy(s0);
  const perpDist = Math.hypot(pOut.x - projX, pOut.y - projY);
  near(perpDist, metric.shiftPerpMm, 0.05, '平行侧移距离');
});

// 4. 三棱镜偏向角理论公式 δ = i + e - A、最小偏向角解析解与数值扫描一致、反算 n 精确
ok('三棱镜偏向角 δ=i+e−A、最小偏向角与 n=sin((A+δmin)/2)/sin(A/2)', () => {
  for (const [A, iDeg, n] of [[60, 50, 1.5], [45, 40, 1.5], [50, 55, 1.6], [60, 58, 1.45]]) {
    const r = K.prismTraceMono(iDeg, A, n);
    assert(r.ok, `A=${A}, i=${iDeg} 应有出射光`);
    near(r.deltaDeg, (iDeg + r.e - A), 0.5, '偏向角公式 δ = i + e − A（含方向角精度容差）');
    near(r.r1, Math.asin(Math.sin(iDeg * K.DEG) / n) * K.RAD, 0.5, '第一面折射角');
  }
  const th = K.minDeviationTheory(60, 1.5);
  assert(th.exists);
  near(th.deltaMinDeg, 2 * Math.asin(0.75) * K.RAD - 60, 1e-9, 'A=60°, n=1.5 最小偏向角精确解析值 ≈ 37.18°');
  // 数值扫描 δ(i) 验证最小值位置
  let bestD = Infinity, bestI = 0;
  for (let i = 28; i <= 80; i += 0.25) {
    const r = K.prismTraceMono(i, 60, 1.5);
    if (r.ok && r.deltaDeg < bestD) { bestD = r.deltaDeg; bestI = i; }
  }
  near(bestD, th.deltaMinDeg, 0.35, '扫描最小偏向角与解析一致');
  near(bestI, th.iDegAtMin, 0.8, '最小偏向角对应入射角 i=(A+δmin)/2');
  near(K.nFromMinDeviation(th.deltaMinDeg, 60), 1.5, 1e-9, '反算折射率 n=1.5');
  // 顶角过大/入射过小导致第二面全反射（反例）
  const tirCase = K.prismTraceMono(15, 70, 1.6);
  assert(!tirCase.ok, '小入射角大顶角玻璃内第二面应全反射无出射光');
});

// 5. 柯西色散：λ0 处等于 nBase，紫光 n 大于红光，色散强度=0 时七色同折射率
ok('柯西色散 n(λ)：紫光 n>红光 n、λ0 不变、色散强度为 0 时不分色', () => {
  near(K.cauchyN(589.3, 1.5, 2), 1.5, 1e-12);
  assert(K.cauchyN(405, 1.5, 1.5) > K.cauchyN(656.3, 1.5, 1.5), '紫光折射率应大于红光');
  assert(K.cauchyN(656.3, 1.5, 0) === 1.5 && K.cauchyN(405, 1.5, 0) === 1.5, 'strength=0 所有波长折射率严格相同');
  // 白光七色过三棱镜分开
  const rRed = K.prismTraceMono(50, 50, K.cauchyN(656.3, 1.5, 2.5));
  const rVio = K.prismTraceMono(50, 50, K.cauchyN(405, 1.5, 2.5));
  assert(rVio.deltaDeg > rRed.deltaDeg, '紫光偏向角大于红光：' + rVio.deltaDeg.toFixed(2) + ' > ' + rRed.deltaDeg.toFixed(2));
});

// 6. 球面镜焦距与成像公式、薄透镜三光线求交与 1/u+1/v=1/f 一致
ok('球面镜与薄透镜成像：像点由三条光线求交得到并与高斯公式一致', () => {
  near(K.sphericalMirrorF(240, true), 120, 1e-12);
  near(K.sphericalMirrorF(240, false), -120, 1e-12);
  for (const [f, u] of [[150, 300], [150, 450], [100, 250], [200, 500]]) {
    const tr = K.thinLensThreeRays(f, u, 40);
    const vTheory = f * u / (u - f);
    near(tr.v, vTheory, 0.02, '像距由光线求交精确等于 fv/(u-f)');
    assert(tr.real && Math.sign(tr.hImg) === -Math.sign(40), '实像倒立且在透镜后');
  }
  // u<f 虚像
  const tv = K.thinLensThreeRays(150, 90, 30);
  near(tv.v, 150 * 90 / (90 - 150), 0.05, '虚像 v<0');
  assert(!tv.real && tv.hImg > 0, '正立放大虚像');
  // 凹透镜 f<0 恒为正立缩小虚像
  for (const u of [60, 150, 400]) {
    const tc = K.thinLensThreeRays(-120, u, 40);
    assert(!tc.real && tc.hImg > 0 && tc.hImg < 40 && tc.v < 0, '凹透镜恒成正立缩小虚像 u=' + u);
  }
});

// 7. 二分法求水面折射点：Snell 残差 < 1e-10；正上方视深 h/n，斜视又浅又偏移
ok('水面折射二分求解与虚像反向延长线束交点（视深、横移、正俯视不偏横）', () => {
  const surfY = 0, nAir = 1, nWater = 1.333;
  const S = { x: 0, y: -80 }; // 水下 80mm 深物体
  const eyeStraight = { x: 0, y: 120 };
  const rStraight = K.refractPointAtHorizontalSurface(S, eyeStraight, surfY, nAir, nWater);
  assert(!rStraight.tir && rStraight.residual < 1e-10, '正俯视 Snell 残差');
  near(rStraight.angleOutDeg, 0, 1e-8, '正俯视出射角为 0');

  const imgStraight = K.apparentImagePoint(S, eyeStraight, surfY, nAir, nWater, 0.8);
  near(imgStraight.image.x, 0, 0.05, '正俯视虚像不发生横向偏移');
  near(-imgStraight.image.y, 80 / 1.333, 0.25, '正俯视视深 h′≈h/n（80/1.333≈60mm）');

  const eyeOblique = { x: 150, y: 120 };
  const rOb = K.refractPointAtHorizontalSurface(S, eyeOblique, surfY, nAir, nWater);
  assert(rOb.angleOutDeg > rOb.angleInDeg, '光从水射入空气：折射角（空气中）大于入射角（水中）');
  const imgOb = K.apparentImagePoint(S, eyeOblique, surfY, nAir, nWater, 1.5);
  assert(imgOb.image.y < 0 && imgOb.image.y > -80, '斜视时虚像仍在水下但比真物浅（靠近水面）');
  assert(imgOb.image.x > 0 && imgOb.image.x < 150, '斜视时虚像向观察者一侧偏移但未超过眼睛正下方');
});

// 8. 水透镜球冠体积守恒与焦距单调关系
ok('水透镜 Cardano 体积守恒：注水越多曲率半径越小焦距越短，抽真空变凹透镜发散', () => {
  for (const vol of [2, 5, 10, 20]) {
    const st = K.waterLensState(vol, 38, 1.333);
    const s = st.sMm;
    const volBackMl = ((Math.PI / 3) * s * s * s + Math.PI * st.aMm * st.aMm * s) / 1000;
    near(volBackMl, vol, 1e-9, '球冠体积反算水量守恒');
    assert(st.fMm > 0 && st.RMm > 0, '正水量为凸水透镜');
  }
  const fSmall = K.waterLensState(2, 38, 1.333).fMm;
  const fLarge = K.waterLensState(16, 38, 1.333).fMm;
  assert(fSmall > fLarge * 2, '注水量增大 8 倍，焦距显著缩短');
  const flat = K.waterLensState(0, 38, 1.333);
  assert(flat.isFlat && flat.fMm === Infinity, '0 净水量平膜不折光');
  const neg = K.waterLensState(-5, 38, 1.333);
  assert(neg.fMm < 0 && neg.sMm < 0, '负压抽水使水透镜内凹发散 f<0');
});

// 9. 简约眼光线束追迹：正常眼焦点落在视网膜，近视在视网膜前（凹透镜矫正归位），远视在视网膜后（凸透镜矫正）
ok('近视/远视成因与眼镜矫正：弥散光斑直径在配上正确镜片后收敛', () => {
  // 模型生理单位 mm：眼简化透镜在 x=0，视网膜在 x=24；正常眼 f_eye=24（看无穷远）
  const normal = K.traceEyeOptics({ eyeLensX: 0, retinaX: 24, eyeF: 24, pupilRmm: 3.5, uObjMm: Infinity });
  near(normal.retinaBlurMm, 0, 1e-6, '正常眼看远视网膜光斑为一点');
  // 近视：眼轴过长 retinaX=26.2，晶状体 f 不变=24 -> 焦点落在 x=24 前（26.2 前的 24 处）
  const myopia = K.traceEyeOptics({ eyeLensX: 0, retinaX: 26.2, eyeF: 24, pupilRmm: 3.5, uObjMm: Infinity });
  assert(myopia.retinaBlurMm > 0.4 && myopia.focusOffsetVsRetinaMm < -1.5, '近视成像在视网膜前、视网膜上有弥散斑');
  near(myopia.retinaBlurMm, 2 * 3.5 * Math.abs(24 - 26.2) / 24, 1e-6, '近视弥散圆直径严格等于几何圆锥公式 D·|Δx|/f');
  // 试多种凹透镜度数找到最佳矫正（凹透镜 f<0）
  let bestMy = { blur: Infinity, gf: 0 };
  for (let gf = -600; gf <= -80; gf += 0.25) {
    const t = K.traceEyeOptics({ eyeLensX: 0, retinaX: 26.2, eyeF: 24, glassX: -12, glassF: gf, pupilRmm: 3.5, uObjMm: Infinity });
    if (t.retinaBlurMm < bestMy.blur) bestMy = { blur: t.retinaBlurMm, gf };
  }
  assert(bestMy.blur < 0.12, '戴合适度数凹透镜后视网膜光斑收敛清晰：best=' + JSON.stringify(bestMy));
  // 反例：近视戴凸透镜更模糊
  const myWrong = K.traceEyeOptics({ eyeLensX: 0, retinaX: 26.2, eyeF: 24, glassX: -12, glassF: Math.abs(bestMy.gf), pupilRmm: 3.5, uObjMm: Infinity });
  assert(myWrong.retinaBlurMm > myopia.retinaBlurMm * 1.2, '近视误戴凸透镜模糊加重（反例成立）');

  // 远视：眼轴过短 retinaX=21.8，看无穷远 f_eye=24 -> 焦点落在视网膜后方 x=24 之后
  const hyper = K.traceEyeOptics({ eyeLensX: 0, retinaX: 21.8, eyeF: 24, pupilRmm: 3.5, uObjMm: Infinity });
  assert(hyper.retinaBlurMm > 0.4 && hyper.focusOffsetVsRetinaMm > 1.5, '远视成像在视网膜后');
  near(hyper.retinaBlurMm, 2 * 3.5 * Math.abs(24 - 21.8) / 24, 1e-6, '远视弥散圆直径严格等于几何圆锥公式 D·|Δx|/f');
  let bestHy = { blur: Infinity, gf: 0 };
  for (let gf = 80; gf <= 600; gf += 0.25) {
    const t = K.traceEyeOptics({ eyeLensX: 0, retinaX: 21.8, eyeF: 24, glassX: -12, glassF: gf, pupilRmm: 3.5, uObjMm: Infinity });
    if (t.retinaBlurMm < bestHy.blur) bestHy = { blur: t.retinaBlurMm, gf };
  }
  assert(bestHy.blur < 0.12, '戴合适度数凸透镜后远视视网膜光斑清晰收敛：best=' + JSON.stringify(bestHy));

  // 正常眼调焦：看近物 u=250mm 时晶状体变凸（焦距变短），由 eyeAccommodationF 计算后光线仍聚在视网膜
  const fNear = K.eyeAccommodationF(250, 0, 24);
  assert(fNear < 24, '看近物睫状体收缩晶状体变厚凸，焦距变短');
  const nearAcc = K.traceEyeOptics({ eyeLensX: 0, retinaX: 24, eyeF: fNear, pupilRmm: 3.5, uObjMm: 250 });
  assert(nearAcc.retinaBlurMm < 0.5, '晶状体调焦后近物仍清晰成像在视网膜上：blur=' + nearAcc.retinaBlurMm.toFixed(4));
});

// 10. 普朗克辐射与热平衡 ODE：3000K 白炽灯下红外辐射热功率 > 红光 > 绿光 > 紫光，紫外对照弱
ok('普朗克黑体辐射积分：红光外红外热效应最强，七色光热效应向紫递减，液柱温升曲线单调趋稳', () => {
  const P = K.thermalBandPowers(3000);
  assert(P.ir > P.red && P.red > P.orange && P.orange > P.yellow && P.yellow > P.green && P.green > P.blue && P.blue > P.indigo && P.indigo > P.violet,
    '红外>红>橙>黄>绿>蓝>靛>紫 单调成立：' + JSON.stringify(Object.fromEntries(Object.entries(P).map(([k, v]) => [k, +v.toFixed(3)]))));
  assert(P.uv < P.violet * 0.5, '紫外外侧波段辐射热功率远小于红外区（对照组几乎不升温）');

  // 温度计随时间单调上升并收敛于平衡温度
  let T = 22;
  const hist = [];
  for (let t = 0; t <= 300; t += 1) { T = K.stepThermometer(T, P.ir, 1, { envTemp: 22 }); if (t % 60 === 0) hist.push(T); }
  for (let i = 1; i < hist.length; i++) assert(hist[i] > hist[i - 1], '液柱温度随时间单调上升');
  const Tend = K.stepThermometer(T, P.ir, 1e5, { envTemp: 22 });
  near(Tend, 22 + 3.4 * P.ir, 1e-6, '长时间后趋近平衡温度 T_env + kGain·P');
});

// 11. Beer-Lambert 色素混合：加清水变浅、蓝+黄出绿、红+黄偏橙、越滴越多越暗
ok('Beer–Lambert 色素减色混合：蓝黄混合显绿、加水稀释变浅、滴得越多吸光越深', () => {
  const water = K.pigmentMixRGB({}, 200);
  near(water.lum, 1.0, 1e-3, '纯清水无色透明');
  const blue5 = K.pigmentMixRGB({ blue: 5 }, 100);
  const blue10 = K.pigmentMixRGB({ blue: 10 }, 100);
  assert(blue10.lum < blue5.lum, '滴得越多颜色越深（吸光增强）');
  const blue5Dilute = K.pigmentMixRGB({ blue: 5 }, 300);
  assert(blue5Dilute.lum > blue5.lum, '加清水稀释颜色变浅');
  const blueYellow = K.pigmentMixRGB({ blue: 4, yellow: 4 }, 100);
  const [r, g, b] = blueYellow.rgb;
  assert(g > r * 2 && g > b * 2, `蓝色素+黄色素混合显绿色：rgb=${blueYellow.rgb.map(x => x.toFixed(2))} hex=${blueYellow.hex}`);
  const redYellow = K.pigmentMixRGB({ red: 4, yellow: 5 }, 100);
  assert(redYellow.rgb[0] > redYellow.rgb[1] && redYellow.rgb[1] > redYellow.rgb[2], `红色素+黄色素偏橙：${redYellow.hex}`);
  // CMY 三原色等量混 -> 趋向黑/暗
  const cmyDark = K.pigmentMixRGB({ magenta: 8, cyan: 8, yellow: 8 }, 100);
  assert(cmyDark.lum < 0.15, '品红青黄三色大量混合趋于黑：lum=' + cmyDark.lum.toFixed(3));
});

// 12. 加色混合：红+绿=黄、红+蓝=品红、绿+蓝=青、三色相加趋白，且亮度叠加增大
ok('RGB 加色混合：两两混合出黄/品红/青，三色混合为白色，总亮度叠加增加', () => {
  const R = { rgb: [1, 0, 0], intensity: 1 }, G = { rgb: [0, 1, 0], intensity: 1 }, B = { rgb: [0, 0, 1], intensity: 1 };
  const rg = K.additiveLightMix([R, G]), rb = K.additiveLightMix([R, B]), gb = K.additiveLightMix([G, B]);
  const w = K.additiveLightMix([R, G, B]);
  // 直接检查 raw 线性通道（hex 有 gamma 编码，raw 更纯）
  assert(rg.raw[0] > 0.9 && rg.raw[1] > 0.9 && rg.raw[2] < 0.01, '红+绿 raw = 黄');
  assert(rb.raw[0] > 0.9 && rb.raw[2] > 0.9 && rb.raw[1] < 0.01, '红+蓝 raw = 品红');
  assert(gb.raw[1] > 0.9 && gb.raw[2] > 0.9 && gb.raw[0] < 0.01, '绿+蓝 raw = 青');
  assert(w.raw.every(c => c > 0.99), '红+绿+蓝 = 白');
  assert(w.lumSum > rg.lumSum && rg.lumSum > (R.rgb[0] + R.rgb[1] + R.rgb[2]) * R.intensity, '加色混合越加越亮（与色素越混越暗相反）');
});

console.log(`\n✅ 全部 ${pass} 组拓展光学纯物理内核断言通过！`);
