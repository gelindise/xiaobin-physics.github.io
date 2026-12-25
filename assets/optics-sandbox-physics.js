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
    flame: { hex: '#ff9a2e', key: 'flame', name: '烛焰光' },
    white: { hex: '#ffffff', key: 'white', name: '白光' },
    yellow:{ hex: '#ffd60a', key: 'yellow', name: '黄光' }
  };
  function colorObj(key) { return COLORS[key] || COLORS.red; }

  // 教材七色光谱波长（与 optics-ext-kernels 保持一致）
  const SPECTRUM7 = [
    { key: 'red',    name: '红', lambda: 656.3, hex: '#ff2314' },
    { key: 'orange', name: '橙', lambda: 605.0, hex: '#ff8c0a' },
    { key: 'yellow', name: '黄', lambda: 580.0, hex: '#ffd60a' },
    { key: 'green',  name: '绿', lambda: 530.0, hex: '#1fe056' },
    { key: 'blue',   name: '蓝', lambda: 470.0, hex: '#2470ff' },
    { key: 'indigo', name: '靛', lambda: 442.0, hex: '#4636ff' },
    { key: 'violet', name: '紫', lambda: 405.0, hex: '#932aff' }
  ];
  const INVISIBLE_BANDS = [
    { key: 'ir1', name: '近红外I', lambda: 780, hex: '#ff2a1a' },
    { key: 'ir2', name: '近红外II', lambda: 920, hex: '#ff2a1a' },
    { key: 'uv',  name: '紫外', lambda: 365, hex: '#932aff' }
  ];
  const LAMBDA_REF = 589.3;
  // 柯西色散 n(λ) = nBase + 0.0105*strength*((λ0/λ)^2 - 1)；strength 默认高色散棱镜玻璃 7（0 为无色散对照）
  function cauchyN(lambdaNm, nBase, strength) {
    const n0 = nBase != null ? nBase : 1.5;
    const st = strength != null ? strength : 7;
    const r = LAMBDA_REF / (lambdaNm || LAMBDA_REF);
    return n0 + 0.0105 * st * (r * r - 1);
  }
  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
  function srgbEnc(v) { v = clamp01(v); return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; }
  function srgbDec(v) { v = clamp01(v); return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  function hexToLinRGB(hex) {
    const h = String(hex || '#ffffff').replace('#', '');
    return [srgbDec(parseInt(h.slice(0, 2), 16) / 255 || 0), srgbDec(parseInt(h.slice(2, 4), 16) / 255 || 0), srgbDec(parseInt(h.slice(4, 6), 16) / 255 || 0)];
  }
  function linRGBToHex(rgb) {
    const t = v => Math.round(clamp01(srgbEnc(v)) * 255).toString(16).padStart(2, '0');
    return '#' + t(rgb[0]) + t(rgb[1]) + t(rgb[2]);
  }
  function tintHex(hex, scale) {
    if (!scale) return hex;
    if (Math.abs(scale[0] - 1) < 1e-6 && Math.abs(scale[1] - 1) < 1e-6 && Math.abs(scale[2] - 1) < 1e-6) return hex;
    const c = hexToLinRGB(hex);
    return linRGBToHex([c[0] * scale[0], c[1] * scale[1], c[2] * scale[2]]);
  }
  // 确定性微面伪随机（微面碰撞法线与三维网格外观共用同一种子序列）
  function seededUnit(j, seed) {
    let t = (Math.imul(j + 1, 2654435761) ^ Math.imul(seed || 7, 2246822519)) >>> 0;
    t ^= t >>> 15; t = Math.imul(t, 2246822519) >>> 0; t ^= t >>> 13;
    return (t >>> 0) / 4294967296;
  }
  function segNormalOut(a, b, nxHint, nzHint) {
    let nx = -(b.z - a.z), nz = (b.x - a.x);
    const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
    if (nxHint != null && (nx * nxHint + nz * nzHint) < 0) { nx = -nx; nz = -nz; }
    return { x: nx, z: nz };
  }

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
    const f = (lensItem.fSigned != null) ? lensItem.fSigned : (lensItem.concave ? -Math.abs(lensItem.f || 150) : Math.abs(lensItem.f || 150));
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
          const rA = it.lensStyle === 'round15' ? (it.rA || 44) : ((it.aperture || 40) / 2);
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
          const hw = (it.type === 'screen' ? ((it.wMm || (it.big ? 200 : 100)) / 2) : (it.wMm ? it.wMm / 2 : 40));
          const a = localToWorld(it, 0, -hw), b = localToWorld(it, 0, hw);
          const n = dirFromAngle(it.angle || 0);
          addSeg(a, b, {
            kind: 'screen', itemId: it.id, label: '光屏',
            nx: n.x, nz: n.z, halfW: hw, halfH: (it.type === 'screen' ? (it.hMm || (it.big ? 160 : 112)) / 2 : 40)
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

        // ===== 新增拓展器材碰撞体（光学沙盒 35 底层类型） =====
        case 'thermoDigital':
        case 'thermoRed': {
          // 感温泡碰撞圆置于光轴高度（BEAM_Y）平面投影上，半径 bulbR（默认 16mm 便于精准接光，面板可调小）
          const br = it.bulbR != null ? it.bulbR : 16;
          circles.push({ cx: it.x, cz: it.z, r: br, kind: 'thermoBulb', itemId: it.id, label: '感温泡' });
          break;
        }
        case 'eyeModel': {
          // 眼球壳体不透明挡外部平行光（眼球自带的演示光束由 trace3DDevices 独立三维计算）
          circles.push({ cx: it.x, cz: it.z, r: 70, kind: 'eyeShell', itemId: it.id, label: '眼球模型壳体' });
          break;
        }
        case 'pinhole': {
          // 小孔板：支持单孔或 2×2 四孔（沿 z 横向排列开孔位置供水平 2D 光线通过）
          const hw = (it.wMm || 110) / 2, hr = clamp((it.holeMm != null ? it.holeMm : 5) / 2, 0.6, 20);
          const n = dirFromAngle(it.angle || 0);
          const holesZ = it.holeCount === 4 ? [-(it.holeSep || 20), (it.holeSep || 20)] : [0];
          const sortedZ = holesZ.slice().sort((a, b) => a - b);
          let prevZ = -hw;
          for (const cz of sortedZ) {
            if (cz - hr > prevZ) addSeg(localToWorld(it, 0, prevZ), localToWorld(it, 0, cz - hr), { kind: 'blocker', itemId: it.id, label: '小孔板遮光板', nx: n.x, nz: n.z });
            prevZ = cz + hr;
          }
          if (prevZ < hw) addSeg(localToWorld(it, 0, prevZ), localToWorld(it, 0, hw), { kind: 'blocker', itemId: it.id, label: '小孔板遮光板', nx: n.x, nz: n.z });
          break;
        }
        case 'roughBoard': {
          // 漫反射镜 / 粗糙反射板：真实微面折线（40 段锯齿微面，每段法线局部偏转，严格满足微面 i=r）
          const hw = (it.wMm || 150) / 2;
          const rough = clamp(it.rough != null ? it.rough : 0.65, 0, 1);
          const nAvg = dirFromAngle(it.angle || 0);
          const NSEG = 44;
          let prev = localToWorld(it, 0, -hw);
          const baseAng = (it.angle || 0) * DEG; // 法线在水平面内角度（dirFromAngle 系：angle 增 -> 法线 (cos,-sin)）
          for (let k = 1; k <= NSEG; k++) {
            const lz = -hw + (2 * hw * k) / NSEG;
            // 表面局部 lx 起伏与法线倾角联动：法线偏角 δ ∝ rough，锯齿横向起伏 ε ∝ δ
            const dev = (seededUnit(k, it.seed || 11) * 2 - 1) * rough * 52; // 单微面法线最大偏 ±52°
            const lxNext = (seededUnit(k * 3, it.seed || 11) - 0.5) * rough * 5.5;
            const pNext = localToWorld(it, lxNext, lz);
            const nx = Math.cos(baseAng - dev * DEG), nz = -Math.sin(baseAng - dev * DEG);
            addSeg(prev, pNext, { kind: 'mirrorDouble', itemId: it.id, label: '漫反射微面', nx, nz, isRoughFacet: true });
            prev = pNext;
          }
          break;
        }
        case 'sphericalMirror': {
          // 双面球面镜：局部 +X 面型由 face ('concave'|'convex') 决定，另一面为相反面型（真双面镜）
          // 凹面镜凹口朝局部 +X：顶点 lx=0，镜面点 lx = sag(lz) = R - sqrt(R^2 - lz^2)（向 -X 凹进，反射圆心在 +X 侧 lx=+R）
          // 凸面镜凸面朝局部 +X：顶点 lx=0，镜面点 lx = -sag(lz)（向 +X 凸出，圆心在 -X 侧）
          const hw = (it.wMm || 150) / 2;
          const Rc = Math.max(90, it.Rmm || 240);
          const effHw = Math.min(hw, Rc * 0.62);
          const NARC = 48;
          const concaveFront = it.face !== 'convex'; // 默认局部 +X 面为凹面
          const signCurve = concaveFront ? 1 : -1;
          let prev = null;
          for (let k = 0; k <= NARC; k++) {
            const lz = -effHw + (2 * effHw * k) / NARC;
            const lx = signCurve * (Rc - Math.sqrt(Math.max(1, Rc * Rc - lz * lz)));
            const cur = localToWorld(it, lx, lz);
            if (prev) {
              // 曲面在该点的法线：指向圆心方向（圆心在局部 (signCurve*Rc, 0)）
              const midZ = (prev.pt.z + cur.z) * 0.5, midX = (prev.pt.x + cur.x) * 0.5;
              const cC = localToWorld(it, signCurve * Rc, 0);
              let nx = cC.x - midX, nz = cC.z - midZ;
              const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
              // 双面镜：正反两面均可反射，但符号定向到指向局部 +X（前入射面）或自动翻转在 trace 中处理
              addSeg(prev.pt, cur, { kind: 'mirrorDouble', itemId: it.id, label: concaveFront ? '凹面镜弧面' : '凸面镜弧面', nx, nz, isCurvedMirror: true, curveR: Rc });
            }
            prev = { pt: cur, lx, lz };
          }
          break;
        }
        case 'rectGlass': {
          // 平行玻璃砖 / 长方形透镜：矩形四边介质界面（局部 lx ∈ [-thk/2, thk/2], lz ∈ [-wMm/2, wMm/2]）
          const thk = clamp(it.thk || 45, 5, 160), hw = (it.wMm || 150) / 2;
          const nIn = it.n || 1.5;
          const cor = [[thk / 2, -hw], [thk / 2, hw], [-thk / 2, hw], [-thk / 2, -hw]];
          for (let i = 0; i < 4; i++) {
            const a = localToWorld(it, cor[i][0], cor[i][1]), b = localToWorld(it, cor[(i + 1) % 4][0], cor[(i + 1) % 4][1]);
            const n = segNormalOut(a, b, -localToWorld({x:0,z:0,angle:it.angle},0,0).x, null);
            const cMidLx = cor[i][0] + (cor[(i + 1) % 4][0] - cor[i][0]) * 0.5;
            const outW = localToWorld(it, cMidLx + (cMidLx >= 0 ? 2 : -2), cor[i][1]);
            // 外法线：远离砖中心的方向
            const cW = localToWorld(it, 0, 0);
            let nx = (a.x + b.x) / 2 - cW.x, nz = (a.z + b.z) / 2 - cW.z;
            const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
            addSeg(a, b, { kind: 'glassInterface', mediumId: it.id, nInside: nIn, nOutside: 1.0, iface: i, R: 0, itemId: it.id, label: '平行玻璃砖', nx, nz });
          }
          break;
        }
        case 'triPrism': {
          // 三棱镜：顶点在局部 ( -hBase/2? ) —— 统一：顶角在局部 (lx = -Rcirc? ) 用等腰三角形：顶角 (x= -hA, z=0)? 为让重心在 x=0：
          // 等腰三角形：顶角 T 在局部 (-H*2/3, 0)，底边在 x = +H/3，底边半宽 halfB（底边朝局部 -X 偏折方向：底边在局部 +X 侧 => 出射光向 +X（底边）偏折！）
          const A = (it.apexDeg || 60) * DEG;
          const halfB = (it.wMm || 120) / 2; // 底边半宽 mm
          const hTri = halfB / Math.tan(A / 2); // 顶角到底边的高 mm
          // 质心横坐标 0：顶点 x = -2*hTri/3，底边 x = +hTri/3（底边在局部 +X 侧！）
          const pT = localToWorld(it, -2 * hTri / 3, 0);
          const pBL = localToWorld(it, hTri / 3, -halfB);
          const pBR = localToWorld(it, hTri / 3, halfB);
          const ptsT = [[pT, pBL], [pBL, pBR], [pBR, pT]];
          const nIn = it.n || 1.5;
          const disp = it.dispersion !== false;
          for (let i = 0; i < 3; i++) {
            const a = ptsT[i][0], b = ptsT[i][1];
            // 三角形外法线 = 远离重心
            let nx = -(b.z - a.z), nz = (b.x - a.x);
            const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
            const cx = (a.x + b.x) / 2, cz = (a.z + b.z) / 2;
            if (nx * (cx - it.x) + nz * (cz - it.z) < 0) { nx = -nx; nz = -nz; }
            addSeg(a, b, {
              kind: 'glassInterface', mediumId: it.id, nInside: nIn, nBase: nIn, nOutside: 1.0,
              dispersion: disp, strength: it.strength != null ? it.strength : 7,
              iface: i, R: 0, itemId: it.id, label: i === 1 ? '三棱镜底面' : '三棱镜侧面', nx, nz
            });
          }
          break;
        }
        case 'semiGlass': {
          // 半圆透镜：圆心 O 在局部 (0,0)，平边在局部 x=0（lz ∈ [-R, +R]），圆弧朝局部 +X 凸出
          const R = clamp((it.wMm || 100) / 2, 20, 130);
          const nIn = it.n || 1.5;
          const NSEG = 180;
          const poly = [];
          for (let i = 0; i <= NSEG; i++) {
            const th = -Math.PI / 2 + Math.PI * (i / NSEG);
            poly.push({ lx: R * Math.cos(th), lz: R * Math.sin(th) });
          }
          for (let i = 0; i < poly.length - 1; i++) {
            const a = localToWorld(it, poly[i].lx, poly[i].lz), b = localToWorld(it, poly[i + 1].lx, poly[i + 1].lz);
            let nx = (a.x + b.x) / 2 - it.x, nz = (a.z + b.z) / 2 - it.z;
            const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
            addSeg(a, b, { kind: 'glassInterface', mediumId: it.id, nInside: nIn, nOutside: 1.0, iface: 'arc', R: 0, itemId: it.id, label: '半圆砖圆弧面', nx, nz, exactArcNormal: true, centerX: it.x, centerZ: it.z });
          }
          const fa = localToWorld(it, 0, -R), fb = localToWorld(it, 0, R);
          const nFlat = dirFromAngle(it.angle || 0);
          addSeg(fa, fb, { kind: 'glassInterface', mediumId: it.id, nInside: nIn, nOutside: 1.0, iface: 'flat', R: 0, itemId: it.id, label: '半圆砖平边面', nx: -nFlat.x, nz: -nFlat.z });
          break;
        }
        case 'waterCup': {
          // 色素水杯（俯视圆截面）：72 边形水体界面 + 比尔-朗伯吸收 kRGB
          const rC = it.rMm || 41; // Ø82mm 玻璃杯内径半径 41
          const drops = it.drops || {};
          const kRGB = pigmentAbsorbK(drops, it.waterMl || 150);
          const N = 72, ptsC = [];
          for (let i = 0; i < N; i++) {
            const th = (Math.PI * 2 * i) / N;
            ptsC.push(localToWorld(it, rC * Math.cos(th), rC * Math.sin(th)));
          }
          const nIn = 1.333;
          for (let i = 0; i < N; i++) {
            const a = ptsC[i], b = ptsC[(i + 1) % N];
            let nx = (a.x + b.x) / 2 - it.x, nz = (a.z + b.z) / 2 - it.z;
            const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
            addSeg(a, b, { kind: 'glassInterface', mediumId: it.id, nInside: nIn, nOutside: 1.0, kRGB, iface: i, R: 0, itemId: it.id, label: '水杯液体界面', nx, nz });
          }
          break;
        }
        case 'waterTank': {
          // 玻璃水槽水平截面水体矩形：局部宽 wMm（默认 260mm 沿局部 Z）、深 dMm（默认 150mm 沿局部 X，前后壁间距）
          const hw = (it.wMm || 260) / 2, hd = (it.dMm || 150) / 2;
          const cor = [[hd, -hw], [hd, hw], [-hd, hw], [-hd, -hw]];
          const nIn = it.n || 1.333;
          for (let i = 0; i < 4; i++) {
            const a = localToWorld(it, cor[i][0], cor[i][1]), b = localToWorld(it, cor[(i + 1) % 4][0], cor[(i + 1) % 4][1]);
            let nx = (a.x + b.x) / 2 - it.x, nz = (a.z + b.z) / 2 - it.z;
            const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
            addSeg(a, b, { kind: 'glassInterface', mediumId: it.id, nInside: nIn, nOutside: 1.0, iface: i, R: 0, itemId: it.id, label: '水槽水体界面', nx, nz });
          }
          break;
        }
        case 'expRod': {
          if (it.upright) {
            circles.push({ cx: it.x, cz: it.z, r: 4.5, kind: 'rodBody', itemId: it.id, label: '竖直实验杆' });
          }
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
        if (it.color === 'white') {
          // 平行白光：若实验台上有棱镜，拆成 7 个波长完全重合的平行光束（远处看一道白光，入棱镜后色散分开）
          const hasPrism = items.some(o => o && !o.deleted && o.type === 'triPrism' && o.dispersion !== false);
          if (hasPrism) {
            for (const sp of SPECTRUM7) {
              sources.push({ x: p.x, z: p.z, dx: d.x, dz: d.z, intensity: 0.86, nCur: 1.0, colorHex: sp.hex, colorKey: sp.key, lambdaNm: sp.lambda, sourceId: it.id, kindTag: 'laserWhite', depth: 0 });
            }
            for (const sp of INVISIBLE_BANDS) {
              sources.push({ x: p.x, z: p.z, dx: d.x, dz: d.z, intensity: 1.15, nCur: 1.0, colorHex: sp.hex, colorKey: sp.key, lambdaNm: sp.lambda, sourceId: it.id, kindTag: 'laserInvisible', invisible: true, bandName: sp.name, depth: 0 });
            }
          } else {
            sources.push({ x: p.x, z: p.z, dx: d.x, dz: d.z, intensity: 1.0, nCur: 1.0, colorHex: '#ffffff', colorKey: 'white', lambdaNm: 589.3, sourceId: it.id, kindTag: 'laser', depth: 0 });
          }
        } else {
          const lamMap = { red: 656.3, green: 530, blue: 470 };
          sources.push({ x: p.x, z: p.z, dx: d.x, dz: d.z, intensity: 1.0, nCur: 1.0, colorHex: c.hex, colorKey: c.key, lambdaNm: lamMap[it.color || 'red'] || 656.3, sourceId: it.id, kindTag: 'laser', depth: 0 });
        }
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

      else if (it.type === 'key3Source' && it.on !== false) {
        // 白色三线光源盒：3 路红色船型开关独立控制 ch0/ch1/ch2（默认全开）
        const spacing = clamp(it.spacing != null ? it.spacing : 16, 6, 48);
        const c = colorObj(it.color || 'red');
        const offs = [-spacing, 0, spacing];
        for (let ch = 0; ch < 3; ch++) {
          if (it['ch' + ch] === false) continue;
          const off = offs[ch];
          const p0 = localToWorld(it, 0, off), d = dirFromAngle(it.angle || 0);
          sources.push({ x: p0.x, z: p0.z, dx: d.x, dz: d.z, intensity: 0.95, nCur: 1.0, colorHex: c.hex, colorKey: c.key, lambdaNm: it.color === 'green' ? 530 : (it.color === 'blue' ? 470 : 656.3), sourceId: it.id, kindTag: 'key3Beam', channel: ch, depth: 0 });
        }
      } else if (it.type === 'torch' && it.on !== false) {
        // 彩色手电：三维同心圆环光锥（1+6+12 束），在光屏上投出圆润圆光斑；支持 elevationDeg 俯仰角与 spreadDeg 发散半角
        const c = colorObj(it.color || 'red');
        const hexC = (it.color === 'white') ? '#ffffff' : c.hex;
        const el0 = it.elevationDeg || 0;
        const p = localToWorld(it, 1.5, 0);
        if (it.beamKind === 'beam') {
          // 粗平行光柱：7 束按圆盘截面排布（有直径的平行粗光柱）
          const ptsOff = [[0, 0], [6.5, 0], [-6.5, 0], [0, 6.5], [0, -6.5], [4.6, 4.6], [-4.6, -4.6], [-4.6, 4.6], [4.6, -4.6]];
          const d = dirFromAngle(it.angle || 0);
          for (const off of ptsOff) {
            const pw = localToWorld(it, 1.5, off[0]);
            sources.push({ x: pw.x, z: pw.z, dx: d.x, dz: d.z, slopeY: Math.tan(el0 * DEG), y0: 72 + off[1] * 0.6, intensity: 0.45, nCur: 1.0, colorHex: hexC, colorKey: c.key, sourceId: it.id, kindTag: 'flashBeam', depth: 0 });
          }
        } else {
          const spDeg = clamp(it.spreadDeg != null ? it.spreadDeg : 9, 0.5, 26);
          const rings = it.slim ? [[1, 0, 0], [8, 1.0, 0]] : [[1, 0, 0], [6, 0.48, 0], [12, 1.0, Math.PI / 12]];
          for (const [nR, rFrac, phase] of rings) {
            for (let m = 0; m < nR; m++) {
              const phi = phase + (m / nR) * Math.PI * 2;
              const rAng = spDeg * rFrac;
              const dA = rAng * Math.cos(phi), dE = rAng * Math.sin(phi);
              const d = dirFromAngle((it.angle || 0) + dA);
              const slopeY = Math.tan((el0 + dE) * DEG);
              const weight = Math.pow(Math.cos(rAng * DEG), 2);
              sources.push({ x: p.x, z: p.z, dx: d.x, dz: d.z, slopeY, y0: 72, intensity: (rFrac === 0 ? 0.55 : 0.38 * weight + 0.05), nCur: 1.0, colorHex: hexC, colorKey: c.key, sourceId: it.id, kindTag: 'torchSpot', depth: 0 });
            }
          }
        }
      } else if (it.type === 'dispUnit' && it.on !== false) {
        // 白光色散演示器：白光灯筒发出 7 个波长完全重合的平行光束 + 红外/紫外不可见辐射（沿局部 +X 射向圆台三棱镜）
        const p = localToWorld(it, 0, 0), d = dirFromAngle(it.angle || 0);
        for (const sp of SPECTRUM7) {
          sources.push({ x: p.x, z: p.z, dx: d.x, dz: d.z, intensity: 0.9, nCur: 1.0, colorHex: sp.hex, colorKey: sp.key, lambdaNm: sp.lambda, sourceId: it.id, kindTag: 'dispWhite', depth: 0 });
        }
        for (const sp of INVISIBLE_BANDS) {
          sources.push({ x: p.x, z: p.z, dx: d.x, dz: d.z, intensity: 1.15, nCur: 1.0, colorHex: sp.hex, colorKey: sp.key, lambdaNm: sp.lambda, sourceId: it.id, kindTag: 'dispInvisible', invisible: true, bandName: sp.name, depth: 0 });
        }
      } else if (it.type === 'toyFish' && it.glow !== false) {
        // 玩具鱼表面反射环境光：向四周散射暖橙色柔光（可被平面镜/透镜/玻璃反射折射与成像）
        for (let k = 0; k < 24; k++) {
          const d = dirFromAngle(k * 15 + 4);
          sources.push({ x: it.x + d.x * 18, z: it.z + d.z * 18, dx: d.x, dz: d.z, intensity: 0.26, nCur: 1.0, colorHex: '#ffb347', colorKey: 'warm', sourceId: it.id, kindTag: 'fishScatter', depth: 0 });
        }
      } else if (it.type === 'sightScope' && it.aimOn) {
        // 瞄准观察镜「瞄准线」：沿镜筒轴线射出一条细瞄准光束（物理参与反射/折射，检验瞄准方向）
        const d = dirFromAngle(it.angle || 0);
        const p = localToWorld(it, 1.6, 0);
        sources.push({ x: p.x, z: p.z, dx: d.x, dz: d.z, intensity: 0.85, nCur: 1.0, colorHex: '#38f2ff', colorKey: 'cyan', sourceId: it.id, kindTag: 'sightAim', depth: 0 });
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
  /**
   * 精确非偏振光菲涅尔功率反射率 R = (Rs + Rp) / 2（含全反射 R=1 处理）
   * cosi 为入射角余弦（0~1），n1 入射侧折射率，n2 透射侧折射率
   */
  function fresnelUnpol(cosi, n1, n2) {
    const c = clamp(cosi, 0, 1);
    n1 = Math.max(1e-3, n1 || 1); n2 = Math.max(1e-3, n2 || 1);
    const sinT2 = (n1 / n2) * (n1 / n2) * Math.max(0, 1 - c * c);
    if (sinT2 >= 1) return 1;
    const cost = Math.sqrt(Math.max(0, 1 - sinT2));
    const denS = n1 * c + n2 * cost, denP = n1 * cost + n2 * c;
    const rs = denS > 1e-9 ? (n1 * c - n2 * cost) / denS : 1;
    const rp = denP > 1e-9 ? (n1 * cost - n2 * c) / denP : 1;
    return clamp(0.5 * (rs * rs + rp * rp), 0, 1);
  }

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
    const heatHits = [];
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
      let slopeY = r.slopeY || 0;
      const beamY0 = (opts && opts.beamY) || 72;
      let py = r.y0 != null ? r.y0 : beamY0;
      let nCur = r.nCur || 1.0;
      let curMedium = r.mediumId || '';
      let rgbScale = r.rgbScale ? r.rgbScale.slice() : [1, 1, 1];
      let curKAbs = r.kAbs ? r.kAbs.slice() : null;
      let inten = r.intensity;
      const pts = [{ x: px, y: py, z: pz }];
      const segSurface = [];
      const segIntens = [];
      const segCols = [];
      const activeHex = () => tintHex(r.colorHex, rgbScale);

      let localBounces = 0;
      while (localBounces < 14) {
        localBounces++;
        // 找最近交点
        let best = null;
        for (let i = 0; i < segs.length; i++) {
          const hit = intersectSegment(px, pz, dx, dz, segs[i]);
          if (hit && segs[i].kind === 'screen' && Math.abs(py + slopeY * hit.t - beamY0) > (segs[i].halfH || 56)) continue;
          if (hit && (!best || hit.t < best.t)) best = Object.assign({ collider: segs[i], ctype: 'seg' }, hit);
        }
        for (let j = 0; j < circles.length; j++) {
          const hit = intersectCircle(px, pz, dx, dz, circles[j]);
          if (hit && (!best || hit.t < best.t)) best = Object.assign({ collider: circles[j], ctype: 'circle' }, hit);
        }

        // 推进本段距离并按介质吸收衰减（有吸收介质时切小段呈现颜色渐变）
        const distTravel = best ? best.t : exitDistance(px, pz, dx, dz, boundX, boundZ);
        const pushTravel = (segLen, endFlag, intenVal) => {
          const si = pts.length - 1;
          segIntens[si] = intenVal;
          segCols[si] = activeHex();
          segSurface[si] = endFlag;
          px += dx * segLen; pz += dz * segLen;
          py += slopeY * segLen;
          pts.push({ x: px, y: py, z: pz });
          if (curKAbs) {
            for (let ch = 0; ch < 3; ch++) rgbScale[ch] *= Math.exp(-curKAbs[ch] * segLen);
          }
        };
        if (curKAbs && distTravel > 24) {
          const nCh = Math.min(28, Math.ceil(distTravel / 16));
          const sub = distTravel / nCh;
          for (let c = 0; c < nCh; c++) {
            const isEnd = (c === nCh - 1);
            pushTravel(sub, isEnd ? !!best : true, inten * (isEnd ? 1 : 0.995));
            if (!best || inten * rgbScale[1] < 0.004) break;
          }
          if (!best) { segCount += nCh; break; }
        } else {
          pushTravel(distTravel, !!best, inten);
        }
        segCount++;
        if (!best) break;

        const col = best.collider;
        const keyItem = itemById[col.itemId];

        if (col.kind === 'screen') {
          const itRef = itemById[col.itemId];
          // 计算命中点在光屏局部横向位置 localZ（沿局部 +Z）
          const loc = worldToLocal(itRef, best.x, best.z);
          if (!screenHits[col.itemId]) screenHits[col.itemId] = [];
          if (screenHits[col.itemId].length < 240) {
            screenHits[col.itemId].push({
              localZ: loc.lz, localY: clamp(py - beamY0, -140, 140), intensity: inten, colorHex: activeHex(),
              sourceId: r.sourceId, kindTag: r.kindTag, aimLensId: r.aimLensId || null,
              lambdaNm: r.lambdaNm != null ? r.lambdaNm : null, invisible: !!r.invisible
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
            angleInDeg: inAng, angleOutDeg: outAng, colorHex: activeHex(), sourceId: r.sourceId, kindTag: r.kindTag, isRoughFacet: !!col.isRoughFacet, isCurved: !!col.isCurvedMirror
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
          let nx = col.nx, nz = col.nz;
          if (col.exactArcNormal) {
            nx = best.x - col.centerX; nz = best.z - col.centerZ;
            const anl = Math.hypot(nx, nz) || 1; nx /= anl; nz /= anl;
          }
          if (dx * nx + dz * nz > 0) { nx = -nx; nz = -nz; } // N 指向入射侧
          const mid = col.mediumId || col.itemId;
          const insideNow = (curMedium === mid);
          const enteringGlass = !insideNow; // 兼容旧字段：true 表示从外部进入该介质
          let nInVal = col.nInside != null ? col.nInside : 1.5;
          if (col.dispersion && r.lambdaNm) {
            nInVal = cauchyN(r.lambdaNm, col.nBase != null ? col.nBase : nInVal, col.strength != null ? col.strength : 7);
          }
          const n1 = insideNow ? nInVal : (col.nAmbient != null ? col.nAmbient : nCur);
          const n2 = insideNow ? (col.nOutside != null ? col.nOutside : 1.0) : nInVal;
          const cosi = clamp(-(dx * nx + dz * nz), -1, 1);
          const dRefl = reflect2(dx, dz, nx, nz);
          const dRefr = refract2(dx, dz, nx, nz, n1, n2);
          const R = (col.R != null && col.R > 0) ? Math.min(1, col.R) : fresnelUnpol(cosi, n1, n2);

          if (!dRefr) {
            // 全反射：光仍在原介质内弹回（mediumId 与 nCur 不变！）
            glassEvents.push({ type: 'tir', itemId: col.itemId, x: best.x, z: best.z, angleDeg: Math.acos(cosi) / DEG, n1, n2 });
            inten *= 0.995;
            dx = dRefl.x; dz = dRefl.z;
            px = best.x + dx * 0.2; pz = best.z + dz * 0.2;
            if (inten < minIntensity || r.depth + localBounces >= maxDepth) break;
            continue;
          }

          const angleInDeg = Math.acos(cosi) / DEG;
          const angleOutDeg = Math.acos(clamp(dRefr.x * nx + dRefr.z * nz, -1, 1)) / DEG; // 折射光方向与 -N? 折射光与法线夹角：法线朝入射侧 N，折射光在 -N 半侧，夹角用 -N 或 acos(-dRefr·N)
          const angleRefrDeg = Math.acos(clamp(-(dRefr.x * nx + dRefr.z * nz), -1, 1)) / DEG;
          glassEvents.push({
            type: 'split', itemId: col.itemId, iface: col.iface, x: best.x, z: best.z,
            angleInDeg, angleOutDeg: angleRefrDeg, R, enteringGlass, n1, n2, mediumId: mid,
            lambdaNm: r.lambdaNm || null, sourceId: r.sourceId
          });
          const reflIntensity = inten * R;
          if (reflIntensity >= minIntensity && r.depth < maxDepth - 1 && paths.length + queue.length - cursor < MAX_PATHS) {
            const nx0 = best.x + dRefl.x * 0.16, nz0 = best.z + dRefl.z * 0.16;
            const seedRay = {
              x: nx0, z: nz0, dx: dRefl.x, dz: dRefl.z, slopeY: slopeY, intensity: reflIntensity, nCur: n1, mediumId: curMedium, depth: r.depth + 1,
              colorHex: r.colorHex, colorKey: r.colorKey, sourceId: r.sourceId,
              rgbScale: rgbScale.slice(), kAbs: curKAbs ? curKAbs.slice() : null, lambdaNm: r.lambdaNm || null,
              kindTag: r.kindTag + '_refl', aimLensId: r.aimLensId || null
            };
            queue.push({ seed: seedRay, overrideStart: { x: nx0, z: nz0 }, ray: seedRay });
          }

          // 透射主支路推进到下一介质
          const prevKAbs = curKAbs;
          nCur = n2;
          curMedium = insideNow ? (col.outsideMediumId || '') : mid;
          curKAbs = insideNow ? null : (col.kRGB || null);
          inten *= (1 - R) * (col.transmit != null ? col.transmit : 0.985);
          const prevDx = dx, prevDz = dz;
          dx = dRefr.x; dz = dRefr.z;
          if (Math.abs(slopeY) > 1e-7) {
            // 竖直界面三维 Snell 矢量式（法线 nx,0,nz 水平）：精确更新水平投影方向与高度斜率 slopeY
            const f0 = 1 / Math.hypot(1, slopeY);
            const Dx = prevDx * f0, Dy = slopeY * f0, Dz = prevDz * f0;
            const eta = n1 / n2;
            const cosI = Math.max(0, -(Dx * nx + Dz * nz));
            const k2 = 1 - eta * eta * (1 - cosI * cosI);
            if (k2 > 1e-9) {
              const cosT = Math.sqrt(k2);
              const ox = eta * Dx - (eta * cosI - cosT) * nx;
              const oy = eta * Dy;
              const oz = eta * Dz - (eta * cosI - cosT) * nz;
              const hl = Math.hypot(ox, oz) || 1;
              dx = ox / hl; dz = oz / hl; slopeY = oy / hl;
            }
          }
          px = best.x + dx * 0.2; pz = best.z + dz * 0.2;
          if (inten < minIntensity || r.depth + localBounces >= maxDepth) break;
          continue;
        }

        if (col.kind === 'thermoBulb') {
          // 感温泡吸收光能转化为内能：计入热吸收事件（供温度计升温模型积分）
          if (inten > 0.005 && heatHits.length < 600) {
            heatHits.push({ id: col.itemId, itemId: col.itemId, x: best.x, z: best.z, intensity: inten, lambdaNm: r.lambdaNm || null, colorHex: activeHex() });
          }
          break;
        }
        // 圆障碍或挡板外壳：被实体挡住，在表面留一个柔光亮斑
        if (col.kind === 'blocker' || col.kind === 'boardBlock') {
          // 撞击点记下一个小落点光斑（打在半圆刻度板上尤其有感觉）
          const strength = inten;
          if (strength > 0.04 && spotHits.length < 500) {
            spotHits.push({ x: best.x, z: best.z, intensity: strength, colorHex: activeHex(), kind: col.kind, itemId: col.itemId });
          }
          break;
        } else {
          // penBody, candleBody 等圆柱实体：被挡，留光斑
          if (inten > 0.04 && spotHits.length < 500) {
            spotHits.push({ x: best.x, z: best.z, intensity: inten, colorHex: activeHex(), kind: col.kind, itemId: col.itemId });
          }
          break;
        }
      }

      // 过滤掉过短或退化的路径
      const cleanPts = [pts[0]];
      const cleanSurface = [];
      const cleanIntens = [];
      const cleanCols = [];
      for (let i = 1; i < pts.length; i++) {
        const prev = cleanPts[cleanPts.length - 1];
        if (Math.hypot(pts[i].x - prev.x, pts[i].z - prev.z) > 0.25) {
          cleanPts.push(pts[i]);
          cleanSurface.push(segSurface[i - 1] !== false);
          cleanIntens.push(segIntens[i - 1] != null ? segIntens[i - 1] : r.intensity);
          cleanCols.push(segCols[i - 1] || r.colorHex);
        }
      }
      if (cleanPts.length >= 2) {
        paths.push({
          pts: cleanPts, segSurface: cleanSurface, segIntens: cleanIntens, segColorHex: cleanCols,
          colorHex: cleanCols[0] || r.colorHex, intensity: r.intensity, sourceId: r.sourceId, kindTag: r.kindTag, lambdaNm: r.lambdaNm || null,
          invisible: !!r.invisible, bandName: r.bandName || ''
        });
      }
    }

    // 三维竖直平面器材追迹（光的折射演示仪圆盘光路、眼球晶状体-视网膜光路）：合并到 paths / spotHits
    const dev3 = trace3DDevices(items || [], opts);
    for (const p3 of dev3.paths3D) paths.push(p3);
    for (const s3 of dev3.spots3D) spotHits.push(s3);

    // 小孔成像三维精确追迹（针孔几何投影定像心 + 圆孔衍射忽略下的几何弥散圆定模糊半径与光通量）
    const pin3 = tracePinhole3D(items || [], opts || {});
    for (const pp of pin3.paths3D) paths.push(pp);
    for (const shId of Object.keys(pin3.screenHitsAdd)) {
      if (!screenHits[shId]) screenHits[shId] = [];
      // 已有三维针孔点阵成像的光屏，移除旧 2D 扇形近似在孔中心产生的单点近似亮斑（避免双重叠加）
      screenHits[shId] = screenHits[shId].filter(h => Math.hypot(h.localZ || 0, h.localY || 0) > 0.5 || (h.kindTag || '').indexOf('pinhole') >= 0);
      for (const h of pin3.screenHitsAdd[shId]) screenHits[shId].push(h);
    }

    // 光屏 hits 清理到每个 item._hits 由调用方完成（纯函数不修改 item）
    return {
      paths, reflections, glassEvents, screenHits, spotHits, heatHits, deviceInfo: dev3.info,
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


  // ===========================================================================
  // 拓展物理内核：色素吸收系数、温度计热平衡与光谱功率、三维竖直平面器材追迹
  // ===========================================================================

  // 比尔-朗伯吸收系数 kRGB（单位 mm^-1）：由 pigmentMixRGB 参考透过率换算
  function pigmentAbsorbK(drops, waterMl) {
    const d = drops || {};
    const V = Math.max(30, waterMl || 150);
    const concScale = 100 / V; // 相对 100 mL 基准浓度倍数
    // 各色素对 RGB 三通道的吸收截面（来自实测透过率 -ln(T)/Lref，Lref=60mm）
    const K_REF = {
      blue:   [3.10, 0.94, 0.07],
      red:    [0.07, 2.90, 2.05],
      yellow: [0.04, 0.11, 2.73]
    };
    const out = [0, 0, 0];
    let total = 0;
    for (const key of ['blue', 'red', 'yellow']) {
      const n = d[key] || 0;
      if (n <= 0) continue;
      total += n;
      for (let c = 0; c < 3; c++) out[c] += K_REF[key][c] * (n / 60) * (60 / 60) * concScale * 0.5;
    }
    if (!total) return null;
    // 适度缩放使 1 滴在 80mm 光程后颜色明显而不过曝黑
    return out.map(v => v * 0.22);
  }

  // 黑体光谱（与 optics-ext-kernels 同公式）
  const C2_MK = 1.438776877e-2;
  function planckRel(lambdaNm, tempK) {
    const x = C2_MK / (lambdaNm * 1e-9 * tempK);
    if (x > 700) return 0;
    const ref = Math.exp(C2_MK / (600e-9 * tempK)) - 1;
    return Math.pow(600 / lambdaNm, 5) * (ref / (Math.exp(x) - 1));
  }
  function bandPower(minNm, maxNm, tempK) {
    const n = 40, h = (maxNm - minNm) / n;
    let sum = 0;
    for (let i = 0; i <= n; i++) sum += (i === 0 || i === n ? 0.5 : 1) * planckRel(minNm + i * h, tempK || 3300) * h;
    return sum;
  }
  // 给定位置对应中心波长 posNm（红外区 850~1100nm，可见光 405~700nm，紫外 340nm），等带宽 30nm 窗口的相对吸收功率（红光 656nm = 1.00）
  function thermoBandPowerRel(posNm, tempK) {
    const c = posNm || 656;
    const p = bandPower(c - 15, c + 15, tempK || 3000);
    const pRed = bandPower(656 - 15, 656 + 15, tempK || 3000) || 1;
    return p / pRed;
  }
  // 牛顿冷却热平衡 ODE 积分一步：T_eq = Tenv + kGain*powerRel
  function stepThermoTemp(Tcur, powerRel, dtSec, opts) {
    const o = opts || {};
    const Tenv = o.envTemp != null ? o.envTemp : 22.0;
    const kGain = o.kGain != null ? o.kGain : 3.2;
    const tauSec = o.tauSec != null ? o.tauSec : 26;
    const k = 1 - Math.exp(-Math.max(0, dtSec) / tauSec);
    return Tcur + (Tenv + kGain * (powerRel || 0) - Tcur) * k;
  }

  // 眼球几何与光学参数（供三维模型与光路追迹共用同一数据源，保证模型透镜位置/晶状体厚度/视网膜位置与光路严丝合缝）
  function eyeGeometry(it) {
    const mode = it.mode || 'normal';
    const xLens = -12;                          // 晶状体中心局部 x（mm，模型尺度）
    const xRet0 = 56;                           // 正常眼视网膜局部 x（晶状体到视网膜 68mm）
    const xRet = mode === 'myopia' ? xRet0 + 16 : (mode === 'hyperopia' ? xRet0 - 15 : xRet0);
    const eyeAxisY = it.eyeAxisY || 104;         // 眼球光轴离地高度 mm
    const vTarget = xRet - xLens;               // 当前眼轴长度
    const uObj = (it.uObjMm == null || it.uObjMm === 0 || !isFinite(it.uObjMm)) ? Infinity : Math.abs(it.uObjMm);
    const acc = it.accommodate !== false;
    // 正常眼调焦：1/f = 1/u + 1/v；近视/远视默认晶状体仍处于放松态（看远 f = 68），轴长异常导致焦点偏离视网膜
    let fEye;
    const fRelax = xRet0 - xLens; // 放松态晶状体焦距 68mm
    if (mode === 'normal') {
      if (acc && isFinite(uObj)) fEye = (uObj * fRelax) / (uObj + fRelax);
      else fEye = fRelax;
    } else if (mode === 'myopia') {
      // 近视眼：晶状体折光力偏强或眼轴偏长；看近时轻微调焦，看远时 f 略小
      fEye = isFinite(uObj) ? Math.min(fRelax, (uObj * fRelax) / (uObj + fRelax) * 0.96) : fRelax * 0.94;
    } else {
      fEye = fRelax; // 远视：放松态 f 正常，眼轴过短导致成像在视网膜后
    }
    // 眼前眼镜镜片位置与焦距
    const glasses = it.glasses || 'none';
    const xGlass = xLens - 64; // 角膜前方镜片位置
    const scale = it.glassPowerScale != null ? it.glassPowerScale : 1; // 配镜度数比例：1 恰好矫正，0.5 欠矫，1.5 过矫
    let glassF = null;
    if (glasses === 'concave') glassF = it.glassF != null && it.glassF < 0 ? it.glassF : -203.5 / scale; // 凹透镜发散：近视精确矫正默认焦距
    else if (glasses === 'convex') glassF = it.glassF != null && it.glassF > 0 ? it.glassF : 304.5 / scale; // 凸透镜会聚：远视精确矫正默认焦距
    // 晶状体中心厚度（视觉联动：f 越小越鼓凸！基准 f=68 时厚 15mm，调焦 f 变小到 ~55 时厚到 ~22mm）
    const bulgeK = clamp(fRelax / fEye, 0.6, 1.8);
    const lensThk = 10.5 * bulgeK + 4.5;
    return { mode, xLens, xRet, xRet0, fRelax, fEye, vTarget, uObj, eyeAxisY, xGlass, glasses, glassF, lensThk };
  }

  // 薄透镜折射（局部 (lx, y) 截面，光轴沿 +lx）：与 traceEyeOptics 同向量公式
  function localThinLensRefr(px, py, dx, dy, xL, fS) {
    const yQ = py + ((xL - px) / (Math.abs(dx) < 1e-9 ? 1e-9 : dx)) * dy;
    if (fS == null || Math.abs(fS) > 1e8) return { y: yQ, dx, dy };
    const sgn = dx >= 0 ? 1 : -1;
    const t = fS / Math.max(1e-7, Math.abs(dx) * (sgn * Math.sign(dx || 1)) || Math.abs(dx));
    // 与 lensRefract2 对齐：dirAx = (sgn,0)，dotDAx = dx*sgn = |dx|
    const dotDAx = Math.abs(dx) || 1e-7;
    const tf = fS / dotDAx;
    const Xx = xL + tf * dx, Xy = tf * dy;
    let ox, oy;
    if (fS > 0) { ox = Xx - xL; oy = Xy - yQ; } else { ox = xL - Xx; oy = yQ - Xy; }
    return { y: yQ, dx: ox, dy: oy };
  }

  // 眼球局部多光束追迹（返回局部 (x,y) 折线与视网膜弥散斑指标）
  function eyeLocalTrace(it) {
    const g = eyeGeometry(it);
    const pupilR = it.pupilR || 13.5;
    const xPupil = g.xLens - 10; // 瞳孔平面在晶状体前 10mm
    const N = 9;
    const polylines = [], yRetArr = [];
    for (let k = 0; k < N; k++) {
      const h = -pupilR + (2 * pupilR * k) / (N - 1);
      let px, py, dx, dy;
      if (isFinite(g.uObj)) {
        // 看近处物点 (xLens - uObj, 0)：发散光射向瞳孔各点
        const sx0 = xPupil - g.uObj, sy0 = 0;
        const targetX = g.glassF != null ? g.xGlass : xPupil;
        const targetY = g.glassF != null ? h * 1.22 : h;
        const l = Math.hypot(targetX - sx0, targetY - sy0) || 1;
        px = sx0; py = sy0; dx = (targetX - sx0) / l; dy = (targetY - sy0) / l;
      } else {
        // 看无穷远：平行于光轴的水平光束
        px = g.xGlass - 46; py = h; dx = 1; dy = 0;
      }
      const pts = [{ x: px, y: py }];
      let cx = px, cy = py, cdx = dx, cdy = dy;
      if (g.glassF != null) {
        const r1 = localThinLensRefr(cx, cy, cdx, cdy, g.xGlass, g.glassF);
        pts.push({ x: g.xGlass, y: r1.y });
        const l1 = Math.hypot(r1.dx, r1.dy) || 1;
        cdx = r1.dx / l1; cdy = r1.dy / l1; cx = g.xGlass; cy = r1.y;
      }
      const r2 = localThinLensRefr(cx, cy, cdx, cdy, g.xLens, g.fEye);
      pts.push({ x: g.xLens, y: r2.y });
      const l2 = Math.hypot(r2.dx, r2.dy) || 1;
      cdx = r2.dx / l2; cdy = r2.dy / l2; cx = g.xLens; cy = r2.y;
      const tRet = (g.xRet - cx) / (Math.abs(cdx) < 1e-7 ? 1e-7 : cdx);
      const yRet = cy + tRet * cdy;
      yRetArr.push(yRet);
      const xEnd = g.xRet + 16; // 越过视网膜一点，展示视网膜前交叉后继续散开
      const tEnd = (xEnd - cx) / (cdx || 1e-7);
      pts.push({ x: xEnd, y: cy + tEnd * cdy });
      polylines.push(pts);
    }
    // 用第 3 条和第 N-3 条光线求焦点（避开最边缘光线在晶状体边缘的像差影响）
    const pA = polylines[2], pB = polylines[N - 3];
    const a1 = pA[pA.length - 2], a2 = pA[pA.length - 1];
    const b1 = pB[pB.length - 2], b2 = pB[pB.length - 1];
    const dAx = a2.x - a1.x, dAy = a2.y - a1.y, dBx = b2.x - b1.x, dBy = b2.y - b1.y;
    const den = dAx * dBy - dAy * dBx;
    let fx = NaN;
    if (Math.abs(den) > 1e-9) {
      const t = ((b1.x - a1.x) * dBy - (b1.y - a1.y) * dBx) / den;
      fx = a1.x + t * dAx;
    }
    const blurMm = Math.max(...yRetArr) - Math.min(...yRetArr);
    return Object.assign({}, g, {
      pupilR, xPupil, polylines, yRetArr, focusLocalX: fx,
      focusOffsetVsRetina: isFinite(fx) ? fx - g.xRet : Infinity,
      retinaBlurMm: blurMm,
      sharpness: clamp(1 - blurMm / (pupilR * 1.4), 0, 1)
    });
  }

  // 三维向量转世界（器材局部平面 (lx, ly, lzOff) -> 世界三维点）
  function local3ToWorld(item, lx, ly, lzOff) {
    const a = (item && item.angle || 0) * DEG;
    const ca = Math.cos(a), sa = Math.sin(a);
    const zL = lzOff || 0;
    return { x: item.x + lx * ca + zL * sa, y: ly, z: item.z - lx * sa + zL * ca };
  }

  // 三维折线打包成与 traceScene 完全一致的 path 结构（pts 带 y 坐标，供 writeBeamSegment 三维绘制）
  function packPath3(ptsWorld, colorHex, intensity, kindTag, sourceId) {
    return {
      pts: ptsWorld.map(p => ({ x: p.x, y: p.y, z: p.z })), segSurface: ptsWorld.slice(1).map(() => true),
      segIntens: ptsWorld.slice(1).map(() => intensity), segColorHex: ptsWorld.slice(1).map(() => colorHex),
      colorHex, intensity, sourceId: sourceId || 'dev3', kindTag: kindTag || 'dev3', is3D: true
    };
  }

  // F 字母母版笔画测试（局部 u 横 [-11,11]、竖 v [-20,20] mm）：标准大写 F 剪影
  function isFStroke(u, v) {
    if (u < -11 || u > 11 || v < -20 || v > 20) return false;
    if (u >= -11 && u <= -5.5) return true;                 // 竖笔
    if (v >= 13.5 && v <= 20) return true;                  // 上横笔
    if (v >= -0.8 && v <= 5.5 && u <= 7) return true;       // 中横笔
    return false;
  }

  function tracePinhole3D(items, opts) {
    const paths3D = [], screenHitsAdd = {}, info = {};
    const beamY = opts.beamY || 72;
    const pinholes = items.filter(it => it && !it.deleted && it.type === 'pinhole');
    if (!pinholes.length) return { paths3D, screenHitsAdd, info };

    // 物点采样网格：F 字笔画点阵（u 方向 13 列，v 方向 19 行）
    const objPts = [];
    for (let j = 0; j <= 18; j++) {
      const v = -20 + (40 * j) / 18;
      for (let i = 0; i <= 12; i++) {
        const u = -11 + (22 * i) / 12;
        if (isFStroke(u, v)) objPts.push({ u, v });
      }
    }
    // 特征光线（6 个代表轮廓点）画三维光路展示直线传播交叉过程
    const rayKeys = [objPts[0], objPts[12], objPts[objPts.length - 1], { u: 11, v: 17 }, { u: 7, v: 2.4 }, { u: -8, v: 0 }].filter(Boolean);

    for (const ph of pinholes) {
      const pLocal = localToWorld(ph, 0, 0);
      const pn = dirFromAngle(ph.angle || 0); // 小孔板正面局部 +X 法线
      const hr = clamp((ph.holeMm != null ? ph.holeMm : 5) / 2, 0.6, 22);
      const shape = ph.holeShape || 'circle'; // 'circle' | 'square' | 'tri'
      // 孔心在板平面内的偏移（局部 (lx=0, ly, lz)）：单孔在光轴中心，四孔在 (±sep, ±sep)
      const sep = itClampSep(ph.holeSep, hr);
      function itClampSep(v, r) { return Math.max(r * 3.2, Math.min(38, v != null ? v : 20)); }
      const holeCenters = ph.holeCount === 4
        ? [{ lz: -sep, ly: sep }, { lz: sep, ly: sep }, { lz: -sep, ly: -sep }, { lz: sep, ly: -sep }]
        : [{ lz: 0, ly: 0 }];
      // 单孔面内取样偏移（局部 u_h 横向 z、v_h 纵向 y），主光线仍精确过孔心以保证像的位置仅由中心投影决定；
      // 采样孔内多点模拟小孔口径内的光束散开（孔越大散开越大、像越亮越模糊；方孔/三角孔散射轮廓边缘带对应形状特征）
      let subOffsets;
      if (shape === 'square') subOffsets = [[0, 0], [-0.72, -0.72], [0.72, -0.72], [0.72, 0.72], [-0.72, 0.72]];
      else if (shape === 'tri') subOffsets = [[0, -0.68], [-0.64, 0.52], [0.64, 0.52], [0, 0]];
      else subOffsets = [[0, 0]];
      const screens = items.filter(it => it && !it.deleted && (it.type === 'screen' || it.type === 'deskScreen'));

      for (const fs of items) {
        if (!fs || fs.deleted || fs.type !== 'fsource' || fs.on === false) continue;
        const fsOrigin = localToWorld(fs, 0, 0);
        const fsDir = dirFromAngle(fs.angle || 0);
        const vx = pLocal.x - fsOrigin.x, vz = pLocal.z - fsOrigin.z;
        const pDist = Math.hypot(vx, vz);
        if (pDist < 25 || pDist > 1200) continue;
        const cosF = (vx * fsDir.x + vz * fsDir.z) / pDist;
        if (cosF < 0.6) continue;

        const uSrcDir = { x: Math.sin((fs.angle || 0) * DEG), z: Math.cos((fs.angle || 0) * DEG) };
        const imgScreensInfo = [];
        for (const scr of screens) {
          const sOrigin = localToWorld(scr, 0, 0);
          const sn = dirFromAngle(scr.angle || 0);
          const sw = scr.wMm || (scr.big ? 200 : (scr.type === 'deskScreen' ? 80 : 100));
          const sh = scr.hMm || (scr.big ? 132 : (scr.type === 'deskScreen' ? 90 : 112));
          const cy = scr.cxY || beamY;
          const toScrX = sOrigin.x - pLocal.x, toScrZ = sOrigin.z - pLocal.z;
          const sDist = Math.hypot(toScrX, toScrZ);
          if ((toScrX * vx + toScrZ * vz) <= 0) continue;
          const latS = { x: Math.sin((scr.angle || 0) * DEG), z: Math.cos((scr.angle || 0) * DEG) };
          imgScreensInfo.push({ scr, sOrigin, sn, sw, sh, cy, sDist, latS });
        }
        if (!imgScreensInfo.length) continue;
        const mainScrInfo = imgScreensInfo.slice().sort((a, b) => a.sDist - b.sDist)[0];

        const fluxPerPt = clamp(((hr * hr) / 16) * (subOffsets.length === 1 ? 1 : 0.55), 0.04, 1.3);
        let onScreenCount = 0, sumLocalZ = 0, minLz = Infinity, maxLz = -Infinity, minLy = Infinity, maxLy = -Infinity;

        // 每个小孔中心独立成像（四孔 => 四个独立倒立实像）
        for (const hc of holeCenters) {
          const Cw = local3ToWorld(ph, 0, beamY + hc.ly, hc.lz); // Cw 为世界坐标 (x, y, z)
          const C = { x: Cw.x, y: Cw.y != null ? Cw.y : (beamY + hc.ly), z: Cw.z };
          // 注意 local3ToWorld(item,lx,ly,lz) 的 ly 直接是世界高度
          C.y = beamY + hc.ly;

          // 屏幕光斑：中心孔心投影决定倒立像位置，孔内采样点产生弥散圆盘（圆/方/三角）
          const subCount = subOffsets.length;
          const useObjPts = subCount === 1 ? objPts : objPts; // 全物点都走中心+边缘叠加（靠 rMm 弥散圆与多子光斑表现形状）
          for (const op of useObjPts) {
            const Ox = fsOrigin.x + op.u * uSrcDir.x, Oy = beamY + op.v, Oz = fsOrigin.z + op.u * uSrcDir.z;
            // 对中心孔心精确定位 + 若为非圆孔附加子孔径投影点（降低主物点密度以控制数量）
            const projThrough = (Cx0, Cy0, Cz0, useSpread) => {
              let dx = Cx0 - Ox, dy = Cy0 - Oy, dz = Cz0 - Oz;
              const dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
              for (const si of imgScreensInfo) {
                const denom = dx * si.sn.x + dz * si.sn.z;
                if (Math.abs(denom) < 1e-4 || denom >= -0.05) continue;
                const tQ = ((si.sOrigin.x - Ox) * si.sn.x + (si.sOrigin.z - Ox) * 0 + (si.sOrigin.z - Oz) * si.sn.z) / denom;
                if (tQ <= pDist * 0.15) continue;
                const Qx = Ox + dx * tQ, Qy = Oy + dy * tQ, Qz = Oz + dz * tQ;
                const relX = Qx - si.sOrigin.x, relZ = Qz - si.sOrigin.z;
                const lz = relX * si.latS.x + relZ * si.latS.z;
                const ly = Qy - si.cy;
                if (Math.abs(lz) > si.sw * 0.5 - 1 || Math.abs(ly) > si.sh * 0.5 - 1) continue;
                const L2flat = Math.hypot(Qx - Cx0, Qz - Cz0);
                const rBlur = hr * (pDist + L2flat) / pDist;
                const hKey = si.scr.id;
                if (!screenHitsAdd[hKey]) screenHitsAdd[hKey] = [];
                screenHitsAdd[hKey].push({
                  x: Qx, y: Qy, z: Qz, localZ: lz, localY: ly,
                  intensity: (useSpread ? 0.16 : 0.32) * fluxPerPt * (subCount > 1 ? 1.8 : 1),
                  colorHex: '#ffc24a', rgbScale: { r: 1, g: 0.78, b: 0.3 },
                  kindTag: 'pinholeSpot', sourceId: fs.id,
                  rMm: useSpread ? Math.max(1.4, rBlur * 0.72) : Math.max(1.05, rBlur * 0.85)
                });
                onScreenCount++;
                sumLocalZ += lz;
                if (lz < minLz) minLz = lz; if (lz > maxLz) maxLz = lz;
                if (ly < minLy) minLy = ly; if (ly > maxLy) maxLy = ly;
              }
            };
            projThrough(C.x, C.y, C.z, false);
            // 非圆孔形状：每隔 2 个物点额外发射孔内顶点采样光线，使弥散斑轮廓呈现方孔/三角孔特征
            if (subCount > 1) {
              for (let k = 1; k < subOffsets.length; k++) {
                const pHs = local3ToWorld(ph, 0, beamY + hc.ly + subOffsets[k][1] * hr * 0.78, hc.lz + subOffsets[k][0] * hr * 0.78);
                projThrough(pHs.x, beamY + hc.ly + subOffsets[k][1] * hr * 0.78, pHs.z, true);
              }
            }
          }

          // 代表性三维光路（物点顶部/底部 -> 本小孔 -> 光屏，展示交叉直线传播与倒立实像成因）
          const featIdx = [0, Math.floor(objPts.length * 0.28), Math.floor(objPts.length * 0.65), objPts.length - 1];
          for (const fi of featIdx) {
            const rp = objPts[fi]; if (!rp) continue;
            const Ox = fsOrigin.x + rp.u * uSrcDir.x, Oy = beamY + rp.v, Oz = fsOrigin.z + rp.u * uSrcDir.z;
            let dx = C.x - Ox, dy = C.y - Oy, dz = C.z - Oz;
            const dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
            paths3D.push({
              pts: [{ x: Ox, y: Oy, z: Oz }, { x: C.x, y: C.y, z: C.z }],
              colorHex: '#ffbf45', intensity: 0.58, lambdaNm: null, kindTag: 'pinholeRay', is3D: true, tubeRad: 1.05, radiusMm: 0.42, sourceId: fs.id,
              segSurface: [true, true], segIntens: [0.7], invisible: false
            });
            const denom = dx * mainScrInfo.sn.x + dz * mainScrInfo.sn.z;
            if (denom < -0.05) {
              const tQ = ((mainScrInfo.sOrigin.x - C.x) * mainScrInfo.sn.x + (mainScrInfo.sOrigin.z - C.z) * mainScrInfo.sn.z) / denom;
              if (tQ > 0 && tQ < 1500) {
                const ex = C.x + dx * tQ, ey = C.y + dy * tQ, ez = C.z + dz * tQ;
                paths3D.push({
                  pts: [{ x: C.x, y: C.y, z: C.z }, { x: ex, y: ey, z: ez }],
                  colorHex: '#ffbf45', intensity: 0.62, lambdaNm: null, kindTag: 'pinholeRay', is3D: true, tubeRad: 1.05, radiusMm: 0.42, sourceId: fs.id,
                  segSurface: [true, true], segIntens: [0.75], invisible: false
                });
              }
            }
          }
        }
        info[ph.id] = {
          objDist: pDist, imgDist: Math.hypot(mainScrInfo.sOrigin.x - pLocal.x, mainScrInfo.sOrigin.z - pLocal.z),
          mag: Math.hypot(mainScrInfo.sOrigin.x - pLocal.x, mainScrInfo.sOrigin.z - pLocal.z) / pDist,
          onScreenPoints: onScreenCount, holeMm: hr * 2, holeCount: holeCenters.length, shape,
          imgHeightMm: (onScreenCount > 20 && Number.isFinite(minLy)) ? (maxLy - minLy) : 0,
          expectedImgHMm: 40 * Math.hypot(mainScrInfo.sOrigin.x - pLocal.x, mainScrInfo.sOrigin.z - pLocal.z) / pDist,
          onScreen: onScreenCount > 30
        };
      }
    }
    return { paths3D, screenHitsAdd, info };
  }

  function trace3DDevices(items, opts) {
    const paths3D = [], spots3D = [];
    const info = { refractDemo: {}, eyeModel: {}, waterTank3D: {} };
    const beamY = (opts && opts.beamY) || 72;

    for (const it of items) {
      if (!it || it.deleted) continue;

      // ---------- 1. 光的折射演示仪：360° 光轨 + 上半刻度盘 + 下半圆水槽 ----------
      if (it.type === 'refractDemo') {
        const yO = it.centerY || 132;           // 圆心 O 高度 mm
        const Rrail = 126;                      // 激光笔圆轨半径
        const Rwater = 108;                     // 水槽内水区半径
        const angleDeg = clamp(it.angleDeg != null ? it.angleDeg : 51.8, -178, 178);
        const aR = angleDeg * DEG;
        const lxS = Rrail * Math.sin(aR), lyS = yO + Rrail * Math.cos(aR);
        const above = lyS >= yO; // 上半圆激光笔在空气中
        const nTop = it.nTop != null ? it.nTop : 1.0;
        const nBot = it.nBottom != null ? it.nBottom : (it.nWater || 1.333);
        const n1 = above ? nTop : nBot, n2 = above ? nBot : nTop;
        // 入射方向：S -> O
        let dx = -Math.sin(aR), dy = -Math.cos(aR);
        const l0 = Math.hypot(dx, dy) || 1; dx /= l0; dy /= l0;
        const N = { x: 0, y: above ? 1 : -1 }; // 法线指向入射侧
        const cosi = clamp(-(dx * N.x + dy * N.y), -1, 1);
        const iDeg = Math.acos(cosi) / DEG;
        const rRaw = reflect2(dx, dy, N.x, N.y), tRaw = refract2(dx, dy, N.x, N.y, n1, n2);
        const dRefl = { x: rRaw.x, y: rRaw.z };
        const dRefr = tRaw ? { x: tRaw.x, y: tRaw.z } : null;
        // Schlick 菲涅耳反射率
        const R0 = Math.pow((n1 - n2) / (n1 + n2), 2);
        const tir = !dRefr;
        const critDeg = n1 > n2 ? (Math.asin(clamp(n2 / n1, -1, 1)) / DEG) : null;
        const Rf = tir ? 1 : (R0 + (1 - R0) * Math.pow(1 - cosi, 5));
        const col = colorObj(it.color || 'red').hex;
        const sourceHex = it.color === 'green' ? '#2bff5e' : (it.color === 'blue' ? '#3a8cff' : '#ff2a1a');

        const zPlane = 10; // 光路在演示仪圆盘正前方 10mm 处（不与刻度盘面重叠）
        const S3 = local3ToWorld(it, lxS, lyS, zPlane);
        const O3 = local3ToWorld(it, 0, yO, zPlane);
if (it.on !== false && it.laserOn !== false)         paths3D.push(packPath3([S3, O3], sourceHex, 1.0, 'refractIn', it.id));

        if (dRefr) {
          // 折射光：沿圆心入射方向射向介质边界，沿半径出弧面（弧面法线与光线共线 -> 不二次偏折），精确止于外环内壁 r=120
          const rEnd = Rrail - 6;
          const rArc = above ? Rwater : Rrail - 6;
          const B3 = local3ToWorld(it, dRefr.x * rEnd, yO + dRefr.y * rEnd, zPlane);
if (it.on !== false && it.laserOn !== false)           paths3D.push(packPath3([O3, B3], sourceHex, 0.96 * Math.max(0.35, 1 - Rf), 'refractOut', it.id));
          const BS = local3ToWorld(it, dRefr.x * rArc, yO + dRefr.y * rArc, zPlane);
          if (it.on !== false && it.laserOn !== false) spots3D.push({ x: BS.x, y: BS.y, z: BS.z, intensity: 0.85 * (1 - Rf) + 0.15, colorHex: sourceHex, kind: 'refractSpot', itemId: it.id });
          // 法线侧对称角度读数
          info.refractDemo[it.id] = {
            x: O3.x, y: O3.y, z: O3.z, ox: it.x, oy: yO, oz: it.z,
            iDeg, rDeg: Math.acos(clamp(Math.abs(dRefr.y), -1, 1)) / DEG,
            angleOutDeg: Math.acos(clamp(Math.abs(dRefr.y), -1, 1)) / DEG,
            angleDeg, n1, n2, tir: false, criticalDeg: critDeg, Rf,
            dxIn: dx, dyIn: dy
          };
        } else {
          info.refractDemo[it.id] = {
            x: O3.x, y: O3.y, z: O3.z, ox: it.x, oy: yO, oz: it.z,
            iDeg, rDeg: null, angleDeg, n1, n2, tir: true, criticalDeg: critDeg, Rf: 1, dxIn: dx, dyIn: dy
          };
        }

        // 反射光（上半圈入射时反射光在上半圆打到刻度盘刻度上，形成明亮反射光点！）
        if (!tir || Rf > 0.05) {
          const rRefl = Rrail - 6;
          const F3 = local3ToWorld(it, dRefl.x * rRefl, yO + dRefl.y * rRefl, zPlane);
          const rInten = tir ? 0.98 : clamp(0.12 + Rf * 1.6, 0.12, 0.98);
if (it.on !== false && it.laserOn !== false)           paths3D.push(packPath3([O3, F3], sourceHex, rInten, tir ? 'refractTir' : 'refractRefl', it.id));
          if (it.on !== false && it.laserOn !== false) spots3D.push({ x: F3.x, y: F3.y, z: F3.z, intensity: rInten, colorHex: sourceHex, kind: 'refractSpot', itemId: it.id });
        }
      }

      // ---------- 2. 眼球模型光路：角膜前光束 -> 眼镜片(可选) -> 晶状体 -> 视网膜 ----------
      if (it.type === 'eyeModel' && it.beamOn !== false) {
        const tr = eyeLocalTrace(it);
        const lzPlane = 0; // 眼球正中矢状剖面
        const hexC = it.beamColor === 'red' ? '#ff4a32' : (it.beamColor === 'cyan' ? '#2ee6ff' : '#ffc233');
        for (const poly of tr.polylines) {
          const wPts = poly.map(pt => local3ToWorld(it, pt.x, tr.eyeAxisY + pt.y, lzPlane));
          const _ep = packPath3(wPts, hexC, 0.9, 'eyeBeam', it.id); _ep.radiusMm = 0.55; paths3D.push(_ep);
        }
        // 视网膜光斑（光斑大小随弥散圆直径变化：聚焦清晰是小亮点，失焦是大晕斑）
        const rSpot = local3ToWorld(it, tr.xRet, tr.eyeAxisY + (tr.yRetArr.reduce((a, b) => a + b, 0) / tr.yRetArr.length), lzPlane + 1.5);
        spots3D.push({ x: rSpot.x, y: rSpot.y, z: rSpot.z, intensity: clamp(0.45 + tr.sharpness * 0.8, 0.3, 1.3), colorHex: '#ffe066', kind: 'retinaSpot', itemId: it.id, blurMm: tr.retinaBlurMm });
        info.eyeModel[it.id] = {
          xRet: tr.xRet, xLens: tr.xLens, fEye: tr.fEye, mode: tr.mode, glasses: tr.glasses,
          focusOffsetVsRetina: tr.focusOffsetVsRetina, retinaBlurMm: tr.retinaBlurMm, sharpness: tr.sharpness,
          focusLocalX: tr.focusLocalX
        };
      }

      // ---------- 3. 三维水槽折射通用器材 waterRefract（激光入水 / 铅笔弯折 / 水中看鱼视深）----------
      if (it.type === 'waterRefract') {
        const tankD = it.dMm || 210;       // 局部 X 槽长（左右）
        const tankW = it.wMm || 170;       // 局部 Z 槽宽（前后）
        const tankH = it.tankH || 104;     // 槽体高
        const yBot = it.floorY != null ? it.floorY : 14; // 槽内底面世界高度
        const yRim = yBot + tankH;         // 槽口世界高度
        const maxWH = tankH - 8;
        const wH = clamp(it.waterH != null ? it.waterH : 68, 0, maxWH);
        const yW = yBot + wH;              // 水面世界高度（世界 y 坐标）
        const nW = it.nWater || 1.333;
        const laserHex = it.color === 'green' ? '#28ff5a' : (it.color === 'blue' ? '#2e8bff' : '#ff3324');
        it._dashLocal = [];
        it._normLocal = [];

        const L3 = (lx, ly, lz) => local3ToWorld(it, lx, ly, lz || 0);
        const vAdd = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
        const vSub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
        const vScale = (a, k) => ({ x: a.x * k, y: a.y * k, z: a.z * k });
        const vLen = a => Math.hypot(a.x, a.y, a.z);
        const vNorm = a => { const l = vLen(a) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; };
        const vDot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

        // 费马原理精确求水面折射点：光从水下点 S (y<yW) 经水面点 Q (y=yW) 折射后射向空气点 U (y>yW)
        // Q 的水平投影必在 S 与 U 的水平连线上（对称性），在该线段参数 u∈(0,1) 上光程 F(u) 为严格凸函数，二分导数求精确极小
        function refractPointOnSurface(S, U, ySurface) {
          const dx = U.x - S.x, dz = U.z - S.z;
          const hDist = Math.hypot(dx, dz);
          if (hDist < 1e-6 || ySurface <= S.y + 1e-4 || ySurface >= U.y - 1e-4) {
            const t = (ySurface - S.y) / ((U.y - S.y) || 1);
            return { x: S.x + dx * t, y: ySurface, z: S.z + dz * t };
          }
          const F = u => {
            const qx = S.x + dx * u, qz = S.z + dz * u;
            return nW * Math.hypot(qx - S.x, ySurface - S.y, qz - S.z) + Math.hypot(U.x - qx, U.y - ySurface, U.z - qz);
          };
          const dF = u => { const h = 1e-5; return (F(Math.min(0.999999, u + h)) - F(Math.max(0.000001, u - h))) / (2 * h); };
          let lo = 0.000001, hi = 0.999999;
          for (let itn = 0; itn < 30; itn++) {
            const mid = 0.5 * (lo + hi);
            if (dF(mid) < 0) lo = mid; else hi = mid;
          }
          const u = 0.5 * (lo + hi);
          return { x: S.x + dx * u, y: ySurface, z: S.z + dz * u };
        }

        // 求水下物点 S 的表观位置（视像点 I）：用射向瞳孔上下缘的两条空气折射光线反向延长线精确求交
        function apparentPoint(S, EyeL, pupilR) {
          const dh = { x: EyeL.x - S.x, y: 0, z: EyeL.z - S.z };
          const hl = Math.hypot(dh.x, dh.z) || 1;
          const hx = dh.x / hl, hz = dh.z / hl;
          // 竖直平面内垂直于视线方向的向上单位向量
          const dirSE = vNorm(vSub(EyeL, S));
          let ux = -hx * Math.abs(dirSE.y), uy = hl > 1e-3 ? 1 : 1, uz = -hz * Math.abs(dirSE.y);
          // 直接在平面内构造垂直于 dirSE 的向量：upP = normalize( (0,1,0) - dirSE*dirSE.y )
          const upP = vNorm({ x: -dirSE.x * dirSE.y, y: 1 - dirSE.y * dirSE.y, z: -dirSE.z * dirSE.y });
          const pr = pupilR || 5.0;
          const U1 = vAdd(EyeL, vScale(upP, pr)), U2 = vSub(EyeL, vScale(upP, pr));
          const Q1 = refractPointOnSurface(S, U1, yW), Q2 = refractPointOnSurface(S, U2, yW);
          const D1 = vNorm(vSub(U1, Q1)), D2 = vNorm(vSub(U2, Q2));
          // 在 (h, y) 平面坐标系解 Q1 + t*D1 = Q2 + s*D2（h 为沿 (hx,hz) 的水平投影）
          const toPlane = P => ({ h: (P.x - S.x) * hx + (P.z - S.z) * hz, y: P.y });
          const p1 = toPlane(Q1), p2 = toPlane(Q2);
          const d1 = toPlane(vAdd(Q1, D1)), d2 = toPlane(vAdd(Q2, D2));
          const v1h = d1.h - p1.h, v1y = d1.y - p1.y, v2h = d2.h - p2.h, v2y = d2.y - p2.y;
          const det = v1h * (-v2y) - (-v2h) * v1y;
          let I;
          if (Math.abs(det) > 1e-6) {
            const rh = p2.h - p1.h, ry = p2.y - p1.y;
            const t = (rh * (-v2y) - (-v2h) * ry) / det;
            const ih = p1.h + t * v1h, iy = p1.y + t * v1y;
            I = { x: S.x + hx * ih, y: iy, z: S.z + hz * ih };
          } else {
            I = { x: (Q1.x + Q2.x) / 2, y: yW - (yW - S.y) / nW, z: (Q1.z + Q2.z) / 2 };
          }
          return { I, Q1, Q2, U1, U2 };
        }

        const hasWater = wH > 0.5;

        if (it.mode === 'beam') {
          // aimCenter=true（默认）：入射点固定在水面中心 E=(0,yW,0)，激光器随水位升降绕 E 转动，方便测折射角；
          // aimCenter=false（中考注排水经典题）：激光器出光口 S_fix 与发射方向固定不动，水面升降只改变水面入射点 E！
          const iSet = clamp(it.iDeg != null ? it.iDeg : 42, -65, 65);
          const a = iSet * DEG, L = 178;
          let S_l, E_l;
          if (it.aimCenter === false) {
            S_l = { x: -Math.sin(a) * L, y: (yBot + 68) + Math.cos(a) * L, z: 0 };
            const cosA = Math.max(0.2, Math.cos(a));
            const tHitE = (S_l.y - yW) / cosA;
            const limE = tankD / 2 - 10;
            const exRaw = S_l.x + Math.sin(a) * tHitE;
            E_l = { x: clamp(exRaw, -limE, limE), y: yW, z: 0 };
          } else {
            S_l = { x: -Math.sin(a) * L, y: yW + Math.cos(a) * L, z: 0 };
            E_l = { x: 0, y: yW, z: 0 };
          }
          it._wrSrcLocal = S_l;
          it._wrEntryLocal = E_l;
          if (it.laserOn !== false) {
            const wS = L3(S_l.x, S_l.y, 0), wE = L3(E_l.x, E_l.y, 0);
            paths3D.push(packPath3([wS, wE], laserHex, 1.0, 'wrAirIn', it.id));
            // 入射光方向（若入射点被槽沿截断，按实际 S→E 方向求水平分量；正常未截断时严格为 sin(a)）
            const inDx = E_l.x - S_l.x, inDy = E_l.y - S_l.y;
            const inLen = Math.hypot(inDx, inDy) || 1;
            const d0x = (it.aimCenter === false && E_l.x !== (S_l.x + Math.sin(a) * ((S_l.y - yW) / Math.max(0.2, Math.cos(a))))) ? (inDx / inLen) : Math.sin(a);
            const d0y = -Math.sqrt(Math.max(0, 1 - d0x * d0x));
            const n1 = 1.0, n2 = hasWater ? nW : 1.0;
            const eta = n1 / n2;
            const sinT2 = eta * eta * (1 - d0y * d0y);
            const cosT = Math.sqrt(Math.max(0, 1 - sinT2));
            const rDirX = eta * d0x, rDirY = -cosT; // rDirZ=0
            // 求折射光与槽底 y=yBot 或槽侧壁的交点（不穿出玻璃壁）
            let tHit = 1e9;
            if (rDirY < -1e-4) tHit = Math.min(tHit, (yBot - yW) / rDirY);
            if (rDirX > 1e-4) tHit = Math.min(tHit, ((tankD / 2 - 4) - E_l.x) / rDirX);
            if (rDirX < -1e-4) tHit = Math.min(tHit, ((-tankD / 2 + 4) - E_l.x) / rDirX);
            if (!Number.isFinite(tHit) || tHit < 0) tHit = 60;
            const B_l = { x: E_l.x + rDirX * tHit, y: yW + rDirY * tHit, z: 0 };
            const wB = L3(B_l.x, B_l.y, 0);
            paths3D.push(packPath3([wE, wB], laserHex, 0.95, 'wrInWater', it.id));
            spots3D.push({ x: wB.x, y: wB.y + 1.2, z: wB.z, intensity: 1.2, colorHex: laserHex, kind: 'waterBottomSpot', itemId: it.id });
            it._wrSpotLocal = { x: B_l.x, y: B_l.y, z: 0 };

            // 水面反射光（光在空气-水界面同时有微弱反射）
            if (it.showRefl !== false && hasWater) {
              const cosi = Math.cos(Math.abs(a * DEG)), R0 = Math.pow((1 - nW) / (1 + nW), 2);
              const Rf = R0 + (1 - R0) * Math.pow(1 - cosi, 5);
              const R_l = { x: E_l.x + d0x * 135, y: yW - d0y * 135, z: 0 };
              const wR = L3(R_l.x, R_l.y, 0);
              paths3D.push(packPath3([wE, wR], laserHex, clamp(0.25 + Rf * 2.2, 0.25, 0.95), 'wrSurfaceRefl', it.id));
            }
            // 竖直法线虚线（画在实际入射点 E 正下方/上方）
            it._normLocal.push([[E_l.x, yW - 44, 0], [E_l.x, yW + 66, 0]]);
            const iRealDeg = Math.acos(clamp(Math.abs(d0y), 0, 1)) / DEG;
            const rRealDeg = hasWater ? (Math.asin(clamp(Math.abs(eta * d0x), 0, 1)) / DEG) : iRealDeg;
            info.waterTank3D[it.id] = {
              mode: 'beam', aimCenter: it.aimCenter !== false, waterH: wH, yW, hasWater, nWater: hasWater ? nW : 1.0,
              iDeg: iRealDeg, rDeg: rRealDeg, spotX: B_l.x, entryX: E_l.x,
              spotLocal: B_l, srcLocal: S_l, entryLocal: E_l
            };
          } else {
            it._wrSpotLocal = null;
            info.waterTank3D[it.id] = { mode: 'beam', off: true, waterH: wH, yW, srcLocal: S_l, entryLocal: E_l };
            info.waterTank3D[it.id] = { mode: 'beam', off: true, waterH: wH, yW };
          }
        } else if (it.mode === 'pencil') {
          // 铅笔：笔尖抵槽底 P0，笔身斜搭在右杯沿外侧接触点，橡皮尾自然伸出槽外
          const xEdge = tankD / 2 - 2.0; // 右内壁外侧杯沿位置
          const pxTip = clamp(it.pencilX != null ? it.pencilX : -34, -tankD / 2 + 22, xEdge - 60);
          const P0 = { x: pxTip, y: yBot, z: it.pencilZ || 0 };
          const Rim = { x: xEdge, y: yRim + 3.8, z: P0.z }; // 笔中心搁在杯沿上（半径4.2mm，底面恰在槽沿）
          const uP = vNorm(vSub(Rim, P0));
          const Ltot = vLen(vSub(Rim, P0)) + 62;
          const P1 = vAdd(P0, vScale(uP, Ltot));
          // 人眼瞳孔位置（局部，可调 eyeX/eyeY/eyeZ）
          const EyeL = { x: it.eyeX != null ? it.eyeX : 88, y: it.eyeY != null ? it.eyeY : yW + 158, z: it.eyeZ != null ? it.eyeZ : 105 };
          const vPts = [], sampleS = [];
          if (hasWater) {
            // 水下段从笔尖到入水点 P_w：求铅笔轴线与 y=yW 交点
            const sWat = (yW - P0.y) / ((P1.y - P0.y) || 1);
            const P_wat = vAdd(P0, vScale(uP, sWat * Ltot));
            const K = 7;
            for (let k = 0; k < K; k++) {
              const f = (k / (K - 1)) * 0.96; // 避开完全与水面重合点
              const Sk = vAdd(P0, vScale(vSub(P_wat, P0), f));
              sampleS.push(Sk);
              const ap = apparentPoint(Sk, EyeL, 5.5);
              vPts.push(ap.I);
              const wS = L3(Sk.x, Sk.y, Sk.z), wQ1 = L3(ap.Q1.x, ap.Q1.y, ap.Q1.z), wQ2 = L3(ap.Q2.x, ap.Q2.y, ap.Q2.z);
              const wU1 = L3(ap.U1.x, ap.U1.y, ap.U1.z), wU2 = L3(ap.U2.x, ap.U2.y, ap.U2.z);
              if (it.raysOn !== false) {
                // 画 4 组代表光线的入眼光束，避免 7*2=14 束过密成毛线团
                if (k === 0 || k === 3 || k === 6 || k === 2 || k === 4) {
                  const pAir1 = packPath3([wQ1, wU1], '#ffd166', 0.78, 'wrEyeAir', it.id); pAir1.softGlow = false; paths3D.push(pAir1);
                  const pWat1 = packPath3([wS, wQ1], '#ff8a3d', 0.85, 'wrEyeWater', it.id); pWat1.softGlow = false; paths3D.push(pWat1);
                }
              }
              if (it.extOn !== false) {
                it._dashLocal.push([[ap.Q1.x, ap.Q1.y, ap.Q1.z], [ap.I.x, ap.I.y, ap.I.z]]);
              }
            }
            it._vImg = {
              mode: 'pencil',
              tipI: vPts[0],
              pts: vPts,
              P0, P1, uP,
              waterCross: (function () { const sWat = (yW - P0.y) / ((P1.y - P0.y) || 1); return vAdd(P0, vScale(uP, sWat * Ltot)); })()
            };
            // 视像笔尖抬升量 = 视像笔尖 y - 真实笔尖 y（按主观察光线精确算）
            const tipLift = vPts[0].y - P0.y;
            info.waterTank3D[it.id] = {
              mode: 'pencil', waterH: wH, yW, tipLiftMm: tipLift,
              apparentTipLocal: vPts[0], realTipLocal: P0, eyeLocal: EyeL,
              submergedLen: vLen(vSub((function () { const sWat = (yW - P0.y) / ((P1.y - P0.y) || 1); return vAdd(P0, vScale(uP, sWat * Ltot)); })(), P0))
            };
          } else {
            it._vImg = null;
            info.waterTank3D[it.id] = { mode: 'pencil', waterH: 0, yW: yBot, tipLiftMm: 0, apparentTipLocal: P0, realTipLocal: P0, eyeLocal: EyeL };
          }
          it._pencilGeom = { P0, P1, uP, EyeL };
        } else if (it.mode === 'fish') {
          // 玩具鱼视深：鱼中心在水面下 fishDepth 深度处（不超过水深-10）
          const fx = it.fishX != null ? it.fishX : -14;
          const fz = it.fishZ != null ? it.fishZ : -4;
          const maxD = Math.max(8, wH - 16);
          const depth = hasWater ? clamp(it.fishDepth != null ? it.fishDepth : 48, 8, maxD) : 0;
          const fy = yW - depth; // 鱼中心高度（有水时在表面下 depth，无水时贴槽底上方）
          const fySafe = hasWater ? fy : Math.max(yBot + 20, yW);
          const EyeL = { x: it.eyeX != null ? it.eyeX : 122, y: it.eyeY != null ? it.eyeY : yRim + 128, z: it.eyeZ != null ? it.eyeZ : 118 };
          // 鱼 5 个特征点（局部）：背顶、鱼腹、鱼嘴、鱼尾尖、鱼中心
          const relPts = {
            top: { x: -4, y: 20, z: 0 }, bot: { x: -4, y: -16, z: 0 },
            mouth: { x: -38, y: 2, z: 0 }, tail: { x: 46, y: 5, z: 0 },
            mid: { x: 0, y: 0, z: 0 }
          };
          const imgFish = {}, realFish = {};
          Object.keys(relPts).forEach(k => {
            const S = { x: fx + relPts[k].x, y: fySafe + relPts[k].y, z: fz + relPts[k].z };
            realFish[k] = S;
            if (hasWater) {
              const ap = apparentPoint(S, EyeL, 6.5);
              imgFish[k] = ap.I;
            } else {
              imgFish[k] = { x: S.x, y: S.y, z: S.z };
            }
          });
          // 画两条代表性视线的入眼光束与反向延长虚线（鱼背顶与鱼嘴），让学生看清「光线弯折入眼、反向延长交于上方」
          if (hasWater && it.raysOn !== false) {
            ['top', 'mouth'].forEach(k => {
              const Sk = realFish[k];
              const ap = apparentPoint(Sk, EyeL, 6.5);
              const wS = L3(Sk.x, Sk.y, Sk.z), wQ1 = L3(ap.Q1.x, ap.Q1.y, ap.Q1.z), wQ2 = L3(ap.Q2.x, ap.Q2.y, ap.Q2.z);
              const wU1 = L3(ap.U1.x, ap.U1.y, ap.U1.z), wU2 = L3(ap.U2.x, ap.U2.y, ap.U2.z);
              const pW1 = packPath3([wS, wQ1], '#ff9f1c', 0.88, 'wrFishWater', it.id); pW1.softGlow = false; paths3D.push(pW1);
              const pA1 = packPath3([wQ1, wU1], '#ffd166', 0.85, 'wrFishAir', it.id); pA1.softGlow = false; paths3D.push(pA1);
              const pW2 = packPath3([wS, wQ2], '#ffb84d', 0.62, 'wrFishWater', it.id); pW2.softGlow = false; paths3D.push(pW2);
              const pA2 = packPath3([wQ2, wU2], '#ffe08a', 0.62, 'wrFishAir', it.id); pA2.softGlow = false; paths3D.push(pA2);
              if (it.extOn !== false) {
                it._dashLocal.push([[ap.Q1.x, ap.Q1.y, ap.Q1.z], [ap.I.x, ap.I.y, ap.I.z]]);
                it._dashLocal.push([[ap.Q2.x, ap.Q2.y, ap.Q2.z], [ap.I.x, ap.I.y, ap.I.z]]);
              }
            });
          }
          it._vImgFish = { real: realFish, img: imgFish, hasWater, depth };
          // 视深：鱼嘴/鱼背顶特征点平均表观深度 = 水面 yW - 虚像中心高度
          const imgMidY = (imgFish.top.y + imgFish.bot.y) / 2;
          const realMidY = (realFish.top.y + realFish.bot.y) / 2;
          info.waterTank3D[it.id] = {
            mode: 'fish', waterH: wH, yW, hasWater, depthMm: realMidY < yW ? (yW - realMidY) : 0,
            apparentDepthMm: hasWater ? Math.max(0, yW - imgMidY) : 0,
            liftMm: hasWater ? Math.max(0, imgMidY - realMidY) : 0,
            eyeLocal: EyeL, fishCenterLocal: { x: fx, y: fySafe, z: fz }, realFish, imgFish
          };
          // 叉鱼模拟演示：spearMode='miss' 沿视线直插虚像；'hit' 沿折射修正方向直插真鱼
          it._spearLocal = null;
          if (it.spearShow) {
            const target = (it.spearMode === 'hit') ? realFish.mid : imgFish.mid;
            // 钢叉从眼睛前上方斜插向 target（沿 EyeL->target 方向延长穿过 target 并再进深 24mm）
            const dS = vNorm(vSub(target, EyeL));
            const tip = vAdd(target, vScale(dS, 22));
            const tailS = vSub(target, vScale(dS, 190));
            it._spearLocal = { tip, tail: tailS, hit: it.spearMode === 'hit' };
          }
        }
      }
    }
    return { paths3D, spots3D, info };
  }

  const API = {
    COLORS, colorObj, dirFromAngle, angleFromDir, localToWorld, worldToLocal,
    reflect2, refract2, lensRefract2, buildColliders, buildSourceRays,
    traceScene, mirrorImagePoint, findBenchSnap, lensImagingInfo,
    intersectSegment, intersectCircle,
    SPECTRUM7, INVISIBLE_BANDS, cauchyN, tintHex, hexToLinRGB, linRGBToHex, seededUnit, local3ToWorld,
    pigmentAbsorbK, thermoBandPowerRel, stepThermoTemp,
    eyeGeometry, eyeLocalTrace, trace3DDevices
  };

  root.OpticsSandboxPhysics = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
