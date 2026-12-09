import * as THREE from './assets/optics-three.min.js';

// 透镜对光的作用 —— 立体模型。
// 世界坐标以厘米为单位，主轴 = x 轴（光从左向右传播），透镜中心在 x = 0。
// 光线不是照着焦点画上去的：镜片按两个球面建模，每条光线在前后表面各做一次
// 折射（Snell 定律），焦点位置由【近轴出射光线求交】算出 —— 与侧栏的「焦距 f」
// 是两条互不引用的独立路径，两者对得上才说明这束光真的被折到了该去的地方。
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const canvas = $('sceneCanvas');
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const RAD = Math.PI / 180;

  /* ================= 物理常量 ================= */
  const N_GLASS = 1.50;      // 玻璃折射率
  const A_MAX = 4.4;         // 最长焦（f = 20 cm）时的镜片半口径 cm
  const F_LO = 6, F_HI = 20; // 焦距滑块量程 cm（口径缩放的参照）
  const RAY_X0 = -26;        // 入射光线起点（物侧远端）
  const RAY_X1 = 31;         // 出射光线终点（像侧远端）
  const NEAR_AXIS = 0.20;    // 「近轴」判据：径向半径 ≤ NEAR_AXIS × 半口径
  /* 柱面镜的两根轴：u = 弯曲方向（光只在这一维被折），v = 柱轴方向（光沿它平移不变）。
     绕主轴（x 轴）转 90°，就是把这两根轴对调 —— 镜头没换，换的是「哪一维有曲率」。 */
  const CYL_AXIS_Y = new THREE.Vector3(0, 1, 0);
  const CYL_AXIS_Z = new THREE.Vector3(0, 0, 1);

  /* ================= 透镜几何 =================
     表面参数化：顶点 apex、曲率半径 R（带符号，球心在 apex + R 一侧）。
     剖面上 x(r) = (apex + R) − R·√(1 − (r/R)²)，绕 x 轴旋转即得镜面。
     凸透镜：R₁ = +R、R₂ = −R（两个面都向中间凸 ⇒ 中间厚）
     凹透镜：R₁ = −R、R₂ = +R（两个面都向外凹 ⇒ 边缘厚）

     🔴🔴 镜片形状必须【由焦距算出来】，不能拿一个固定厚度去套：
     原来是「中央厚度恒为 1.6 cm、曲率半径按厚透镜公式反解」，f 调到 12 以下时
     两个球面在边缘处【交叉】—— f = 6 时 R = 5.7 cm、矢高 2.06 cm > 1.6/2，
     于是边缘 x 比中心 x 还靠右，画出来中间薄、边缘厚，凸透镜被画成了凹透镜
     （用户报的就是这个）。而且厚度恒定 ⇒ 形状几乎不随焦距变，也不对。
     现在改成厚度由矢高算出来：
       · 凸透镜：边缘厚度恒定 0.10 cm ⇒ 中央厚 = 0.10 + 2·矢高（越短焦越鼓）
       · 凹透镜：中央厚度恒定 0.30 cm ⇒ 边缘厚 = 0.30 + 2·矢高（越短焦边越厚）
     两式都保证「第二个面永远在第一个面右边」，球面不可能相交。 */
  const EDGE_THICK = 0.10;   // 凸透镜边缘厚度 cm（恒定 ⇒ 两球面永不相交）
  const CENTER_THICK = 0.30; // 凹透镜中心厚度 cm（恒定 ⇒ 中间永远比边缘薄）
  /* 柱面镜的边缘另给一档更厚的值。球面镜的边缘薄得像刀刃无所谓（正面看是个圆），
     但柱面镜是一块【方板】，0.1 cm 的边看上去像一片树叶 —— 学生看不出这是一块玻璃。
     边缘加厚到 0.45 cm 后，中央厚跟着涨到 ~1.7 cm，侧看就是一个敦实的方条。
     厚度变了，反解出来的 R 会跟着变，焦距仍由 focalOfRadius 自洽地定住。 */
  const CYL_EDGE_THICK = 0.45;

  const sagOf = (R, a) => R - Math.sqrt(Math.max(0, R * R - a * a));

  /* 短焦透镜的口径本来就小（真实实验室里 f = 6 cm 的镜片直径只有 3 cm 左右）。
     口径固定 4.4 cm 时，等半径双凸镜片的焦距有个理论下限 ≈ 1.37 × 半口径 ≈ 6.0 cm ——
     再弯下去中央厚度增长得比曲率更快，f 反而回升，也就是说 4.4 cm 口径【做不出】f = 6 cm。
     所以口径随焦距一起收：f = 20 → 4.40 cm，f = 6 → 3.07 cm。 */
  function apertureFor(f) {
    const t = clamp(Math.abs(f), F_LO, F_HI) / F_HI;
    return A_MAX * Math.pow(t, 0.30);
  }

  // 厚透镜公式：给定两面对称的曲率半径 R 与中央厚度 d，返回【有符号】焦距
  function focalOfRadius(kind, R, d) {
    const n = N_GLASS;
    const R1 = kind === 'convex' ? R : -R, R2 = -R1;
    const P = (n - 1) * (1 / R1 - 1 / R2 + (n - 1) * d / (n * R1 * R2));
    return 1 / P;
  }

  /* 由焦距反解曲率半径。中央厚度本身又是 R 的函数（凸：EDGE + 2·矢高），是隐式方程。
     🔴 凸透镜的 |f|(R) 不是单调的：R 减小时矢高与中央厚度一起涨，到 R* 处 |f| 取最小值，
        再弯下去 |f| 反而回升。只有 R > R* 这一支才是「越弯越短焦」，所以先扫出 R*，
        再在这一支上二分 —— 否则会收敛到错误的一支（凹透镜曾把 |f| = 6 解成 R = 24.5）。 */
  function radiusForFocal(kind, fAbs, a, edgeThick) {
    const eT = edgeThick == null ? EDGE_THICK : edgeThick;
    const thick = (R) => kind === 'convex' ? eT + 2 * sagOf(R, a) : CENTER_THICK;
    const magOf = (R) => Math.abs(focalOfRadius(kind, R, thick(R)));
    let Rstar = a * 1.0001, fMin = Infinity;
    for (let i = 1; i <= 400; i++) {
      const R = a * (1 + i * 0.01);
      const v = magOf(R);
      if (v < fMin) { fMin = v; Rstar = R; }
    }
    // 两个镜种在「lo → hi」方向 |f| 都是单调增大的
    let lo = kind === 'convex' ? Rstar : a * 1.0001;
    let hi = Math.max(4 * fAbs, 8 * a);
    if (magOf(hi) < fAbs) return hi;            // 兜底：本页量程内不会发生
    for (let i = 0; i < 120; i++) {
      const m = (lo + hi) / 2;
      if (magOf(m) < fAbs) lo = m; else hi = m;
    }
    return (lo + hi) / 2;
  }

  /* 圆柱形透镜（柱面镜）：只在【一个方向】上有曲率。
     镜面是柱面 x = apex + (R − R·√(1−(y/R)²))，沿 z 方向平移不变 ——
     所以它只在 y 方向折光，z 方向完全不管。平行光进来，y 方向收拢成一点，
     z 方向原样不动 ⇒ 聚出来的不是「焦点」，而是沿 z 的一条【焦线】。
     R、厚度、焦距的算法与球面镜完全一样（柱面的曲率半径就是那一个方向的），
     区别只在几何形状与法线。 */
  function lensGeom(kind, f) {
    const eff = kind === 'cyl' ? (state.cylKind || 'convex') : kind;   // 柱面还要分凸/凹
    const a = apertureFor(f);
    const eT = kind === 'cyl' ? CYL_EDGE_THICK : EDGE_THICK;
    const R = radiusForFocal(eff, Math.abs(f), a, eT);
    const sag = sagOf(R, a);
    const d = eff === 'convex' ? eT + 2 * sag : CENTER_THICK;
    const R1 = eff === 'convex' ? R : -R, R2 = -R1;
    /* 柱面转 90°：弯曲方向从 y 换成 z（或者反过来）。
       两根轴只是在数学上换了个名字 —— 镜片实体、曲率半径、焦距一样都不用改。 */
    const rot = kind === 'cyl' && state.cylRot ? 90 : 0;
    const u = rot ? CYL_AXIS_Z : CYL_AXIS_Y;    // 弯曲方向
    const v = rot ? CYL_AXIS_Y : CYL_AXIS_Z;    // 柱轴方向（光沿它不偏折）
    return {
      kind, cyl: eff, shape: kind === 'cyl' ? 'cyl' : 'sph',
      R1, R2, R, sag,
      apex1: -d / 2, apex2: d / 2,
      c1: -d / 2 + R1, c2: d / 2 + R2,
      d, aperture: a, n: N_GLASS,
      zHalf: a,                                                  // 沿柱轴方向的半宽（方形镜片）
      rot, u, v,                                                 // 柱面朝向（rot = 0 / 90）
      edgeGap: eff === 'convex' ? d - 2 * sag : d + 2 * sag,   // 边缘处两个面的间距
      fTheory: focalOfRadius(eff, R, d)
    };
  }

  /* ================= 光线追迹 ================= */
  function intersectSphere(P0, d, Cx, R) {
    // (x−Cx)² + y² + z² = R²，射线 P0 + t·d（d 已单位化）
    const ex = P0.x - Cx, ey = P0.y, ez = P0.z;
    const b = d.x * ex + d.y * ey + d.z * ez;
    const c = ex * ex + ey * ey + ez * ez - R * R;
    const D = b * b - c;
    if (D < 0) return null;
    const sq = Math.sqrt(D);
    // 🔴 不能一律取「最小的正根」：球面在给定高度上有两个交点，而镜面只是其中【一半】——
    //    表面参数化是 x(r) = (apex+R) − R·√(1−(r/R)²)，所以 x − 球心 的符号恒等于 −R 的符号。
    //    凸透镜 R>0 ⇒ 镜面在球心左侧；凹透镜 R<0 ⇒ 镜面在球心右侧。取错根会把光线
    //    送到球面另一侧的远处（实测凹透镜交点被算到 x = −25.2，整条光路都是错的）。
    const wantNeg = (-R) < 0;
    const cands = [-b - sq, -b + sq].filter((t) => t > 1e-7).sort((a, b2) => a - b2);
    for (const t of cands) {
      const x = P0.x + t * d.x;
      if ((x - Cx < 0) === wantNeg) return t;
    }
    return null;
  }

  /* 柱面（沿柱轴无限延伸）：(x−Cx)² + u² = R²，u 是【弯曲方向】上的坐标。
     转 90° 之前 u = y（柱轴 = z），转之后 u = z（柱轴 = y）——
     方程一个字都不用改，只是把「哪一维」代进去而已。
     🔴 这不是「近似」：柱面的定义就是「一条直线沿柱轴平移扫出的曲面」，
        所以柱轴分量根本不进方程。光线若沿柱轴有分量，交点 t 与它无关（t 由 x、u 决定），
        于是折射后柱轴分量照旧被 Snell 定律处理 —— 见 surfaceNormal。 */
  function intersectCyl(P0, d, Cx, R, u) {
    const ax = u || CYL_AXIS_Y;
    const ex = P0.x - Cx, eu = P0.dot(ax), du = d.dot(ax);
    const b = d.x * ex + du * eu;
    const c = ex * ex + eu * eu - R * R;
    const D = b * b - c;
    if (D < 0) return null;
    const sq = Math.sqrt(D);
    const wantNeg = (-R) < 0;                 // 与球面同一条判据：取镜面所在的那半个曲面
    const cands = [-b - sq, -b + sq].filter((t) => t > 1e-7).sort((a, b2) => a - b2);
    for (const t of cands) {
      const x = P0.x + t * d.x;
      if ((x - Cx < 0) === wantNeg) return t;
    }
    return null;
  }

  // 统一入口：按镜面形状选交点方程（柱面 / 球面）
  function surfaceT(P0, dir, Cx, R, shape, u) {
    return shape === 'cyl' ? intersectCyl(P0, dir, Cx, R, u) : intersectSphere(P0, dir, Cx, R);
  }

  /* 镜面法线。柱面的法线恒在「x 与弯曲方向」张成的平面内（柱轴分量 = 0）——
     正是这一点让「平行光只在一个方向会聚」在数学上必然成立：
     N ⊥ 柱轴 ⇒ Snell 只改变方向里「x 与弯曲方向」的分量比例，柱轴分量保持同一倍数。
     转 90° 后这条性质原封不动，只是「柱轴」从 z 变成了 y。 */
  function surfaceNormal(P, Cx, shape, u) {
    if (shape !== 'cyl') return P.clone().sub(new THREE.Vector3(Cx, 0, 0)).normalize();
    const ax = u || CYL_AXIS_Y;
    return new THREE.Vector3(P.x - Cx, 0, 0).addScaledVector(ax, P.dot(ax)).normalize();
  }

  // 交点是否落在镜片口径内（球面是圆，柱面是矩形 —— 方板，两个方向各自的半宽）
  function insideAperture(P, L) {
    if (L.shape === 'cyl') {
      const u = L.u || CYL_AXIS_Y, v = L.v || CYL_AXIS_Z;
      return Math.abs(P.dot(u)) <= L.aperture + 1e-9 && Math.abs(P.dot(v)) <= L.zHalf + 1e-9;
    }
    return Math.hypot(P.y, P.z) <= L.aperture + 1e-9;
  }

  function snell(d, N, eta) {
    const cosi = -N.dot(d);
    const k = 1 - eta * eta * (1 - cosi * cosi);
    if (k < 0) return null;                       // 全反射（本页不会发生）
    return d.clone().multiplyScalar(eta)
      .addScaledVector(N, eta * cosi - Math.sqrt(k)).normalize();
  }

  // 追迹一条光线：返回 { inSeg, glassSeg, outSeg, P1, P2, d2 } 或 null
  function traceRay(P0, dir, L) {
    const shape = L.shape || 'sph';
    const t1 = surfaceT(P0, dir, L.c1, L.R1, shape, L.u);
    if (t1 === null) return null;
    const P1 = P0.clone().addScaledVector(dir, t1);
    if (!insideAperture(P1, L)) return { miss: true, P1 };
    let N1 = surfaceNormal(P1, L.c1, shape, L.u);
    if (N1.dot(dir) > 0) N1.negate();
    const d1 = snell(dir, N1, 1 / N_GLASS);
    if (!d1) return null;

    const t2 = surfaceT(P1, d1, L.c2, L.R2, shape, L.u);
    if (t2 === null) return null;
    const P2 = P1.clone().addScaledVector(d1, t2);
    let N2 = surfaceNormal(P2, L.c2, shape, L.u);
    if (N2.dot(d1) > 0) N2.negate();
    const d2 = snell(d1, N2, N_GLASS);
    if (!d2) return null;

    return { P0, dir, P1, P2, d1, d2 };
  }

  /* 激光笔用的追迹：光线可以【从左往右】也可以【从右往左】——
     光路可逆就靠它：同一套镜面、同一条 Snell 定律，只是先撞哪个面反过来。
     返回 { hit:false } 表示没碰到镜片（光线直着穿过去）。 */
  function traceRayDir(P0, dir, L) {
    const shape = L.shape || 'sph';
    const forward = dir.x > 0;
    const sA = forward ? { c: L.c1, R: L.R1 } : { c: L.c2, R: L.R2 };   // 先撞到的面
    const sB = forward ? { c: L.c2, R: L.R2 } : { c: L.c1, R: L.R1 };   // 玻璃里再撞到的面
    const t1 = surfaceT(P0, dir, sA.c, sA.R, shape, L.u);
    if (t1 === null) return { hit: false, P0, dir };
    const P1 = P0.clone().addScaledVector(dir, t1);
    if (!insideAperture(P1, L)) return { hit: false, P0, dir };  // 从镜片边上擦过去
    let N1 = surfaceNormal(P1, sA.c, shape, L.u);
    if (N1.dot(dir) > 0) N1.negate();
    const d1 = snell(dir, N1, 1 / N_GLASS);
    if (!d1) return { hit: false, P0, dir, P1, blocked: true };
    const t2 = surfaceT(P1, d1, sB.c, sB.R, shape, L.u);
    if (t2 === null) return { hit: false, P0, dir, P1, blocked: true };
    const P2 = P1.clone().addScaledVector(d1, t2);
    let N2 = surfaceNormal(P2, sB.c, shape, L.u);
    if (N2.dot(d1) > 0) N2.negate();
    const d2 = snell(d1, N2, N_GLASS);
    if (!d2) return { hit: false, P0, dir, P1, blocked: true };
    return { hit: true, P0, dir, P1, P2, d1, d2 };
  }

  /* 两条出射光线的交点（都在「主轴 × 弯曲方向」张成的平面内）。
     🔴 这里【不能】用「全部光线的最小二乘交点」：一束平行光的出射方向彼此只差几度，
        法方程 Σ[I − d·dᵀ] 接近奇异，解会跑偏（实测凹透镜虚焦点被算成 +10.6 cm，
        真值应是 −19.5 cm）。取一对关于主轴对称的光线，2D 叉积求交既精确又稳。
     uAx：柱面镜转 90° 后「弯曲方向」是 z，交点要在这个平面上求 —— 默认还是 y（球面镜 / 没转）。 */
  function intersectXY(A, B, uAx) {
    const ax = uAx || CYL_AXIS_Y;
    const uy = ax.y, uz = ax.z;
    const Aw = A.p.y * uy + A.p.z * uz, Bw = B.p.y * uy + B.p.z * uz;
    const Adw = A.d.y * uy + A.d.z * uz, Bdw = B.d.y * uy + B.d.z * uz;
    const den = A.d.x * Bdw - Adw * B.d.x;
    if (Math.abs(den) < 1e-12) return null;
    const dx = B.p.x - A.p.x, dw = Bw - Aw;
    const s = (dx * Bdw - dw * B.d.x) / den;
    const X = A.p.x + s * A.d.x, W = Aw + s * Adw;
    // 柱轴分量沿用入射点（平行光束沿柱轴的分量本来就不变）
    const vAx = new THREE.Vector3(0, -uz, uy);
    const vComp = A.p.y * vAx.y + A.p.z * vAx.z;
    return new THREE.Vector3(X, 0, 0).addScaledVector(ax, W).addScaledVector(vAx, vComp);
  }

  /* ================= 状态 ================= */
  const VIEWS = {
    side:        [-0.02, 0.02, 1.00],
    perspective: [-0.55, 0.30, 1.00],
    top:         [0.00, 1.44, 1.00],
    axis:        [1.42, 0.10, 1.00]
  };
  const state = {
    kind: 'convex', f: 12,
    cylKind: 'convex',         // 圆柱形透镜再分：凸柱面（会聚）/ 凹柱面（发散）
    cylRot: 0,                 // 柱面镜绕主轴转了没有：0 = 上下弯，90 = 前后弯（焦线跟着转成竖直）
    showImage: false,          // 成像演示（物点 → 真实追迹 → 像）
    objectU: 18, objectY: 1.6, // 物点：距透镜 18 cm、偏离主轴 1.6 cm（在 xy 平面内）
    rayCount: 12, beamRadius: 3.6, beamWanted: 3.6, incidence: 0,
    rayMode: 'all', singleHeight: 2.4,
    showFocal: true, showAxis: true, showVirtual: true, showBeam: true,
    parallelOn: true,          // 关掉入射平行光，只看激光笔
    laserVirtual: true,        // 凹透镜时给激光补反向延长线
    lasers: [], selectedLaser: null, laserSeq: 0,
    yaw: VIEWS.perspective[0], pitch: VIEWS.perspective[1], zoom: 1.0,
    view: 'perspective',   // 当前视角档名（applyView 维护；只此一处写初值）
    records: []
  };
  const lens = () => lensGeom(state.kind, state.f);

  /* 三种镜片共用同一套追迹与读数：真正决定「会聚还是发散」的是 L.cyl，
     而不是 state.kind（圆柱形透镜还有凸柱面 / 凹柱面两种）。
     凡是判断凸凹的地方都必须走这里，否则柱面镜会被当成「凹透镜」——
     这是最容易埋进去的一类错。 */
  const isCylLens = (L) => (L || lens()).shape === 'cyl';
  const isConvexLens = (L) => (L || lens()).cyl !== 'concave';
  function kindName(L) {
    const g = L || lens();
    if (g.shape === 'cyl') return g.cyl === 'convex' ? '凸柱面镜' : '凹柱面镜';
    return g.kind === 'convex' ? '凸透镜' : '凹透镜';
  }

  /* ================= three.js 场景 ================= */
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas, antialias: true, alpha: false, powerPreference: 'high-performance',
      // 自检要能读画布像素（drawImage / toDataURL 取回 GPU 结果）⇒ 保留绘制缓冲
      preserveDrawingBuffer: true
    });
  } catch (e) {
    $('stage').innerHTML = '<div style="padding:24px;color:#fff;line-height:1.7">' +
      '这个实验需要 WebGL 支持，当前浏览器无法创建 3D 场景。<br>请换用较新的 Chrome / Edge / Safari。</div>';
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = false;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#08131f');
  scene.fog = new THREE.Fog('#08131f', 120, 230);

  const camera = new THREE.PerspectiveCamera(37, 1, 0.1, 600);
  const target = new THREE.Vector3(1.5, 0, 0);

  scene.add(new THREE.HemisphereLight('#dff1fb', '#2b3946', 1.5));
  const key = new THREE.DirectionalLight('#fff6e8', 2.2); key.position.set(-26, 40, 34); scene.add(key);
  const fill = new THREE.DirectionalLight('#bcd9ee', 1.0); fill.position.set(30, -18, -26); scene.add(fill);
  const rim = new THREE.DirectionalLight('#8fd8f0', 1.2); rim.position.set(22, 12, -30); scene.add(rim);

  const mat = (color, metalness = 0, roughness = .6, opts = {}) =>
    new THREE.MeshStandardMaterial(Object.assign({ color, metalness, roughness }, opts));
  const matAlu = mat('#aab3b9', .62, .32);
  const matDark = mat('#2c3946', .45, .55);

  function mesh(geo, m, parent, x = 0, y = 0, z = 0) {
    const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); parent.add(o); return o;
  }

  /* --- 实验台 --- */
  const bench = new THREE.Group(); scene.add(bench);
  mesh(new THREE.BoxGeometry(74, 1.1, 20), matAlu, bench, 2.5, -6.6, 0);
  mesh(new THREE.BoxGeometry(74, .45, 20), matDark, bench, 2.5, -7.3, 0);
  // 主轴刻度尺
  const tickMat = new THREE.LineBasicMaterial({ color: '#5b6b79', transparent: true, opacity: .85 });
  const tickVerts = [];
  for (let x = -26; x <= 31; x += 2) {
    const big = (x % 10 === 0), h = big ? 1.5 : .8;
    tickVerts.push(x, -5.9, 9.6, x, -5.9 - h, 9.6);
  }
  const tickGeo = new THREE.BufferGeometry();
  tickGeo.setAttribute('position', new THREE.Float32BufferAttribute(tickVerts, 3));
  bench.add(new THREE.LineSegments(tickGeo, tickMat));

  /* --- 标签（canvas 贴图 Sprite） --- */
  function label(text, color = '#9fd8ea', w = 6.4) {
    const c = document.createElement('canvas'); c.width = 256; c.height = 64;
    const g = c.getContext('2d');
    g.font = 'bold 36px Inter, "PingFang SC", "Microsoft YaHei", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = color;
    g.fillText(text, 128, 34);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
    sp.scale.set(w, w / 4, 1);
    return sp;
  }

  /* --- 透镜实体（真球面回转体） --- */
  const lensGroup = new THREE.Group(); scene.add(lensGroup);
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: '#eaf7f3', metalness: 0, roughness: .05, transmission: .9, thickness: 1.2,
    ior: 1.5, transparent: true, opacity: .9, side: THREE.DoubleSide,
    depthWrite: false, envMapIntensity: 1.4, clearcoat: .6, clearcoatRoughness: .12
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: '#8fb9cc', metalness: .3, roughness: .25, transparent: true, opacity: .55
  });

  function lensSurfaceGeometry(apex, R, aperture, rings, segs) {
    const verts = [], idx = [];
    for (let j = 0; j <= rings; j++) {
      const r = aperture * j / rings;
      const u = Math.min(.9999, r / Math.abs(R));
      const x = (apex + R) - R * Math.sqrt(1 - u * u);
      for (let i = 0; i <= segs; i++) {
        const a = i * 2 * Math.PI / segs;
        verts.push(x, r * Math.cos(a), r * Math.sin(a));
      }
    }
    for (let j = 0; j < rings; j++) {
      for (let i = 0; i < segs; i++) {
        const n = j * (segs + 1) + i, m = n + segs + 1;
        idx.push(n, m, n + 1, m, m + 1, n + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  }

  /* 柱面镜的一个表面：把圆弧沿【柱轴】平移扫出来的矩形曲面。
     生成时柱轴取 z（y 方向弯曲），转 90° 就是把整块曲面绕主轴转过去 ——
     绕 x 轴转 90° 之后：y→z、z→−y，于是「z 方向弯曲、y 方向平移」，几何一模一样。 */
  function cylSurfaceGeometry(apex, R, a, zHalf, rings, segs, rot) {
    const verts = [], idx = [];
    const xOn = (y) => {
      const u = Math.min(.9999, Math.abs(y) / Math.abs(R));
      return (apex + R) - R * Math.sqrt(1 - u * u);
    };
    for (let j = 0; j <= rings; j++) {
      const y = -a + 2 * a * j / rings;
      const x = xOn(y);
      for (let i = 0; i <= segs; i++) {
        verts.push(x, y, -zHalf + 2 * zHalf * i / segs);
      }
    }
    for (let j = 0; j < rings; j++) {
      for (let i = 0; i < segs; i++) {
        const n = j * (segs + 1) + i, m = n + segs + 1;
        idx.push(n, m, n + 1, m, m + 1, n + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setIndex(idx); g.computeVertexNormals();
    if (rot) g.rotateX(Math.PI / 2);
    return { geo: g, xOn };
  }

  function buildLens(L) {
    while (lensGroup.children.length) lensGroup.remove(lensGroup.children[0]);
    const rings = 16, segs = 72;
    const isCyl = L.shape === 'cyl';
    const surf = isCyl
      ? [
          mesh(cylSurfaceGeometry(L.apex1, L.R1, L.aperture, L.zHalf, rings, segs, L.rot).geo, glassMat, lensGroup),
          mesh(cylSurfaceGeometry(L.apex2, L.R2, L.aperture, L.zHalf, rings, segs, L.rot).geo, glassMat, lensGroup)
        ]
      : [
          mesh(lensSurfaceGeometry(L.apex1, L.R1, L.aperture, rings, segs), glassMat, lensGroup),
          mesh(lensSurfaceGeometry(L.apex2, L.R2, L.aperture, rings, segs), glassMat, lensGroup)
        ];
    /* 🔴 把【实际提交给渲染器的】两个表面几何记进 drawn，供自检断言「透镜实体真的画出去了」。
       原来只断言「画布非底色格占比 > 8%」——光线自己就够 8%，**把镜片整个删掉照样绿**
       （实测：M18 只删第一个表面，第二个还在画 ⇒ 仍全绿，是变异没改到位 + 断言太钝）。
       顶点/三角形从 mesh 自己的 geometry 上量，并确认它真的挂在 lensGroup 上。 */
    // 顶点 0 是球面的中心（r=0），柱面的中心落在网格正中 —— 别用同一个索引取
    const centerIdx = isCyl ? (rings / 2) * (segs + 1) + Math.floor(segs / 2) : 0;
    drawn.lensSurfaces = surf.map((m) => {
      const pos = m.geometry.getAttribute('position');
      const bb = new THREE.Box3().setFromBufferAttribute(pos);
      // 「会不会被渲染」= 沿 parent 链能走到 scene 且自身可见 —— 不能用「有没有 parent」判
      // （挂到一个没加进场景的临时 Group 上同样有 parent，画面里却什么都没有）。
      let root = m; while (root.parent) root = root.parent;
      return {
        inScene: root === scene && m.visible,
        verts: pos.count,
        tris: m.geometry.index ? m.geometry.index.count / 3 : 0,
        xMin: bb.min.x, xMax: bb.max.x,
        rMax: Math.max(bb.max.y, -bb.min.y),
        // 中心厚 / 边缘厚都由「中心点的 x」与「边缘点的 x」算 —— 别用包围盒宽度
        // （凹透镜边缘更厚，宽度 ≠ 厚度）。
        apexX: pos.getX(centerIdx),
        edgeX: pos.getX(pos.count - 1)
      };
    });
    /* 边缘带：把两个表面在口径边界上连起来，让镜片看着有厚度。
       🔴 边缘带必须跟着柱面一起转：柱面转 90° 后「弯曲方向」是 z（不再是 y），
          边缘处的 x 要由 |z| 算。原来这里写死 |y| —— 转完之后边缘带还按老方向起伏，
          跟转过去的镜面错开，正面看就多出一圈歪掉的框（用户报的「图形不对」）。
       xEdge 的第三个参数是【弯曲方向】上的坐标（rot = 0 时是 y，rot = 90 时是 z）。 */
    const edge = [], eIdx = [];
    const cylRot = isCyl && L.rot ? 90 : 0;
    const wOf = (y, z) => (cylRot ? z : y);        // 弯曲方向上的坐标
    const xEdge = (apex, R, y, z) => {
      const r = isCyl ? Math.abs(wOf(y, z)) : Math.hypot(y, z);
      const u = Math.min(.9999, r / Math.abs(R));
      return (apex + R) - R * Math.sqrt(1 - u * u);
    };
    const loopPts = [];       // 口径边界上的一圈点（柱面是矩形，球面是圆）
    if (isCyl) {
      const NB = 16;
      const push = (w, p) => loopPts.push(cylRot ? [p, w] : [w, p]);   // 转 90° 时 y↔z 对调
      for (let i = 0; i < NB; i++) push(-L.aperture, -L.zHalf + 2 * L.zHalf * i / NB);
      for (let i = 0; i < NB; i++) push(-L.aperture + 2 * L.aperture * i / NB, L.zHalf);
      for (let i = 0; i < NB; i++) push(L.aperture, L.zHalf - 2 * L.zHalf * i / NB);
      for (let i = 0; i < NB; i++) push(L.aperture - 2 * L.aperture * i / NB, -L.zHalf);
    } else {
      for (let i = 0; i < segs; i++) {
        const a = i * 2 * Math.PI / segs;
        loopPts.push([L.aperture * Math.cos(a), L.aperture * Math.sin(a)]);
      }
    }
    const xa = xEdge(L.apex1, L.R1, loopPts[0][0], loopPts[0][1]);
    const xb = xEdge(L.apex2, L.R2, loopPts[0][0], loopPts[0][1]);
    /* 🔴🔴 两个面在边缘处的间距必须恒为正 —— 这是「凸透镜不会被画成凹透镜」的判据。
       从【真正提交渲染的顶点】上量（不是从 L.edgeGap 抄，那样是自证）。 */
    drawn.edgeGap = xb - xa;
    drawn.edgeXA = xa; drawn.edgeXB = xb;
    for (let i = 0; i <= loopPts.length; i++) {
      const [y, z] = loopPts[i % loopPts.length];
      edge.push(xEdge(L.apex1, L.R1, y, z), y, z);
      edge.push(xEdge(L.apex2, L.R2, y, z), y, z);
    }
    for (let i = 0; i < loopPts.length; i++) {
      const n = i * 2;
      eIdx.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
    }
    const eg = new THREE.BufferGeometry();
    eg.setAttribute('position', new THREE.Float32BufferAttribute(edge, 3));
    eg.setIndex(eIdx); eg.computeVertexNormals();
    mesh(eg, rimMat, lensGroup);
    // 支架
    const stem = mesh(new THREE.CylinderGeometry(.32, .32, 5.4, 20), matAlu, lensGroup, 0, -L.aperture - 2.6, 0);
    stem.rotation.z = 0;
    mesh(new THREE.CylinderGeometry(1.5, 1.9, .7, 28), matDark, lensGroup, 0, -L.aperture - 5.2, 0);
    // 透镜名标签
    const tagText = !isCyl ? (state.kind === 'convex' ? '凸透镜' : '凹透镜')
      : (L.cyl === 'convex' ? '凸柱面镜' : '凹柱面镜');
    const tag = label(tagText, '#bfe9f7', 7.2);
    tag.position.set(0, L.aperture + 2.6, 0);
    lensGroup.add(tag);
  }

  /* --- 主光轴 --- */
  const axisGroup = new THREE.Group(); scene.add(axisGroup);
  {
    const pts = [new THREE.Vector3(-27, 0, 0), new THREE.Vector3(32, 0, 0)];
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    const line = new THREE.Line(g, new THREE.LineDashedMaterial({
      color: '#7f9aab', transparent: true, opacity: .75, dashSize: 1.1, gapSize: .8
    }));
    line.computeLineDistances();
    axisGroup.add(line);
    const t = label('主光轴', '#8fb3c6', 6.0);
    t.position.set(30.5, 1.6, 0);
    axisGroup.add(t);
  }

  /* --- 焦点 / 虚焦点 --- */
  const focalGroup = new THREE.Group(); scene.add(focalGroup);
  const dotGeo = new THREE.SphereGeometry(.42, 20, 14);
  const dotReal = new THREE.MeshBasicMaterial({ color: '#fbbf24' });
  const dotVirt = new THREE.MeshBasicMaterial({ color: '#a78bfa' });
  let dotA = null, dotB = null, labA = null, labB = null;

  /* --- 光线（每帧重建） --- */
  const rayGroup = new THREE.Group(); scene.add(rayGroup);
  const beamGroup = new THREE.Group(); scene.add(beamGroup);
  const matIn = new THREE.LineBasicMaterial({ color: '#f0b45a', transparent: true, opacity: .95 });
  const matOut = new THREE.LineBasicMaterial({ color: '#4fd1e8', transparent: true, opacity: .95 });
  const matGlass = new THREE.LineBasicMaterial({ color: '#dff7ff', transparent: true, opacity: .35 });
  const matVirt = new THREE.LineDashedMaterial({ color: '#a78bfa', transparent: true, opacity: .8, dashSize: .9, gapSize: .7 });

  /* ================= 每帧算出的几何（供自检读） ================= */
  const drawn = {
    rays: [],        // 每条光线实画的入/内/出三段端点
    axis: null,
    lensSurfaces: [],// 实际提交渲染的两个球面（自检用）
    edgeGap: null,   // 边缘处两个面的间距（> 0 才不是「中间薄、边缘厚」）
    /* 🔴 本页有两个「焦点」，别把它们混成一个（混了就是用户报的那个 bug）：
       · paraxialFocus —— 近轴出射光线（h≈0.66 cm）的交点。它是【焦距 f 的定义点】，
         读数「实测焦距」由它算（从像方主平面量起），与侧栏的 f 对得上。
       · focus —— 【实际画出去的那束光】的会聚点，取当前模式下最外侧那一对对称光线的交点。
         黄点标记、光锥顶点、虚焦点全部用它 ⇒ 点永远落在眼睛看到的那个会聚处。
       两者相差多少就是球差：光束半径越大差得越多。原来只用近轴那一对定焦点，
       而画面里最外两条光线（h = beamRadius）在 x≈10.3 就交了、黄点却钉在 12.2 ——
       用户一眼就看出「点没落在汇聚点上」。 */
    focus: null,
    paraxialFocus: null,
    virtualFocus: null,
    edgeFocus: null, // 边缘光线交点（= focus，记录表「边缘实测焦距」用）
    principal: null,
    measuredFocal: null,
    beam: null
  };

  // 光柱上的采样点：按同心圆排布，每圈 6 条（0°/60°/…/300° ⇒ 必有 y = ±r 两条落在 xy 平面内）
  function beamSamples() {
    const Rb = state.beamRadius;
    const ringsFor = { 6: [1], 12: [2], 18: [3] };
    const nRings = (ringsFor[state.rayCount] || [2])[0];
    const out = [];
    for (let k = 0; k < nRings; k++) {
      const r = Rb * (nRings === 1 ? .62 : (.42 + .58 * k / (nRings - 1)));
      for (let i = 0; i < 6; i++) {
        const a = i * Math.PI / 3;
        out.push({ y: r * Math.cos(a), z: r * Math.sin(a), r });
      }
    }
    return out;
  }

  /* 在「中心平面 x = 0 处」指定偏移的一条入射光。
   w 沿【弯曲方向 u】，vv 沿【柱轴方向 v】—— 柱面镜转 90° 时 u、v 互换，
   这个函数的语义不变：w 永远是「会被折的那个方向」上的高度。
   ⚠️ 球面镜 u = y、v = z，所以 sampleAt(h, 0) 与原来的 rayFromSample(h, 0) 完全等价。 */
  function sampleAt(w, vv) {
    const a = state.incidence * RAD;
    const dir = new THREE.Vector3(Math.cos(a), Math.sin(a), 0).normalize();
    const L = lens();
    // 让光线在 x = 0 处的高度正好是 w（入射段要提前把倾斜量补掉）
    const P0 = new THREE.Vector3(RAY_X0, RAY_X0 * Math.tan(a), 0)
      .addScaledVector(L.u, w).addScaledVector(L.v, vv);
    return traceRay(P0, dir, L);
  }

  // 按【物理坐标】(y, z) 取样：投影到 u/v 上再交给 sampleAt
  function rayFromSample(yi, zi) {
    const L = lens();
    return sampleAt(L.u.y * yi + L.u.z * zi, L.v.y * yi + L.v.z * zi);
  }

  function clearGroup(g) { while (g.children.length) g.remove(g.children[0]); }

  // 用一对关于主轴对称的光线（都在「主轴 × 弯曲方向」平面内）定出焦点。
  // 与「画了哪几条光线」无关 ⇒ 读数不会随显示模式跳变。
  // ⚠️ 必须沿 u 取样：柱面镜转 90° 后弯曲方向是 z，还按 y 取会取到两条【平行】光，求不出交点。
  function focusPair(h) {
    const L = lens(), u = L.u || CYL_AXIS_Y;
    const a = sampleAt(h, 0), b = sampleAt(-h, 0);
    if (!a || a.miss || !a.d2 || !b || b.miss || !b.d2) return null;
    return intersectXY({ p: a.P2, d: a.d2 }, { p: b.P2, d: b.d2 }, u);
  }

  /* 这个焦距下「还追得动」的最大入射高度。
     🔴 镜片边缘处两个球面几乎相交（凸透镜边缘厚只剩 ~0.1 cm）：贴着口径的光线会从
     第二面【背后】穿出去，求交返回 null（实测 f=6 时 h ≥ 3.0 就没了，f=12 时 h ≥ 4.4）。
     滑块停在 4.4 而实际只画得出 2.8 的光束 ⇒ 黄点还会退回近轴焦点，正是用户报的那个 bug。
     所以按焦距二分出上限，再把滑块 max 顶到那儿去 —— 界面不许你点一个画不出来的值。 */
  function maxTraceableRadius() {
    const ap = lens().aperture;
    if (focusPair(ap * 0.999)) return ap;
    let lo = 0.5, hi = ap;
    for (let i = 0; i < 26; i++) {
      const mid = (lo + hi) / 2;
      if (focusPair(mid)) lo = mid; else hi = mid;
    }
    return Math.floor(lo * 10) / 10;    // 保守到 0.1 cm
  }

  // 把光束半径滑块的上下限同步到当前透镜：改焦距/换镜片后必须重算
  // 🔴 上限的「设计上限」必须在模块初始化时抓一次存起来：滑块 max 会被自己改小，
  //    若每次都从 sl.max 读，焦距从 6 调回 20 时上限就再也涨不回去了。
  const BEAM_MAX_UI = +($('beamRadius').max || A_MAX);
  function syncBeamRange() {
    const sl = $('beamRadius');
    if (!sl) return;
    const ap = lens().aperture;
    // 🔴 向下取整：toFixed(1) 会把 3.77 写成 3.8，滑块就允许一个比镜片口径还大的光束
    const maxUi = Math.max(1.0, Math.floor(Math.min(BEAM_MAX_UI, ap, maxTraceableRadius()) * 10) / 10);
    sl.max = maxUi.toFixed(1);
    /* 🔴 实际光束半径 = min(用户想给的, 上限)。用户那份单独存着 —— 否则焦距滑到 6 cm
       （口径缩到 3.1 cm，光束被迫压到 2.9）再滑回 20 cm，光束就永远停在 2.9 了。 */
    state.beamRadius = clamp(state.beamWanted, +sl.min, maxUi);
    sl.value = state.beamRadius;
    if ($('beamValue')) $('beamValue').textContent = state.beamRadius.toFixed(1) + ' cm';
    // 单条光线的高度也不能超过镜片口径，否则追不到光线、画面上一条线都没有
    const sh = $('singleHeight');
    if (sh) {
      const lim = Math.max(1.0, ap * 0.95);
      sh.max = lim.toFixed(1); sh.min = (-lim).toFixed(1);
      state.singleHeight = clamp(state.singleHeight, -lim, lim);
      sh.value = state.singleHeight;
      if ($('singleValue')) $('singleValue').textContent = state.singleHeight.toFixed(1) + ' cm';
    }
  }

  // 像方主平面：一条平行于主轴、高度 h 的入射光线，与它出射后【反向延长】的交点所在的平面。
  // 这是主平面的原始定义，几何构造出来 —— 焦距正是从主平面量到焦点的距离。
  // （本页镜片有厚度，主平面落在镜片内部，所以「从透镜中心量起的焦点距离」会比 f 略大；
  //   判据要用「实测焦点 − 主平面」，而不是「实测焦点 − 透镜中心」。）
  function principalH(h) {
    const L = lens(), u = L.u || CYL_AXIS_Y;
    const r = sampleAt(h, 0);
    if (!r || r.miss || !r.d2) return null;
    // 入射光线（整条直线）与出射光线的反向延长线的交点，x 即主平面位置
    const p = intersectXY({ p: r.P0, d: r.dir }, { p: r.P2, d: r.d2.clone().negate() }, u);
    return p ? p.x : null;
  }

  function addSeg(group, p1, p2, material) {
    const g = new THREE.BufferGeometry().setFromPoints([p1, p2]);
    const line = new THREE.Line(g, material);
    if (material.isLineDashedMaterial) line.computeLineDistances();
    group.add(line);
    return line;
  }

  /* ================= 体积光柱 =================
     多层同轴壳叠加（加法混合）⇒ 中间自然烧成一条白芯，边缘是冷暖两色。
     入射段暖白、出射段冷白 —— 两层在镜面处接上，交汇的地方就是白得最亮的那一段。
     层数给到 5 层是为了把「色带」磨平：三层时相邻壳的半径差太大，侧看能数出圆环台阶。
     调亮/调淡只改下面两张表的 op（整体再乘 BEAM_LEVEL 那一档）。 */
  const BEAM_IN = [                       // 入射段（还没被透镜折过）
    { k: 1.00, color: '#ffc98a', op: 0.062 },
    { k: 0.82, color: '#ffdcb4', op: 0.068 },
    { k: 0.62, color: '#ffeed8', op: 0.078 },
    { k: 0.42, color: '#ffffff', op: 0.094 },
    { k: 0.22, color: '#ffffff', op: 0.118 }
  ];
  const BEAM_OUT = [                      // 出射段（折射之后）
    { k: 1.00, color: '#6fd8f2', op: 0.062 },
    { k: 0.82, color: '#9ae6f8', op: 0.068 },
    { k: 0.62, color: '#cdf3ff', op: 0.080 },
    { k: 0.42, color: '#ffffff', op: 0.098 },
    { k: 0.22, color: '#ffffff', op: 0.124 }
  ];
  const BEAM_LEVEL = { soft: 0.55, full: 1.0 };
  /* 凹透镜入射侧的「虚光锥」：出射光的反向延长线看起来在那里会聚。
     它和【真实的入射光柱】占同一块空间，所以必须① 染成紫调（和 all 模式里的紫虚线、
     紫点同一套语言）② 压到一半以下 —— 否则学生会把「虚的」看成「光真的在那里会聚」。 */
  const BEAM_VIRT = [
    { k: 1.00, color: '#8f7ae0', op: 0.040 },
    { k: 0.62, color: '#b8a4ff', op: 0.048 },
    { k: 0.30, color: '#e6dcff', op: 0.060 }
  ];

  /* 会聚点上的光晕（加法 sprite）。
     🔴 中心必须是【全透明】的环，不能是一坨实心白：实心白在加法混合下会把黄点整个
     冲成白色 —— 用户要的正是「一眼看到光柱汇聚到那个黄点」，点被糊掉就白改了。
     透明芯的半径 0.13 × (5.0/2) ≈ 0.33 cm，比黄点半径 0.42 cm 略小，亮环正好套在点外面。 */
  const glowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0.00, 'rgba(255,255,255,0)');
    gr.addColorStop(0.13, 'rgba(255,255,255,0.05)');
    gr.addColorStop(0.22, 'rgba(255,255,255,0.80)');
    gr.addColorStop(0.34, 'rgba(206,242,255,0.42)');
    gr.addColorStop(0.55, 'rgba(96,200,236,0.16)');
    gr.addColorStop(1.00, 'rgba(12,60,96,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();

  function beamShell(geo, hex, op, x, y, rz) {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color: hex, transparent: true, opacity: op, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide
    }));
    m.position.set(x, y, 0);
    m.rotation.z = rz;
    beamGroup.add(m);
    return m;
  }

  /* 两点之间的一根细光管（半径 r）。柱面镜的光柱不是回转体，
     圆锥壳套不上去，只能用「很多条真实追迹的细管」拼出来 —— 好处是每一根都真的
     按 Snell 折过，形状天然正确，不会出现「画得对、算得不对」的假象。 */
  function beamTube(p1, p2, r, hex, op, seg = 10) {
    const d = p2.clone().sub(p1);
    const len = d.length();
    if (!(len > 1e-6)) return null;
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg, 1, true),
      new THREE.MeshBasicMaterial({
        color: hex, transparent: true, opacity: op, depthWrite: false,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide
      }));
    m.position.copy(p1).addScaledVector(d, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    beamGroup.add(m);
    return m;
  }

  /* 柱面镜的出射光柱：一个「矩形截面」的扫掠体。
     🔴 为什么不是圆锥/圆柱壳：柱面镜的会聚永远是「一维收、另一维不收」。
        取两条边界光线（沿【弯曲方向】±Rb，都在「主轴 × 弯曲方向」平面内）真实追迹，
        得到两条折线；任一截面都是「弯曲方向夹在这两条折线之间、柱轴方向从 −halfW 到 +halfW」
        的矩形。沿 x 把这一族矩形连起来，就是一根真正的光柱 —— 在焦线处它自然压扁成一条线
        （矩形退化成沿柱轴的线段），过了焦线再张开。全程没有一处是照着公式画的。
     🔴 镜片转 90° 后 u、v 互换，这里靠 uAx/vAx 自动跟着转，不用另写一套。 */
  function cylBeamShell(Rb, halfW, xEnd, hex, op) {
    const L = lens();
    const uAx = L.u || CYL_AXIS_Y, vAx = L.v || CYL_AXIS_Z;
    const A = sampleAt(Rb, 0), B = sampleAt(-Rb, 0);
    if (!A || A.miss || !A.d2 || !B || B.miss || !B.d2) return null;
    if (Math.abs(A.d2.x) < 1e-9 || Math.abs(B.d2.x) < 1e-9) return null;
    const wA = (x) => A.P2.dot(uAx) + A.d2.dot(uAx) * (x - A.P2.x) / A.d2.x;
    const wB = (x) => B.P2.dot(uAx) + B.d2.dot(uAx) * (x - B.P2.x) / B.d2.x;
    const P = (x, w, vv) => new THREE.Vector3(x, 0, 0).addScaledVector(uAx, w).addScaledVector(vAx, vv);
    const x0 = Math.max(A.P2.x, B.P2.x) - 0.02;
    const NX = 48;
    const verts = [], idx = [];
    for (let i = 0; i <= NX; i++) {
      const x = x0 + (xEnd - x0) * i / NX;
      const wa = wA(x), wb = wB(x);
      for (const [w, vv] of [[wa, halfW], [wa, -halfW], [wb, -halfW], [wb, halfW]]) {
        const p = P(x, w, vv);
        verts.push(p.x, p.y, p.z);
      }
    }
    for (let i = 0; i < NX; i++) {
      for (let k = 0; k < 4; k++) {
        const n0 = i * 4 + k, n1 = i * 4 + (k + 1) % 4;
        idx.push(n0, n0 + 4, n1, n1, n0 + 4, n1 + 4);
      }
    }
    /* 不做端面封口：光柱在画面右缘是【散开消失在空气里】的，
       封一个盖子立刻会变成「一个玻璃盒子」—— 之前就踩过这个坑。 */

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
      color: hex, transparent: true, opacity: op, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide
    }));
    beamGroup.add(m);
    return m;
  }

  /* 柱面镜的光柱：入射段是一个圆柱（和球面镜一样），出射段是矩形截面的扫掠体。 */
  function buildBeamCyl(level) {
    const mul = BEAM_LEVEL[level] || 1;
    const Rb = state.beamRadius;
    const L = lens();
    const a2 = state.incidence * RAD, tanA = Math.tan(a2);
    const zH = Math.min(L.zHalf, Rb);
    const f = drawn.focus;
    drawn.beam = null;

    // ① 入射圆柱
    const len = Math.abs(RAY_X0), midX = RAY_X0 / 2;
    for (const s of BEAM_IN) {
      beamShell(new THREE.CylinderGeometry(Rb * s.k, Rb * s.k, len, 48, 1, true),
        s.color, s.op * mul, midX, midX * tanA, a2 - Math.PI / 2);
    }

    /* ② 出射光柱：几层同轴的矩形壳。
       🔴 只叠 3 层（球面镜那边是 5 层）。柱面的壳是【平面围成的方管】，
          叠到 5 层时每层的侧面都互相可见，加法混合后会糊成一个「玻璃箱子」，
          完全没有光的样子。3 层刚好既有体积感、又不至于结壳。
       凹柱面时把长度收一收：光柱是按 y 线性张开的，放满 31 cm 会摊成一块大板。 */
    const xEnd = isConvexLens() ? RAY_X1 : Math.min(RAY_X1, 0.8 + 2.0 * Math.abs(L.fTheory));
    for (const s of [BEAM_OUT[0], BEAM_OUT[2], BEAM_OUT[4]]) {
      cylBeamShell(Rb * s.k, zH * s.k, xEnd, s.color, s.op * mul * 1.5);
    }

    if (!f) return;
    // ③ 焦线：出射光在弯曲方向收成一点、柱轴方向原样铺开 ⇒ 一条沿【柱轴】的亮线
    const vAx = L.v || CYL_AXIS_Z;
    const zs = zH;
    const lineOn = Math.abs(f.x) < 60;
    if (lineOn) {
      const C = new THREE.Vector3(f.x, f.y, f.z || 0);
      const p1 = C.clone().addScaledVector(vAx, -zs), p2 = C.clone().addScaledVector(vAx, zs);
      beamTube(p1, p2, 0.16, '#ffd884', 0.55 * mul, 8);
      beamTube(p1, p2, 0.06, '#ffffff', 0.75 * mul, 6);
      for (const k of [-zs, 0, zs]) {
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({
          map: glowTex, transparent: true, depthWrite: false, depthTest: false,
          blending: THREE.AdditiveBlending, opacity: (level === 'full' ? 0.9 : 0.5),
          color: '#fff1c9'
        }));
        sp.scale.set(3.4, 3.4, 1);
        sp.position.copy(C).addScaledVector(vAx, k);
        beamGroup.add(sp);
      }
    }
    drawn.beam = {
      apex: [f.x, f.y, 0], base: [0, 0, 0], r: Rb,
      kind: isConvexLens() ? 'cyl-line' : 'cyl-line-virtual',
      line: [-zs, zs], level
    };
  }

  function buildBeam(level) {
    const mul = BEAM_LEVEL[level] || 1;
    const Rb = state.beamRadius;
    const a = state.incidence * RAD, tanA = Math.tan(a);
    const isConvex = isConvexLens();
    const f = drawn.focus;
    const SEG = 48;
    drawn.beam = null;

    if (isCylLens()) { buildBeamCyl(level); return; }

    // ① 入射圆柱：轴沿 (cos a, sin a, 0)，中心线 y = x·tan a，从 RAY_X0 到镜面
    const len = Math.abs(RAY_X0), midX = RAY_X0 / 2;
    for (const s of BEAM_IN) {
      beamShell(new THREE.CylinderGeometry(Rb * s.k, Rb * s.k, len, SEG, 1, true),
        s.color, s.op * mul, midX, midX * tanA, a - Math.PI / 2);
    }
    if (!f) return;

    if (isConvex) {
      const dx = f.x, dy = f.y, hh = Math.hypot(dx, dy);
      if (!(hh > 2)) return;
      // ② 会聚光锥：底面落在镜面处（半径 Rb），锥尖正好钉在黄点上
      for (const s of BEAM_OUT) {
        beamShell(new THREE.ConeGeometry(Rb * s.k, hh, SEG, 1, true),
          s.color, s.op * mul, dx / 2, dy / 2, Math.atan2(dy, dx) - Math.PI / 2);
      }
      // ③ 过了焦点之后重新张开 —— 光锥变回发散光锥（用户要的「汇聚之后再散开」）
      const Ld = Math.min(RAY_X1 - dx, 3.5 * hh);
      if (Ld > 1) {
        const rEnd = Rb * Ld / hh;
        for (const s of BEAM_OUT) {
          beamShell(new THREE.CylinderGeometry(rEnd * s.k, 1e-3, Ld, SEG, 1, true),
            s.color, s.op * mul * 0.8, dx + Ld / 2, dy + Ld / 2 * tanA, a - Math.PI / 2);
        }
      }
      drawn.beam = { apex: [dx, dy, 0], base: [0, 0, 0], r: Rb, rEnd: Rb * Ld / hh, kind: 'converge', level };
    } else {
      // 凹透镜：出射光向右张开（截锥），入射侧再补一个「反向延长线看起来会聚」的虚光锥
      const L = Math.min(RAY_X1, 2.4 * Math.abs(lens().fTheory));
      const rEnd = Rb * (1 + L / Math.abs(lens().fTheory));
      for (const s of BEAM_OUT) {
        beamShell(new THREE.CylinderGeometry(rEnd * s.k, Rb * s.k, L, SEG, 1, true),
          s.color, s.op * mul, L / 2, L / 2 * tanA, a - Math.PI / 2);
      }
      const hh = Math.hypot(f.x, f.y);
      if (hh > 2) {
        for (const s of BEAM_VIRT) {
          beamShell(new THREE.ConeGeometry(Rb * s.k, hh, SEG, 1, true),
            s.color, s.op * mul, f.x / 2, f.y / 2, Math.atan2(f.y, f.x) - Math.PI / 2);
        }
      }
      drawn.beam = { apex: [f.x, f.y, 0], base: [0, 0, 0], r: Rb, rEnd, kind: 'diverge', level };
    }

    // ④ 会聚点上的光晕
    if (Math.abs(f.x) < 60) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, transparent: true, depthWrite: false, depthTest: false,
        blending: THREE.AdditiveBlending,
        opacity: (level === 'full' ? 0.95 : 0.5) * (isConvex ? 1 : 0.72),
        color: isConvex ? '#ffffff' : '#d9c8ff'
      }));
      sp.scale.set(5.0, 5.0, 1);
      sp.position.set(f.x, f.y, f.z);
      beamGroup.add(sp);
      drawn.beam.glow = [f.x, f.y, f.z];
    }
  }

  function rebuildRays() {
    const L = lens();
    const beamOnly = state.rayMode === 'beam';   // 「只看光柱」档：一条光线都不画
    const parallelOn = state.parallelOn !== false;   // 关掉平行光：只留激光笔
    clearGroup(rayGroup);
    clearGroup(beamGroup);
    drawn.rays = [];
    drawn.axis = [[-27, 0, 0], [32, 0, 0]];

    // 选要追迹的光线
    let samples;
    // 成像演示时平行光让位：画面里只留「一个物点发出来的一族光线」
    if (!parallelOn || beamOnly || state.showImage) {
      // 「只看光柱」：画面上只剩体积光柱本身。焦点照算（不依赖画了哪几条）。
      samples = [];
    } else if (state.rayMode === 'special') {
      // 三条特殊光线：平行主轴（过 +h）、过光心、过焦点入射
      const h = Math.max(1.6, state.beamRadius * .62);
      samples = [{ y: h, z: 0, r: h, tag: 'parallel' },
                 { y: 0, z: 0, r: 0, tag: 'center' },
                 { y: -h, z: 0, r: h, tag: 'focal' }];
    } else if (state.rayMode === 'single') {
      const h = state.singleHeight;
      samples = [{ y: h, z: 0, r: Math.abs(h), tag: 'single' }];
    } else {
      samples = beamSamples();
    }

    const traced = [];
    for (const s of samples) {
      let r;
      if (s.tag === 'focal') {
        // 过焦点的光线：从 F 点指向镜面 (0, y)
        const F = new THREE.Vector3(-L.fTheory, 0, 0);
        const aim = new THREE.Vector3(0, s.y, 0);
        const dir = aim.clone().sub(F).normalize();
        const t = (RAY_X0 - F.x) / dir.x;
        const P0 = F.clone().addScaledVector(dir, t);
        r = traceRay(P0, dir, L);
      } else {
        r = rayFromSample(s.y, s.z);
      }
      if (!r || r.miss || !r.d2) continue;
      traced.push({ s, r });
    }

    /* ---- 两个焦点，各算各的（互不引用） ----
       ① 近轴焦点 hNear：焦距 f 的定义点。取样高度随焦距缩放（h/f 恒定）
          ⇒ 球差的相对量恒定，实测焦距在全焦距段同样准。读数「实测焦距」用它。
       ② 会聚点 hOuter：当前模式下【最外侧那一对对称光线】的交点 —— 也就是眼睛看到的
          那个收束点。黄点、光锥顶点、虚焦点都用它。 */
    const hNear = Math.min(L.aperture * NEAR_AXIS, state.beamRadius * 0.92, 0.055 * Math.abs(state.f));
    const fNear = focusPair(hNear);
    drawn.paraxialFocus = fNear ? { x: fNear.x, y: fNear.y, z: 0 } : null;

    // 最外侧对称光线的高度：从【真的追出来的那几条】里取，而不是照抄滑块。
    // （「6 条」档只画一圈 r = 0.62·Rb；「单条」档只有一条；「只看光柱」档一条都没有。）
    let hOuter = 0;
    for (const t of traced) {
      if (t.s.tag === 'focal') continue;     // 「过焦点入射」那条不是平行光，不参与定焦点
      const rr = Math.abs(t.s.y);
      if (rr > hOuter) hOuter = rr;
    }
    if (beamOnly && parallelOn) hOuter = state.beamRadius;  // 只看光柱：光锥底面半径就是它
    if (!(hOuter > hNear + 0.05)) hOuter = hNear;
    const fOuter = focusPair(hOuter) || fNear;
    drawn.focus = fOuter ? { x: fOuter.x, y: fOuter.y, z: 0 } : null;
    drawn.edgeFocus = drawn.focus;                 // 记录表「边缘实测焦距」= 同一束光的最外沿
    drawn.hOuter = hOuter;

    // 主平面 + 「实测焦距」（从主平面量到【近轴】焦点 —— 与侧栏的焦距 f 同一定义）
    drawn.principal = principalH(hNear);
    drawn.measuredFocal = (drawn.paraxialFocus && drawn.principal !== null)
      ? (drawn.paraxialFocus.x - drawn.principal) : null;
    // 「焦点位置」读数：黄点（= 实际会聚点）在主光轴上的位置，从透镜中心量起
    drawn.focusPos = drawn.focus ? drawn.focus.x : null;

    const isConvex = isConvexLens(L);

    // 画光线（「只看光柱」这一档一条都不画 —— 画面上只剩体积光柱）
    drawn.virtualFocus = null;
    if (!isConvex && drawn.focus) drawn.virtualFocus = { x: drawn.focus.x, y: drawn.focus.y, z: 0 };
    if (!beamOnly && parallelOn) {
      for (const t of traced) {
        const { r, s } = t;
        const endX = RAY_X1;
        const k = Math.abs(r.d2.x) > 1e-9 ? (endX - r.P2.x) / r.d2.x : 24;
        const P3 = r.P2.clone().addScaledVector(r.d2, Math.max(k, 6));
        const op = state.rayMode === 'all' ? .95 : 1;
        matIn.opacity = op; matOut.opacity = op;
        addSeg(rayGroup, r.P0, r.P1, matIn);
        addSeg(rayGroup, r.P1, r.P2, matGlass);
        addSeg(rayGroup, r.P2, P3, matOut);
        drawn.rays.push({
          tag: s.tag || 'beam', r: s.r,
          in: [r.P0.toArray(), r.P1.toArray()],
          glass: [r.P1.toArray(), r.P2.toArray()],
          out: [r.P2.toArray(), P3.toArray()],
          dOut: r.d2.toArray()
        });
      }

      // 凹透镜的虚焦点：出射光的反向延长线交于入射侧，与出射光线的交点【同一点】
      // （直线求交与方向无关），所以直接取 drawn.focus。画不画由 showVirtual 决定。
      if (!isConvex && drawn.focus && state.showVirtual) {
        for (const t of traced) {
          const k = Math.abs(t.r.d2.x) > 1e-9 ? ((drawn.focus.x - 6) - t.r.P2.x) / (-t.r.d2.x) : 6;
          if (k > 0) {
            const Pv = t.r.P2.clone().addScaledVector(t.r.d2, -Math.min(k, 46));
            addSeg(rayGroup, t.r.P2, Pv, matVirt);
          }
        }
      }
    }

    /* ---- 体积光柱 ----
       'soft'：和光线一起看，一层淡淡的壳，帮眼睛把「一束光」和「一条线」分开。
       'full'：「只看光柱」的主角 —— 入射光柱 → 会聚光锥 → 过焦点后再张开成发散光锥。 */
    // 成像演示打开时让光柱让位：物点发的那一族光才是主角，两套光叠在一起谁都看不清
    const beamOn = parallelOn && !state.showImage &&
      ((state.showBeam && state.rayMode === 'all') || beamOnly);
    if (beamOn) buildBeam(beamOnly ? 'full' : 'soft');

    // 焦点标记（球面镜聚成一个点，柱面镜聚成一条线 —— 这个区别正是本页要讲的东西）
    clearGroup(focalGroup);
    dotA = dotB = labA = labB = null;
    drawn.focalLine = null;
    if (state.showFocal) {
      const f = drawn.focus;
      if (isCylLens(L)) {
        if (f && Math.abs(f.x) < 60) {
          const zH = Math.min(L.zHalf, state.beamRadius);
          const on = isConvex;
          const vAx = L.v || CYL_AXIS_Z;      // 焦线沿【柱轴】铺开：转 90° 后这条线跟着转
          const C = new THREE.Vector3(f.x, f.y, f.z || 0);
          const rod = mesh(new THREE.CylinderGeometry(.2, .2, 2 * zH, 14, 1, false),
            new THREE.MeshBasicMaterial({ color: on ? '#fbbf24' : '#a78bfa' }), focalGroup,
            C.x, C.y, C.z);
          rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vAx);
          for (const k of [-zH, zH]) {
            const e = C.clone().addScaledVector(vAx, k);
            mesh(new THREE.SphereGeometry(.34, 16, 12),
              new THREE.MeshBasicMaterial({ color: on ? '#ffd884' : '#c9b2ff' }), focalGroup, e.x, e.y, e.z);
          }
          labA = label(on ? '焦线' : '虚焦线 F′', on ? '#ffd884' : '#c9b2ff', 5.2);
          labA.position.set(C.x, C.y + 2.3, C.z);
          focalGroup.add(labA);
          drawn.focalLine = { x: C.x, y: C.y, z: C.z, dir: vAx.toArray(), z0: -zH, z1: zH, len: 2 * zH, virtual: !on };
        }
      } else if (f && Math.abs(f.x) < 60) {
        dotA = mesh(dotGeo, isConvex ? dotReal : dotVirt, focalGroup, f.x, f.y, f.z);
        const isV = !isConvex;
        labA = label(isV ? '虚焦点 F′' : '焦点 F', isV ? '#c9b2ff' : '#ffd884', 8.0);
        labA.position.set(f.x, f.y + 1.9, f.z);
        focalGroup.add(labA);
      }
      // 2F 参考点（只在正看时标，帮助理解 f 的含义）
      if (isConvex) {
        const x2 = 2 * lens().fTheory;
        const d2m = mesh(new THREE.SphereGeometry(.24, 16, 12), new THREE.MeshBasicMaterial({ color: '#7f9aab' }), focalGroup, x2, 0, 0);
        const l2 = label('2F', '#8fb3c6', 4.6);
        l2.position.set(x2, -1.7, 0);
        focalGroup.add(l2);
        void d2m;
      }
    }
    axisGroup.visible = state.showAxis;

    updateReadouts();
  }

  /* ================= 成像演示（物点 → 真实追迹 → 像） =================
     做法完全按物理来，一个近似公式都不用来「画」像：
     ① 物点 P0 向镜面口径内的采样点发射 7×5 条光线，每条都走两次 Snell 折射；
     ② 沿主轴扫一遍，找【所有出射光线在垂直于主轴的截面上分布最窄】的位置 —— 那就是像面；
     ③ 在像面上把落点画出来：球面镜收成一个点（倒立实像），
        圆柱形透镜只在 y 方向收、z 方向不收，落点被抹成沿镜轴的一条【线像】。
     像面位置、放大率、线像长度全部由追迹结果量出来，不是照 1/u+1/v=1/f 反推的。 */
  const imageGroup = new THREE.Group(); scene.add(imageGroup);
  const matObj = new THREE.MeshBasicMaterial({ color: '#ffb84d', toneMapped: false });
  const matImgReal = new THREE.MeshBasicMaterial({ color: '#7ff0ff', toneMapped: false });
  const matImgVirt = new THREE.MeshBasicMaterial({ color: '#c4b0ff', toneMapped: false });
  const matObjIn = new THREE.LineBasicMaterial({ color: '#ffcf8a', transparent: true, opacity: .42 });
  const matObjOut = new THREE.LineBasicMaterial({ color: '#7fe0f5', transparent: true, opacity: .55 });

  function buildImageDemo() {
    clearGroup(imageGroup);
    drawn.image = null;
    if (!state.showImage) return;
    const L = lens();
    const u = state.objectU, y0 = state.objectY;
    /* 物点沿【弯曲方向】偏离主轴 —— 只有这一维会成像。
       柱面镜转 90° 后弯曲方向变成 z，物点也跟着挪到 z 轴上，否则演示会「看起来没像」。 */
    const P0 = new THREE.Vector3(-u, 0, 0).addScaledVector(L.u || CYL_AXIS_Y, y0);

    // ① 从物点向镜面撒光线
    /* 🔴 只取【近轴】那一圈（口径的 55%），不铺满整个镜面。
       原因：本页镜片是 f/2 量级的厚透镜，边缘光线球差极大（f = 12 cm 时实测最佳像面
       比近轴像面近 7 cm 以上）。课本的成像作图与 1/u+1/v=1/f 讲的都是近轴光线，
       演示若把边缘光线也混进来，量出的像距会跟公式对不上，学生反而更糊涂。
       采样仍全部走真实追迹 —— 只是【选的这几条】是近轴的，不是拿公式画的。 */
    const rays = [];
    const NY = 7, NZ = 5, SAMP = 0.38;
    for (let i = 0; i < NY; i++) {
      const fy = NY === 1 ? 0 : (i / (NY - 1)) * 2 - 1;
      for (let j = 0; j < NZ; j++) {
        const fz = NZ === 1 ? 0 : (j / (NZ - 1)) * 2 - 1;
        let ym = fy * SAMP * L.aperture, zm = fz * SAMP * L.zHalf;
        // 球面是圆口径：把网格点沿径向压进圆内（不是丢掉），两边采样点数才一一对应
        if (L.shape !== 'cyl') {
          const r0 = Math.hypot(ym, zm);
          const lim = SAMP * L.aperture;
          if (r0 > lim) { const k = lim / r0; ym *= k; zm *= k; }
        }
        // 采样点铺在「弯曲方向 × 柱轴方向」上（球面镜时就是 y × z）
        const M = new THREE.Vector3(0, 0, 0)
          .addScaledVector(L.u || CYL_AXIS_Y, ym).addScaledVector(L.v || CYL_AXIS_Z, zm);
        const r = traceRay(P0, M.clone().sub(P0).normalize(), L);
        if (r && !r.miss && r.d2 && Math.abs(r.d2.x) > 1e-6) rays.push(r);
      }
    }
    if (rays.length < 3) { setImageResult('这个位置发出的光没能打到镜面。'); return; }

    /* 坐标约定：wAx = 弯曲方向（光只在这一维被折），pAx = 柱轴方向（光沿它平移不变）。
       球面镜 / 没转的柱面镜：wAx = y、pAx = z，于是下面每个式子都退回原来的写法。 */
    const wAx = L.u || CYL_AXIS_Y, pAx = L.v || CYL_AXIS_Z;
    const yAt = (r, x) => r.P2.y + r.d2.y * (x - r.P2.x) / r.d2.x;
    const zAt = (r, x) => r.P2.z + r.d2.z * (x - r.P2.x) / r.d2.x;
    const wAt = (r, x) => r.P2.dot(wAx) + r.d2.dot(wAx) * (x - r.P2.x) / r.d2.x;
    const pAt = (r, x) => r.P2.dot(pAx) + r.d2.dot(pAx) * (x - r.P2.x) / r.d2.x;
    // 「最细的截面」按【弯曲方向】度量：柱面镜只在这个方向成像，另一个方向本来就不收
    const spreadAt = (x) => {
      let mn = Infinity, mx = -Infinity;
      for (const r of rays) { const w = wAt(r, x); if (!Number.isFinite(w)) continue; if (w < mn) mn = w; if (w > mx) mx = w; }
      return mx - mn;
    };

    // ② 找最细的截面 = 像面（粗扫 + 精扫；凹面镜的虚像会落在负 x 一侧，所以两侧都扫）
    let bestX = null, bestS = Infinity;
    for (let x = -44; x <= 44; x += 0.4) {
      if (Math.abs(x) < 0.6) continue;                 // 镜片所在的那一层不参与
      const s = spreadAt(x);
      if (s < bestS) { bestS = s; bestX = x; }
    }
    if (bestX === null) { setImageResult('光线没有会聚的截面。'); return; }
    for (let k = -25; k <= 25; k++) {
      const x = bestX + k * 0.016;
      if (Math.abs(x) < 0.6) continue;
      const s = spreadAt(x);
      if (s < bestS) { bestS = s; bestX = x; }
    }
    const v = bestX;
    const outOfView = Math.abs(v) > 45;

    // ③ 像面上的落点
    const pos = [];
    let pmin = Infinity, pmax = -Infinity, wsum = 0, cnt = 0, psum = 0;
    for (const r of rays) {
      const y = yAt(r, v), z = zAt(r, v);
      if (!Number.isFinite(y) || !Number.isFinite(z)) continue;
      const w = wAt(r, v), p = pAt(r, v);
      pos.push(v, y, z);
      wsum += w; psum += p; cnt++;
      if (p < pmin) pmin = p;
      if (p > pmax) pmax = p;
    }
    // pSpan = 沿柱轴的摊开量：柱面镜「摊成一条线」就是它；球面镜会收到 0 附近
    const zSpan = pmax - pmin, wMean = wsum / cnt, pMean = psum / cnt;
    const wSpan = bestS;                      // 弯曲方向上的残余宽度（像「细不细」）
    const C = new THREE.Vector3(v, 0, 0).addScaledVector(wAx, wMean).addScaledVector(pAx, pMean);
    const virtual = v < -0.2;
    const matImg = virtual ? matImgVirt : matImgReal;

    // ④ 画物点、光线、像
    const dot = mesh(new THREE.SphereGeometry(.30, 18, 14), matObj, imageGroup, P0.x, P0.y, P0.z);
    void dot;
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color: '#ffd9a0', transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, opacity: .85
    }));
    glow.scale.set(3.4, 3.4, 1); glow.position.copy(P0); imageGroup.add(glow);
    const labO = label('物点', '#ffcf8a', 4.6);
    labO.position.set(P0.x, P0.y + 1.3, P0.z); imageGroup.add(labO);

    for (const r of rays) {
      addSeg(imageGroup, P0, r.P1, matObjIn);
      const P = new THREE.Vector3(v, yAt(r, v), zAt(r, v));
      if (Number.isFinite(P.y) && Number.isFinite(P.z)) addSeg(imageGroup, r.P2, P, matObjOut);
    }

    if (pos.length >= 3) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const pts = new THREE.Points(g, new THREE.PointsMaterial({
        color: virtual ? '#c4b0ff' : '#aef7ff', size: .34, sizeAttenuation: true,
        transparent: true, opacity: .95, depthWrite: false, blending: THREE.AdditiveBlending
      }));
      imageGroup.add(pts);
    }

    /* 像本身：沿【柱轴】摊开就是一条线像，收得住就是一个点像。
       线像的方向永远垂直于弯曲方向 —— 柱面镜转 90°，这条线也跟着转 90°。 */
    const lineLike = zSpan > 0.45;
    const endP = (s) => C.clone().addScaledVector(pAx, s * zSpan / 2);
    if (lineLike) {
      const p1 = endP(-1), p2 = endP(1);
      const rod = mesh(new THREE.CylinderGeometry(.19, .19, Math.max(.2, p2.distanceTo(p1)), 14, 1, false), matImg, imageGroup);
      rod.position.copy(p1).add(p2).multiplyScalar(.5);
      rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p2.clone().sub(p1).normalize());
      // 亮芯：一条细白线压在杆上，远看也是一条「发光的线」
      const core = mesh(new THREE.CylinderGeometry(.06, .06, Math.max(.2, p2.distanceTo(p1)), 8, 1, false),
        new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), imageGroup);
      core.position.copy(rod.position); core.quaternion.copy(rod.quaternion);
    } else {
      mesh(new THREE.SphereGeometry(.26, 18, 14), matImg, imageGroup, C.x, C.y, C.z);
    }
    // 像上的光晕：像距很远时（f 大、物距不够）像在画面边上，只靠细线根本看不见
    for (const s of (lineLike ? [-1, 0, 1] : [0])) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, color: virtual ? '#c4b0ff' : '#d8fbff', transparent: true,
        depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, opacity: .8
      }));
      sp.scale.set(lineLike ? 2.2 : 3.0, lineLike ? 2.2 : 3.0, 1);
      sp.position.copy(endP(s));
      imageGroup.add(sp);
    }
    const labI = label(virtual ? '虚像' : (lineLike ? '线像' : '实像'), virtual ? '#c4b0ff' : '#aef7ff', 5.0);
    const labAt = lineLike ? endP(1) : C.clone();
    labI.position.set(labAt.x, labAt.y + 1.5, labAt.z);
    imageGroup.add(labI);

    /* 像面：只留一个很淡的十字记号（原来画整块方框，像一扇门挡在光路上） */
    const tick = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints([
        C.clone().add(new THREE.Vector3(0, -1.1, 0)), C.clone().add(new THREE.Vector3(0, 1.1, 0)),
        C.clone().add(new THREE.Vector3(0, 0, -1.1)), C.clone().add(new THREE.Vector3(0, 0, 1.1))
      ]),
      new THREE.LineBasicMaterial({ color: virtual ? '#a78bfa' : '#7dd3fc', transparent: true, opacity: .5 })
    );
    imageGroup.add(tick);

    const m = Math.abs(v / u);
    const axisName = (pAx === CYL_AXIS_Y) ? 'y' : 'z';
    drawn.image = {
      u, y0, v, m, zSpan, wSpan, ySpan: bestS, lineLike, virtual,
      rot: L.rot || 0, axis: axisName,
      rays: rays.length, outOfView
    };
    setImageResult(
      ' ｜ 测得像距 v = ' + v.toFixed(2) + ' cm，横向放大率 |m| = ' + m.toFixed(2) +
      (L.shape === 'cyl'
        ? '，像面在柱轴（' + axisName + '）方向的宽度 ' + zSpan.toFixed(2) + ' cm、在弯曲方向的残余宽度 ' + wSpan.toFixed(2) + ' cm'
        : '，像面宽度 ' + zSpan.toFixed(2) + ' cm') +
      (lineLike ? '（摊成一条线）' : '（收成一个点）') + '。'
    );
  }

  function setImageResult(html) {
    const el = $('imageResult');
    if (el) el.innerHTML = html;
  }

  /* ================= 激光笔 =================
     一支激光笔 = 一个出光口位置 (x, y) + 一个出射方向 angle + 一个颜色 + 开关。
     光线照样走【真实追迹】：打到镜面就按 Snell 定律折射两次，没打到就直着穿过去。
     方向可以是任意角度（从右往左也行）⇒ 「光路可逆」不是画出来的，是算出来的。 */
  const LASER_COLORS = ['#ff4d4d', '#35f28c', '#4da6ff', '#ffe04d', '#ff6be8', '#f8fafc'];
  const LASER_BOX = { x0: -29, x1: 33, y0: -5.6, y1: 8.5 };   // 出光口可摆放的范围（cm）
  const LASER_CLEAR = 2.6;                                     // 不许把激光笔塞进镜片里
  const laserModelGroup = new THREE.Group(); scene.add(laserModelGroup);
  const laserBeamGroup = new THREE.Group(); scene.add(laserBeamGroup);
  const Y_AXIS = new THREE.Vector3(0, 1, 0);
  const raycaster = new THREE.Raycaster();
  const pickNdc = new THREE.Vector2();
  const matProxy = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
  const matLaserBody = mat('#232c36', .55, .45);
  const matLaserNozzle = mat('#c9d3da', .7, .25);
  const matLaserSel = new THREE.MeshBasicMaterial({ color: '#22d3ee', transparent: true, opacity: .9, toneMapped: false });

  const laserById = (id) => state.lasers.find((l) => l.id === id) || null;
  const aimDeg = (x, y, tx, ty) => Math.atan2(ty - y, tx - x) / RAD;

  function clampLaser(l) {
    l.x = clamp(l.x, LASER_BOX.x0, LASER_BOX.x1);
    l.y = clamp(l.y, LASER_BOX.y0, LASER_BOX.y1);
    if (Math.abs(l.x) < LASER_CLEAR) l.x = (l.x >= 0 ? 1 : -1) * LASER_CLEAR;
    l.angle = ((l.angle + 180) % 360 + 360) % 360 - 180;
    if (l.angle === -180) l.angle = 180;
    return l;
  }

  // 沿 x 轴的圆柱 / 圆台：cx 是圆柱中心，radiusTop 那一端朝 +x
  function cylX(rTop, rBot, len, cx, material, parent) {
    const o = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, len, 24), material);
    o.rotation.z = -Math.PI / 2;
    o.position.set(cx, 0, 0);
    parent.add(o);
    return o;
  }

  function disposeLaserModel(l) {
    if (!l.model) return;
    laserModelGroup.remove(l.model);
    const shared = new Set([matProxy, matLaserSel, matLaserBody, matLaserNozzle]);
    l.model.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const m = o.material;
      if (m && !shared.has(m)) {
        if (m.isSpriteMaterial && m.map && m.map !== glowTex) m.map.dispose();
        m.dispose();
      }
    });
    l.model = null;
  }

  function buildLaserModel(l) {
    disposeLaserModel(l);
    const g = new THREE.Group();
    const col = new THREE.Color(l.color);
    const mBand = new THREE.MeshBasicMaterial({ color: col, toneMapped: false });
    // 光束核心也走透明通道 + 高 renderOrder：画在体积光柱【之后】，颜色才不会被白光冲淡
    const mCore = new THREE.MeshBasicMaterial({ color: col, transparent: true, toneMapped: false });
    const mGlow = new THREE.MeshBasicMaterial({
      color: col, transparent: true, opacity: .32, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false
    });
    const mGlass = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: .55, depthWrite: false, toneMapped: false });
    const mDash = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: .7, depthWrite: false, toneMapped: false });
    l.mats = { band: mBand, core: mCore, glow: mGlow, glass: mGlass, dash: mDash };

    // 笔身：出光口在局部原点，光朝 +x 射出去
    cylX(.62, .62, 4.0, -2.5, matLaserBody, g);
    cylX(.5, .5, .3, -4.65, matLaserNozzle, g);
    cylX(.66, .66, .4, -1.35, mBand, g);
    cylX(.3, .62, .5, -.25, matLaserNozzle, g);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(.26, 16, 12), mBand);
    tip.position.set(.02, 0, 0); g.add(tip);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color: col, transparent: true, depthWrite: false, depthTest: false,
      blending: THREE.AdditiveBlending, opacity: .95
    }));
    halo.scale.set(2.8, 2.8, 1); halo.position.set(.15, 0, 0); g.add(halo);
    // 瞄准环 + 指向箭头：激光关着时也看得出它朝哪边（拖这个环可以转方向）
    const ring = new THREE.Mesh(new THREE.TorusGeometry(.95, .05, 10, 40), mGlow);
    ring.rotation.y = Math.PI / 2; g.add(ring);
    cylX(.05, .05, 1.1, 1.15, mGlow, g);
    cylX(0, .2, .42, 1.9, mGlow, g);
    // 选中框
    const sel = new THREE.Mesh(new THREE.TorusGeometry(1.3, .05, 10, 40), matLaserSel);
    sel.rotation.y = Math.PI / 2; sel.position.set(-2.5, 0, 0); sel.visible = false; g.add(sel);
    // 拾取代理（看不见，但点得中 —— 笔身太小，不加代理很难点）
    const pBody = new THREE.Mesh(new THREE.BoxGeometry(5.4, 2.0, 2.0), matProxy);
    pBody.position.set(-2.6, 0, 0); pBody.userData = { laserId: l.id, part: 'body' }; g.add(pBody);
    const pAim = new THREE.Mesh(new THREE.SphereGeometry(1.2, 12, 10), matProxy);
    pAim.position.set(1.1, 0, 0); pAim.userData = { laserId: l.id, part: 'aim' }; g.add(pAim);
    const tag = label('激光' + l.id, l.color, 5.2);
    tag.position.set(-2.6, 1.55, 0); g.add(tag);

    g.scale.setScalar(1.25);          // 笔身放大一点，好点也好认
    l.parts = { tip, halo, sel };
    l.model = g;
    laserModelGroup.add(g);
    syncLaserModel(l);
  }

  function syncLaserModel(l) {
    if (!l.model) return;
    l.model.position.set(l.x, l.y, 0);
    l.model.rotation.z = l.angle * RAD;
    const on = !!l.on;
    l.parts.halo.visible = on;
    l.parts.tip.scale.setScalar(on ? 1.25 : .8);
    l.parts.sel.visible = state.selectedLaser === l.id;
  }

  // 光线出画框的位置：沿方向走多远会碰到场景边界
  function clipT(P, d) {
    let t = Infinity;
    if (d.x > 1e-9) t = Math.min(t, (LASER_BOX.x1 + 1.5 - P.x) / d.x);
    if (d.x < -1e-9) t = Math.min(t, (LASER_BOX.x0 - 1.5 - P.x) / d.x);
    if (d.y > 1e-9) t = Math.min(t, (LASER_BOX.y1 + 1.0 - P.y) / d.y);
    if (d.y < -1e-9) t = Math.min(t, (LASER_BOX.y0 - 0.2 - P.y) / d.y);
    return Number.isFinite(t) && t > 0 ? t : 0;
  }

  function traceLaser(l) {
    const a = l.angle * RAD;
    const dir = new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
    const P0 = new THREE.Vector3(l.x, l.y, 0);
    const r = traceRayDir(P0, dir, lens());
    if (!r.hit) {
      const P3 = P0.clone().addScaledVector(dir, clipT(P0, dir));
      return { hit: false, P0, dir, P1: r.P1 || null, blocked: !!r.blocked, P3, outDeg: l.angle };
    }
    const P3 = r.P2.clone().addScaledVector(r.d2, clipT(r.P2, r.d2));
    return {
      hit: true, P0, dir, P1: r.P1, P2: r.P2, d1: r.d1, d2: r.d2, P3,
      outDeg: Math.atan2(r.d2.y, r.d2.x) / RAD
    };
  }

  function laserBeamSeg(p1, p2, core, glow, k = 1) {
    const len = p1.distanceTo(p2);
    if (!(len > 1e-3)) return;
    const d = p2.clone().sub(p1).multiplyScalar(1 / len);
    for (const [r, m] of [[.11 * k, core], [.3 * k, glow]]) {
      if (!m) continue;
      const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 10, 1, true), m);
      o.position.copy(p1).add(p2).multiplyScalar(.5);
      o.quaternion.setFromUnitVectors(Y_AXIS, d);
      o.renderOrder = 10;                       // 画在体积光柱之后，颜色不被冲淡
      laserBeamGroup.add(o);
    }
  }

  // 虚线（反向延长线）：一段一段的小圆柱，比 1px 的线看得清
  function laserDashSeg(p1, p2, m) {
    const len = p1.distanceTo(p2);
    if (!(len > 0.5)) return;
    const d = p2.clone().sub(p1).multiplyScalar(1 / len);
    for (let s = 0; s < len; s += 1.25) {
      const a = p1.clone().addScaledVector(d, s);
      const b = p1.clone().addScaledVector(d, Math.min(len, s + .7));
      const o = new THREE.Mesh(new THREE.CylinderGeometry(.055, .055, a.distanceTo(b), 6, 1, true), m);
      o.position.copy(a).add(b).multiplyScalar(.5);
      o.quaternion.setFromUnitVectors(Y_AXIS, d);
      o.renderOrder = 10;                       // 画在体积光柱之后，颜色不被冲淡
      laserBeamGroup.add(o);
    }
  }

  function buildLaserBeams() {
    while (laserBeamGroup.children.length) {
      const c = laserBeamGroup.children[0];
      laserBeamGroup.remove(c);
      if (c.geometry) c.geometry.dispose();
    }
    for (const l of state.lasers) {
      l.trace = l.on ? traceLaser(l) : null;
      syncLaserModel(l);
      if (!l.trace) continue;
      const t = l.trace;
      if (!t.hit) {
        // 没打到镜片：直着穿过去；被镜面挡住（极少见）就画到镜面为止
        laserBeamSeg(t.P0, t.blocked && t.P1 ? t.P1 : t.P3, l.mats.core, l.mats.glow);
        continue;
      }
      laserBeamSeg(t.P0, t.P1, l.mats.core, l.mats.glow);
      laserBeamSeg(t.P1, t.P2, l.mats.glass, null, .8);          // 玻璃里那一段
      laserBeamSeg(t.P2, t.P3, l.mats.core, l.mats.glow);
      for (const p of [t.P1, t.P2]) {                            // 两次折射的入射点
        const dot = new THREE.Mesh(new THREE.SphereGeometry(.17, 12, 10), l.mats.core);
        dot.position.copy(p);
        dot.renderOrder = 10;
        laserBeamGroup.add(dot);
      }
      if (state.laserVirtual && state.kind === 'concave' && Math.abs(t.d2.x) > 1e-6) {
        // 凹透镜：出射光向外发散，反向延长线交于入射侧 —— 画成虚线
        const back = Math.min(14, Math.max(0, (t.P2.x - (LASER_BOX.x0 - 1.5)) / t.d2.x));
        if (back > 1) laserDashSeg(t.P2, t.P2.clone().addScaledVector(t.d2, -back), l.mats.dash);
      }
    }
  }

  /* 让出射光【平行于主光轴】的入射瞄准点：
     凸透镜在物侧焦点（x<0），凹透镜在像侧虚焦点（x>0）。数值求，不是抄公式。 */
  function exitSlope(xF, h) {
    const dir = new THREE.Vector3(Math.abs(xF), xF < 0 ? h : -h, 0).normalize();
    if (Math.abs(dir.x) < 1e-6) return null;
    const P0 = new THREE.Vector3(RAY_X0, h + RAY_X0 * dir.y / dir.x, 0);
    const r = traceRayDir(P0, dir, lens());
    return r.hit ? r.d2.y : null;
  }
  function parallelAimX(h) {
    const sgn = isConvexLens() ? -1 : 1;
    let lo = null, loV = 0, hi = null, hiV = 0, prevX = null, prevV = null;
    for (let i = 0; i <= 80; i++) {
      const x = sgn * (0.6 + i * 0.5);
      const v = exitSlope(x, h);
      if (v === null) { prevX = null; continue; }
      if (prevV !== null && (prevV > 0) !== (v > 0)) { lo = prevX; loV = prevV; hi = x; hiV = v; break; }
      prevX = x; prevV = v;
    }
    if (lo === null) return sgn * Math.abs(lens().fTheory);     // 兜底
    for (let i = 0; i < 40; i++) {
      const m = (lo + hi) / 2, v = exitSlope(m, h);
      if (v === null) break;
      if ((v > 0) === (loV > 0)) { lo = m; loV = v; } else { hi = m; hiV = v; }
    }
    return (lo + hi) / 2;
  }

  function addLaser(o = {}) {
    const n = (state.laserSeq = (state.laserSeq || 0) + 1);
    const stagger = [2.4, -2.4, 0, 1.2, -1.2, 3.6];
    const l = Object.assign({
      id: n, x: -24, y: stagger[(n - 1) % stagger.length], angle: 0,
      color: LASER_COLORS[(n - 1) % LASER_COLORS.length],
      on: false                      // 新加的激光笔默认熄灭：点一下激光灯才发光
    }, o);
    clampLaser(l);
    state.lasers.push(l);
    state.selectedLaser = l.id;
    buildLaserModel(l);
    return l;
  }

  function removeLaser(id) {
    const i = state.lasers.findIndex((l) => l.id === id);
    if (i < 0) return;
    disposeLaserModel(state.lasers[i]);
    state.lasers.splice(i, 1);
    if (state.selectedLaser === id) state.selectedLaser = null;
  }

  function clearLasers() {
    state.lasers.forEach(disposeLaserModel);
    state.lasers = [];
    state.selectedLaser = null;
  }

  /* 光路可逆：在【出射光】上放一支反向的激光笔。
     它的光会原路退回 —— 同一段光路，一支从左往右走，一支从右往左走。 */
  function reverseLaser(id) {
    const l = laserById(id);
    if (!l) return null;
    if (!l.trace) l.trace = traceLaser(l);
    const t = l.trace;
    if (!t || !t.hit) return null;
    let dist = Math.min(18, Math.max(6, clipT(t.P2, t.d2) * .85));
    let pos = t.P2.clone().addScaledVector(t.d2, dist);
    for (let i = 0; i < 20 && Math.abs(pos.x) < LASER_CLEAR; i++) {
      dist += 1; pos = t.P2.clone().addScaledVector(t.d2, dist);
    }
    const used = new Set(state.lasers.map((x) => x.color));
    const color = LASER_COLORS.find((c) => !used.has(c)) || l.color;
    return addLaser({
      x: pos.x, y: pos.y, angle: Math.atan2(-t.d2.y, -t.d2.x) / RAD,
      color: color === l.color ? LASER_COLORS[(LASER_COLORS.indexOf(l.color) + 1) % LASER_COLORS.length] : color,
      on: true
    });
  }

  function laserPreset(name) {
    const list = [];
    if (name === 'parallel') {
      [-2.4, 0, 2.4].forEach((y) => list.push({ x: -24, y, angle: 0, on: true }));
    } else if (name === 'center') {
      list.push({ x: -24, y: 2.6, angle: aimDeg(-24, 2.6, 0, 0), on: true });
    } else if (name === 'focus' || name === 'reverse') {
      // 过焦点入射 ⇒ 出射光平行于主光轴；'reverse' 再在出射光上放一支反向激光笔
      const h = 1.8, xF = parallelAimX(h), x = -20;
      // 光线要同时过「焦点 (xF, 0)」和「镜面处高度 h」这两点，激光笔就摆在这条线上
      const y = xF < 0 ? h * (1 - Math.abs(x) / Math.abs(xF)) : h * (1 + Math.abs(x) / Math.abs(xF));
      list.push({ x, y, angle: aimDeg(x, y, xF, 0), on: true });
    }
    clearLasers();
    list.forEach((o) => addLaser(o));
    if (name === 'reverse' && state.lasers[0]) reverseLaser(state.lasers[0].id);
  }

  /* ---------- 画布上的拾取 / 拖拽 ---------- */
  function pointerPlanePoint(e) {
    const rect = canvas.getBoundingClientRect();
    pickNdc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    cameraPosition();
    camera.updateMatrixWorld();
    raycaster.setFromCamera(pickNdc, camera);
    const o = raycaster.ray.origin, d = raycaster.ray.direction;
    if (Math.abs(d.z) < 1e-6) return null;
    const t = -o.z / d.z;
    if (!(t > 0)) return null;
    return new THREE.Vector3(o.x + t * d.x, o.y + t * d.y, 0);
  }

  function pickLaser(e) {
    if (!state.lasers.length) return null;
    const rect = canvas.getBoundingClientRect();
    pickNdc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    cameraPosition();
    camera.updateMatrixWorld();
    scene.updateMatrixWorld();
    raycaster.setFromCamera(pickNdc, camera);
    const hits = raycaster.intersectObjects(laserModelGroup.children, true);
    for (const h of hits) {
      const ud = h.object.userData;
      if (ud && ud.laserId) return { id: ud.laserId, part: ud.part };
    }
    return null;
  }

  function selectLaser(id) {
    state.selectedLaser = id;
    state.lasers.forEach(syncLaserModel);
  }

  /* ---------- 侧栏激光笔面板 ---------- */
  function renderLaserPanel() {
    const box = $('laserList');
    if (!box) return;
    if (!state.lasers.length) {
      box.innerHTML = '<div class="laser-empty">还没有激光笔。点「+ 添加激光笔」，再点一下画面里的激光灯，它就发光。</div>';
      return;
    }
    box.innerHTML = state.lasers.map((l) =>
      '<div class="laser-row" data-id="' + l.id + '">' +
        '<div class="laser-head">' +
          '<span class="laser-dot"></span><strong>激光 ' + l.id + '</strong>' +
          '<span class="laser-btns">' +
            '<button type="button" data-act="toggle" title="开 / 关这束激光">开关</button>' +
            '<button type="button" data-act="reverse" title="在这束光的出射光路上放一支反向激光笔（光路可逆）">↔ 反向</button>' +
            '<button type="button" data-act="remove" title="删除这支激光笔">✕</button>' +
          '</span>' +
        '</div>' +
        '<div class="laser-info"></div>' +
        '<div class="laser-fields">' +
          '<label>颜色<input type="color" data-act="color" value="' + l.color + '"><output></output></label>' +
          '<label>角度<input type="range" data-act="angle" min="-180" max="180" step="1" value="' + l.angle.toFixed(0) + '"><output></output></label>' +
          '<label>前后<input type="range" data-act="x" min="' + LASER_BOX.x0 + '" max="' + LASER_BOX.x1 + '" step="0.1" value="' + l.x.toFixed(1) + '"><output></output></label>' +
          '<label>高度<input type="range" data-act="y" min="' + LASER_BOX.y0 + '" max="' + LASER_BOX.y1 + '" step="0.1" value="' + l.y.toFixed(1) + '"><output></output></label>' +
        '</div>' +
      '</div>'
    ).join('');
    syncLaserPanel();
  }

  function syncLaserPanel() {
    const box = $('laserList');
    if (!box) return;
    box.querySelectorAll('.laser-row').forEach((row) => {
      const l = laserById(+row.dataset.id);
      if (!l) return;
      row.classList.toggle('sel', state.selectedLaser === l.id);
      row.classList.toggle('off', !l.on);
      const dot = row.querySelector('.laser-dot');
      if (dot) { dot.style.background = l.color; dot.style.color = l.color; }
      const set = (act, val, text) => {
        const inp = row.querySelector('input[data-act="' + act + '"]');
        if (!inp) return;
        if (act !== 'color' && document.activeElement !== inp) inp.value = val;
        const out = inp.parentElement.querySelector('output');
        if (out) out.textContent = text;
      };
      set('color', l.color, l.on ? '发光中' : '已熄灭');
      set('angle', l.angle.toFixed(0), (l.angle >= 0 ? '+' : '') + l.angle.toFixed(0) + '°');
      set('x', l.x.toFixed(1), l.x.toFixed(1) + ' cm');
      set('y', l.y.toFixed(1), l.y.toFixed(1) + ' cm');
      const info = row.querySelector('.laser-info');
      if (info) {
        if (!l.on) info.textContent = '已熄灭 · 点激光灯点亮';
        else if (!l.trace) info.textContent = '';
        else if (!l.trace.hit) info.textContent = '没打到透镜 · 沿 ' + l.angle.toFixed(0) + '° 直射';
        else info.textContent = '折射后出射 ' + (l.trace.outDeg >= 0 ? '+' : '') + l.trace.outDeg.toFixed(1) + '°';
      }
      const tg = row.querySelector('button[data-act="toggle"]');
      if (tg) tg.classList.toggle('active', !!l.on);
    });
  }

  function refreshLasers() {
    buildLaserBeams();
    syncLaserPanel();
    render();
  }

  /* ================= 读数 ================= */
  function updateReadouts() {
    const isConvex = isConvexLens();
    const L = lens();
    const f = L.fTheory;
    const mf = drawn.measuredFocal;                    // 近轴实测焦距（从像方主平面量到近轴焦点）
    const fp = drawn.focusPos;                         // 黄点（实际会聚点）在主光轴上的位置
    const txt = (v) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + v.toFixed(2) + ' cm' : '—';
    const cyl = isCylLens(L);
    const kn = kindName(L);
    $('roKind').textContent = kn;
    $('roF').textContent = Math.abs(f).toFixed(1) + ' cm';
    $('roFocus').textContent = txt(mf);
    if ($('roFocusPos')) $('roFocusPos').textContent = txt(fp);
    if ($('roFocusPosLabel')) {
      $('roFocusPosLabel').textContent = cyl ? '焦线位置' : (isConvex ? '焦点位置' : '虚焦点位置');
    }
    // 焦线长度：柱面镜专有的一行（球面镜时整行隐藏，别留个「—」让人以为没算出来）
    const fl = drawn.focalLine;
    if ($('roLineRow')) $('roLineRow').style.display = cyl ? '' : 'none';
    if ($('roLine')) $('roLine').textContent = (cyl && fl) ? fl.len.toFixed(2) + ' cm' : '—';
    if ($('roConv')) {
      $('roConv').textContent = cyl
        ? (isConvex ? (L.rot ? '只在前后会聚' : '只在上下会聚')
                    : (L.rot ? '只在前后发散' : '只在上下发散'))
        : (isConvex ? '会聚' : '发散');
    }
    $('roFocusLabel').textContent = '实测焦距';
    $('metricFocusLabel').textContent = isConvex ? '实测焦距' : '实测焦距（虚）';
    $('metricKind').textContent = kn;
    $('metricF').textContent = Math.abs(f).toFixed(1) + ' cm';
    $('metricFocus').textContent = txt(mf);
    $('metricEffect').textContent = cyl
      ? (isConvex ? '单方向会聚（成焦线）' : '单方向发散')
      : (isConvex ? '会聚（聚焦）' : '发散（散开）');
    // 形状读数：焦距一变，曲率半径与厚度跟着变 —— 让「镜片真的变形了」有个数字可对照
    const shape = '镜面曲率半径 R = ' + L.R.toFixed(1) + ' cm · ' +
      (isConvex ? '中央厚 ' + L.d.toFixed(2) + ' cm' : '边缘厚 ' + L.edgeGap.toFixed(2) + ' cm') +
      (cyl ? ' · 镜片 ' + (2 * L.aperture).toFixed(1) + '×' + (2 * L.zHalf).toFixed(1) + ' cm'
           : ' · 口径 ' + (2 * L.aperture).toFixed(1) + ' cm');
    $('roNote').textContent = (cyl
      ? (isConvex
          ? (L.rot
              ? '已转 90°：柱面现在在前后（z）方向弯曲、上下（y）方向平 ⇒ 光只在前后方向收拢，焦线竖起来了 · '
              : '柱面只在上下（y）方向弯曲、左右（z）方向是平的 ⇒ 平行光只在一个方向收拢，聚成沿镜轴的一条【焦线】 · ')
          : (L.rot
              ? '已转 90°：负号表示虚焦线落在入射侧 · 现在只在前后方向发散，上下方向原样通过 · '
              : '负号表示虚焦线落在入射侧 · 柱面只在一个方向发散，另一方向原样通过 · '))
      : (isConvex
          ? '实测焦距由近轴出射光求交算出，从像方主平面量起 · '
          : '负号表示焦点是虚焦点，落在入射侧 · ')) + shape;

    // 「结论提示」跟着镜片走：柱面镜的关键结论跟球面镜完全不是一句话
    if ($('finding')) {
      $('finding').textContent = cyl
        ? (isConvex
            ? (L.rot
                ? '镜片转了 90°：同一块柱面镜，现在只在【前后】方向收拢光线，焦线跟着转成竖直的一条。会聚发生在水平面里，切「俯视」看得最清楚。'
                : '平行光进入圆柱形透镜：只有上下方向被收拢，聚成一条【焦线】而不是一个焦点。拖动空白处绕到立体视角，才看得出这条线。')
            : (L.rot
                ? '镜片转了 90°：现在只在前后方向发散，上下方向原样通过；反向延长线交于入射侧的一条【虚焦线】，方向也转了 90°。'
                : '圆柱形透镜只在一个方向发散：出射光在上下方向张开，左右方向原样通过；反向延长线交于入射侧的一条【虚焦线】。'))
        : (isConvex
            ? '平行光穿过凸透镜后，会聚到主光轴上的一点 —— 焦点。'
            : '平行光穿过凹透镜后向外发散，反向延长线交于入射侧的虚焦点。');
    }
  }

  /* ================= 渲染 ================= */
  function cameraPosition() {
    const r = 104 / state.zoom;
    camera.position.set(
      target.x + r * Math.sin(state.yaw) * Math.cos(state.pitch),
      target.y + r * Math.sin(state.pitch),
      r * Math.cos(state.yaw) * Math.cos(state.pitch)
    );
    camera.lookAt(target);
  }

  function resize() {
    const el = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(el.width)), h = Math.max(1, Math.round(el.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
    if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    state.w = w; state.h = h; state.dpr = dpr;
  }

  function render() {
    resize();
    cameraPosition();
    renderer.render(scene, camera);
  }

  function rebuildAll() {
    syncBeamRange();          // 光束半径上限跟着焦距走（贴口径的光线追不出来）
    buildLens(lens());
    rebuildRays();
    buildLaserBeams();        // 透镜或焦距一变，激光笔的光路跟着重算
    syncLaserPanel();
    buildImageDemo();         // 成像演示同样要重算（换镜片 / 改焦距 / 改物距）
    render();
  }

  /* ================= 交互：相机 + 激光笔 ================= */
  let dragging = false, prev = null, laserDrag = null, downPos = null;
  canvas.addEventListener('pointerdown', (e) => {
    prev = { x: e.clientX, y: e.clientY };
    downPos = { x: e.clientX, y: e.clientY };
    const hit = pickLaser(e);
    if (hit) {
      // 按在激光笔上：不转相机，改成「点一下开关 / 拖动」
      const l = laserById(hit.id);
      const p = pointerPlanePoint(e);
      laserDrag = {
        id: hit.id, part: hit.part, moved: false,
        grab: p ? { dx: l.x - p.x, dy: l.y - p.y } : { dx: 0, dy: 0 }
      };
      selectLaser(hit.id);
      syncLaserPanel();
      render();
    } else {
      dragging = true;
    }
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (laserDrag) {
      if (!laserDrag.moved && Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) < 4) return;
      laserDrag.moved = true;
      const l = laserById(laserDrag.id);
      const p = pointerPlanePoint(e);
      if (!l || !p) return;
      if (laserDrag.part === 'aim') l.angle = aimDeg(l.x, l.y, p.x, p.y);   // 拖瞄准环：转方向
      else { l.x = p.x + laserDrag.grab.dx; l.y = p.y + laserDrag.grab.dy; } // 拖笔身：搬位置
      clampLaser(l);
      refreshLasers();
      return;
    }
    if (dragging) {
      state.yaw += (e.clientX - prev.x) * .006;
      state.pitch = clamp(state.pitch + (prev.y - e.clientY) * .005, -1.5, 1.5);
      prev = { x: e.clientX, y: e.clientY };
      render();
      return;
    }
    // 没按着：悬停时给个手势提示
    const hit = pickLaser(e);
    canvas.style.cursor = hit ? (hit.part === 'aim' ? 'crosshair' : 'pointer') : '';
  });
  const endDrag = (e) => {
    if (laserDrag) {
      // 没拖动 ⇒ 这是一次「点击」：切换激光灯开关
      if (!laserDrag.moved) {
        const l = laserById(laserDrag.id);
        if (l) { l.on = !l.on; refreshLasers(); }
      }
      laserDrag = null;
    }
    dragging = false;
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    state.zoom = clamp(state.zoom * (e.deltaY > 0 ? .93 : 1.07), .5, 3.2);
    render();
  }, { passive: false });
  canvas.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') state.yaw -= .1;
    else if (e.key === 'ArrowRight') state.yaw += .1;
    else if (e.key === 'ArrowUp') state.pitch = clamp(state.pitch + .1, -1.5, 1.5);
    else if (e.key === 'ArrowDown') state.pitch = clamp(state.pitch - .1, -1.5, 1.5);
    else if (e.key === '+' || e.key === '=') state.zoom = clamp(state.zoom * 1.1, .5, 3.2);
    else if (e.key === '-' || e.key === '_') state.zoom = clamp(state.zoom * .9, .5, 3.2);
    else return;
    e.preventDefault(); render();
  });

  /* 视角按钮高亮：唯一真源。点击 / 复位 / 自检钩子 setView 三处都走它 ——
     原来点击与复位各写一份、钩子那份漏了 ⇒ 程序化切视角时按钮高亮停在旧档。 */
  function syncViewButtons(name) {
    document.querySelectorAll('.toolbar button[data-view]').forEach(x => x.classList.toggle('active', x.dataset.view === name));
  }
  function applyView(name) {
    const v = VIEWS[name];
    if (!v) return false;
    state.yaw = v[0]; state.pitch = v[1]; state.zoom = v[2];
    state.view = name;
    syncViewButtons(name);
    return true;
  }

  document.querySelectorAll('.toolbar button[data-view]').forEach((b) => {
    b.addEventListener('click', () => { applyView(b.dataset.view); render(); });
  });
  $('resetView').addEventListener('click', () => { applyView('perspective'); render(); });

  /* ================= 交互：控件 ================= */
  function syncLensButtons() {
    document.querySelectorAll('#lensKind button').forEach(b => b.classList.toggle('active', b.dataset.kind === state.kind));
    document.querySelectorAll('#rayCount button').forEach(b => b.classList.toggle('active', +b.dataset.n === state.rayCount));
    document.querySelectorAll('#rayMode button').forEach(b => b.classList.toggle('active', b.dataset.mode === state.rayMode));
    // 柱面的凸/凹是二级选项，只在「圆柱形」下露出来 —— 否则会让人以为球面镜也分两级
    const cylSeg = $('cylKind'), cylHint = $('cylHint'), cylRot = $('cylRot');
    const onCyl = state.kind === 'cyl';
    if (cylSeg) cylSeg.style.display = onCyl ? '' : 'none';
    if (cylHint) cylHint.style.display = onCyl ? '' : 'none';
    if (cylRot) cylRot.style.display = onCyl ? '' : 'none';
    document.querySelectorAll('#cylKind button').forEach(b => b.classList.toggle('active', b.dataset.cyl === state.cylKind));
    document.querySelectorAll('#cylRot button').forEach(b => b.classList.toggle('active', +b.dataset.rot === (state.cylRot ? 90 : 0)));
  }

  document.querySelectorAll('#lensKind button').forEach(b => b.addEventListener('click', () => {
    state.kind = b.dataset.kind; syncLensButtons(); rebuildAll();
  }));
  document.querySelectorAll('#cylKind button').forEach(b => b.addEventListener('click', () => {
    state.cylKind = b.dataset.cyl; syncLensButtons(); rebuildAll();
  }));
  document.querySelectorAll('#cylRot button').forEach(b => b.addEventListener('click', () => {
    state.cylRot = +b.dataset.rot ? 90 : 0; syncLensButtons(); rebuildAll();
  }));
  document.querySelectorAll('#rayCount button').forEach(b => b.addEventListener('click', () => {
    state.rayCount = +b.dataset.n; syncLensButtons(); rebuildAll();
  }));
  document.querySelectorAll('#rayMode button').forEach(b => b.addEventListener('click', () => {
    state.rayMode = b.dataset.mode; syncLensButtons(); rebuildAll();
  }));

  $('focalLength').addEventListener('input', (e) => {
    state.f = +e.target.value;
    $('focalValue').textContent = state.f.toFixed(1) + ' cm';
    rebuildAll();
  });
  $('beamRadius').addEventListener('input', (e) => {
    state.beamWanted = +e.target.value;
    state.beamRadius = state.beamWanted;
    $('beamValue').textContent = state.beamRadius.toFixed(1) + ' cm';
    rebuildAll();
  });
  $('incidence').addEventListener('input', (e) => {
    state.incidence = +e.target.value;
    $('angleValue').textContent = state.incidence.toFixed(0) + '°';
    rebuildAll();
  });
  $('singleHeight').addEventListener('input', (e) => {
    state.singleHeight = +e.target.value;
    $('singleValue').textContent = state.singleHeight.toFixed(1) + ' cm';
    if (state.rayMode === 'single') rebuildAll();
  });
  ['showFocal', 'showAxis', 'showVirtual', 'showBeam'].forEach((id) => {
    $(id).addEventListener('change', (e) => {
      const k = 'show' + id.slice(4);
      state[k] = e.target.checked;
      rebuildAll();
    });
  });

  /* ---------- 成像演示 ---------- */
  if ($('showImage')) $('showImage').addEventListener('change', (e) => {
    state.showImage = e.target.checked;
    rebuildAll();
  });
  if ($('objectU')) $('objectU').addEventListener('input', (e) => {
    state.objectU = +e.target.value;
    $('objValue').textContent = state.objectU.toFixed(1) + ' cm';
    if (state.showImage) buildImageDemo(), render();
  });
  if ($('objectY')) $('objectY').addEventListener('input', (e) => {
    state.objectY = +e.target.value;
    $('objYValue').textContent = state.objectY.toFixed(1) + ' cm';
    if (state.showImage) buildImageDemo(), render();
  });

  /* ---------- 激光笔面板 ---------- */
  if ($('parallelOn')) $('parallelOn').addEventListener('change', (e) => { state.parallelOn = e.target.checked; rebuildAll(); });
  if ($('laserVirtual')) $('laserVirtual').addEventListener('change', (e) => { state.laserVirtual = e.target.checked; refreshLasers(); });

  const addLaserUI = () => { addLaser(); renderLaserPanel(); refreshLasers(); };
  if ($('addLaser')) $('addLaser').addEventListener('click', addLaserUI);
  if ($('addLaserStage')) $('addLaserStage').addEventListener('click', addLaserUI);
  if ($('clearLasers')) $('clearLasers').addEventListener('click', () => { clearLasers(); renderLaserPanel(); refreshLasers(); });
  if ($('lasersAll')) $('lasersAll').addEventListener('click', () => {
    if (!state.lasers.length) return;
    const allOn = state.lasers.every((l) => l.on);
    state.lasers.forEach((l) => { l.on = !allOn; });
    refreshLasers();
  });
  if ($('laserPresets')) $('laserPresets').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-p]');
    if (!b) return;
    laserPreset(b.dataset.p);
    renderLaserPanel();
    refreshLasers();
  });

  if ($('laserList')) {
    $('laserList').addEventListener('input', (e) => {
      const row = e.target.closest('.laser-row');
      if (!row) return;
      const l = laserById(+row.dataset.id);
      const act = e.target.dataset.act;
      if (!l || !act) return;
      if (act === 'angle') l.angle = +e.target.value;
      else if (act === 'x') l.x = +e.target.value;
      else if (act === 'y') l.y = +e.target.value;
      else if (act === 'color') l.color = e.target.value;
      else return;
      clampLaser(l);
      state.selectedLaser = l.id;
      if (act === 'color') buildLaserModel(l);      // 颜色变了，笔身色环跟着换
      refreshLasers();
    });
    $('laserList').addEventListener('click', (e) => {
      const row = e.target.closest('.laser-row');
      if (!row) return;
      const l = laserById(+row.dataset.id);
      if (!l) return;
      const btn = e.target.closest('button[data-act]');
      if (!btn) { selectLaser(l.id); syncLaserPanel(); render(); return; }
      const act = btn.dataset.act;
      if (act === 'toggle') l.on = !l.on;
      else if (act === 'remove') { removeLaser(l.id); renderLaserPanel(); refreshLasers(); return; }
      else if (act === 'reverse') {
        if (!reverseLaser(l.id)) {
          const info = $('laserHint');
          if (info) info.textContent = '这支激光没打到透镜，没有出射光路可以反向放置。';
          return;
        }
        state.selectedLaser = state.lasers[state.lasers.length - 1].id;
        renderLaserPanel(); refreshLasers(); return;
      }
      state.selectedLaser = l.id;
      refreshLasers();
    });
  }

  function measure() {
    const mf = drawn.measuredFocal;
    if (!Number.isFinite(mf)) return;
    const theory = lens().fTheory;
    const err = Math.abs(mf - theory) / Math.abs(theory) * 100;
    const fp = drawn.focusPos;
    const cyl = isCylLens();
    const Lrot = lens().rot || 0;
    $('finding').innerHTML = cyl
      ? '<b>聚焦法测焦距（圆柱形）：</b>把平行光正对柱面镜，光斑不会收成一点，而是收成<b>最细的一条线</b>；' +
        '量这条线到<b>主平面</b>的距离，同样就是焦距 <b>f ≈ ' + mf.toFixed(2) + ' cm</b>；' +
        '侧栏设定的焦距是 ' + theory.toFixed(2) + ' cm，两者相差 <b>' + err.toFixed(2) + '%</b>。' +
        (Number.isFinite(fp)
          ? '黄线（焦线）落在实际最细处 x = ' + (fp >= 0 ? '+' : '') + fp.toFixed(2) + ' cm，' +
            '线长等于光束在' + (Lrot ? '上下' : '前后') + '方向的宽度 —— ' +
            (Lrot ? '上下' : '前后') + '方向的光线根本没被折，所以这条线永远收不到一点。'
          : '')
      : '<b>聚焦法测焦距：</b>把平行光正对透镜，量出光斑最小处到<b>主平面</b>的距离，' +
        '就得到焦距 <b>f ≈ ' + mf.toFixed(2) + ' cm</b>；侧栏设定的焦距是 ' + theory.toFixed(2) + ' cm，' +
        '两者相差 <b>' + err.toFixed(2) + '%</b>（差别来自球差：把「光束半径」调小会更接近）。' +
        (Number.isFinite(fp)
          ? '黄色标记落在<b>实际光斑最小处</b> x = ' + (fp >= 0 ? '+' : '') + fp.toFixed(2) + ' cm；' +
            '边缘光线比近轴光线更早会聚，所以它比近轴焦点略靠近透镜。'
          : '') +
        (state.rayMode === 'beam' ? '' : '（切到「只看光柱」更容易看到光斑收成一点。）');
    if (dotA) dotA.scale.setScalar(1.9);
    render();
  }
  $('measureBtn').addEventListener('click', measure);
  $('measureBtn2').addEventListener('click', measure);

  /* ================= 记录表 ================= */
  const ROW_KIND = () => kindName();
  function renderRecords() {
    const tb = $('records');
    if (!state.records.length) {
      tb.innerHTML = '<tr><td colspan="7" class="empty">尚无记录，先调一组数据再点「记录当前数据」</td></tr>';
    } else {
      tb.innerHTML = state.records.map((r, i) =>
        '<tr class="filled"><td>' + (i + 1) + '</td><td>' + r.kind + '</td><td>' + r.f.toFixed(1) + '</td><td>' +
        (Number.isFinite(r.near) ? r.near.toFixed(2) : '—') + '</td><td>' +
        (Number.isFinite(r.edge) ? r.edge.toFixed(2) : '—') + '</td><td>' +
        (Number.isFinite(r.aberration) ? r.aberration.toFixed(2) : '—') + '</td><td>' + r.effect + '</td></tr>'
      ).join('');
    }
    $('summary').textContent = state.records.length >= 2
      ? '已记录 ' + state.records.length + ' 组：焦距变大时焦点也随之外移，两者始终相等；边缘光线焦点比近轴光线更靠近透镜，这就是球差。'
      : '记录两组以上，比较不同焦距下焦点位置与焦距的对应关系。';
  }
  function recordNow() {
    const near = drawn.measuredFocal;                                  // 近轴实测焦距（主平面起算）
    const edge = (drawn.edgeFocus && drawn.principal !== null) ? (drawn.edgeFocus.x - drawn.principal) : NaN;
    const row = {
      kind: ROW_KIND(), f: lens().fTheory,
      near: Number.isFinite(near) ? near : NaN,
      edge: Number.isFinite(edge) ? edge : NaN,
      aberration: (Number.isFinite(near) && Number.isFinite(edge)) ? (near - edge) : NaN,
      effect: isConvexLens() ? '会聚' : '发散'
    };
    state.records.push(row);
    if (state.records.length > 6) state.records.shift();
    renderRecords();
    const tb = $('records');
    const last = tb.querySelector('tr:last-child');
    if (last) { last.classList.add('flash'); setTimeout(() => last.classList.remove('flash'), 1300); }
  }
  $('recordBtn').addEventListener('click', recordNow);
  $('stageRecordBtn').addEventListener('click', recordNow);
  $('clearRecords').addEventListener('click', () => { state.records = []; renderRecords(); });

  $('resetAll').addEventListener('click', () => {
    Object.assign(state, {
      kind: 'convex', cylKind: 'convex', cylRot: 0, f: 12, rayCount: 12, beamRadius: 3.6, beamWanted: 3.6, incidence: 0,
      rayMode: 'all', singleHeight: 2.4,
      showFocal: true, showAxis: true, showVirtual: true, showBeam: true,
      parallelOn: true, laserVirtual: true,
      showImage: false, objectU: 18, objectY: 1.6
    });
    clearLasers();
    applyView('perspective');   // 机位唯一真源（原来自写一遍 VIEWS.perspective）
    $('focalLength').value = 12; $('focalValue').textContent = '12.0 cm';
    $('beamRadius').value = 3.6; $('beamValue').textContent = '3.6 cm';
    $('incidence').value = 0; $('angleValue').textContent = '0°';
    $('singleHeight').value = 2.4; $('singleValue').textContent = '2.4 cm';
    if ($('objectU')) { $('objectU').value = 18; $('objValue').textContent = '18.0 cm'; }
    if ($('objectY')) { $('objectY').value = 1.6; $('objYValue').textContent = '1.6 cm'; }
    ['showFocal', 'showAxis', 'showVirtual', 'showBeam', 'parallelOn', 'laserVirtual'].forEach(id => { if ($(id)) $(id).checked = true; });
    if ($('showImage')) $('showImage').checked = false;
    $('finding').textContent = '平行光穿过透镜后，观察光线是否交于一点。';
    syncLensButtons();
    renderLaserPanel();
    setImageResult('');
    rebuildAll();
  });

  let rt = null;
  window.addEventListener('resize', () => {
    clearTimeout(rt);
    rt = setTimeout(() => { if (!dragging) render(); }, 120);
  });

  /* ================= 自检钩子 =================
     暴露页面【真正用到的】那份几何与判定，而不是另写一份。
     会变的量一律写成 get 访问器 —— 写成快照会让断言读到死值。 */
  window.__lensLab = {
    state,
    get lens() { return lens(); },
    get focus() { return drawn.focus; },
    get paraxialFocus() { return drawn.paraxialFocus; },
    get focusPos() { return drawn.focusPos; },
    get hOuter() { return drawn.hOuter; },
    get edgeFocus() { return drawn.edgeFocus; },
    get virtualFocus() { return drawn.virtualFocus; },
    get rays() { return drawn.rays; },
    get lensSurfaces() { return drawn.lensSurfaces; },
    get edgeGap() { return drawn.edgeGap; },
    get aperture() { return lens().aperture; },
    get thickness() { return lens().d; },
    get sag() { return lens().sag; },
    get drawn() { return drawn; },
    get records() { return state.records.slice(); },
    trace: (yi, zi, kindOverride, fOverride) => {
      const savedKind = state.kind, savedF = state.f;
      if (kindOverride) state.kind = kindOverride;
      if (fOverride != null) state.f = fOverride;
      const r = rayFromSample(yi, zi);
      state.kind = savedKind; state.f = savedF;
      return r ? {
        P0: r.P0.toArray(), P1: r.P1.toArray(), P2: r.P2.toArray(),
        dIn: r.dir.toArray(), dMid: r.d1.toArray(), dOut: r.d2.toArray()
      } : null;
    },
    // 与页面渲染同源的焦点求解：自检拿到的是画出去的那一个
    solve: (kind, f, h) => {
      const sk = state.kind, sf = state.f, si = state.incidence;
      state.kind = kind; state.f = f; state.incidence = 0;
      const pt = focusPair(h);
      state.kind = sk; state.f = sf; state.incidence = si;
      return pt ? pt.toArray() : null;
    },
    // 凹透镜虚焦点：与出射光线交点同一点（直线求交与方向无关），保留同名入口便于自检对照
    solveVirtual: (kind, f, h) => {
      const sk = state.kind, sf = state.f, si = state.incidence;
      state.kind = kind; state.f = f; state.incidence = 0;
      const pt = focusPair(h);
      state.kind = sk; state.f = sf; state.incidence = si;
      return pt ? pt.toArray() : null;
    },
    setKind: (k) => { state.kind = k; syncLensButtons(); rebuildAll(); },
    /* ---- 圆柱形透镜 ---- */
    get cyl() {
      const L = lens();
      return {
        shape: L.shape, cyl: L.cyl, kind: L.kind, zHalf: L.zHalf,
        aperture: L.aperture, R: L.R, d: L.d, fTheory: L.fTheory,
        rot: L.rot || 0, u: (L.u || CYL_AXIS_Y).toArray(), v: (L.v || CYL_AXIS_Z).toArray(),
        focalLine: drawn.focalLine
      };
    },
    setCyl: (k) => { state.kind = 'cyl'; state.cylKind = k; syncLensButtons(); rebuildAll(); },
    setCylRot: (deg) => { state.kind = 'cyl'; state.cylRot = +deg ? 90 : 0; syncLensButtons(); rebuildAll(); },
    // 单条光线打在柱面上的交点与法线（自检「法线真的不含柱轴分量」）
    cylHit: (P0, dir) => {
      const L = lens();
      if (L.shape !== 'cyl') return null;
      const t = surfaceT(new THREE.Vector3(...P0), new THREE.Vector3(...dir).normalize(), L.c1, L.R1, 'cyl', L.u);
      if (t === null) return null;
      const P = new THREE.Vector3(...P0).addScaledVector(new THREE.Vector3(...dir).normalize(), t);
      const N = surfaceNormal(P, L.c1, 'cyl', L.u);
      return { t, P: P.toArray(), N: N.toArray(), inside: insideAperture(P, L), rot: L.rot || 0 };
    },
    /* ---- 成像演示 ---- */
    get image() { return drawn.image; },
    setImage: (on) => { state.showImage = !!on; if ($('showImage')) $('showImage').checked = !!on; rebuildAll(); },
    setObject: (u, y) => {
      state.objectU = u; state.objectY = y;
      if ($('objectU')) { $('objectU').value = u; $('objValue').textContent = u.toFixed(1) + ' cm'; }
      if ($('objectY')) { $('objectY').value = y; $('objYValue').textContent = y.toFixed(1) + ' cm'; }
      rebuildAll();
    },
    setFocal: (v) => { state.f = v; $('focalLength').value = v; $('focalValue').textContent = v.toFixed(1) + ' cm'; rebuildAll(); },
    setIncidence: (v) => { state.incidence = v; $('incidence').value = v; $('angleValue').textContent = v.toFixed(0) + '°'; rebuildAll(); },
    setBeamRadius: (v) => { state.beamWanted = v; state.beamRadius = v; $('beamRadius').value = v; $('beamValue').textContent = v.toFixed(1) + ' cm'; rebuildAll(); },
    setRayMode: (m) => { state.rayMode = m; syncLensButtons(); rebuildAll(); },
    /* ---- 激光笔 ---- */
    get lasers() {
      return state.lasers.map((l) => ({
        id: l.id, x: l.x, y: l.y, angle: l.angle, color: l.color, on: l.on,
        hit: !!(l.trace && l.trace.hit),
        outDeg: l.trace ? l.trace.outDeg : null,
        inDir: l.trace ? l.trace.dir.toArray() : null,
        outDir: l.trace && l.trace.hit ? l.trace.d2.toArray() : null,
        pts: l.trace && l.trace.hit ? [l.trace.P1.toArray(), l.trace.P2.toArray()] : null
      }));
    },
    addLaser: (o) => { const l = addLaser(o || {}); renderLaserPanel(); refreshLasers(); return l.id; },
    setLaser: (id, o) => {
      const l = laserById(id); if (!l) return false;
      Object.assign(l, o); clampLaser(l);
      if (o && o.color) buildLaserModel(l);
      refreshLasers(); return true;
    },
    toggleLaser: (id) => { const l = laserById(id); if (!l) return false; l.on = !l.on; refreshLasers(); return true; },
    removeLaser: (id) => { removeLaser(id); renderLaserPanel(); refreshLasers(); },
    clearLasers: () => { clearLasers(); renderLaserPanel(); refreshLasers(); },
    reverseLaser: (id) => { const n = reverseLaser(id); renderLaserPanel(); refreshLasers(); return n ? n.id : null; },
    laserPreset: (name) => { laserPreset(name); renderLaserPanel(); refreshLasers(); },
    parallelAimX: (h) => parallelAimX(h),
    setView: (name) => { if (applyView(name)) render(); },
    measure, recordNow,
    clearRecords: () => { state.records = []; renderRecords(); },
    render, rebuildAll,
    size: () => ({ w: state.w, h: state.h, dpr: state.dpr }),
    /* 世界坐标 → 画布像素（含 dpr 的 backing store 坐标）。
       走页面自己的 render() 再投影 ⇒ 相机矩阵与画布尺寸一定是当前的，
       自检拿到的位置与【画出去的那一个】同源，不是另写一份投影。
       返回的 w/h 就是 canvas.width/height，采样时按同一坐标系读像素。 */
    project: (x, y, z) => {
      render();
      const v = new THREE.Vector3(x, y, z).project(camera);
      return {
        x: (v.x * .5 + .5) * canvas.width,
        y: (.5 - v.y * .5) * canvas.height,
        z: v.z, w: canvas.width, h: canvas.height
      };
    },
    debug() {
      const L = lens(), fo = drawn.focus, pa = drawn.paraxialFocus;
      return {
        kind: state.kind, fSetting: state.f, fTheory: L.fTheory, R: L.R,
        R1: L.R1, R2: L.R2, c1: L.c1, c2: L.c2,
        focusX: fo ? fo.x : null, focusY: fo ? fo.y : null,
        paraxialX: pa ? pa.x : null,
        hOuter: drawn.hOuter,
        edgeFocusX: drawn.edgeFocus ? drawn.edgeFocus.x : null,
        virtualX: drawn.virtualFocus ? drawn.virtualFocus.x : null,
        principalX: drawn.principal,
        measuredFocal: drawn.measuredFocal,
        focusPos: drawn.focusPos,
        beamEff: state.beamRadius, beamWanted: state.beamWanted,
        beamMaxUi: +$('beamRadius').max,
        beamKind: drawn.beam ? drawn.beam.kind : null,
        beamLevel: drawn.beam ? drawn.beam.level : null,
        rayCount: drawn.rays.length,
        rayMode: state.rayMode,
        nearAxisLimit: L.aperture * NEAR_AXIS,
        aperture: L.aperture, thick: L.d, edgeGap: L.edgeGap, sag: L.sag,
        drawnEdgeGap: drawn.edgeGap, n: N_GLASS,
        incidence: state.incidence,
        metricFocus: $('metricFocus').textContent,
        roFocus: $('roFocus').textContent,
        roFocusPos: $('roFocusPos') ? $('roFocusPos').textContent : null,
        records: state.records.length
      };
    }
  };

  syncLensButtons();
  renderRecords();
  renderLaserPanel();
  rebuildAll();
  // 首屏尺寸可能还没稳定，补一次
  requestAnimationFrame(() => { render(); });
})();
