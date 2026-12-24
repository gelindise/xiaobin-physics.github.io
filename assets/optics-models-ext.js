/**
 * optics-models-ext.js — BIN-LAB 光学拓展三维实物模型库与器材目录库（原创实现）
 * 依赖：optics-kit.js + optics-models.js + optics-sandbox-models.js
 * 局部坐标铁律（单位 mm，与物理内核 optics-sandbox-physics.js 像素级同源）：
 *   器材作用面/光轴基准面位于局部 x = 0 平面，光学作用高度为 y = beamY（默认 72mm），局部 +Z 为横向宽度，+Y 竖直向上。
 *   所有 Logo 铭牌均为 BIN-LAB 原创标识。
 */
(function () {
  'use strict';
  const K = window.OpticsKit;
  if (!K || !K.models) throw new Error('Load optics-kit.js and optics-models.js first');

  function ownMat(m) { m.userData = m.userData || {}; m.userData.ownMat = true; return m; }
  function disposeChildren(group) {
    while (group.children.length) {
      const c = group.children.pop();
      c.traverse(o => {
        if (o.geometry && !o.userData.sharedGeo) o.geometry.dispose();
        if (o.material && o.material.userData && o.material.userData.ownMat && !o.material.userData.persistent) {
          if (o.material.map) o.material.map.dispose();
          o.material.dispose();
        }
        if (Array.isArray(o.material)) o.material.forEach(m => { if (m.userData && m.userData.ownMat && !m.userData.persistent) m.dispose(); });
      });
    }
  }

  // 通用器材支架：上轨桥式滑座 或 桌面铸铁圆/方底座 + 立柱（支持横向偏移 mountX，避开光轴光路）
  function buildMount(parent, M, beamY, collarTopY, onBench, accentHex, mountX) {
    const mx = mountX || 0;
    if (onBench) {
      const B = K.BENCH || { railY: 14, railZ: 22, railR: 7 };
      const g = new THREE.Group();
      parent.add(g);
      K.mesh(K.rboxGeo(40, 15, 66, 3.5, 1.4), M.bridgeCast, mx, B.railY + 1.5, 0, g);
      for (const zs of [-B.railZ, B.railZ]) {
        const rg = new THREE.TorusGeometry(B.railR + 0.9, 1.1, 12, 32);
        rg.rotateY(Math.PI / 2);
        K.mesh(rg, M.screwSteel, mx + 20.1, B.railY, zs, g);
        K.mesh(rg, M.screwSteel, mx - 20.1, B.railY, zs, g);
      }
      K.mesh(K.knurledKnobGeo(6.2, 7.5, 28), M.knobBlack, mx - 10, B.railY + 12.5, 0, g);
      if (accentHex) {
        const bm = ownMat(new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.4, metalness: 0.2 }));
        K.mesh(K.rboxGeo(1.2, 4.5, 12, 0.4, 0.2), bm, mx + 20.2, B.railY + 4.5, 0, g);
      }
      const stemTop = collarTopY != null ? collarTopY : (beamY - 26);
      K.mesh(K.cylY(5.8, 10, 28), M.collarSatin, mx, 31, 0, g);
      K.mesh(new THREE.CylinderGeometry(3.8, 3.8, Math.max(8, stemTop - 21), 32), M.postChrome, mx, 21 + Math.max(8, stemTop - 21) / 2, 0, g);
      K.mesh(K.rboxGeo(18, 12, 22, 2.5, 0.9), M.bridgeCast, mx, stemTop + 2, 0, g);
      return g;
    }
    const g = new THREE.Group();
    parent.add(g);
    K.mesh(K.rboxGeo(40, 14, 68, 4, 1.6), M.castIron, mx, 7, 0, g);
    K.mesh(K.rboxGeo(28, 2, 46, 1.5, 0.6), M.screwSteel, mx, 14.6, 0, g);
    K.mesh(new THREE.CylinderGeometry(7, 9, 6, 28), M.collarSatin, mx, 18, 0, g);
    for (const sx of [-14, 14]) for (const sz of [-26, 26]) {
      K.mesh(new THREE.CylinderGeometry(4.2, 4.6, 2.5, 20), M.rubber, mx + sx, 1.2, sz, g);
    }
    const stemTop = collarTopY != null ? collarTopY : (beamY - 26);
    const stemLen = Math.max(8, stemTop - 21);
    K.mesh(new THREE.CylinderGeometry(3.8, 3.8, stemLen, 32), M.postChrome, mx, 21 + stemLen / 2, 0, g);
    K.mesh(K.rboxGeo(18, 12, 22, 2.5, 0.9), M.bridgeCast, mx, stemTop + 2, 0, g);
    const sideKnob = K.mesh(K.knurledKnobGeo(5.2, 6, 24), M.knobBlack, mx, stemTop + 2, 14, g);
    sideKnob.rotation.x = Math.PI / 2;
    return g;
  }

  // 使用统一挂接底座更新器（避免 update 内重建残留）
  function makeMountUpdater(group, M, beamY, getCollarTop, accentHex, getMountX, getOnBench) {
    let mode = '';
    const mountG = new THREE.Group();
    group.add(mountG);
    return function updateMount(it) {
      const onB = getOnBench ? !!getOnBench(it) : !!it.onBench;
      const mx = getMountX ? getMountX(it) : 0;
      const ct = Math.round(getCollarTop(it));
      const key = (onB ? 'b' : 'f') + '|' + mx + '|' + ct;
      if (key === mode) return;
      mode = key;
      disposeChildren(mountG);
      mountG.clear();
      buildMount(mountG, M, beamY, ct, onB, accentHex, mx);
    };
  }

  // 铭牌贴图
  function plateMesh(text, sub, w, h, opts) {
    opts = opts || {};
    const c = K.makeCanvas(512, Math.max(64, Math.round(512 * h / w)));
    const ctx = c.getContext('2d');
    ctx.fillStyle = opts.bg || '#1f252e';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = opts.border || '#94a3b8';
    ctx.lineWidth = 6; ctx.strokeRect(5, 5, c.width - 10, c.height - 10);
    ctx.fillStyle = opts.fg || '#e2e8f0';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = 'bold ' + Math.round(c.height * (sub ? 0.34 : 0.42)) + 'px "PingFang SC", Arial, sans-serif';
    ctx.fillText(text, c.width / 2, sub ? c.height * 0.38 : c.height * 0.52);
    if (sub) {
      ctx.fillStyle = opts.subFg || '#94a3b8';
      ctx.font = Math.round(c.height * 0.22) + 'px "PingFang SC", Arial, sans-serif';
      ctx.fillText(sub, c.width / 2, c.height * 0.76);
    }
    const m = ownMat(new THREE.MeshStandardMaterial({ map: K.canvasTex(c, true), roughness: 0.45, metalness: 0.2 }));
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
  }

  function blobShadow(parent, w, d, ox, oz, op) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), ownMat(new THREE.MeshBasicMaterial({
      map: K.glowTex('shadow'), color: '#000000', transparent: true, opacity: op != null ? op : 0.32, depthWrite: false
    })));
    m.rotation.x = -Math.PI / 2; m.position.set(ox || 0, 0.12, oz || 0);
    parent.add(m);
    return m;
  }

  function glassMat(tint, opacity, rough) {
    return ownMat(new THREE.MeshPhysicalMaterial({
      color: tint || '#dff6ef', metalness: 0.05, roughness: rough != null ? rough : 0.04,
      transparent: true, opacity: opacity != null ? opacity : 0.3,
      clearcoat: 1.0, clearcoatRoughness: 0.04, envMapIntensity: 1.55, side: THREE.DoubleSide, depthWrite: false
    }));
  }

  // 局部 (lx, lz) 多边形截面沿竖直 Y 轴拉伸高 hMm，几何中心高度 centerY；截面坐标与物理 localToWorld(it, lx, lz) 完全一致
  function polyColumnGeo(ptsLX_LZ, hMm, centerY) {
    const shape = new THREE.Shape();
    shape.moveTo(ptsLX_LZ[0][0], ptsLX_LZ[0][1]);
    for (let i = 1; i < ptsLX_LZ.length; i++) shape.lineTo(ptsLX_LZ[i][0], ptsLX_LZ[i][1]);
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth: hMm, bevelEnabled: false, curveSegments: 48 });
    g.rotateX(Math.PI / 2); // (x_s, y_s, z_e) -> (x_s, -z_e, y_s)
    g.translate(0, centerY + hMm / 2, 0); // y ∈ [centerY - hMm/2, centerY + hMm/2], z = y_s = lz
    g.computeVertexNormals();
    return g;
  }

  // 过 (0, centerX) 与 (Ra, edgeX) 的球冠表面横坐标 x(r)（球面几何精确解）
  function sphereCapX(r, Ra, centerX, edgeX) {
    const h = edgeX - centerX; // 边缘相对中心的外移量（矢高，可正可负）
    if (Math.abs(h) < 1e-4) return centerX;
    const Rc = (h * h + Ra * Ra) / (2 * Math.abs(h));
    const sgn = h > 0 ? 1 : -1; // 圆心相对 centerX 在 h 的反方向侧？推导：centerX - x(r) = sgn*(Rc - sqrt(Rc^2-r^2))
    // 圆心位置：x_c = centerX + (h/|h|)*Rc? 验证：x(Ra) = x_c - sgn*sqrt(Rc^2-Ra^2) = edgeX
    // 取 x_c = centerX - sgn*(Rc - Math.abs(h)) 形式，直接由解析球面方程：
    // 球心 xc 满足 (0-xc)^2 + Rc^2 = (centerX - xc)^2? 用参数方程：
    // 顶点在 centerX，曲率方向朝 -h 侧：x(r) = centerX - sgn*h * 0 + sgn*(Rc - sqrt(Rc^2 - r^2))？
    // 代入 r=Ra：centerX + sgn*(Rc - sqrt(Rc^2-Ra^2)) = centerX + sgn*|h|（因 Rc - sqrt(Rc^2-Ra^2) = |h|）= centerX + h = edgeX ✓
    return centerX + sgn * (Rc - Math.sqrt(Math.max(0, Rc * Rc - r * r)));
  }

  // 6 种透镜截面旋转体（绕局部 X 轴）：biconvex / biconcave / planoConvex / planoConcave / meniscusPos / meniscusNeg
  function lensSectionGeo(Ra, ct, et, kind) {
    let cL, eL, cR, eR;
    if (kind === 'planoConvex') {
      cL = -ct / 2; eL = -ct / 2; cR = ct / 2; eR = -ct / 2 + et;
    } else if (kind === 'planoConcave') {
      cL = -ct / 2; eL = -ct / 2; cR = ct / 2; eR = -ct / 2 + et;
    } else if (kind === 'meniscusPos') {
      // 正弯月：一面凸一面凹，凸面弯度更大，中心厚 ct > 边缘厚 et
      cL = -ct / 2; eL = -ct / 2 + 3.2; cR = ct / 2; eR = eL + et;
    } else if (kind === 'meniscusNeg') {
      // 负弯月：凸凹弯月，中心薄边缘厚 ct < et
      cL = -ct / 2; eL = -ct / 2 + 1.6; cR = ct / 2; eR = eL + et;
    } else {
      // 双凸 biconvex / 双凹 biconcave 统一由 ct 与 et 相对大小自动决定凸/凹
      cL = -ct / 2; eL = -et / 2; cR = ct / 2; eR = et / 2;
    }
    const prof = [];
    const N = 34;
    for (let i = N; i >= 0; i--) {
      const r = Math.max(0.001, (Ra * i) / N);
      prof.push([r, sphereCapX(r, Ra, cL, eL)]);
    }
    for (let i = 0; i <= N; i++) {
      const r = Math.max(0.001, (Ra * i) / N);
      prof.push([r, sphereCapX(r, Ra, cR, eR)]);
    }
    const g = new THREE.LatheGeometry(prof.map(p => new THREE.Vector2(p[0], p[1])), 72);
    g.rotateZ(-Math.PI / 2);
    g.computeVertexNormals();
    return g;
  }

  // 按 lensKind 计算透镜默认中心厚 ct 与边缘厚 et（mm）
  function lensThicknesses(kind, rA, f) {
    if (kind === 'planoConvex') return { ct: 15, et: 3.2 };
    if (kind === 'planoConcave') return { ct: 3.2, et: 15 };
    if (kind === 'meniscusPos') return { ct: 14, et: 4.2 };
    if (kind === 'meniscusNeg') return { ct: 4.2, et: 14 };
    if (kind === 'biconcave') return { ct: 3.4, et: 14 };
    // biconvex：f 越小越凸（越厚）
    const sag = Math.max(2, (rA * rA) / (Math.max(40, f || 150) * 3.2));
    return { ct: K.clamp(2 * sag + 3.5, 7, 24), et: 3.5 };
  }

  // ===========================================================================
  // 透镜统一构建器（经典 Ø40 光具座黑框银圈款 + 6 种截面真球面旋转体 + 15cm 大演示圆片）
  // ===========================================================================
  function buildLensAny(M, it, beamY) {
    // 水透镜专属外观（青蓝滚花环 + 真实矢高车削水膜 + U形软管 + 刻度注射器）：
    // 追迹仍走标准 lens（f / fSigned 由 waterLensState Cardano 内核计算），外观随注水量实时更新
    if (it.isWaterLens && typeof window !== 'undefined' && window.OpticsLabSpecial) {
      const g = new THREE.Group();
      let lastMl = null;
      const fill = (ml) => {
        while (g.children.length) {
          const ch = g.children.pop();
          g.remove(ch);
          if (ch.geometry) { try { ch.geometry.dispose(); } catch (e) {} }
        }
        const tmp = new THREE.Group();
        window.OpticsLabSpecial.buildWaterLens3D(THREE, tmp, { waterMl: ml, lensX: 0 }, beamY);
        tmp.children.slice().forEach(ch => { tmp.remove(ch); g.add(ch); });
        lastMl = ml;
      };
      fill(it.waterMl != null ? it.waterMl : 30);
      return {
        group: g,
        cxY: beamY,
        update(nIt) {
          const ml = nIt && nIt.waterMl != null ? nIt.waterMl : 30;
          if (Math.abs(ml - lastMl) > 0.01) fill(ml);
        }
      };
    }
    const group = new THREE.Group();
    const body = new THREE.Group(); group.add(body);
    let builtSig = '';

    function rebuild(it) {
      const style = it.lensStyle || 'bench';
      const kind = it.lensKind || (it.concave ? 'biconcave' : 'biconvex');
      const rA = style === 'round15' ? (it.rA || 44) : ((it.aperture || 40) / 2);
      const f = Math.abs(it.f || 150);
      const th = lensThicknesses(kind, rA, f);
      const ct = it.ct != null ? it.ct : th.ct, et = it.ct != null ? Math.min(it.et || th.et, it.ct - 0.5) : th.et;
      const sig = `${style}|${kind}|${rA}|${ct.toFixed(2)}|${et.toFixed(2)}`;
      if (sig === builtSig) return;
      builtSig = sig;
      disposeChildren(body);

      const maxHalfT = Math.max(Math.abs(sphereCapX(0, rA, -ct / 2, -ct / 2)), 0) + 0.5;
      const lens = new THREE.Mesh(lensSectionGeo(rA, ct, et, kind), M.lensGlass);
      lens.position.set(0, beamY, 0);
      lens.renderOrder = 4;
      body.add(lens);
      // 磨砂亮边薄环（玻璃外径倒角亮线，让圆片轮廓清晰通透）
      const edgeRing = new THREE.TorusGeometry(rA, 0.45, 10, 80);
      edgeRing.rotateY(Math.PI / 2);
      K.mesh(edgeRing, M.halfGlassEdge, 0, beamY, 0, body).renderOrder = 5;

      const barrelT = Math.max(6.5, ct + 2.5);
      // 黑镜圈外环 + 前后银压环（沿用第1次旗舰设计语言）
      const rimProf = [[rA - 0.1, -barrelT / 2], [rA + 2.6, -barrelT / 2], [rA + 3.1, -barrelT / 2 + 1], [rA + 3.1, barrelT / 2 - 1], [rA + 2.6, barrelT / 2], [rA - 0.1, barrelT / 2]];
      K.mesh(K.latheX(rimProf, 72), M.lensRimBlack, 0, beamY, 0, body);
      for (const xs of [-1, 1]) {
        const ringGeo = new THREE.TorusGeometry(rA + 0.25, 0.75, 12, 64);
        ringGeo.rotateY(Math.PI / 2);
        K.mesh(ringGeo, M.lensRingSilver, xs * (barrelT / 2 + 0.2), beamY, 0, body);
      }
      K.mesh(K.rboxGeo(12, 10, 18, 2, 0.7), M.bridgeCast, 0, beamY - rA - 5, 0, body);
    }

    const mountUpdate = makeMountUpdater(group, M, beamY, it => beamY - ((it.lensStyle === 'round15' ? (it.rA || 44) : (it.aperture || 40) / 2) + 12), '#f59e0b');
    return {
      group,
      update(it, time) {
        rebuild(it || {});
        mountUpdate(it || {});
      }
    };
  }

  // 茶色镀膜玻璃板（参考站平面镜成像款：深茶绿半透明玻璃 + 亮绿倒角厚边 + 两端深灰燕尾斜肋支架）
  function buildTeaGlass(M, item, beamY) {
    const group = new THREE.Group();
    let builtSig = '';
    function rebuild(it) {
      const thk = K.clamp(it.thk || 3, 1.5, 12);
      const wMm = it.wMm || 240, hMm = 190;
      const sig = `${thk}|${wMm}`;
      if (sig === builtSig) return;
      builtSig = sig;
      disposeChildren(group);

      const teaMat = ownMat(new THREE.MeshPhysicalMaterial({
        color: '#3d5c4b', metalness: 0.14, roughness: 0.06, transparent: true, opacity: 0.46,
        clearcoat: 1.0, clearcoatRoughness: 0.03, envMapIntensity: 1.55, side: THREE.DoubleSide, depthWrite: false
      }));
      const pane = K.mesh(K.rboxGeo(thk, hMm, wMm, 0.5, 0.2), teaMat, 0, hMm / 2, 0, group);
      pane.renderOrder = 5;
      // 亮绿磨砂切边（茶色玻璃灵魂：深茶色板身配翠绿倒角亮边）
      const edgeMat = ownMat(new THREE.MeshStandardMaterial({
        color: '#7fe3b0', emissive: '#2ea872', emissiveIntensity: 0.32, roughness: 0.3, metalness: 0.05, transparent: true, opacity: 0.92
      }));
      const eT = Math.max(1.1, thk * 0.42);
      K.mesh(K.rboxGeo(thk + 0.14, eT, wMm + 0.1, 0.2, 0.05), edgeMat, 0, hMm - eT / 2, 0, group).renderOrder = 8;
      for (const sz of [-1, 1]) {
        K.mesh(K.rboxGeo(thk + 0.14, hMm, eT, 0.2, 0.05), edgeMat, 0, hMm / 2, sz * (wMm / 2 - eT / 2 + 0.05), group).renderOrder = 8;
      }
      // 窗光柔和高光带
      const sc = K.makeCanvas(256, 256), sx = sc.getContext('2d');
      const gr = sx.createLinearGradient(20, 0, 95, 0);
      gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(220,255,238,0.25)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      sx.fillStyle = gr; sx.fillRect(20, 0, 75, 256);
      const sm = ownMat(new THREE.MeshBasicMaterial({ map: K.canvasTex(sc, true), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      const sp = new THREE.PlaneGeometry(wMm - 1, hMm - 1); sp.rotateY(Math.PI / 2);
      K.mesh(sp, sm, thk / 2 + 0.06, hMm / 2, 0, group).renderOrder = 7;

      // 两端燕尾斜肋支架（左右两端 z=±wMm/2 各一对前后深灰斜肋夹块）
      for (const sideS of [-1, 1]) {
        const zC = sideS * (wMm / 2);
        for (const ns of [-1, 1]) {
          const nIn = ns * (thk / 2 + 0.9);
          // 侧面截面 (nv, y) 梯形斜肋：从玻璃根部 0.8 起向外 46mm 斜面上升 28mm 到顶
          const pts = [[nIn, 0], [nIn + ns * 46, 0], [nIn + ns * 46, 4], [nIn + ns * 26, 26], [nIn, 26]];
          const g = K.extrudeZYSectionX(pts.map(p => [zC + (p[1] === 0 ? 0 : 0), p[1]]), 18, 0.5);
          // 改用直接构建 (x,y) 截面挤出 z 更精确：
          disposeOnly(g);
          const sh = new THREE.Shape();
          sh.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) sh.lineTo(pts[i][0], pts[i][1]);
          sh.closePath();
          const eg = new THREE.ExtrudeGeometry(sh, { depth: 18, bevelEnabled: true, bevelThickness: 0.5, bevelSize: 0.4, bevelSegments: 2 });
          eg.translate(0, 0, zC - 9);
          K.mesh(eg, M.plinthDark, 0, 0, 0, group);
        }
        K.mesh(K.rboxGeo(thk + 1.6, 1.4, 18, 0.3, 0.1), M.rubber, 0, 0.7, zC, group);
      }
      blobShadow(group, thk + 110, wMm + 30, 0, 0, 0.36);
    }
    function disposeOnly(g) { if (g) g.dispose(); }
    rebuild(item || {});
    return { group, update(it) { rebuild(it || {}); } };
  }

  // ===========================================================================
  // 1. 白色三线光源盒（白圆角外壳 + 3 个红船型开关独立控制 + 3 金属准直出光嘴）
  // ===========================================================================
  function buildKey3Source(M, item, beamY) {
    const group = new THREE.Group();
    const bodyW = 92, bodyH = 54, bodyD = 52;
    const whiteShell = ownMat(new THREE.MeshStandardMaterial({ color: '#f4f4ef', roughness: 0.36, metalness: 0.12 }));
    const silverTrim = ownMat(new THREE.MeshStandardMaterial({ color: '#d4d8de', roughness: 0.28, metalness: 0.85 }));

    K.mesh(K.rboxGeo(bodyD, bodyH, bodyW, 5, 2), whiteShell, -bodyD / 2 - 2, beamY, 0, group);
    // 正面银色面板框与深灰内面板
    K.mesh(K.rboxGeo(2.4, bodyH - 8, bodyW - 8, 3, 1), silverTrim, -1.5, beamY, 0, group);
    K.mesh(K.rboxGeo(1.8, bodyH - 14, bodyW - 14, 2, 0.8), M.plinthDark, -0.8, beamY, 0, group);
    // 顶部与侧面印刷铭牌（竖印 BIN-LAB + 三线光源）
    const topP = plateMesh('BIN-LAB', '三线光源 · 3-CH', 46, 22, { bg: '#f4f4ef', fg: '#1e293b', border: '#cbd5e1', subFg: '#64748b' });
    topP.rotation.x = -Math.PI / 2;
    topP.position.set(-bodyD / 2 - 2, beamY + bodyH / 2 + 0.15, 0);
    group.add(topP);
    // 黄黑警示贴纸（背面顶部边缘）
    const bandC = K.makeCanvas(256, 40), bctx = bandC.getContext('2d');
    bctx.fillStyle = '#f5c518'; bctx.fillRect(0, 0, 256, 40);
    bctx.fillStyle = '#141414'; bctx.font = 'bold 23px Arial'; bctx.textAlign = 'center'; bctx.textBaseline = 'middle';
    bctx.fillText('LASER 3-LINE', 128, 21);
    const bandM = ownMat(new THREE.MeshBasicMaterial({ map: K.canvasTex(bandC, true) }));
    const bp = new THREE.PlaneGeometry(38, 6); bp.rotateY(Math.PI / 2);
    K.mesh(bp, bandM, -bodyD - 2.2, beamY + 14, 0, group);

    // 3 组：出光镜筒（前面 +X）+ 3 个红色船型开关（顶面排成一列，船型开关拨向随开关状态变化！）
    const chUnits = [];
    const chOffsets = [-1, 0, 1];
    const rockerGeoms = [];
    for (let i = 0; i < 3; i++) {
      const ch = new THREE.Group();
      group.add(ch);
      // 出光嘴金属准直镜筒
      const barrel = K.mesh(K.cylX(4.4, 5.2, 32), M.satinNickel, -1.5, 0, 0, ch);
      const rgeo = new THREE.TorusGeometry(3.4, 0.8, 12, 32); rgeo.rotateY(Math.PI / 2);
      K.mesh(rgeo, M.knobBlack, 0.9, 0, 0, ch);
      const dotM = ownMat(new THREE.MeshBasicMaterial({ color: '#ff2a1a', toneMapped: false }));
      const dc = new THREE.CircleGeometry(2.6, 24); dc.rotateY(Math.PI / 2);
      K.mesh(dc, dotM, 1.15, 0, 0, ch);
      // 顶面红色船型开关（开关外壳白框 + 红摇板，摇板倾斜方向随开关通断）
      const sx = K.makeCanvas(64, 64), sctx = sx.getContext('2d');
      sctx.fillStyle = '#f8fafc'; sctx.fillRect(0, 0, 64, 64);
      K.mesh(K.rboxGeo(15, 3.2, 12, 1.2, 0.4), M.rubber, -bodyD / 2 - 2, beamY + bodyH / 2 + 1.4, 0, ch);
      const rk = K.mesh(K.rboxGeo(11, 4.4, 8.5, 1.4, 0.5), M.rockerRed, -bodyD / 2 - 2, beamY + bodyH / 2 + 3.8, 0, ch);
      chUnits.push({ ch, dotM, rk, chIndex: i });
    }

    const mountUpdate = makeMountUpdater(group, M, beamY, () => beamY - 30, '#e11d48', () => -bodyD / 2 - 4, () => false);
    return {
      group,
      update(it) {
        const spacing = K.clamp(it.spacing || 16, 8, 24);
        const hex = it.color === 'green' ? '#2bff5e' : (it.color === 'blue' ? '#3a8cff' : '#ff2a1a');
        const chPos = [-spacing, 0, spacing]; // 与物理 offsets = [-spacing,0,+spacing] 严格一致
        chUnits.forEach((u, idx) => {
          const on = it.on !== false && it['ch' + idx] !== false;
          u.ch.position.set(0, beamY, chPos[idx]);
          u.dotM.color.set(on ? hex : '#241717');
          // 船型开关倾斜方向：开 (I) 向内压下 14°，关 (O) 翘起 -14°
          u.rk.rotation.z = on ? -0.24 : 0.24;
        });
        mountUpdate(it);
      }
    };
  }

  // ===========================================================================
  // 2. 彩色手电（黑色滚花金属筒 + 彩色头圈 + 内部反光杯；支持红绿蓝白光斑或粗光柱）
  // ===========================================================================
  function buildTorch(M, item, beamY) {
    const group = new THREE.Group();

    // 固定圆底座 + U 型双叉俯仰支架（不随手电筒身转动，轴线在 group 局部 x=-36, y=beamY）
    K.mesh(K.cylY(42, 9, 64), M.plinthDark, -36, 4.5, 0, group);
    const baseRing = new THREE.TorusGeometry(40, 1.2, 12, 64); baseRing.rotateX(Math.PI / 2);
    K.mesh(baseRing, M.screwSteel, -36, 8.8, 0, group);
    K.mesh(K.rboxGeo(28, 12, 58, 3, 1.5), M.plinthDark, -36, 14, 0, group);
    for (const sz of [-25, 25]) {
      K.mesh(K.rboxGeo(14, beamY - 20, 6, 3, 1.2), M.screwSteel, -36, 20 + (beamY - 20) / 2, sz, group);
      const cap = K.cylZ(8.5, 5, 28); // 侧面圆旋钮帽
      K.mesh(cap, M.rubber, -36, beamY, sz + (sz > 0 ? 3 : -3), group);
      K.mesh(K.cylZ(4, 6, 24), M.screwSteel, -36, beamY, sz + (sz > 0 ? 4.5 : -4.5), group);
    }

    // 可俯仰筒身：pivot 在 (-36, beamY, 0)，所有筒身几何以 pivot 为原点
    const body = new THREE.Group();
    body.position.set(-36, beamY, 0);
    group.add(body);

    const bodyMat = ownMat(new THREE.MeshStandardMaterial({ color: '#262b33', roughness: 0.38, metalness: 0.72 }));
    const whiteRimMat = ownMat(new THREE.MeshStandardMaterial({ color: '#f5f7fa', roughness: 0.22, metalness: 0.12 }));
    // 筒身沿局部 X 轴：后端在相对 pivot x = -74（世界 -110），前端出光口在相对 pivot x = +37.5（世界 x = +1.5，精确对应物理起点 localToWorld(it,1.5,0)！）
    K.mesh(K.cylX(12.5, 58, 44), bodyMat, -45, 0, 0, body);
    K.mesh(K.cylX(13.8, 30, 44), bodyMat, -1, 0, 0, body); // 前段稍粗握把 x∈[-16, +14]
    K.mesh(K.cylX(16.5, 23, 48), bodyMat, 24.5, 0, 0, body); // 灯头扩径段 x∈[13, 36]

    // 筒身竖向防滑筋（16 道细肋沿圆周排布）
    const ribGeo = new THREE.BoxGeometry(40, 1.1, 1.6);
    for (let k = 0; k < 16; k++) {
      const ang = (k / 16) * Math.PI * 2;
      const rib = new THREE.Mesh(ribGeo, M.rubber);
      rib.position.set(-45, Math.cos(ang) * 12.6, Math.sin(ang) * 12.6);
      rib.rotation.x = -ang;
      body.add(rib);
    }

    // 彩色细环（白前圈后方 3mm 处，随 color 变红/绿/蓝）
    const ringColMat = ownMat(new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.25, metalness: 0.35 }));
    K.mesh(K.cylX(16.8, 3.2, 48), ringColMat, 30.2, 0, 0, body);
    // 标志性白色大灯头前圈（烤漆宽白圈 + 银色内压圈），前端在 x=37.5
    K.mesh(K.cylX(17.6, 5.0, 56), whiteRimMat, 34.0, 0, 0, body);
    const silverInner = new THREE.TorusGeometry(14.2, 1.1, 14, 56); silverInner.rotateY(Math.PI / 2);
    K.mesh(silverInner, M.screwSteel, 36.2, 0, 0, body);
    // 内部抛物面反光杯 + 前玻璃镜片（略内凹，出光口贴合局部 group x≈1.3）
    K.mesh(K.cylX(14.0, 2.0, 40), M.brightAlu, 36.5, 0, 0, body);
    const lensDisc = new THREE.CircleGeometry(14.0, 48); lensDisc.rotateY(Math.PI / 2);
    K.mesh(lensDisc, M.lensGlass, 36.6, 0, 0, body).renderOrder = 4;

    // 顶部银灰圆按钮（按键柱 + 顶盖）
    K.mesh(K.cylY(5.4, 2.5, 28), M.rubber, -2, 13.8, 0, body);
    K.mesh(K.cylY(4.6, 3.5, 28), M.brightAlu, -2, 16.5, 0, body);

    // 筒身中部 BIN-LAB 铭牌小条（贴顶侧）
    const tagP = plateMesh('BIN-LAB', '', 26, 7, { bg: '#cfd6df', fg: '#1f2937' });
    tagP.position.set(-28, 11.8, 8.2); tagP.rotation.z = -0.45;
    body.add(tagP);

    // 出光端柔光晕（group 局部出光点 x = 2.2，随筒身俯仰）
    const glowSpr = K.makeGlowSprite('#ff2a1a', 34, 0.5);
    glowSpr.position.set(37.5, 0, 0); // body 内 x=40.5 -> 世界 group x = 4.5，稍向外 0.5mm 不被白圈遮
    body.add(glowSpr);

    return {
      group,
      update(it) {
        const map = { red: '#ff2a1a', green: '#2bff5e', blue: '#3a8cff', white: '#ffffff' };
        const hex = map[it.color || 'red'] || '#ff2a1a';
        const on = it.on !== false;
        ringColMat.color.set(hex);
        if (on) ringColMat.emissive.set(hex).multiplyScalar(0.18);
        else ringColMat.emissive.setRGB(0, 0, 0);
        glowSpr.visible = on;
        glowSpr.material.color.set(hex);
        body.rotation.z = (it.elevationDeg || 0) * K.DEG;
      }
    };
  }

  function buildRoughBoard(M, item, beamY) {
    const group = new THREE.Group();
    const faceG = new THREE.Group();
    group.add(faceG);
    let builtW = -1, lastRough = -1;
    const faceMat = ownMat(new THREE.MeshStandardMaterial({ color: '#e8edf2', metalness: 0.85, roughness: 0.3 }));
    // 生成微面凹凸贴图（固定种子可平铺）
    const bumpC = K.makeCanvas(256, 256), bctx = bumpC.getContext('2d');
    bctx.fillStyle = '#808080'; bctx.fillRect(0, 0, 256, 256);
    for (let k = 0; k < 1400; k++) {
      const x = Math.random() * 256, y = Math.random() * 256;
      const v = Math.floor(90 + Math.random() * 150);
      bctx.fillStyle = `rgb(${v},${v},${v})`;
      bctx.fillRect(x, y, 2 + Math.random() * 4, 1 + Math.random() * 2.2);
    }
    const bumpTex = K.canvasTex(bumpC, false);
    bumpTex.wrapS = bumpTex.wrapT = THREE.RepeatWrapping;
    bumpTex.repeat.set(3, 1.5);
    faceMat.bumpMap = bumpTex;

    function rebuild(wMm) {
      if (builtW === wMm) return;
      builtW = wMm;
      // 清掉 faceG 内除 facePlane 外的旧框（简单重建整个 faceG）
      disposeChildren(faceG);
      const H = 74;
      K.mesh(K.rboxGeo(4, H, wMm, 0.8, 0.3), M.mirrorBack, -2.4, beamY, 0, faceG);
      const fp = new THREE.PlaneGeometry(wMm - 4, H - 4); fp.rotateY(Math.PI / 2);
      K.mesh(fp, faceMat, -0.02, beamY, 0, faceG).renderOrder = 3;
      for (const sz of [-1, 1]) K.mesh(K.rboxGeo(6, H + 2, 3, 0.6, 0.2), M.brightAlu, -2, beamY, sz * (wMm + 3) / 2, faceG);
      K.mesh(K.rboxGeo(6, 3, wMm + 6, 0.6, 0.2), M.brightAlu, -2, beamY + (H + 3) / 2, 0, faceG);
      K.mesh(K.rboxGeo(6, 3, wMm + 6, 0.6, 0.2), M.brightAlu, -2, beamY - (H + 3) / 2, 0, faceG);
      // 底座支撑架
      K.mesh(K.rboxGeo(10, 12, 12, 1.5, 0.5), M.castIron, -3, Math.max(10, beamY - H / 2 - 3), 0, faceG);
      K.mesh(K.rboxGeo(46, 10, wMm + 18, 3, 1.2), M.castIron, -6, Math.max(5, beamY - H / 2 - 12), 0, faceG);
      blobShadow(faceG, 56, wMm + 26, -6, 0, 0.3);
    }
    return {
      group,
      update(it) {
        const rough = K.clamp(it.rough != null ? it.rough : 0.65, 0, 1);
        rebuild(it.wMm || 150);
        if (Math.abs(rough - lastRough) > 0.004) {
          lastRough = rough;
          faceMat.roughness = 0.05 + rough * 0.8;
          faceMat.metalness = 0.9 - rough * 0.62;
          faceMat.bumpScale = 0.02 + rough * 1.4;
          faceMat.color.set(rough > 0.5 ? '#eceae4' : '#e8eef5');
          faceMat.needsUpdate = true;
        }
      }
    };
  }

  // ===========================================================================
  // 4. 双面曲面镜（一面凹一面凸双面银镜 + 两端黑色斜切护帽，15cm，与物理分段弧面同源）
  // ===========================================================================
  function buildSphericalMirror(M, item, beamY) {
    const group = new THREE.Group();
    return {
      group,
      update(it) {
        const Rc = Math.max(90, it.Rmm || 240);
        const hw = Math.min((it.wMm || 150) / 2, Rc * 0.62);
        const concaveFront = it.face !== 'convex';
        const sig = `${Rc.toFixed(1)}|${hw.toFixed(1)}|${concaveFront}`;
        if (this._sig === sig) return;
        this._sig = sig;
        disposeChildren(group);
        const H = 76;
        const sCurve = concaveFront ? 1 : -1;
        // 与物理 buildColliders 完全同一点集：lx = sCurve*(Rc - sqrt(Rc^2 - z^2))（凹面圆心在 +Rc 处，f = R/2 已在物理测试验证）
        const pos = [], idx = [];
        const segZ = 48, segY = 6;
        for (let iy = 0; iy <= segY; iy++) {
          for (let iz = 0; iz <= segZ; iz++) {
            const z = -hw + (2 * hw * iz) / segZ;
            const lx = sCurve * (Rc - Math.sqrt(Math.max(1, Rc * Rc - z * z)));
            pos.push(lx, beamY + (iy / segY - 0.5) * H, z);
          }
        }
        for (let iy = 0; iy < segY; iy++) for (let iz = 0; iz < segZ; iz++) {
          const a = iy * (segZ + 1) + iz, b = a + 1, c = a + segZ + 1, d = c + 1;
          idx.push(a, b, c, b, d, c);
        }
        const fg = new THREE.BufferGeometry();
        fg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        fg.setIndex(idx);
        fg.computeVertexNormals();
        // 双面高亮银镜材质（双面曲面镜两面都可反射，背面贴合时还有背面弧面覆盖）
        K.mesh(fg, M.mirrorSurface, 0, 0, 0, group).renderOrder = 3;

        // 镜背灰壳：统一在前镜面 x 坐标基础上向 -X 方向偏移 4.5mm（镜体厚度永远朝背面加厚）
        const backPos = [];
        for (let k = 0; k < pos.length; k += 3) backPos.push(pos[k] - 4.5, pos[k + 1], pos[k + 2]);
        const bg = new THREE.BufferGeometry();
        bg.setAttribute('position', new THREE.Float32BufferAttribute(backPos, 3));
        bg.setIndex(idx);
        bg.computeVertexNormals();
        K.mesh(bg, M.mirrorBack, 0, 0, 0, group);

        // 上下端金属包边弧条（连接前镜面与背面之间）
        for (const ys of [-1, 1]) {
          const yy = beamY + ys * H / 2;
          for (let k = 0; k < 18; k++) {
            const z0 = -hw + (2 * hw * k) / 18, z1 = -hw + (2 * hw * (k + 1)) / 18;
            const zm = (z0 + z1) / 2;
            const xFront = sCurve * (Rc - Math.sqrt(Math.max(1, Rc * Rc - zm * zm)));
            K.mesh(K.rboxGeo(6.2, 2.8, (2 * hw) / 18 + 0.35, 0.4, 0.15), M.brightAlu, xFront - 2.2, yy, zm, group);
          }
        }
        // 两端黑色斜切护帽（包夹镜体两端）
        for (const zs of [-1, 1]) {
          const zEdge = zs * (hw + 1);
          const xF = sCurve * (Rc - Math.sqrt(Math.max(1, Rc * Rc - Math.min(Rc * 0.95, Math.abs(zEdge)) ** 2)));
          const cap = K.mesh(K.rboxGeo(15, H + 5, 12, 2.2, 0.9), M.rubber, xF - 2.2, beamY, zEdge, group);
          cap.rotation.x = zs * 0.25;
        }
        // 底座与立柱（位于镜背侧 -X 方向，稳稳托住镜面中心到光轴高 beamY）
        const backCenterX = concaveFront ? -9 : (Rc * 0.05 - 12);
        K.mesh(K.rboxGeo(52, 12, hw * 2 + 18, 3.5, 1.4), M.castIron, backCenterX - 10, 6, 0, group);
        K.mesh(K.rboxGeo(38, 2, hw * 2, 1.5, 0.5), M.screwSteel, backCenterX - 10, 12.5, 0, group);
        for (const zs of [-0.42, 0.42]) {
          const zp = zs * hw;
          K.mesh(new THREE.CylinderGeometry(3.4, 3.4, beamY - H / 2 - 6, 24), M.postChrome, backCenterX, (beamY - H / 2) / 2 + 4, zp, group);
        }
        K.mesh(K.rboxGeo(12, 12, hw * 0.9, 2, 0.8), M.bridgeCast, backCenterX, beamY - H / 2 + 1, 0, group);
        blobShadow(group, 62, hw * 2 + 28, backCenterX - 10, 0, 0.32);
      }
    };
  }

  // ===========================================================================
  // 5. 平行玻璃砖 / 长方形透镜（倒角高透玻璃砖 + 6 棱磨砂亮边 + 支脚托座）
  // ===========================================================================
  function buildRectGlass(M, item, beamY) {
    const group = new THREE.Group();
    const gGlass = new THREE.Group();
    group.add(gGlass);
    let sig = '';
    return {
      group,
      update(it) {
        const thk = K.clamp(it.thk || 45, 5, 160), wMm = it.wMm || 150, n = it.n || 1.5;
        const hMm = Math.max(56, Math.min(88, wMm * 0.56));
        const s = `${thk}|${wMm}|${hMm}|${n.toFixed(2)}`;
        if (s === sig) return;
        sig = s;
        disposeChildren(gGlass);
        const centerY = beamY;
        const gm = glassMat('#d9f4ee', 0.30, 0.04);
        const body = K.mesh(K.rboxGeo(thk, hMm, wMm, 2.2, 1.1), gm, 0, centerY, 0, gGlass);
        body.renderOrder = 5;
        // 6 条外棱磨砂亮边（玻璃砖厚边绿青荧光质感）
        const em = M.halfGlassEdge;
        const eT = 1.5;
        for (const ys of [-1, 1]) {
          for (const zs of [-1, 1]) K.mesh(K.rboxGeo(thk, eT, eT, 0.2, 0.05), em, 0, centerY + ys * (hMm / 2), zs * (wMm / 2), gGlass).renderOrder = 8;
        }
        for (const xs of [-1, 1]) {
          for (const zs of [-1, 1]) K.mesh(K.rboxGeo(eT, hMm, eT, 0.2, 0.05), em, xs * (thk / 2), centerY, zs * (wMm / 2), gGlass).renderOrder = 8;
          for (const ys of [-1, 1]) K.mesh(K.rboxGeo(eT, eT, wMm, 0.2, 0.05), em, xs * (thk / 2), centerY + ys * (hMm / 2), 0, gGlass).renderOrder = 8;
        }
        // 顶面铭牌（玻璃砖折射率）
        const lab = plateMesh(`BIN-LAB 玻璃砖  n=${n.toFixed(2)}`, `${Math.round(wMm)}×${Math.round(thk)} mm`, Math.min(wMm - 10, 110), 20, { bg: '#f8fafc', fg: '#0f172a', border: '#94a3b8', subFg: '#475569' });
        lab.rotation.x = -Math.PI / 2;
        lab.position.set(0, centerY + hMm / 2 + 0.2, 0);
        gGlass.add(lab);
        // 底部托槽支架（两侧矮托，托住玻璃底边，光路高 beamY 距玻璃底 >28mm，绝不挡光束）
        const bottomY = centerY - hMm / 2;
        for (const zs of [-wMm * 0.34, wMm * 0.34]) {
          K.mesh(K.rboxGeo(thk + 24, 6, 16, 2, 0.8), M.castIron, 0, bottomY - 3, zs, gGlass);
          K.mesh(K.rboxGeo(12, bottomY - 8, 14, 2, 0.8), M.castIron, 0, (bottomY - 6) / 2, zs, gGlass);
          K.mesh(K.rboxGeo(36, 9, 30, 2.5, 1), M.plinthDark, 0, 4.5, zs, gGlass);
          // 两侧小护角
          for (const xs of [-1, 1]) K.mesh(K.rboxGeo(3, 12, 16, 0.8, 0.3), M.collarSatin, xs * (thk / 2 + 1.5), bottomY + 5, zs, gGlass);
        }
        blobShadow(gGlass, thk + 40, wMm + 26, 0, 0, 0.3);
      }
    };
  }

  // ===========================================================================
  // 6. 三棱镜（精确等腰三角形截面，与物理碰撞三边完全同源；顶角/色散玻璃质感）
  // ===========================================================================
  function buildTriPrism(M, item, beamY) {
    const group = new THREE.Group();
    let sig = '';
    return {
      group,
      update(it) {
        const A = K.clamp(it.apexDeg || 60, 25, 85) * K.DEG;
        const halfB = (it.wMm || 120) / 2;
        const hTri = halfB / Math.tan(A / 2);
        const hMm = it.hMm || 68;
        const s = `${halfB.toFixed(1)}|${A.toFixed(4)}|${hMm}`;
        if (s === sig) return;
        sig = s;
        disposeChildren(group);

        // 与 buildColliders 完全一致的三顶点：顶角 (-2*hTri/3, 0)，底边在 +X 侧 (hTri/3, ±halfB)
        const pts = [[-2 * hTri / 3, 0], [hTri / 3, -halfB], [hTri / 3, halfB]];
        const gm = glassMat('#e4f6f4', 0.32, 0.03);
        const mesh = K.mesh(polyColumnGeo(pts, hMm, beamY), gm, 0, 0, 0, group);
        mesh.renderOrder = 5;
        // 3 条竖直棱亮线（玻璃棱角高光灵魂）
        for (const p of pts) {
          K.mesh(K.cylY(1.15, hMm, 12), M.halfGlassEdge, p[0], beamY, p[1], group).renderOrder = 9;
        }
        // 顶底三角边亮线
        for (const ys of [-1, 1]) {
          const yy = beamY + ys * hMm / 2;
          for (let i = 0; i < 3; i++) {
            const a = pts[i], b = pts[(i + 1) % 3];
            const dx = b[0] - a[0], dz = b[1] - a[1];
            const len = Math.hypot(dx, dz);
            const bar = K.mesh(K.rboxGeo(len, 1.4, 1.4, 0.2, 0.05), M.halfGlassEdge, (a[0] + b[0]) / 2, yy, (a[1] + b[1]) / 2, group);
            bar.rotation.y = Math.atan2(-dz, dx);
            bar.renderOrder = 9;
          }
        }
        // 底座小托垫（不在光路内：托底在 beamY - hMm/2 下方）
        const botY = beamY - hMm / 2;
        const pedH = Math.max(4, botY - 12);
        K.mesh(K.cylY(halfB * 0.52, 9, 40), M.plinthDark, 0, botY - 4.5, 0, group);
        K.mesh(K.cylY(9, pedH, 28), M.postChrome, 0, 12 + pedH / 2, 0, group);
        K.mesh(K.cylY(halfB * 0.42, 11, 40), M.castIron, 0, 5.5, 0, group);
        blobShadow(group, halfB * 1.7, halfB * 1.7, 0, 0, 0.28);
      }
    };
  }

  // ===========================================================================
  // 7. 半圆透镜 Ø10cm（圆心 O 在局部 (0,beamY,0)，平边局部 x=0，圆弧朝 +X 与物理一致）
  // ===========================================================================
  function buildSemiGlass(M, item, beamY) {
    const group = new THREE.Group();
    let sig = '';
    return {
      group,
      update(it) {
        const R = K.clamp((it.wMm || 100) / 2, 20, 130);
        const hMm = it.hMm || 66;
        const s = `${R}|${hMm}`;
        if (s === sig) return;
        sig = s;
        disposeChildren(group);

        const shape = new THREE.Shape();
        shape.moveTo(0, -R);
        shape.absarc(0, 0, R, -Math.PI / 2, Math.PI / 2, false);
        shape.lineTo(0, -R);
        const geo = new THREE.ExtrudeGeometry(shape, { depth: hMm, bevelEnabled: false, curveSegments: 64 });
        geo.rotateX(Math.PI / 2); // (x_s=lx, y_s=lz, z_e) -> (lx, -z_e, lz)
        geo.translate(0, beamY + hMm / 2, 0);
        geo.computeVertexNormals();
        const gm = glassMat('#dcf5f0', 0.3, 0.03);
        K.mesh(geo, gm, 0, 0, 0, group).renderOrder = 5;

        // 平边亮棱与圆弧顶缘亮边
        K.mesh(K.rboxGeo(1.5, 1.5, 2 * R, 0.2, 0.05), M.halfGlassEdge, 0, beamY + hMm / 2, 0, group).renderOrder = 8;
        K.mesh(K.rboxGeo(1.5, 1.5, 2 * R, 0.2, 0.05), M.halfGlassEdge, 0, beamY - hMm / 2, 0, group).renderOrder = 8;
        for (let k = 0; k < 40; k++) {
          const t0 = -Math.PI / 2 + Math.PI * k / 40, t1 = -Math.PI / 2 + Math.PI * (k + 1) / 40;
          const x0 = R * Math.cos(t0), z0 = R * Math.sin(t0), x1 = R * Math.cos(t1), z1 = R * Math.sin(t1);
          const bar = K.mesh(K.rboxGeo(Math.hypot(x1 - x0, z1 - z0) + 0.3, 1.4, 1.4, 0.1, 0.05), M.halfGlassEdge, (x0 + x1) / 2, beamY + hMm / 2, (z0 + z1) / 2, group);
          bar.rotation.y = Math.atan2(-(z1 - z0), x1 - x0);
          bar.renderOrder = 8;
        }
        // 圆心十字刻线（顶面银色十字，帮助学生对齐圆心 O！）
        const topY = beamY + hMm / 2 + 0.25;
        K.mesh(K.rboxGeo(2 * R * 0.96, 0.4, 0.7, 0.1, 0), M.brightAlu, R * 0.48, topY, 0, group);
        K.mesh(K.rboxGeo(0.7, 0.4, 2 * R * 0.96, 0.1, 0), M.brightAlu, 0, topY, 0, group);

        // 透明亚克力托脚（不挡光、低调精致）
        const botY = beamY - hMm / 2;
        const acMat = ownMat(new THREE.MeshPhysicalMaterial({ color: '#eef6fa', transparent: true, opacity: 0.42, roughness: 0.12, clearcoat: 1 }));
        K.mesh(K.rboxGeo(R * 0.9, 5, R * 1.2, 1.5, 0.5), acMat, R * 0.4, botY - 2.5, 0, group);
        K.mesh(K.rboxGeo(R * 0.5, Math.max(4, botY - 9), R * 0.4, 1.5, 0.5), acMat, R * 0.4, Math.max(2, (botY - 9) / 2 + 2), 0, group);
        blobShadow(group, R * 1.4, R * 1.6, R * 0.35, 0, 0.22);
      }
    };
  }

  // ===========================================================================
  // 8. 光的折射演示仪（360° 金属光轨环 + 上半圆双侧刻度盘 + 下半圆半圆玻璃水槽 + 沿轨激光笔）
  //    圆心 O 在局部 (0, centerY=132)，光路三维面在 z_local=+10，与物理 trace3DDevices 完全同源！
  // ===========================================================================
  function buildRefractDemo(M, item, beamY) {
    const group = new THREE.Group();
    const yO = 132, Rrail = 126, Rwater = 108, zPlane = 10;

    // 深灰圆角金属底座 + 中柱（中柱在圆盘背面 z=-30，完全不挡光路）
    K.mesh(K.rboxGeo(150, 20, 156, 6, 2.5), M.plinthDark, -8, 10, -12, group);
    K.mesh(K.rboxGeo(134, 3, 140, 3, 1), M.screwSteel, -8, 21, -12, group);
    const plate = plateMesh('BIN-LAB', '光的折射演示仪', 82, 18, { bg: '#1f2937', fg: '#e2e8f0', border: '#475569' });
    plate.position.set(-8, 22.6, 44); plate.rotation.x = -Math.PI / 2;
    group.add(plate);
    K.mesh(K.cylY(11, 18, 32), M.screwSteel, 0, 29, -24, group);
    K.mesh(K.cylY(8.5, (yO - 14) - 34, 36), M.plinthDark, 0, 34 + ((yO - 14) - 34) / 2, -24, group);
    K.mesh(K.rboxGeo(64, 18, 22, 4, 1.5), M.plinthDark, 0, yO - 48, -24, group);
    K.mesh(K.cylX(5, 38, 24), M.chrome, 0, yO - 50, -18, group);

    // 360° 黑亮金属外环（半径 126，管径 4.6，位于 zPlane 平面）
    const outerRing = new THREE.TorusGeometry(Rrail, 4.4, 20, 128);
    K.mesh(outerRing, M.plinthDark, 0, yO, zPlane, group);
    const outerShine = new THREE.TorusGeometry(Rrail + 3.8, 1.0, 12, 128);
    K.mesh(outerShine, M.satinNickel, 0, yO, zPlane, group);
    const innerTrim = new THREE.TorusGeometry(Rrail - 4.4, 0.9, 12, 128);
    K.mesh(innerTrim, M.screwSteel, 0, yO, zPlane + 0.5, group);

    // 下半圆纯黑半圆背板（r=Rrail-4，前表面在 z = zPlane - 2.5，光路在 zPlane=10 位于其前方 12.5mm，清晰悬浮在黑底上）
    const darkShape = new THREE.Shape();
    darkShape.moveTo(-(Rrail - 4.5), 0);
    darkShape.absarc(0, 0, Rrail - 4.5, Math.PI, Math.PI * 2, false);
    darkShape.closePath();
    const darkGeo = new THREE.ExtrudeGeometry(darkShape, { depth: 4, bevelEnabled: false, curveSegments: 64 });
    const darkMat = ownMat(new THREE.MeshStandardMaterial({ color: '#0e1014', roughness: 0.42, metalness: 0.35 }));
    K.mesh(darkGeo, darkMat, 0, yO, zPlane - 7, group);
    // 外圈银色细包边与水平分界亮线
    const halfTrim = new THREE.TorusGeometry(Rrail - 2, 1.3, 12, 80, Math.PI);
    halfTrim.rotateZ(Math.PI);
    K.mesh(halfTrim, M.satinNickel, 0, yO, zPlane - 2.4, group);
    const waterLine = K.mesh(K.rboxGeo(2 * (Rrail - 5), 1.2, 1.6, 0.2, 0.05), M.screwSteel, 0, yO, zPlane - 1.8, group);

    // 上半圆浅灰刻度盘 Canvas（S=1024，圆心 (cx=512, cy=800)，外半径 rOut=478px 对应世界 112mm，内盘半径 rIn=224px 对应世界 52.5mm）
    const discCanvas = K.makeCanvas(1024, 1024);
    const discTex = K.canvasTex(discCanvas, true);
    discTex.anisotropy = 8;
    const discMat = ownMat(new THREE.MeshBasicMaterial({ map: discTex, transparent: true, side: THREE.DoubleSide }));

    function drawScaleDisc(iDeg, rDeg, angleDeg, tir, criticalDeg) {
      const ctx = discCanvas.getContext('2d');
      const S = 1024, cx = 512, cy = 800, rOut = 478, rIn = 224;
      ctx.clearRect(0, 0, S, S);
      // 上半圆浅灰底板（实心半圆 + 内盘凸弧装饰）
      ctx.beginPath(); ctx.arc(cx, cy, rOut, Math.PI, 2 * Math.PI, false); ctx.closePath();
      ctx.fillStyle = '#eef0f3'; ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = '#8b95a3'; ctx.stroke();

      // 内圈半圆浅灰内盘（内圈与外环带之间一道细弧分界）
      ctx.beginPath(); ctx.arc(cx, cy, rIn, Math.PI, 2 * Math.PI, false); ctx.closePath();
      ctx.fillStyle = '#e5e8ed'; ctx.fill();
      ctx.lineWidth = 2.5; ctx.strokeStyle = '#b4bcc8'; ctx.stroke();

      // 中心准星小半圆弧（r=66px 对应世界约 15.5mm）
      ctx.beginPath(); ctx.arc(cx, cy, 66, Math.PI, 2 * Math.PI, false); ctx.closePath();
      ctx.strokeStyle = '#334155'; ctx.lineWidth = 3.5; ctx.stroke();

      // 法线虚线（从准星弧顶到内盘弧顶）
      ctx.save(); ctx.setLineDash([10, 9]); ctx.strokeStyle = '#475569'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(cx, cy - 66); ctx.lineTo(cx, cy - rIn + 4); ctx.stroke();
      ctx.restore();

      // 环带刻度：deg ∈ [-90, 90]（0 在正上方，右正左负）
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (let deg = -90; deg <= 90; deg++) {
        const a = deg * K.DEG, sa = Math.sin(a), ca = Math.cos(a);
        const major = deg % 10 === 0, mid = deg % 5 === 0;
        const rA = rIn + 8;
        const rB = major ? rOut - 90 : (mid ? rOut - 104 : rOut - 118);
        ctx.strokeStyle = major ? '#0f172a' : '#334155';
        ctx.lineWidth = major ? 3.4 : (mid ? 2.4 : 1.5);
        ctx.beginPath();
        ctx.moveTo(cx + rA * sa, cy - rA * ca);
        ctx.lineTo(cx + rB * sa, cy - rB * ca);
        ctx.stroke();
        if (major) {
          const rText = rOut - 44; // 外侧独立数字圈（刻度线外端在 rOut-90，两者不再重叠）
          ctx.fillStyle = '#0f172a';
          ctx.font = 'bold 30px Arial, sans-serif';
          ctx.fillText(String(Math.abs(deg)), cx + rText * sa, cy - rText * ca - (Math.abs(deg) === 90 ? 22 : 0));
        }
      }
      // 盘内角度读数（左右对称印黑字在浅灰内盘上，与参考站一致清晰可读）：
      const leftTxt = `i=${iDeg.toFixed(1)}°`;
      let rightTxt = `r=${rDeg != null ? rDeg.toFixed(1) : '—'}°`;
      // 入射在上半圆：左/右读数根据激光笔在左还是右摆放（笔在右则右侧显示入射角 i，左侧显示折射/反射读数）
      const penRight = angleDeg >= 0;
      ctx.fillStyle = '#1e293b';
      ctx.font = 'bold 40px Arial, sans-serif';
      const rightLabel = penRight ? leftTxt : (tir ? '全反射' : rightTxt);
      const leftLabel = penRight ? (tir ? '全反射' : rightTxt) : leftTxt;
      ctx.font = 'bold 34px Arial, sans-serif';
      ctx.fillText(leftLabel, cx - 112, cy - 96);
      ctx.fillText(rightLabel, cx + 112, cy - 96);
      if (tir) {
        ctx.fillStyle = '#b91c1c'; ctx.font = 'bold 26px Arial, sans-serif';
        ctx.fillText(`临界角 ${criticalDeg != null ? criticalDeg.toFixed(1) : '48.8'}°`, cx + (penRight ? -112 : 112), cy - 48);
      }

      discTex.needsUpdate = true;
    }
    // 盘面贴在黑色半圆底盘前方、光路后方：圆心 (0, yO) 与画布 (cx, cy) 对齐
    // 画布 1024px 对应 PlaneGeometry 260x260 世界尺寸 => 世界 rOut = 478/1024*260 = 121.4mm（正好在外环 126 内侧！）
    const discSize = 260;
    const discMesh = new THREE.Mesh(new THREE.PlaneGeometry(discSize, discSize), discMat);
    discMesh.position.set(0, yO + (800 - 512) / 1024 * discSize, zPlane - 1.5);
    group.add(discMesh);

    // 激光笔（深灰金属圆筒沿局部 Y 轴，笔尖出光端在局部 y=0、筒身沿 +Y 向上延伸，尾部在 y=+86）
    const penHolder = new THREE.Group();
    group.add(penHolder);
    const penBodyMat = ownMat(new THREE.MeshStandardMaterial({ color: '#3c434e', roughness: 0.32, metalness: 0.65 }));
    // 笔尖在局部 (0, 0)，筒身圆柱中心在局部 y=+42（长 84，从 y=0 到 y=84），笔尾到 y=90
    K.mesh(K.cylY(6.2, 84, 36), penBodyMat, 0, 42, 0, penHolder);
    K.mesh(K.latheY([[0.01, 0], [4.2, 0], [6.2, 3.5], [6.2, 5]], 32), M.brass, 0, 0, 0, penHolder); // 铜金出光嘴
    K.mesh(new THREE.CylinderGeometry(6.4, 6.4, 5, 32), M.screwSteel, 0, 14, 0, penHolder); // 银环装饰
    K.mesh(new THREE.CylinderGeometry(6.5, 6.0, 8, 32), M.rubber, 0, 88, 0, penHolder); // 尾部胶帽
    // 侧面银色开关小圆点（朝 +Z 外侧）
    const swDot = new THREE.SphereGeometry(1.5, 14, 10);
    K.mesh(swDot, M.brightAlu, 0, 46, 6.0, penHolder);
    const emitDotMat = ownMat(new THREE.MeshBasicMaterial({ color: '#ff2a1a', toneMapped: false }));
    const emGeo = new THREE.CircleGeometry(2.5, 24); emGeo.rotateX(Math.PI / 2); // 朝 -Y（笔尖方向）
    K.mesh(emGeo, emitDotMat, 0, -0.05, 0, penHolder);

    // 滑轨小车（在圆轨上夹住激光笔位置，位于圆轨外侧不影响光束）
    // 发光落点光斑（在折射/反射终点显示亮斑）


    let lastSig = '';
    return {
      group,
      update(it) {
        const aDeg = K.clamp(it.angleDeg != null ? it.angleDeg : 51.8, -178, 178);
        const nW = it.nWater || 1.333;
        const colKey = it.color || 'red';
        const sig = `${aDeg.toFixed(2)}|${nW.toFixed(4)}|${colKey}`;
        if (sig === lastSig) return;
        lastSig = sig;

        const aR = aDeg * K.DEG;
        const sx = Rrail * Math.sin(aR), sy = yO + Rrail * Math.cos(aR);
        // 笔尖局部 (0,0) 精确落在圆轨 S(sx, sy, zPlane)，筒身 +Y 背离圆心（向外径向方向 (sin a, cos a)）
        // 局部 +Y 旋转 theta 后 = (-sin theta, cos theta)；要等于 (sin a, cos a) → -sin theta = sin a 且 cos theta = cos a → theta = -a！
        penHolder.rotation.z = -aR;
        penHolder.position.set(sx, sy, zPlane);

        const colHex = colKey === 'green' ? '#2bff5e' : (colKey === 'blue' ? '#3a8cff' : '#ff2a1a');
        emitDotMat.color.set(colHex);


        const above = sy >= yO;
        const n1 = above ? 1.0 : nW, n2 = above ? nW : 1.0;
        const iDeg = above ? Math.abs(aDeg) : 180 - Math.abs(aDeg);
        const sinR = Math.sin(iDeg * K.DEG) * n1 / n2;
        const tir = sinR > 1.0;
        const rDeg = tir ? null : Math.asin(K.clamp(sinR, -1, 1)) / K.DEG;
        const crit = n1 > n2 ? (Math.asin(K.clamp(n2 / n1, -1, 1)) / K.DEG) : null;

        drawScaleDisc(iDeg, rDeg, aDeg, tir, crit);

      }
    };
  }

  // ===========================================================================
  // 9. 眼球模型（六倍放大教学模型：白巩膜血丝/虹膜角膜/眼外肌/视神经，透视后晶状体/悬韧带/睫状体/视网膜血管/配镜矫正）
  //    局部 +X 指向眼球后极（视网膜/视神经），角膜朝局部 -X；与 eyeGeometry/eyeLocalTrace 完全同源
  // ===========================================================================
  function buildEyeModel(M, item, beamY) {
    const group = new THREE.Group();
    const eyeAxisY = 104; // 与 optics-sandbox-physics.js 的 eyeGeometry.eyeAxisY 默认值严格一致！
    const outerG = new THREE.Group(); group.add(outerG);
    const innerG = new THREE.Group(); group.add(innerG);
    const glassG = new THREE.Group(); group.add(glassG);

    // 浅灰圆底座 + 金属托杯
    K.mesh(K.latheY([[0.01, 0], [52, 0], [54, 4], [50, 12], [38, 17], [14, 18], [10, 22], [0.01, 22]], 56), M.collarSatin, 0, 0, 0, group);
    K.mesh(K.cylY(9, eyeAxisY - 80, 32), M.postChrome, 8, (eyeAxisY - 60) / 2 + 10, 0, group);
    K.mesh(K.cylY(30, 8, 40), M.brightAlu, 6, eyeAxisY - 64, 0, group);

    // 巩膜血丝纹理
    const scleraC = K.makeCanvas(1024, 512), scx = scleraC.getContext('2d');
    scx.fillStyle = '#f7f4ee'; scx.fillRect(0, 0, 1024, 512);
    scx.strokeStyle = 'rgba(220,80,80,0.28)'; scx.lineWidth = 1.3;
    for (let k = 0; k < 160; k++) {
      let x = Math.random() * 1024, y = Math.random() * 512;
      scx.beginPath(); scx.moveTo(x, y);
      for (let s = 0; s < 5; s++) { x += (Math.random() - 0.5) * 38; y += (Math.random() - 0.5) * 24; scx.lineTo(x, y); }
      scx.stroke();
    }
    const scleraTex = K.canvasTex(scleraC, true);
    const scleraMat = ownMat(new THREE.MeshPhysicalMaterial({
      map: scleraTex, color: '#ffffff', roughness: 0.24, metalness: 0.02, clearcoat: 0.7, envMapIntensity: 0.9, transparent: true, opacity: 1.0
    }));
    scleraMat.userData.persistent = true;

    // 虹膜纹理（棕黄/琥珀色放射纤维 + 深瞳孔）
    const irisC = K.makeCanvas(512, 512), icx = irisC.getContext('2d');
    icx.fillStyle = '#111111'; icx.fillRect(0, 0, 512, 512);
    icx.save(); icx.translate(256, 256);
    icx.beginPath(); icx.arc(0, 0, 220, 0, Math.PI * 2); icx.clip();
    icx.fillStyle = '#6b4423'; icx.fillRect(-256, -256, 512, 512);
    for (let k = 0; k < 260; k++) {
      const a = (k / 260) * Math.PI * 2;
      icx.strokeStyle = k % 3 === 0 ? 'rgba(212,168,83,0.55)' : 'rgba(44,26,12,0.45)';
      icx.lineWidth = 2 + (k % 4);
      icx.beginPath(); icx.moveTo(Math.cos(a) * 78, Math.sin(a) * 78); icx.lineTo(Math.cos(a) * 225, Math.sin(a) * 225); icx.stroke();
    }
    icx.beginPath(); icx.arc(0, 0, 218, 0, Math.PI * 2); icx.strokeStyle = '#2c1d12'; icx.lineWidth = 10; icx.stroke();
    icx.beginPath(); icx.arc(0, 0, 88, 0, Math.PI * 2); icx.fillStyle = '#080808'; icx.fill();
    icx.restore();
    const irisMat = ownMat(new THREE.MeshStandardMaterial({ map: K.canvasTex(irisC, true), roughness: 0.35, transparent: true, opacity: 1 }));
    irisMat.userData.persistent = true;

    // 粉红血管视网膜内壁贴图
    const retC = K.makeCanvas(1024, 512), rcx = retC.getContext('2d');
    rcx.fillStyle = '#e98a92'; rcx.fillRect(0, 0, 1024, 512);
    for (let b = 0; b < 22; b++) {
      let x = 120 + Math.random() * 780, y = 256 + (Math.random() - 0.5) * 60;
      const dir = x > 512 ? -1 : 1;
      rcx.strokeStyle = 'rgba(175,40,58,0.55)'; rcx.lineWidth = 3;
      rcx.beginPath(); rcx.moveTo(x, y);
      for (let s = 0; s < 10; s++) { x += dir * (12 + Math.random() * 14); y += (Math.random() - 0.5) * 26; rcx.lineTo(x, y); }
      rcx.stroke();
    }
    // 黄斑区
    rcx.fillStyle = 'rgba(180,80,50,0.35)'; rcx.beginPath(); rcx.arc(512, 256, 32, 0, Math.PI * 2); rcx.fill();
    const retinaMat = ownMat(new THREE.MeshStandardMaterial({ map: K.canvasTex(retC, true), roughness: 0.55, side: THREE.DoubleSide, transparent: true, opacity: 0.96, depthWrite: false }));
    retinaMat.userData.persistent = true;

    const lensMat = ownMat(new THREE.MeshPhysicalMaterial({
      color: '#9be8ff', roughness: 0.06, metalness: 0.04, emissive: '#1c5f7a', emissiveIntensity: 0.35, transparent: true, opacity: 0.88, clearcoat: 1, envMapIntensity: 1.4, depthWrite: false
    }));
    lensMat.userData.persistent = true;
    const muscleMat = ownMat(new THREE.MeshStandardMaterial({ color: '#c85254', roughness: 0.55 }));
    const corneaMat = ownMat(new THREE.MeshPhysicalMaterial({
      color: '#9de8ff', roughness: 0.03, metalness: 0.05, transparent: true, opacity: 0.42, clearcoat: 1, envMapIntensity: 1.8, side: THREE.DoubleSide, depthWrite: false
    }));
    const nerveMat = ownMat(new THREE.MeshStandardMaterial({ color: '#efe4cf', roughness: 0.6 }));
    nerveMat.userData.persistent = true;
    muscleMat.userData.persistent = true;
    corneaMat.userData.persistent = true;

    let lastSig = '';
    return {
      group,
      update(it) {
        const P = window.OpticsSandboxPhysics;
        const g = P ? P.eyeGeometry(it) : { xLens: -12, xRet: 56, lensThk: 15, xGlass: -76, glasses: it.glasses || 'none', glassF: -203.5 };
        const xray = !!it.xray;
        const sig = `${g.xRet.toFixed(1)}|${g.lensThk.toFixed(1)}|${xray}|${g.glasses}|${g.glassF ? g.glassF.toFixed(1) : 0}`;
        if (sig === lastSig) return;
        lastSig = sig;

        // 清理动态子组重建（底座保留）
        [outerG, innerG, glassG].forEach(gr => {
          disposeChildren(gr);
          gr.position.set(0, eyeAxisY, 0);
        });

        // 眼球椭球参数：前极角膜缘在 x=-50，后极巩膜外壁在 xRet + 12（正常 68，近视 84，远视 53）
        const xFront = -50, xBack = g.xRet + 11;
        const cx = (xFront + xBack) / 2, hx = (xBack - xFront) / 2;
        const rY = 62, rZ = 62; // 半径 62mm（六倍放大约 Ø124mm）
        const sph = new THREE.SphereGeometry(1, 64, 40);
        const sclera = new THREE.Mesh(sph, scleraMat);
        sclera.scale.set(hx, rY, rZ);
        sclera.position.set(cx, 0, 0);
        scleraMat.opacity = xray ? 0.16 : 1.0;
        scleraMat.depthWrite = !xray;
        sclera.renderOrder = xray ? 9 : 2;
        outerG.add(sclera);

        // 视网膜内壳（后半部分粉红血管内壁，透视时清晰可见，覆满视网膜面）
        const retGeo = new THREE.SphereGeometry(1, 56, 32, 0, Math.PI * 2, 0, Math.PI * 0.62);
        retGeo.rotateZ(-Math.PI / 2); // 球冠顶点从 +Y 转到 +X（后极），前部完全敞开
        const retina = new THREE.Mesh(retGeo, retinaMat);
        retina.scale.set(hx - 3, rY - 2.5, rZ - 2.5);
        retina.position.set(cx - 1, 0, 0);
        retinaMat.opacity = xray ? 0.55 : 0.0;
        retinaMat.depthWrite = false;
        retina.visible = xray;
        retina.renderOrder = 3;
        innerG.add(retina);

        // 虹膜盘与角膜（前端局部 -X 方向，瞳孔孔心对准光轴）
        const irisGeo = new THREE.RingGeometry(9.5, 23.5, 48);
        irisGeo.rotateY(-Math.PI / 2); // 朝向局部 -X（朝前）
        irisMat.opacity = xray ? 0.9 : 1.0; irisMat.depthWrite = !xray;
        const irisMesh = K.mesh(irisGeo, irisMat, xFront - 1.5, 0, 0, outerG);
        irisMesh.renderOrder = xray ? 4 : 2;
        // 角膜凸出球冠（朝向 -X）
        const corneaGeo = new THREE.SphereGeometry(34, 40, 24, 0, Math.PI * 2, 0, 0.86);
        corneaGeo.rotateZ(Math.PI / 2); // 球冠顶朝 -X
        K.mesh(corneaGeo, corneaMat, xFront + 22, 0, 0, outerG).renderOrder = 6;

        // 4 条眼外肌带（上下内外）
        for (const ang of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
          const my = Math.cos(ang) * (rY + 1.5), mz = Math.sin(ang) * (rZ + 1.5);
          const curve = new THREE.CatmullRomCurve3([
            new THREE.Vector3(cx - hx * 0.35, my * 0.98, mz * 0.98),
            new THREE.Vector3(cx + hx * 0.2, my * 1.08, mz * 1.08),
            new THREE.Vector3(xBack - 8, my * 0.55, mz * 0.55)
          ]);
          K.mesh(new THREE.TubeGeometry(curve, 20, 4.2, 10, false), muscleMat, 0, 0, 0, outerG);
        }
        // 视神经（从后极伸出，末端分束断面）
        K.mesh(K.cylX(11, 44, 32), nerveMat, xBack + 20, -3, 0, outerG);
        const endCap = new THREE.CircleGeometry(10.5, 32); endCap.rotateY(Math.PI / 2);
        K.mesh(endCap, muscleMat, xBack + 42, -3, 0, outerG);

        // 内部透视结构：双凸晶状体（随调焦变厚变薄！）
        const lensRa = 20.5;
        const prof = [];
        const N = 24;
        for (let i = N; i >= 0; i--) {
          const r = Math.max(0.01, lensRa * i / N);
          prof.push([r, -g.lensThk / 2 * Math.sqrt(Math.max(0, 1 - (r / lensRa) * (r / lensRa)))]);
        }
        for (let i = 0; i <= N; i++) {
          const r = Math.max(0.01, lensRa * i / N);
          prof.push([r, g.lensThk / 2 * Math.sqrt(Math.max(0, 1 - (r / lensRa) * (r / lensRa)))]);
        }
        const lensGeo = new THREE.LatheGeometry(prof.map(p => new THREE.Vector2(p[0], p[1])), 48);
        lensGeo.rotateZ(-Math.PI / 2);
        lensGeo.computeVertexNormals();
        K.mesh(lensGeo, lensMat, g.xLens, 0, 0, innerG).renderOrder = 6;
        const lensHalo = new THREE.TorusGeometry(lensRa * 0.86, 0.55, 10, 56); lensHalo.rotateY(Math.PI / 2);
        const haloMat = ownMat(new THREE.MeshBasicMaterial({ color: '#6ee7ff', transparent: true, opacity: 0.85, depthWrite: false }));
        K.mesh(lensHalo, haloMat, g.xLens - g.lensThk * 0.42, 0, 0, innerG).renderOrder = 7;

        // 睫状体环与悬韧带细丝（24 根连向晶状体赤道）
        const ciliaryMat = ownMat(new THREE.MeshStandardMaterial({ color: '#b34d5c', roughness: 0.5 }));
        const ringC = new THREE.TorusGeometry(26, 3.2, 12, 48); ringC.rotateY(Math.PI / 2);
        K.mesh(ringC, ciliaryMat, g.xLens, 0, 0, innerG);
        for (let k = 0; k < 24; k++) {
          const th = (k / 24) * Math.PI * 2;
          const y0 = Math.cos(th) * 26, z0 = Math.sin(th) * 26;
          const y1 = Math.cos(th) * lensRa, z1 = Math.sin(th) * lensRa;
          const c = new THREE.LineCurve3(new THREE.Vector3(g.xLens - 3, y0, z0), new THREE.Vector3(g.xLens, y1, z1));
          K.mesh(new THREE.TubeGeometry(c, 2, 0.35, 5, false), M.brightAlu, 0, 0, 0, innerG);
        }

        // 眼前眼镜镜片（凹透镜矫正近视 / 凸透镜矫正远视，位置与追迹 xGlass 一致）
        if (g.glasses !== 'none') {
          const isConc = g.glasses === 'concave';
          const rLens = 22;
          const ct = isConc ? 2.4 : 11, et = isConc ? 9.5 : 2.4;
          const geo = lensSectionGeo(rLens, ct, et, isConc ? 'biconcave' : 'biconvex');
          const lm = new THREE.Mesh(geo, M.lensGlass);
          lm.position.set(g.xGlass, 0, 0);
          lm.renderOrder = 7;
          glassG.add(lm);
          const rimGeo = new THREE.TorusGeometry(rLens + 0.8, 1.3, 12, 56); rimGeo.rotateY(Math.PI / 2);
          K.mesh(rimGeo, M.satinNickel, g.xGlass, 0, 0, glassG);
          // 小支架立柱从镜片下沿一直延伸到桌面 (局部 y = -eyeAxisY)，配圆底座，不挡光束
          const postLen = eyeAxisY - rLens - 2;
          K.mesh(new THREE.CylinderGeometry(2.0, 2.4, postLen, 20), M.postChrome, g.xGlass, -rLens - 1 - postLen / 2, 0, glassG);
          K.mesh(new THREE.CylinderGeometry(22, 24, 6, 36), M.plinthDark, g.xGlass, -eyeAxisY + 3, 0, glassG);
        }
      }
    };
  }

  // ===========================================================================
  // 10. 白光色散演示器（深灰底座 + 左端白光灯筒（出光口局部 x=0）+ 前端圆台棱镜座）
  // ===========================================================================
  function buildDispUnit(M, item, beamY) {
    const group = new THREE.Group();
    // 深灰圆角金属底座（沿局部 X 长 200，宽 Z 120，高 22）
    K.mesh(K.rboxGeo(200, 22, 118, 6, 2.5), M.plinthDark, -52, 11, 0, group);
    K.mesh(K.rboxGeo(188, 3, 108, 3, 1), M.bridgeDark, -52, 23, 0, group);
    // 白色铭牌与电源开关
    const lab = plateMesh('BIN-LAB', '白光色散演示器', 68, 20, { bg: '#f1f5f9', fg: '#0f172a', border: '#94a3b8' });
    lab.position.set(-62, 24.7, 38); lab.rotation.x = -Math.PI / 2;
    group.add(lab);
    K.mesh(K.rboxGeo(12, 4, 10, 1.5, 0.5), M.rubber, -24, 25, 40, group);
    const swRock = K.mesh(K.rboxGeo(8, 5, 7, 1.2, 0.4), M.rockerRed, -24, 28, 40, group);

    // 白光灯筒：出光口位于局部 x=0（与光源追迹起点一致），筒身向后延伸 x ∈ [-104, -2]，中心高度 beamY
    const lampMat = ownMat(new THREE.MeshStandardMaterial({ color: '#3b4250', roughness: 0.34, metalness: 0.72 }));
    K.mesh(K.cylX(25, 94, 48), lampMat, -51, beamY, 0, group);
    // 前端白色聚光罩与金属前压环
    K.mesh(K.cylX(23, 6, 48), M.brightAlu, -5, beamY, 0, group);
    const fRing = new THREE.TorusGeometry(22, 2.2, 14, 56); fRing.rotateY(Math.PI / 2);
    K.mesh(fRing, M.screwSteel, -2, beamY, 0, group);
    // 灯口发光白盘（开在 x=-0.8，紧贴出光基准 x=0）
    const lampEmitMat = ownMat(new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }));
    const lc = new THREE.CircleGeometry(20, 40); lc.rotateY(Math.PI / 2);
    K.mesh(lc, lampEmitMat, -0.8, beamY, 0, group);
    // 散热槽环 4 道与尾部电源线套
    for (const rx of [-68, -60, -52, -44]) {
      const t = new THREE.TorusGeometry(25.2, 0.8, 10, 40); t.rotateY(Math.PI / 2);
      K.mesh(t, M.rubber, rx, beamY, 0, group);
    }
    K.mesh(K.cylX(8, 14, 24), M.rubber, -103, beamY, 0, group);
    // 灯筒下方支撑块（底座上高起到 beamY-22）
    const supH = beamY - 22 - 20;
    K.mesh(K.rboxGeo(46, supH, 44, 4, 1.5), M.plinthDark, -54, 22 + supH / 2, 0, group);

    // 前方圆形棱镜圆台（局部 x = +86mm 处，顶面高 beamY - 44，供放置小棱镜）
    const tableX = 86;
    K.mesh(K.cylY(46, 12, 48), M.screwSteel, tableX, 24 + 6, 0, group);
    const pedTopH = (beamY - 42) - 36;
    K.mesh(K.cylY(36, Math.max(8, pedTopH), 48), M.plinthDark, tableX, 36 + Math.max(8, pedTopH) / 2, 0, group);
    const topDisc = K.mesh(K.cylY(44, 8, 48), M.screwSteel, tableX, (beamY - 42), 0, group);
    // 圆台顶面金属刻圈
    const tr = new THREE.TorusGeometry(36, 1.0, 10, 48); tr.rotateX(Math.PI / 2);
    K.mesh(tr, M.brightAlu, tableX, beamY - 37.8, 0, group);

    blobShadow(group, 260, 145, -30, 0, 0.34);
    return {
      group,
      update(it) {
        lampEmitMat.color.set(it.on !== false ? '#ffffff' : '#2a2f38');
        swRock.rotation.z = it.on !== false ? -0.24 : 0.24;
      }
    };
  }

  // ===========================================================================
  // 11. 色素混合玻璃杯（直筒透明玻璃杯 + 比尔-朗伯混合色水体 + 刻度）
  // ===========================================================================
  function mixPigmentColor(drops) {
    // 与光学物理吸收逻辑一致的直观减色混合（多通道透射率相乘）
    const d = drops || {};
    let r = 1, g = 1, b = 1;
    const k = { blue: [0.06, 0.32, 0.95], red: [0.95, 0.06, 0.14], yellow: [0.92, 0.85, 0.06] };
    for (const key of ['blue', 'red', 'yellow']) {
      const n = d[key] || 0;
      if (!n) continue;
      const eff = 1 - Math.exp(-n * 0.42); // 滴数饱和度曲线（1 滴淡、4 滴浓）
      r *= (1 - eff) + eff * k[key][0];
      g *= (1 - eff) + eff * k[key][1];
      b *= (1 - eff) + eff * k[key][2];
    }
    const hex = v => Math.round(K.clamp(v, 0, 1) * 255).toString(16).padStart(2, '0');
    return '#' + hex(r) + hex(g) + hex(b);
  }

  function buildWaterCup(M, item, beamY) {
    const group = new THREE.Group();
    const cupMat = ownMat(new THREE.MeshPhysicalMaterial({
      color: '#eef9ff', metalness: 0.02, roughness: 0.04, transparent: true, opacity: 0.24, clearcoat: 1, side: THREE.DoubleSide, depthWrite: false
    }));
    // 杯身外壁（上口半径 44，下底半径 40，高 104mm，底部在 y=3）
    const shellGeo = new THREE.CylinderGeometry(44, 40, 102, 56, 1, true);
    K.mesh(shellGeo, cupMat, 0, 3 + 51, 0, group).renderOrder = 7;
    // 厚实玻璃杯底与杯口玻璃亮环
    K.mesh(K.cylY(40, 5, 56), glassMat('#e3f4f8', 0.45, 0.05), 0, 5.5, 0, group).renderOrder = 7;
    const rim = new THREE.TorusGeometry(43.5, 1.6, 12, 64); rim.rotateX(Math.PI / 2);
    K.mesh(rim, M.halfGlassEdge, 0, 105, 0, group).renderOrder = 9;
    const botRing = new THREE.TorusGeometry(40, 1.2, 10, 56); botRing.rotateX(Math.PI / 2);
    K.mesh(botRing, M.halfGlassEdge, 0, 3, 0, group).renderOrder = 9;

    // 内部水体圆柱（颜色与高度动态更新）
    const waterMat = ownMat(new THREE.MeshPhysicalMaterial({
      color: '#dff4ff', transparent: true, opacity: 0.44, roughness: 0.08, clearcoat: 1, depthWrite: false
    }));
    const waterGeo = new THREE.CylinderGeometry(41.5, 38.5, 1, 56);
    const waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.renderOrder = 6;
    group.add(waterMesh);
    // 水面椭圆亮面（略微提亮水面）
    const surfMat = ownMat(new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }));
    const surfMesh = new THREE.Mesh(new THREE.CircleGeometry(41.2, 56), surfMat);
    surfMesh.rotation.x = -Math.PI / 2;
    group.add(surfMesh);

    // 容量刻度贴图（透明底黑字）
    const mc = K.makeCanvas(256, 512), mctx = mc.getContext('2d');
    mctx.fillStyle = 'rgba(30,41,59,0.72)';
    mctx.font = 'bold 26px Arial'; mctx.textAlign = 'left';
    [50, 100, 150, 200].forEach((ml, i) => {
      const yy = 440 - i * 92;
      mctx.fillRect(40, yy, i % 2 === 0 ? 42 : 28, 3);
      if (i % 1 === 0) mctx.fillText(String(ml), 92, yy + 8);
    });
    mctx.fillStyle = 'rgba(30,41,59,0.6)'; mctx.font = 'bold 20px Arial';
    mctx.fillText('mL', 160, 450);
    const mm = ownMat(new THREE.MeshBasicMaterial({ map: K.canvasTex(mc, true), transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    const labelP = new THREE.Mesh(new THREE.PlaneGeometry(34, 68), mm);
    labelP.position.set(0, 62, 42.2);
    group.add(labelP);

    blobShadow(group, 105, 105, 0, 0, 0.3);
    let lastCol = '';
    return {
      group,
      update(it) {
        const d = it.drops || {};
        const col = mixPigmentColor(d);
        const totDrops = (d.red || 0) + (d.yellow || 0) + (d.blue || 0);
        const hW = K.clamp(62 + totDrops * 1.6, 40, 92);
        waterMesh.scale.set(1, hW, 1);
        waterMesh.position.y = 8 + hW / 2;
        surfMesh.position.y = 8 + hW + 0.2;
        const sr = 41.5 - (1 - hW / 102) * 0; surfMesh.scale.set(1, 1, 1);
        if (col !== lastCol) { lastCol = col; waterMat.color.set(col); }
      }
    };
  }

  // ===========================================================================
  // 12. 色素滴瓶（蓝 B / 红 R / 黄 Y 软胶瓶身 + 白尖嘴盖 + 大字母标签）
  // ===========================================================================
  function buildDropBottle(M, item) {
    const group = new THREE.Group();
    const bodyG = new THREE.Group();
    group.add(bodyG);
    let lastPig = '';
    return {
      group,
      update(it) {
        const pig = it.pigment || 'blue';
        if (pig === lastPig) return;
        lastPig = pig;
        disposeChildren(bodyG);
        const cfg = {
          blue: { col: '#1d4ed8', let: 'B', name: '蓝色素', txt: '#ffffff' },
          red: { col: '#dc2626', let: 'R', name: '红色素', txt: '#ffffff' },
          yellow: { col: '#eab308', let: 'Y', name: '黄色素', txt: '#1e293b' }
        }[pig] || { col: '#1d4ed8', let: 'B', name: '色素', txt: '#fff' };

        const bm = ownMat(new THREE.MeshStandardMaterial({ color: cfg.col, roughness: 0.28, metalness: 0.05, clearcoat: 0.6 }));
        // 圆角方瓶身（高 50，宽 38，厚 34）——整体高控制在 66mm 以下不挡水平光路
        K.mesh(K.rboxGeo(34, 42, 38, 6, 2.2), bm, -4, 21, 0, bodyG);
        // 白色尖嘴盖（圆锥滴嘴）
        const capMat = ownMat(new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.32 }));
        K.mesh(K.latheY([[0.01, 0], [13, 0], [13, 8], [8, 13], [3, 22], [1.5, 23], [0.01, 23]], 32), capMat, -4, 42, 0, bodyG);
        // 大字母标签贴四面（朝 +X / -X / +Z / -Z 四面贴，任何角度都看得见！）
        const lc = K.makeCanvas(256, 256), lctx = lc.getContext('2d');
        lctx.fillStyle = '#ffffff'; lctx.fillRect(0, 0, 256, 256);
        lctx.fillStyle = cfg.let === 'Y' ? '#eab308' : cfg.col;
        lctx.fillRect(0, 0, 256, 18);
        lctx.fillStyle = cfg.txt === '#1e293b' ? '#1e293b' : cfg.col;
        lctx.font = 'bold 150px Arial, sans-serif'; lctx.textAlign = 'center'; lctx.textBaseline = 'middle';
        lctx.fillText(cfg.let, 128, 130);
        lctx.fillStyle = '#334155'; lctx.font = 'bold 30px "PingFang SC", sans-serif';
        lctx.fillText(cfg.name, 128, 220);
        const lm = ownMat(new THREE.MeshStandardMaterial({ map: K.canvasTex(lc, true), roughness: 0.5 }));
        const p1 = new THREE.PlaneGeometry(30, 30); p1.rotateY(Math.PI / 2);
        K.mesh(p1, lm, 13.2, 21, 0, bodyG);
        const p2 = new THREE.PlaneGeometry(30, 30); p2.rotateY(-Math.PI / 2);
        K.mesh(p2, lm, -21.2, 21, 0, bodyG);
        const p3 = new THREE.PlaneGeometry(28, 30);
        K.mesh(p3, lm, -4, 21, 19.2, bodyG);
        blobShadow(bodyG, 50, 52, -4, 0, 0.34);
      }
    };
  }

  // ===========================================================================
  // 13. 电子温度计（探针式 LCD 绿屏黑字，感温探针位于光轴高 y=beamY）
  // ===========================================================================
  function buildThermoDigital(M, item, beamY) {
    const group = new THREE.Group();
    // 不锈钢小立架（后方托住机身底部，不挡感温探针光路）
    K.mesh(K.rboxGeo(34, 5, 46, 2, 0.8), M.screwSteel, -10, 2.5, 0, group);
    K.mesh(K.rboxGeo(5, beamY - 14, 30, 1.5, 0.5), M.screwSteel, -12, (beamY - 14) / 2 + 5, 0, group);

    // 金属探针杆：感温端点位于 (0, beamY, 0)（探针金属感温头 y ∈ [beamY-9, beamY+10]）
    K.mesh(K.cylY(3.2, 14, 24), M.penSilver, 0, beamY + 1, 0, group);
    K.mesh(K.latheY([[0.01, -8], [2.8, -5], [3.2, 0], [0.01, 0]], 24), M.penSilver, 0, beamY, 0, group); // 感温尖端探针
    K.mesh(K.cylY(2.4, 12, 20), M.penSilver, 0, beamY + 12, 0, group);

    // 银灰手持机身（细长方棒从 y=beamY+18 向上延伸到 beamY+112，正面 +X 嵌绿色 LCD）
    const caseMat = ownMat(new THREE.MeshStandardMaterial({ color: '#d8dde3', roughness: 0.32, metalness: 0.55 }));
    K.mesh(K.rboxGeo(13, 92, 30, 5, 2), caseMat, -1.5, beamY + 64, 0, group);
    K.mesh(K.rboxGeo(12, 14, 26, 4, 1.5), M.penSilver, -1.5, beamY + 112, 0, group);

    // LCD 画布动态绘制（绿色背光黑字，经典电子温度计界面）
    const lcdC = K.makeCanvas(256, 360);
    const lcdMat = ownMat(new THREE.MeshStandardMaterial({ map: null, roughness: 0.25, emissive: '#9ab38e', emissiveIntensity: 0.18 }));
    const drawLCD = (tempC, on) => {
      const ctx = lcdC.getContext('2d');
      ctx.fillStyle = on ? '#a8bf98' : '#59665a';
      ctx.fillRect(0, 0, 256, 360);
      ctx.strokeStyle = '#283428'; ctx.lineWidth = 8; ctx.strokeRect(4, 4, 248, 352);
      ctx.fillStyle = '#1b261b';
      ctx.font = 'bold 24px Arial'; ctx.fillText('BIN-LAB', 24, 42);
      ctx.font = 'bold 20px Arial'; ctx.textAlign = 'right'; ctx.fillText(on ? 'ON' : 'OFF', 232, 42);
      ctx.textAlign = 'center';
      ctx.font = 'bold 86px "Courier New", monospace';
      const tStr = on ? Number(tempC).toFixed(1) : '---.-';
      ctx.fillText(tStr, 120, 190);
      ctx.font = 'bold 42px Arial'; ctx.fillText('℃', 212, 185);
      ctx.textAlign = 'left'; ctx.font = 'bold 22px Arial';
      ctx.fillText('RANGE -50~300℃', 22, 326);
      if (!lcdMat.map) {
        lcdMat.map = K.canvasTex(lcdC, true);
        lcdMat.needsUpdate = true;
      } else {
        lcdMat.map.needsUpdate = true;
      }
    };
    const lcdPlane = new THREE.PlaneGeometry(23, 34); lcdPlane.rotateY(Math.PI / 2);
    K.mesh(lcdPlane, lcdMat, 5.2, beamY + 66, 0, group);
    drawLCD(item.tempC || 22, item.lcdOn !== false);
    // 小按键
    K.mesh(K.cylX(3.2, 2, 20), M.rockerRed, 5.6, beamY + 30, 0, group);
    blobShadow(group, 46, 56, -8, 0, 0.3);

    let lastShown = -99, lastOn = true;
    return {
      group,
      update(it) {
        const t = it._temp != null ? it._temp : (it.tempC != null ? it.tempC : 22.0);
        const on = it.lcdOn !== false;
        if (Math.abs(t - lastShown) >= 0.08 || on !== lastOn) {
          lastShown = t; lastOn = on;
          drawLCD(t, on);
        }
      }
    };
  }

  // ===========================================================================
  // 14. 红水温度计（-20~120℃ 玻璃毛细液柱，感温红泡位于光轴高 beamY）
  // ===========================================================================
  function buildThermoRed(M, item, beamY) {
    const group = new THREE.Group();
    // 玻璃外管（从下端 y=beamY-10 到 y=beamY+250，半径 3.8）
    const tubeMat = ownMat(new THREE.MeshPhysicalMaterial({
      color: '#ffffff', transparent: true, opacity: 0.28, roughness: 0.04, clearcoat: 1, envMapIntensity: 1.5, depthWrite: false
    }));
    K.mesh(new THREE.CylinderGeometry(3.8, 3.8, 262, 24), tubeMat, 0, beamY + 120, 0, group).renderOrder = 8;
    // 感温红玻璃泡（中心在 y = beamY，与物理碰撞圆心 (it.x, it.z) 在光轴高精确重合）
    const redMat = ownMat(new THREE.MeshStandardMaterial({ color: '#e11d48', roughness: 0.2, emissive: '#991b1b', emissiveIntensity: 0.18 }));
    K.mesh(new THREE.SphereGeometry(6.2, 28, 20), redMat, 0, beamY, 0, group).renderOrder = 4;
    // 白色刻度背条（细白条贴在管后方，衬托红液柱清晰醒目）
    const scC = K.makeCanvas(128, 2048), sctx = scC.getContext('2d');
    sctx.fillStyle = '#fcfcf8'; sctx.fillRect(0, 0, 128, 2048);
    // 刻度映射：-20℃ 在画布底部 1960，120℃ 在画布顶部 80（温度区间 140℃ 对应 1880px，13.43px/℃）
    for (let t = -20; t <= 120; t += 2) {
      const y = 1960 - ((t + 20) / 140) * 1880;
      const major = t % 20 === 0, mid = t % 10 === 0;
      sctx.fillStyle = '#1e293b';
      sctx.fillRect(major ? 8 : (mid ? 20 : 34), y, major ? 58 : (mid ? 44 : 28), major ? 4 : 2.5);
      if (major) { sctx.font = 'bold 34px Arial'; sctx.fillText(String(t), 70, y + 12); }
    }
    sctx.fillStyle = '#dc2626'; sctx.font = 'bold 36px Arial'; sctx.fillText('℃', 76, 40);
    const scaleMat = ownMat(new THREE.MeshStandardMaterial({ map: K.canvasTex(scC, true), roughness: 0.6 }));
    const sp = new THREE.PlaneGeometry(8, 250); sp.rotateY(Math.PI / 2);
    K.mesh(sp, scaleMat, -4.4, beamY + 116, 0, group);

    // 红色液柱（半径 1.5 的圆柱，高度随温度从 0 到顶线性变）
    const colMesh = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.55, 1, 16), redMat);
    group.add(colMesh);

    // 桌面小托架（环形托住玻璃管底，高度不超过 beamY-14 绝不挡光束）
    K.mesh(K.cylY(18, 5, 32), M.castIron, 0, 2.5, 0, group);
    K.mesh(K.cylY(9, beamY - 24, 24), M.screwSteel, 0, 5 + (beamY - 24) / 2, 0, group);
    K.mesh(K.cylY(8, 4, 24), M.brightAlu, 0, beamY - 18, 0, group);

    let lastT = -99;
    return {
      group,
      update(it) {
        const t = it._temp != null ? it._temp : (it.tempC != null ? it.tempC : 22.0);
        if (Math.abs(t - lastT) < 0.05) return;
        lastT = t;
        // -20 到 120 映射高度 0 到 235mm
        const h = K.clamp(((t + 20) / 140) * 235, 4, 240);
        colMesh.scale.set(1, h, 1);
        colMesh.position.set(0, beamY + h / 2 - 1, 0);
      }
    };
  }

  // ===========================================================================
  // 15. 玻璃水槽 300×200（透明五面玻璃缸 + 水体 + 顶部亮玻璃边框，水体参与水平光折射）
  // ===========================================================================
  function buildWaterTank(M, item, beamY) {
    const group = new THREE.Group();
    const W = item.wMm || 260, D = item.dMm || 150, H = 164;
    // 五面玻璃壁（壁厚 3mm）
    const wallMat = glassMat('#dff4f2', 0.22, 0.05);
    // 底板
    K.mesh(K.rboxGeo(D + 6, 4, W + 6, 0.5, 0.2), wallMat, 0, 2, 0, group).renderOrder = 6;
    // 前后壁（局部 x = ±D/2，不挡光时透明可见）与左右壁（局部 z = ±W/2）
    for (const xs of [-1, 1]) K.mesh(K.rboxGeo(3, H, W, 0.5, 0.2), wallMat, xs * (D / 2), H / 2, 0, group).renderOrder = 7;
    for (const zs of [-1, 1]) K.mesh(K.rboxGeo(D, H, 3, 0.5, 0.2), wallMat, 0, H / 2, zs * (W / 2), group).renderOrder = 7;
    // 顶部玻璃厚边亮框（12 条亮框边）
    for (const zs of [-1, 1]) K.mesh(K.rboxGeo(D + 4, 3, 3.2, 0.4, 0.2), M.halfGlassEdge, 0, H, zs * (W / 2), group).renderOrder = 9;
    for (const xs of [-1, 1]) K.mesh(K.rboxGeo(3.2, 3, W + 4, 0.4, 0.2), M.halfGlassEdge, xs * (D / 2), H, 0, group).renderOrder = 9;
    // 四根竖向玻璃棱亮线
    for (const xs of [-1, 1]) for (const zs of [-1, 1]) K.mesh(K.cylY(1.4, H, 10), M.halfGlassEdge, xs * (D / 2), H / 2, zs * (W / 2), group).renderOrder = 9;

    // 内部水体（高度按 waterLevel 占 H 比例；物理 nInside=1.333）
    const waterMat = ownMat(new THREE.MeshPhysicalMaterial({
      color: '#8ee3ef', transparent: true, opacity: 0.20, roughness: 0.05, clearcoat: 1, depthWrite: false
    }));
    const wl = K.clamp(item.waterLevel != null ? item.waterLevel : 0.62, 0.1, 0.92);
    const waterH = H * wl - 5;
    K.mesh(K.rboxGeo(D - 3, waterH, W - 3, 0.6, 0.2), waterMat, 0, 4 + waterH / 2, 0, group).renderOrder = 5;
    // 水面高光镜面薄面
    const surf = new THREE.Mesh(new THREE.PlaneGeometry(D - 4, W - 4), ownMat(new THREE.MeshBasicMaterial({
      color: '#e0fbff', transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide
    })));
    surf.rotation.x = -Math.PI / 2; surf.position.set(0, 4 + waterH + 0.2, 0);
    group.add(surf);

    // 侧壁刻度线（印在正面靠左边缘局部 z = -W/2+16，透明细贴条）
    const mc = K.makeCanvas(128, 512), mctx = mc.getContext('2d');
    mctx.strokeStyle = 'rgba(14,116,144,0.75)'; mctx.fillStyle = 'rgba(14,116,144,0.8)';
    mctx.lineWidth = 3; mctx.font = 'bold 24px Arial';
    for (let k = 0; k <= 8; k++) {
      const y = 470 - k * 52;
      mctx.beginPath(); mctx.moveTo(20, y); mctx.lineTo(k % 2 === 0 ? 66 : 46, y); mctx.stroke();
      if (k % 2 === 0) mctx.fillText(String(k * 20), 74, y + 8);
    }
    const scaleP = new THREE.Mesh(new THREE.PlaneGeometry(26, 104), ownMat(new THREE.MeshBasicMaterial({ map: K.canvasTex(mc, true), transparent: true, depthWrite: false })));
    scaleP.position.set(D / 2 + 1.7, 66, -W / 2 + 22); scaleP.rotation.y = Math.PI / 2;
    group.add(scaleP);
    blobShadow(group, D + 30, W + 30, 0, 0, 0.24);
    return { group, update() {} };
  }

  // ===========================================================================
  // 16. 玩具鱼 76mm（立体金鱼造型，散射暖光参与光路追迹）
  // ===========================================================================
  function buildToyFish(M, item, beamY) {
    const group = new THREE.Group();
    const fishG = new THREE.Group();
    group.add(fishG);
    const orange = ownMat(new THREE.MeshPhysicalMaterial({ color: '#fb8c1e', roughness: 0.28, clearcoat: 1, envMapIntensity: 1.2 }));
    const finMat = ownMat(new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.4, side: THREE.DoubleSide, transparent: true, opacity: 0.88 }));

    // 纺锤鱼身（长轴沿局部 Z 方向或局部 X？默认鱼身横躺在局部 Z 方向宽 76mm，厚度沿 X 20mm —— 让光束从侧面照鱼身散射！做成沿 Z 长 76、Y 高 36、X 厚 22）
    const bodyGeo = new THREE.SphereGeometry(1, 36, 24);
    const bm = K.mesh(bodyGeo, orange, 0, beamY, 0, fishG);
    bm.scale.set(11, 19, 38);
    // 尾鳍（在局部 -Z 后方展开扇形）
    const tailSh = new THREE.Shape();
    tailSh.moveTo(0, 0); tailSh.quadraticCurveTo(-4, 18, 2, 32); tailSh.quadraticCurveTo(14, 18, 18, 0); tailSh.quadraticCurveTo(12, -18, 2, -32); tailSh.quadraticCurveTo(-4, -18, 0, 0);
    const tailGeo = new THREE.ShapeGeometry(tailSh);
    tailGeo.rotateY(Math.PI / 2); tailGeo.rotateZ(Math.PI / 2);
    // 直接用简洁三角尾翼平面在 YZ 平面
    const tailTri = new THREE.Shape();
    tailTri.moveTo(0, 0); tailTri.lineTo(-26, 24); tailTri.quadraticCurveTo(-20, 0, -26, -24); tailTri.closePath();
    const tg = new THREE.ShapeGeometry(tailTri);
    tg.rotateY(Math.PI / 2); // shape x -> -z? 映射到局部 -Z 延伸
    // 使用 ExtrudeGeometry 明确坐标
    const ts = new THREE.Shape();
    ts.moveTo(0, 0); ts.lineTo(-28, 25); ts.quadraticCurveTo(-20, 0, -28, -25); ts.closePath();
    const tGeo = new THREE.ShapeGeometry(ts); // (x, y) 平面 -> 我们要 (z, y) 平面：rotateY(-Math.PI/2) 使 x->+z
    tGeo.rotateY(-Math.PI / 2); // (x,y,0) -> (0, y, -x) -> 原 x=-28 变为 z=+28，再加 offset z 使尾巴在负 z 端（鱼嘴在 +Z）：
    // 直接把 tGeo 顶点 z 取负平移到鱼后方 z = -36：
    const pa = tGeo.attributes.position;
    for (let i = 0; i < pa.count; i++) pa.setZ(i, -pa.getZ(i) - 36);
    tGeo.computeVertexNormals();
    K.mesh(tGeo, finMat, 0, beamY, 0, fishG);
    // 背鳍
    const ds = new THREE.Shape();
    ds.moveTo(-14, 0); ds.quadraticCurveTo(0, 22, 14, 0); ds.closePath();
    const dg = new THREE.ShapeGeometry(ds);
    dg.rotateY(-Math.PI / 2);
    K.mesh(dg, finMat, 0, beamY + 17, 0, fishG);
    // 双眼（鱼两侧 ±X 各一颗黑眼珠+白高光点，使水平光照射有视觉目标）
    for (const xs of [-1, 1]) {
      K.mesh(new THREE.SphereGeometry(3.4, 16, 12), ownMat(new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.15 })), xs * 9.2, beamY + 5, 24, fishG);
    }
    // 底座托架（鱼腹下方金属小杆托在光轴高）
    K.mesh(K.cylY(20, 5, 28), M.castIron, 0, 2.5, 0, fishG);
    K.mesh(new THREE.CylinderGeometry(2.6, 2.6, beamY - 20, 20), M.postChrome, 0, (beamY - 20) / 2 + 5, 0, fishG);
    const halo = K.makeGlowSprite('#ffae42', 90, 0.28);
    halo.position.set(0, beamY, 0);
    group.add(halo);
    blobShadow(fishG, 52, 96, 0, 0, 0.28);
    return { group, update(it) { halo.visible = it.glow !== false; } };
  }

  // ===========================================================================
  // 17. 瞄准观察镜（黑白斜条纹圆筒 + 弯折金属支臂 + 蓝玻璃目镜，前端镜片在局部 x=0）
  // ===========================================================================
  function buildSightScope(M, item, beamY) {
    const group = new THREE.Group();
    // 黑白斜条纹 Canvas 贴图
    const sc = K.makeCanvas(256, 256), sctx = sc.getContext('2d');
    sctx.fillStyle = '#f8fafc'; sctx.fillRect(0, 0, 256, 256);
    sctx.fillStyle = '#1e293b';
    for (let k = -4; k < 12; k++) {
      sctx.beginPath();
      const x0 = k * 40;
      sctx.moveTo(x0, 0); sctx.lineTo(x0 + 20, 0); sctx.lineTo(x0 + 20 - 120, 256); sctx.lineTo(x0 - 120, 256);
      sctx.closePath(); sctx.fill();
    }
    const stTex = K.canvasTex(sc, true);
    stTex.wrapS = stTex.wrapT = THREE.RepeatWrapping;
    stTex.repeat.set(2, 1);
    const stripeMat = ownMat(new THREE.MeshStandardMaterial({ map: stTex, roughness: 0.36, metalness: 0.12 }));

    // 镜筒（前端镜片在局部 x=0，筒身沿 -X 延伸 96mm，中心高 beamY）
    K.mesh(K.cylX(17, 96, 48), stripeMat, -48, beamY, 0, group);
    K.mesh(K.cylX(19, 6, 48), M.brightAlu, -2, beamY, 0, group); // 前端银圈
    K.mesh(K.cylX(19, 6, 48), M.plinthDark, -95, beamY, 0, group); // 尾端目镜座
    const lensDisc = new THREE.CircleGeometry(15, 36); lensDisc.rotateY(Math.PI / 2);
    K.mesh(lensDisc, ownMat(new THREE.MeshPhysicalMaterial({ color: '#38bdf8', roughness: 0.05, transparent: true, opacity: 0.6, clearcoat: 1 })), 1.1, beamY, 0, group).renderOrder = 5;
    // 顶部准星小珠
    K.mesh(K.cylY(1.5, 8, 12), M.brass, -28, beamY + 20, 0, group);

    // 弯折支臂 + 圆灰底座（支臂在筒身下方 x=-50 处）
    K.mesh(K.cylY(36, 9, 48), M.collarSatin, -50, 4.5, 0, group);
    K.mesh(K.cylY(26, 3, 40), M.screwSteel, -50, 10, 0, group);
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-50, 10, 0), new THREE.Vector3(-50, beamY * 0.45, 0),
      new THREE.Vector3(-50, beamY - 24, 0), new THREE.Vector3(-50, beamY - 16, 0)
    ]);
    K.mesh(new THREE.TubeGeometry(curve, 24, 4.2, 16, false), M.postChrome, 0, 0, 0, group);
    K.mesh(K.rboxGeo(14, 10, 14, 2, 0.8), M.bridgeCast, -50, beamY - 19, 0, group);
    blobShadow(group, 90, 88, -50, 0, 0.32);
    return { group, update() {} };
  }

  // ===========================================================================
  // 18. 灰色实验杆 Ø8×282（可横放桌面，也可竖立插入挡光 upright:true）
  // ===========================================================================
  function buildExpRod(M, item) {
    const group = new THREE.Group();
    const rodMat = ownMat(new THREE.MeshStandardMaterial({ color: '#9aa1a9', roughness: 0.32, metalness: 0.7 }));
    // 横放态与竖立态两组，切换 visible（避免每次重建卡顿）
    const flatG = new THREE.Group(), upG = new THREE.Group();
    group.add(flatG, upG);
    // 横放：沿局部 X 方向长 282，中心高 6mm 贴桌（不挡 beamY 光路）
    K.mesh(K.cylX(4.5, 282, 28), rodMat, 0, 6, 0, flatG);
    for (const sx of [-90, 90]) K.mesh(K.rboxGeo(14, 4, 18, 2, 0.6), M.rubber, sx, 2, 0, flatG);
    // 竖立：长 282 中心在 y=141（下端插入圆铁座，上端高 282，穿过 beamY）
    K.mesh(K.cylY(4.5, 282, 28), rodMat, 0, 141, 0, upG);
    K.mesh(K.cylY(22, 9, 36), M.castIron, 0, 4.5, 0, upG);
    K.mesh(K.cylY(8, 6, 24), M.screwSteel, 0, 11, 0, upG);
    return {
      group,
      update(it) {
        const up = !!it.upright;
        upG.visible = up; flatG.visible = !up;
      }
    };
  }

  // ===========================================================================
  // 19. 小孔板（圆孔金属板 + 立杆底座，孔径 holeMm 与物理缝隙完全同步，真空孔洞）
  // ===========================================================================
  function buildPinhole(M, item, beamY) {
    const group = new THREE.Group();
    const boardG = new THREE.Group();
    group.add(boardG);
    let builtSig = '';
    return {
      group,
      update(it) {
        const wMm = it.wMm || 90, holeMm = K.clamp(it.holeMm || 5, 2, 30);
        const sig = `${wMm}|${holeMm}`;
        if (sig !== builtSig) {
          builtSig = sig;
          disposeChildren(boardG);
          const H = 64;
          const sh = new THREE.Shape();
          const hw = wMm / 2, hh = H / 2;
          sh.moveTo(-hw, -hh); sh.lineTo(hw, -hh); sh.lineTo(hw, hh); sh.lineTo(-hw, hh); sh.closePath();
          const hole = new THREE.Path();
          hole.absarc(0, 0, holeMm / 2, 0, Math.PI * 2, true);
          sh.holes.push(hole);
          const eg = new THREE.ExtrudeGeometry(sh, { depth: 2.6, bevelEnabled: false, curveSegments: 40 });
          eg.rotateY(Math.PI / 2); // shape (x,y) -> z'=? rotateY(90): x' = z_e, z' = -x_s
          eg.translate(-1.3, beamY, 0);
          eg.computeVertexNormals();
          // 验证局部坐标：rotateY(+π/2): x' = z*1 = z_e ∈ [0,2.6] -> translate -1.3 => x ∈ [-1.3, 1.3]（关于 x=0 对称！）；
          // 原 shape x_s 映射到 z' = -x_s（对称矩形与小圆孔不受符号影响，孔心在 z=0 精确！），y = y_s + beamY 围绕 beamY 对称 ✓
          const plateM = ownMat(new THREE.MeshStandardMaterial({ color: '#2b313a', roughness: 0.42, metalness: 0.62 }));
          K.mesh(eg, plateM, 0, 0, 0, boardG);
          // 孔边银白光圈环（让学生一眼看到小孔位置！）
          const hr = new THREE.TorusGeometry(holeMm / 2 + 0.6, 0.55, 10, 40); hr.rotateY(Math.PI / 2);
          K.mesh(hr, M.penSilver, 1.4, beamY, 0, boardG);
          K.mesh(hr.clone(), M.penSilver, -1.4, beamY, 0, boardG);
        }
        // 支撑立柱与底座（低于光束中心，从下方托板）
        if (!this._footBuilt) {
          this._footBuilt = true;
          K.mesh(K.rboxGeo(46, 9, 60, 3, 1.2), M.castIron, 0, 4.5, 0, group);
          K.mesh(new THREE.CylinderGeometry(3.5, 3.5, beamY - 40, 24), M.postChrome, 0, (beamY - 40) / 2 + 8, 0, group);
          blobShadow(group, 56, 70, 0, 0, 0.3);
        }
      }
    };
  }

  // ===========================================================================
  // 统一器材模型分发器（35 底层类型全覆盖；原 16 类沿用旗舰模型，新类用本库原创模型）
  // ===========================================================================
  function buildModelFor(M, it, beamY) {
    const type = it.type;
    if (type === 'lens') return buildLensAny(M, it, beamY);
    if (type === 'halfGlass') return it.tintTea ? buildTeaGlass(M, it, beamY) : K.models.buildHalfGlass(M, it, beamY);
    if (type === 'screen') return K.models.buildScreen(M, it, beamY, { w: it.wMm || (it.big ? 200 : 100), h: it.hMm || (it.big ? 136 : 112) });

    const map = {
      laser: () => K.models.buildSandboxLaser(M, it, beamY),
      laser3: () => K.models.buildLaser3(M, it, beamY),
      fsource: () => K.models.buildFSource(M, it, beamY),
      candle: () => K.models.buildCandle(M, it, beamY),
      mirror: () => K.models.buildPlaneMirror(M, it, beamY),
      reflDemo: () => K.models.buildSandboxReflDemo(M, it, beamY),
      bench: () => K.models.buildBench(M),
      deskScreen: () => K.models.buildScreen(M, Object.assign({ wMm: 90, hMm: 84 }, it, { big: false }), beamY, { w: it.wMm || 90, h: it.hMm || 84 }),
      gridPaper: () => K.models.buildGridPaper(M),
      protractor: () => K.models.buildProtractor(M),
      ruler: () => K.models.buildRuler(M),
      triangleRuler: () => K.models.buildTriangleRuler(M),
      pencil: () => K.models.buildPencil(M),

      key3Source: () => buildKey3Source(M, it, beamY),
      torch: () => buildTorch(M, it, beamY),
      roughBoard: () => buildRoughBoard(M, it, beamY),
      sphericalMirror: () => buildSphericalMirror(M, it, beamY),
      rectGlass: () => buildRectGlass(M, it, beamY),
      triPrism: () => buildTriPrism(M, it, beamY),
      semiGlass: () => buildSemiGlass(M, it, beamY),
      refractDemo: () => buildRefractDemo(M, it, beamY),
      eyeModel: () => buildEyeModel(M, it, beamY),
      dispUnit: () => buildDispUnit(M, it, beamY),
      waterCup: () => buildWaterCup(M, it, beamY),
      dropBottle: () => buildDropBottle(M, it, beamY),
      thermoDigital: () => buildThermoDigital(M, it, beamY),
      thermoRed: () => buildThermoRed(M, it, beamY),
      waterTank: () => buildWaterTank(M, it, beamY),
      toyFish: () => buildToyFish(M, it, beamY),
      sightScope: () => buildSightScope(M, it, beamY),
      expRod: () => buildExpRod(M, it, beamY),
      pinhole: () => buildPinhole(M, it, beamY)
    };
    let raw;
    if (map[type]) raw = map[type]();
    else raw = K.models.buildLens(M, it, beamY);
    if (!raw || !raw.group) return { group: raw || new THREE.Group(), update() {} };
    const innerUpdate = typeof raw.update === 'function' ? raw.update.bind(raw) : null;
    const wrapped = {
      group: raw.group,
      cxY: raw.cxY,
      update(it, time) { if (innerUpdate) innerUpdate(it, time); },
      _raw: raw
    };
    if (raw.renderHits) wrapped.renderHits = raw.renderHits.bind(raw);
    return wrapped;
  }

  // ===========================================================================
  // 器材栏目录库：原 16 卡（补 id 字段）+ 37 张拓展卡 = 53 张精品器材卡（另支持 lens 项带 isWaterLens 水透镜外观）
  //   catId（目录卡 id）唯一，type 为底层物理/模型类型，defaults 决定派生参数
  // ===========================================================================
  const EXT_CATALOG = [
    // —— 光源类（新增 8 张，连同原 4 张共 12 张） ——
    { id: 'key3Source', type: 'key3Source', cat: 'source', title: '三线光源盒', sub: '3 红船型开关 · 独立控光', badge: '折射/棱镜/曲面镜', defaults: { ch0: true, ch1: true, ch2: true, color: 'red', on: true, spacing: 16 } },
    { id: 'torchR', type: 'torch', cat: 'source', title: '红光手电', sub: '红色发散光斑 · 三原色之一', badge: '色光的混合', defaults: { color: 'red', on: true, beamKind: 'spot', spreadDeg: 8 } },
    { id: 'torchG', type: 'torch', cat: 'source', title: '绿光手电', sub: '绿色发散光斑 · 三原色之一', badge: '色光的混合', defaults: { color: 'green', on: true, beamKind: 'spot', spreadDeg: 8 } },
    { id: 'torchB', type: 'torch', cat: 'source', title: '蓝光手电', sub: '蓝色发散光斑 · 三原色之一', badge: '色光的混合', defaults: { color: 'blue', on: true, beamKind: 'spot', spreadDeg: 8 } },
    { id: 'flash4', type: 'torch', cat: 'source', title: '四色粗光手电', sub: '红绿蓝白切换 · 粗平行光柱', badge: '玻璃水槽折射', defaults: { color: 'green', on: true, beamKind: 'beam', spreadDeg: 1 } },
    { id: 'whiteLaser', type: 'laser', cat: 'source', title: '平行白激光', sub: '白光入棱镜分七色 · 纯净准直', badge: '光的色散', defaults: { color: 'white', on: true } },
    { id: 'dispUnit', type: 'dispUnit', cat: 'source', title: '白光色散演示器', sub: '白光灯筒 + 圆台棱镜座', badge: '光的色散·红外线', defaults: { on: true } },
    { id: 'candleFlameCard', type: 'candle', cat: 'source', title: '平面镜蜡烛', sub: '黑底座 + 红色火焰片（4.4cm）', badge: '平面镜成像', defaults: { mode: 'card' } },

    // —— 光学元件与演示仪（新增 14 张，连同原 4 张共 18+ 张） ——
    { id: 'lensConcave', type: 'lens', cat: 'optics', title: '凹透镜 Ø40', sub: '带杆镜框 · 光具座可上轨', badge: '观察凹透镜', defaults: { f: 120, aperture: 40, concave: true, lensKind: 'biconcave', lensStyle: 'bench' } },
    { id: 'lensBiconvex15', type: 'lens', cat: 'optics', title: '双凸透镜 15', sub: '演示大圆片 · 中心厚边缘薄', badge: '认识凸凹透镜', defaults: { f: 150, concave: false, lensKind: 'biconvex', lensStyle: 'round15' } },
    { id: 'lensBiConcave15', type: 'lens', cat: 'optics', title: '双凹透镜 15', sub: '演示大圆片 · 中间薄边缘厚', badge: '认识凸凹透镜', defaults: { f: 110, concave: true, lensKind: 'biconcave', lensStyle: 'round15' } },
    { id: 'lensPlanoCx', type: 'lens', cat: 'optics', title: '半凸透镜 15', sub: '一面平一面凸 · 会聚', badge: '认识凸凹透镜', defaults: { f: 170, concave: false, lensKind: 'planoConvex', lensStyle: 'round15' } },
    { id: 'lensPlanoCc', type: 'lens', cat: 'optics', title: '半凹透镜 15', sub: '一面平一面凹 · 发散', badge: '认识凸凹透镜', defaults: { f: 170, concave: true, lensKind: 'planoConcave', lensStyle: 'round15' } },
    { id: 'lensMenPos', type: 'lens', cat: 'optics', title: '凹凸透镜（正弯月）', sub: '一面凹一面凸，却中心厚！', badge: '认识凸凹透镜', defaults: { f: 210, concave: false, lensKind: 'meniscusPos', lensStyle: 'round15' } },
    { id: 'lensMenNeg', type: 'lens', cat: 'optics', title: '凸凹透镜（负弯月）', sub: '中心薄边缘厚的发散弯月', badge: '认识凸凹透镜', defaults: { f: 210, concave: true, lensKind: 'meniscusNeg', lensStyle: 'round15' } },
    { id: 'roughBoard', type: 'roughBoard', cat: 'optics', title: '漫反射镜 15', sub: '微面锯齿粗糙度 0~1 连续调', badge: '镜面反射与漫反射', defaults: { rough: 0.65, wMm: 150 , angle: 180} },
    { id: 'sphericalMirror', type: 'sphericalMirror', cat: 'optics', title: '双面曲面镜（凹/凸）', sub: '双面银镜 · 翻向切换凹凸面', badge: '凹面镜与凸面镜', defaults: { face: 'concave', Rmm: 240, wMm: 150 , angle: 180} },
    { id: 'convexMirrorOnly', type: 'sphericalMirror', cat: 'optics', title: '凸面镜（凸面朝前）', sub: '直接摆好凸面迎光 · 发散虚焦', badge: '凹面镜与凸面镜', defaults: { face: 'convex', Rmm: 240, wMm: 150 , angle: 180} },
    { id: 'rectGlass', type: 'rectGlass', cat: 'optics', title: '平行玻璃砖', sub: '15×4.5cm · n 可调平行侧移', badge: '折射现象/玻璃砖', defaults: { thk: 45, wMm: 150, n: 1.5 } },
    { id: 'triPrism', type: 'triPrism', cat: 'optics', title: '三棱镜', sub: '顶角 60° · 边 10cm · 色散可调', badge: '色散/光路偏折', defaults: { wMm: 100, apexDeg: 60, n: 1.52, strength: 7, dispersion: true } },
    { id: 'prismDispSm', type: 'triPrism', cat: 'optics', title: '色散三棱镜（小）', sub: '配色散演示器圆台 · 七色彩虹', badge: '光的色散', defaults: { wMm: 72, angle: 13, apexDeg: 60, hMm: 52, n: 1.52, strength: 7, dispersion: true, compact: true } },
    { id: 'semiGlass', type: 'semiGlass', cat: 'optics', title: '半圆透镜 Ø10', sub: '圆心入射不偏折 · 临界全反射', badge: '半圆透镜观察折射', defaults: { wMm: 100, n: 1.5 , angle: 180} },
    { id: 'teaGlass', type: 'halfGlass', cat: 'optics', title: '茶色玻璃板', sub: '260×190 茶绿玻璃 + 两燕尾架', badge: '平面镜成像探究', defaults: { thk: 3, wMm: 240, reflRate: 0.42, tintTea: true } },
    { id: 'refractDemo', type: 'refractDemo', cat: 'optics', title: '光的折射演示仪', sub: '360° 光轨半圆水槽 · 可全反射', badge: '探究光的折射规律', defaults: { angleDeg: 51.8, color: 'red', nWater: 1.333, on: true } },
    { id: 'eyeModel', type: 'eyeModel', cat: 'optics', title: '眼球模型（六倍）', sub: '透视晶状体 · 近视远视矫正', badge: '眼睛与眼镜', defaults: { mode: 'normal', glasses: 'none', xray: true, accommodate: true, beamOn: true } },

    // —— 光具座与光屏（新增 4 张，连同原 4 张共 8 张） ——
    { id: 'bigScreen', type: 'screen', cat: 'bench', title: '大号光屏 200×160', sub: '宽白大屏 · 三原色/彩虹清晰承接', badge: '色光混合·色散', defaults: { big: true, wMm: 200, hMm: 132 } },
    { id: 'sightScope', type: 'sightScope', cat: 'bench', title: '瞄准观察镜', sub: '黑白斜纹筒 · 瞄准线检验视深', badge: '观察水中鱼的像', defaults: { aimOn: false } },
    { id: 'pinhole', type: 'pinhole', cat: 'bench', title: '小孔板 Ø2', sub: '孔径可调 · 检验光沿直线传播', badge: '光的直线传播拓展', defaults: { holeMm: 5, wMm: 90 } },
    { id: 'expRod', type: 'expRod', cat: 'bench', title: '灰色实验杆', sub: 'Ø8×282 · 横放/竖立可切', badge: '光的折射现象', defaults: { upright: false } },

    // —— 测量、色素与情境工具（新增 10 张，连同原 5 张共 15 张） ——
    { id: 'thermoDigital', type: 'thermoDigital', cat: 'tool', title: '电子温度计', sub: '探针 LCD 绿屏 · -50~300℃', badge: '红外线的热效应', defaults: { tempC: 22.0, bulbR: 15 } },
    { id: 'thermoRed', type: 'thermoRed', cat: 'tool', title: '红水温度计', sub: '-20~120℃ 玻璃液柱 · 感温泡接光', badge: '光的热效应比较', defaults: { tempC: 22.0, bulbR: 15 } },
    { id: 'waterCup', type: 'waterCup', cat: 'tool', title: '玻璃杯（清水）', sub: 'Ø82×101 直筒 · 滴入色素变色', badge: '色光与色素混合', defaults: { drops: { red: 0, yellow: 0, blue: 0 }, waterMl: 150 } },
    { id: 'dropBlue', type: 'dropBottle', cat: 'tool', title: '蓝色素滴瓶 B', sub: '选中点「滴入水杯」减色混合', badge: '色光与色素混合', defaults: { pigment: 'blue' } },
    { id: 'dropRed', type: 'dropBottle', cat: 'tool', title: '红色素滴瓶 R', sub: '选中点「滴入水杯」减色混合', badge: '色光与色素混合', defaults: { pigment: 'red' } },
    { id: 'dropYellow', type: 'dropBottle', cat: 'tool', title: '黄色素滴瓶 Y', sub: '选中点「滴入水杯」减色混合', badge: '色光与色素混合', defaults: { pigment: 'yellow' } },
    { id: 'waterTank', type: 'waterTank', cat: 'tool', title: '玻璃水槽 300×200', sub: '透明五面缸 · 水体真实折射', badge: '光的折射现象', defaults: { wMm: 260, dMm: 150, waterLevel: 0.64, n: 1.333 } },
    { id: 'toyFish', type: 'toyFish', cat: 'tool', title: '玩具鱼 76mm', sub: '立体金鱼 · 散射光参与成像', badge: '观察水中鱼的像', defaults: { glow: true } }
  ];

  // 合并原 16 张目录卡（补 id 与必要默认字段）与拓展卡，并按类别归组排序
  const baseCat = (K.SANDBOX_CATALOG || []).map(c => Object.assign({ id: c.id || c.type }, c, {
    defaults: Object.assign({}, c.defaults)
  }));
  // 给原透镜卡补上 lensKind/lensStyle 默认键，确保参数面板与缩略图一致
  const baseLens = baseCat.find(c => c.id === 'lens');
  if (baseLens) Object.assign(baseLens.defaults, { concave: false, lensKind: 'biconvex', lensStyle: 'bench' });

  const ALL = [];
  const orderCats = ['source', 'optics', 'bench', 'tool'];
  for (const cat of orderCats) {
    baseCat.filter(c => c.cat === cat).forEach(c => ALL.push(c));
    EXT_CATALOG.filter(c => c.cat === cat).forEach(c => ALL.push(c));
  }

  /**
   * groupBeamSegments(paths, opts)：三维光路管线生成器（沙盒与所有独立实验页共用）
   * 处理三件事：
   *   1) 竖直高度 y：优先用 p.pts[k].y（折射演示仪/眼球/倾斜手电三维光束），缺省回落 beamY；
   *   2) 共线多波长合并画白光：多波长（如色散演示器白光、复合白光）在进入棱镜前/出复合棱镜后走完全重合的同一段，统一画成白光，不再被最后一条紫光覆盖；
   *   3) 不可见光：invisible 的光默认不画可见实线；当 opts.showInvisible 为 true 时以虚线标记 lightTag='invisible' 返回给上层画虚线。
   * 返回：[{ ax, ay, az, bx, by, bz, colorHex, intensity, isInvisible, lambdaNm, sourceId, kindTag, mergedWhite }]
   */
  function groupBeamSegments(paths, opts) {
    opts = opts || {};
    const beamY = opts.beamY != null ? opts.beamY : 72;
    const showInvisible = !!opts.showInvisible;
    const segList = [];
    // 第一遍：按「sourceId|kindTag(去掉_refl尾缀前缀)|起点(1mm网格)|终点」统计可见光色数
    const groups = new Map();
    const segs = [];
    (paths || []).forEach(p => {
      if (!p || !p.pts || p.pts.length < 2) return;
      const inv = !!p.invisible;
      if (inv && !showInvisible) return;
      const yOf = q => (q && q.y != null) ? q.y : beamY;
      const baseTag = (p.kindTag || '').replace(/_refl.*$/, '');
      for (let i = 0; i < p.pts.length - 1; i++) {
        const a = p.pts[i], b = p.pts[i + 1];
        const ay = yOf(a), by = yOf(b);
        const dx = b.x - a.x, dz = b.z - a.z, dy = by - ay;
        if (Math.hypot(dx, dz, dy) < 0.3) continue;
        // 用 1.5mm 容差网格键合并同源且端点重合的段（端点差 < 1mm 稳定同桶）
        const key = `${p.sourceId || ''}|${inv ? 'INV' : 'VIS'}|${baseTag}|${Math.round(a.x)}|${Math.round(ay)}|${Math.round(a.z)}|${Math.round(b.x)}|${Math.round(by)}|${Math.round(b.z)}`;
        const item = { ax: a.x, ay, az: a.z, bx: b.x, by, bz: b.z, colorHex: (p.segColorHex && p.segColorHex[i]) || p.colorHex || '#ff2a1a', intensity: (p.segIntens && p.segIntens[i] != null ? p.segIntens[i] : p.intensity), isInvisible: inv, lambdaNm: p.lambdaNm || null, sourceId: p.sourceId, alphaScale: (p.kindTag === 'torchSpot' ? 0.2 : (p.kindTag === 'flashBeam' ? 0.3 : 1)), kindTag: p.kindTag, radiusMm: p.radiusMm != null ? p.radiusMm : (p.kindTag === 'eyeBeam' ? 0.55 : (p.kindTag === 'torchSpot' ? 0.42 : (p.kindTag === 'flashBeam' ? 0.6 : 1.0))), _lamSet: null, _used: false };
        segs.push({ key, item });
        if (!groups.has(key)) groups.set(key, { items: [], lams: new Set() });
        const g = groups.get(key);
        g.items.push(item);
        g.lams.add(inv ? 'inv' : (item.lambdaNm != null ? String(Math.round(item.lambdaNm * 10)) : item.colorHex));
      }
    });
    const out = [];
    groups.forEach(g => {
      // 多波长（>=3 个不同波长/颜色）完全重合的共线段 -> 合并为一束白光
      if (g.lams.size >= 3) {
        const base = g.items[0];
        out.push(Object.assign({}, base, { colorHex: '#fff7e4', intensity: Math.max(base.intensity, 0.85), mergedWhite: true }));
      } else {
        // 同桶同色去重（保留最强的一条，避免多束同相位光重叠过度加色过曝）
        let best = g.items[0];
        for (const it of g.items) if (it.intensity > best.intensity) best = it;
        out.push(best);
      }
    });
    return out;
  }

  const API = {
    buildModelFor,
    groupBeamSegments,
    lensSectionGeo,
    lensThicknesses,
    buildLensAny,
    buildTeaGlass,
    buildRefractDemo,
    buildEyeModel,
    CATALOG: ALL,
    EXT_CATALOG,
    mixPigmentColor
  };
  function drawSpotHits(parentGroup, spotHits, state) {
    state = state || { pool: [], group: null };
    if (!state.group || state.group.parent !== parentGroup) {
      if (state.group && state.group.parent) state.group.parent.remove(state.group);
      state.group = new THREE.Group();
      parentGroup.add(state.group);
    }
    const list = (spotHits || []).filter(s => s && s.y != null && (s.kind === 'refractSpot' || s.kind === 'retinaSpot' || s.kind === 'mirrorSpot' || s.kind === 'floorSpot'));
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!state.pool[i]) {
        const sp = K.makeGlowSprite('#ffffff', 20, 0.85);
        state.group.add(sp);
        state.pool[i] = sp;
      }
      const sp = state.pool[i];
      sp.visible = true;
      sp.position.set(s.x, s.y, s.z);
      sp.material.color.set(s.colorHex || '#ffffff');
      const sz = s.kind === 'retinaSpot' ? Math.max(8, Math.min(30, (s.blurMm || 3) * 2.2 + 8)) : 16;
      sp.scale.set(sz, sz, 1);
    }
    for (let i = list.length; i < state.pool.length; i++) state.pool[i].visible = false;
    return state;
  }
  API.drawSpotHits = drawSpotHits;
  window.OpticsModelsExt = API;
})();
