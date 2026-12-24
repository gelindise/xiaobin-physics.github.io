/**
 * optics-kit.js — 小彬老师虚拟实验平台 · 光学器材三维共享底座（原创实现）
 * 世界单位：毫米（mm）。相机 up 为 +Y。
 * 三维器材统一局部坐标约定：
 *   局部 +X = 光轴 / 法线正向（激光出射方向、镜面反射面朝向、透镜光轴、光屏朝向）
 *   局部 Z  = 器材宽度方向（横向）
 *   局部 +Y = 竖直向上；器材组 group 的原点位于桌面接触点 (0,0,0)。
 *   setYaw(group, deg)：group.rotation.y = deg*PI/180；对应世界水平方向 dirFromAngle(deg) = (cos deg, -sin deg)，
 *   即俯视时屏幕上 0° 向右、90° 向上、180° 向左、270° 向下（逆时针为正）。
 */
(function () {
  'use strict';

  const K = {};
  const DEG = Math.PI / 180;
  K.DEG = DEG;

  K.clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  K.lerp = (a, b, t) => a + (b - a) * t;
  K.deg = r => r / DEG;
  K.rad = d => d * DEG;

  // 屏幕俯视角约定：0° 右(+x)，90° 上(-z)，180° 左(-x)，270° 下(+z)
  K.dirFromAngle = function (deg) {
    const r = deg * DEG;
    return { x: Math.cos(r), z: -Math.sin(r) };
  };
  K.angleFromDir = function (x, z) {
    let a = Math.atan2(-z, x) / DEG;
    if (a < 0) a += 360;
    return a;
  };
  K.setYaw = function (group, deg) {
    group.rotation.y = deg * DEG;
  };

  // 激光配色表
  K.LASER_COLORS = {
    red:   { hex: '#ff2a1a', num: 0xff2a1a, ring: '#ff0704', name: '红光' },
    green: { hex: '#2bff5e', num: 0x2bff5e, ring: '#12d944', name: '绿光' },
    blue:  { hex: '#3a8cff', num: 0x3a8cff, ring: '#1f6bff', name: '蓝光' }
  };
  K.laserHex = c => (K.LASER_COLORS[c] || K.LASER_COLORS.red).num;

  // ---------------------------------------------------------------------------
  // 几何工具（单位 mm，由调用者传入毫米尺寸）
  // ---------------------------------------------------------------------------
  function roundedRectShape(w, h, r) {
    const s = new THREE.Shape();
    const hw = w / 2, hh = h / 2;
    r = Math.min(r, hw - 0.01, hh - 0.01);
    if (r <= 0.01) { s.moveTo(-hw, -hh); s.lineTo(hw, -hh); s.lineTo(hw, hh); s.lineTo(-hw, hh); s.closePath(); return s; }
    s.moveTo(-hw + r, -hh);
    s.lineTo(hw - r, -hh); s.quadraticCurveTo(hw, -hh, hw, -hh + r);
    s.lineTo(hw, hh - r); s.quadraticCurveTo(hw, hh, hw - r, hh);
    s.lineTo(-hw + r, hh); s.quadraticCurveTo(-hw, hh, -hw, hh - r);
    s.lineTo(-hw, -hh + r); s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
    return s;
  }
  K.roundedRectShape = roundedRectShape;

  // 三向圆角长方体，尺寸 sx(X), sy(Y), sz(Z)，中心在原点
  K.rboxGeo = function (sx, sy, sz, r, bevel) {
    r = Math.min(r || 1.2, sx * 0.45, sy * 0.45, sz * 0.45);
    const b = Math.min(bevel == null ? r * 0.45 : bevel, r * 0.9, sy * 0.3, sz * 0.3);
    const innerW = Math.max(0.2, sx - 2 * b), innerH = Math.max(0.2, sy - 2 * b);
    const innerD = Math.max(0.2, sz - 2 * b);
    const shape = roundedRectShape(innerW, innerH, Math.max(0.05, r - b));
    const g = new THREE.ExtrudeGeometry(shape, {
      depth: innerD, bevelEnabled: b > 0.02, bevelThickness: b, bevelSize: b, bevelSegments: 3, curveSegments: 10
    });
    g.translate(0, 0, -innerD / 2);
    g.computeVertexNormals();
    return g;
  };

  // 截面在 XY 平面绘制（shape 点按 [x, z] 传入宽与纵向），沿 X 轴挤拉 len 长度（用于鞍座、拱脚）
  // 输入 pts 为 [横向z, 竖向y] 坐标序列；结果几何中心 X 对称 [-len/2, len/2]
  K.extrudeZYSectionX = function (pts, len, bevel) {
    const s = new THREE.Shape();
    s.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
    s.closePath();
    const b = bevel || 0.6;
    const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.2, len - 2 * b), bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelSegments: 2 });
    g.translate(0, 0, -(len - 2 * b) / 2);
    // shape.x -> z, shape.y -> y, extrude.z -> x（保持右手系：绕 Y 轴 +90° 使 x->-z, z->x；改用矩阵映射 [z, y, x]）
    g.rotateY(-Math.PI / 2); // (x,y,z) -> (-z, y, x)? rotateY(-90): x'=-z, z'=x -> 原 shape.x 变成新 z，原 depth 变成新 x，正确
    g.computeVertexNormals();
    return g;
  };

  // shape 在 XY 平面，直接沿 Z 挤出 thickness（居中厚度）
  K.extrudeShapeZ = function (shape, thickness, bevel, curveSegments) {
    const b = bevel || 0;
    const g = new THREE.ExtrudeGeometry(shape, {
      depth: thickness, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelSegments: 2, curveSegments: curveSegments || 48
    });
    g.translate(0, 0, -thickness / 2);
    return g;
  };

  K.latheY = function (profile, segments) {
    return new THREE.LatheGeometry(profile.map(p => new THREE.Vector2(p[0], p[1])), segments || 48);
  };
  K.latheX = function (profileRX, segments) {
    const pts = profileRX.map(p => new THREE.Vector2(p[0], p[1])); // x=r, y=轴向
    const g = new THREE.LatheGeometry(pts, segments || 48);
    g.rotateZ(-Math.PI / 2); // +Y -> +X
    return g;
  };

  K.knurledKnobGeo = function (r, h, teeth) {
    const n = teeth || 36, pts = [];
    for (let i = 0; i <= n * 2; i++) {
      const a = i / (n * 2) * Math.PI * 2;
      const rr = i % 2 === 0 ? r : r * 0.91;
      pts.push(new THREE.Vector2(Math.cos(a) * rr, Math.sin(a) * rr));
    }
    const s = new THREE.Shape(pts);
    const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: true, bevelThickness: h * 0.12, bevelSize: r * 0.05, bevelSegments: 2 });
    g.translate(0, 0, -h / 2);
    g.rotateX(-Math.PI / 2); // 轴向转为 Y
    g.computeVertexNormals();
    return g;
  };

  // 双凸薄透镜几何：沿局部 X 轴，孔径半径 rA，中心厚度 centerT，曲率半径 Rc（正数；Rc 越小越凸）
  K.biconvexGeo = function (rA, Rc, centerT, edgeT) {
    // 在 lathe 的 (r, xAxial) 平面画闭合透镜截面，绕轴向旋转
    // 让轴向为 Y 后 rotateZ(-90°) 转到 X
    const sag = Rc - Math.sqrt(Math.max(1, Rc * Rc - rA * rA));
    const halfInner = Math.max(edgeT / 2, centerT / 2 - sag); // 中心厚度对应顶点 sag，边缘厚度对应 rA 处
    const prof = [];
    const N = 28;
    // 前表面（x > 0）：从边缘 rA 向中心 r=0.01 走，x(r) = halfInner + (sqrt(Rc^2-r^2) - sqrt(Rc^2-rA^2))
    const base = Math.sqrt(Math.max(1, Rc * Rc - rA * rA));
    for (let i = 0; i <= N; i++) {
      const r = rA - (rA - 0.02) * (i / N);
      const x = halfInner + (Math.sqrt(Rc * Rc - r * r) - base);
      prof.push([r, x]);
    }
    // 后表面（x < 0）：从中心回到边缘
    for (let i = 0; i <= N; i++) {
      const r = 0.02 + (rA - 0.02) * (i / N);
      const x = -(halfInner + (Math.sqrt(Rc * Rc - r * r) - base));
      prof.push([r, x]);
    }
    const g = new THREE.LatheGeometry(prof.map(p => new THREE.Vector2(p[0], p[1])), 72);
    g.rotateZ(-Math.PI / 2);
    g.computeVertexNormals();
    return g;
  };

  K.cylX = function (r, len, seg) {
    const g = new THREE.CylinderGeometry(r, r, len, seg || 40);
    g.rotateZ(-Math.PI / 2);
    return g;
  };
  K.cylY = function (r, len, seg) {
    return new THREE.CylinderGeometry(r, r, len, seg || 32);
  };
  K.cylZ = function (r, len, seg) {
    const g = new THREE.CylinderGeometry(r, r, len, seg || 40);
    g.rotateX(Math.PI / 2);
    return g;
  };

  // ---------------------------------------------------------------------------
  // 贴图工具
  // ---------------------------------------------------------------------------
  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }
  K.makeCanvas = makeCanvas;

  K.canvasTex = function (canvas, srgb) {
    const t = new THREE.CanvasTexture(canvas);
    if (srgb !== false) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };

  K.noiseTex = function (size, base, amp) {
    const c = makeCanvas(size, size), ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    let seed = 1234567;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let i = 0; i < size * size; i++) {
      const v = Math.max(0, Math.min(255, base + (rnd() - 0.5) * 2 * amp));
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  };

  K.brushedTex = function (size) {
    const c = makeCanvas(size, size), ctx = c.getContext('2d');
    ctx.fillStyle = '#8a8a8a'; ctx.fillRect(0, 0, size, size);
    let seed = 98765;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let i = 0; i < 900; i++) {
      const y = rnd() * size;
      const v = 100 + Math.floor(rnd() * 90);
      ctx.strokeStyle = `rgba(${v},${v},${v},0.35)`;
      ctx.lineWidth = 0.6 + rnd() * 1.1;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y + (rnd() - 0.5) * 2); ctx.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  };

  let _glowTexCache = {};
  K.glowTex = function (kind) {
    if (_glowTexCache[kind]) return _glowTexCache[kind];
    const S = 128, c = makeCanvas(S, S), ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    if (kind === 'spot') {
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.18, 'rgba(255,255,255,0.92)');
      g.addColorStop(0.45, 'rgba(255,255,255,0.28)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
    } else if (kind === 'beamStrip') {
      // 水平光带的横向 UV 渐变（u 方向为横向 0..1）
      const g2 = ctx.createLinearGradient(0, 0, S, 0);
      g2.addColorStop(0, 'rgba(255,255,255,0)');
      g2.addColorStop(0.32, 'rgba(255,255,255,0.22)');
      g2.addColorStop(0.5, 'rgba(255,255,255,1)');
      g2.addColorStop(0.68, 'rgba(255,255,255,0.22)');
      g2.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g2; ctx.fillRect(0, 0, S, S);
      _glowTexCache[kind] = K.canvasTex(c, false);
      return _glowTexCache[kind];
    } else {
      // 柔和阴影/柔光
      g.addColorStop(0, 'rgba(255,255,255,0.95)');
      g.addColorStop(0.35, 'rgba(255,255,255,0.65)');
      g.addColorStop(0.7, 'rgba(255,255,255,0.22)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
    }
    ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
    _glowTexCache[kind] = K.canvasTex(c, false);
    return _glowTexCache[kind];
  };

  K.makeLabelSprite = function (text, opts) {
    opts = opts || {};
    const fs = opts.fontSize || 44;
    const padX = opts.padX || 24, padY = opts.padY || 14;
    const font = `${opts.weight || 700} ${fs}px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif`;
    const m = makeCanvas(4, 4).getContext('2d'); m.font = font;
    const tw = m.measureText(text).width;
    const W = Math.ceil(tw + padX * 2 + 8), H = Math.ceil(fs + padY * 2);
    const c = makeCanvas(W, H), ctx = c.getContext('2d');
    if (opts.bg !== 'none') {
      ctx.fillStyle = opts.bg || 'rgba(18,24,32,0.78)';
      const r = H / 2;
      ctx.beginPath();
      ctx.moveTo(r, 2); ctx.lineTo(W - r, 2); ctx.arc(W - r, H / 2, r - 2, -Math.PI / 2, Math.PI / 2);
      ctx.lineTo(r, H - 2); ctx.arc(r, H / 2, r - 2, Math.PI / 2, -Math.PI / 2); ctx.closePath(); ctx.fill();
      if (opts.border) { ctx.strokeStyle = opts.border; ctx.lineWidth = 2.5; ctx.stroke(); }
    }
    ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = opts.color || '#f4f7fb';
    ctx.fillText(text, W / 2, H / 2 + 1);
    const tex = K.canvasTex(c, true);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: opts.depthTest !== false, depthWrite: false });
    const sp = new THREE.Sprite(mat);
    const hMm = opts.heightMm || 14;
    sp.scale.set(hMm * W / H, hMm, 1);
    sp.userData.labelMm = hMm;
    sp.renderOrder = 30;
    return sp;
  };

  K.setLabelText = function (sp, text, opts) {
    if (!sp || sp.userData.text === text) return;
    const old = sp.material.map;
    const fresh = K.makeLabelSprite(text, Object.assign({}, opts || sp.userData.labelOpts || {}));
    sp.material.map = fresh.material.map;
    sp.material.needsUpdate = true;
    sp.scale.copy(fresh.scale);
    if (old) old.dispose();
    fresh.material.dispose();
    sp.userData.text = text;
  };

  // ---------------------------------------------------------------------------
  // PMREM 影棚柔光箱环境贴图（金属与玻璃逼真的核心）
  // ---------------------------------------------------------------------------
  function buildDome(topHex, midHex, botHex) {
    const g = new THREE.SphereGeometry(45, 32, 24);
    const pos = g.attributes.position, col = [];
    const cT = new THREE.Color(topHex), cM = new THREE.Color(midHex), cB = new THREE.Color(botHex), tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const t = pos.getY(i) / 45;
      if (t >= 0) tmp.copy(cM).lerp(cT, Math.pow(t, 0.8));
      else tmp.copy(cM).lerp(cB, Math.min(1, -t * 1.4));
      col.push(tmp.r, tmp.g, tmp.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide }));
  }
  function addSoftbox(scene, w, h, pos, colorHex, gain) {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(colorHex).multiplyScalar(gain == null ? 1 : gain), side: THREE.DoubleSide, toneMapped: false });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.lookAt(0, 0, 0);
    scene.add(m);
    return m;
  }
  K.makeStudioEnv = function (renderer, variant) {
    const envScene = new THREE.Scene();
    if (variant === 'glass') {
      envScene.add(buildDome('#6c7c8e', '#1b232d', '#080b10'));
      addSoftbox(envScene, 4.5, 40, [-25, 8, 18], '#ffffff', 4.2);
      addSoftbox(envScene, 3.2, 36, [26, 6, -14], '#d8ecff', 3.4);
      addSoftbox(envScene, 22, 22, [0, 32, 4], '#fff6e8', 1.8);
      addSoftbox(envScene, 6, 30, [14, 5, 25], '#ffffff', 2.4);
    } else {
      envScene.add(buildDome('#aeb8c4', '#48525e', '#0b0e12'));
      addSoftbox(envScene, 38, 24, [0, 26, 4], '#fff7ec', 3.1);
      addSoftbox(envScene, 5.5, 34, [-23, 9, 16], '#ffffff', 4.4);
      addSoftbox(envScene, 6.5, 32, [24, 7, -13], '#dcebff', 3.5);
      addSoftbox(envScene, 34, 10, [2, -12, 28], '#9aa8b8', 0.85);
    }
    const pmrem = new THREE.PMREMGenerator(renderer);
    const rt = pmrem.fromScene(envScene, 0.022, 0.1, 100);
    envScene.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    pmrem.dispose();
    return rt.texture;
  };

  // ---------------------------------------------------------------------------
  // 工业材质族
  // ---------------------------------------------------------------------------
  K.createMaterials = function (envTex) {
    const std = (color, metalness, roughness, extra) => new THREE.MeshStandardMaterial(Object.assign({
      color, metalness, roughness,
      envMapIntensity: metalness > 0.5 ? 0.85 : 0.38
    }, extra || {}));
    const castBump = K.noiseTex(128, 128, 42);
    castBump.repeat.set(3, 3);
    const brush = K.brushedTex(256);
    brush.repeat.set(6, 1);

    const M = {
      chrome: std('#d8e0ea', 0.97, 0.2, { envMapIntensity: 1.3, roughnessMap: brush }),
      postChrome: std('#e0e6ee', 0.96, 0.18, { envMapIntensity: 1.28 }),
      brightAlu: std('#d3dae2', 0.86, 0.26, { envMapIntensity: 1.05 }),
      satinNickel: std('#b4bcc4', 0.9, 0.32, { envMapIntensity: 0.95 }),
      castIron: std('#4b545f', 0.72, 0.56, { bumpMap: castBump, bumpScale: 0.06, envMapIntensity: 0.72 }),
      bridgeCast: std('#aeb5bd', 0.56, 0.47, { bumpMap: castBump, bumpScale: 0.035, envMapIntensity: 0.85 }),
      bridgeDark: std('#2c323a', 0.45, 0.5, { bumpMap: castBump, bumpScale: 0.04 }),
      collarSatin: std('#c3cbd4', 0.78, 0.3),
      brass: std('#d3a748', 0.92, 0.28, { envMapIntensity: 1.1 }),
      knobBlack: std('#17191d', 0.28, 0.62),
      bakelite: std('#2a201c', 0.18, 0.38, { envMapIntensity: 0.6 }),
      darkSteel: std('#2d323a', 0.78, 0.38),
      rubber: std('#141619', 0.05, 0.92),
      rockerRed: std('#c82424', 0.12, 0.36, { envMapIntensity: 0.5 }),
      ledGreen: new THREE.MeshBasicMaterial({ color: '#3dff88', toneMapped: false }),

      // 反射演示仪专用（按实测参数：底座、板面、板侧面异色、黑金属笔身暗部自发光）
      plinthDark: std('#282c33', 0.0, 0.63, { envMapIntensity: 0.45 }),
      boardFace: std('#ffffff', 0.0, 0.91, { envMapIntensity: 0.32 }),
      boardEdge: std('#656763', 0.0, 0.91, { envMapIntensity: 0.3 }),
      mirrorCoat: std('#78b8a2', 0.86, 0.035, { envMapIntensity: 2.2 }),
      hingeSteel: std('#787d84', 0.62, 0.32, { envMapIntensity: 0.95 }),
      screwSteel: std('#3c4248', 0.6, 0.35, { envMapIntensity: 0.9 }),
      screwSlot: std('#22252a', 0.4, 0.5),
      penBody: std('#34383f', 0.55, 0.42, { emissive: new THREE.Color('#262a30'), emissiveIntensity: 0.28, envMapIntensity: 1.1 }),
      penSilver: std('#c9ced4', 0.92, 0.26, { envMapIntensity: 1.25 }),
      buttonSilver: std('#b4bdc9', 0.88, 0.3, { envMapIntensity: 1.2 }),
      penBezel: std('#45474d', 0.85, 0.32),
      warningYellow: std('#e8c22c', 0.05, 0.65),

      // 第1、2次经典器材材质
      screenFrameMat: std('#c6cac8', 0.58, 0.4),
      nylonMat: std('#eae7de', 0.05, 0.55),
      fHousing: std('#c7c3b8', 0.12, 0.52),
      fBackPanel: std('#2c333b', 0.25, 0.62),
      lensRimBlack: std('#1a1d22', 0.45, 0.36, { envMapIntensity: 0.85 }),
      lensRingSilver: std('#d6dde6', 0.95, 0.2, { envMapIntensity: 1.2 }),
      lensGlass: new THREE.MeshPhysicalMaterial({
        color: '#e6f6f2', metalness: 0.0, roughness: 0.03, transparent: true, opacity: 0.38,
        clearcoat: 1.0, clearcoatRoughness: 0.04, envMapIntensity: 1.6, side: THREE.DoubleSide, depthWrite: false
      }),
      halfGlassPane: new THREE.MeshPhysicalMaterial({
        color: '#cdece1', metalness: 0.12, roughness: 0.05, transparent: true, opacity: 0.27,
        clearcoat: 1.0, clearcoatRoughness: 0.03, envMapIntensity: 1.45, side: THREE.DoubleSide, depthWrite: false
      }),
      halfGlassEdge: new THREE.MeshStandardMaterial({
        color: '#e5f7f0', metalness: 0.05, roughness: 0.35, transparent: true, opacity: 0.82,
        emissive: new THREE.Color('#8fc7b6'), emissiveIntensity: 0.22, depthWrite: false
      }),
      mirrorSurface: std('#e8eef5', 0.96, 0.035, { envMapIntensity: 1.65 }),
      mirrorBack: std('#353b44', 0.4, 0.5),
      waxMat: std('#f0e5cc', 0.02, 0.48, { envMapIntensity: 0.4 }),
      wickMat: std('#26201b', 0.05, 0.95),
      pencilYellow: std('#e5b427', 0.06, 0.45),
      pencilWood: std('#e2c49a', 0.02, 0.72),
      graphite: std('#3a3d42', 0.65, 0.35),
      eraserPink: std('#e59a92', 0.02, 0.8),
      ferrule: std('#c7ccd2', 0.88, 0.28),
      acrylic: new THREE.MeshPhysicalMaterial({
        color: '#e8f4fa', metalness: 0.0, roughness: 0.25, transparent: true, opacity: 0.42,
        clearcoat: 1.0, clearcoatRoughness: 0.1, envMapIntensity: 1.1, depthWrite: false
      })
    };
    M.envTex = envTex;
    return M;
  };

  // ---------------------------------------------------------------------------
  // 网格与组装小工具
  // ---------------------------------------------------------------------------
  K.mesh = function (geo, mat, x, y, z, parent, shadow) {
    const m = new THREE.Mesh(geo, mat);
    if (x != null) m.position.set(x, y || 0, z || 0);
    m.castShadow = false;
    m.receiveShadow = false;
    if (parent) parent.add(m);
    if (shadow) K.attachBlobShadow(m, shadow[0], shadow[1]);
    return m;
  };

  // 给任意物体底部贴一张随高度扩散变淡的软影贴纸（贴纸放在物体的 parent 局部坐标 y=地面局部高度）
  K.attachBlobShadow = function (obj, w, d, groundLocalY, offsetX, offsetZ, baseOpacity) {
    const mat = new THREE.MeshBasicMaterial({
      map: K.glowTex('shadow'), color: '#000000', transparent: true,
      opacity: baseOpacity == null ? 0.45 : baseOpacity, depthWrite: false
    });
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    p.rotation.x = -Math.PI / 2;
    p.position.set(offsetX || 0, groundLocalY != null ? groundLocalY : -obj.position.y + 0.12, offsetZ || 0);
    p.renderOrder = 1;
    obj.parent.add(p);
    obj.userData.shadowSticker = p;
    return p;
  };

  // ---------------------------------------------------------------------------
  // 原创体积光柱（圆柱壳 Shader：视线法线夹角径向衰减 + 两端柔和渐隐）与光斑
  // ---------------------------------------------------------------------------
  let _beamGeoUnit = null;
  K.getBeamUnitGeo = function () {
    if (!_beamGeoUnit) {
      _beamGeoUnit = new THREE.CylinderGeometry(1, 1, 1, 28, 1, true);
      _beamGeoUnit.translate(0, 0.5, 0); // y: 0..1，uv.y 0 在起点
    }
    return _beamGeoUnit;
  };

  K.createBeamMaterial = function (hex, strength, fadeStart) {
    return new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(hex) },
        uStrength: { value: strength == null ? 1.0 : strength },
        uFadeStart: { value: fadeStart == null ? 0.94 : fadeStart }
      },
      vertexShader: [
        'varying vec3 vN;',
        'varying vec3 vV;',
        'varying float vT;',
        'void main(){',
        '  vT = uv.y;',
        '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
        '  vV = -mv.xyz;',
        '  vN = normalize(normalMatrix * normal);',
        '  gl_Position = projectionMatrix * mv;',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform vec3 uColor;',
        'uniform float uStrength;',
        'uniform float uFadeStart;',
        'varying vec3 vN;',
        'varying vec3 vV;',
        'varying float vT;',
        'void main(){',
        '  float ndv = abs(dot(normalize(vN), normalize(vV)));',
        '  float core = pow(ndv, 3.2);',
        '  float halo = pow(ndv, 1.25) * 0.42;',
        '  float endFade = 1.0 - smoothstep(uFadeStart, 1.0, vT);',
        '  float startFade = smoothstep(0.0, 0.015, vT);',
        '  float a = (core * 0.95 + halo) * endFade * startFade * uStrength;',
        '  vec3 col = uColor * (0.7 + 0.85 * core);',
        '  gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));',
        '}'
      ].join('\n'),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide
    });
  };

  K.makeBeam = function (hex, radiusMm, strength) {
    const mat = K.createBeamMaterial(hex, strength, 0.94);
    const m = new THREE.Mesh(K.getBeamUnitGeo(), mat);
    m.frustumCulled = false;
    m.renderOrder = 12;
    m.userData.radiusMm = radiusMm || 3.6;
    m.userData.isBeam = true;
    return m;
  };

  // 把 beam 放到两点之间（a, b 为 Vector3 或 {x,y,z}），opts.endOnSurface 控制末端是否衰减
  K.placeBeam = function (beam, ax, ay, az, bx, by, bz, opts) {
    opts = opts || {};
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    beam.position.set(ax, ay, az);
    if (len < 1e-4) { beam.visible = false; return 0; }
    const ux = dx / len, uy = dy / len, uz = dz / len;
    _tmpDir.set(ux, uy, uz);
    beam.quaternion.setFromUnitVectors(_upVec, _tmpDir);
    const r = opts.radius != null ? opts.radius : beam.userData.radiusMm;
    beam.scale.set(r, len, r);
    beam.material.uniforms.uFadeStart.value = opts.endOnSurface ? 1.08 : (opts.fadeStart != null ? opts.fadeStart : 0.82);
    if (opts.strength != null) beam.material.uniforms.uStrength.value = opts.strength;
    beam.visible = (opts.visible !== false);
    return len;
  };
  const _upVec = new THREE.Vector3(0, 1, 0);
  const _tmpDir = new THREE.Vector3();

  // 光斑：贴面径向渐变光晕面 + 球核/ sprite 辉光
  K.makeSpotOnPlane = function (hex, sizeMm) {
    const g = new THREE.Group();
    const size = sizeMm || 10;
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({
      map: K.glowTex('spot'), color: hex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.95, toneMapped: false
    }));
    const core = new THREE.Mesh(new THREE.PlaneGeometry(size * 0.42, size * 0.42), new THREE.MeshBasicMaterial({
      map: K.glowTex('spot'), color: '#fff3ea', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.95, toneMapped: false
    }));
    core.position.z = 0.03;
    g.add(halo); g.add(core);
    g.userData.halo = halo;
    g.userData.core = core;
    g.userData.baseSize = size;
    g.renderOrder = 14;
    return g;
  };

  K.makeGlowSprite = function (hex, sizeMm, opacity) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: K.glowTex('spot'), color: hex, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, opacity: opacity == null ? 0.8 : opacity, toneMapped: false
    }));
    sp.scale.set(sizeMm, sizeMm, 1);
    sp.renderOrder = 15;
    return sp;
  };

  // 方向箭头锥（沿 +X 方向制作，方便用 quaternion setFromUnitVectors 指向任意方向）
  let _arrowGeo = null;
  K.makeArrowHead = function (hex, scale) {
    if (!_arrowGeo) {
      _arrowGeo = new THREE.ConeGeometry(1, 2.8, 20);
      _arrowGeo.rotateZ(-Math.PI / 2); // 尖朝 +X
      _arrowGeo.translate(1.4, 0, 0);
    }
    const s = scale || 2.4;
    const m = new THREE.Mesh(_arrowGeo, new THREE.MeshBasicMaterial({ color: hex, toneMapped: false }));
    m.scale.set(s, s, s);
    m.renderOrder = 16;
    m.placeAlong = function (x, y, z, dx, dy, dz) {
      const len = Math.hypot(dx, dy, dz) || 1;
      m.position.set(x, y, z);
      _tmpDir.set(dx / len, dy / len, dz / len);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), _tmpDir);
    };
    return m;
  };

  // ---------------------------------------------------------------------------
  // 带阻尼球坐标相机控制器（原创轻量实现：环绕、平移、缩放、触屏双指、平滑飞行）
  // ---------------------------------------------------------------------------
  K.CameraRig = class CameraRig {
    constructor(camera, domElement, opts) {
      opts = opts || {};
      this.camera = camera;
      this.dom = domElement;
      this.target = new THREE.Vector3(opts.tx || 0, opts.ty || 0, opts.tz || 0);
      this.sph = { r: opts.r || 600, phi: opts.phi != null ? opts.phi : 0.62, theta: opts.theta != null ? opts.theta : 0 }; // phi: 极角(0=正上方)
      this.goal = { target: this.target.clone(), r: this.sph.r, phi: this.sph.phi, theta: this.sph.theta };
      this.minR = opts.minR || 60;
      this.maxR = opts.maxR || 6000;
      this.maxPhi = opts.maxPhi != null ? opts.maxPhi : Math.PI * 0.47;
      this.minPhi = opts.minPhi != null ? opts.minPhi : 0.01;
      this.damping = opts.damping || 0.18;
      this.enabled = true;
      this.onUserInteract = null;
      this._drag = null;
      this._pointers = new Map();
      this._pinchDist = 0;
      this._bind();
      this.applyImmediate();
    }

    _bind() {
      const el = this.dom;
      el.style.touchAction = 'none';
      el.addEventListener('contextmenu', e => e.preventDefault());
      el.addEventListener('pointerdown', e => {
        if (!this.enabled) return;
        if (e.target !== el) return;
        this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button });
        el.setPointerCapture(e.pointerId);
        if (this._pointers.size === 1) {
          this._drag = { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.button === 1 || e.shiftKey };
        } else if (this._pointers.size === 2) {
          const pts = Array.from(this._pointers.values());
          this._pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          this._drag = { pan: true, midpoint: true, x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        }
      });
      el.addEventListener('pointermove', e => {
        if (!this._pointers.has(e.pointerId)) return;
        this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button });
        if (!this._drag) return;
        if (this._pointers.size === 2) {
          const pts = Array.from(this._pointers.values());
          const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          if (this._pinchDist > 5 && d > 5) this.zoomBy(this._pinchDist / d);
          this._pinchDist = d;
          const mx = (pts[0].x + pts[1].x) / 2, my = (pts[0].y + pts[1].y) / 2;
          if (this._drag.x != null) this.panBy(mx - this._drag.x, my - this._drag.y);
          this._drag.x = mx; this._drag.y = my;
          return;
        }
        const dx = e.clientX - this._drag.x, dy = e.clientY - this._drag.y;
        this._drag.x = e.clientX; this._drag.y = e.clientY;
        if (this._drag.pan) this.panBy(dx, dy);
        else {
          this.goal.theta -= dx * 0.0055;
          this.goal.phi = K.clamp(this.goal.phi - dy * 0.0055, this.minPhi, this.maxPhi);
        }
        if (this.onUserInteract) this.onUserInteract();
      });
      const up = e => {
        this._pointers.delete(e.pointerId);
        if (this._pointers.size === 0) { this._drag = null; }
        else if (this._pointers.size === 1) {
          const p = Array.from(this._pointers.values())[0];
          this._drag = { x: p.x, y: p.y, pan: false };
        }
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('wheel', e => {
        if (!this.enabled || e.target !== el) return;
        e.preventDefault();
        this.zoomBy(Math.exp(e.deltaY * 0.0011));
        if (this.onUserInteract) this.onUserInteract();
      }, { passive: false });
    }

    zoomBy(f) {
      this.goal.r = K.clamp(this.goal.r * f, this.minR, this.maxR);
    }
    panBy(dxPx, dyPx) {
      const scale = this.goal.r * 0.0012;
      const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 0);
      right.y = 0; right.normalize();
      const fwd = new THREE.Vector3().subVectors(this.target, this.camera.position);
      fwd.y = 0; if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1); fwd.normalize();
      this.goal.target.addScaledVector(right, -dxPx * scale);
      this.goal.target.addScaledVector(fwd, dyPx * scale);
    }
    setView(opts, immediate) {
      if (opts.tx != null) this.goal.target.x = opts.tx;
      if (opts.ty != null) this.goal.target.y = opts.ty;
      if (opts.tz != null) this.goal.target.z = opts.tz;
      if (opts.r != null) this.goal.r = K.clamp(opts.r, this.minR, this.maxR);
      if (opts.phi != null) this.goal.phi = K.clamp(opts.phi, this.minPhi, this.maxPhi);
      if (opts.theta != null) this.goal.theta = opts.theta;
      if (immediate) this.applyImmediate();
    }
    applyImmediate() {
      this.target.copy(this.goal.target);
      this.sph.r = this.goal.r; this.sph.phi = this.goal.phi; this.sph.theta = this.goal.theta;
      this._syncCamera();
    }
    _syncCamera() {
      const s = this.sph, t = this.target;
      const sinP = Math.sin(s.phi);
      this.camera.position.set(
        t.x + s.r * sinP * Math.sin(s.theta),
        t.y + s.r * Math.cos(s.phi),
        t.z + s.r * sinP * Math.cos(s.theta)
      );
      this.camera.lookAt(t);
    }
    update(dt) {
      // 防御兜底：dt 缺失/非法时按一帧 60fps 处理；若历史 NaN 已污染 target 则自动复位，防止整屏三维消失
      if (!Number.isFinite(dt) || dt <= 0) dt = 1 / 60;
      if (!Number.isFinite(this.target.x + this.target.y + this.target.z)) this.target.copy(this.goal.target);
      if (!Number.isFinite(this.sph.r + this.sph.phi + this.sph.theta)) { this.sph.r = this.goal.r; this.sph.phi = this.goal.phi; this.sph.theta = this.goal.theta; }
      const k = 1 - Math.exp(-dt * 60 * this.damping);
      let moved = false;
      this.target.lerp(this.goal.target, k);
      for (const key of ['r', 'phi', 'theta']) {
        const diff = this.goal[key] - this.sph[key];
        if (Math.abs(diff) > 1e-4) { this.sph[key] += diff * k; moved = true; }
      }
      if (this.target.distanceToSquared(this.goal.target) > 1e-4) moved = true;
      this._syncCamera();
      return moved;
    }
  };

  window.OpticsKit = K;
})();
