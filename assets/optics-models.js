/**
 * optics-models.js — 小彬老师虚拟实验平台 · 三次光学实验全部器材三维模型与反射演示仪内核（原创实现）
 * 依赖：assets/three-global.min.js + assets/optics-kit.js
 * 统一局部约定（mm）：+X = 光轴/法线正向，Z = 器材横向宽度，+Y = 竖直向上，group 原点在桌面接触处 (0,0,0)。
 */
(function () {
  'use strict';
  const K = window.OpticsKit;
  if (!K) throw new Error('optics-kit.js must be loaded before optics-models.js');
  K.models = {};

  // 第2次平面镜成像原创流线夹脚曲线（离玻璃面内壁水平距离 mm、高度 mm）
  const STAND_CURVE = [
    [0, 59.8], [0.7, 59.6], [1.4, 59.4], [2.1, 59.1], [2.7, 58.7], [3.4, 58.2], [4.0, 57.7],
    [4.7, 57.0], [5.3, 56.3], [5.8, 55.6], [6.3, 54.7], [6.8, 53.8], [7.2, 52.8], [7.6, 51.7],
    [7.9, 50.5], [8.2, 49.3], [8.4, 48.0], [9.5, 42.8], [10.8, 38.0], [12.3, 33.6], [14.1, 29.7],
    [16.1, 26.1], [18.2, 22.9], [20.6, 20.0], [23.1, 17.5], [25.9, 15.3], [28.7, 13.4], [31.7, 11.9],
    [34.8, 10.6], [38.1, 9.6], [41.4, 8.8], [44.9, 8.3], [48.4, 8.0]
  ];
  K.STAND_CURVE = STAND_CURVE;

  // ===========================================================================
  // 纯物理内核：光的反射（镜面水平朝上，法线 +Y，入射点 O，右板绕竖直法线轴向后折转 foldDeg）
  // ===========================================================================
  const REFL_GEOM = {
    plinthW: 279, plinthH: 10, plinthD: 102, plinthZ: -11.5,
    boardR: 130, boardT: 3, boardPivotY: 45, boardZ: -12.0,
    get boardFrontZ() { return this.boardZ + this.boardT / 2; }, // -10.5
    mirrorW: 38, mirrorT: 2.6, mirrorD: 16, mirrorTopY: 40, mirrorZ: -7.5,
    rayZ: -9.65,          // 光束所在竖直平面 z（板前表面 -10.5 前方 0.85mm，光斑绝不入板也不被板挡）
    pivotY: 45,           // 半圆圆心在 y=45，O 在 y=40（O 比直径线略低 5mm，与实物一致）
    apDistMm: 96,         // 笔尖出光口到 O 的距离（笔身搭在刻度环外圈，构图与实物一致）
    outLenMm: 196         // 反射光束射出长度（射出半圆外柔和淡出）
  };
  K.REFL_GEOM = REFL_GEOM;

  function vecReflect(d, n) {
    const dot = d.x * n.x + d.y * n.y + d.z * n.z;
    return { x: d.x - 2 * dot * n.x, y: d.y - 2 * dot * n.y, z: d.z - 2 * dot * n.z };
  }
  function vLen(v) { return Math.hypot(v.x, v.y, v.z); }
  function vNorm(v) { const l = vLen(v) || 1; return { x: v.x / l, y: v.y / l, z: v.z / l }; }

  /**
   * reflectionPhysics({angleDeg, foldDeg, side, on}) —— side=-1 激光在左侧，+1 在右侧。
   * 所有角度读数均由向量夹角 dot 反算（acos），不直接回显输入，保证物理自检独立性。
   */
  K.reflectionPhysics = function (opts) {
    const angleDeg = K.clamp(Number(opts.angleDeg != null ? opts.angleDeg : 40), 0, 85);
    const foldDeg = K.clamp(Number(opts.foldDeg != null ? opts.foldDeg : 0), 0, 90);
    const side = (Number(opts.side) >= 0) ? 1 : -1;
    const on = opts.on !== false;
    const G = REFL_GEOM;
    const rad = K.rad(angleDeg);

    // 入射点 O 位于镜面顶面中心（y=40, z=rayZ）
    const O = { x: 0, y: G.mirrorTopY, z: G.rayZ };
    // 从 O 指向笔尖出光口的单位向量：左笔 side=-1 时 x 为负
    const uAway = { x: side * Math.sin(rad), y: Math.cos(rad), z: 0 };
    const E = { x: O.x + uAway.x * G.apDistMm, y: O.y + uAway.y * G.apDistMm, z: G.rayZ };
    const dIn = vNorm({ x: O.x - E.x, y: O.y - E.y, z: O.z - E.z });
    const normal = { x: 0, y: 1, z: 0 };
    const dOut = vNorm(vecReflect(dIn, normal));

    const clampCos = c => Math.max(-1, Math.min(1, c));
    const minusDIn = { x: -dIn.x, y: -dIn.y, z: -dIn.z }; // 逆着入射光方向（指向来光）
    const iDeg = K.deg(Math.acos(clampCos(minusDIn.x * normal.x + minusDIn.y * normal.y + minusDIn.z * normal.z)));
    const rDeg = K.deg(Math.acos(clampCos(dOut.x * normal.x + dOut.y * normal.y + dOut.z * normal.z)));

    // 反射光与半圆刻度盘（圆心 (0,45) 在 XY 平面，半径 R=118mm 处）的交点
    const Rs = 111;
    const ux = dOut.x, uy = dOut.y, oyLocal = O.y - G.pivotY; // -5
    const tRing = Math.max(0, oyLocal * uy + Math.sqrt(Math.max(0, oyLocal * oyLocal * uy * uy - (oyLocal * oyLocal - Rs * Rs))));
    const rxRing = dOut.x * tRing, rylRing = oyLocal + dOut.y * tRing;

    // 右板前表面平面：过铰链轴 (0, G.boardZ)，外法线 n_front = (sin φ, 0, cos φ)（φ 向后折为向 -z 摆）
    const phi = K.rad(foldDeg);
    const nFront = { x: Math.sin(phi), y: 0, z: Math.cos(phi) };
    const px = rxRing - 0, pz = G.rayZ - G.boardZ;
    // 点到平面有向距离（>0 表示在板前方），减去板厚半值 1.5mm 得距前表面净距
    const dFront = (px * nFront.x + pz * nFront.z) - G.boardT / 2;

    // 光迹在右板正面可见度：共面时净距约 0.85mm，清晰可见；偏离超过光晕宽度或绕到板背面后消失
    let traceIntensity = 0;
    if (dFront > -1.4 && dFront < 3.2) {
      traceIntensity = dFront < 0.85
        ? K.clamp((dFront + 1.4) / 2.25, 0, 1)
        : K.clamp(1 - (dFront - 0.85) / 2.35, 0, 1);
    }

    // 入射光线在刻度环（R=111）上的来光侧端点（沿 -dIn 方向从 O 走出）
    const bx = -dIn.x, by = -dIn.y;
    const tL = (oyLocal * by) + Math.sqrt(Math.max(0, oyLocal * oyLocal * by * by - (oyLocal * oyLocal - Rs * Rs)));
    const incRingPt = { x: bx * tL, yl: oyLocal + by * tL };
    const refRingPt = { x: rxRing, yl: rylRing };

    // 若反射光落在未折转的左半板（仅 side=+1 时发生），左板不动，光迹强度恒为 1
    const reflOnRight = refRingPt.x >= -0.01;
    const effTraceIntensity = reflOnRight ? traceIntensity : (opts.showTrace === false ? 0 : 1);

    // 逆着反射光入射检验（可逆）：入射行进方向 = -dOut（从反射方向朝 O 射入），反射后方向 revOut 应等于 -dIn（射回原笔尖 E）
    const revDir = vNorm({ x: -dOut.x, y: -dOut.y, z: 0 });
    const revOut = vNorm(vecReflect(revDir, normal));
    const backToSource = vNorm({ x: -dIn.x, y: -dIn.y, z: 0 }); // 从 O 返回原光源的方向

    return {
      angleDeg, foldDeg, side, on,
      O, E, dIn, dOut, normal,
      mirrorOutEnd: { x: O.x + dOut.x * G.outLenMm, y: O.y + dOut.y * G.outLenMm, z: G.rayZ },
      iDeg, rDeg, mirrorGrazeDeg: 90 - iDeg,
      dFront, traceIntensity: effTraceIntensity, rawRightTrace: traceIntensity, reflOnRight,
      incRingPt, refRingPt,
      revInDir: revDir, revOutDir: revOut,
      // 反向入射的反射出射方向 与 返回原光源方向 的夹角（0° = 严格沿原路返回）
      revCoaxialDeg: K.deg(Math.acos(K.clamp(backToSource.x * revOut.x + backToSource.y * revOut.y, -1, 1))),
      reflAngleDeg: Math.max(0, K.deg(Math.atan2(Math.abs(dOut.x), Math.max(1e-6, dOut.y))))
    };
  };

  // ===========================================================================
  // 激光笔（Ø13mm × 100mm 金属笔身，局部 +X 出光，原点在笔身中心，出光口在 x=+50.2）
  // ===========================================================================
  K.models.buildLaserPen = function (M, opts) {
    opts = opts || {};
    const g = new THREE.Group();
    // 笔身主体
    const body = K.mesh(K.cylX(6.5, 100, 48), M.penBody, 0, 0, 0, g);
    // 尾盖圆弧 + 尾部胶圈
    K.mesh(K.latheX([[0.01, -53.2], [4.2, -53.0], [5.9, -52.2], [6.5, -50.8], [6.5, -50.0]], 48), M.penBody, 0, 0, 0, g);
    K.mesh(K.cylX(6.56, 1.6, 48), M.rubber, -47.5, 0, 0, g);
    // 前端银环（x=42~48.8）
    K.mesh(K.cylX(6.62, 6.8, 48), M.penSilver, 45.4, 0, 0, g);
    // 哑光塑料色环（随激光颜色切换，略凸出笔身）
    const ringMat = new THREE.MeshStandardMaterial({
      color: '#ff0704', roughness: 0.63, metalness: 0.02,
      emissive: new THREE.Color('#ff0704'), emissiveIntensity: 0.08
    });
    K.mesh(K.latheX([[6.55, 39.8], [6.95, 40.3], [6.95, 42.5], [6.55, 43.0]], 48), ringMat, 0, 0, 0, g);
    // 出光口压圈与出光窗
    const bezelGeo = new THREE.TorusGeometry(1.9, 0.32, 12, 36); bezelGeo.rotateY(Math.PI / 2);
    K.mesh(bezelGeo, M.penBezel, 50.1, 0, 0, g);
    const winMat = new THREE.MeshBasicMaterial({ color: '#ff3018', toneMapped: false });
    const winGeo = new THREE.CircleGeometry(1.62, 32); winGeo.rotateY(Math.PI / 2);
    K.mesh(winGeo, winMat, 50.2, 0, 0, g);
    const tipGlow = K.makeGlowSprite('#ff2a1a', 7.5, 0.85);
    tipGlow.position.set(50.6, 0, 0);
    g.add(tipGlow);

    // 笔身中缝细环 + 激光警示小黄标（真实感微细节）
    const seamGeo = new THREE.TorusGeometry(6.52, 0.12, 8, 48); seamGeo.rotateY(Math.PI / 2);
    K.mesh(seamGeo, M.rubber, -31, 0, 0, g);
    const warnCanvas = K.makeCanvas(96, 48), wctx = warnCanvas.getContext('2d');
    wctx.fillStyle = '#ecc82b'; wctx.fillRect(0, 0, 96, 48);
    wctx.strokeStyle = '#1d1d1d'; wctx.lineWidth = 3; wctx.strokeRect(2, 2, 92, 44);
    wctx.beginPath(); wctx.moveTo(22, 10); wctx.lineTo(8, 38); wctx.lineTo(36, 38); wctx.closePath();
    wctx.strokeStyle = '#1d1d1d'; wctx.lineWidth = 2.5; wctx.stroke();
    wctx.fillStyle = '#1d1d1d'; wctx.fillRect(18, 20, 5, 5);
    wctx.fillRect(48, 12, 38, 4); wctx.fillRect(48, 21, 32, 3); wctx.fillRect(48, 29, 36, 3);
    const warnMat = new THREE.MeshStandardMaterial({ map: K.canvasTex(warnCanvas, true), roughness: 0.65 });
    const warn = K.mesh(new THREE.PlaneGeometry(13, 6.5), warnMat, -12, 0, 6.48, g);
    warn.rotation.z = -Math.PI / 2; // 平躺在笔身侧面（局部 +Z 面）
    warn.rotation.set(Math.PI / 2, 0, -Math.PI / 2);

    // 激光开关座 + 半球银色按钮（可直接点击开关）
    const collarGeo = new THREE.CylinderGeometry(3.3, 3.5, 1.4, 28);
    K.mesh(collarGeo, M.knobBlack, 25, 6.65, 0, g);
    const btnGeo = new THREE.SphereGeometry(2.6, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2);
    const button = K.mesh(btnGeo, M.buttonSilver, 25, 7.25, 0, g);
    button.userData.isLaserButton = true;

    const api = {
      group: g,
      button,
      apertureLocal: new THREE.Vector3(50.2, 0, 0),
      colorKey: opts.color || 'red',
      on: opts.on !== false,
      setColor(ck) {
        this.colorKey = K.LASER_COLORS[ck] ? ck : 'red';
        const c = K.LASER_COLORS[this.colorKey];
        ringMat.color.set(c.ring);
        ringMat.emissive.set(c.ring);
        winMat.color.set(this.on ? c.hex : '#281512');
        tipGlow.material.color.set(c.hex);
        tipGlow.visible = this.on;
      },
      setOn(on) {
        this.on = !!on;
        button.position.y = this.on ? 7.25 : 6.88; // 按下按钮的机械行程感
        this.setColor(this.colorKey);
      },
      getEmitPointWorld() {
        const v = new THREE.Vector3(50.2, 0, 0);
        return g.localToWorld(v);
      },
      getDirWorld() {
        const a = g.localToWorld(new THREE.Vector3(0, 0, 0));
        const b = g.localToWorld(new THREE.Vector3(1, 0, 0));
        return b.sub(a).normalize();
      }
    };
    body.userData.penApi = api;
    button.userData.penApi = api;
    g.traverse(o => { o.userData.penApi = api; });
    api.setColor(api.colorKey);
    api.setOn(api.on);
    return api;
  };

  // ===========================================================================
  // 半圆刻度盘纹理（按实测半径比例绘制：数字圈 R123.2，黑白格内带 R104.5–110.5，细刻度到 R118.5）
  // 盒映射：左半 x∈[-132,0]，右半 x∈[0,132]，y_local（相对圆心 y=45）∈[-35,130]，10px/mm
  // ===========================================================================
  function drawHalfProtractorCanvas(ctx, W, H, xMin, xMax) {
    const wMm = xMax - xMin, hMm = 165;
    const px = x => (x - xMin) / wMm * W;
    const py = yl => (1 - (yl + 35) / hMm) * H;
    const s = W / wMm; // px per mm

    // 板面暖白哑光底
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#f1f0eb';
    ctx.fillRect(0, 0, W, H);

    // 内圈大区域保持干净微暖白
    ctx.save();
    ctx.beginPath();
    ctx.arc(px(0), py(0), 104.5 * s, 0, Math.PI * 2);
    ctx.fillStyle = '#f4f3ef';
    ctx.fill();
    ctx.restore();

    const isLeft = xMin < 0;
    const sideSign = isLeft ? -1 : 1; // 本半圆刻度所在侧

    // 1) 刻度带（R 110.5..118.5）内的刻度线
    ctx.strokeStyle = '#2a2d32';
    ctx.lineCap = 'butt';
    for (let a = 0; a <= 90; a += 1) {
      const th = K.rad(a);
      // 位置：本半圆侧从法线向外 a 度
      const dirX = sideSign * Math.sin(th), dirY = Math.cos(th);
      let rIn = 110.6, wLine = 0.22, col = '#55585d';
      if (a % 10 === 0) { rIn = 110.6; wLine = 0.5; col = '#1d2024'; }
      else if (a % 5 === 0) { rIn = 110.6; wLine = 0.32; col = '#2d3036'; }
      else { rIn = 110.6; wLine = 0.2; col = '#585b61'; }
      const rOut = a % 10 === 0 ? 118.5 : (a % 5 === 0 ? 116.6 : 114.0);
      ctx.strokeStyle = col;
      ctx.lineWidth = wLine * s;
      ctx.beginPath();
      ctx.moveTo(px(dirX * rIn), py(dirY * rIn));
      ctx.lineTo(px(dirX * rOut), py(dirY * rOut));
      ctx.stroke();
    }

    // 2) 黑白相间 10° 内格带（R 104.5..110.5）：偶数扇区 [0-10,20-30,...] 纯黑
    // 用多边形扇环直接绘制（不受 Canvas 角度方向约定影响）
    for (let a = 0; a < 90; a += 10) {
      if ((a / 10) % 2 !== 0) continue;
      ctx.beginPath();
      const steps = 24;
      for (let i = 0; i <= steps; i++) {
        const ang = K.rad(a + 10 * (i / steps));
        const x = sideSign * Math.sin(ang) * 110.5, yl = Math.cos(ang) * 110.5;
        if (i === 0) ctx.moveTo(px(x), py(yl)); else ctx.lineTo(px(x), py(yl));
      }
      for (let i = steps; i >= 0; i--) {
        const ang = K.rad(a + 10 * (i / steps));
        const x = sideSign * Math.sin(ang) * 104.5, yl = Math.cos(ang) * 104.5;
        ctx.lineTo(px(x), py(yl));
      }
      ctx.closePath();
      ctx.fillStyle = '#1b1d20';
      ctx.fill();
    }

    // 3) 三道圆环线：R127.5（外框线）、R118.5（数字圈内框）、R104.5（刻度带内框）
    const ring = (r, lw, col) => {
      ctx.beginPath();
      for (let i = 0; i <= 120; i++) {
        const ang = K.rad(90 * i / 120); // 0..90 本半圆范围
        const x = sideSign * Math.sin(ang) * r, yl = Math.cos(ang) * r;
        if (i === 0) ctx.moveTo(px(x), py(yl)); else ctx.lineTo(px(x), py(yl));
      }
      ctx.strokeStyle = col || '#2c2f34';
      ctx.lineWidth = lw * s;
      ctx.stroke();
    };
    ring(127.5, 0.3);
    ring(118.5, 0.3);
    ring(104.5, 0.34);

    // 4) 刻度数字 0,10,...,90（本半圆侧，径向朝外旋转；左侧镜像文字方向保持人眼可读）
    ctx.fillStyle = '#1d2025';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${Math.round(4.7 * s)}px Arial, "Helvetica Neue", sans-serif`;
    for (let a = 0; a <= 90; a += 10) {
      const ang = K.rad(a);
      const rN = 123.2;
      const x = sideSign * Math.sin(ang) * rN, yl = Math.cos(ang) * rN;
      ctx.save();
      ctx.translate(px(x), py(yl));
      // 文字顶部朝外（远离圆心），左侧旋转角为 -a 在 canvas 坐标中即向左倾
      ctx.rotate(sideSign < 0 ? -ang : ang);
      ctx.fillText(String(a), 0, 0);
      ctx.restore();
    }

    // 5) 法线虚线与直径线、O 标注
    ctx.strokeStyle = '#2a2e34';
    ctx.lineWidth = 0.34 * s;
    ctx.setLineDash([3.2 * s, 3.0 * s]);
    ctx.beginPath();
    ctx.moveTo(px(0), py(1.5));
    ctx.lineTo(px(0), py(104.0));
    ctx.stroke();
    ctx.setLineDash([]);

    // 底部水平直径线（两侧都画到接缝，并在中央重叠无碍，各自画自己半边）
    ctx.strokeStyle = '#34373d';
    ctx.lineWidth = 0.42 * s;
    ctx.beginPath();
    ctx.moveTo(px(isLeft ? -130 : 0), py(0));
    ctx.lineTo(px(isLeft ? 0 : 130), py(0));
    ctx.stroke();

    // 接缝细边线
    ctx.strokeStyle = '#3b3f45';
    ctx.lineWidth = 0.3 * s;
    ctx.beginPath();
    ctx.moveTo(px(isLeft ? -0.3 : 0.3), py(-35));
    ctx.lineTo(px(isLeft ? -0.3 : 0.3), py(129.8));
    ctx.stroke();

    // 左半裙边品牌与型号（原创品牌 BIN-LAB，不使用参考站标识）
    if (isLeft) {
      ctx.fillStyle = '#23272d';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 ${Math.round(6.6 * s)}px Arial, sans-serif`;
      ctx.fillText('BIN-LAB', px(-66), py(-15));
      ctx.font = `600 ${Math.round(4.6 * s)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.fillText('光的反射演示器', px(-66), py(-23.5));
      // O 点字母（在 O 左下方一点）
      ctx.fillStyle = '#1b1e23';
      ctx.font = `700 italic ${Math.round(5.4 * s)}px Georgia, serif`;
      ctx.fillText('O', px(-6.5), py(-9.5));
    } else {
      ctx.fillStyle = '#5a5e66';
      ctx.font = `600 ${Math.round(3.8 * s)}px "PingFang SC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('入射角 i 与反射角 r', px(66), py(-19));
    }
  }

  // 动态叠加层绘制（透明底，贴在板正面 +0.06mm）
  // 分层铁律：底层先画角度弧与文字（文字用白描边而非厚白块，不遮挡板面），最上层再画发光光迹（光连续穿过刻度）
  function drawHalfProtractorOverlay(ctx, W, H, xMin, xMax, cfg) {
    ctx.clearRect(0, 0, W, H);
    const wMm = xMax - xMin;
    const px = x => (x - xMin) / wMm * W;
    const py = yl => (1 - (yl + 35) / 165) * H;
    const s = W / wMm;
    const P = cfg.phys;
    if (!P) return;

    const isIncidentHalf = (cfg.half === 'left') ? (P.side < 0) : (P.side > 0);
    const drawColorLine = (x0, y0, x1, y1, alpha, hexCol) => {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = hexCol;
      ctx.globalAlpha = 0.14 * alpha; ctx.lineWidth = 9.0 * s;
      ctx.beginPath(); ctx.moveTo(px(x0), py(y0)); ctx.lineTo(px(x1), py(y1)); ctx.stroke();
      ctx.globalAlpha = 0.34 * alpha; ctx.lineWidth = 3.8 * s;
      ctx.beginPath(); ctx.moveTo(px(x0), py(y0)); ctx.lineTo(px(x1), py(y1)); ctx.stroke();
      ctx.globalAlpha = 0.96 * alpha; ctx.lineWidth = 1.25 * s;
      ctx.beginPath(); ctx.moveTo(px(x0), py(y0)); ctx.lineTo(px(x1), py(y1)); ctx.stroke();
      ctx.restore();
    };
    const strokeLabel = (text, cx, cy, fontPx, color) => {
      ctx.save();
      ctx.font = `800 ${fontPx}px "Helvetica Neue", Arial, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.lineWidth = Math.max(4, fontPx * 0.24);
      ctx.strokeText(text, cx, cy);
      ctx.fillStyle = color;
      ctx.fillText(text, cx, cy);
      ctx.restore();
    };

    // ---- 底层 1：法线高亮与 N 标记 ----
    if (cfg.showNormalGlow) {
      ctx.save();
      ctx.strokeStyle = 'rgba(14,116,144,0.8)';
      ctx.lineWidth = 0.42 * s;
      ctx.setLineDash([3.2 * s, 2.6 * s]);
      ctx.beginPath(); ctx.moveTo(px(0), py(3)); ctx.lineTo(px(0), py(100)); ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
      strokeLabel('N', px(5.5), py(100.5), Math.round(5.2 * s), '#0e7490');
    }

    // ---- 底层 2：角度弧、读数与刻度圈红字 ----
    if (cfg.showAngle && P.on) {
      const deg = isIncidentHalf ? P.iDeg : P.rDeg;
      const arcSide = isIncidentHalf ? P.side : (P.side * -1);
      if (isIncidentHalf || P.traceIntensity > 0.02) {
        const col = isIncidentHalf ? '#b45309' : '#0369a1';
        const alpha = isIncidentHalf ? 1 : K.clamp(0.3 + 0.7 * P.traceIntensity, 0, 1);
        const rArc = isIncidentHalf ? 46 : 58; // 入射弧在内、反射弧在外，绝不相接重叠
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = col;
        ctx.lineWidth = 0.85 * s;
        ctx.beginPath();
        const nSteps = Math.max(16, Math.ceil(deg * 1.5));
        for (let i = 0; i <= nSteps; i++) {
          const t = K.rad(deg * (i / nSteps));
          const xx = arcSide * Math.sin(t) * rArc, yy = -5 + Math.cos(t) * rArc;
          if (i === 0) ctx.moveTo(px(xx), py(yy)); else ctx.lineTo(px(xx), py(yy));
        }
        ctx.stroke();
        const endA = K.rad(deg);
        const ex = arcSide * Math.sin(endA) * rArc, ey = -5 + Math.cos(endA) * rArc;
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(px(ex), py(ey), 0.95 * s, 0, Math.PI * 2); ctx.fill();
        ctx.restore();

        // 读数放在法线与对应光线之间（入射标签略靠内、反射标签略靠外，互不挤压）
        const labelR = deg < 8 ? 84 : (isIncidentHalf ? 65 : 77);
        const midA = K.rad(deg / 2);
        let lx = arcSide * Math.sin(midA) * labelR, ly = -5 + Math.cos(midA) * labelR;
        if (deg < 6) lx += arcSide * 7.5;
        const txt = (isIncidentHalf ? 'i=' : 'r=') + deg.toFixed(1) + '°';
        ctx.save();
        ctx.globalAlpha = alpha;
        strokeLabel(txt, px(lx), py(ly), Math.round(6.2 * s), col);
        ctx.restore();

        // 刻度圈上的红字角度标记（画在光迹层下面，光迹从其上连续掠过，绝不切断光束）
        if (deg >= 4) {
          const rr = 123.2;
          const na = K.rad(deg);
          const nx = arcSide * Math.sin(na) * rr, ny = Math.cos(na) * rr;
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.translate(px(nx), py(ny));
          ctx.rotate(arcSide < 0 ? -na : na);
          const numStr = Math.abs(deg - Math.round(deg)) < 0.05 ? String(Math.round(deg)) : deg.toFixed(1);
          ctx.font = `800 ${Math.round(4.7 * s)}px Arial, sans-serif`;
          const nw = ctx.measureText(numStr).width;
          ctx.fillStyle = 'rgba(241,240,235,0.98)';
          ctx.beginPath();
          ctx.ellipse(0, 0, nw / 2 + 1.1 * s, 2.75 * s, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#dc2626';
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(numStr, 0, 0);
          ctx.restore();
        }
      }
    }

    // ---- 底层 3：易错辨析（与镜面夹角 90°−i，紫色虚线弧） ----
    if (isIncidentHalf && cfg.showGraze && P.on) {
      const gDeg = P.mirrorGrazeDeg, arcSide = P.side;
      ctx.save();
      ctx.strokeStyle = '#7c3aed';
      ctx.lineWidth = 0.6 * s;
      ctx.setLineDash([1.8 * s, 1.4 * s]);
      ctx.beginPath();
      for (let i = 0; i <= 48; i++) {
        const t = K.rad(gDeg * (i / 48));
        const xx = arcSide * Math.cos(t) * 36, yy = -5 + Math.sin(t) * 36;
        if (i === 0) ctx.moveTo(px(xx), py(yy)); else ctx.lineTo(px(xx), py(yy));
      }
      ctx.stroke();
      ctx.restore();
      strokeLabel(gDeg.toFixed(1) + '°', px(arcSide * 33), py(-5 + 16), Math.round(4.4 * s), '#6d28d9');
    }

    // ---- 最上层：发光光迹（连续穿过所有文字与刻度） ----
    if (cfg.showTrace) {
      // 反向入射验证光路（绿/红，视 reverseColor）
      if (cfg.rev && cfg.rev.showTrace) {
        const rc = (K.LASER_COLORS[cfg.rev.colorKey] || K.LASER_COLORS.green).hex;
        if (cfg.half === 'right' && cfg.rev.rightAlpha > 0.01) {
          drawColorLine(P.refRingPt.x, P.refRingPt.yl, 0, -5, cfg.rev.rightAlpha, rc);
        } else if (cfg.half === 'left') {
          drawColorLine(P.incRingPt.x, P.incRingPt.yl, 0, -5, 1, rc);
        }
      }
      if (P.on) {
        const mainCol = (K.LASER_COLORS[cfg.colorKey] || K.LASER_COLORS.red).hex;
        if (isIncidentHalf) {
          drawColorLine(P.incRingPt.x, P.incRingPt.yl, 0, -5, 1, mainCol);
          const g = ctx.createRadialGradient(px(0), py(-5), 0, px(0), py(-5), 5.8 * s);
          g.addColorStop(0, 'rgba(255,250,238,0.98)');
          g.addColorStop(0.26, 'rgba(255,70,45,0.8)');
          g.addColorStop(1, 'rgba(255,40,20,0)');
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(px(0), py(-5), 5.8 * s, 0, Math.PI * 2); ctx.fill();
        } else if (P.traceIntensity > 0.01) {
          drawColorLine(P.refRingPt.x, P.refRingPt.yl, 0, -5, P.traceIntensity, mainCol);
        }
      }
    }
  }

  // ===========================================================================
  // 光的反射演示仪（完整三维实物：底座夹座、刻度双板、不锈钢合页销轴螺钉、水平半反镜、弧轨激光笔）
  // ===========================================================================
  K.models.buildReflectionDemo = function (M, opts) {
    opts = opts || {};
    const G = REFL_GEOM;
    const root = new THREE.Group();

    // --- 底座与夹座 ---
    K.mesh(K.rboxGeo(G.plinthW, G.plinthH, G.plinthD, 1.8, 0.55), M.plinthDark, 0, G.plinthH / 2, G.plinthZ, root);
    // 底座前侧细倒角腰线与铭牌条
    K.mesh(K.rboxGeo(72, 4.2, 0.7, 0.6, 0.2), M.screwSteel, 0, 5.5, G.plinthZ + G.plinthD / 2 + 0.1, root);

    const mkBlock = (w, h, d, x, y0, z, mat) => K.mesh(K.rboxGeo(w, h, d, 0.9, 0.3), mat || M.plinthDark, x, y0 + h / 2, z, root);
    // 铸铁鞍座弧形夹壁：YZ 侧截面拉伸成 X 向型材（正交 rotateY(π/2) 无镜像翻转，法线朝外正确）
    // 槽宽仍严格保持 z∈[-13.9,-10.1]（boardZ=-12 前后各留 1.9mm），仅把平板顶面改为内凹弧面流线鞍形
    const mkSaddleCheek = (z0, z1, hAtSlot, hAtOuter, xCenter, slotAtHighZ) => {
      const w = 9.5;
      const dz0 = z0 - (z0 + z1) / 2, dz1 = z1 - (z0 + z1) / 2;
      // shape x 用 -dz（rotateY(+π/2) 后 (sx,sy,sz)->(sz,sy,-sx)，还原世界 Z = dz）
      const uA = slotAtHighZ ? -dz1 : -dz0; // 靠槽一侧（高）
      const uB = slotAtHighZ ? -dz0 : -dz1; // 靠外一端（低）
      const hiFrac = 0.24, loFrac = 0.40; // 靠槽平顶占 24%，外侧弧坡底平台占 40%
      const shape = new THREE.Shape();
      shape.moveTo(uA, 0);
      shape.lineTo(uB, 0);
      const vLo = hAtOuter;
      // 外侧水平段
      const uOuterEnd = uB + (uA - uB) * loFrac;
      shape.lineTo(uOuterEnd, vLo);
      // 内凹上托曲线到靠槽高台起点
      const uHighStart = uA + (uB - uA) * hiFrac;
      const steps = 20;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        // 凹弧过渡（sqrt 曲线先陡后缓 -> 靠近高台处趋缓）或 S 型 cos：用平滑 S 曲线避免直角折痕
        const s = (1 - Math.cos(Math.PI * t)) / 2;
        shape.lineTo(uOuterEnd + (uHighStart - uOuterEnd) * t, vLo + (hAtSlot - vLo) * s);
      }
      shape.lineTo(uA, hAtSlot);
      shape.closePath();
      const geo = new THREE.ExtrudeGeometry(shape, { depth: w - 0.8, bevelEnabled: true, bevelThickness: 0.4, bevelSize: 0.4, bevelSegments: 2, curveSegments: 20 });
      geo.translate(0, 0, -(w - 0.8) / 2);
      geo.rotateY(Math.PI / 2);
      K.mesh(geo, M.plinthDark, xCenter, 10, (z0 + z1) / 2, root);
    };
    for (const s of [-1, 1]) {
      // 外侧低矮封边（高 9mm，内圆角，与前中后连成整体不抢镜）
      mkBlock(5, 9, 85, s * 134.5, 10, -11.5);
      // 后夹壁 z: -54 .. -13.9（槽在 Z 高端）与前夹壁 z: -10.1 .. +31（槽在 Z 低端）
      mkSaddleCheek(-54, -13.9, 24, 11.5, s * 124.75, true);
      mkSaddleCheek(-10.1, 31, 24, 11.5, s * 124.75, false);
      // 夹座靠槽高台顶面两颗一字沉头螺钉（顶高 y = 10+24 = 34）
      for (const zz of [-17.5, -6.5]) {
        const sc = K.mesh(new THREE.CylinderGeometry(1.5, 1.5, 0.5, 20), M.screwSteel, s * 124.75, 34.15, zz, root);
        K.mesh(K.rboxGeo(2.2, 0.25, 0.38, 0.05, 0.02), M.rubber, s * 124.75, 34.42, zz, root);
      }
    }
    // 中央镜座：上窄下宽铸铁立柱（顶柱 20×11，远小于 38×16 玻璃片，让玻璃四边外挑悬空如实物）
    const mz = G.mirrorZ; // -7.5
    mkBlock(26, 6.5, 18, 0, 10, mz, M.plinthDark);                          // 底脚法兰 y 10..16.5
    K.mesh(K.rboxGeo(21, 21.1, 11.2, 1.4, 0.5), M.plinthDark, 0, 16.5 + 10.55, mz, root); // 收腰立柱 y 16.5..37.6
    K.mesh(K.rboxGeo(22, 1.0, 11.8, 0.3, 0.15), M.screwSteel, 0, 37.9, mz, root); // 顶面拉丝金属压圈垫片（y 37.4..38.4）
    K.mesh(K.rboxGeo(14, 0.7, 8, 0.2, 0.1), M.rubber, 0, G.mirrorTopY - G.mirrorT - 0.35, mz, root); // 玻璃下中央薄防滑胶垫（四边不外露）
    // 半反镀膜镜片本体（顶面精确在 y=40，四周悬挑于窄立柱之外，像一片真实薄玻璃架在镜座上）
    K.mesh(K.rboxGeo(G.mirrorW, G.mirrorT, G.mirrorD, 0.35, 0.2), M.mirrorCoat, 0, G.mirrorTopY - G.mirrorT / 2, G.mirrorZ, root);
    // 镜面亮泽斜向高光灯带贴面（让镜面一眼看上去是镜子而不是绿塑料）
    const sheenC = K.makeCanvas(128, 64), sctx = sheenC.getContext('2d');
    const sg = sctx.createLinearGradient(0, 64, 128, 0);
    sg.addColorStop(0, 'rgba(255,255,255,0)'); sg.addColorStop(0.38, 'rgba(255,255,255,0.05)');
    sg.addColorStop(0.48, 'rgba(255,255,255,0.45)'); sg.addColorStop(0.56, 'rgba(255,255,255,0.12)');
    sg.addColorStop(1, 'rgba(255,255,255,0.02)');
    sctx.fillStyle = sg; sctx.fillRect(0, 0, 128, 64);
    const sheenGeo = new THREE.PlaneGeometry(G.mirrorW - 0.6, G.mirrorD - 0.6);
    sheenGeo.rotateX(-Math.PI / 2);
    K.mesh(sheenGeo, new THREE.MeshBasicMaterial({ map: K.canvasTex(sheenC, true), transparent: true, depthWrite: false, opacity: 0.75 }), 0, G.mirrorTopY + 0.03, G.mirrorZ, root);

    // --- 半圆板几何（Shape 在 XY 平面，局部 yl 以圆心 y=45 为 0） ---
    const buildHalfShape = isLeft => {
      const s = new THREE.Shape();
      const edge = 0.3;
      if (isLeft) {
        s.moveTo(-130, -35);
        s.lineTo(-130, 0);
        s.absarc(0, 0, 130, Math.PI, Math.PI / 2, true);
        s.lineTo(-edge, 130);
        s.lineTo(-edge, -35);
      } else {
        s.moveTo(edge, -35);
        s.lineTo(edge, 130);
        s.lineTo(0, 130);
        s.absarc(0, 0, 130, Math.PI / 2, 0, true);
        s.lineTo(130, -35);
      }
      s.closePath();
      return s;
    };
    const mapBoxUV = (geo, xMin, xMax) => {
      const pos = geo.attributes.position, uv = geo.attributes.uv;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i);
        uv.setXY(i, (x - xMin) / (xMax - xMin), (y + 35) / 165);
      }
      uv.needsUpdate = true;
      return geo;
    };

    // 左板组（固定在 z = boardZ 平面，厚度 3mm）
    const leftGroup = new THREE.Group();
    leftGroup.position.set(0, G.pivotY, G.boardZ);
    root.add(leftGroup);

    // 端面底板（灰白 #999a97）+ 侧壁深一号（#656763）拉开 3mm 厚度层次；
    // 正面刻度图用显式 UV 的 ShapeGeometry 贴片覆盖在正面外侧 0.02mm，叠加层在 0.06mm。
    const leftSlabMat = new THREE.MeshStandardMaterial({ color: '#999a97', roughness: 0.91, metalness: 0, envMapIntensity: 0.3 });

    const mkBoardStack = (isLeft) => {
      const grp = isLeft ? leftGroup : null;
      const shape = buildHalfShape(isLeft);
      const slabGeo = K.extrudeShapeZ(shape, G.boardT, 0, 72);
      const slab = new THREE.Mesh(slabGeo, [leftSlabMat, M.boardEdge]);
      // 上面 [leftSlabMat, M.boardEdge] 顺序确认：group 0 = 端面(leftSlabMat #999a97)，group 1 = 侧壁(boardEdge #656763)
      slab.renderOrder = 1;
      const faceGeo = mapBoxUV(new THREE.ShapeGeometry(shape, 72), isLeft ? -132 : 0, isLeft ? 0 : 132);
      const baseCanvas = K.makeCanvas(1320, 1650);
      drawHalfProtractorCanvas(baseCanvas.getContext('2d'), 1320, 1650, isLeft ? -132 : 0, isLeft ? 0 : 132);
      const baseMat = new THREE.MeshStandardMaterial({
        map: K.canvasTex(baseCanvas, true), roughness: 0.93, metalness: 0, envMapIntensity: 0.3,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1
      });
      const faceMesh = new THREE.Mesh(faceGeo, baseMat);
      faceMesh.position.z = G.boardT / 2 + 0.02;
      faceMesh.renderOrder = 2;

      const ovCanvas = K.makeCanvas(1320, 1650);
      const ovTex = K.canvasTex(ovCanvas, true);
      const ovGeo = mapBoxUV(new THREE.ShapeGeometry(shape, 72), isLeft ? -132 : 0, isLeft ? 0 : 132);
      const ovMat = new THREE.MeshBasicMaterial({
        map: ovTex, transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
      });
      const ovMesh = new THREE.Mesh(ovGeo, ovMat);
      ovMesh.position.z = G.boardT / 2 + 0.06;
      ovMesh.renderOrder = 8;
      return { slab, faceMesh, ovMesh, ovCanvas, ovTex };
    };

    const L = mkBoardStack(true);
    leftGroup.add(L.slab, L.faceMesh, L.ovMesh);

    // 右板折转枢轴：严格在竖直法线铰链轴线上（x=0, z=boardZ），绕局部 +Y 折转
    const rightPivot = new THREE.Group();
    rightPivot.position.set(0, G.pivotY, G.boardZ);
    root.add(rightPivot);
    const R = mkBoardStack(false);
    rightPivot.add(R.slab, R.faceMesh, R.ovMesh);

    // --- 不锈钢合页（销轴在 x=0, z=0 局部枢轴线上，转轴不偏心） ---
    const addHinge = (yLocalCenter) => {
      const H = 15; // 合页总长 15mm
      // 公共销轴（固定于 leftGroup，沿 Y 轴，位于 (0, yLocalCenter, 0)）
      const pin = K.mesh(new THREE.CylinderGeometry(0.75, 0.75, H + 1.2, 20), M.hingeSteel, 0, yLocalCenter, 0, leftGroup);
      // 左合页固定轴套节（两段）+ 左合页片（贴左板正面 z=+1.5 与背面）
      for (const off of [-5.2, 5.2]) {
        const kn = K.mesh(new THREE.CylinderGeometry(1.55, 1.55, 4.4, 24), M.hingeSteel, 0, yLocalCenter + off, 0, leftGroup);
      }
      // 中间活动轴套节（右板子节点，绕同一销轴转，严丝合缝）
      K.mesh(new THREE.CylinderGeometry(1.56, 1.56, 5.0, 24), M.hingeSteel, 0, yLocalCenter, 0, rightPivot);
      // 顶底铆钉帽
      K.mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.8, 20), M.screwSteel, 0, yLocalCenter + H / 2 + 0.5, 0, leftGroup);
      K.mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.8, 20), M.screwSteel, 0, yLocalCenter - H / 2 - 0.5, 0, leftGroup);

      const leafMat = M.hingeSteel;
      const addLeafWithScrews = (parent, sideDir) => {
        // 左右合页片各贴在对应板正面与背面（z = ±(boardT/2 + 0.4)）
        for (const zz of [G.boardT / 2 + 0.38, -G.boardT / 2 - 0.38]) {
          const plate = K.mesh(K.rboxGeo(7.6, H - 1.6, 0.72, 0.3, 0.2), leafMat, sideDir * 4.3, yLocalCenter, zz, parent);
          // 一字沉头螺钉（两枚）+ 螺钉槽
          for (const sy of [-4.1, 4.1]) {
            const scHead = K.mesh(new THREE.CylinderGeometry(1.05, 1.05, 0.42, 20), M.screwSteel, sideDir * 4.5, yLocalCenter + sy, zz + (zz > 0 ? 0.38 : -0.38), parent);
            scHead.rotation.x = Math.PI / 2; // cylinder 轴沿 Z
            const slot = K.mesh(new THREE.BoxGeometry(1.55, 0.24, 0.2), M.screwSlot, sideDir * 4.5, yLocalCenter + sy, zz + (zz > 0 ? 0.6 : -0.6), parent);
            slot.rotation.z = 0.35;
          }
        }
      };
      addLeafWithScrews(leftGroup, -1);
      addLeafWithScrews(rightPivot, 1);
    };
    addHinge(14.5);   // 世界 y = 45 + 14.5 = 59.5mm（对应实测下合页 51~67mm）
    addHinge(98.0);   // 世界 y = 45 + 98 = 143mm（对应实测上合页 135~151mm）

    // 入射点 O 白色小圆环标记（贴在刻度板直径线 O 上方一点点，可随法线开关显隐）
    const ringMarkGeo = new THREE.RingGeometry(2.2, 2.9, 32);
    const oRing = new THREE.Mesh(ringMarkGeo, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthWrite: false }));
    oRing.position.set(0, -5, G.boardT / 2 + 0.09);
    oRing.renderOrder = 9;
    leftGroup.add(oRing);

    // --- 自带弧轨激光笔与 3D 光柱（全部在 root 局部坐标计算，z = rayZ） ---
    const laserRig = new THREE.Group();
    root.add(laserRig);
    const penApi = K.models.buildLaserPen(M, { color: opts.color || 'red', on: opts.on !== false });
    laserRig.add(penApi.group);
    penApi.group.userData.isDemoLaser = true;

    const beamGroup = new THREE.Group();
    root.add(beamGroup);
    const incBeam = K.makeBeam(K.laserHex(penApi.colorKey), 3.6, 1.05);
    const refBeam = K.makeBeam(K.laserHex(penApi.colorKey), 3.6, 1.05);
    beamGroup.add(incBeam, refBeam);
    const incArrow = K.makeArrowHead(K.laserHex(penApi.colorKey), 2.2);
    const refArrow = K.makeArrowHead(K.laserHex(penApi.colorKey), 2.2);
    beamGroup.add(incArrow, refArrow);

    // O 点空中辉光
    const oGlow = K.makeGlowSprite('#ff4a2a', 14, 0.75);
    oGlow.position.set(0, G.mirrorTopY + 0.6, G.rayZ);
    root.add(oGlow);

    // 激光笔悬空软影贴纸（贴在地面上，随笔高扩散变淡）
    const penShadowMat = new THREE.MeshBasicMaterial({
      map: K.glowTex('shadow'), color: '#000000', transparent: true, opacity: 0.42, depthWrite: false
    });
    const penShadow = new THREE.Mesh(new THREE.PlaneGeometry(130, 46), penShadowMat);
    penShadow.rotation.x = -Math.PI / 2;
    penShadow.renderOrder = 1;
    root.add(penShadow);
    // 底座自身接触软影
    const baseShadow = new THREE.Mesh(new THREE.PlaneGeometry(G.plinthW + 36, G.plinthD + 40), penShadowMat.clone());
    baseShadow.material.opacity = 0.38;
    baseShadow.rotation.x = -Math.PI / 2;
    baseShadow.position.set(0, 0.08, G.plinthZ);
    baseShadow.renderOrder = 1;
    root.add(baseShadow);

    // 弧轨拖动参考环（拖动激光笔时显示的引导弧，平时极淡）
    const arcGuideGeo = new THREE.RingGeometry(G.apDistMm - 1.2, G.apDistMm + 1.2, 96, 1, 0, Math.PI);
    // 只画上半圆中的左半/右半部分由绘制透明度控制，先建一个完整半圆弧细线环
    const guideMat = new THREE.MeshBasicMaterial({ color: '#ffb36b', transparent: true, opacity: 0.0, side: THREE.DoubleSide, depthWrite: false });
    const guideRing = new THREE.Mesh(arcGuideGeo, guideMat);
    // RingGeometry 在 XY 平面 theta 0..π 对应从 +X 逆时针到 -X 上半圆；平移到 O 点
    guideRing.position.set(0, G.mirrorTopY, G.rayZ + 0.2);
    guideRing.renderOrder = 7;
    root.add(guideRing);

    // --- 光路可逆验证：反向入射激光（从反射方向逆向射向 O，反射后沿原入射方向返回） ---
    const revRig = new THREE.Group();
    root.add(revRig);
    const revPen = K.models.buildLaserPen(M, { color: opts.reverseColor || 'green', on: true });
    revRig.add(revPen.group);
    revPen.group.position.set(-50.2, 0, 0);
    const revBeamGroup = new THREE.Group();
    root.add(revBeamGroup);
    const revBeamIn = K.makeBeam(K.laserHex(opts.reverseColor || 'green'), 3.4, 0.98);
    const revBeamOut = K.makeBeam(K.laserHex(opts.reverseColor || 'green'), 3.4, 0.98);
    const revArrowIn = K.makeArrowHead(K.laserHex(opts.reverseColor || 'green'), 2.2);
    const revArrowOut = K.makeArrowHead(K.laserHex(opts.reverseColor || 'green'), 2.2);
    revBeamGroup.add(revBeamIn, revBeamOut, revArrowIn, revArrowOut);
    const revShadow = new THREE.Mesh(new THREE.PlaneGeometry(130, 46), penShadowMat.clone());
    revShadow.rotation.x = -Math.PI / 2;
    revShadow.renderOrder = 1;
    root.add(revShadow);

    const state = {
      angleDeg: opts.angleDeg != null ? opts.angleDeg : 40,
      foldDeg: opts.foldDeg != null ? opts.foldDeg : 0,
      side: -1, // 演示探究默认左入射、右反射、右板折转（物理逻辑最标准）
      color: opts.color || 'red',
      on: opts.on !== false,
      builtinLaser: opts.builtinLaser !== false,
      showAngle: opts.showAngle !== false,
      showNormal: opts.showNormal !== false,
      showArrows: opts.showArrows !== false,
      showTrace: opts.showTrace !== false,
      showGraze: !!opts.showGraze,
      showGuide: false,
      reverseOn: false,          // 开启反向入射验证光路
      reverseColor: opts.reverseColor || 'green',
      reverseSolo: false,        // 只看反向光（主激光笔暂时关闭以便看清沿原路返回）
      showReflectionOverlayOnFold: false
    };

    let lastPhys = null;

    function redrawOverlays() {
      const mainOn = lastPhys.on && state.builtinLaser !== false && !(state.reverseOn && state.reverseSolo);
      const physView = Object.assign({}, lastPhys, { on: mainOn });
      const revCfg = state.reverseOn ? {
        colorKey: state.reverseColor, showTrace: state.showTrace,
        rightAlpha: lastPhys.rawRightTrace != null ? lastPhys.rawRightTrace : lastPhys.traceIntensity
      } : null;
      drawHalfProtractorOverlay(L.ovCanvas.getContext('2d'), 1320, 1650, -132, 0, {
        half: 'left', phys: physView, colorKey: state.color, showAngle: state.showAngle && mainOn,
        showNormalGlow: state.showNormal, showTrace: state.showTrace, showGraze: state.showGraze, rev: revCfg
      });
      drawHalfProtractorOverlay(R.ovCanvas.getContext('2d'), 1320, 1650, 0, 132, {
        half: 'right', phys: physView, colorKey: state.color, showAngle: state.showAngle && mainOn,
        showNormalGlow: false, showTrace: state.showTrace, showGraze: state.showGraze, rev: revCfg
      });
      L.ovTex.needsUpdate = true;
      R.ovTex.needsUpdate = true;
    }

    function update(patch) {
      if (patch) Object.assign(state, patch);
      const P = K.reflectionPhysics(state);
      lastPhys = P;
      const hex = K.laserHex(state.color);

      rightPivot.rotation.y = K.rad(state.foldDeg);
      oRing.visible = state.showNormal && state.on;
      guideMat.opacity = state.showGuide ? 0.42 : 0.0;
      guideRing.visible = state.showGuide;

      // 激光笔位置与姿态：出光口对齐 P.E，局部 +X 指向 dIn，局部 +Y（按钮侧）朝上且垂直于光束
      const dIn = new THREE.Vector3(P.dIn.x, P.dIn.y, 0).normalize();
      const xAxis = dIn.clone();
      const yAxis = new THREE.Vector3(0, 1, 0).addScaledVector(xAxis, -xAxis.y).normalize();
      const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis).normalize();
      const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
      laserRig.quaternion.setFromRotationMatrix(basis);
      // laserRig 原点位于出光口 E（pen 组偏移 (-50.2,0,0) 使出光口恰在 rig 原点）
      laserRig.position.set(P.E.x, P.E.y, P.E.z);
      penApi.group.position.set(-50.2, 0, 0);
      laserRig.userData.apertureInDemo = { x: P.E.x, y: P.E.y, z: P.E.z };
      penApi.setColor(state.color);
      const mainVisible = state.on && state.builtinLaser !== false && !(state.reverseOn && state.reverseSolo);
      penApi.setOn(mainVisible);
      laserRig.visible = mainVisible;

      // 3D 光束（入射从 E 到 O；反射从 O 沿 dOut 射出 outLenMm）
      incBeam.material.uniforms.uColor.value.set(hex);
      refBeam.material.uniforms.uColor.value.set(hex);
      K.placeBeam(incBeam, P.E.x, P.E.y, P.E.z, P.O.x, P.O.y, P.O.z, {
        endOnSurface: true, strength: 1.05, radius: 3.4, visible: mainVisible
      });
      K.placeBeam(refBeam, P.O.x, P.O.y, P.O.z, P.mirrorOutEnd.x, P.mirrorOutEnd.y, P.mirrorOutEnd.z, {
        endOnSurface: false, fadeStart: 0.84, strength: 1.0, radius: 3.4, visible: mainVisible
      });
      incArrow.material.color.set(hex);
      refArrow.material.color.set(hex);
      incArrow.visible = mainVisible && state.showArrows;
      refArrow.visible = mainVisible && state.showArrows;
      incArrow.placeAlong(P.E.x + P.dIn.x * 52, P.E.y + P.dIn.y * 52, P.E.z, P.dIn.x, P.dIn.y, 0);
      refArrow.placeAlong(P.O.x + P.dOut.x * 78, P.O.y + P.dOut.y * 78, P.O.z, P.dOut.x, P.dOut.y, 0);

      oGlow.material.color.set(hex);
      oGlow.visible = state.on && mainVisible;
      oGlow.position.set(P.O.x, P.O.y + 0.8, P.O.z);

      // 激光笔地面软影
      const pcx = P.E.x - P.dIn.x * 50.2, pcy = P.E.y - P.dIn.y * 50.2;
      penShadow.rotation.set(-Math.PI / 2, 0, 0);
      const lift = Math.max(0, pcy);
      penShadow.scale.set(1 + lift / 220, 1 + lift / 70, 1);
      penShadowMat.opacity = K.clamp(0.36 / (1 + lift / 95), 0.08, 0.4);
      penShadow.visible = mainVisible;

      // 反向入射验证光路：从 O 沿 dOut 退到 E_rev，以 dIn_rev = -dOut 射向 O，反射后 dOut_rev = -dIn 原路返回 E
      const hexR = K.laserHex(state.reverseColor);
      revRig.visible = state.reverseOn;
      revBeamGroup.visible = state.reverseOn;
      revShadow.visible = state.reverseOn;
      if (state.reverseOn) {
        const G2 = REFL_GEOM;
        const E_rev = { x: P.O.x + P.dOut.x * G2.apDistMm, y: P.O.y + P.dOut.y * G2.apDistMm, z: G2.rayZ };
        const dInRev = vNorm({ x: -P.dOut.x, y: -P.dOut.y, z: 0 });
        // 用通用向量反射公式 d - 2(d·n)n 计算（n=(0,1,0)），保证物理严格
        const dOutRev = vNorm(vecReflect(dInRev, { x: 0, y: 1, z: 0 }));
        const toOrigPen = vNorm({ x: P.E.x - P.O.x, y: P.E.y - P.O.y, z: 0 }); // 原路返回：O -> E 方向
        const xa = new THREE.Vector3(dInRev.x, dInRev.y, 0).normalize();
        const ya = new THREE.Vector3(0, 1, 0).addScaledVector(xa, -xa.y).normalize();
        const za = new THREE.Vector3().crossVectors(xa, ya).normalize();
        revRig.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xa, ya, za));
        revRig.position.set(E_rev.x, E_rev.y, E_rev.z);
        revPen.setColor(state.reverseColor);
        revPen.setOn(true);

        revBeamIn.material.uniforms.uColor.value.set(hexR);
        revBeamOut.material.uniforms.uColor.value.set(hexR);
        K.placeBeam(revBeamIn, E_rev.x, E_rev.y, E_rev.z, P.O.x, P.O.y, P.O.z, { endOnSurface: true, strength: 0.95, radius: 3.4 });
        // 反向反射光一直画回到原入射笔出光口 E（原路返回铁证！）
        K.placeBeam(revBeamOut, P.O.x, P.O.y, P.O.z, P.O.x + dOutRev.x * G2.apDistMm, P.O.y + dOutRev.y * G2.apDistMm, G2.rayZ, { endOnSurface: false, fadeStart: 0.96, strength: 0.9, radius: 3.4 });
        revArrowIn.material.color.set(hexR); revArrowOut.material.color.set(hexR);
        revArrowIn.visible = revArrowOut.visible = state.showArrows;
        revArrowIn.placeAlong(E_rev.x + dInRev.x * 52, E_rev.y + dInRev.y * 52, E_rev.z, dInRev.x, dInRev.y, 0);
        revArrowOut.placeAlong(P.O.x + dOutRev.x * 78, P.O.y + dOutRev.y * 78, G2.rayZ, dOutRev.x, dOutRev.y, 0);

        revShadow.position.set(E_rev.x - dInRev.x * 50.2, 0.16, G2.rayZ);
        revShadow.scale.set(1 + E_rev.y / 220, 1 + E_rev.y / 70, 1);
        revShadow.material.opacity = K.clamp(0.34 / (1 + E_rev.y / 95), 0.08, 0.4);
        P.reverse = { E: E_rev, dIn: dInRev, dOut: dOutRev, retraceDeg: K.deg(Math.acos(K.clamp((toOrigPen.x * dOutRev.x + toOrigPen.y * dOutRev.y) / (Math.hypot(toOrigPen.x, toOrigPen.y) * Math.hypot(dOutRev.x, dOutRev.y)), -1, 1))) };
      } else {
        P.reverse = null;
      }

      redrawOverlays();
      return P;
    }

    update();

    return {
      group: root,
      rightPivot,
      leftGroup,
      laserRig,
      penApi,
      state,
      meshes: { incBeam, refBeam, incArrow, refArrow, penShadow, baseShadow, oGlow, guideRing },
      overlays: { L, R },
      getPhysics() { return lastPhys || K.reflectionPhysics(state); },
      update,
      setVisibleLaser(on) {
        update({ builtinLaser: !!on });
      }
    };
  };
})();
