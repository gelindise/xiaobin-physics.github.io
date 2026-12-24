/**
 * optics-sandbox-models.js — 光学沙盒专用三维器材库（原创实现）
 * 依赖：optics-kit.js + optics-models.js
 * 局部坐标铁律（单位 mm）：
 *   器材的「作用面/光轴基准面」统一位于局部 x = 0 平面（激光出光口、F 发光面、透镜中心、光屏承接面、镜面、玻璃中心面、蜡烛焰心）。
 *   光学作用高度统一为 y = beamY（沙盒默认 72mm），局部 +Z 为器材横向宽度，局部 +Y 为竖直向上。
 */
(function () {
  'use strict';
  const K = window.OpticsKit;
  if (!K || !K.models) throw new Error('Load optics-kit.js and optics-models.js first');

  // 局部 (lx, lz) -> 世界 (x, z) 纯变换（与 wrapper.rotation.y = angle*DEG 完全一致）
  K.localToWorldXZ = function (item, lx, lz) {
    const a = K.rad(item.angle || 0);
    const dx = Math.cos(a), dz = -Math.sin(a); // 局部 +X 的世界方向
    const px = Math.sin(a), pz = Math.cos(a);  // 局部 +Z 的世界方向
    return { x: item.x + lx * dx + lz * px, z: item.z + lx * dz + lz * pz };
  };
  K.worldToLocalXZ = function (item, wx, wz) {
    const a = K.rad(item.angle || 0);
    const dx = Math.cos(a), dz = -Math.sin(a);
    const px = Math.sin(a), pz = Math.cos(a);
    const rx = wx - item.x, rz = wz - item.z;
    return { lx: rx * dx + rz * dz, lz: rx * px + rz * pz };
  };

  // 导轨几何常量（双轨光具座 96 cm）
  const BENCH = { lengthMm: 960, railZ: 22, railR: 7, railY: 14, beamYDefault: 72 };
  K.BENCH = BENCH;

  function disposeChildren(group) {
    while (group.children.length) {
      const c = group.children.pop();
      c.traverse(o => {
        if (o.geometry && !o.userData.sharedGeo) o.geometry.dispose();
        if (o.material && (o.material.userData && o.material.userData.ownMat)) {
          if (o.material.map) o.material.map.dispose();
          o.material.dispose();
        }
        if (Array.isArray(o.material)) {
          o.material.forEach(m => { if (m.userData && m.userData.ownMat) m.dispose(); });
        }
      });
    }
  }

  // ===========================================================================
  // 光具座滑座（上轨时显示）：倒 U 圆角桥块 + 双圆轨轴承压环 + 镀铬立柱 + 滚花旋钮 + 彩色标记
  // ===========================================================================
  function buildSliderBody(parent, M, accentHex, beamY, collarTopY) {
    const g = new THREE.Group();
    parent.add(g);
    // 桥式圆角滑座块（跨双轨 z=±22，中心 y = railY=14 附近 -> 桥上表面 y≈27）
    const bridge = K.mesh(K.rboxGeo(40, 15, 66, 3.5, 1.4), M.bridgeCast, 0, BENCH.railY + 1.5, 0, g);
    // 桥孔两端轴承密封圈（深色金属环抱紧双轨）
    for (const zs of [-BENCH.railZ, BENCH.railZ]) {
      const ringGeo = new THREE.TorusGeometry(BENCH.railR + 0.9, 1.1, 12, 32);
      ringGeo.rotateY(Math.PI / 2);
      K.mesh(ringGeo, M.screwSteel, 20.1, BENCH.railY, zs, g);
      K.mesh(ringGeo, M.screwSteel, -20.1, BENCH.railY, zs, g);
    }
    // 滑座锁紧滚花旋钮（上方偏一侧）
    const knob = K.mesh(K.knurledKnobGeo(6.2, 7.5, 28), M.knobBlack, -10, BENCH.railY + 12.5, 0, g);
    K.mesh(new THREE.CylinderGeometry(3.4, 3.4, 1.2, 24), M.collarSatin, -10, BENCH.railY + 16.4, 0, g);
    // 彩色铭牌小方块（区分光具座上不同器材：透镜琥珀、光屏朱红、F源青绿）
    const badgeMat = new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.4, metalness: 0.2 });
    badgeMat.userData.ownMat = true;
    K.mesh(K.rboxGeo(1.2, 4.5, 12, 0.4, 0.2), badgeMat, 20.2, BENCH.railY + 4.5, 0, g);

    // 镀铬套筒与立柱（从桥上表面升到 collarTopY）
    const stemTop = collarTopY != null ? collarTopY : (beamY - 26);
    const stemLen = Math.max(8, stemTop - 24);
    K.mesh(K.cylY(5.8, 10, 28), M.collarSatin, 0, 27 + 4, 0, g);
    K.mesh(new THREE.CylinderGeometry(3.8, 3.8, stemLen, 32), M.postChrome, 0, 25 + stemLen / 2, 0, g);
    // 立柱顶部横向夹座块与滚花锁紧旋钮
    K.mesh(K.rboxGeo(18, 12, 22, 2.5, 0.9), M.bridgeCast, 0, stemTop + 2, 0, g);
    const sideKnob = K.mesh(K.knurledKnobGeo(5.2, 6, 24), M.knobBlack, 0, stemTop + 2, 14, g);
    sideKnob.rotation.x = Math.PI / 2;
    return g;
  }

  function buildStandaloneFoot(parent, M, beamY, collarTopY) {
    const g = new THREE.Group();
    parent.add(g);
    // 铸铁弓形/马鞍底座（沿局部 X 长 38、Z 宽 68，高 15）+ 顶面铜色装饰片
    K.mesh(K.rboxGeo(38, 14, 66, 4, 1.6), M.castIron, 0, 7, 0, g);
    K.mesh(K.rboxGeo(28, 2, 44, 1.5, 0.6), M.screwSteel, 0, 14.6, 0, g);
    K.mesh(new THREE.CylinderGeometry(7, 9, 6, 28), M.collarSatin, 0, 18, 0, g);
    // 橡胶防滑脚垫
    for (const sx of [-14, 14]) for (const sz of [-26, 26]) {
      K.mesh(new THREE.CylinderGeometry(4.2, 4.6, 2.5, 20), M.rubber, sx, 1.2, sz, g);
    }
    const stemTop = collarTopY != null ? collarTopY : (beamY - 26);
    const stemLen = Math.max(8, stemTop - 21);
    K.mesh(new THREE.CylinderGeometry(3.8, 3.8, stemLen, 32), M.postChrome, 0, 21 + stemLen / 2, 0, g);
    K.mesh(K.rboxGeo(18, 12, 22, 2.5, 0.9), M.bridgeCast, 0, stemTop + 2, 0, g);
    const sideKnob = K.mesh(K.knurledKnobGeo(5.2, 6, 24), M.knobBlack, 0, stemTop + 2, 14, g);
    sideKnob.rotation.x = Math.PI / 2;
    return g;
  }

  // ===========================================================================
  // 1. 双轨光具座 96 cm（镀铬双圆轨、铸铁拱形端脚、厘米刻度尺、调节螺钉）
  // ===========================================================================
  K.models.buildBench = function (M) {
    const group = new THREE.Group();
    // 两根镀铬圆轨（沿局部 X 从 -480 到 +480）
    for (const zs of [-BENCH.railZ, BENCH.railZ]) {
      K.mesh(K.cylX(BENCH.railR, BENCH.lengthMm - 14, 48), M.chrome, 0, BENCH.railY, zs, group);
      // 端部轴帽
      for (const xs of [-1, 1]) {
        K.mesh(K.cylX(BENCH.railR + 1.2, 6, 32), M.satinNickel, xs * (BENCH.lengthMm / 2 - 5), BENCH.railY, zs, group);
      }
    }
    // 两端铸铁弓形端脚（横跨双轨的大拱脚：z 从 -48 到 +48，拱起托住两轨，底面贴桌面）
    const footShape = new THREE.Shape();
    // 在 ZY 平面画截面，再沿 X 拉伸 34mm
    footShape.moveTo(-50, 0);
    footShape.lineTo(50, 0);
    footShape.lineTo(50, 7);
    footShape.quadraticCurveTo(44, 22, 32, 23.5);
    footShape.lineTo(26, 23.5);
    footShape.absarc(-BENCH.railZ, BENCH.railY, 9.2, -0.35, Math.PI + 0.35, false);
    footShape.lineTo(-26, 23.5);
    footShape.quadraticCurveTo(-44, 22, -50, 7);
    footShape.closePath();
    // 简化用宽体拱座 + 双圆孔轴套造型（更稳不变形）：
    for (const xs of [-1, 1]) {
      const fx = xs * (BENCH.lengthMm / 2 - 16);
      K.mesh(K.rboxGeo(34, 12, 108, 4, 1.5), M.castIron, fx, 6, 0, group);
      // 拱形桥腹（连接双轨上方的弧形顶）
      for (const zs of [-BENCH.railZ, BENCH.railZ]) {
        const boss = K.mesh(K.cylX(10.8, 34, 36), M.castIron, fx, BENCH.railY, zs, group);
        // 端脚上下调节螺钉
        K.mesh(new THREE.CylinderGeometry(3.2, 3.2, 18, 20), M.postChrome, fx, 14, zs + (zs > 0 ? 28 : -28) * 0.9, group);
        K.mesh(K.knurledKnobGeo(6.5, 5, 24), M.knobBlack, fx, 23, zs + (zs > 0 ? 25 : -25), group);
      }
      // 两端橡胶垫脚
      for (const sz of [-44, 44]) K.mesh(new THREE.CylinderGeometry(6.5, 7.5, 3.5, 20), M.rubber, fx, 1.75, sz, group);
    }
    // 刻度尺条（贴在前面 z = +35 处，斜面/平面铝合金直尺：0..96 cm）
    const rw = BENCH.lengthMm - 20, rh = 15;
    const rulerCanvas = K.makeCanvas(4800, 96), ctx = rulerCanvas.getContext('2d');
    ctx.fillStyle = '#dfe5ec'; ctx.fillRect(0, 0, 4800, 96);
    ctx.fillStyle = '#b9c2cd'; ctx.fillRect(0, 0, 4800, 5); ctx.fillRect(0, 91, 4800, 5);
    ctx.fillStyle = '#1c232d'; ctx.strokeStyle = '#1c232d';
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    const x0mm = -(BENCH.lengthMm / 2 - 10);
    const toPx = mm => (mm - x0mm) / rw * 4800;
    for (let mm = 0; mm <= 940; mm += 10) {
      const x = toPx(mm - 10); // 0cm 从 x_local = -470 起（x0mm=-470）
      if (x < 0 || x > 4800) continue;
      ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(x, 92); ctx.lineTo(x, 50); ctx.stroke();
      ctx.font = 'bold 34px Arial, sans-serif';
      ctx.fillText(String(mm / 10), x, 38);
      if (mm < 940) {
        ctx.lineWidth = 1.3;
        for (let sub = 2; sub < 10; sub += 2) {
          const sx = toPx(mm - 10 + sub);
          ctx.beginPath(); ctx.moveTo(sx, 92); ctx.lineTo(sx, sub === 6 ? 68 : 75); ctx.stroke();
        }
      }
    }
    ctx.font = 'bold 26px "PingFang SC", sans-serif';
    ctx.fillStyle = '#34404e';
    ctx.fillText('cm · 96 cm 双轨光具座 · BIN-LAB', 2400, 44);
    const rulerMat = new THREE.MeshStandardMaterial({ map: K.canvasTex(rulerCanvas, true), metalness: 0.45, roughness: 0.38 });
    rulerMat.userData.ownMat = true;
    // 铝尺托条
    K.mesh(K.rboxGeo(BENCH.lengthMm - 16, 6, 4, 1, 0.5), M.satinNickel, 0, 15, 35, group);
    const rulerFace = new THREE.PlaneGeometry(rw, rh);
    K.mesh(rulerFace, rulerMat, 0, 16.5, 37.15, group);

    return { group };
  };

  // ===========================================================================
  // 2. 凸透镜（Ø40 带杆，焦距可调，透明双凸玻璃 + 黑镜圈银压环 + 立柱/桥座）
  // ===========================================================================
  K.models.buildLens = function (M, item, beamY) {
    const group = new THREE.Group();
    const body = new THREE.Group(); group.add(body);
    let glassMesh = null, builtSig = '';

    function rebuild(it) {
      const f = Math.max(15, it.f || 150);
      const rA = (it.aperture || 40) / 2;
      const isConcave = !!it.concave;
      const sig = `${f}|${rA}|${isConcave}`;
      if (sig === builtSig) return;
      builtSig = sig;
      disposeChildren(body);

      // 光学中心 (0, beamY, 0)，光轴局部 +X
      if (!isConcave) {
        const Rc = f * 0.92; // 透镜曲率半径与焦距成比例（f 越小镜片越凸）
        const sag = Rc - Math.sqrt(Math.max(1, Rc * Rc - rA * rA));
        const centerT = Math.max(3.2, 2 * sag + 2.2);
        const geo = K.biconvexGeo(rA, Rc, centerT, Math.max(1.8, centerT - 2 * sag));
        glassMesh = new THREE.Mesh(geo, M.lensGlass);
        glassMesh.position.set(0, beamY, 0);
        glassMesh.renderOrder = 4;
        body.add(glassMesh);
      } else {
        // 凹透镜：中心薄边缘厚的双凹片（用边缘环+薄中心片近似外观）
        const gEdge = new THREE.TorusGeometry(rA - 1.2, 2.6, 18, 64);
        gEdge.rotateY(Math.PI / 2);
        K.mesh(gEdge, M.lensGlass, 0, beamY, 0, body).renderOrder = 4;
        const disc = new THREE.CylinderGeometry(rA - 1.5, rA - 1.5, 2.2, 48);
        disc.rotateZ(Math.PI / 2);
        K.mesh(disc, M.lensGlass, 0, beamY, 0, body).renderOrder = 4;
      }
      // 黑镜圈外环 + 银压环
      const barrelT = isConcave ? 7 : Math.max(6.5, 2 * Math.max(2, ((f * 0.92) - Math.sqrt(Math.max(1, (f * 0.92) ** 2 - rA * rA)))) + 5);
      const rimProf = [[rA - 0.2, -barrelT / 2], [rA + 2.6, -barrelT / 2], [rA + 3.1, -barrelT / 2 + 1], [rA + 3.1, barrelT / 2 - 1], [rA + 2.6, barrelT / 2], [rA - 0.2, barrelT / 2]];
      K.mesh(K.latheX(rimProf, 72), M.lensRimBlack, 0, beamY, 0, body);
      for (const xs of [-1, 1]) {
        const ringGeo = new THREE.TorusGeometry(rA + 0.25, 0.75, 12, 64);
        ringGeo.rotateY(Math.PI / 2);
        K.mesh(ringGeo, M.lensRingSilver, xs * (barrelT / 2 + 0.2), beamY, 0, body);
      }
      // 镜圈下方连接耳块（连到立柱夹块）
      K.mesh(K.rboxGeo(12, 10, 18, 2, 0.7), M.bridgeCast, 0, beamY - rA - 5, 0, body);
    }

    const api = {
      group,
      update(it, time) {
        rebuild(it);
        // 切换 上轨滑座 / 独立底座
        const want = it.onBench ? 'bench' : 'foot';
        if (api._mode !== want) {
          api._mode = want;
          if (api.mountG) { group.remove(api.mountG); disposeChildren(api.mountG); }
          api.mountG = new THREE.Group();
          group.add(api.mountG);
          const collarTopY = beamY - ((it.aperture || 40) / 2 + 14);
          if (it.onBench) buildSliderBody(api.mountG, M, '#f59e0b', beamY, collarTopY);
          else buildStandaloneFoot(api.mountG, M, beamY, collarTopY);
        }
      }
    };
    api.update(item || {});
    return api;
  };

  // ===========================================================================
  // 3. 光屏（窄香槟银框 + 白卡 + 尼龙压片 + 支架，承接面在局部 x=0，法线 +X）
  //    屏上真实落点亮斑直接作为子节点贴在白卡前方 +0.08mm
  // ===========================================================================
  K.models.buildScreen = function (M, item, beamY, opts) {
    opts = opts || {};
    const group = new THREE.Group();
    const W = opts.w || item.wMm || (item.big ? 200 : 100), H = opts.h || item.hMm || (item.big ? 136 : 112);
    const cxY = opts.fixedCenterY || beamY;      // 卡面中心高度（默认在光轴上，保证光斑居中）
    const frameG = new THREE.Group();
    group.add(frameG);
    // 白卡：厚 2mm，正面在 x=0，卡体向后 x ∈ [-2, 0]
    const cardMat = new THREE.MeshStandardMaterial({ color: '#f2efe6', roughness: 0.88, metalness: 0.02 });
    cardMat.userData.ownMat = true;
    K.mesh(K.rboxGeo(2.0, H, W, 0.3, 0.1), cardMat, -1.0, cxY, 0, frameG);
    // 正面白色高漫反射面（略微提亮，让落点光斑与 F 实像对比更漂亮）
    const facePlane = new THREE.PlaneGeometry(W, H);
    facePlane.rotateY(Math.PI / 2);
    const faceMat = new THREE.MeshStandardMaterial({ color: '#f5f2ea', roughness: 0.85, metalness: 0 });
    faceMat.userData.ownMat = true;
    // 自发光光斑贴图（黑底 + lighter 加色）：无光照处光屏仍是纯白漫反射卡，受光处呈现真实叠加光色/连续彩虹带
    const cw0 = 512, ch0 = Math.max(256, Math.round(512 * H / W));
    const mkC = () => { const c = document.createElement('canvas'); c.width = cw0; c.height = ch0; return c; };
    const lightCanvas = mkC(), maskCanvas = mkC(), finalCanvas = mkC();
    const lctx = lightCanvas.getContext('2d'), mctx = maskCanvas.getContext('2d'), fctx = finalCanvas.getContext('2d');
    lctx.fillStyle = '#000000'; lctx.fillRect(0, 0, cw0, ch0);
    mctx.clearRect(0, 0, cw0, ch0);
    fctx.fillStyle = '#f4f2ec'; fctx.fillRect(0, 0, cw0, ch0);
    const lightTex = new THREE.CanvasTexture(finalCanvas);
    lightTex.colorSpace = THREE.SRGBColorSpace;
    lightTex.anisotropy = 4;
    faceMat.color.set('#dedad2');
    faceMat.map = lightTex;
    const emitTex = new THREE.CanvasTexture(lightCanvas);
    emitTex.colorSpace = THREE.SRGBColorSpace;
    emitTex.anisotropy = 4;
    faceMat.emissive = new THREE.Color('#ffffff');
    faceMat.emissiveMap = emitTex;
    faceMat.emissiveIntensity = 1.05;
    faceMat.needsUpdate = true;
    K.mesh(facePlane, faceMat, 0.02, cxY, 0, frameG);

    // 香槟银窄框四条（边框宽 4mm，厚 5.2mm）
    const fw = 4.2;
    K.mesh(K.rboxGeo(5.2, H + fw * 2, fw, 0.8, 0.3), M.screenFrameMat, -2.4, cxY, (W + fw) / 2, frameG);
    K.mesh(K.rboxGeo(5.2, H + fw * 2, fw, 0.8, 0.3), M.screenFrameMat, -2.4, cxY, -(W + fw) / 2, frameG);
    K.mesh(K.rboxGeo(5.2, fw, W, 0.8, 0.3), M.screenFrameMat, -2.4, cxY + (H + fw) / 2, 0, frameG);
    K.mesh(K.rboxGeo(5.2, fw, W, 0.8, 0.3), M.screenFrameMat, -2.4, cxY - (H + fw) / 2, 0, frameG);

    // 尼龙弹性压片配小螺丝（上下各两片，压在屏前边缘 3mm，完全学自凸透镜2 细节）
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const px = sx * (H / 2 - 7), pz = sz * (W / 2 - 2);
      K.mesh(K.rboxGeo(1.6, 11, 7.5, 0.5, 0.2), M.nylonMat, 0.8, cxY + px, pz, frameG);
      const screw = K.mesh(new THREE.CylinderGeometry(1.1, 1.1, 1.0, 16), M.screwSteel, 1.7, cxY + px + sx * 3, pz, frameG);
      screw.rotation.z = Math.PI / 2;
    }

    // 屏面落点光斑池（每次重绘光路时按命中点摆到 (x=0.15, cxY + dy, dz)）
    const spotPool = [];
    const spotGroup = new THREE.Group();
    group.add(spotGroup);
    for (let i = 0; i < 260; i++) {
      const sp = K.makeSpotOnPlane('#ff5533', 14);
      sp.rotation.y = Math.PI / 2; // 面向局部 +X（承接面外法线）
      sp.visible = false;
      sp.renderOrder = 16;
      spotGroup.add(sp);
      spotPool.push(sp);
    }

    const api = {
      group, W, H, cxY, faceMat, cardMat,
      update(it) {
        const want = it.onBench ? 'bench' : 'foot';
        if (api._mode !== want) {
          api._mode = want;
          if (api.mountG) { group.remove(api.mountG); disposeChildren(api.mountG); }
          api.mountG = new THREE.Group();
          group.add(api.mountG);
          const collarTopY = cxY - H / 2 - 10;
          if (it.onBench) buildSliderBody(api.mountG, M, '#e05252', beamY, collarTopY);
          else buildStandaloneFoot(api.mountG, M, beamY, collarTopY);
        }
        // 漫反射白卡保持 paper 质感，受光颜色由 faceMat.emissiveMap（自发光贴图）呈现
      },
      // 精确像素合成：lightCanvas 只画 alpha=1 纯色圆并用 lighter 加色（得纯正 RGB 叠加），alphaCanvas 只提供覆盖率，
      // 逐像素 f = 纸色*(1-a) + 光色*a：绝无暗灰边，红黄蓝重叠精确出纯黄/纯品红/纯青/纯白，不可见红外/紫外不产生可见光斑！
      renderHits(hits, showAll) {
        for (let i = 0; i < spotPool.length; i++) spotPool[i].visible = false;
        const cw = lightCanvas.width, ch = lightCanvas.height;
        lctx.globalCompositeOperation = 'source-over'; lctx.globalAlpha = 1;
        lctx.fillStyle = '#000000'; lctx.fillRect(0, 0, cw, ch);
        mctx.globalCompositeOperation = 'source-over'; mctx.globalAlpha = 1;
        mctx.clearRect(0, 0, cw, ch);

        const visHits = (hits || []).filter(h => !h.invisible && (h.lambdaNm == null || (h.lambdaNm >= 380 && h.lambdaNm <= 760)));
        if (!visHits.length) {
          fctx.fillStyle = '#f4f2ec'; fctx.fillRect(0, 0, cw, ch);
          lightTex.needsUpdate = true;
          emitTex.needsUpdate = true;
          return;
        }

        const toPx = (lz, ly) => [cw / 2 - (lz / W) * cw, ch / 2 - ((ly || 0) / H) * ch];
        const pxPerMmX = cw / W, pxPerMmY = ch / H;

        // 把手电的 hex 归一为纯三原色/纯白，使加色重叠精确得到 (255,255,0)/(255,0,255)/(0,255,255)/(255,255,255)
        const pureTorchHex = (hex) => {
          const c = new THREE.Color(hex || '#ff0000');
          const r = c.r, g = c.g, b = c.b;
          if (r > 0.5 && g > 0.5 && b > 0.5) return '#ffffff';
          if (b > r && b > g) return '#0000ff';
          if (g > r && g > b) return '#00ff1a';
          return '#ff0000';
        };

        // 纯色圆进光色层（不羽化，保证 lighter 纯加色），带羽化圆进遮罩层
        const paint = (px, py, rx, ry, colHex, rot) => {
          lctx.save(); lctx.translate(px, py); lctx.rotate(rot || 0); lctx.scale(1, Math.max(0.01, ry / rx));
          lctx.fillStyle = colHex; lctx.beginPath(); lctx.arc(0, 0, rx, 0, Math.PI * 2); lctx.fill();
          lctx.restore();
          mctx.save(); mctx.translate(px, py); mctx.rotate(rot || 0);
          const g = mctx.createRadialGradient(0, 0, rx * 0.7, 0, 0, rx);
          g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
          mctx.fillStyle = g; mctx.beginPath(); mctx.arc(0, 0, rx, 0, Math.PI * 2); mctx.fill();
          mctx.restore();
          // 椭圆遮罩外层等比缩放也要作用在渐变上
        };
        const paintEllipse = (px, py, rx, ry, colHex, rot) => {
          lctx.save(); lctx.translate(px, py); lctx.rotate(rot || 0); lctx.scale(1, Math.max(0.01, ry / rx));
          lctx.fillStyle = colHex; lctx.beginPath(); lctx.arc(0, 0, rx, 0, Math.PI * 2); lctx.fill();
          lctx.restore();
          mctx.save(); mctx.translate(px, py); mctx.rotate(rot || 0); mctx.scale(1, Math.max(0.01, ry / rx));
          const g = mctx.createRadialGradient(0, 0, rx * 0.72, 0, 0, rx);
          g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
          mctx.fillStyle = g; mctx.beginPath(); mctx.arc(0, 0, rx, 0, Math.PI * 2); mctx.fill();
          mctx.restore();
        };

        lctx.globalCompositeOperation = 'lighter';
        // 1) 色散连续彩虹光带（>=3 种波长）
        const byLam = new Map();
        for (const h of visHits) {
          if (h.lambdaNm == null) continue;
          const k = Math.round(h.lambdaNm);
          // 同一波长取离主光斑簇更近的高强度落点（直接取强度最大）
          if (!byLam.has(k) || h.intensity > byLam.get(k).intensity) byLam.set(k, h);
        }
        if (byLam.size >= 3) {
          const list = Array.from(byLam.values()).sort((a, b) => (b.lambdaNm || 0) - (a.lambdaNm || 0));
          const ptsPx = list.map(h => ({ px: toPx(h.localZ, h.localY)[0], py: toPx(h.localZ, h.localY)[1], hex: h.colorHex || '#ffffff' }));
          let totalLen = 0; const cum = [0];
          for (let i = 1; i < ptsPx.length; i++) { totalLen += Math.hypot(ptsPx[i].px - ptsPx[i - 1].px, ptsPx[i].py - ptsPx[i - 1].py); cum.push(totalLen); }
          const bandH = Math.max(22, (cw / W) * 12);
          const drawBand = (ctx, isMask) => {
            ctx.save();
            ctx.globalCompositeOperation = 'source-over';
            const x1 = ptsPx[0].px, y1 = ptsPx[0].py, x2 = ptsPx[ptsPx.length - 1].px, y2 = ptsPx[ptsPx.length - 1].py;
            const g = ctx.createLinearGradient(x1, y1, x2, y2);
            list.forEach((h, i) => {
              const t = totalLen > 0.01 ? cum[i] / totalLen : i / (list.length - 1);
              if (isMask) g.addColorStop(t, 'rgba(255,255,255,1)');
              else {
                // 用 sRGB 增强饱和度，紫端清晰呈紫
                const cc = new THREE.Color(h.colorHex || '#ffffff');
                const to255 = v => Math.round(K.clamp(v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055, 0, 1) * 255);
                g.addColorStop(t, `rgb(${to255(cc.r)},${to255(cc.g)},${to255(cc.b)})`);
              }
            });
            ctx.lineCap = 'round'; ctx.lineJoin = 'round';
            ctx.strokeStyle = g; ctx.lineWidth = bandH;
            ctx.beginPath(); ctx.moveTo(x1, y1);
            for (let i = 1; i < ptsPx.length; i++) ctx.lineTo(ptsPx[i].px, ptsPx[i].py);
            ctx.stroke();
            ctx.restore();
          };
          lctx.globalCompositeOperation = 'source-over';
          drawBand(lctx, false);
          mctx.globalAlpha = 0.92;
          drawBand(mctx, true);
          mctx.globalAlpha = 1;
          finishComposite();
          return;
        }

        // 2) 手电圆光斑按光源分组为完整圆盘
        const groups = new Map(), others = [];
        for (const h of visHits) {
          if (h.kindTag === 'torchSpot') {
            if (!groups.has(h.sourceId)) groups.set(h.sourceId, []);
            groups.get(h.sourceId).push(h);
          } else others.push(h);
        }
        groups.forEach(g => {
          const mz = g.reduce((a, h) => a + h.localZ, 0) / g.length;
          const my = g.reduce((a, h) => a + (h.localY || 0), 0) / g.length;
          const R = g.reduce((m, h) => Math.max(m, Math.hypot(h.localZ - mz, (h.localY || 0) - my)), 8) + 2.5;
          const [px, py] = toPx(mz, my);
          paintEllipse(px, py, R * pxPerMmX, R * pxPerMmY, pureTorchHex(g[0].colorHex), 0);
        });
        // 3) 其他激光/像点
        lctx.globalCompositeOperation = 'lighter';
        for (const h of others) {
          if (!showAll && h.intensity < 0.01) continue;
          const [px, py] = toPx(h.localZ, h.localY);
          const rmm = h.rMm != null ? h.rMm : (h.kindTag && h.kindTag.indexOf('fsource') >= 0 ? 8 : (4 + K.clamp(h.intensity, 0, 1) * 4));
          if (h.kindTag === 'pinholeSpot') {
            // 真实弥散圆盘能量叠加：半径 rBlur 内近似均匀受光，边缘柔化（孔小边缘锐利、孔大弥散模糊）
            const rpx = Math.max(2.2, rmm * pxPerMmX * 1.25);
            lctx.save();
            const gl = lctx.createRadialGradient(px, py, rpx * 0.18, px, py, rpx);
            gl.addColorStop(0, 'rgba(235,168,48,0.22)'); gl.addColorStop(0.62, 'rgba(225,150,36,0.14)'); gl.addColorStop(1, 'rgba(225,150,36,0)');
            lctx.fillStyle = gl; lctx.beginPath(); lctx.arc(px, py, rpx, 0, Math.PI * 2); lctx.fill();
            lctx.restore();
            mctx.save();
            const gm = mctx.createRadialGradient(px, py, rpx * 0.1, px, py, rpx);
            gm.addColorStop(0, 'rgba(255,255,255,0.18)'); gm.addColorStop(0.7, 'rgba(255,255,255,0.1)'); gm.addColorStop(1, 'rgba(255,255,255,0)');
            mctx.fillStyle = gm; mctx.beginPath(); mctx.arc(px, py, rpx, 0, Math.PI * 2); mctx.fill();
            mctx.restore();
          } else {
            paintEllipse(px, py, rmm * pxPerMmX, rmm * pxPerMmY, h.colorHex || '#ffffff', 0);
          }
        }
        lctx.globalCompositeOperation = 'source-over';
        finishComposite();
      }
    };
    function finishComposite() {
      const ld = lctx.getImageData(0, 0, lightCanvas.width, lightCanvas.height).data;
      const ad = mctx.getImageData(0, 0, maskCanvas.width, maskCanvas.height).data;
      const out = fctx.createImageData(lightCanvas.width, lightCanvas.height);
      const d = out.data;
      for (let i = 0; i < ld.length; i += 4) {
        const a = ad[i + 3] / 255, ia = 1 - a;
        d[i] = 244 * ia + ld[i] * a;
        d[i + 1] = 242 * ia + ld[i + 1] * a;
        d[i + 2] = 236 * ia + ld[i + 2] * a;
        d[i + 3] = 255;
      }
      fctx.putImageData(out, 0, 0);
      lightTex.needsUpdate = true;
      emitTex.needsUpdate = true;
    }
    return api;
  };

  // ===========================================================================
  // 4. F 光源灯箱（第1次光具座经典款：深炭灰哑光面板 + 三根暖黄高亮 F 笔画 + 窄黑压框 + 红翘板开关）
  //    发光面在局部 x = 0，法线沿 +X
  // ===========================================================================
  K.models.buildFSource = function (M, item, beamY) {
    const group = new THREE.Group();
    const W = 54, H = 56; // 外壳宽（Z）54、高 56
    // 浅色注塑外壳（圆角），后面在 x = -30，正面框在 x = -3.5
    K.mesh(K.rboxGeo(27, H, W, 5, 2.2), M.fHousing, -16.5, beamY, 0, group);
    // 背部散热百叶槽（8 道凹槽细黑条在 x = -30.2）
    for (let i = 0; i < 8; i++) {
      K.mesh(K.rboxGeo(0.8, 1.8, W * 0.62, 0.4, 0.2), M.screwSlot, -30.1, beamY - 16 + i * 4.5, 0, group);
    }
    // 侧面黑框红翘板电源开关 + 电源指示灯（侧面 +Z）
    K.mesh(K.rboxGeo(10, 13, 2.2, 1, 0.3), M.knobBlack, -17, beamY - 13, W / 2 + 0.6, group);
    const rocker = K.mesh(K.rboxGeo(6.5, 9, 2.0, 0.9, 0.4), M.rockerRed, -17, beamY - 13, W / 2 + 1.8, group);
    rocker.rotation.x = 0.18;
    const ledMat = M.ledGreen.clone(); ledMat.userData.ownMat = true;
    const led = K.mesh(new THREE.CylinderGeometry(1.6, 1.6, 1.2, 20), ledMat, -17, beamY - 3.2, W / 2 + 0.6, group);
    led.rotation.x = Math.PI / 2;

    // 面板底板（深炭灰哑光 #151b21，绝不整片发白）
    const panelMat = new THREE.MeshStandardMaterial({ color: '#171d24', roughness: 0.84, metalness: 0.08 });
    panelMat.userData.ownMat = true;
    const panelPlane = new THREE.PlaneGeometry(W - 6, H - 6);
    panelPlane.rotateY(Math.PI / 2);
    K.mesh(panelPlane, panelMat, -0.6, beamY, 0, group);

    // 窄黑压框四条（框外沿在 x=0 平面）
    const bw = 3.2;
    K.mesh(K.rboxGeo(3.6, H, bw, 0.5, 0.2), M.knobBlack, -1.8, beamY, (W - bw) / 2, group);
    K.mesh(K.rboxGeo(3.6, H, bw, 0.5, 0.2), M.knobBlack, -1.8, beamY, -(W - bw) / 2, group);
    K.mesh(K.rboxGeo(3.6, bw, W, 0.5, 0.2), M.knobBlack, -1.8, beamY + (H - bw) / 2, 0, group);
    K.mesh(K.rboxGeo(3.6, bw, W, 0.5, 0.2), M.knobBlack, -1.8, beamY - (H - bw) / 2, 0, group);

    // F 三根发光笔画（F 高 34mm，宽 16mm，笔粗 6mm：竖笔 + 上横 + 中横；从 +X 看过去 F 正立！）
    // 注意视角：沿 -X 方向看（眼睛在 +X 看向 -X），观察者右侧对应局部 -Z，左侧对应局部 +Z！
    // 因此 F 的竖笔要放在观察者的左侧 = 局部 +Z 侧（z = +fw/2 - ...）：
    // 设 F 总宽 fw=16，竖笔中心在 z = +5（左），横笔从 z = +5 向 -Z 延伸到 z = -8（右）！
    const fMat = new THREE.MeshStandardMaterial({
      color: '#fff3c4', emissive: new THREE.Color('#ffdf78'), emissiveIntensity: 2.1, roughness: 0.3
    });
    fMat.userData.ownMat = true;
    const strokes = [
      { cy: 0, cz: 5.2, sy: 34, sz: 6.0 },     // 竖笔（高 34）
      { cy: 14.0, cz: -1.0, sy: 6.0, sz: 18.4 }, // 上横（顶）
      { cy: 3.0, cz: 0.6, sy: 5.8, sz: 15.2 }  // 中横（略短、略高）
    ];
    const fMeshes = strokes.map(s => {
      const m = K.mesh(K.rboxGeo(0.9, s.sy, s.sz, 0.5, 0.15), fMat, -0.2, beamY + s.cy, s.cz, group);
      return m;
    });
    // F 面板周围一圈微弱暖黄溢光（柔光晕，不遮盖黑面板质感）
    const glow = K.makeGlowSprite('#ffdc7a', 58, 0.22);
    glow.position.set(2, beamY, 0);
    group.add(glow);

    const api = {
      group,
      update(it) {
        const on = it.on !== false;
        fMat.emissiveIntensity = on ? 2.1 : 0.02;
        fMat.color.set(on ? '#fff3c4' : '#6e6a5e');
        glow.visible = on;
        ledMat.color.set(on ? '#3dff88' : '#25402f');
        rocker.rotation.x = on ? -0.16 : 0.18;
        const want = it.onBench ? 'bench' : 'foot';
        if (api._mode !== want) {
          api._mode = want;
          if (api.mountG) { group.remove(api.mountG); disposeChildren(api.mountG); }
          api.mountG = new THREE.Group();
          group.add(api.mountG);
          const collarTopY = beamY - H / 2 - 10;
          if (it.onBench) buildSliderBody(api.mountG, M, '#22b8a8', beamY, collarTopY);
          else buildStandaloneFoot(api.mountG, M, beamY, collarTopY);
        }
      }
    };
    api.update(item || {});
    return api;
  };

  // ===========================================================================
  // 5. 激光笔沙盒包装（出光口在局部 (0, beamY, 0)，笔身向后 -X 延伸到 -100.4，带小支架）
  // ===========================================================================
  K.models.buildSandboxLaser = function (M, item, beamY) {
    const group = new THREE.Group();
    const pen = K.models.buildLaserPen(M, { color: item.color || 'red', on: item.on !== false });
    pen.group.position.set(-50.2, beamY, 0);
    group.add(pen.group);

    // 小托架（承托笔身高度到 beamY）
    K.mesh(new THREE.CylinderGeometry(18, 21, 7, 36), M.castIron, -68, 3.5, 0, group);
    K.mesh(new THREE.CylinderGeometry(3.5, 3.5, beamY - 13, 24), M.postChrome, -68, (beamY - 13) / 2 + 6, 0, group);
    // U 型托叉（抱住笔身两侧）
    const fork = K.mesh(new THREE.TorusGeometry(6.9, 1.6, 12, 28, Math.PI * 1.15), M.knobBlack, -68, beamY - 1.2, 0, group);
    fork.rotation.y = Math.PI / 2;
    fork.rotation.z = Math.PI * 0.92;

    // 地面软影
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(128, 36), new THREE.MeshBasicMaterial({
      map: K.glowTex('shadow'), color: '#000000', transparent: true, opacity: 0.32, depthWrite: false
    }));
    sh.rotation.x = -Math.PI / 2; sh.position.set(-50, 0.15, 0);
    group.add(sh);

    return {
      group, pen,
      update(it) {
        pen.setColor(it.color || 'red');
        pen.setOn(it.on !== false);
      }
    };
  };

  // ===========================================================================
  // 6. 三线光源（三束平行准直激光，出光面在局部 x=0，三孔间距可调）
  // ===========================================================================
  K.models.buildLaser3 = function (M, item, beamY) {
    const group = new THREE.Group();
    // 深炭灰阳极氧化铝机身（与白色 F 光源灯箱一眼区分，还原学校三线激光器深色金属外壳）
    const darkAnod = new THREE.MeshStandardMaterial({ color: '#242932', roughness: 0.36, metalness: 0.68 });
    darkAnod.userData.ownMat = true;
    K.mesh(K.rboxGeo(46, 44, 62, 4.5, 1.6), darkAnod, -25, beamY, 0, group);
    // 前后面板倒角金属压圈（正面窄面板 x=-2，正面外有银灰装饰框）
    K.mesh(K.rboxGeo(2.8, 38, 54, 1.2, 0.5), M.screwSteel, -1.6, beamY, 0, group);
    K.mesh(K.rboxGeo(2.2, 32, 46, 1.0, 0.4), M.plinthDark, -0.9, beamY, 0, group);

    // 侧面散热槽 6 道 + 红色翘板电源开关 + 侧面提手
    for (let k = 0; k < 6; k++) {
      for (const zs of [-1, 1]) {
        K.mesh(K.rboxGeo(2.4, 18, 0.8, 0.2, 0.05), M.rubber, -36 + k * 4.2, beamY + 4, zs * 31.2, group);
      }
    }
    K.mesh(K.rboxGeo(9, 11, 3, 1, 0.4), M.rockerRed, -22, beamY - 11, 31.6, group);
    // 顶部铝合金提手桥 + 黄黑激光警示标贴
    for (const hx of [-35, -13]) K.mesh(K.rboxGeo(4, 7, 22, 1, 0.3), M.castIron, hx, beamY + 25, 0, group);
    K.mesh(K.rboxGeo(24, 3.5, 20, 1, 0.4), M.castIron, -24, beamY + 29, 0, group);
    const bandC = K.makeCanvas(512, 96), bctx = bandC.getContext('2d');
    bctx.fillStyle = '#f5c518'; bctx.fillRect(0, 0, 512, 96);
    bctx.fillStyle = '#141414';
    for (let s = -96; s < 512; s += 44) {
      bctx.beginPath(); bctx.moveTo(s, 0); bctx.lineTo(s + 20, 0); bctx.lineTo(s + 20 - 96, 96); bctx.lineTo(s - 96, 96); bctx.fill();
    }
    bctx.fillStyle = '#f5c518'; bctx.fillRect(70, 16, 372, 64);
    bctx.fillStyle = '#111827'; bctx.font = 'bold 36px Arial, sans-serif'; bctx.textAlign = 'center'; bctx.textBaseline = 'middle';
    bctx.fillText('LASER · 3 LINE', 256, 49);
    const bandMat = new THREE.MeshStandardMaterial({ map: K.canvasTex(bandC, true), roughness: 0.45 });
    bandMat.userData.ownMat = true;
    const sticker = K.mesh(new THREE.PlaneGeometry(36, 13), bandMat, -25, beamY + 22.15, 0, group);
    sticker.rotation.x = -Math.PI / 2;

    // 底部支撑座（上轨桥式滑座或桌面马鞍底座，随 onBench 切换重建，绝不残留叠放）
    const mountG = new THREE.Group();
    group.add(mountG);
    let mountMode = '';

    const lensDots = [];
    for (let i = -1; i <= 1; i++) {
      const unit = new THREE.Group();
      group.add(unit);
      // 金属准直镜筒（外径 7.2mm，长 5mm，沿 +X 从面板伸出，前端出光面与物理起点 x≈0 对齐）
      const barrel = K.mesh(new THREE.CylinderGeometry(3.6, 3.8, 4.4, 24), M.satinNickel, -2.2, 0, 0, unit);
      barrel.rotation.z = -Math.PI / 2;
      const ringGeo = new THREE.TorusGeometry(2.8, 0.65, 12, 28);
      ringGeo.rotateY(Math.PI / 2);
      const rg = K.mesh(ringGeo, M.penBezel, -0.2, 0, 0, unit);
      const dotMat = new THREE.MeshBasicMaterial({ color: '#ff2a1a', toneMapped: false });
      dotMat.userData.ownMat = true;
      const dg = new THREE.CircleGeometry(2.1, 24); dg.rotateY(Math.PI / 2);
      const dm = K.mesh(dg, dotMat, 0.05, 0, 0, unit);
      unit.position.set(0, beamY, i * 14);
      lensDots.push({ unit, mat: dotMat, idx: i });
    }

    const api = {
      group, mountG,
      update(it) {
        const spacing = K.clamp(it.spacing || 14, 6, 20);
        lensDots.forEach(d => {
          d.unit.position.z = d.idx * spacing;
          d.mat.color.set(it.on === false ? '#2b1818' : K.laserHex(it.color || 'green'));
        });
        const want = it.onBench ? 'bench' : 'foot';
        if (want !== mountMode) {
          mountMode = want;
          disposeChildren(mountG);
          mountG.position.set(-22, 0, 0);
          if (it.onBench) buildSliderBody(mountG, M, '#2fbf71', beamY, beamY - 22);
          else buildStandaloneFoot(mountG, M, beamY, beamY - 22);
        }
      }
    };
    api.update(item || {});
    return api;
  };

  // ===========================================================================
  // 7. 蜡烛（第2次电木圆底座 + 熔蜡蜡体 + 蜡泪 + 烛芯 + 泪滴火苗 + 火焰点光）
  //    火苗中心精确在 (0, beamY, 0)，未点燃时可切红色火焰片模式
  // ===========================================================================
  K.models.buildCandle = function (M, item, beamY) {
    const group = new THREE.Group();
    // 电木车削圆底座（高 12mm，上托蜡）
    K.mesh(K.latheY([[0.01, 0], [23, 0], [24, 1.5], [23, 4.5], [17, 9], [15.5, 11], [16.5, 12], [0.01, 12]], 48), M.bakelite, 0, 0, 0, group);
    // 铜色小装饰圈
    const trim = new THREE.TorusGeometry(16.2, 0.65, 10, 48); trim.rotateX(Math.PI / 2);
    K.mesh(trim, M.brass, 0, 10.5, 0, group);

    // 蜡体：高 38mm（从 y=12 到 y=50，顶面凹蜡池在 y=50），焰心 (beamY) 位于火苗中部
    // 火苗高 28mm：底部在 y = beamY - 16，顶部在 beamY + 12 -> 蜡顶 y = beamY - 22 = 50mm（beamY=72 时！）
    const waxTopY = beamY - 22;
    const waxBaseY = 11;
    const waxH = waxTopY - waxBaseY;
    const R = 12.5;
    const waxProf = [
      [0.01, waxBaseY], [R - 0.3, waxBaseY], [R, waxBaseY + 2],
      [R, waxTopY - 3], [R - 0.6, waxTopY], [R * 0.72, waxTopY - 0.3], [R * 0.45, waxTopY - 2.2], [0.01, waxTopY - 2.6]
    ];
    K.mesh(K.latheY(waxProf, 48), M.waxMat, 0, 0, 0, group);
    // 蜡泪流淌珠条（沿侧壁不规则流下 4 条）
    const drips = [[0.3, 9], [1.7, 14], [3.1, 7], [4.6, 18]];
    drips.forEach(([ang, len]) => {
      const dx = Math.cos(ang) * (R - 0.3), dz = Math.sin(ang) * (R - 0.3);
      K.mesh(K.cylY(1.35, len, 12), M.waxMat, dx, waxTopY - len / 2 - 1.5, dz, group);
      K.mesh(new THREE.SphereGeometry(1.6, 12, 10), M.waxMat, dx, waxTopY - len - 1.5, dz, group);
    });
    // 烛芯
    K.mesh(new THREE.CylinderGeometry(0.65, 0.75, 8, 12), M.wickMat, 0, waxTopY + 1.5, 0, group);

    // 火苗（双层泪滴 Lathe：外橙黄半透壳 + 内亮白黄芯）
    const flameBase = beamY - 16, flameH = 28;
    const outerProf = [];
    for (let i = 0; i <= 20; i++) {
      const t = i / 20;
      const r = Math.sin(Math.PI * Math.pow(t, 0.72)) * 6.6 * (1 - t * 0.32);
      outerProf.push([Math.max(0.01, r), flameBase + t * flameH]);
    }
    const innerProf = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      const r = Math.sin(Math.PI * Math.pow(t, 0.75)) * 3.7 * (1 - t * 0.3);
      innerProf.push([Math.max(0.01, r), flameBase + 1.5 + t * flameH * 0.66]);
    }
    const flameMat = new THREE.MeshBasicMaterial({ color: '#ff8c1a', transparent: true, opacity: 0.78, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    flameMat.userData.ownMat = true;
    const coreMat = new THREE.MeshBasicMaterial({ color: '#fff3b0', transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    coreMat.userData.ownMat = true;
    const flameG = new THREE.Group();
    group.add(flameG);
    K.mesh(K.latheY(outerProf, 32), flameMat, 0, 0, 0, flameG).renderOrder = 18;
    K.mesh(K.latheY(innerProf, 32), coreMat, 0, 0, 0, flameG).renderOrder = 19;
    const halo = K.makeGlowSprite('#ff9d2e', 42, 0.38);
    halo.position.set(0, beamY - 3, 0);
    flameG.add(halo);

    // 红色火焰片模式（平面镜成像「平面镜蜡烛」：红蜡纸火焰卡片插在蜡烛顶端，左右对称可见）
    const cardG = new THREE.Group();
    group.add(cardG);
    const rc = K.makeCanvas(128, 180), rctx = rc.getContext('2d');
    rctx.fillStyle = '#b91c1c';
    rctx.beginPath();
    rctx.moveTo(64, 8); rctx.bezierCurveTo(96, 58, 116, 86, 102, 128);
    rctx.bezierCurveTo(90, 162, 36, 166, 24, 128);
    rctx.bezierCurveTo(10, 88, 40, 58, 64, 8);
    rctx.closePath(); rctx.fill();
    rctx.strokeStyle = '#7f1d1d'; rctx.lineWidth = 3; rctx.stroke();
    const cardTex = K.canvasTex(rc, true);
    const cardMat = new THREE.MeshStandardMaterial({ map: cardTex, transparent: true, alphaTest: 0.2, roughness: 0.6, side: THREE.DoubleSide });
    cardMat.userData.ownMat = true;
    K.mesh(new THREE.PlaneGeometry(22, 30), cardMat, 0, beamY - 2, 0, cardG);
    K.mesh(new THREE.PlaneGeometry(22, 30), cardMat, 0, beamY - 2, 0, cardG).rotation.y = Math.PI / 2;

    // 烛焰暖光 PointLight（小范围照亮附近器材底部，随火苗轻摆）
    const fireLight = new THREE.PointLight('#ff9a38', 0.9, 140, 1.8);
    fireLight.position.set(0, beamY - 2, 0);
    group.add(fireLight);

    const footShadow = new THREE.Mesh(new THREE.PlaneGeometry(72, 72), new THREE.MeshBasicMaterial({
      map: K.glowTex('shadow'), color: '#000000', transparent: true, opacity: 0.4, depthWrite: false
    }));
    footShadow.rotation.x = -Math.PI / 2; footShadow.position.y = 0.1;
    group.add(footShadow);

    return {
      group,
      update(it, time) {
        const lit = it.mode !== 'off' && it.mode !== 'card';
        const card = it.mode === 'card';
        flameG.visible = lit;
        cardG.visible = card;
        fireLight.intensity = lit ? (0.8 + 0.12 * Math.sin((time || 0) * 11.3) + 0.06 * Math.sin((time || 0) * 23.7)) : 0;
        if (lit) {
          flameG.rotation.z = Math.sin((time || 0) * 5.4) * 0.045;
          flameG.scale.y = 1 + Math.sin((time || 0) * 8.7) * 0.03;
        }
      }
    };
  };

  // ===========================================================================
  // 8. 平面镜（宽 wMm 可调默认 120，玻璃厚 4mm，正面反射面在 x=0，窄铝框、背面深灰保护板、支撑脚）
  // ===========================================================================
  K.models.buildPlaneMirror = function (M, item, beamY) {
    const group = new THREE.Group();
    const body = new THREE.Group(); group.add(body);
    let builtW = -1;

    function rebuild(wMm) {
      if (wMm === builtW) return;
      builtW = wMm;
      disposeChildren(body);
      const H = 74;
      // 镜片玻璃主体（正面在 x=0，向后厚 4mm）
      K.mesh(K.rboxGeo(4, H, wMm, 0.6, 0.2), M.mirrorSurface, -2, beamY, 0, body);
      // 背面保护灰板（标识非反射面）
      K.mesh(K.rboxGeo(1.2, H - 2, wMm - 2, 0.4, 0.2), M.mirrorBack, -4.4, beamY, 0, body);
      // 四根窄铝框（宽 3mm）
      const bw = 3.2;
      for (const sz of [-1, 1]) K.mesh(K.rboxGeo(6, H + 2, bw, 0.6, 0.2), M.brightAlu, -2.2, beamY, sz * (wMm + bw) / 2, body);
      K.mesh(K.rboxGeo(6, bw, wMm + bw * 2, 0.6, 0.2), M.brightAlu, -2.2, beamY + (H + bw) / 2, 0, body);
      K.mesh(K.rboxGeo(6, bw, wMm + bw * 2, 0.6, 0.2), M.brightAlu, -2.2, beamY - (H + bw) / 2, 0, body);
      // 正面顶端一个醒目的蓝色「反光面」小标签贴纸（贴在框顶 +X 面附近，让学生一眼分清正反面）
      const tagC = K.makeCanvas(160, 40), tctx = tagC.getContext('2d');
      tctx.fillStyle = '#0e7490'; tctx.fillRect(0, 0, 160, 40);
      tctx.fillStyle = '#ffffff'; tctx.font = 'bold 25px "PingFang SC", sans-serif';
      tctx.textAlign = 'center'; tctx.textBaseline = 'middle'; tctx.fillText('反光面 →', 80, 21);
      const tagMat = new THREE.MeshBasicMaterial({ map: K.canvasTex(tagC, true) });
      tagMat.userData.ownMat = true;
      const tagPlane = new THREE.PlaneGeometry(26, 6.5);
      // 贴在镜子正面靠上方（x=0.06）
      K.mesh(tagPlane, tagMat, 0.08, beamY + H / 2 - 8, 0, body).rotation.y = Math.PI / 2;

      // 底部支撑 U 架与底座（让镜面中心在 beamY）
      for (const sz of [-1, 1]) {
        K.mesh(K.rboxGeo(8, 16, 10, 1.5, 0.5), M.castIron, -2, beamY - H / 2 - 5, sz * (wMm * 0.32), body);
      }
      K.mesh(K.rboxGeo(44, 10, wMm + 16, 3, 1.2), M.castIron, -4, Math.max(5, beamY - H / 2 - 16), 0, body);
    }

    return {
      group,
      update(it) { rebuild(it.wMm || 120); }
    };
  };

  // ===========================================================================
  // 9. 半反镀膜玻璃板（带两个支架组：左右两端各一对前后流线夹脚，共 4 片流线翼 + 顶框连接）
  //    玻璃中心面 x=0，厚 thk（默认 3mm 可调至 20mm），宽 230mm（Z 向 ±115），高 190mm（Y 0..190）
  //    半反镀膜面在局部 +X 面（也可切双面镀膜）
  // ===========================================================================
  K.models.buildHalfGlass = function (M, item, beamY) {
    const group = new THREE.Group();
    let builtSig = '';

    function rebuild(it) {
      const thk = K.clamp(it.thk || 3, 1, 24);
      const wMm = it.wMm || 230, hMm = 190;
      const doubleCoat = !!it.doubleCoat;
      const sig = `${thk}|${wMm}|${doubleCoat}`;
      if (sig === builtSig) return;
      builtSig = sig;
      disposeChildren(group);

      const halfT = thk / 2;
      // 玻璃主体（圆角矩形薄板，宽沿 Z，高沿 Y）
      const paneGeo = K.rboxGeo(thk, hMm, wMm, 0.45, 0.2);
      const pane = K.mesh(paneGeo, M.halfGlassPane, 0, hMm / 2, 0, group);
      pane.renderOrder = 5;

      // 半反镀膜光泽层：正面（+X 面）一层浅青白薄膜反射感材质 + 平滑窗光竖条高光
      const coatMat = new THREE.MeshPhysicalMaterial({
        color: '#bfe6d6', metalness: 0.35, roughness: 0.06, transparent: true, opacity: 0.2,
        clearcoat: 1, envMapIntensity: 1.6, depthWrite: false, side: THREE.DoubleSide
      });
      coatMat.userData.ownMat = true;
      const cpGeo = new THREE.PlaneGeometry(wMm - 0.4, hMm - 0.4);
      cpGeo.rotateY(Math.PI / 2);
      const coatFront = K.mesh(cpGeo, coatMat, halfT + 0.03, hMm / 2, 0, group);
      coatFront.renderOrder = 6;
      if (doubleCoat) {
        const coatBack = K.mesh(cpGeo, coatMat, -halfT - 0.03, hMm / 2, 0, group);
        coatBack.renderOrder = 6;
      }

      // 平滑窗光反射带（两道竖向柔光带，模拟影棚柔光箱在玻璃上的倒影）
      const sheenC = K.makeCanvas(256, 256), sctx = sheenC.getContext('2d');
      const band = (x0, w, alpha) => {
        const gr = sctx.createLinearGradient(x0, 0, x0 + w, 0);
        gr.addColorStop(0, 'rgba(255,255,255,0)');
        gr.addColorStop(0.5, `rgba(255,255,255,${alpha})`);
        gr.addColorStop(1, 'rgba(255,255,255,0)');
        sctx.fillStyle = gr; sctx.fillRect(x0, 0, w, 256);
      };
      band(42, 26, 0.36); band(176, 14, 0.26);
      const sheenTex = K.canvasTex(sheenC, true);
      const sheenMat = new THREE.MeshBasicMaterial({ map: sheenTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.65 });
      sheenMat.userData.ownMat = true;
      const sheenMesh = K.mesh(cpGeo, sheenMat, halfT + 0.06, hMm / 2, 0, group);
      sheenMesh.renderOrder = 7;

      // 1mm 磨砂切边亮条（玻璃厚度的灵魂！顶边与两侧竖边、底边都用 halfGlassEdge 提亮）
      const edgeT = Math.max(0.9, Math.min(1.6, thk * 0.32));
      K.mesh(K.rboxGeo(thk + 0.12, edgeT, wMm + 0.1, 0.2, 0.05), M.halfGlassEdge, 0, hMm - edgeT / 2, 0, group).renderOrder = 8;
      for (const sz of [-1, 1]) {
        K.mesh(K.rboxGeo(thk + 0.12, hMm, edgeT, 0.2, 0.05), M.halfGlassEdge, 0, hMm / 2, sz * (wMm / 2 - edgeT / 2 + 0.05), group).renderOrder = 8;
      }

      // 两个支架（左右两端 z = ±wMm/2 各一组：前后两片流线夹脚 + 跨接顶帽，侧壁厚 20mm 抱住板端）
      for (const sideSign of [-1, 1]) {
        const zC = sideSign * (wMm / 2);
        for (const nvSide of [-1, 1]) {
          const nvIn = nvSide * (halfT + 0.8); // 离玻璃表面 0.8mm 卡槽缝
          const pts = [[nvIn, 0]];
          for (const p of K.STAND_CURVE) {
            pts.push([nvIn + nvSide * p[0], p[1]]);
          }
          pts.push([nvIn + nvSide * 48.4, 0]);
          const shape = new THREE.Shape();
          shape.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
          shape.closePath();
          // 截面在 XY 平面（x 是法向 nv，y 是高度 t），沿 Z 挤出 20mm，再平移到端点 zC
          const g = new THREE.ExtrudeGeometry(shape, { depth: 20, bevelEnabled: true, bevelThickness: 0.6, bevelSize: 0.5, bevelSegments: 2, curveSegments: 12 });
          g.translate(0, 0, zC - 10);
          g.computeVertexNormals();
          K.mesh(g, M.plinthDark, 0, 0, 0, group);
        }
        // 两端底部内侧防滑横条（连接前后夹脚的底托，藏在玻璃底下 y<1.5）
        K.mesh(K.rboxGeo(2 * (halfT + 0.8), 1.4, 20, 0.3, 0.1), M.rubber, 0, 0.7, zC, group);
      }
      // 底部接触软影（一条细长软影沿玻璃底部）
      const sh = new THREE.Mesh(new THREE.PlaneGeometry(thk + 105, wMm + 36), new THREE.MeshBasicMaterial({
        map: K.glowTex('shadow'), color: '#000000', transparent: true, opacity: 0.34, depthWrite: false
      }));
      sh.rotation.x = -Math.PI / 2; sh.position.y = 0.12;
      group.add(sh);
    }

    return {
      group,
      update(it) { rebuild(it); }
    };
  };

  // ===========================================================================
  // 10. 光的反射演示仪包装（复用 optics-models.js 的 buildReflectionDemo）
  //     自带激光默认关（参数可调开），沙盒水平光束会被它的左右刻度板截面真实遮挡
  // ===========================================================================
  K.models.buildSandboxReflDemo = function (M, item, beamY) {
    const demo = K.models.buildReflectionDemo(M, { builtinLaser: false, angleDeg: item.angleDeg || 40, foldDeg: item.foldDeg || 0 });
    return {
      group: demo.group,
      demo,
      update(it) {
        demo.update({
          angleDeg: it.angleDeg != null ? it.angleDeg : 40,
          foldDeg: it.foldDeg != null ? it.foldDeg : 0,
          color: it.color || 'red',
          on: it.on !== false,
          builtinLaser: it.builtinLaser !== false && it.on !== false,
          showAngle: it.showAngle !== false,
          showArrows: true
        });
      }
    };
  };

  // ===========================================================================
  // 11~15. 测量与作图工具（全部平铺桌面，高度远低于 beamY，物理上天然不遮挡水平光束）
  // ===========================================================================
  // 方格纸 A3 420×297：白边 10.5mm + 砖红框 + 三级毫米网格（10/5/1mm）
  K.models.buildGridPaper = function (M) {
    const W = 420, H = 297;
    const c = K.makeCanvas(2520, 1782), ctx = c.getContext('2d');
    ctx.fillStyle = '#f3f0e8'; ctx.fillRect(0, 0, 2520, 1782);
    const pad = 10.5, s = 6; // 6 px/mm
    const x0 = pad * s, y0 = pad * s, gw = (W - pad * 2) * s, gh = (H - pad * 2) * s;
    // 三级网格
    for (let mm = 0; mm <= W - pad * 2 + 0.01; mm += 1) {
      const x = x0 + mm * s;
      ctx.strokeStyle = mm % 10 === 0 ? 'rgba(190,72,70,0.78)' : (mm % 5 === 0 ? 'rgba(198,96,94,0.42)' : 'rgba(206,124,120,0.2)');
      ctx.lineWidth = mm % 10 === 0 ? 5.5 : (mm % 5 === 0 ? 3.0 : 1.4);
      ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y0 + gh); ctx.stroke();
    }
    for (let mm = 0; mm <= H - pad * 2 + 0.01; mm += 1) {
      const y = y0 + mm * s;
      ctx.strokeStyle = mm % 10 === 0 ? 'rgba(190,72,70,0.78)' : (mm % 5 === 0 ? 'rgba(198,96,94,0.42)' : 'rgba(206,124,120,0.2)');
      ctx.lineWidth = mm % 10 === 0 ? 5.5 : (mm % 5 === 0 ? 3.0 : 1.4);
      ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x0 + gw, y); ctx.stroke();
    }
    // 砖红外框线（RGB 176,68,67）
    ctx.strokeStyle = 'rgba(176,68,67,0.92)';
    ctx.lineWidth = 9;
    ctx.strokeRect(x0, y0, gw, gh);
    ctx.lineWidth = 2.5;
    ctx.strokeRect(x0 - 10, y0 - 10, gw + 20, gh + 20);
    ctx.fillStyle = 'rgba(176,68,67,0.75)';
    ctx.font = '600 28px "PingFang SC", sans-serif';
    ctx.fillText('BIN-LAB 方格纸 · 420×297mm · 格距 10mm', 44, 40);

    const tex = K.canvasTex(c, true);
    tex.anisotropy = 16;
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.94, metalness: 0 });
    mat.userData.ownMat = true;
    const group = new THREE.Group();
    // 纸有 0.35mm 厚度（白色纸芯侧边）
    K.mesh(K.rboxGeo(W, 0.35, H, 0.05, 0.03), M.nylonMat, 0, 0.18, 0, group);
    const pGeo = new THREE.PlaneGeometry(W, H); pGeo.rotateX(-Math.PI / 2);
    K.mesh(pGeo, mat, 0, 0.37, 0, group);
    return { group, update() {} };
  };

  // 磨砂透明直尺 0–30 cm（300×29×2.2mm，平放桌面）
  K.models.buildRuler = function (M) {
    const group = new THREE.Group();
    const W = 300, D = 29;
    K.mesh(K.rboxGeo(W, 2.2, D, 1.2, 0.4), M.acrylic, 0, 1.3, 0, group).renderOrder = 3;
    const c = K.makeCanvas(3000, 290), ctx = c.getContext('2d');
    ctx.clearRect(0, 0, 3000, 290);
    ctx.strokeStyle = 'rgba(25,42,56,0.85)'; ctx.fillStyle = 'rgba(25,42,56,0.88)';
    ctx.textAlign = 'center'; ctx.font = 'bold 28px Arial, sans-serif';
    // 尺子刻度沿局部 X 排布：左端 0 在 x=-145mm，右端 30 在 x=+155? 简单对称：中心往两侧各 150mm，0 在 x=-140mm 起 300mm 到 +160? 令 0 在左内边 x=-140，刻度总长 280mm 到 +140（28cm）？标准 30cm 尺刻度 0..30cm 共 300mm：令 0 在 x=-145mm，30cm 在 x=+155mm 超出！让尺身长 320mm（标称 30cm 刻度尺全长 320mm 很真实），刻度 0..300mm 居中！
    group.children[0].geometry.dispose();
    group.remove(group.children[0]);
    const WL = 320;
    K.mesh(K.rboxGeo(WL, 2.2, D, 1.2, 0.4), M.acrylic, 0, 1.3, 0, group).renderOrder = 3;
    const texC = K.makeCanvas(3200, 290), tctx = texC.getContext('2d');
    tctx.clearRect(0, 0, 3200, 290);
    tctx.fillStyle = 'rgba(22,44,62,0.85)'; tctx.strokeStyle = 'rgba(22,44,62,0.85)';
    const px = mm => 100 + mm * 10; // 0mm 在像素 100（对应世界 x = -150mm），300mm 在像素 3100（世界 x = +150mm）
    tctx.textAlign = 'center'; tctx.font = 'bold 34px Arial, sans-serif';
    for (let mm = 0; mm <= 300; mm++) {
      const x = px(mm);
      const h = mm % 10 === 0 ? 88 : (mm % 5 === 0 ? 60 : 40);
      tctx.lineWidth = mm % 10 === 0 ? 3.5 : 2;
      tctx.beginPath(); tctx.moveTo(x, 8); tctx.lineTo(x, 8 + h); tctx.stroke();
      if (mm % 10 === 0) tctx.fillText(String(mm / 10), x, 128);
    }
    tctx.font = '600 28px "PingFang SC", sans-serif';
    tctx.fillText('cm · BIN-LAB 30cm', 1600, 258);
    const mat = new THREE.MeshBasicMaterial({ map: K.canvasTex(texC, true), transparent: true, depthWrite: false });
    mat.userData.ownMat = true;
    const pGeo = new THREE.PlaneGeometry(WL, D); pGeo.rotateX(-Math.PI / 2);
    K.mesh(pGeo, mat, 0, 2.46, 0, group).renderOrder = 4;
    return { group, update() {} };
  };

  // 45° 透明三角尺（直角边 150mm，中心镂空三角形 + 刻度）
  K.models.buildTriangleRuler = function (M) {
    const group = new THREE.Group();
    const s = new THREE.Shape();
    s.moveTo(-75, -75); s.lineTo(75, -75); s.lineTo(-75, 75); s.closePath();
    const hole = new THREE.Path();
    hole.moveTo(-44, -44); hole.lineTo(24, -44); hole.lineTo(-44, 24); hole.closePath();
    s.holes.push(hole);
    const geo = new THREE.ExtrudeGeometry(s, { depth: 2.0, bevelEnabled: true, bevelThickness: 0.4, bevelSize: 0.4, bevelSegments: 2 });
    geo.rotateX(-Math.PI / 2); // shape.y 映射到 -z（Canvas/平面俯视可读）
    group.add(new THREE.Mesh(geo, M.acrylic)).position.y = 2.4;

    // 顶面刻度线与角度数字
    const c = K.makeCanvas(800, 800), ctx = c.getContext('2d');
    ctx.clearRect(0, 0, 800, 800);
    ctx.strokeStyle = 'rgba(22,44,62,0.8)'; ctx.fillStyle = 'rgba(22,44,62,0.85)';
    ctx.lineWidth = 2.2;
    ctx.font = 'bold 24px Arial, sans-serif'; ctx.textAlign = 'center';
    for (let i = 0; i <= 15; i++) {
      const mm = i * 10;
      const x = (mm - 75) / 150 * 800 + 400;
      ctx.beginPath(); ctx.moveTo(x, 800 - 8); ctx.lineTo(x, 800 - (i % 5 === 0 ? 52 : 32)); ctx.stroke();
      if (i % 5 === 0 && i < 15) ctx.fillText(String(i), x, 800 - 62);
      const y = 400 - (mm - 75) / 150 * 800;
      ctx.beginPath(); ctx.moveTo(8, y); ctx.lineTo(i % 5 === 0 ? 52 : 32, y); ctx.stroke();
    }
    ctx.font = 'bold 42px Arial, sans-serif';
    ctx.fillText('45°', 420, 530);
    ctx.font = '600 26px "PingFang SC", sans-serif';
    ctx.fillText('BIN-LAB', 460, 575);
    const mat = new THREE.MeshBasicMaterial({ map: K.canvasTex(c, true), transparent: true, depthWrite: false });
    mat.userData.ownMat = true;
    const pGeo = new THREE.PlaneGeometry(150, 150); pGeo.rotateX(-Math.PI / 2);
    K.mesh(pGeo, mat, 0, 2.5, 0, group).renderOrder = 4;
    return { group, update() {} };
  };

  // 铅笔（160mm 黄六角杆 + 木锥石墨尖 + 银金属箍 + 粉橡皮，平躺 y=4.2mm）
  K.models.buildPencil = function (M) {
    const group = new THREE.Group();
    const R = 3.8;
    // 六角笔杆（CylinderGeometry 6 边，沿局部 X）
    const hex = new THREE.CylinderGeometry(R, R, 118, 6);
    hex.rotateZ(Math.PI / 2); hex.rotateX(Math.PI / 6);
    K.mesh(hex, M.pencilYellow, -10, 4.2, 0, group);
    // 木质削尖锥（LatheX 圆锥台）
    K.mesh(K.latheX([[0.8, 70], [R * 0.96, 49]], 6), M.pencilWood, 0, 4.2, 0, group).rotation.x = Math.PI / 6;
    K.mesh(K.latheX([[0.01, 73.5], [0.95, 70]], 20), M.graphite, 0, 4.2, 0, group);
    // 金属箍（带两道压纹环）
    K.mesh(K.cylX(4.0, 11, 24), M.ferrule, -74, 4.2, 0, group);
    for (const xx of [-77, -71]) {
      const t = new THREE.TorusGeometry(4.02, 0.25, 8, 24); t.rotateY(Math.PI / 2);
      K.mesh(t, M.screwSteel, xx, 4.2, 0, group);
    }
    // 粉橡皮头
    K.mesh(K.latheX([[3.7, -85], [3.8, -79], [3.5, -85.5]], 24), M.eraserPink, 0, 4.2, 0, group);
    // 烫金品牌细条
    const bandC = K.makeCanvas(512, 48), bctx = bandC.getContext('2d');
    bctx.fillStyle = '#e5b427'; bctx.fillRect(0, 0, 512, 48);
    bctx.fillStyle = '#3b2b08'; bctx.font = 'bold 26px Georgia, serif'; bctx.textAlign = 'center';
    bctx.fillText('BIN-LAB  HB', 256, 33);
    const bandMat = new THREE.MeshStandardMaterial({ map: K.canvasTex(bandC, true), roughness: 0.5 });
    bandMat.userData.ownMat = true;
    K.mesh(new THREE.PlaneGeometry(60, 3.5), bandMat, -12, 4.2 + R * 0.88, 0, group).rotation.x = -Math.PI / 2;
    return { group, update() {} };
  };

  // 360° 透明量角器盘（直径 200mm，0° 刻度方向沿局部 +X，逆时针增大；平放桌面）
  K.models.buildProtractor = function (M) {
    const group = new THREE.Group();
    const R = 100;
    const disc = new THREE.CylinderGeometry(R, R, 2.0, 96);
    const acrylicMat = M.acrylic.clone();
    acrylicMat.opacity = 0.36;
    acrylicMat.userData.ownMat = true;
    K.mesh(disc, acrylicMat, 0, 1.3, 0, group).renderOrder = 3;

    const S = 2048, c = K.makeCanvas(S, S), ctx = c.getContext('2d');
    ctx.clearRect(0, 0, S, S);
    const cx = S / 2, cy = S / 2, pr = (mm) => mm / (2 * R) * S;
    // 内环淡蓝填充提升可读性
    ctx.beginPath(); ctx.arc(cx, cy, pr(96), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(220,244,252,0.22)'; ctx.fill();
    ctx.strokeStyle = 'rgba(14,116,144,0.85)'; ctx.lineWidth = 3; ctx.stroke();

    // 0..360 刻度（数学逆时针：a=0 右，a=90 上即 canvas y 减小）
    ctx.strokeStyle = '#0f3a4d'; ctx.fillStyle = '#0f3a4d';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let a = 0; a < 360; a++) {
      const rad = K.rad(a);
      const ca = Math.cos(rad), sa = Math.sin(rad);
      const rIn = a % 10 === 0 ? 82 : (a % 5 === 0 ? 87 : 90);
      ctx.lineWidth = a % 10 === 0 ? 3.2 : 1.6;
      ctx.beginPath();
      ctx.moveTo(cx + pr(rIn) * ca, cy - pr(rIn) * sa);
      ctx.lineTo(cx + pr(97) * ca, cy - pr(97) * sa);
      ctx.stroke();
      if (a % 30 === 0) {
        ctx.font = 'bold 32px Arial, sans-serif';
        ctx.fillText(String(a), cx + pr(73) * ca, cy - pr(73) * sa);
      }
    }
    // 0° 基准线（局部 +X 方向）加粗红棕线 + 中线法线标记
    ctx.strokeStyle = 'rgba(190,50,40,0.9)'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(cx + pr(12), cy); ctx.lineTo(cx + pr(96), cy); ctx.stroke();
    ctx.strokeStyle = 'rgba(14,116,144,0.85)'; ctx.lineWidth = 3.5;
    ctx.setLineDash([16, 12]);
    ctx.beginPath(); ctx.moveTo(cx, cy - pr(96)); ctx.lineTo(cx, cy + pr(96)); ctx.stroke();
    ctx.setLineDash([]);
    // 中心十字与 O 点
    ctx.strokeStyle = '#0e7490'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(cx, cy, pr(4), 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - pr(14), cy); ctx.lineTo(cx + pr(14), cy); ctx.moveTo(cx, cy - pr(14)); ctx.lineTo(cx, cy + pr(14)); ctx.stroke();
    ctx.fillStyle = '#0e7490'; ctx.font = 'bold 30px "PingFang SC", sans-serif';
    ctx.fillText('量角器 0° 基准线', cx + pr(36), cy + pr(14));

    const mat = new THREE.MeshBasicMaterial({ map: K.canvasTex(c, true), transparent: true, depthWrite: false });
    mat.userData.ownMat = true;
    const pGeo = new THREE.CircleGeometry(R, 96); pGeo.rotateX(-Math.PI / 2);
    K.mesh(pGeo, mat, 0, 2.35, 0, group).renderOrder = 4;
    // 外围一圈细金属圈护边（质感）
    const ringG = new THREE.TorusGeometry(R, 1.1, 10, 96); ringG.rotateX(Math.PI / 2);
    K.mesh(ringG, M.satinNickel, 0, 1.4, 0, group);
    return { group, update() {} };
  };

  // ===========================================================================
  // 器材栏目录定义（三次学习器材全部收录，带出处标签与默认物理参数）
  // ===========================================================================
  K.SANDBOX_CATALOG = [
    // 光源类
    { type: 'laser', cat: 'source', title: '激光笔', sub: 'Ø13 金属 · 红/绿/蓝', badge: '光的反射', fromExp: 3, defaults: { color: 'red', on: true } },
    { type: 'laser3', cat: 'source', title: '三线光源', sub: '三束平行光 · 间距可调', badge: '反射器材库', fromExp: 3, defaults: { color: 'red', on: true, spacing: 14 } },
    { type: 'fsource', cat: 'source', title: 'F 光源灯箱', sub: 'F 字发光 · 光具座经典', badge: '光具座实验', fromExp: 1, defaults: { on: true } },
    { type: 'candle', cat: 'source', title: '石蜡蜡烛', sub: '点燃 / 吹灭 / 火焰片', badge: '平面镜成像', fromExp: 2, defaults: { mode: 'lit' } },

    // 光学元件与演示仪
    { type: 'lens', cat: 'optics', title: '凸透镜', sub: 'Ø40 带杆 · 焦距可调', badge: '光具座实验', fromExp: 1, defaults: { f: 150, aperture: 40, concave: false } },
    { type: 'mirror', cat: 'optics', title: '平面镜', sub: '带框反光镜 · 正反面可辨', badge: '光的反射', fromExp: 3, defaults: { wMm: 120, doubleSide: false } },
    { type: 'halfGlass', cat: 'optics', title: '镀膜玻璃板', sub: '半反玻璃 · 配双支架组', badge: '平面镜成像', fromExp: 2, defaults: { thk: 3, wMm: 230, reflRate: 0.5, doubleCoat: false } },
    { type: 'reflDemo', cat: 'optics', title: '光的反射演示仪', sub: '双刻度 · 右板可折转', badge: '光的反射', fromExp: 3, defaults: { angleDeg: 40, foldDeg: 0, color: 'red', on: true, builtinLaser: true, showAngle: true } },

    // 光具座与光屏
    { type: 'bench', cat: 'bench', title: '双轨光具座', sub: '96cm 镀铬双轨 · 可吸附', badge: '光具座实验', fromExp: 1, defaults: {} },
    { type: 'screen', cat: 'bench', title: '光屏', sub: '窄银框白卡 · 带杆支架', badge: '光具座实验', fromExp: 1, defaults: {} },
    { type: 'deskScreen', cat: 'bench', title: '桌面白光屏', sub: '90×80mm · 短底脚白卡', badge: '平面镜成像', fromExp: 2, defaults: {} },

    // 测量与作图工具
    { type: 'gridPaper', cat: 'tool', title: '方格纸 A3', sub: '白边红框 · 三级毫米格', badge: '平面镜成像', fromExp: 2, defaults: {} },
    { type: 'protractor', cat: 'tool', title: '量角器盘', sub: '360° 透明 · 一键对准入射点', badge: '反射测量', fromExp: 3, defaults: {} },
    { type: 'ruler', cat: 'tool', title: '透明直尺', sub: '0–30cm · 磨砂亚克力', badge: '平面镜成像', fromExp: 2, defaults: {} },
    { type: 'triangleRuler', cat: 'tool', title: '透明三角尺', sub: '45° · 0–15cm 镂空', badge: '平面镜成像', fromExp: 2, defaults: {} },
    { type: 'pencil', cat: 'tool', title: '铅笔', sub: '六角木杆 · 160mm', badge: '平面镜成像', fromExp: 2, defaults: {} }
  ];
})();
