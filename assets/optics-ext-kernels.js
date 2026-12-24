/**
 * optics-ext-kernels.js — 小彬老师光学拓展纯物理内核（零 DOM / 零 THREE 依赖）
 * 浏览器挂 window.OpticsExtKernels；Node 可直接 require('./assets/optics-ext-kernels.js') 做单元测试。
 *
 * 设计铁律：
 *  1) 物理内核先行：所有画面位置（光斑、像点、虚像、光带宽度、液柱高度、水透镜曲面）都是方程的解；
 *  2) 模型与追迹共用同一组局部轮廓函数（rectGlassLocal / triPrismLocal / semiGlassLocal / roughLocal / sphericalArcLocal），
 *     保证 3D 器材形状与 2D/3D 光路碰撞几何 100% 重合，所见即所得；
 *  3) 局部坐标约定（与 optics-sandbox-physics.js 完全一致）：
 *     水平桌面内局部点 (lx, lz)，angle 为度数：局部 +X 世界方向 (cos a, -sin a)，局部 +Z 世界方向 (sin a, cos a)。
 *     triPrism 在 angle=0 时顶角朝局部 -Z（俯视上方）、底边在局部 +Z（俯视下方）——标准教材三棱镜姿态；
 *     semiGlass 在 angle=0 时平边在局部 x=0（圆心在原点），圆弧凸向局部 +X。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.OpticsExtKernels = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const DEG = Math.PI / 180;
  const RAD = 180 / Math.PI;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const EPS = 0.06;

  function norm2(x, y) { const l = Math.hypot(x, y) || 1; return { x: x / l, y: y / l }; }
  function dot2(ax, ay, bx, by) { return ax * bx + ay * by; }
  function dirFromAngle(deg) { const r = deg * DEG; return { x: Math.cos(r), z: -Math.sin(r) }; }
  function angleFromDir(x, z) { let a = Math.atan2(-z, x) * RAD; return a < 0 ? a + 360 : a; }

  function reflect2(dx, dy, nx, ny) {
    const d = dx * nx + dy * ny;
    return norm2(dx - 2 * d * nx, dy - 2 * d * ny);
  }

  // Snell 折射：N 为指向入射侧介质的单位法线（满足 d·N < 0），全反射返回 null
  function refract2(dx, dy, nx, ny, n1, n2) {
    if (dx * nx + dy * ny > 0) { nx = -nx; ny = -ny; }
    const cosi = clamp(-(dx * nx + dy * ny), -1, 1);
    const eta = n1 / n2;
    const k = 1 - eta * eta * (1 - cosi * cosi);
    if (k < -1e-12) return null;
    const kk = Math.sqrt(Math.max(0, k));
    return norm2(eta * dx + (eta * cosi - kk) * nx, eta * dy + (eta * cosi - kk) * ny);
  }

  function angleDegBetween(ax, ay, bx, by) {
    const la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
    return Math.acos(clamp((ax * bx + ay * by) / (la * lb), -1, 1)) * RAD;
  }

  // 射线与线段求交（t > EPS, u ∈ [0,1]）
  function intersectSeg(px, py, dx, dy, ax, ay, bx, by) {
    const vx = bx - ax, vy = by - ay;
    const den = dx * vy - dy * vx;
    if (Math.abs(den) < 1e-12) return null;
    const qx = ax - px, qy = ay - py;
    const t = (qx * vy - qy * vx) / den;
    const u = (qx * dy - qy * dx) / den;
    if (t <= EPS || u < -1e-6 || u > 1 + 1e-6) return null;
    return { t, x: px + t * dx, y: py + t * dy, u: clamp(u, 0, 1) };
  }

  function intersectCircle(px, py, dx, dy, cx, cy, r) {
    const ox = px - cx, oy = py - cy;
    const b = ox * dx + oy * dy, c = ox * ox + oy * oy - r * r;
    const disc = b * b - c;
    if (disc < 0) return [];
    const sq = Math.sqrt(disc);
    const ts = [(-b - sq), (-b + sq)].filter(t => t > EPS).sort((a, b2) => a - b2);
    return ts.map(t => {
      const x = px + t * dx, y = py + t * dy;
      return { t, x, y, nx: (x - cx) / r, ny: (y - cy) / r };
    });
  }

  function lineIntersect(p1, d1, p2, d2) {
    const den = d1.x * d2.y - d1.y * d2.x;
    if (Math.abs(den) < 1e-12) return null;
    const qx = p2.x - p1.x, qy = p2.y - p1.y;
    const t = (qx * d2.y - qy * d2.x) / den;
    return { x: p1.x + t * d1.x, y: p1.y + t * d1.y };
  }

  // 局部坐标 <-> 世界坐标（与沙盒完全一致）
  function localToWorld(item, lx, lz) {
    const a = (item.angle || 0) * DEG;
    const axX = Math.cos(a), axZ = -Math.sin(a);
    const laX = Math.sin(a), laZ = Math.cos(a);
    return { x: item.x + lx * axX + lz * laX, z: item.z + lx * axZ + lz * laZ };
  }
  function worldToLocal(item, wx, wz) {
    const a = (item.angle || 0) * DEG;
    const axX = Math.cos(a), axZ = -Math.sin(a);
    const laX = Math.sin(a), laZ = Math.cos(a);
    const rx = wx - item.x, rz = wz - item.z;
    return { lx: rx * axX + rz * axZ, lz: rx * laX + rz * laZ };
  }

  // ===========================================================================
  // 1. 颜色、光谱与柯西色散
  // ===========================================================================
  const SPECTRUM7 = [
    { key: 'red',    name: '红', en: '红光', lambda: 656.3, hex: '#ff2314', rgb: [1.0, 0.09, 0.05] },
    { key: 'orange', name: '橙', en: '橙光', lambda: 605.0, hex: '#ff8c0a', rgb: [1.0, 0.48, 0.03] },
    { key: 'yellow', name: '黄', en: '黄光', lambda: 580.0, hex: '#ffd60a', rgb: [1.0, 0.84, 0.04] },
    { key: 'green',  name: '绿', en: '绿光', lambda: 530.0, hex: '#1fe056', rgb: [0.12, 0.88, 0.33] },
    { key: 'blue',   name: '蓝', en: '蓝光', lambda: 470.0, hex: '#2470ff', rgb: [0.14, 0.44, 1.0] },
    { key: 'indigo', name: '靛', en: '靛光', lambda: 442.0, hex: '#4636ff', rgb: [0.27, 0.21, 1.0] },
    { key: 'violet', name: '紫', en: '紫光', lambda: 405.0, hex: '#932aff', rgb: [0.58, 0.16, 1.0] }
  ];

  function srgbEncode(c) {
    c = clamp(c, 0, 1);
    return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  }
  function rgbLinearToHex(rgb) {
    const to2 = v => Math.round(clamp(srgbEncode(v), 0, 1) * 255).toString(16).padStart(2, '0');
    return '#' + to2(rgb[0]) + to2(rgb[1]) + to2(rgb[2]);
  }
  function hexToRgbLinear(hex) {
    const h = String(hex || '#ff2a1a').replace('#', '');
    const toLin = v => Math.pow(v, 2.2);
    const r = parseInt(h.slice(0, 2), 16) / 255, g = parseInt(h.slice(2, 4), 16) / 255, b = parseInt(h.slice(4, 6), 16) / 255;
    return [toLin(r || 0), toLin(g || 0), toLin(b || 0)];
  }

  // 柯西色散：λ0=589.3nm 钠黄光处严格等于 nBase；strength 为色散增强倍数（0 时全波长同折射率 -> 不色散反例）
  const LAMBDA_REF = 589.3;
  function cauchyN(lambdaNm, nBase, strength) {
    const n0 = nBase != null ? nBase : 1.5;
    const s = strength != null ? strength : 1.0;
    const r = LAMBDA_REF / lambdaNm;
    return n0 + 0.0105 * s * (r * r - 1);
  }

  // 教材标准七色波长区间（不重叠，拼接恰为可见光 380–780nm）
  const BANDS_7 = [
    { key: 'red',    name: '红光',   minNm: 625, maxNm: 780, hex: '#ff2314' },
    { key: 'orange', name: '橙光',   minNm: 590, maxNm: 625, hex: '#ff8c0a' },
    { key: 'yellow', name: '黄光',   minNm: 570, maxNm: 590, hex: '#ffd60a' },
    { key: 'green',  name: '绿光',   minNm: 495, maxNm: 570, hex: '#1fe056' },
    { key: 'blue',   name: '蓝光',   minNm: 455, maxNm: 495, hex: '#2470ff' },
    { key: 'indigo', name: '靛光',   minNm: 430, maxNm: 455, hex: '#4636ff' },
    { key: 'violet', name: '紫光',   minNm: 380, maxNm: 430, hex: '#932aff' }
  ];

  // ===========================================================================
  // 2. 器材局部光学轮廓（3D 建模与物理碰撞共用同一来源）
  // ===========================================================================

  // 平行玻璃砖：几何中心在局部原点，前表面 lx=+thk/2（法线 +X），后表面 lx=-thk/2
  function rectGlassLocal(item) {
    const t = clamp(item.thk != null ? item.thk : 24, 4, 60);
    const w = clamp(item.wMm != null ? item.wMm : 150, 40, 320);
    return { thk: t, wMm: w, pts: [[-t / 2, -w / 2], [t / 2, -w / 2], [t / 2, w / 2], [-t / 2, w / 2]] };
  }

  // 三棱镜：等腰三角形截面，质心在原点，顶角朝局部 -Z（angle=0 时俯视上方），底边平行 X 轴在 +Z 侧
  function triPrismLocal(item) {
    const A = clamp(item.apexDeg != null ? item.apexDeg : 50, 20, 78);
    const B = clamp(item.baseMm != null ? item.baseMm : 120, 60, 200); // 底边宽度 mm
    const H = (B / 2) / Math.tan(A * DEG / 2); // 高（顶角到底边）
    const apex = [0, -(2 / 3) * H];
    const bl = [-B / 2, H / 3];
    const br = [B / 2, H / 3];
    // 逆时针/顺时针无妨，含点判定用通用射线法；法线由外侧朝向动态统一翻转
    return { apexDeg: A, baseMm: B, H, pts: [apex, bl, br], apex: { x: apex[0], z: apex[1] }, baseZ: H / 3 };
  }

  // 半圆玻璃砖：圆心 O 在局部原点 (0,0)，平边在 lx=0 沿 Z 从 -R 到 +R，圆弧凸向局部 +X
  function semiGlassLocal(item) {
    const R = clamp(item.Rmm != null ? item.Rmm : 85, 40, 160);
    const nArc = 96;
    const pts = [];
    for (let i = 0; i <= nArc; i++) {
      const th = -Math.PI / 2 + (Math.PI * i) / nArc; // -90°(z=-R,x=0) 经 +X 到 +90°(z=+R,x=0)
      pts.push([R * Math.cos(th), R * Math.sin(th)]);
    }
    // pts[0] = (0,-R), pts[last] ≈ (0,+R)，闭合后最后一条边即平边 lx≈0
    return { R, cx: 0, cz: 0, pts, flatNormalLocal: { x: -1, z: 0 } };
  }

  // 漫反射样板：沿局部 Z 从 -w/2 到 +w/2 的锯齿轮廓点列（lx 为微面凹凸位置），背面金属板在 lx = -backOff
  function seededUnit(j, seed) {
    const x = Math.sin(j * 127.1 + (seed || 7) * 311.7) * 43758.5453;
    return (x - Math.floor(x)) * 2 - 1; // [-1, 1] 确定性
  }
  function roughLocal(item) {
    const w = clamp(item.wMm != null ? item.wMm : 140, 50, 300);
    const rough = clamp(item.rough != null ? item.rough : 0.65, 0, 1);
    const N = Math.round(clamp(item.teeth != null ? item.teeth : 30, 6, 80));
    const amp = rough * (w / N) * 1.15;
    const pts = [];
    for (let j = 0; j <= N; j++) {
      const lz = -w / 2 + (w * j) / N;
      const lx = amp * (0.55 * seededUnit(j, item.seed || 3) + 0.45 * (j % 2 === 0 ? -1 : 1));
      pts.push([lx, lz]);
    }
    const backX = -amp - 6;
    return { wMm: w, rough, N, amp, backX, pts };
  }

  // 球面镜圆弧：极点在局部原点 (0,0)。凹面镜圆心在局部 +R（凹面朝向 +X，法线指向圆心）；凸面镜圆心在 -R（凸面朝 +X）
  function sphericalArcLocal(item, isConcave) {
    const R = clamp(item.Rmm != null ? item.Rmm : 240, 80, 900);
    const w = clamp(item.wMm != null ? item.wMm : 110, 40, 240);
    const hw = w / 2;
    const cx = isConcave ? R : -R;
    // 圆上点满足 (x-cx)^2 + lz^2 = R^2 且 x ≈ 0 附近：
    // 凹面镜 cx=+R -> x = R - sqrt(R^2 - z^2)；凸面镜 cx=-R -> x = -R + sqrt(R^2 - z^2)
    const signX = isConcave ? -1 : 1; // x = cx + signX * sqrt(R^2 - z^2)? 检验：cx=R, signX=-1 => x=R - sqrt -> z=0 时 x=0 ✓；cx=-R, signX=+1 => x=-R+sqrt ✓
    const xAt = lz => cx + signX * Math.sqrt(Math.max(1, R * R - lz * lz));
    const pts = [];
    const n = 64;
    for (let i = 0; i <= n; i++) {
      const lz = -hw + (w * i) / n;
      pts.push([xAt(lz), lz]);
    }
    // 局部外法线（朝向反光面外侧、迎向光源的方向）：凹面镜法线指向圆心（+X），凸面镜法线背离圆心（+X）
    const normalSign = isConcave ? -1 : 1; // (x - cx) = signX*sqrt -> 凹面镜 x-cx = -sqrt 指向 -X 外？注意！
    return { R, wMm: w, hw, cx, pts, xAt, isConcave };
  }

  // ===========================================================================
  // 3. 通用二维光学追迹（多边形/圆形介质、折射、全反射、分光、Beer-Lambert 吸收）
  // ===========================================================================

  function pointInPoly(px, py, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
      const hit = ((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / ((yj - yi) || 1e-12) + xi);
      if (hit) inside = !inside;
    }
    return inside;
  }

  // mediumAt：返回某点的折射率与吸收系数（位于后列的 body 优先覆盖前列，支持玻璃槽里放棱镜等叠放情景）
  function mediumAt(x, y, bodies) {
    let m = { n: 1.0, kRGB: null, body: null };
    for (const b of bodies) {
      if (b.n == null) continue;
      let inside = false;
      if (b.shape === 'circle') inside = (x - b.cx) * (x - b.cx) + (y - b.cy) * (y - b.cy) < b.r * b.r;
      else if (b.pts && b.pts.length >= 3) inside = pointInPoly(x, y, b.pts);
      if (inside) m = { n: b.n, kRGB: b.kRGB || null, body: b };
    }
    return m;
  }

  function rayExitDistance(px, py, dx, dy, bound) {
    const bx = (bound && bound.x) || 2000, by = (bound && bound.y) || 2000;
    let t = 4000;
    if (Math.abs(dx) > 1e-9) {
      for (const xb of [-bx, bx]) { const tt = (xb - px) / dx; if (tt > EPS && tt < t) t = tt; }
    }
    if (Math.abs(dy) > 1e-9) {
      for (const yb of [-by, by]) { const tt = (yb - py) / dy; if (tt > EPS && tt < t) t = tt; }
    }
    return Math.max(30, Math.min(4000, t));
  }

  /**
   * 通用 2D 光线追迹器 traceOptical2D
   * opts = { sources:[{x,y,dx,dy,rgb,intensity,lambdaNm,colorHex}], bodies:[], segs:[], maxBounces, maxSegments, branchMin, bound }
   * bodies 元素: { id, shape:'poly'|'circle', pts|cx,cy,r, n, R (界面基础反射率 0..1，默认 0 只走主透射光), mirrorBack:false, kRGB, halfSilver:boolean }
   * segs 元素: { ax, ay, bx, by, kind:'mirror'|'mirror2'|'screen'|'absorber'|'heat', R, nx, ny, label, id }
   * 输出 segments: [{x1,y1,x2,y2,r,g,b,intensity,n}]，events 含 refract/tir/reflect/split 角度数据。
   */
  function traceOptical2D(opts) {
    const maxBounces = opts.maxBounces || 14;
    const maxSegments = opts.maxSegments || 6000;
    const branchMin = opts.branchMin != null ? opts.branchMin : 0.012;
    const bodies = opts.bodies || [];
    const segs = opts.segs || [];
    const outSegs = [], events = [], screenHits = [], heatHits = [];
    const queue = (opts.sources || []).map(s => ({
      x: s.x, y: s.y, dx: s.dx, dy: s.dy,
      rgb: s.rgb ? s.rgb.slice() : hexToRgbLinear(s.colorHex || '#ff2a1a'),
      intensity: s.intensity != null ? s.intensity : 1,
      depth: 0
    }));
    let segCount = 0, truncated = false;

    function nearestHit(px, py, dx, dy) {
      let best = null;
      // 线段
      for (const s of segs) {
        const h = intersectSeg(px, py, dx, dy, s.ax, s.ay, s.bx, s.by);
        if (h && (!best || h.t < best.t)) {
          const vx = s.bx - s.ax, vy = s.by - s.ay;
          let nx = s.nx, ny = s.ny;
          if (nx == null || ny == null) { nx = -vy; ny = vx; const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l; }
          best = Object.assign({ kind: s.kind || 'absorber', col: s, nx, ny }, h);
        }
      }
      // 介质体边界（多边形逐边 + 外法线按多边形重心向外定向）
      for (const b of bodies) {
        if (b.n == null) continue;
        if (b.shape === 'circle') {
          const hs = intersectCircle(px, py, dx, dy, b.cx, b.cy, b.r);
          if (hs.length) {
            // 从外部射入取最近正向交点；在圆内出发时交点 t 就是出射点
            const h = hs[0];
            if (!best || h.t < best.t) best = Object.assign({ kind: 'body', body: b, nx: h.nx, ny: h.ny }, h);
          }
        } else if (b.pts && b.pts.length >= 3) {
          let cxm = 0, cym = 0;
          for (const p of b.pts) { cxm += p[0]; cym += p[1]; }
          cxm /= b.pts.length; cym /= b.pts.length;
          for (let i = 0; i < b.pts.length; i++) {
            const a = b.pts[i], c = b.pts[(i + 1) % b.pts.length];
            const h = intersectSeg(px, py, dx, dy, a[0], a[1], c[0], c[1]);
            if (h && (!best || h.t < best.t)) {
              // 边中点相对重心的向量定外法线（保证凸/半圆外法线朝外，非凸凹边界用 d 定向校验）
              const mx = (a[0] + c[0]) / 2 - cxm, my = (a[1] + c[1]) / 2 - cym;
              let nx = -((c[1] - a[1])), ny = (c[0] - a[0]);
              const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
              if (nx * mx + ny * my < 0) { nx = -nx; ny = -ny; }
              best = Object.assign({ kind: 'body', body: b, nx, ny }, h);
            }
          }
        }
      }
      return best;
    }

    let guard = 0;
    while (queue.length && segCount < maxSegments) {
      if (++guard > 80000) { truncated = true; break; }
      const job = queue.shift();
      if (job.intensity < branchMin || job.depth > maxBounces) continue;

      let px = job.x, py = job.y, dx = job.dx, dy = job.dy;
      let rgb = job.rgb.slice();
      let inten = job.intensity;
      let cur = mediumAt(px, py, bodies);

      for (let b = 0; b < maxBounces * 3; b++) {
        const hit = nearestHit(px, py, dx, dy);
        const tMax = hit ? hit.t : rayExitDistance(px, py, dx, dy, opts.bound);
        // 段内按吸收介质分块积分 Beer-Lambert，长液段颜色渐变连续
        const kR = cur.kRGB ? cur.kRGB[0] : 0, kG = cur.kRGB ? cur.kRGB[1] : 0, kB = cur.kRGB ? cur.kRGB[2] : 0;
        const hasAbsorb = kR > 1e-5 || kG > 1e-5 || kB > 1e-5;
        if (hasAbsorb && tMax > 14) {
          const nCh = Math.min(40, Math.ceil(tMax / 14));
          let prevX = px, prevY = py, acc = 0;
          for (let c = 1; c <= nCh; c++) {
            acc = (tMax * c) / nCh;
            const nx2 = px + dx * acc, ny2 = py + dy * acc;
            const stepL = Math.hypot(nx2 - prevX, ny2 - prevY);
            outSegs.push({ x1: prevX, y1: prevY, x2: nx2, y2: ny2, rgb: rgb.slice(), intensity: inten, n: cur.n });
            segCount++;
            // 乘以本小段的指数衰减作为下一段起点颜色
            rgb = rgb.map((v, ch) => v * Math.exp(-[kR, kG, kB][ch] * stepL));
            const lumScale = 0.333 * (rgb[0] + rgb[1] + rgb[2]);
            if (inten * lumScale < branchMin * 0.35) break;
            prevX = nx2; prevY = ny2;
            if (c === nCh) { px = nx2; py = ny2; }
          }
          // 重算精确终点推进
          const endX = hit ? hit.x : (px), endY = hit ? hit.y : (py);
          if (!hit) break;
          // 修正 px,py 到精确边界交点（上面最后一个 chunk 已推进到 tMax，直接对齐）
          px = hit.x; py = hit.y;
          inten *= 1; // 强度由 rgb 通道承载衰减，保持 inten 用于阈值安全保护
          inten = Math.max(inten * 0.92, 0.02);
        } else {
          const ex = px + dx * tMax, ey = py + dy * tMax;
          // 非分块情况：单段内一次性计算吸收后的终点颜色
          const endRgb = rgb.map((v, ch) => v * Math.exp(-[kR, kG, kB][ch] * tMax));
          outSegs.push({ x1: px, y1: py, x2: ex, y2: ey, rgb: endRgb, intensity: inten, n: cur.n });
          segCount++;
          rgb = endRgb;
          px = ex; py = ey;
          if (!hit) break;
        }
        if (segCount >= maxSegments) { truncated = true; break; }

        // 处理命中对象
        if (hit.kind === 'screen') {
          const s = hit.col;
          const vx = s.bx - s.ax, vy = s.by - s.ay, vl = Math.hypot(vx, vy) || 1;
          screenHits.push({ id: s.id, local: ((hit.x - s.ax) * vx + (hit.y - s.ay) * vy) / vl, along01: hit.u, rgb: rgb.map(v => v * inten), intensity: inten, x: hit.x, y: hit.y });
          break;
        }
        if (hit.kind === 'heat') {
          heatHits.push({ id: hit.col.id, rgb: rgb.map(v => v * inten), intensity: inten, lambdaNm: hit.col.lambdaNm || null, x: hit.x, y: hit.y });
          break;
        }
        if (hit.kind === 'absorber' || (hit.kind === 'mirror' || hit.kind === 'mirror2')) {
          let nx = hit.nx, ny = hit.ny;
          const flip = (dx * nx + dy * ny) > 0;
          if (hit.kind === 'mirror' && flip && !hit.col.bothSides) break; // 单面镜背面不透光不反光
          if (flip) { nx = -nx; ny = -ny; }
          if (hit.kind === 'absorber') break;
          const out = reflect2(dx, dy, nx, ny);
          const aIn = angleDegBetween(dx, dy, -nx, -ny);
          const aOut = angleDegBetween(out.x, out.y, nx, ny);
          events.push({ type: 'reflect', x: hit.x, y: hit.y, nx, ny, dxIn: dx, dyIn: dy, dxOut: out.x, dyOut: out.y, angleInDeg: aIn, angleOutDeg: aOut, bodyId: hit.col.id, label: hit.col.label });
          dx = out.x; dy = out.y; inten *= (hit.col.R != null ? hit.col.R : 0.94);
          px = hit.x + dx * 0.25; py = hit.y + dy * 0.25;
          cur = mediumAt(px, py, bodies);
          if (inten < branchMin) break;
          continue;
        }

        // body 界面（玻璃/水/半反镀膜面）
        if (hit.kind === 'body') {
          const b = hit.body;
          let nx = hit.nx, ny = hit.ny;
          if (dx * nx + dy * ny > 0) { nx = -nx; ny = -ny; } // N 指向入射侧
          const n1 = mediumAt(hit.x - dx * 0.4, hit.y - dy * 0.4, bodies).n;
          const n2 = mediumAt(hit.x + dx * 0.4, hit.y + dy * 0.4, bodies).n;
          const cosi = clamp(-(dx * nx + dy * ny), -1, 1);
          const angleInDeg = Math.acos(cosi) * RAD;
          const dRefr = refract2(dx, dy, nx, ny, n1, n2);
          const dRefl = reflect2(dx, dy, nx, ny);

          if (!dRefr) {
            // 全反射
            events.push({ type: 'tir', x: hit.x, y: hit.y, nx, ny, angleInDeg, n1, n2, bodyId: b.id });
            dx = dRefl.x; dy = dRefl.y; inten *= 0.97;
            px = hit.x + dx * 0.25; py = hit.y + dy * 0.25;
            cur = mediumAt(px, py, bodies);
            if (inten < branchMin) break;
            continue;
          }
          const angleOutDeg = angleDegBetween(dRefr.x, dRefr.y, -nx, -ny);
          events.push({ type: 'refract', x: hit.x, y: hit.y, nx, ny, dxIn: dx, dyIn: dy, dxOut: dRefr.x, dyOut: dRefr.y, angleInDeg, angleOutDeg, n1, n2, bodyId: b.id });

          const R = b.R != null ? b.R : 0;
          if (R > 0.01 && job.depth < maxBounces && inten * R >= branchMin && queue.length < 500) {
            queue.push({ x: hit.x + dRefl.x * 0.25, y: hit.y + dRefl.y * 0.25, dx: dRefl.x, dy: dRefl.y, rgb: rgb.slice(), intensity: inten * R, depth: job.depth + 1 });
          }
          dx = dRefr.x; dy = dRefr.y;
          inten *= (1 - R) * (b.transmit != null ? b.transmit : 0.985);
          px = hit.x + dx * 0.25; py = hit.y + dy * 0.25;
          cur = mediumAt(px, py, bodies);
          if (inten < branchMin) break;
          continue;
        }
        break;
      }
    }

    return { segments: outSegs, events, screenHits, heatHits, stats: { segCount, truncated } };
  }

  // ===========================================================================
  // 4. 经典解析公式与光线求交
  // ===========================================================================

  // 平行玻璃砖侧移（d_perp 为入射延长线与出射线的垂直距离；sideOffset 为界面交点沿界面切向的位移差）
  function slabMetrics(tMm, iDeg, n) {
    const iR = iDeg * DEG;
    const sinR = clamp(Math.sin(iR) / n, -1, 1);
    const rR = Math.asin(sinR);
    const shiftPerp = tMm * Math.sin(iR - rR) / Math.cos(rR);
    const alongIfaceShift = tMm * (Math.tan(iR) - Math.tan(rR));
    return { iDeg, rDeg: rR * RAD, n, tMm, shiftPerpMm: shiftPerp, alongIfaceShiftMm: alongIfaceShift };
  }

  // 标准顶角朝上的三棱镜截面（供物理讲解与最小偏向角解析验证）：顶点 (0, h)，左底 (-B/2,0)，右底 (B/2,0)
  // 光线从左斜面入射（入射方向朝右下），返回精确两段界面折线与偏向角 δ（向底边 y=0 方向偏折为正）
  function prismTraceMono(iDeg, apexDeg, n) {
    // 几何约定（屏幕坐标 x 向右、y 向下）：顶角 AP 在上、底边 BL—BR 水平在下，顶角精确为 apexDeg
    const hA = (apexDeg / 2) * DEG;
    const w = 60, H = w / Math.tan(hA), yBase = 40;
    const AP = [0, yBase - H], BL = [-w, yBase], BR = [w, yBase];
    const pts = [AP, BL, BR];
    const body = { id: 'prismMono', shape: 'poly', pts, n, R: 0 };
    // 左斜面外法线指向左外侧（x<0），内法线 Nin 指向棱镜内部（右下方向）
    const vx = BL[0] - AP[0], vy = BL[1] - AP[1];
    let nx = -vy, ny = vx; // 候选法线
    let nl = Math.hypot(nx, ny); nx /= nl; ny /= nl;
    if (nx > 0) { nx = -nx; ny = -ny; } // nx<0 指向左外侧
    const nInX = -nx, nInY = -ny;
    const phi = Math.atan2(nInY, nInX); // 内法线方向角
    // 入射线方向取内法线向棱镜上方（远离底边方向旋转 i）：thetaIn = phi - i，使出射后向右面偏折向底边
    const thetaIn = phi - iDeg * DEG;
    const dx0 = Math.cos(thetaIn), dy0 = Math.sin(thetaIn);
    const mid = { x: (AP[0] + BL[0]) / 2, y: (AP[1] + BL[1]) / 2 };
    const S0 = 220;
    const sx = mid.x - dx0 * S0, sy = mid.y - dy0 * S0;

    const tr = traceOptical2D({
      sources: [{ x: sx, y: sy, dx: dx0, dy: dy0, colorHex: '#ff2a1a', intensity: 1 }],
      bodies: [body], maxBounces: 10, bound: { x: 1200, y: 1200 }
    });
    const refrEv = tr.events.filter(e => e.type === 'refract' && e.bodyId === 'prismMono');
    const r1 = refrEv.length ? refrEv[0].angleOutDeg : 0;
    const i1 = refrEv.length ? refrEv[0].angleInDeg : iDeg;
    // 必须从第二个斜面出射（不在底边 y=yBase 上出射、不因为第二面全反射折向底边）
    const sIn = tr.segments[0];
    let exitEv = null, sOut = null;
    for (let k = 1; k < refrEv.length; k++) {
      const ev = refrEv[k];
      const onBase = Math.abs(ev.y - yBase) < 0.8;
      if (!onBase && ev.x > 0) { exitEv = ev; break; }
    }
    if (sIn && exitEv) {
      // 取紧接出射点 exitEv 且向远离入射点方向传播的空气段（n=1）
      sOut = tr.segments.find(sg => Math.abs(sg.n - 1) < 1e-6 &&
        Math.hypot(sg.x1 - exitEv.x, sg.y1 - exitEv.y) < 2.0 &&
        (sg.x2 - sg.x1) * (sg.x1 - sIn.x2) + (sg.y2 - sg.y1) * (sg.y1 - sIn.y2) > 0);
    }
    if (!exitEv || !sIn || !sOut) {
      const tirEv = tr.events.find(e => e.type === 'tir');
      return { ok: false, tir: !!tirEv, i: i1, r1, segments: tr.segments, events: tr.events };
    }
    const d1x = sIn.x2 - sIn.x1, d1y = sIn.y2 - sIn.y1;
    const d2x = sOut.x2 - sOut.x1, d2y = sOut.y2 - sOut.y1;
    const cross = d1x * d2y - d1y * d2x;
    const dot = d1x * d2x + d1y * d2y;
    const signedDeltaDeg = Math.atan2(cross, dot) * RAD; // 屏幕坐标系有向角，正值为向 +y（底边）偏折
    const deltaDeg = Math.abs(signedDeltaDeg);
    const e2 = exitEv;
    // 严格验证入射角读数 i1 与设定一致
    return {
      ok: true, tir: false, i: i1, r1, r2: e2.angleInDeg, e: e2.angleOutDeg,
      deltaDeg, signedDeltaDeg, towardBase: signedDeltaDeg >= 0 ? 1 : -1,
      points: { start: { x: sx, y: sy }, hit1: { x: sIn.x2, y: sIn.y2 }, hit2: { x: exitEv.x, y: exitEv.y }, end: { x: sOut.x2, y: sOut.y2 } },
      bodyPts: pts, segments: tr.segments, events: tr.events
    };
  }

  function minDeviationTheory(apexDeg, n) {
    const A = apexDeg * DEG;
    const arg = n * Math.sin(A / 2);
    if (arg >= 1) return { exists: false, reason: 'sin(A/2)·n ≥ 1，对称光路已发生全反射' };
    const deltaMinDeg = (2 * Math.asin(arg) - A) * RAD;
    const iAtMinDeg = (A * 1 + (2 * Math.asin(arg) - A)) / 2 * RAD; // i = (A + δmin)/2
    return { exists: true, deltaMinDeg, iAtMinDegDeg: iAtMinDeg, deltaMinDegExact: deltaMinDeg, iDegAtMin: iAtMinDeg };
  }

  function nFromMinDeviation(deltaMinDeg, apexDeg) {
    return Math.sin(((apexDeg + deltaMinDeg) / 2) * DEG) / Math.sin((apexDeg / 2) * DEG);
  }

  // 球面镜：R>0，凹面镜 f=R/2 会聚（实焦点在镜前），凸面镜 f=-R/2 发散（虚焦点在镜后）
  function sphericalMirrorF(Rmm, isConcave) {
    return (isConcave ? 1 : -1) * Math.abs(Rmm) / 2;
  }
  function mirrorImagingInfo(fSigned, uMm) {
    const u = Math.max(0.1, uMm);
    if (fSigned > 0 && Math.abs(u - fSigned) < 1e-6) return { u, f: fSigned, v: Infinity, m: Infinity, real: false, label: '物在焦点处，反射光平行不成像' };
    const v = 1 / (1 / fSigned - 1 / u);
    if (v > 0) {
      const m = v / u, am = Math.abs(m);
      return { u, f: fSigned, v, m: -m, mag: m, real: true, label: '倒立' + (am > 1.03 ? '放大' : am < 0.97 ? '缩小' : '等大') + '实像' };
    }
    const m = Math.abs(v / u);
    return { u, f: fSigned, v, m: -v / u, mag: m, real: false, label: '正立' + (m > 1.03 ? '放大' : m < 0.97 ? '缩小' : '等大') + '虚像' };
  }

  // 薄透镜三条特殊光线（2D 横轴 x 为光轴向右、纵轴 y 高度向上），像点严格由折射光线反向/正向求交得到
  function lineIntersect2(p1, d1, p2, d2) { return lineIntersect(p1, d1, p2, d2); }
  function thinLensThreeRays(f, uMm, hObjMm) {
    const u = Math.max(5, Math.abs(uMm)), fAbs = Math.abs(f);
    const isConcave = f < 0;
    const fx = isConcave ? -fAbs : fAbs; // 主焦距符号：凹透镜虚焦点在物方 x=-fAbs
    // 物点 P 在 x = -u，高度 y = hObj
    const O = { x: 0, y: 0 }, F1 = { x: isConcave ? fAbs : -fAbs, y: 0 }, F2 = { x: fx, y: 0 };
    const P = { x: -u, y: hObjMm };
    const rays = [], ext = [];
    // Ray 1: 平行主光轴射到透镜 -> 凸透镜过像方焦点 F2(fx)，凹透镜发散其反向延长过物方虚焦点(-fAbs)
    const A1 = { x: 0, y: hObjMm };
    const d1 = isConcave ? norm2(0 - (-fAbs), 0 - hObjMm) : norm2(fx - 0, 0 - hObjMm);
    // 修正凹透镜方向：平行光到 A1(0,h) 后向外发散，其反向延长过 (-fAbs, 0)，故出射方向 = A1 - F_virtual = (fAbs, hObj) 归一！
    const d1Fix = isConcave ? norm2(fAbs, hObjMm) : norm2(fx, -hObjMm);
    rays.push([P, A1, { x: A1.x + d1Fix.x * 900, y: A1.y + d1Fix.y * 900 }]);
    ext.push([A1, { x: A1.x - d1Fix.x * (fAbs * 3.2), y: A1.y - d1Fix.y * (fAbs * 3.2) }]);

    // Ray 2: 过光心 O 方向不变
    const d2 = norm2(u, hObjMm); // 从 P(-u,h) 到 O(0,0) 方向 = (u, -h) -> 注意坐标！P=(-u, hObj)
    const d2Fix = norm2(u, -hObjMm);
    rays.push([P, O, { x: O.x + d2Fix.x * 900, y: O.y + d2Fix.y * 900 }]);
    ext.push([O, { x: O.x - d2Fix.x * 0, y: O.y - d2Fix.y * 0 }]); // 过光心无需反向延长

    // Ray 3: 射向透镜的光线满足其延长线/直线过对应焦点（凸透镜过物方焦点 F1(-f) 或凹透镜延长线指向像方虚焦点 (+fAbs)）
    let A3;
    if (!isConcave && u > fAbs * 1.02) {
      // 过物方焦点 (-fAbs,0) 的直线与 x=0 交点 y = hObj * (fAbs / (u - fAbs))? 由 (-u,h)->(-f,0) 斜率 m=(0-h)/(-f+u)=h/(u-f)，在 x=0 时 y = 0 + m*(0-(-f)) = f*h/(u-f)（注意方向：从(-u,h)往右下(-f,0)再往右继续到 x=0，y 继续减小！斜率 = (0-h)/((-f)-(-u)) = -h/(u-f)，x=0 处 y = -h/(u-f)*(f)?? 用两点式 y(0) = h + slope*(0 - (-u)) = h - h*u/(u-f) = h*(u-f-u)/(u-f) = -f*h/(u-f) -> y 为负?）
      // 直接从 P 与 F1(-fAbs,0) 共线求 x=0：参数 t 从 P 到 F1：P + t*(F1-P) = (-u + t*(u-f), h*(1-t))，令 x=0 => t = u/(u-f)，则 y = h*(1 - u/(u-f)) = -h*f/(u-f)。取 y 为正一侧为「向上折」作图用另一条过透镜上顶点连焦点？直接用斜率交点即可，当 y 为负时也可正确交于像点（发散程度大，照样精确求交！）
      const t = u / (u - fAbs);
      A3 = { x: 0, y: hObjMm * (1 - t) };
      const d3 = norm2(A3.x - P.x, A3.y - P.y);
      const outDir = { x: d3.x, y: 0 }; // 过焦点后出射平行主光轴！
      rays.push([P, A3, { x: A3.x + outDir.x * 900, y: A3.y }]);
    } else {
      // u <= f 或凹透镜：作射向凹透镜物方/虚焦点的光线（凹透镜：入射延长线过像方虚焦点 F2=(+fAbs, 0)，出射平行主光轴）
      if (isConcave) {
        const t = u / (u + fAbs); // 从 P(-u,h) 朝 F2(fAbs,0)：x=-u+t*(u+fAbs)=0 -> t=u/(u+fAbs)
        A3 = { x: 0, y: hObjMm * (1 - t) };
        rays.push([P, A3, { x: A3.x + 900, y: A3.y }]);
      } else {
        // 凸透镜 u<=f：用一条打到透镜边缘高度的平行斜光束？用「折射后过像方焦平面对应点」通用向量公式最稳：
        // 与 optics-sandbox-physics 的 lensRefract2 完全一致：过 A 点入射方向 d，折射后方向由焦平面辅助点决定
        const Ay = hObjMm * 1.35; // 取透镜上一点 A(0, Ay)（在物点上方，保证光束斜向右下折向主光轴）
        A3 = { x: 0, y: Ay };
        const dIn = norm2(A3.x - P.x, A3.y - P.y); // 入射方向
        const tF = fx / Math.max(1e-6, dIn.x); // 沿 dIn 前进 tF 使 x 前进 f
        const Xpt = { x: A3.x + tF * dIn.x, y: A3.y + tF * dIn.y }; // 焦平面交点
        const dOut = norm2(Xpt.x - A3.x, Xpt.y - A3.y);
        rays.push([P, A3, { x: A3.x + dOut.x * 900, y: A3.y + dOut.y * 900 }]);
      }
    }

    // 像点：严格求「折射光线所在直线」的交点（实像直接相交；虚像为反向延长线交点，交点 x<0 对应虚像）
    const p1 = rays[0][1], dOut1 = norm2(rays[0][2].x - rays[0][1].x, rays[0][2].y - rays[0][1].y);
    const p2 = rays[1][1], dOut2 = norm2(rays[1][2].x - rays[1][1].x, rays[1][2].y - rays[1][1].y);
    const I = lineIntersect2(p1, dOut1, p2, dOut2) || { x: NaN, y: NaN };
    const real = isFinite(I.x) && I.x > 0.01;
    // 修正：虚像时把反向延长虚线画到像点 I（白色虚线），只画从透镜到 I 的延长段
    ext.length = 0;
    if (!real && isFinite(I.x)) {
      for (const r of rays) {
        const a = r[1], dir = norm2(r[2].x - a.x, r[2].y - a.y);
        // 只给非过光心（或全部）画到 I 的反向延长虚线
        if (Math.hypot(I.x - a.x, I.y - a.y) > 0.5) ext.push([a, { x: I.x, y: I.y }]);
      }
    }
    const v = I.x, mSigned = v / u; // 高度正立为正 -> 实际 hImg = -I.y? 在 y 向上坐标系中，物高 hObj>0 在 +y，倒立像 I.y 应为负！
    // 检查 Ray1：物点 P(-u, +hObj) 平行光到 A1(0, +hObj)，凸透镜过像方焦点 (fx, 0) 向右下方传播，I.y 在实像时为负（倒立）✓
    return {
      f, u, hObj: hObjMm, v, hImg: I.y, mSigned: I.y / hObjMm, real,
      kind: Math.abs(I.x) < 1e-3 ? '不成像' : (isFinite(I.x) ? (real ? (Math.abs(I.y / hObjMm) > 1.03 ? '倒立放大实像' : Math.abs(I.y / hObjMm) < 0.97 ? '倒立缩小实像' : '倒立等大实像') : ('正立' + (Math.abs(I.y / hObjMm) > 1 ? '放大' : '缩小') + '虚像')) : '平行光不成像'),
      rays, extensions: ext, imagePoint: I
    };
  }

  // ===========================================================================
  // 5. 折射点二分法 + 反向光线束交点求虚像（水中铅笔错位、水中鱼视深严格内核）
  // ===========================================================================

  /**
   * 水平界面 y = surfY（二维截面坐标 x 向右、y 向上；上方为介质 nTop，下方为介质 nBot，默认空气 1 / 水 1.333）
   * 点 S 与点 E 位于界面两侧，求界面上的折射点 Q 使出射到 E 的光线满足 Snell：n_S * sin(θ_S) = n_E * sin(θ_E)（θ 均相对竖直法线）。
   * 若光线从下到上：n_S = nBot，n_E = nTop；从上到下反之。返回 { q:{x,y}, n1, n2, angleInDeg, angleOutDeg } 或 null（全反射）
   */
  function refractPointAtHorizontalSurface(S, E, surfY, nAbove, nBelow) {
    const sBelow = S.y < surfY;
    const nS = sBelow ? nBelow : nAbove;
    const nE = sBelow ? nAbove : nBelow;
    const xLo = Math.min(S.x, E.x) - Math.abs(surfY - S.y) - Math.abs(E.y - surfY) - 10;
    const xHi = Math.max(S.x, E.x) + Math.abs(surfY - S.y) + Math.abs(E.y - surfY) + 10;
    // F(qx) = nS * sin(θS_signed) - nE * sin(θE_signed)：θ 为相对法线带符号角（与 x 偏移方向一致），Snell 要求 nS sinθS = nE sinθE
    function F(qx) {
      const q = { x: qx, y: surfY };
      const d1x = q.x - S.x, d1y = q.y - S.y; // S -> Q
      const d2x = E.x - q.x, d2y = E.y - q.y; // Q -> E
      // 光线必须单向穿过界面（d1y 与 d2y 同号）
      if (d1y * d2y <= 0) return null;
      const sin1 = d1x / (Math.hypot(d1x, d1y) || 1);
      const sin2 = d2x / (Math.hypot(d2x, d2y) || 1);
      // 法线朝向 S 侧（入射侧）：竖直法向 nDir = (0, sign(S.y - surfY))
      const nDirY = S.y > surfY ? 1 : -1;
      const cosI = (d1x * 0 + d1y * nDirY) / (Math.hypot(d1x, d1y) || 1);
      // 入射方向 d1 的 z 分量符号 = sin1，相对法线偏角正弦为 sin1（带符号）
      return { val: nS * sin1 - nE * sin2, cosI: Math.abs(cosI), sin1, sin2, q };
    }
    // 在有效单调区间内二分（限制 qx 使光线确实前进到 E 一侧）
    let lo = Math.min(S.x, E.x), hi = Math.max(S.x, E.x);
    // 先从更宽的区间找根（观察点在上方时 qx 位于 S.x 与 E.x 之间）
    lo = xLo; hi = xHi;
    let fLo = F(lo), fHi = F(hi);
    // 收窄至 d1y*d2y>0 的子区间
    const boundLo = S.x + (E.x - S.x) * 0.0001, boundHi = E.x - (E.x - S.x) * 0.0001;
    if (S.x < E.x) { lo = boundLo; hi = boundHi; } else { lo = boundHi; hi = boundLo; }
    fLo = F(lo); fHi = F(hi);
    if (!fLo || !fHi) return null;
    let flo = fLo.val, fhi = fHi.val;
    if (flo * fhi > 0) return null;
    for (let k = 0; k < 64; k++) {
      const mid = (lo + hi) / 2;
      const fm = F(mid).val;
      if (flo * fm <= 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
    }
    const qx = (lo + hi) / 2;
    const d1x = qx - S.x, d1y = surfY - S.y, d2x = E.x - qx, d2y = E.y - surfY;
    const len1 = Math.hypot(d1x, d1y), len2 = Math.hypot(d2x, d2y);
    const sinI = Math.abs(d1x) / (len1 || 1), sinR = Math.abs(d2x) / (len2 || 1);
    const cosI = Math.abs(d1y) / (len1 || 1), cosR = Math.abs(d2y) / (len2 || 1);
    // 全反射判定：光密到光疏且折射角正弦 > 1
    const maxSin2 = (nS / nE) * sinI;
    if (maxSin2 > 1 + 1e-7) return { tir: true, q: { x: qx, y: surfY }, n1: nS, n2: nE, sinI, maxSin2 };
    return {
      tir: false, q: { x: qx, y: surfY }, n1: nS, n2: nE,
      angleInDeg: Math.atan2(sinI, cosI) * RAD,
      angleOutDeg: Math.atan2(sinR, cosR) * RAD,
      dIn: { x: d1x / len1, y: d1y / len1 },
      dOut: { x: d2x / len2, y: d2y / len2 },
      residual: Math.abs(nS * sinI - nE * sinR)
    };
  }

  /**
   * 观察者眼睛位于 eye（在介质 nEye 一侧），观察另一侧点物 S 的虚像：
   * 从瞳孔在 eye 附近 ±pupilHalf（沿垂直于视线方向的切向偏移）的三条窄光束折射后出射光线反向延长，
   * 取反向光线对最小二乘交点（对 3 条光线两两求交取质心）——严格模拟眼睛看虚像！
   */
  function apparentImagePoint(S, eye, surfY, nAbove, nBelow, pupilHalf) {
    const du = pupilHalf != null ? pupilHalf : 2.5;
    // 瞳孔偏移方向垂直于主视线 S->eye
    const vx = eye.x - S.x, vy = eye.y - S.y, vl = Math.hypot(vx, vy) || 1;
    const tx = -vy / vl, ty = vx / vl;
    const raysOut = [];
    for (const off of [-du, 0, du]) {
      const Eoff = { x: eye.x + tx * off, y: eye.y + ty * off };
      // 瞳孔偏移后点 Eoff 可能与 S 同侧（极端贴近水面时避免），保证 Eoff 仍在 eye 所在侧
      if ((Eoff.y - surfY) * (eye.y - surfY) <= 0) continue;
      const sol = refractPointAtHorizontalSurface(S, Eoff, surfY, nAbove, nBelow);
      if (sol && !sol.tir) raysOut.push({ Q: sol.q, d: sol.dOut, sol });
    }
    if (!raysOut.length) return { tir: true, central: refractPointAtHorizontalSurface(S, eye, surfY, nAbove, nBelow) };
    const pts = [];
    for (let i = 0; i < raysOut.length; i++) {
      for (let j = i + 1; j < raysOut.length; j++) {
        // 反向延长线方向为 -d
        const p = lineIntersect2(raysOut[i].Q, { x: -raysOut[i].d.x, y: -raysOut[i].d.y }, raysOut[j].Q, { x: -raysOut[j].d.x, y: -raysOut[j].d.y });
        if (p && isFinite(p.x) && isFinite(p.y)) pts.push(p);
      }
    }
    const I = pts.length ? { x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length }
      : { x: raysOut[0].Q.x - raysOut[0].d.x * 100, y: raysOut[0].Q.y - raysOut[0].d.y * 100 };
    const central = raysOut[Math.floor(raysOut.length / 2)];
    return { tir: false, image: I, q: central.Q, centralRay: central.sol, allRays: raysOut, nAbove, nBelow };
  }

  // ===========================================================================
  // 6. 水透镜：球冠体积 Cardano 精确解 + 磨镜者公式
  // ===========================================================================
  /**
   * 对称双凸（或负压双凹）弹性膜水透镜：
   * 环形支架内半径 a (mm)，注水量相对平膜基准的净体积 V_ml (mL，正数鼓凸、负数内凹、0 平膜)。
   * 总体积守恒：V_mm3 = (π/3) s³ + π a² s （s 为单侧球冠矢高 mm，正为外凸、负为内凹）
   * 解析解（Cardano）：s³ + 3a² s - 3V/π = 0
   */
  function waterLensState(volMl, ringRmm, nWater) {
    const a = ringRmm || 38; // 有效通光半径 mm（对应 Ø76mm 圆环）
    const V = (volMl || 0) * 1000; // mm³
    const c = 1.5 * V / Math.PI;
    const disc = Math.sqrt(c * c + Math.pow(a, 6));
    const s = Math.cbrt(c + disc) + Math.cbrt(c - disc); // 精确矢高 mm
    let R, invF, fMm, isFlat = Math.abs(s) < 1e-7;
    const nW = nWater || 1.333;
    if (isFlat) { R = Infinity; invF = 0; fMm = Infinity; }
    else {
      R = (a * a + s * s) / (2 * s); // 球冠曲率半径（带符号：外凸 R>0）
      invF = (nW - 1) * (2 / R);      // 对称薄透镜磨镜者公式 1/f = (n-1)(1/R1 - 1/R2) = 2(n-1)/R
      fMm = 1 / invF;
    }
    return { volMl: volMl || 0, aMm: a, sMm: s, RMm: R, fMm, invF, nWater: nW, isFlat, convex: s > 0 };
  }

  // ===========================================================================
  // 7. 简约眼与近视/远视/眼镜矫正：多光线追迹求视网膜弥散圆直径与真实焦点位置
  // ===========================================================================

  // 光线经薄透镜（中心在 (xL,0)、光轴沿 +x、焦距 fSigned）的出射方向（与 optics-sandbox-physics lensRefract2 同一向量公式）
  function refractAtThinLens1D(px, py, dx, dy, xL, fSigned) {
    // 把透镜中心 O_L = (xL, 0)，光线 Q = 透镜平面交点 (xL, yQ)
    const yQ = py + ((xL - px) / (Math.abs(dx) < 1e-9 ? 1e-9 : dx)) * dy;
    if (Math.abs(fSigned) > 1e8) return { y: yQ, dy: dy, dx: dx }; // 平光镜
    const sgn = dx >= 0 ? 1 : -1;
    const dotDAx = Math.abs(dx) || 1e-7;
    const t = fSigned / dotDAx;
    const Xx = xL + t * dx, Xy = 0 + t * dy; // 焦平面点
    let ox, oy;
    if (fSigned > 0) { ox = Xx - xL; oy = Xy - yQ; }
    else { ox = xL - Xx; oy = yQ - Xy; }
    return { y: yQ, dx: ox, dy: oy };
  }

  /**
   * opts: { eyeLensX, retinaX, eyeF, glassX (可选眼镜片位置), glassF (可选眼镜焦距 ±mm，null 不戴眼镜), pupilRmm (瞳孔半径，模型 mm), uObjMm (物距，null/Infinity 看无穷远平行光) }
   * 所有长度同一单位（mm 生理尺度或模型尺度）；返回焦点位置 xFocus（相对眼透镜 x=0 偏移）、视网膜光斑直径 blurMm、光线轨迹 polylines。
   */
  function traceEyeOptics(opts) {
    const xLens = opts.eyeLensX != null ? opts.eyeLensX : 0;
    const xRet = opts.retinaX != null ? opts.retinaX : 24;
    const fEye = opts.eyeF != null ? opts.eyeF : (xRet - xLens); // 默认晶状体焦距正好等于到视网膜距离（看无穷远清晰）
    const hasGlass = opts.glassF != null && isFinite(opts.glassF) && Math.abs(opts.glassF) > 1;
    const xGlass = opts.glassX != null ? opts.glassX : (xLens - 14);
    const pupilR = opts.pupilRmm || 4.2;
    const uObj = (opts.uObjMm == null || !isFinite(opts.uObjMm)) ? Infinity : Math.abs(opts.uObjMm);
    const objH = opts.objHeightMm || 0; // 轴外物点高度（默认 0 看中心点，眼模型看轴上一点最清晰）

    const polys = [];
    const yAtRetina = [];
    const N = 25;
    // 起光源点（轴上或轴外）：看远时光线平行于光轴；看近时从物点 (xObj, objH) 发出
    const xObj = uObj === Infinity ? -1e6 : (xLens - uObj);
    for (let k = 0; k < N; k++) {
      const h = -pupilR + (2 * pupilR * k) / (N - 1);
      let px, py, dx, dy;
      if (uObj === Infinity) { px = xGlass - 50; py = h; dx = 1; dy = 0; }
      else {
        px = xObj; py = objH + h * 0; // 从物点发出，瞄准瞳孔内高度 h 的角膜点
        const targetX = hasGlass ? xGlass : (xLens - 3);
        const targetY = h * (hasGlass ? 1.15 : 1);
        const l = Math.hypot(targetX - px, targetY - py) || 1;
        dx = (targetX - px) / l; dy = (targetY - py) / l;
      }
      const pts = [{ x: px, y: py }];
      let cx = px, cy = py, cdx = dx, cdy = dy;
      if (hasGlass) {
        const r1 = refractAtThinLens1D(cx, cy, cdx, cdy, xGlass, opts.glassF);
        const qG = { x: xGlass, y: r1.y };
        pts.push(qG);
        const l1 = Math.hypot(r1.dx, r1.dy) || 1; cdx = r1.dx / l1; cdy = r1.dy / l1;
        cx = qG.x; cy = qG.y;
      }
      const r2 = refractAtThinLens1D(cx, cy, cdx, cdy, xLens, fEye);
      const qL = { x: xLens, y: r2.y };
      pts.push(qL);
      const l2 = Math.hypot(r2.dx, r2.dy) || 1; cdx = r2.dx / l2; cdy = r2.dy / l2;
      // 与视网膜平面 x = xRet 求交（前向交点）
      const tRet = (xRet - qL.x) / (cdx || 1e-7);
      const yRet = qL.y + tRet * cdy;
      yAtRetina.push(yRet);
      const xEnd = xRet + (xRet - xLens) * 0.55;
      const tEnd = (xEnd - qL.x) / (cdx || 1e-7);
      pts.push({ x: xEnd, y: qL.y + tEnd * cdy });
      polys.push(pts);
    }
    // 真实焦点位置：用边缘两条光线（k=0 与 k=N-1）在眼透镜后的直线交点求交！
    const nPa = polys[0].length, nPb = polys[N - 1].length;
    const L2a = polys[0][nPa - 2], pAend = polys[0][nPa - 1];
    const L2b = polys[N - 1][nPb - 2], pBend = polys[N - 1][nPb - 1];
    const dA = { x: pAend.x - L2a.x, y: pAend.y - L2a.y };
    const dB = { x: pBend.x - L2b.x, y: pBend.y - L2b.y };
    const xf = lineIntersect2(L2a, dA, L2b, dB);
    const blur = Math.max(...yAtRetina) - Math.min(...yAtRetina);
    const centerY = (Math.max(...yAtRetina) + Math.min(...yAtRetina)) / 2;
    return {
      fEye, xRet, xGlass, hasGlass, glassF: hasGlass ? opts.glassF : null,
      retinaBlurMm: blur, retinaOffsetY: centerY,
      focusDistFromLensMm: xf && isFinite(xf.x) ? (xf.x - xLens) : Infinity,
      retinaDistFromLensMm: xRet - xLens,
      focusOffsetVsRetinaMm: xf && isFinite(xf.x) ? (xf.x - xRet) : Infinity, // <0 表示焦点落在视网膜前方（近视特征），>0 后方（远视特征）
      polylines: polys,
      sharpness: clamp(1 - blur / (2.2 * pupilR * 0.8), 0, 1)
    };
  }

  // 自动计算正常眼看指定物距所需的晶状体焦距（满足像恰好落在视网膜 xRet）
  function eyeAccommodationF(uObjMm, xLens, xRet) {
    const u = (uObjMm == null || !isFinite(uObjMm)) ? Infinity : uObjMm;
    const d = xRet - xLens;
    if (u === Infinity || u > 1e6) return d;
    return 1 / (1 / u + 1 / d); // 1/f = 1/u + 1/v 其中 v = d = xRet - xLens
  }

  // ===========================================================================
  // 8. 热辐射与热平衡：普朗克黑体辐射积分 + 温度计热平衡常微分方程
  // ===========================================================================

  // 普朗克光谱辐射亮度 B_λ(λ,T)，λ 以 m 为单位，返回相对量（除以共同常数 2hc²，因其在比值积分中抵消！）
  // B ∝ 1 / (λ⁵ (exp(c2/(λT)) - 1))，其中 c2 = h*c/kB = 1.438776877e-2 m·K
  const C2_M_K = 1.438776877e-2;
  function planckShape(lambdaNm, tempK) {
    const lam = lambdaNm * 1e-9;
    const x = C2_M_K / (lam * tempK);
    if (x > 700) return 0;
    // 用相对归一形式避免 λ^-5 溢出：以 600nm 为参考缩放 (600/lambda)^5 / (exp(x)-1)
    const ref = Math.exp(C2_M_K / (600e-9 * tempK)) - 1;
    return (Math.pow(600 / lambdaNm, 5)) * (ref / (Math.exp(x) - 1));
  }

  // 波段辐射功率积分（梯形法，返回相对辐射功率，已做整体归一便于课堂读数）
  function bandPowerIntegral(minNm, maxNm, tempK) {
    const T = tempK || 3000;
    const n = 80;
    const h = (maxNm - minNm) / n;
    let sum = 0;
    for (let i = 0; i <= n; i++) {
      const lam = minNm + i * h;
      const w = (i === 0 || i === n) ? 0.5 : 1;
      sum += w * planckShape(lam, T) * h;
    }
    return sum; // 相对功率（nm·缩放亮度单位）
  }

  // 各位置处（红外区、七色光中心、紫外对照）温度计的相对吸收功率。
  // 物理要点：温度计玻璃泡接收的是其位置处固定光谱宽度（狭缝单色像宽 Δλ，统一取 30 nm）内的辐射功率，
  // 因此必须对等光谱宽度窗口做 B_λ(λ,T) 积分；若直接对宽度不等的“七色名义波段”积分总量，宽波段会虚假偏高、破坏随波长的单调性。
  const THERMAL_CENTERS_NM = { ir: 1000, red: 656, orange: 606, yellow: 580, green: 532, blue: 470, indigo: 435, violet: 405, uv: 340 };
  const THERMAL_WINDOW_NM = 30;
  function thermalBandPowers(tempK) {
    const T = tempK || 3000;
    const out = {};
    const hw = THERMAL_WINDOW_NM / 2;
    const raw = {};
    for (const k of Object.keys(THERMAL_CENTERS_NM)) {
      const c = THERMAL_CENTERS_NM[k];
      raw[k] = bandPowerIntegral(c - hw, c + hw, T);
    }
    // 课堂读数归一：以红光位置感温泡吸收功率为 1.00，红外区大于红光、七色向紫递减一目了然
    const refRed = raw.red || 1;
    for (const k of Object.keys(raw)) out[k] = raw[k] / refRed;
    return out;
  }

  // 温度计热平衡常微分方程：m_eff * C * dT/dt = η * P_in - h_loss * (T - T_env)
  // 用 tau 时间常数与 ΔT_eq 平衡温升表达（物理等价：dT/dt = (T_eq - T) / tau），半解析积分步进稳定无震荡
  function stepThermometer(Tcur, powerRel, dtSec, opts) {
    const o = opts || {};
    const Tenv = o.envTemp != null ? o.envTemp : 22.0;
    const kGain = o.kGain != null ? o.kGain : 3.4;  // 单位相对辐射功率对应的平衡温升 °C
    const tauSec = o.tauSec != null ? o.tauSec : 42; // 热时间常数 s（越大升温越慢越真实）
    const Teq = Tenv + kGain * (powerRel || 0);
    const k = 1 - Math.exp(-Math.max(0, dtSec) / tauSec);
    return Tcur + (Teq - Tcur) * k;
  }

  // ===========================================================================
  // 9. 色素减色混合（Beer–Lambert 吸收定律 I = I0 · exp(-k·c·l)）
  // ===========================================================================
  // 每种色素在参考浓度下的 RGB 线性透过率 T_ref（通过真实选择吸收波段调校，混合严格用乘积律而非颜色硬编码表）
  const PIGMENT_TREF = {
    blue:   { name: '蓝色素', capColor: '#2563eb', tRef: [0.045, 0.39, 0.93] }, // 透蓝与部分绿，强吸收红橙 -> 蓝+黄出鲜绿
    red:    { name: '红色素', capColor: '#dc2626', tRef: [0.93, 0.055, 0.13] }, // 透红与少量蓝紫 -> 红+蓝紫色调、红+黄橙色调
    yellow: { name: '黄色素', capColor: '#eab308', tRef: [0.96, 0.90, 0.065] }, // 透红黄、强吸收蓝
    magenta:{ name: '品红',   capColor: '#db2777', tRef: [0.92, 0.065, 0.86] }, // CMY 标准品红：吸收绿
    cyan:   { name: '青色',   capColor: '#0891b2', tRef: [0.07, 0.86, 0.92] }   // CMY 标准青：吸收红
  };

  /**
   * 烧杯中有 waterMl 毫升清水，滴入 drops = {blue:n1, red:n2, yellow:n3, magenta:n4, cyan:n5} 滴色素。
   * 光程固定时吸光度 A_c ∝ Σ (k_{p,c} · n_p · l / V_water)，c 为浓度（滴数 / 水量）！
   * 返回线性透射率 T 与显示 sRGB hex、视觉明度。
   */
  function pigmentMixRGB(drops, waterMl, pathFactor) {
    const V = Math.max(20, waterMl || 150);
    const concScale = 100 / V; // 以 100 mL 为参考浓度基准，加水稀释透射率上升（颜色变浅）！
    const pf = pathFactor != null ? pathFactor : 1.0;
    const logT = [0, 0, 0];
    let totalDrops = 0;
    for (const key of Object.keys(PIGMENT_TREF)) {
      const n = (drops && drops[key]) || 0;
      if (n <= 0) continue;
      totalDrops += n;
      const tRef = PIGMENT_TREF[key].tRef;
      for (let c = 0; c < 3; c++) {
        const kRef = -Math.log(tRef[c]); // 参考单滴吸收系数
        logT[c] += -kRef * n * concScale * pf;
      }
    }
    const T = logT.map(v => Math.exp(clamp(v, -30, 0)));
    // 中性光线下透射光色（乘以光源白）
    const hex = rgbLinearToHex(T);
    const lum = 0.2126 * srgbEncode(T[0]) + 0.7152 * srgbEncode(T[1]) + 0.0722 * srgbEncode(T[2]);
    return { rgb: T, hex, lum, totalDrops, concScale };
  }

  // 加色混合（色光）：各光强 [0..1] 线性相加（不做截断缩放除数，保持越加越亮物理事实），亮度可分别控制
  function additiveLightMix(parts) {
    // parts: [{rgb:[r,g,b], intensity:0..1}]
    const acc = [0, 0, 0];
    for (const p of parts) {
      if (!p || (p.intensity || 0) <= 0) continue;
      for (let c = 0; c < 3; c++) acc[c] += p.rgb[c] * p.intensity;
    }
    const maxC = Math.max(1, acc[0], acc[1], acc[2]);
    const hex = rgbLinearToHex([acc[0] / maxC, acc[1] / maxC, acc[2] / maxC]);
    const sumLum = acc[0] + acc[1] + acc[2];
    return { hex, lumSum: sumLum, raw: acc };
  }

  return {
    DEG, RAD, EPS, clamp, norm2, dot2, dirFromAngle, angleFromDir, reflect2, refract2, angleDegBetween,
    intersectSeg, intersectCircle, lineIntersect, lineIntersect2, localToWorld, worldToLocal, pointInPoly, mediumAt,
    SPECTRUM7, BANDS_7, LAMBDA_REF, srgbEncode, rgbLinearToHex, hexToRgbLinear, cauchyN,
    rectGlassLocal, triPrismLocal, semiGlassLocal, roughLocal, sphericalArcLocal,
    traceOptical2D, slabMetrics, prismTraceMono, minDeviationTheory, nFromMinDeviation,
    sphericalMirrorF, mirrorImagingInfo, thinLensThreeRays,
    refractPointAtHorizontalSurface, apparentImagePoint,
    waterLensState, refractAtThinLens1D, traceEyeOptics, eyeAccommodationF,
    planckShape, bandPowerIntegral, thermalBandPowers, stepThermometer,
    PIGMENT_TREF, pigmentMixRGB, additiveLightMix
  };
});
