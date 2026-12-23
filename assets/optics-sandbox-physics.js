/**
 * optics-sandbox-physics.js — 光学沙盒几何光学追迹纯内核（零 DOM / 零 THREE 依赖）
 * 坐标系：水平实验台面 (x, z) 单位 mm；俯视时 +x 向右、+z 向下（屏幕方向）。
 * 角度 angle（度）：0° 向右 (+x)，90° 向上 (-z)，180° 向左 (-x)，270° 向下 (+z)，逆时针为正。
 *   局部 +X 的世界方向 uAx = (cos a, -sin a)；局部 +Z 的世界方向 uLat = (sin a, cos a)。
 *   局部点 (lx, lz) 的世界坐标 = (item.x + lx*uAx.x + lz*uLat.x, item.z + lx*uAx.z + lz*uLat.z)。
 * 所有器材的「光学作用面/光轴基准面」在局部 x = 0；光轴高度为 beamY（默认 72 mm）。
 * 平放在桌面上的工具（方格纸、直尺、三角尺、铅笔、量角器，厚度/高度均 < 5mm << beamY）不产生碰撞体，天然不遮挡水平光。
 */
(function (root) {
  'use strict';

  const DEG = Math.PI / 180;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const COLORS = {
    red:   { hex: '#ff2a1a', key: 'red',   name: '红光' },
    green: { hex: '#2bff5e', key: 'green', name: '绿光' },
    blue:  { hex: '#3a8cff', key: 'blue',  name: '蓝光' },
    warm:  { hex: '#ffb43b', key: 'warm',  name: '暖黄光' },
    flame: { hex: '#ff9a2e', key: 'flame', name: '烛焰光' }
  };
  function colorObj(key) { return COLORS[key] || COLORS.red; }

  function dirFromAngle(deg) {
    const r = deg * DEG;
    return { x: Math.cos(r), z: -Math.sin(r) };
  }
  function angleFromDir(x, z) {
    let a = Math.atan2(-z, x) / DEG;
    if (a < 0) a += 360;
    return a;
  }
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

  // 2D 向量反射：d' = d - 2(d·n)n（n 为单位向量）
  function reflect2(dx, dz, nx, nz) {
    const dot = dx * nx + dz * nz;
    const rx = dx - 2 * dot * nx, rz = dz - 2 * dot * nz;
    const l = Math.hypot(rx, rz) || 1;
    return { x: rx / l, z: rz / l };
  }

  // 2D Snell 折射：d 单位向量指向界面，N 为朝向入射侧介质的单位法线（满足 d·N < 0）
  // n1 入射介质折射率，n2 折射介质折射率。返回 null 表示发生全反射。
  function refract2(dx, dz, nx, nz, n1, n2) {
    const cosi = clamp(-(dx * nx + dz * nz), -1, 1);
    const eta = n1 / n2;
    const k = 1 - eta * eta * (1 - cosi * cosi);
    if (k < -1e-12) return null; // 全反射
    const kk = Math.sqrt(Math.max(0, k));
    const rx = eta * dx + (eta * cosi - kk) * nx;
    const rz = eta * dz + (eta * cosi - kk) * nz;
    const l = Math.hypot(rx, rz) || 1;
    return { x: rx / l, z: rz / l };
  }

  /**
   * 薄透镜精确折射向量公式（水平面 2D 版，与三维局部坐标一致）：
   * 透镜中心 O_L，光轴单位向量 uAx（器材局部 +X 方向），焦距 fSigned（凸透镜 +f，凹透镜 -f）。
   * 入射方向单位向量 d，令 dirAx 为沿光线传播方向的轴向单位向量（sgn * uAx），
   * 过光心 O_L 作与入射光平行的辅助线：X = O_L + t*d，其中 t = fSigned / dot(d, dirAx)。
   * 当 fSigned > 0（凸透镜）时 X 位于像方焦平面，出射方向为 normalize(X - Q)；
   * 当 fSigned < 0（凹透镜）时 X 位于物方虚焦平面，出射光线沿背离虚焦点方向 normalize(Q - X)。
   * 性质（均严格可验证）：平行光精确会聚/发散于焦点；过光心光线严格不偏折；左右双向入射严格满足光路可逆。
   */
  function lensRefract2(dx, dz, lensItem, hitX, hitZ, uAxX, uAxZ) {
    const f = lensItem.concave ? -Math.abs(lensItem.f || 150) : Math.abs(lensItem.f || 150);
    const along = dx * uAxX + dz * uAxZ;
    if (Math.abs(along) < 1e-7) {
      // 擦着透镜平面掠射：不偏折
      return { x: dx, z: dz, f };
    }
    const sgn = along > 0 ? 1 : -1;
    const dAxX = sgn * uAxX, dAxZ = sgn * uAxZ;
    const dotDAx = dx * dAxX + dz * dAxZ; // > 0
    const t = f / dotDAx;
    const Xx = lensItem.x + t * dx, Xz = lensItem.z + t * dz;
    let ox, oz;
    if (f > 0) { ox = Xx - hitX; oz = Xz - hitZ; }
    else { ox = hitX - Xx; oz = hitZ - Xz; }
    const l = Math.hypot(ox, oz) || 1;
    return { x: ox / l, z: oz / l, f };
  }

  // 射线与有限线段求交（t > eps，u ∈ [0,1]）
  const EPS = 0.08;
  function intersectSegment(px, pz, dx, dz, c) {
    const vx = c.bx - c.ax, vz = c.bz - c.az;
    const denom = dx * vz - dz * vx;
    if (Math.abs(denom) < 1e-9) return null;
    const qx = c.ax - px, qz = c.az - pz;
    const t = (qx * vz - qz * vx) / denom;
    const u = (qx * dz - qz * dx) / denom;
    if (t <= EPS || u < -1e-6 || u > 1 + 1e-6) return null;
    return { t, x: px + t * dx, z: pz + t * dz, u: clamp(u, 0, 1) };
  }

  // 射线与圆求交（返回最近正向交点与圆外法线）
  function intersectCircle(px, pz, dx, dz, c) {
    const ox = px - c.cx, oz = pz - c.cz;
    const b = ox * dx + oz * dz;
    const cc = ox * ox + oz * oz - c.r * c.r;
    const disc = b * b - cc;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    let t = -b - sq;
    if (t <= EPS) t = -b + sq;
    if (t <= EPS) return null;
    const hx = px + t * dx, hz = pz + t * dz;
    const nx = (hx - c.cx) / c.r, nz = (hz - c.cz) / c.r;
    return { t, x: hx, z: hz, nx, nz };
  }

  // 射线飞出实验台边界（矩形 [-boundX, boundX]×[-boundZ, boundZ]）的距离
  function exitDistance(px, pz, dx, dz, boundX, boundZ) {
    let tMin = 1800;
    if (Math.abs(dx) > 1e-9) {
      const tx1 = (-boundX - px) / dx, tx2 = (boundX - px) / dx;
      const tx = Math.min(tx1 > EPS ? tx1 : Infinity, tx2 > EPS ? tx2 : Infinity);
      if (isFinite(tx)) tMin = Math.min(tMin, tx);
    }
    if (Math.abs(dz) > 1e-9) {
      const tz1 = (-boundZ - pz) / dz, tz2 = (boundZ - pz) / dz;
      const tz = Math.min(tz1 > EPS ? tz1 : Infinity, tz2 > EPS ? tz2 : Infinity);
      if (isFinite(tz)) tMin = Math.min(tMin, tz);
    }
    return Math.max(20, Math.min(1800, tMin));
  }

  /**
   * 构建场景全部光学碰撞体（水平光轴平面 y = beamY 内的截面）
   */
  function buildColliders(items, opts) {
    const beamY = (opts && opts.beamY) || 72;
    const segs = [], circles = [];
    function addSeg(a, b, props) {
      segs.push(Object.assign({ ax: a.x, az: a.z, bx: b.x, bz: b.z }, props));
    }

    for (const it of items) {
      if (!it || it.deleted) continue;
      switch (it.type) {
        case 'laser': {
          // 笔身金属圆筒遮挡（三段圆筒覆盖 x_local -94..-6 整段笔身与支架区，出光起点在 x_local=1.2 圆外）
          for (const cxL of [-20, -50, -80]) {
            const c = localToWorld(it, cxL, 0);
            circles.push({ cx: c.x, cz: c.z, r: 7.0, kind: 'penBody', itemId: it.id, label: '激光笔笔身' });
          }
          break;
        }
        case 'laser3': {
          // 光源盒前面板（出光孔以外区域挡光）：局部 x = -0.5，宽 48
          const a = localToWorld(it, -0.5, -25), b = localToWorld(it, -0.5, 25);
          const n = dirFromAngle(it.angle || 0); // 面板外法线朝 +X（出光侧）
          addSeg(a, b, { kind: 'blocker', itemId: it.id, label: '三线光源外壳', nx: n.x, nz: n.z });
          break;
        }
        case 'fsource': {
          if (it.on === false) {
            // 关着的面板不发光但仍为实体挡板
          }
          const a = localToWorld(it, -0.5, -24), b = localToWorld(it, -0.5, 24);
          const n = dirFromAngle(it.angle || 0);
          addSeg(a, b, { kind: 'blocker', itemId: it.id, label: 'F光源面板', nx: n.x, nz: n.z });
          break;
        }
        case 'lens': {
          const rA = (it.aperture || 40) / 2;
          const a = localToWorld(it, 0, -rA), b = localToWorld(it, 0, rA);
          const n = dirFromAngle(it.angle || 0);
          addSeg(a, b, { kind: 'lens', itemId: it.id, label: it.concave ? '凹透镜' : '凸透镜', nx: n.x, nz: n.z });
          break;
        }
        case 'mirror': {
          const hw = (it.wMm || 120) / 2;
          const a = localToWorld(it, 0, -hw), b = localToWorld(it, 0, hw);
          const n = dirFromAngle(it.angle || 0); // 正面反光面法线
          addSeg(a, b, {
            kind: it.doubleSide ? 'mirrorDouble' : 'mirror', itemId: it.id, label: '平面镜',
            nx: n.x, nz: n.z
          });
          break;
        }
        case 'halfGlass': {
          const thk = clamp(it.thk || 3, 1, 24);
          const hw = (it.wMm || 230) / 2;
          const n = dirFromAngle(it.angle || 0); // 局部 +X 外法线
          const coatR = it.reflRate != null ? clamp(it.reflRate, 0.05, 0.9) : 0.5;
          // 前界面（局部 +X 侧，镀半反膜面；若 doubleCoat 两面都镀）
          const af = localToWorld(it, thk / 2, -hw), bf = localToWorld(it, thk / 2, hw);
          addSeg(af, bf, {
            kind: 'glassInterface', iface: 'front', coated: true, R: coatR,
            itemId: it.id, label: '半反玻璃镀膜面', nx: n.x, nz: n.z, thk
          });
          // 后界面（局部 -X 侧，普通玻璃背面；外法线朝局部 -X = -n）
          const ab = localToWorld(it, -thk / 2, -hw), bb = localToWorld(it, -thk / 2, hw);
          addSeg(ab, bb, {
            kind: 'glassInterface', iface: 'back', coated: !!it.doubleCoat, R: it.doubleCoat ? coatR : 0.04,
            itemId: it.id, label: '半反玻璃背面', nx: -n.x, nz: -n.z, thk
          });
          break;
        }
        case 'screen':
        case 'deskScreen': {
          const hw = (it.type === 'screen' ? 50 : 40);
          const a = localToWorld(it, 0, -hw), b = localToWorld(it, 0, hw);
          const n = dirFromAngle(it.angle || 0);
          addSeg(a, b, {
            kind: 'screen', itemId: it.id, label: '光屏',
            nx: n.x, nz: n.z, halfW: hw
          });
          break;
        }
        case 'candle': {
          // 蜡烛蜡体圆柱遮挡（点燃时从 r=15mm 圆周向外发光，起点在圆外不会自撞）
          circles.push({ cx: it.x, cz: it.z, r: 12.5, kind: 'candleBody', itemId: it.id, label: '蜡烛' });
          break;
        }
        case 'reflDemo': {
          // 演示仪刻度盘在 y = beamY 高度的截面线段（演示仪局部 z = boardZ = -12，板从 y=10 到 175 覆盖 beamY）
          const bz = -12;
          const lA = localToWorld(it, -130, bz), lB = localToWorld(it, -0.3, bz);
          // 板正面法线在演示仪局部是 +Z 方向（指向观察者），对应 item 的 uLat
          const aRad = (it.angle || 0) * DEG;
          const latX = Math.sin(aRad), latZ = Math.cos(aRad);
          addSeg(lA, lB, { kind: 'boardBlock', itemId: it.id, label: '演示仪左刻度板', nx: latX, nz: latZ });
          // 右半板随折转角 φ 摆动：局部从 (0.3, bz) 沿 (cos φ, -sin φ) 延伸 129.7mm
          const phi = K_rad(it.foldDeg || 0);
          const exL = 0.3 + 129.7 * Math.cos(phi), ezL = bz - 129.7 * Math.sin(phi);
          const rA2 = localToWorld(it, 0.3, bz), rB2 = localToWorld(it, exL, ezL);
          // 右板正面外法线在演示仪局部为 (sin φ, 0, cos φ)：局部 x 分量 sin φ、局部 z 分量 cos φ
          const frontLX = Math.sin(phi), frontLZ = Math.cos(phi);
          const wNX = frontLX * Math.cos(aRad) + frontLZ * latX;
          const wNZ = frontLX * (-Math.sin(aRad)) + frontLZ * latZ;
          addSeg(rA2, rB2, { kind: 'boardBlock', itemId: it.id, label: '演示仪右刻度板', nx: wNX, nz: wNZ });
          break;
        }
        default:
          // gridPaper, ruler, triangleRuler, pencil, protractor, bench 均在水平光轴高度以下 -> 不挡光
          break;
      }
    }
    return { segs, circles, beamY };
  }
  function K_rad(d) { return d * DEG; }

  /**
   * 生成初始光线源列表
   */
  function buildSourceRays(items, opts) {
    const opts2 = opts || {};
    const sources = [];
    for (const it of items) {
      if (!it || it.deleted) continue;
      if (it.type === 'laser' && it.on !== false) {
        const p = localToWorld(it, 1.2, 0), d = dirFromAngle(it.angle || 0);
        const c = colorObj(it.color || 'red');
        sources.push({ x: p.x, z: p.z, dx: d.x, dz: d.z, intensity: 1.0, nCur: 1.0, colorHex: c.hex, colorKey: c.key, sourceId: it.id, kindTag: 'laser', depth: 0 });
      } else if (it.type === 'laser3' && it.on !== false) {
        const spacing = clamp(it.spacing || 14, 6, 20);
        const c = colorObj(it.color || 'red');
        for (const off of [-spacing, 0, spacing]) {
          const p = localToWorld(it, 1.4, off), d = dirFromAngle(it.angle || 0);
          const p0 = localToWorld(it, 0, off);
          sources.push({ x: p0.x, z: p0.z, dx: d.x, dz: d.z, intensity: 0.95, nCur: 1.0, colorHex: c.hex, colorKey: c.key, sourceId: it.id, kindTag: 'laser3', depth: 0 });
        }
      } else if (it.type === 'fsource' && it.on !== false) {
        // F 光源：向光路正前方发出锥形光束（若前方有凸透镜，自动让光锥覆盖透镜口径形成完整成像光束锥！）
        const d0 = dirFromAngle(it.angle || 0);
        const lat = { x: Math.sin((it.angle || 0) * DEG), z: Math.cos((it.angle || 0) * DEG) };
        // 找该光源朝向前方最近的凸透镜
        let targetLens = null, bestScore = Infinity;
        for (const L of items) {
          if (!L || L.deleted || L.type !== 'lens') continue;
          const rx = L.x - it.x, rz = L.z - it.z;
          const axDist = rx * d0.x + rz * d0.z;         // 沿光源法向的前方距离
          const latDist = Math.abs(rx * lat.x + rz * lat.z); // 横向偏离
          if (axDist > 30 && axDist < 1100 && latDist < 140) {
            if (axDist < bestScore) { bestScore = axDist; targetLens = L; }
          }
        }
        const c = colorObj('warm');
        const raysToEmit = [];
        if (targetLens) {
          // 朝透镜口径均匀发射 23 条光线（确保透镜口径被光线铺满，成像时严格会聚于像平面！）
          const rA = (targetLens.aperture || 40) / 2;
          const vToLx = targetLens.x - it.x, vToLz = targetLens.z - it.z;
          const axU = dirFromAngle(targetLens.angle || 0);
          for (let k = 0; k < 23; k++) {
            const hOff = (-rA + (2 * rA * k) / 22); // 透镜口径内横向位置 -rA..+rA
            const tx = targetLens.x + hOff * lat.x, tz = targetLens.z + hOff * lat.z;
            let dx = tx - it.x, dz = tz - it.z;
            const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
            raysToEmit.push({ dx, dz, tag: 'fCone', aimLensId: targetLens.id });
          }
        } else {
          // 没有透镜：发出 ±50° 扇形散射光（17 条），展示发散光与反射规律
          for (let k = 0; k < 17; k++) {
            const aOff = -50 + (100 * k) / 16;
            const d = dirFromAngle((it.angle || 0) + aOff);
            raysToEmit.push({ dx: d.x, dz: d.z, tag: 'fFan', aimLensId: null });
          }
        }
        for (const r of raysToEmit) {
          const p = localToWorld(it, 0, 0); // 严格从基准面 x_local=0 发出，保证 u 与像距 v 严格满足 1/u+1/v=1/f
          sources.push({
            x: p.x, z: p.z, dx: r.dx, dz: r.dz, intensity: r.tag === 'fCone' ? 0.55 : 0.38,
            nCur: 1.0, colorHex: c.hex, colorKey: c.key, sourceId: it.id, kindTag: r.tag, aimLensId: r.aimLensId, depth: 0
          });
        }
      } else if (it.type === 'candle' && it.mode !== 'off' && it.mode !== 'card') {
        // 点燃的蜡烛：1) 向四周均匀发射 36 条烛焰暖色光线（展示向四周发光与遮挡）
        //              2) 若附近有凸透镜，向透镜口径发一束 17 条成像光束锥（确保成像会聚清晰可读）
        const c = colorObj('flame');
        const p = localToWorld(it, 0, 0);
        for (let k = 0; k < 36; k++) {
          const d = dirFromAngle(k * 10 + 2);
          sources.push({ x: p.x + d.x * 15, z: p.z + d.z * 15, dx: d.x, dz: d.z, intensity: 0.34, nCur: 1.0, colorHex: c.hex, colorKey: c.key, sourceId: it.id, kindTag: 'candleOmni', depth: 0 });
        }
        for (const L of items) {
          if (!L || L.deleted || L.type !== 'lens') continue;
          const dist = Math.hypot(L.x - it.x, L.z - it.z);
          if (dist > 520 || dist < 20) continue;
          const rA = (L.aperture || 40) / 2;
          const laRad = (L.angle || 0) * DEG;
          const lx = Math.sin(laRad), lz = Math.cos(laRad);
          for (let k = 0; k < 17; k++) {
            const hOff = -rA + (2 * rA * k) / 16;
            const tx = L.x + hOff * lx, tz = L.z + hOff * lz;
            let dx = tx - p.x, dz = tz - p.z;
            const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
            sources.push({ x: p.x + dx * 15, z: p.z + dz * 15, dx, dz, intensity: 0.42, nCur: 1.0, colorHex: c.hex, colorKey: c.key, sourceId: it.id, kindTag: 'candleCone', aimLensId: L.id, depth: 0 });
          }
          break; // 只为主前方最近一颗透镜加成像光束锥
        }
      }
    }
    return sources;
  }

  /**
   * 主追迹入口：traceScene(items, options) -> {
   *   paths: [{ pts:[{x,z}...], segEnds:[bool endOnSurface...], colorHex, intensity, sourceId, kindTag }],
   *   reflections: [{ itemId, x, z, nx, nz, dxIn, dzIn, dxOut, dzOut, angleInDeg, angleOutDeg, colorHex, kindTag }],
   *   screenHits: { [screenItemId]: [{ localZ, intensity, colorHex, sourceId, kindTag }] },
   *   spotHits: [{ x, z, intensity, colorHex, kind }],   // 非屏幕实体上的落点亮斑（笔身、挡板背面、演示仪刻度板、镜背等）
   *   glassEvents: [...],
   *   stats: { pathCount, segmentCount, truncated }
   * }
   */
  function traceScene(items, options) {
    const opts = options || {};
    const maxDepth = opts.maxDepth || 10;
    const minIntensity = opts.minIntensity != null ? opts.minIntensity : 0.007;
    const maxSegments = opts.maxSegments || 2200;
    const boundX = opts.boundX || 1050, boundZ = opts.boundZ || 720;

    const { segs, circles } = buildColliders(items, opts);
    const itemById = {};
    (items || []).forEach(it => { if (it) itemById[it.id] = it; });

    const queue = buildSourceRays(items, opts).map(r => ({ seed: r, start: { x: r.x, z: r.z }, ray: r }));
    const paths = [];
    const reflections = [];
    const glassEvents = [];
    const screenHits = {};
    const spotHits = [];
    let segCount = 0, truncated = false, cursor = 0;

    // 最大路径条数预算保护（蜡烛多光束+多次分光时安全限流，优先级：先主轴光与强分支后弱分支）
    const MAX_PATHS = opts.maxPaths || 900;

    while (cursor < queue.length) {
      if (paths.length >= MAX_PATHS || segCount >= maxSegments) { truncated = true; break; }
      const job = queue[cursor++];
      const r = job.ray;
      if (r.intensity < minIntensity || r.depth > maxDepth) continue;

      let px = job.overrideStart ? job.overrideStart.x : r.x;
      let pz = job.overrideStart ? job.overrideStart.z : r.z;
      let dx = r.dx, dz = r.dz;
      let nCur = r.nCur || 1.0;
      let inten = r.intensity;
      const pts = [{ x: px, z: pz }];
      const segSurface = []; // 每个点段结束后是否撞到实体表面（决定光束末端是否淡出）
      const segIntens = [];  // 每一段的真实光强（经反射率/透过率逐步衰减）

      let localBounces = 0;
      while (localBounces < 14) {
        localBounces++;
        // 找最近交点
        let best = null;
        for (let i = 0; i < segs.length; i++) {
          const hit = intersectSegment(px, pz, dx, dz, segs[i]);
          if (hit && (!best || hit.t < best.t)) best = Object.assign({ collider: segs[i], ctype: 'seg' }, hit);
        }
        for (let j = 0; j < circles.length; j++) {
          const hit = intersectCircle(px, pz, dx, dz, circles[j]);
          if (hit && (!best || hit.t < best.t)) best = Object.assign({ collider: circles[j], ctype: 'circle' }, hit);
        }

        const endSegIndex = pts.length - 1;
        segIntens[endSegIndex] = inten;
        if (!best) {
          const tExit = exitDistance(px, pz, dx, dz, boundX, boundZ);
          pts.push({ x: px + dx * tExit, z: pz + dz * tExit });
          segSurface[endSegIndex] = false; // 末端自由射出，柔和淡出
          segCount++;
          break;
        }

        // 推进到命中点
        pts.push({ x: best.x, z: best.z });
        segSurface[endSegIndex] = true;   // 打到实体：光束一直画到实体表面
        segCount++;

        const col = best.collider;
        const keyItem = itemById[col.itemId];

        if (col.kind === 'screen') {
          const itRef = itemById[col.itemId];
          // 计算命中点在光屏局部横向位置 localZ（沿局部 +Z）
          const loc = worldToLocal(itRef, best.x, best.z);
          if (!screenHits[col.itemId]) screenHits[col.itemId] = [];
          if (screenHits[col.itemId].length < 240) {
            screenHits[col.itemId].push({
              localZ: loc.lz, intensity: inten, colorHex: r.colorHex,
              sourceId: r.sourceId, kindTag: r.kindTag, aimLensId: r.aimLensId || null
            });
          }
          // 光屏不透光，光线终止于白卡表面
          break;
        }

        if (col.kind === 'mirror' || col.kind === 'mirrorDouble') {
          // 法线统一朝向入射侧（保证 d·N < 0）
          let nx = col.nx, nz = col.nz;
          if (dx * nx + dz * nz > 0) {
            if (col.kind === 'mirror') {
              // 平面镜背面（非双面镜）：背板吸收挡光，在镜背留下暗落点（这里不画亮斑，只表示光被挡住）
              break;
            }
            nx = -nx; nz = -nz;
          }
          const out = reflect2(dx, dz, nx, nz);
          const inAng = Math.acos(clamp(-(dx * nx + dz * nz), -1, 1)) / DEG;
          // 反射光线从 O 射向外部，法线 N 也指向入射侧外部，二者夹角 = acos(out·N)
          const outAng = Math.acos(clamp(out.x * nx + out.z * nz, -1, 1)) / DEG;
          reflections.push({
            itemId: col.itemId, x: best.x, z: best.z, nx, nz,
            dxIn: dx, dzIn: dz, dxOut: out.x, dzOut: out.z,
            angleInDeg: inAng, angleOutDeg: outAng, colorHex: r.colorHex, sourceId: r.sourceId, kindTag: r.kindTag
          });
          // 反射损耗 ~4%，同时若原光强度很低避免无限微弱回弹
          const reflInten = inten * (col.itemId && keyItem && keyItem.albedo != null ? keyItem.albedo : 0.94);
          // 把剩余段作为当前折线的延续继续追迹（不分裂，路径更连贯易读！）
          inten = reflInten;
          dx = out.x; dz = out.z;
          px = best.x + dx * 0.16; pz = best.z + dz * 0.16;
          if (inten < minIntensity || r.depth + localBounces >= maxDepth) break;
          continue;
        }

        if (col.kind === 'lens') {
          const itRef = itemById[col.itemId] || { x: best.x, z: best.z, angle: 0, f: 150 };
          const aRad = (itRef.angle || 0) * DEG;
          const uAxX = Math.cos(aRad), uAxZ = -Math.sin(aRad);
          const refr = lensRefract2(dx, dz, itRef, best.x, best.z, uAxX, uAxZ);
          dx = refr.x; dz = refr.z;
          inten *= 0.95;
          px = best.x + dx * 0.2; pz = best.z + dz * 0.2;
          if (r.depth + localBounces >= maxDepth || inten < minIntensity) break;
          continue;
        }

        if (col.kind === 'glassInterface') {
          // 界面法线 N 指向光线所在介质一侧（使 d·N < 0）
          let nx = col.nx, nz = col.nz;
          const enteringGlass = (nCur < 1.3); // 当前在空气，射向玻璃界面
          if (dx * nx + dz * nz > 0) { nx = -nx; nz = -nz; }
          // 校验：进入玻璃时外法线应指向空气（N·d < 0 已保证）；玻璃内射向空气时 nCur=1.5
          const n1 = nCur, n2 = nCur < 1.3 ? 1.5 : 1.0;
          const cosi = clamp(-(dx * nx + dz * nz), -1, 1);
          const dRefl = reflect2(dx, dz, nx, nz);
          const dRefr = refract2(dx, dz, nx, nz, n1, n2);
          const R = col.R != null ? col.R : 0.5;

          // 主透射分支（继续走当前折线，让透射光保持连贯一条线）：若全反射则走反射
          if (!dRefr) {
            // 全反射：光在玻璃内弹回
            glassEvents.push({ type: 'tir', itemId: col.itemId, x: best.x, z: best.z, angleDeg: Math.acos(cosi) / DEG });
            inten *= 0.96;
            dx = dRefl.x; dz = dRefl.z;
            px = best.x + dx * 0.2; pz = best.z + dz * 0.2;
            if (inten < minIntensity || r.depth + localBounces >= maxDepth) break;
            continue;
          }

          // 分裂出弱反射/次反射支路（推入队列作为独立折线，深度 +1）
          const reflIntensity = inten * R;
          glassEvents.push({
            type: 'split', itemId: col.itemId, iface: col.iface, x: best.x, z: best.z,
            angleInDeg: Math.acos(cosi) / DEG, R, enteringGlass, n1, n2
          });
          if (reflIntensity >= minIntensity && r.depth < maxDepth - 1 && paths.length + queue.length - cursor < MAX_PATHS) {
            // 用 custom 参数启动一条新折线：通过种子 ray 字段覆盖方向/位置/折射率/强度
            const nx0 = best.x + dRefl.x * 0.16, nz0 = best.z + dRefl.z * 0.16;
            const seedRay = {
              x: nx0, z: nz0, dx: dRefl.x, dz: dRefl.z, intensity: reflIntensity, nCur: n1, depth: r.depth + 1,
              colorHex: r.colorHex, colorKey: r.colorKey, sourceId: r.sourceId,
              kindTag: r.kindTag + '_refl', aimLensId: r.aimLensId || null
            };
            queue.push({ seed: seedRay, overrideStart: { x: best.x + dRefl.x * 0.16, z: best.z + dRefl.z * 0.16 }, ray: seedRay });
          }

          // 透射分支走当前折线继续向前（进入玻璃后 nCur 变为 1.5，射出玻璃后 nCur 恢复 1.0）
          nCur = n2;
          inten *= (1 - R) * 0.985;
          dx = dRefr.x; dz = dRefr.z;
          px = best.x + dx * 0.2; pz = best.z + dz * 0.2;
          if (inten < minIntensity || r.depth + localBounces >= maxDepth) break;
          continue;
        }

        // 圆障碍或挡板外壳：被实体挡住，在表面留一个柔光亮斑
        if (col.kind === 'blocker' || col.kind === 'boardBlock') {
          // 撞击点记下一个小落点光斑（打在半圆刻度板上尤其有感觉）
          const strength = inten;
          if (strength > 0.04 && spotHits.length < 500) {
            spotHits.push({ x: best.x, z: best.z, intensity: strength, colorHex: r.colorHex, kind: col.kind, itemId: col.itemId });
          }
          break;
        } else {
          // penBody, candleBody 等圆柱实体：被挡，留光斑
          if (inten > 0.04 && spotHits.length < 500) {
            spotHits.push({ x: best.x, z: best.z, intensity: inten, colorHex: r.colorHex, kind: col.kind, itemId: col.itemId });
          }
          break;
        }
      }

      // 过滤掉过短或退化的路径
      const cleanPts = [pts[0]];
      const cleanSurface = [];
      const cleanIntens = [];
      for (let i = 1; i < pts.length; i++) {
        const prev = cleanPts[cleanPts.length - 1];
        if (Math.hypot(pts[i].x - prev.x, pts[i].z - prev.z) > 0.25) {
          cleanPts.push(pts[i]);
          cleanSurface.push(segSurface[i - 1] !== false);
          cleanIntens.push(segIntens[i - 1] != null ? segIntens[i - 1] : r.intensity);
        }
      }
      if (cleanPts.length >= 2) {
        paths.push({
          pts: cleanPts, segSurface: cleanSurface, segIntens: cleanIntens,
          colorHex: r.colorHex, intensity: r.intensity, sourceId: r.sourceId, kindTag: r.kindTag
        });
      }
    }

    // 光屏 hits 清理到每个 item._hits 由调用方完成（纯函数不修改 item）
    return {
      paths, reflections, glassEvents, screenHits, spotHits,
      stats: {
        pathCount: paths.length,
        segmentCount: segCount,
        colliderSegs: segs.length,
        colliderCircles: circles.length,
        truncated
      }
    };
  }

  /**
   * 平面镜/半反玻璃的镜像点（平面镜成像对称原理辅助）：
   * 给定物点 (x, z) 与镜片 item（镜面/玻璃前反射面法线沿局部 +X），求镜面对称点坐标。
   */
  function mirrorImagePoint(item, wx, wz, offsetFromCenter) {
    const loc = worldToLocal(item, wx, wz);
    // 反射面位于局部 x = offset（默认 0，半反玻璃前镀膜面为 +thk/2）
    const off = offsetFromCenter || 0;
    const mirroredLx = 2 * off - loc.lx;
    return localToWorld(item, mirroredLx, loc.lz);
  }

  /**
   * 光具座吸附辅助：
   * 判断位置 (wx, wz) 是否可吸附到某光具座导轨；可吸附则返回 { bench, lx, worldX, worldZ, scalePosCm }
   */
  function findBenchSnap(benchItems, wx, wz, snapRadiusMm) {
    const radius = snapRadiusMm || 60;
    let best = null;
    for (const b of benchItems) {
      if (!b || b.deleted || b.type !== 'bench') continue;
      const loc = worldToLocal(b, wx, wz);
      const halfL = 470;
      if (Math.abs(loc.lx) <= halfL && Math.abs(loc.lz) <= radius) {
        if (!best || Math.abs(loc.lz) < Math.abs(best.lz)) {
          const wp = localToWorld(b, loc.lx, 0);
          // 导轨刻度：局部 x=-470mm 对应标尺 0 cm，+470 对应 94 cm（尺全长 94cm 标记）
          best = { bench: b, lx: clamp(loc.lx, -468, 468), lz: loc.lz, worldX: wp.x, worldZ: wp.z, scaleCm: (loc.lx + 470) / 10, benchAngle: b.angle || 0 };
        }
      }
    }
    return best;
  }

  /**
   * 薄透镜理论成像公式数据（供光屏观察窗读数与文字描述）
   */
  function lensImagingInfo(fSigned, uMm) {
    const f = fSigned;
    const u = Math.max(0.1, uMm);
    if (Math.abs(u - f) < 0.05 && f > 0) {
      return { u, f, v: Infinity, m: Infinity, type: 'nofocus', label: 'u = f：折射光平行射出，不成像' };
    }
    const invV = 1 / f - 1 / u;
    const v = 1 / invV;
    if (v > 0) {
      const m = v / u;
      const kind = m > 1.03 ? '倒立放大实像' : (m < 0.97 ? '倒立缩小实像' : '倒立等大实像');
      return { u, f, v, m, real: true, label: kind };
    } else {
      const m = v / u; // 负数
      const mag = Math.abs(m);
      return { u, f, v, m, real: false, mag, label: '正立' + (mag > 1.03 ? '放大' : (mag < 0.97 ? '缩小' : '等大')) + '虚像' };
    }
  }

  const API = {
    COLORS, colorObj, dirFromAngle, angleFromDir, localToWorld, worldToLocal,
    reflect2, refract2, lensRefract2, buildColliders, buildSourceRays,
    traceScene, mirrorImagePoint, findBenchSnap, lensImagingInfo,
    intersectSegment, intersectCircle
  };

  root.OpticsSandboxPhysics = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
