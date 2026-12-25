/* ===========================================================================
 * optics-lab-special.js — 初中光学专题特殊实物三维模型与精确折射/曲率物理内核
 * UMD 结构：
 *   纯物理函数（Snell 视位置精确求交、水中铅笔弯折角、球冠水透镜曲率焦距）
 *   不依赖 DOM / THREE，可直接 Node require 做零 DOM 测试。
 *   三维模型构建函数仅在浏览器传入 THREE 时启用。
 * ========================================================================= */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.OpticsLabSpecial = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const DEG = Math.PI / 180;
  const NW = 1.333;

  // ---------------------------------------------------------------------------
  // 纯物理 1：水下/水外点物的精确虚像位置（二维垂直剖面，坐标单位 mm，y 竖直向上，水面 y = waterY）
  // 原理：从物点 (xObj, yObj) 发出的光线射到水面点 xi，按 Snell nW*sinθw = 1*sinθa 折射后精确过眼睛 (eyeX, eyeH)。
  //       用瞳孔左右两条光线（xEye ± halfPupil）在水面上方的折射线反向延长线求交点，得到精确虚像位置。
  // 返回：{ xImg, yImg, virtualDepth, xOffset, iWaterDeg, iAirDeg, waterHitX, waterHitX2, valid }
  // ---------------------------------------------------------------------------
  function solveWaterSurfaceHit(xObj, yObj, waterY, nW, eyeX, eyeH) {
    const depth = waterY - yObj; // 水下深度 > 0
    if (depth <= 1e-6 || eyeH <= waterY + 1) return null;
    const h = depth;
    // f(xi) = 折射光线在 y=eyeH 处的 x 坐标 - eyeX
    function f(xi) {
      const dxW = xi - xObj;
      const Lw = Math.hypot(dxW, h);
      const sinW = dxW / Lw;
      const sinA = nW * sinW;
      if (Math.abs(sinA) >= 0.9999995) return null; // 超过临界角，该入射点方向不能出射到空气
      const slopeA = sinA / Math.sqrt(1 - sinA * sinA); // dx/dy 在空气段
      return (xi + (eyeH - waterY) * slopeA) - eyeX;
    }
    // 扫描找根区间（入射点位于物与眼连线在水面交点附近，范围 [-3000, 3000]）
    const approxXi = xObj + (eyeX - xObj) * (h / (h + (eyeH - waterY)));
    let lo = Math.min(approxXi - 900, xObj - 600), hi = Math.max(approxXi + 900, xObj + 600);
    let prevX = lo, prevE = f(lo), root = null;
    for (let x = lo + 1.5; x <= hi; x += 1.5) {
      const e = f(x);
      if (e !== null && prevE !== null && Number.isFinite(e) && Number.isFinite(prevE) && ((prevE <= 0 && e >= 0) || (prevE >= 0 && e <= 0))) {
        let a = prevX, b = x, ea = prevE;
        for (let it = 0; it < 48; it++) {
          const m = 0.5 * (a + b), em = f(m);
          if ((ea <= 0 && em <= 0) || (ea >= 0 && em >= 0)) { a = m; ea = em; } else b = m;
        }
        root = 0.5 * (a + b);
        break;
      }
      prevE = e; prevX = x;
    }
    if (root === null) return null;
    const dxW = root - xObj;
    const sinW = dxW / Math.hypot(dxW, h);
    const sinA = nW * sinW;
    const slopeA = sinA / Math.sqrt(1 - sinA * sinA); // x = root + slopeA * (y - waterY)
    return {
      xi: root, slopeA,
      iWaterDeg: Math.asin(Math.min(1, Math.abs(sinW))) / DEG,
      iAirDeg: Math.asin(Math.min(1, Math.abs(sinA))) / DEG
    };
  }

  function waterPointVirtualImage(xObj, yObj, waterY, nW, eyeX, eyeH, halfPupil, normalIncidence) {
    nW = nW || NW;
    // 正上方竖直向下俯视：入射角 iW=0，折射角 iA=0，光线不发生横向偏折，仅视深变为 h/n
    if (normalIncidence) {
      const vDepth = (waterY - yObj) / nW;
      return {
        valid: true, normalView: true,
        xImg: xObj, yImg: waterY - vDepth, virtualDepth: vDepth,
        xOffset: 0, waterHitX: xObj, waterHitX2: xObj, xiMid: xObj,
        iWaterDeg: 0, iAirDeg: 0
      };
    }
    const hp = halfPupil != null ? halfPupil : 2.5;
    const r1 = solveWaterSurfaceHit(xObj, yObj, waterY, nW, eyeX - hp, eyeH);
    const r2 = solveWaterSurfaceHit(xObj, yObj, waterY, nW, eyeX + hp, eyeH);
    if (!r1 || !r2 || Math.abs(r2.slopeA - r1.slopeA) < 1e-10) {
      const vDepth = (waterY - yObj) / nW;
      return { valid: false, nearAxisFallback: true, xImg: xObj, yImg: waterY - vDepth, virtualDepth: vDepth, xOffset: 0 };
    }
    const dyWater = (r2.xi - r1.xi) / (r1.slopeA - r2.slopeA);
    const yImg = waterY + dyWater;
    const xImg = r1.xi + r1.slopeA * dyWater;
    const rMid = solveWaterSurfaceHit(xObj, yObj, waterY, nW, eyeX, eyeH);
    return {
      valid: true,
      xImg, yImg,
      virtualDepth: waterY - yImg,
      xOffset: xImg - xObj,
      waterHitX: r1.xi,
      waterHitX2: r2.xi,
      iWaterDeg: rMid ? rMid.iWaterDeg : 0,
      iAirDeg: rMid ? rMid.iAirDeg : 0,
      xiMid: rMid ? rMid.xi : (r1.xi + r2.xi) / 2
    };
  }

  // 由水中物点 + 瞳孔左右边缘 2 条光线直接生成可用于绘制的主光线折线路径（含反延长线交点）
  function waterEyeRays(xObj, yObj, waterY, nW, eyeX, eyeH, halfPupil) {
    const r1 = solveWaterSurfaceHit(xObj, yObj, waterY, nW, eyeX - (halfPupil || 2.5), eyeH);
    const r2 = solveWaterSurfaceHit(xObj, yObj, waterY, nW, eyeX + (halfPupil || 2.5), eyeH);
    if (!r1 || !r2) return [];
    return [
      { start: { x: xObj, y: yObj }, hit: { x: r1.xi, y: waterY }, eye: { x: eyeX - (halfPupil || 2.5), y: eyeH }, slopeA: r1.slopeA, iWaterDeg: r1.iWaterDeg, iAirDeg: r1.iAirDeg },
      { start: { x: xObj, y: yObj }, hit: { x: r2.xi, y: waterY }, eye: { x: eyeX + (halfPupil || 2.5), y: eyeH }, slopeA: r2.slopeA, iWaterDeg: r2.iWaterDeg, iAirDeg: r2.iAirDeg }
    ];
  }

  // ---------------------------------------------------------------------------
  // 纯物理 2：水中铅笔弯折（斜插玻璃杯）
  // 参数：{ waterH (水面 y，mm), surfaceX (铅笔与水面交点的水平 x), tiltFromHorizDeg (铅笔与水平夹角，默认 52°),
  //         eyeX (观察眼睛 x), eyeH (眼睛 y), nW }
  // 约定：铅笔上半截向右上方伸出（dx>0, dy>0），下半截向左下方插入水中（dx<0, dy<0）
  // ---------------------------------------------------------------------------
  function pencilBendAnalysis(opts) {
    const o = opts || {};
    const waterY = o.waterY != null ? o.waterY : 0;
    const sx = o.surfaceX != null ? o.surfaceX : 0;
    const tiltDeg = o.tiltFromHorizDeg != null ? o.tiltFromHorizDeg : 52;
    const nW = o.nW || NW;
    const normalView = !!o.normalView; // true = 正上方竖直俯视；false = 侧前方斜视
    const eyeX = o.eyeX != null ? o.eyeX : 190;
    const eyeH = o.eyeH != null ? o.eyeH : 260;
    const cosA = Math.cos(tiltDeg * DEG), sinA = Math.sin(tiltDeg * DEG);
    const Lup = o.lengthAbove != null ? o.lengthAbove : 105;
    const Ldn = o.lengthBelow != null ? o.lengthBelow : 130;
    const tipReal = { x: sx - Ldn * cosA, y: waterY - Ldn * sinA };
    const topReal = { x: sx + Lup * cosA, y: waterY + Lup * sinA };

    const imagePts = [];
    const N = 12;
    for (let i = 0; i <= N; i++) {
      const s = i / N;
      const xo = sx - Ldn * s * cosA, yo = waterY - Ldn * s * sinA;
      if (i === 0) { imagePts.push({ x: sx, y: waterY, xo, yo, xShift: 0, lift: 0 }); continue; }
      const im = waterPointVirtualImage(xo, yo, waterY, nW, eyeX, eyeH, 2.0, normalView);
      imagePts.push({ x: im.xImg, y: im.yImg, xo, yo, xShift: im.xImg - xo, lift: im.yImg - yo, iWaterDeg: im.iWaterDeg, iAirDeg: im.iAirDeg });
    }
    const tipIm = imagePts[imagePts.length - 1];
    const tipImg = { x: tipIm.x, y: tipIm.y };
    const xShiftTipMm = tipImg.x - tipReal.x;
    const shallowingMm = tipImg.y - tipReal.y; // >0 表示水下底端看起来抬升（视深变浅）

    // 水下视像线段与真实水下段之间在屏幕平面内朝向水面侧（向上）偏折的有符号角：
    // vReal = (-cosA, -sinA)，vVis = normalize(tipImg - S)；vReal 向上方转到 vVis 的角 = atan2(vReal.x*vVis.y - vReal.y*vVis.x 反向取负)
    // 左下象限中，向水面抬起（角度向 180° 靠拢）满足 cross_z = vReal.x*vVis.y - vReal.y*vVis.x < 0，故取 -cross_z 得正抬起角：
    const vLen = Math.hypot(tipImg.x - sx, tipImg.y - waterY) || 1;
    const vx = (tipImg.x - sx) / vLen, vy = (tipImg.y - waterY) / vLen;
    const rx = -cosA, ry = -sinA;
    const crossZ = rx * vy - ry * vx;
    const dot = rx * vx + ry * vy;
    const profileTiltChangeDeg = Math.atan2(-crossZ, dot) / DEG; // 深度压缩引起的剖面连线角变化
    // 正上方竖直俯视时，判断弯折应看水平面 (x,z) 投影是否共线：水下各点 x 未移动，水平投影折转角严格为 0
    const upBendAngleDeg = normalView ? 0 : profileTiltChangeDeg;

    // 代表水下点（水下中点偏下 55% 处）射向眼睛的两条主光线（或竖直光线）用于光路图绘制
    const midX = sx - Ldn * 0.55 * cosA, midY = waterY - Ldn * 0.55 * sinA;
    let rays = [];
    if (normalView) {
      rays = [{ start: { x: midX, y: midY }, hit: { x: midX, y: waterY }, eye: { x: midX, y: eyeH }, slopeA: 0, iWaterDeg: 0, iAirDeg: 0 }];
    } else {
      rays = waterEyeRays(midX, midY, waterY, nW, eyeX, eyeH, 2.5);
    }
    return {
      waterY, surfaceX: sx, tiltDeg, nW, eyeX, eyeH, normalView,
      topReal, tipReal, tipImg, imagePts, rays,
      xShiftTipMm, shallowingMm, upBendAngleDeg, profileTiltChangeDeg,
      realUnderAngleDeg: tiltDeg,
      visUnderAngleDeg: Math.atan2(Math.max(0, waterY - tipImg.y), Math.max(1, sx - tipImg.x)) / DEG,
      bottomDepthMm: waterY - tipReal.y,
      bottomVirtualDepthMm: waterY - tipImg.y
    };
  }

  // ---------------------------------------------------------------------------
  // 纯物理 3：水透镜焦距随注水量变化（球冠体积近似 → 曲率半径 → 薄透镜焦距公式）
  // 半径 a = 30mm 的圆环橡皮膜透镜，注水量 V 决定膜中央鼓起的矢高 sag（曲率半径 R = (a²+sag²)/(2*sag)）。
  // 对称双凸薄透镜：1/f = (n - 1) * (2/R)，因此 f = R / [2(n - 1)]。
  // 注水量基准：waterMl ∈ [4, 28]ml，其中 12ml 时 sag = 4.5mm（约 f≈152mm），线性映射 sag 保证平滑且物理单调。
  // ---------------------------------------------------------------------------
  function getEK() {
    if (typeof window !== 'undefined' && window.OpticsExtKernels) return window.OpticsExtKernels;
    if (typeof require === 'function') {
      try { return require('./optics-ext-kernels.js'); } catch (e) { return null; }
    }
    return null;
  }

  // 水透镜统一物理内核：直接桥接 EK.waterLensState（Cardano 球冠体积守恒）
  // 注水量 waterMl 支持负值（向外抽水使橡皮膜内凹 → f<0 发散的凹水透镜）、0（平膜 f=∞）
  function waterLensCalc(waterMl, opts) {
    const o = opts || {};
    const ringR = o.apertureRadius != null ? o.apertureRadius : 38;
    const nW = o.nWater || 1.333;
    const EK = getEK();
    if (EK && EK.waterLensState) {
      const st = EK.waterLensState(waterMl, ringR, nW);
      return {
        waterMl: st.volMl, sagMm: st.sMm, Rmm: st.RMm, fMm: st.fMm,
        isFlat: st.isFlat, convex: st.convex, nW, radiusMm: ringR,
        thicknessMm: Math.max(0.5, st.sMm * 2)
      };
    }
    const a = ringR, ml = waterMl;
    const c = 1.5 * ml * 1000 / Math.PI;
    const s = Math.cbrt(c + Math.sqrt(c * c + Math.pow(a, 6))) + Math.cbrt(c - Math.sqrt(c * c + Math.pow(a, 6)));
    const isFlat = Math.abs(s) < 1e-7;
    const R = isFlat ? Infinity : (a * a + s * s) / (2 * s);
    const f = isFlat ? Infinity : R / (2 * (nW - 1));
    return { waterMl: ml, sagMm: s, Rmm: R, fMm: f, isFlat, convex: s > 0, nW, radiusMm: a, thicknessMm: Math.abs(s) * 2 };
  }

  return {
    NW,
    DEG,
    solveWaterSurfaceHit,
    waterPointVirtualImage,
    waterEyeRays,
    pencilBendAnalysis,
    waterLensCalc,
    buildPencilCup3D,
    buildFishTank3D,
    buildWaterLens3D,
    tankSectionRefract,
    buildTankSection3D
  };

  // ===========================================================================
  // 以下三维构建函数仅在浏览器传入 THREE 环境时使用（Node require 不会调用）
  // 约定：构建的 group 坐标系以「场景原点」为基准，内部使用绝对坐标直接放入 extraGroup；
  // 因此每次 rebuildExtra3D 会整体重建此 group（参数变化即时反映三维形态）。
  // ===========================================================================

  // 玻璃材质辅助：安全的半透明物理材质（不强依赖 transmission 以免某些显卡黑面）
  function glassLikeMat(THREE, opacity, colorHex) {
    return new THREE.MeshStandardMaterial({
      color: colorHex || '#cfeff5', transparent: true, opacity: opacity != null ? opacity : 0.24,
      roughness: 0.06, metalness: 0.08, side: THREE.DoubleSide, depthWrite: false
    });
  }

  // 1. 水杯 + 斜插铅笔（三维里铅笔是直的，视觉弯折由 2D Overlay 精确 Snell 光路 + 发光视像轮廓叠加呈现）
  function buildPencilCup3D(THREE, group, state) {
    const matsStd = {
      glass: glassLikeMat(THREE, 0.24, '#d8f3f8'),
      water: new THREE.MeshPhysicalMaterial({ color: '#38bdf8', transparent: true, opacity: 0.24, roughness: 0.05, metalness: 0.05, depthWrite: false }),
      waterTop: new THREE.MeshStandardMaterial({ color: '#bae6fd', transparent: true, opacity: 0.38, roughness: 0.12, metalness: 0.35, depthWrite: false }),
      rim: new THREE.MeshStandardMaterial({ color: '#e0f7fa', roughness: 0.15, metalness: 0.35, transparent: true, opacity: 0.85 })
    };
    const R = state.cupRadius || 54;   // 杯半径 mm
    const H = state.cupHeight || 165;  // 杯高 mm
    // 坐标映射：物理剖面 y=0 是桌面；水面高度 waterH = state.waterLevelMm（距桌面 mm）
    const waterY = state.waterLevelMm != null ? state.waterLevelMm : 92;
    const waterZ = state.waterZ != null ? state.waterZ : 0;

    // 外壁（开顶圆筒：CylinderGeometry openEnded=true）
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(R, R, H, 64, 1, true), matsStd.glass);
    wall.position.set(0, H / 2, waterZ);
    group.add(wall);
    // 玻璃底
    const bottom = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 4, 64), matsStd.glass);
    bottom.position.set(0, 2, waterZ);
    group.add(bottom);
    // 杯口高亮玻璃圈
    const rimT = new THREE.Mesh(new THREE.TorusGeometry(R, 1.6, 12, 80), matsStd.rim);
    rimT.rotation.x = Math.PI / 2;
    rimT.position.set(0, H, waterZ);
    group.add(rimT);
    // 水体圆柱与水面圆盘
    if (waterY > 4) {
      const wh = Math.min(H - 4, waterY - 4);
      const body = new THREE.Mesh(new THREE.CylinderGeometry(R - 2.2, R - 2.2, wh, 56), matsStd.water);
      body.position.set(0, 4 + wh / 2, waterZ);
      body.renderOrder = 2;
      group.add(body);
      const surf = new THREE.Mesh(new THREE.CylinderGeometry(R - 2.0, R - 2.0, 0.8, 64), matsStd.waterTop);
      surf.position.set(0, waterY, waterZ);
      surf.renderOrder = 3;
      group.add(surf);
    }

    // 铅笔：局部建一支带「2B」印字贴图的六角黄杆铅笔，长度为 290mm
    // 笔尖朝局部 -Y 端，橡皮头在 +Y 端；通过 Group 旋转摆放倾斜角
    const pencilGroup = makePencilMesh(THREE, state.pencilColor || '#f0ad25');
    const tiltFromHoriz = state.tiltDeg != null ? state.tiltDeg : 52;
    const surfaceX = state.pencilSurfaceX != null ? state.pencilSurfaceX : -12;
    // 水面交点距笔尖距离沿水下段 Ldn（默认 135mm）：铅笔局部原点在笔尖上方 80mm 处或直接用整体定位
    // 令铅笔组内几何中心在 y=0，长度 L=290：笔尖局部 (0, -145, 0)，顶端 (0, +145, 0)
    const len = 290, Ldn = 142;
    // 物理：笔尖在局部 (0, -len/2, 0)，从笔尖往 +Y 方向沿杆轴走到距水面距离 s0 的点即水面交点
    // 设水下段沿杆轴长度 Lsub（= 垂直水深 / sin tilt），限制 <= len-30
    const depthBelow = Math.max(10, waterY - 5);
    const Lsub = Math.min(len - 25, depthBelow / Math.sin(tiltFromHoriz * DEG));
    // 杆轴单位方向（向上）：(cos tilt, sin tilt, 0)，由倾斜角控制（正值表示向右上方斜伸出杯口）
    const dx = Math.cos(tiltFromHoriz * DEG), dy = Math.sin(tiltFromHoriz * DEG);
    // 铅笔中心点 = 水面交点 + 沿杆轴从水面交点向顶端方向移动 ((len/2) - Lsub) 距离
    const offsetFromSurface = (len / 2) - Lsub;
    pencilGroup.position.set(surfaceX + dx * offsetFromSurface, waterY + dy * offsetFromSurface, waterZ);
    // 旋转：铅笔局部 +Y 轴要转到世界 (dx, dy, 0) 方向；rotateZ(θ) 把 (0,1) 转到 (-sinθ, cosθ)
    // 需 (-sinθ, cosθ) = (dx, dy) → θ = atan2(-dx, dy)（绕 Z 轴旋转，在 XY 平面内倾斜）
    pencilGroup.rotation.z = Math.atan2(-dx, dy);
    group.add(pencilGroup);

    // 水面处弯折光环提示圈（柔和的青色小圆环在水面交点位置，标示观察重点）
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(8, 10.2, 48),
      new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(surfaceX, waterY + 1.2, waterZ);
    group.add(ring);
    return { Lsub, waterY, surfaceX };
  }

  function makePencilMesh(THREE, bodyHex) {
    const g = new THREE.Group();
    const len = 290;
    // 笔杆六角柱
    const cnv = document.createElement('canvas');
    cnv.width = 512; cnv.height = 128;
    const c = cnv.getContext('2d');
    c.fillStyle = bodyHex || '#f0ad25';
    c.fillRect(0, 0, 512, 128);
    // 木纹细线与高光棱面
    c.fillStyle = 'rgba(255,255,255,0.14)'; c.fillRect(0, 0, 512, 14);
    c.fillStyle = 'rgba(0,0,0,0.09)'; c.fillRect(0, 84, 512, 12);
    c.fillStyle = '#3b2a12';
    c.font = 'bold 32px Arial, sans-serif';
    c.textBaseline = 'middle';
    c.fillText('BIN · 2B  HB', 120, 66);
    c.fillText('BIN · 2B  HB', 380, 66);
    const tex = new THREE.CanvasTexture(cnv);
    if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
    const bodyMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.48, metalness: 0.08 });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(5.4, 5.4, len - 42, 6), bodyMat);
    shaft.position.y = 8; // 从 -len/2+22 到 +len/2-20
    g.add(shaft);

    // 削尖木头圆锥（上底半径 5.4，下尖 0.8）
    const woodMat = new THREE.MeshStandardMaterial({ color: '#e8c48c', roughness: 0.8 });
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(5.4, 0.85, 22, 6), woodMat);
    cone.position.y = -len / 2 + 11;
    g.add(cone);
    // 石墨铅芯尖
    const leadMat = new THREE.MeshStandardMaterial({ color: '#2b2d30', roughness: 0.4, metalness: 0.5 });
    const lead = new THREE.Mesh(new THREE.ConeGeometry(1.25, 6.5, 12), leadMat);
    lead.rotation.x = Math.PI;
    lead.position.y = -len / 2 + 3.2;
    g.add(lead);

    // 银色铝箍 + 粉色橡皮头
    const ferruleMat = new THREE.MeshStandardMaterial({ color: '#d8dee9', roughness: 0.25, metalness: 0.85 });
    const ferrule = new THREE.Mesh(new THREE.CylinderGeometry(5.7, 5.7, 15, 24), ferruleMat);
    ferrule.position.y = len / 2 - 24;
    g.add(ferrule);
    const eraserMat = new THREE.MeshStandardMaterial({ color: '#f2a7ad', roughness: 0.85 });
    const eraser = new THREE.Mesh(new THREE.CylinderGeometry(5.4, 5.5, 12, 24), eraserMat);
    eraser.position.y = len / 2 - 11;
    g.add(eraser);
    return g;
  }

  // 2. 玻璃水槽 + 游动金鱼 + 右侧瞄准观察镜（复刻参考站 #07 外观）
  function buildFishTank3D(THREE, group, state, tSec, imagePos) {
    const W = 260, D = 160, H = 165;
    const waterY = state.waterLevelMm != null ? state.waterLevelMm : 112;
    const gMat = glassLikeMat(THREE, 0.2, '#d3f5f0');
    const edgeMat = new THREE.LineBasicMaterial({ color: '#99e6dd', transparent: true, opacity: 0.65 });

    // 五面玻璃（底板 + 四侧壁）
    function addBox(w, h, d, x, y, z) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), gMat);
      m.position.set(x, y, z);
      m.renderOrder = 4;
      group.add(m);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), edgeMat);
      edges.position.copy(m.position);
      group.add(edges);
    }
    addBox(W, 4, D, 0, 2, 0);
    addBox(W, H, 3, 0, H / 2, D / 2);
    addBox(W, H, 3, 0, H / 2, -D / 2);
    addBox(3, H, D, -W / 2, H / 2, 0);
    addBox(3, H, D, W / 2, H / 2, 0);

    // 水体与水面高光层
    if (waterY > 5) {
      const wBody = new THREE.Mesh(
        new THREE.BoxGeometry(W - 5, waterY - 4, D - 5),
        new THREE.MeshStandardMaterial({ color: '#38bdf8', transparent: true, opacity: 0.17, roughness: 0.06, depthWrite: false })
      );
      wBody.position.set(0, 4 + (waterY - 4) / 2, 0);
      wBody.renderOrder = 2;
      group.add(wBody);
      const wSurf = new THREE.Mesh(
        new THREE.PlaneGeometry(W - 5, D - 5),
        new THREE.MeshStandardMaterial({ color: '#cffafe', transparent: true, opacity: 0.32, roughness: 0.1, metalness: 0.3, side: THREE.DoubleSide, depthWrite: false })
      );
      wSurf.rotation.x = -Math.PI / 2;
      wSurf.position.set(0, waterY, 0);
      wSurf.renderOrder = 3;
      group.add(wSurf);
    }

    // 玩具鱼（真实鱼）
    const fx = state.fishX != null ? state.fishX : -20;
    const fy = Math.max(14, Math.min(waterY - 12, state.fishY != null ? state.fishY : waterY * 0.55));
    const fz = state.fishZ != null ? state.fishZ : 0;
    const swim = Math.sin(tSec * 2.2) * 3.5;
    const fish = makeFishMesh(THREE, '#fb923c', '#fff7ed', 1.0, false);
    fish.position.set(fx + swim, fy, fz);
    group.add(fish);

    // 虚像鱼（由精确 Snell 计算出的像位置传入 imagePos：{x, y}，z 同真实鱼）
    if (imagePos && state.showGhostFish !== false) {
      const ghost = makeFishMesh(THREE, '#67e8f9', '#ecfeff', 0.95, true);
      ghost.position.set(imagePos.x, imagePos.y, fz);
      ghost.renderOrder = 12;
      group.add(ghost);
      // 虚像外围虚线圈（球面线框光晕）
      const halo = new THREE.Mesh(
        new THREE.SphereGeometry(30, 20, 14),
        new THREE.MeshBasicMaterial({ color: '#22d3ee', wireframe: true, transparent: true, opacity: 0.18, depthWrite: false })
      );
      halo.position.copy(ghost.position);
      halo.scale.set(1.35, 0.75, 0.7);
      group.add(halo);
    }

    // 瞄准观察镜（右侧金属立柱 + 黑色伸缩观察筒，斜指向鱼眼观察视线）
    const scope = new THREE.Group();
    const eyeX = state.eyeOffsetX != null ? state.eyeOffsetX : 250;
    const eyeH = state.eyeHeight != null ? state.eyeHeight : 230;
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(36, 40, 12, 40),
      new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.45, metalness: 0.5 })
    );
    base.position.set(0, 6, 0);
    scope.add(base);
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(5, 6, eyeH - 10, 20),
      new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.22, metalness: 0.9 })
    );
    pole.position.set(0, (eyeH - 10) / 2 + 10, 0);
    scope.add(pole);
    // 观察筒：从 (0, eyeH) 斜指向鱼眼（(fx - eyeX), (fy - eyeH)）
    const tubeGrp = new THREE.Group();
    const aimLen = 95;
    const tubeMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(12, 14, aimLen, 28),
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.3, metalness: 0.2 })
    );
    tubeMesh.position.y = -aimLen / 2;
    tubeGrp.add(tubeMesh);
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(15, 15, 10, 28),
      new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.4, metalness: 0.6 })
    );
    collar.position.y = -aimLen * 0.45;
    tubeGrp.add(collar);
    // 将 tubeGrp 的 -Y 方向对准物方向向量
    const dir = new THREE.Vector3(fx - eyeX, fy - eyeH, fz).normalize();
    tubeGrp.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    tubeGrp.position.set(0, eyeH + 8, 0);
    scope.add(tubeGrp);

    scope.position.set(eyeX, 0, -95); // 观察镜立在后方，观察瞳孔在 (eyeX, eyeH, 0) 剖面内投影
    group.add(scope);
    return { fx, fy: fy, fz, waterY };
  }

  function makeFishMesh(THREE, bodyHex, stripeHex, scaleK, isGhost) {
    const g = new THREE.Group();
    const mat = isGhost
      ? new THREE.MeshBasicMaterial({ color: bodyHex, transparent: true, opacity: 0.42, depthWrite: false })
      : new THREE.MeshStandardMaterial({ color: bodyHex, roughness: 0.42, metalness: 0.08, emissive: new THREE.Color(bodyHex).multiplyScalar(0.08) });
    const stripeMat = isGhost
      ? new THREE.MeshBasicMaterial({ color: stripeHex, transparent: true, opacity: 0.45, depthWrite: false })
      : new THREE.MeshStandardMaterial({ color: stripeHex, roughness: 0.5 });
    const finMat = isGhost
      ? new THREE.MeshBasicMaterial({ color: bodyHex, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false })
      : new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.5, side: THREE.DoubleSide });

    // 鱼身：椭球沿 X 拉长
    const body = new THREE.Mesh(new THREE.SphereGeometry(16, 32, 22), mat);
    body.scale.set(1.75, 0.95, 0.58);
    g.add(body);
    // 白色条纹两道环带
    for (const bx of [-6, 9]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(12.6, 2.6, 12, 32), stripeMat);
      ring.rotation.y = Math.PI / 2;
      ring.scale.set(0.6, 1.05, 1.5);
      ring.position.x = bx;
      ring.scale.set(0.6, 1.12, 1.5);
      g.add(ring);
    }
    // 尾鳍（扁扇三角）
    const tailShape = new THREE.Shape();
    tailShape.moveTo(0, 0); tailShape.lineTo(-20, 15); tailShape.lineTo(-15, 0); tailShape.lineTo(-20, -15); tailShape.closePath();
    const tail = new THREE.Mesh(new THREE.ExtrudeGeometry(tailShape, { depth: 1.6, bevelEnabled: false }), finMat);
    tail.position.set(-24, 0, -0.8);
    g.add(tail);
    // 背鳍
    const dorsalShape = new THREE.Shape();
    dorsalShape.moveTo(10, 12); dorsalShape.quadraticCurveTo(0, 24, -12, 11); dorsalShape.closePath();
    const dorsal = new THREE.Mesh(new THREE.ExtrudeGeometry(dorsalShape, { depth: 1.5, bevelEnabled: false }), finMat);
    dorsal.position.set(0, 0, -0.75);
    g.add(dorsal);
    // 眼睛（白底黑瞳，两侧）
    if (!isGhost) {
      for (const zz of [-8.2, 8.2]) {
        const eyeW = new THREE.Mesh(new THREE.SphereGeometry(3.2, 14, 12), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
        eyeW.position.set(18, 3.5, zz);
        g.add(eyeW);
        const eyeB = new THREE.Mesh(new THREE.SphereGeometry(1.8, 12, 10), new THREE.MeshBasicMaterial({ color: '#111827' }));
        eyeB.position.set(19.5, 3.5, zz * 1.08);
        g.add(eyeB);
      }
    }
    g.scale.setScalar(scaleK);
    return g;
  }

  // 3. 水透镜（青蓝滚花金属环 + 球冠水膜 + U形青蓝软管 + 悬空刻度注射器 + 金属立杆滑座）
  // 坐标：光轴沿 X 方向（y = BEAM_Y = 72），水透镜中心位于 (state.lensX || 0, BEAM_Y, 0)
  function buildWaterLens3D(THREE, group, state, beamY) {
    const by = beamY != null ? beamY : 72;
    const cx = state.lensX || 0;
    const wlMl = state.waterMl != null ? state.waterMl : 30;
    const calc = waterLensCalc(wlMl, { apertureRadius: 38 });
    const sagRaw = calc.sagMm;
    const sag = Math.abs(sagRaw) < 0.35 ? (sagRaw >= 0 ? 0.35 : -0.35) : sagRaw;
    const a = calc.radiusMm; // 38mm

    // 青蓝阳极氧化金属滚花外环（轴线沿 X：CylinderGeometry 默认沿 Y，旋转 z = -PI/2 使轴沿 X）
    const cnv = document.createElement('canvas');
    cnv.width = 256; cnv.height = 64;
    const c = cnv.getContext('2d');
    c.fillStyle = '#0ea5c4'; c.fillRect(0, 0, 256, 64);
    c.strokeStyle = 'rgba(8,47,73,0.55)'; c.lineWidth = 2;
    for (let i = -64; i < 320; i += 8) {
      c.beginPath(); c.moveTo(i, 0); c.lineTo(i + 64, 64); c.stroke();
      c.beginPath(); c.moveTo(i + 64, 0); c.lineTo(i, 64); c.stroke();
    }
    const knurlTex = new THREE.CanvasTexture(cnv);
    knurlTex.wrapS = knurlTex.wrapT = THREE.RepeatWrapping;
    knurlTex.repeat.set(4, 1);
    if (THREE.SRGBColorSpace) knurlTex.colorSpace = THREE.SRGBColorSpace;
    const ringMat = new THREE.MeshStandardMaterial({ map: knurlTex, color: '#22d3ee', roughness: 0.3, metalness: 0.72 });
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(43.5, 43.5, 16, 72, 1, true), ringMat);
    ring.rotation.z = -Math.PI / 2;
    ring.position.set(cx, by, 0);
    group.add(ring);
    // 环两侧金属压圈（Torus 环面法线沿 Z，旋转 y=PI/2 使法线沿 X）
    const trimMat = new THREE.MeshStandardMaterial({ color: '#0891b2', roughness: 0.25, metalness: 0.8 });
    for (const side of [-8.2, 8.2]) {
      const tor = new THREE.Mesh(new THREE.TorusGeometry(42.2, 1.8, 14, 80), trimMat);
      tor.rotation.y = Math.PI / 2;
      tor.position.set(cx + side, by, 0);
      group.add(tor);
    }

    // 透明水膜双凸透镜体：旋转体轮廓（车削），局部车削轴沿 Y，再旋转 z = -PI/2 使光轴沿 X
    const pts = [];
    const Nseg = 28;
    // 上半截面：从中心顶部 (r=0, y=sag) 沿球面到边缘 (r=a, y=0)
    const Rsphere = calc.Rmm;
    const yEdgeOffset = sag - a * a / (2 * Rsphere); // 球心在轴向偏距
    // 简化：用抛物线近似球冠 y(r) = sag * (1 - (r/a)^2)（与球冠在中心曲率完全一致且光滑饱满）
    for (let i = 0; i <= Nseg; i++) {
      const r = (i / Nseg) * a;
      const yy = sag * (1 - (r / a) * (r / a));
      pts.push(new THREE.Vector2(Math.max(0.001, r), yy));
    }
    for (let i = Nseg; i >= 0; i--) {
      const r = (i / Nseg) * a;
      const yy = -sag * (1 - (r / a) * (r / a));
      pts.push(new THREE.Vector2(Math.max(0.001, r), yy));
    }
    const lensGeo = new THREE.LatheGeometry(pts, 64);
    lensGeo.rotateZ(-Math.PI / 2); // Y 轴转为 X 轴
    const waterMat = new THREE.MeshPhysicalMaterial({
      color: '#bfefff', transparent: true, opacity: 0.38, roughness: 0.03, metalness: 0.05,
      transmission: 0.55, ior: 1.333, thickness: 4, clearcoat: 1, depthWrite: false, side: THREE.DoubleSide
    });
    const wlens = new THREE.Mesh(lensGeo, waterMat);
    wlens.position.set(cx, by, 0);
    wlens.renderOrder = 6;
    group.add(wlens);
    // 橡皮膜金属色轮廓高光
    const rimLight = new THREE.Mesh(
      new THREE.TorusGeometry(a, 0.55, 8, 72),
      new THREE.MeshBasicMaterial({ color: '#e0f2fe', transparent: true, opacity: 0.75 })
    );
    rimLight.rotation.y = Math.PI / 2;
    rimLight.position.set(cx, by, 0);
    group.add(rimLight);

    // 立杆与光具座滑座（从地面 y=0 到环底 by - 35）
    const steelMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.24, metalness: 0.88 });
    const slider = new THREE.Mesh(new THREE.BoxGeometry(46, 12, 66), new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.4, metalness: 0.65 }));
    slider.position.set(cx, 11, 0);
    group.add(slider);
    const stemH = Math.max(10, (by - 43) - 14);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.2, stemH, 20), steelMat);
    stem.position.set(cx, 14 + stemH / 2, 0);
    group.add(stem);
    // 滑座旋钮黑螺钉
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 5.5, 10, 16), new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.5 }));
    knob.position.set(cx + 12, 20, 26);
    group.add(knob);

    // 侧后方注水装置：软管从环体左后侧接口引出，绕到左后侧斜置支架上的注射器，完全避开正前方光路与观察视线！
    const syrZ = -78; // 侧后方 z 偏移
    const tubePts = [
      new THREE.Vector3(cx, by + 40, -22),
      new THREE.Vector3(cx - 4, by + 54, -48),
      new THREE.Vector3(cx - 12, by + 62, syrZ),
      new THREE.Vector3(cx - 18, by + 68, syrZ)
    ];
    const curve = new THREE.CatmullRomCurve3(tubePts);
    const hose = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 40, 3.6, 14, false),
      new THREE.MeshStandardMaterial({ color: '#22d3ee', transparent: true, opacity: 0.85, roughness: 0.2, metalness: 0.15 })
    );
    group.add(hose);
    // 白色管夹
    const clip = new THREE.Mesh(new THREE.BoxGeometry(9, 12, 9), new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.4 }));
    clip.position.set(cx - 12, by + 62, syrZ);
    group.add(clip);

    // 斜置注射器（轴线沿 (-cos38°, sin38°, 0) 向左上倾斜，针嘴在低端 (cx-18, by+68, syrZ)）
    const tilt = 38 * Math.PI / 180;
    const dirT = new THREE.Vector3(-Math.cos(tilt), Math.sin(tilt), 0); // 沿针筒从针嘴指向推柄方向
    const origRotZ = Math.PI / 2 - tilt; // CylinderGeometry 默认沿 Y 轴，旋转 z = -(π/2 - tilt)? 计算：局部 +Y 旋转 z 后 = (-sin z, cos z)，要等于 dirT=(-cos t, sin t) -> sin z = cos t 且 cos z = sin t => z = π/2 - t ✓
    const rotZ = Math.PI / 2 - tilt;
    function placeCyl(geo, mat, distFromTip) {
      const mObj = new THREE.Mesh(geo, mat);
      mObj.rotation.z = rotZ;
      const base = new THREE.Vector3(cx - 18, by + 68, syrZ);
      mObj.position.copy(base).addScaledVector(dirT, distFromTip);
      group.add(mObj);
      return mObj;
    }
    const syrLen = 84;
    const glassSyr = new THREE.Mesh(
      new THREE.CylinderGeometry(10, 10, syrLen, 32, 1, true),
      new THREE.MeshStandardMaterial({ color: '#f8fafc', transparent: true, opacity: 0.42, roughness: 0.08, side: THREE.DoubleSide, depthWrite: false })
    );
    glassSyr.rotation.z = rotZ;
    glassSyr.position.set(cx - 18, by + 68, syrZ).addScaledVector(dirT, syrLen / 2);
    group.add(glassSyr);
    const waterInSyr = Math.max(5, Math.min(72, 48 - wlMl * 0.52));
    placeCyl(new THREE.CylinderGeometry(8.8, 8.8, waterInSyr, 24), new THREE.MeshStandardMaterial({ color: '#38bdf8', transparent: true, opacity: 0.68, roughness: 0.15 }), syrLen - waterInSyr / 2);
    const plungerX = syrLen - waterInSyr;
    placeCyl(new THREE.CylinderGeometry(9.2, 9.2, 6, 24), new THREE.MeshStandardMaterial({ color: '#0284c7', roughness: 0.5 }), plungerX - 3);
    placeCyl(new THREE.CylinderGeometry(2.2, 2.2, 34, 12), steelMat, plungerX - 6 - 17);
    placeCyl(new THREE.CylinderGeometry(13, 13, 4, 28), trimMat, plungerX - 6 - 34);
    // 刻度环 8 道（垂直于筒轴）
    const tickMat = new THREE.MeshBasicMaterial({ color: '#1e293b', transparent: true, opacity: 0.65 });
    for (let k = 1; k <= 8; k++) {
      const tk = new THREE.Mesh(new THREE.TorusGeometry(10.15, 0.32, 6, 32), tickMat);
      // Torus 默认在 XY 平面法线 Z；需法线沿 dirT：先把法线 Z 转到 dirT 用 lookAt
      const pos = new THREE.Vector3(cx - 18, by + 68, syrZ).addScaledVector(dirT, k * 9);
      tk.position.copy(pos);
      tk.lookAt(pos.clone().add(dirT));
      group.add(tk);
    }
    // 针筒支架立柱（落地到桌面 y=14 底座高度，托住筒身中部）
    const midP = new THREE.Vector3(cx - 18, by + 68, syrZ).addScaledVector(dirT, syrLen * 0.45);
    const standH = Math.max(10, midP.y - 22);
    const syrPost = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.8, standH, 18), steelMat);
    syrPost.position.set(midP.x, 14 + standH / 2, syrZ);
    group.add(syrPost);
    const syrBaseP = new THREE.Mesh(new THREE.CylinderGeometry(18, 20, 8, 24), new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.45, metalness: 0.5 }));
    syrBaseP.position.set(midP.x, 18, syrZ);
    group.add(syrBaseP);

    // 进水小接头（环顶后侧接口）
    const port = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 5.5, 8, 16), trimMat);
    port.position.set(cx, by + 42, -20);
    port.rotation.x = -0.7;
    group.add(port);
  }


  // ===========================================================================
  // 竖直剖面水槽折射内核（二维剖面坐标 x 水平向右、y 竖直向上，单位 mm）
  // 水面为水平平面 y = waterY，界面法线沿竖直方向（切向分量守恒、法向分量按 Snell 改变）。
  // dirMode = 'air2med'：光从上方空气斜射向水面（入射方向 (+sin i, -cos i)），折射入水 (sin r, -cos r)。
  // dirMode = 'med2air'：光从下方水中斜射向水面（入射方向 (+sin i, +cos i)），折射入空气 (sin r, +cos r)，i>C 全反射。
  // ===========================================================================
  function tankSectionRefract(opts) {
    const nMed = (opts && opts.nMed) || 1.333;
    const nAir = 1.0;
    const iDeg = Math.max(0, Math.min(89.5, (opts && opts.iDeg != null ? opts.iDeg : 45)));
    const dirMode = (opts && opts.dirMode) || 'air2med';
    const waterY = (opts && opts.waterY != null) ? opts.waterY : 145;
    const halfW = (opts && opts.halfW) || 170;
    const bottomY = 6;
    const iRad = iDeg * DEG;
    const sI = Math.sin(iRad), cI = Math.cos(iRad);
    const n1 = dirMode === 'air2med' ? nAir : nMed;
    const n2 = dirMode === 'air2med' ? nMed : nAir;
    const sinT = (n1 / n2) * sI;
    const Cdeg = n1 > n2 ? Math.asin(Math.min(1, n2 / n1)) / DEG : 90;
    const isTIR = dirMode === 'med2air' && sinT >= 1.0 - 1e-9 && iDeg > Cdeg - 1e-6;
    const rDeg = isTIR ? null : Math.asin(Math.max(-1, Math.min(1, sinT))) / DEG;

    const sR = rDeg == null ? 0 : Math.sin(rDeg * DEG);
    const cR = rDeg == null ? 0 : Math.cos(rDeg * DEG);
    const inDir = dirMode === 'air2med' ? { x: sI, y: -cI } : { x: sI, y: cI };
    const reflDir = dirMode === 'air2med' ? { x: sI, y: cI } : { x: sI, y: -cI };
    const outDir = dirMode === 'air2med' ? { x: sR, y: -cR } : { x: sR, y: cR };

    const L_in = 235, L_refl = 205;
    const O = { x: 0, y: waterY };
    const inStart = { x: O.x - inDir.x * L_in, y: O.y - inDir.y * L_in };
    const reflEnd = { x: O.x + reflDir.x * L_refl, y: O.y + reflDir.y * L_refl };
    // 折射末端：延伸到槽底或侧壁（取最近交点），模拟激光射在槽底形成亮斑
    let outEnd = null;
    let outLenMm = null;
    if (!isTIR) {
      const ty = outDir.y < -1e-6 ? (bottomY - O.y) / outDir.y : (outDir.y > 1e-6 ? (waterY + 190 - O.y) / outDir.y : 300);
      const tx = Math.abs(outDir.x) > 1e-6 ? (((outDir.x > 0 ? (halfW - 8) : (-halfW + 8)) - O.x) / outDir.x) : 1e9;
      outLenMm = Math.max(10, Math.min(560, ty, tx));
      outEnd = { x: O.x + outDir.x * outLenMm, y: O.y + outDir.y * outLenMm };
    }

    // 入射角与折射角用向量复核（绝不依赖输入）
    const iCheck = Math.atan2(Math.abs(inDir.x), Math.abs(inDir.y)) / DEG;
    const rCheck = isTIR ? null : Math.atan2(Math.abs(outDir.x), Math.abs(outDir.y)) / DEG;
    const snellResidual = Math.abs(n1 * Math.sin(iCheck * DEG) - n2 * (isTIR ? 0 : Math.sin(rCheck * DEG)));

    return {
      O, inStart, inDir, outDir, reflDir, outEnd, reflEnd, outLenMm,
      normalTop: { x: O.x, y: O.y + 145 }, normalBot: { x: O.x, y: O.y - 115 },
      iDeg, iCheck, rDeg, rCheck, reflDeg: iDeg, Cdeg, isTIR, n1, n2, sinT, snellResidual, waterY, halfW, dirMode
    };
  }

  // 三维亚克力透明敞口水槽 + 水位标尺 + 金属激光笔 + 空间立体发光光路（任何旋转视角均真实存在）
  function buildTankSection3D(THREE, group, state, calc) {
    const c = calc || tankSectionRefract(state);
    const waterY = c.waterY, halfW = c.halfW, halfD = 72, wallT = 5, H = 218;
    const acrylic = glassLikeMat(THREE, 0.14, '#d8f3ff');
    const rimMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.38, metalness: 0.65 });
    const box = (w, h, d, x, y, z, mat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      group.add(m);
      return m;
    };
    // 底板与四壁（前面板透明度很低，便于清晰观察）
    box(halfW * 2 + wallT * 2, wallT, halfD * 2 + wallT * 2, 0, wallT / 2, 0, rimMat);
    box(wallT, H, halfD * 2 + wallT * 2, -halfW - wallT / 2, H / 2 + wallT, 0, acrylic);
    box(wallT, H, halfD * 2 + wallT * 2, halfW + wallT / 2, H / 2 + wallT, 0, acrylic);
    box(halfW * 2, H, wallT, 0, H / 2 + wallT, -halfD - wallT / 2, acrylic);
    box(halfW * 2, H, wallT, 0, H / 2 + wallT, halfD + wallT / 2, glassLikeMat(THREE, 0.065, '#e0f2fe'));
    // 金属包边顶框（前后两条、左右两条）
    box(halfW * 2 + 14, 5, 7, 0, H + wallT, halfD + wallT / 2, rimMat);
    box(halfW * 2 + 14, 5, 7, 0, H + wallT, -halfD - wallT / 2, rimMat);
    box(7, 5, halfD * 2 + 14, -halfW - wallT / 2, H + wallT, 0, rimMat);
    box(7, 5, halfD * 2 + 14, halfW + wallT / 2, H + wallT, 0, rimMat);
    // 底部四个橡胶脚垫
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(11, 12, 8, 18), rimMat);
      foot.position.set(sx * (halfW - 14), 4, sz * (halfD - 14));
      group.add(foot);
    }

    // 水体半透明体与水面高亮镜面（'玻璃'介质模式用更高折光质感淡蓝灰色）
    const isGlassMed = (c.n2 > 1.42 && state.dirMode === 'air2med') || (state.nMed > 1.42 && state.dirMode === 'med2air');
    const wH = waterY - 7;
    const waterMat = new THREE.MeshPhysicalMaterial({
      color: isGlassMed ? '#93c5fd' : '#1d9bf0', transparent: true, opacity: isGlassMed ? 0.20 : 0.23,
      roughness: 0.08, metalness: 0.05, transmission: 0, depthWrite: false
    });
    const waterBox = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 - 4, wH, halfD * 2 - 4), waterMat);
    waterBox.position.set(0, 7 + wH / 2, 0);
    group.add(waterBox);
    const surf = new THREE.Mesh(
      new THREE.PlaneGeometry(halfW * 2 - 4, halfD * 2 - 4),
      new THREE.MeshBasicMaterial({ color: '#7dd3fc', transparent: true, opacity: 0.26, side: THREE.DoubleSide, depthWrite: false })
    );
    surf.rotation.x = -Math.PI / 2;
    surf.position.set(0, waterY + 0.3, 0);
    group.add(surf);
    // 水面波纹细环
    const waveMat = new THREE.MeshBasicMaterial({ color: '#bae6fd', transparent: true, opacity: 0.55 });
    for (let k = 1; k <= 4; k++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(18 + k * 19, 0.5, 6, 48), waveMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, waterY + 0.7, 0);
      group.add(ring);
    }

    // 左侧内壁金属水位标尺（Canvas 刻度纹理）
    const rulerCv = document.createElement('canvas');
    rulerCv.width = 128; rulerCv.height = 1024;
    const rctx = rulerCv.getContext('2d');
    rctx.fillStyle = '#e2e8f0'; rctx.fillRect(0, 0, 128, 1024);
    rctx.fillStyle = '#1e293b';
    rctx.font = 'bold 26px sans-serif'; rctx.textAlign = 'left';
    for (let mm = 0; mm <= 200; mm += 5) {
      const py = 1024 - (mm / 200) * 960 - 32;
      const tickLen = mm % 20 === 0 ? 48 : (mm % 10 === 0 ? 30 : 16);
      rctx.fillRect(8, py, tickLen, mm % 20 === 0 ? 3.5 : 2);
      if (mm % 20 === 0) rctx.fillText(String(mm), 62, py + 9);
    }
    const rulerTex = new THREE.CanvasTexture(rulerCv);
    if (THREE.SRGBColorSpace) rulerTex.colorSpace = THREE.SRGBColorSpace;
    const ruler = new THREE.Mesh(
      new THREE.PlaneGeometry(26, 208),
      new THREE.MeshStandardMaterial({ map: rulerTex, roughness: 0.35, metalness: 0.3 })
    );
    ruler.position.set(-halfW + 1.5, 108, halfD - 16);
    ruler.rotation.y = Math.PI / 4;
    group.add(ruler);

    // 激光发射器金属圆筒（置于入射起点后方，出射口对准 O）
    const dir3 = new THREE.Vector3(c.inDir.x, c.inDir.y, 0).normalize();
    const nose = new THREE.Vector3(c.inStart.x, c.inStart.y, 0);
    const bodyLen = 78;
    const bodyCenter = nose.clone().addScaledVector(dir3, -bodyLen * 0.5 - 10);
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(11, 11, bodyLen, 28),
      new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.28, metalness: 0.82 })
    );
    body.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir3);
    body.position.copy(bodyCenter);
    group.add(body);
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(11.6, 11.6, 7, 28),
      new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.4, metalness: 0.3 })
    );
    collar.quaternion.copy(body.quaternion);
    collar.position.copy(nose).addScaledVector(dir3, -6);
    group.add(collar);
    const grip = new THREE.Mesh(
      new THREE.CylinderGeometry(11.3, 11.3, 5, 24),
      new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.6 })
    );
    grip.quaternion.copy(body.quaternion);
    grip.position.copy(nose).addScaledVector(dir3, -bodyLen * 0.62);
    group.add(grip);

    // 空间立体发光圆管（所有光路都在真实三维空间，不在地面 y=72）
    const mkTube = (p1, p2, rad, hex, op) => {
      if (!p1 || !p2) return;
      const a = new THREE.Vector3(p1.x, p1.y, 0), b = new THREE.Vector3(p2.x, p2.y, 0);
      const d = b.clone().sub(a), len = d.length();
      if (len < 1) return;
      const m = new THREE.Mesh(
        new THREE.CylinderGeometry(rad, rad, len, 10, 1, true),
        new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: op == null ? 0.88 : op, depthWrite: false })
      );
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
      m.position.copy(a).add(b).multiplyScalar(0.5);
      m.renderOrder = 30;
      group.add(m);
    };
    mkTube(c.inStart, c.O, 1.7, '#ff2d20', 0.95);          // 入射红光
    mkTube(c.inStart, c.O, 4.2, '#ff5a4d', 0.18);          // 入射外晕
    if (!c.isTIR && c.outEnd) {
      mkTube(c.O, c.outEnd, 1.8, '#ffb703', 0.95);         // 折射光（琥珀亮黄，与入射红光视觉区分便于学生辨认！）
      mkTube(c.O, c.outEnd, 4.6, '#ffcf5c', 0.20);
    }
    if (c.reflEnd && c.iDeg > 0.5) {
      mkTube(c.O, c.reflEnd, 1.25, c.isTIR ? '#ff2d20' : '#fb7185', c.isTIR ? 0.95 : 0.62); // 反射光（全反射时为亮红强反射）
      if (c.isTIR) mkTube(c.O, c.reflEnd, 4.4, '#ff2d20', 0.22);
    }
    // 法线（竖直蓝色虚线管段，14 段间隔）
    const nSegs = 14;
    const yA = c.normalBot.y, yB = c.normalTop.y;
    for (let k = 0; k < nSegs; k += 2) {
      const t1 = k / nSegs, t2 = (k + 1) / nSegs;
      const y1 = yA + (yB - yA) * t1, y2 = yA + (yB - yA) * t2;
      mkTube({ x: 0, y: y1 }, { x: 0, y: y2 }, 0.55, '#38bdf8', 0.78);
    }
    // 槽底激光亮斑（未全反射时）
    if (c.outEnd && c.dirMode === 'air2med' && c.outEnd.y < 20) {
      const spot = new THREE.Mesh(
        new THREE.CircleGeometry(8, 24),
        new THREE.MeshBasicMaterial({ color: '#ffd166', transparent: true, opacity: 0.85, side: THREE.DoubleSide })
      );
      spot.rotation.x = -Math.PI / 2;
      spot.position.set(c.outEnd.x, 7.3, 0);
      group.add(spot);
    }
  }


});
