/*!
 * lab3d-kit-pro.js —— 电学沙盒 3D「Pro 器材库」
 * ============================================================
 * 1:1 真实毫米建模的新一代器材：深灰胶木外壳 + 宝蓝铭牌条 + 橙/黑滚花接线柱 +
 * 金属拉丝/车削细节 + 真玻璃菲涅尔反射。全部原创几何与 Canvas 程序化贴图。
 *
 * 约定（与 lab3d-kit.js 完全一致，页面无需区分）：
 *   · 返回 { group, type, label, spec, bounds:{hw,hd}, termLocal, termIdx, ...api }
 *   · group 局部原点在底面中心（y=0 = 桌面），页面再统一乘 KIT_SCALE
 *   · 每个接线柱的柱帽 mesh 打 userData.termId = 端子名；termLocal 取柱帽中心
 */
import * as THREE from './assets/optics-three.min.js';

// ============================================================
//  基础工具
// ============================================================
const TAU = Math.PI * 2;

export function srgb(tex) {
  if ('colorSpace' in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
  else if ('encoding' in tex && THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
  return tex;
}

export function canvasTex(w, h, draw) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  draw(g, w, h);
  const tex = new THREE.CanvasTexture(cv);
  srgb(tex);
  tex.anisotropy = 8;
  return tex;
}

function rr(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

export function roundedRectShape(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  r = Math.min(r, w / 2 - 0.01, h / 2 - 0.01);
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

/** 圆角板：XY 为正面，厚度沿 Z 居中 */
export function rboxGeo(w, h, d, r = 2, bevel = 0.5) {
  const b = Math.min(bevel, d * 0.24, w * 0.12, h * 0.12);
  const shape = roundedRectShape(Math.max(0.2, w - 2 * b), Math.max(0.2, h - 2 * b), Math.max(0.2, r - b));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.05, d - 2 * b), bevelEnabled: b > 0, bevelThickness: b, bevelSize: b,
    bevelSegments: 2, curveSegments: 6,
  });
  geo.translate(0, 0, -(d - 2 * b) / 2);
  return geo;
}

/** 水平放置的圆角盒（底在 y=0，X 宽 Z 深） */
function baseBox(w, h, d, r, mat, y = 0, z = 0) {
  // rboxGeo(w, d, h)：shape 在 XY 平面铺成 w×d，挤出 h 沿 Z；绕 X 转 −90° 后
  // 挤出方向变成 +Y（高度）、shape 的 Y 变成 −Z（深度），底在 y、中心在 (0,y+h/2,z)
  const m = new THREE.Mesh(rboxGeo(w, d, h, r, Math.min(0.9, h * 0.22)), mat);
  m.rotation.x = -Math.PI / 2;
  m.position.set(0, y + h / 2, z);
  return m;
}

function mesh(parent, geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

function cyl(rt, rb, h, seg = 28, open = false) {
  return new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
}

// ============================================================
//  共享材质（全部带 PMREM 环境反射）
// ============================================================
function glassMaterial(opts) {
  const o = Object.assign({ opacity: 0.06, color: 0xf4f8ff }, opts || {});
  const m = new THREE.MeshPhysicalMaterial({
    color: o.color, roughness: 0.035, metalness: 0, transparent: true, opacity: o.opacity,
    depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.5,
    clearcoat: 1, clearcoatRoughness: 0.02,
  });
  m.userData.proGlass = true;
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = 'varying float vProFres;\n' + sh.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n' +
      '  vProFres = pow(1.0 - clamp(abs(dot(normalize(normalMatrix * objectNormal), normalize(-mvPosition.xyz))), 0.0, 1.0), 3.0);'
    );
    sh.fragmentShader = 'varying float vProFres;\n' + sh.fragmentShader.replace(
      '#include <dithering_fragment>',
      '  gl_FragColor.a = clamp(gl_FragColor.a + vProFres * 0.30, 0.0, 0.78);\n#include <dithering_fragment>'
    );
  };
  m.customProgramCacheKey = () => 'pro-glass-v1';
  return m;
}

const std = (color, roughness, metalness, env) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, envMapIntensity: env == null ? 0.7 : env });

export const PM = {
  bakelite: std(0x202329, 0.56, 0.06, 0.55),
  bakelite2: std(0x2a2e35, 0.5, 0.1, 0.65),
  charcoal: std(0x16181c, 0.62, 0.05, 0.45),
  caseGrey: std(0x363a42, 0.46, 0.16, 0.75),
  caseLight: std(0xd7d8d4, 0.44, 0.08, 0.65),
  panel: std(0x22252b, 0.36, 0.5, 1.0),
  panelLight: std(0x8d949e, 0.32, 0.65, 0.95),
  ceramic: std(0xf2f0e7, 0.22, 0.02, 0.95),
  steel: std(0xc8cfd8, 0.24, 0.92, 1.0),
  chrome: std(0xe8edf2, 0.1, 1.0, 1.15),
  darkSteel: std(0x4a5059, 0.36, 0.82, 0.85),
  brass: std(0xd3a64b, 0.24, 0.95, 1.05),
  copper: std(0xc37437, 0.27, 0.93, 1.0),
  orange: std(0xe95726, 0.4, 0.02, 0.55),
  red: std(0xc62a2a, 0.4, 0.02, 0.55),
  black: std(0x131518, 0.42, 0.05, 0.5),
  blue: std(0x1b389c, 0.46, 0.03, 0.5),
  rubber: std(0x0e1013, 0.86, 0.0, 0.2),
  paper: std(0xf7f4e9, 0.68, 0.0, 0.35),
  glass: glassMaterial({ opacity: 0.06 }),
  glassBulb: glassMaterial({ opacity: 0.04, color: 0xf2f7ff }),
  glassThick: glassMaterial({ opacity: 0.10, color: 0xdfeefa }),
};

// ============================================================
//  接触阴影（径向渐变暗斑）
// ============================================================
let _shadowTex = null;
function shadowTex() {
  if (_shadowTex) return _shadowTex;
  _shadowTex = canvasTex(256, 256, (g) => {
    const rg = g.createRadialGradient(128, 128, 10, 128, 128, 126);
    rg.addColorStop(0, 'rgba(0,0,0,.62)');
    rg.addColorStop(0.48, 'rgba(0,0,0,.3)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg; g.fillRect(0, 0, 256, 256);
  });
  return _shadowTex;
}
function makeShadow(w, d) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w, d),
    new THREE.MeshBasicMaterial({ map: shadowTex(), transparent: true, opacity: 0.62, depthWrite: false, toneMapped: false })
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.35;
  m.renderOrder = 1;
  m.userData.role = 'shadow';
  m.raycast = () => {};
  return m;
}

// ============================================================
//  滚花旋钮帽 / 接线柱
// ============================================================
const GEO_CACHE = {};
function knurlCapGeo(r, h, ribs = 20) {
  const key = 'kc' + r + '_' + h + '_' + ribs;
  if (GEO_CACHE[key]) return GEO_CACHE[key];
  const geo = new THREE.CylinderGeometry(r * 0.93, r, h, ribs * 2, 1, false);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), y = p.getY(i);
    const rad = Math.hypot(x, z);
    if (rad < r * 0.6) continue;
    if (Math.abs(Math.abs(y) - h / 2) < 1e-4) continue;
    const a = Math.atan2(z, x);
    const k = 1 + 0.05 * Math.cos(a * ribs);
    p.setXYZ(i, x * k, y, z * k);
  }
  geo.computeVertexNormals();
  GEO_CACHE[key] = geo;
  return geo;
}

function capMesh(mat, r = 5.4, h = 9, ribs = 20) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(knurlCapGeo(r, h, ribs), mat);
  g.add(body);
  // 顶面凹孔
  const hole = new THREE.Mesh(cyl(r * 0.34, r * 0.34, 0.6, 16), PM.charcoal);
  hole.position.y = h / 2 + 0.05;
  g.add(hole);
  return { g, body };
}

/**
 * 竖直接线柱：铜螺杆 + 六角螺母 + 滚花塑料帽（柱帽中心 = 导线锚点）
 */
function vPost(parent, x, z, yBase, colorMat, term, opts) {
  const o = Object.assign({ studR: 2.3, studH: 11, capR: 5.4, capH: 9, nut: true }, opts || {});
  const grp = new THREE.Group();
  grp.position.set(x, yBase, z);
  parent.add(grp);
  const stud = mesh(grp, cyl(o.studR, o.studR, o.studH, 18), PM.brass, 0, o.studH / 2, 0);
  stud.userData.termId = term;
  if (o.nut) {
    const nut = mesh(grp, cyl(4.1, 4.1, 2.6, 6), PM.brass, 0, 3.2, 0);
    nut.userData.termId = term;
  }
  const capY = o.studH + o.capH / 2 - 1.2;
  const cm = capMesh(colorMat, o.capR, o.capH);
  cm.g.position.set(0, capY, 0);
  cm.body.userData.termId = term;
  grp.add(cm.g);
  return { grp, anchor: new THREE.Vector3(x, yBase + capY, z), cap: cm.body };
}

/** 水平接线柱：轴线朝 axisDir（'+x' / '-x' / '+z'） */
function hPost(parent, x, y, z, colorMat, term, dir, opts) {
  const o = Object.assign({ studR: 2.2, studL: 10, capR: 5.4, capH: 9 }, opts || {});
  const grp = new THREE.Group();
  grp.position.set(x, y, z);
  parent.add(grp);
  const rotZ = dir === '+x' ? -Math.PI / 2 : dir === '-x' ? Math.PI / 2 : 0;
  const rotX = dir === '+z' ? Math.PI / 2 : 0;
  grp.rotation.set(rotX, 0, rotZ);
  const stud = mesh(grp, cyl(o.studR, o.studR, o.studL, 18), PM.brass, 0, o.studL / 2, 0);
  stud.userData.termId = term;
  const nut = mesh(grp, cyl(4.0, 4.0, 2.4, 6), PM.brass, 0, 3.0, 0);
  nut.userData.termId = term;
  const capY = o.studL + o.capH / 2 - 1.2;
  const cm = capMesh(colorMat, o.capR, o.capH);
  cm.g.position.set(0, capY, 0);
  cm.body.userData.termId = term;
  grp.add(cm.g);
  // 计算世界方向（仅用于本器材局部坐标）
  const off = new THREE.Vector3(0, capY, 0).applyEuler(grp.rotation);
  return { grp, anchor: new THREE.Vector3(x + off.x, y + off.y, z + off.z), cap: cm.body };
}

function crossScrew(parent, x, y, z, r = 2.6, mat = PM.steel, axis = 'y') {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  if (axis === 'z') g.rotation.x = Math.PI / 2;
  parent.add(g);
  mesh(g, cyl(r, r * 0.96, r * 0.55, 20), mat, 0, r * 0.28, 0);
  const slot = new THREE.Mesh(new THREE.BoxGeometry(r * 1.25, r * 0.16, r * 1.25), PM.charcoal);
  slot.position.y = r * 0.56; g.add(slot);
  const slot2 = new THREE.Mesh(new THREE.BoxGeometry(r * 0.16, r * 0.16, r * 1.25), PM.charcoal);
  slot2.position.y = r * 0.57; g.add(slot2);
  return g;
}

// ============================================================
//  1. 滑动变阻器（170 匝细绕线 + 黑弯板支架 + 冲压黄铜滑片）
// ============================================================
export function buildRheostatPro(opts) {
  opts = opts || {};
  const W = 200, H = 88, D = 66;
  const TUBE_R = 12.6, TUBE_L = 104, WIND_R = 13.25, TURNS = 170;
  const TUBE_Y = 38, ROD_Y = 66, BRACK_X = 62, ROD_HALF = 68;
  const SLIDE_MIN = -44, SLIDE_MAX = 44;
  const outer = new THREE.Group();
  const shadow = makeShadow(238, 112); outer.add(shadow);

  // —— 瓷管（白釉 + 金属箍）——
  const tube = mesh(outer, cyl(TUBE_R, TUBE_R, TUBE_L, 40), PM.ceramic, 0, TUBE_Y, 0);
  tube.rotation.z = Math.PI / 2;
  [-1, 1].forEach((sx) => {
    const fer = mesh(outer, cyl(TUBE_R + 1.2, TUBE_R + 1.2, 5.5, 32), PM.steel, sx * (TUBE_L / 2 + 1.5), TUBE_Y, 0);
    fer.rotation.z = Math.PI / 2;
    const dome = mesh(outer, new THREE.SphereGeometry(TUBE_R, 24, 14), PM.ceramic, sx * (TUBE_L / 2 + 3.2), TUBE_Y, 0);
    dome.scale.set(0.38, 1, 1);
  });

  // —— 电阻丝：170 匝连续螺旋，带顶点色区分接入段 ——
  class Helix extends THREE.Curve {
    getPoint(t, target = new THREE.Vector3()) {
      const a = t * TURNS * TAU;
      return target.set(-48 + 96 * t, WIND_R * Math.cos(a), WIND_R * Math.sin(a));
    }
  }
  const wireGeo = new THREE.TubeGeometry(new Helix(), TURNS * 9, 0.34, 6, false);
  const wireMat = new THREE.MeshStandardMaterial({
    vertexColors: true, metalness: 0.82, roughness: 0.33, envMapIntensity: 1.05,
  });
  const wireMesh = new THREE.Mesh(wireGeo, wireMat);
  wireMesh.position.set(0, TUBE_Y, 0);
  outer.add(wireMesh);
  const posAttr = wireGeo.attributes.position;
  const colAttr = new THREE.BufferAttribute(new Float32Array(posAttr.count * 3), 3);
  wireGeo.setAttribute('color', colAttr);
  const C_ON = new THREE.Color(0xe2904a), C_OFF = new THREE.Color(0x8a8f98);
  let curSlide = 0.5, activeSide = 'A';
  function paintWire(s) {
    const a = posAttr.array, c = colAttr.array;
    for (let i = 0; i < posAttr.count; i++) {
      const u = Math.max(0, Math.min(1, (a[i * 3] + 48) / 96));
      let on = activeSide === 'AB' ? true : activeSide === 'B' ? u >= s - 0.008 : u <= s + 0.008;
      const col = on ? C_ON : C_OFF;
      c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b;
    }
    colAttr.needsUpdate = true;
  }

  // —— 黑色弯板支架（带加强筋、安装孔、橡胶脚）——
  function makeBracket(sx) {
    const grp = new THREE.Group();
    grp.position.set(sx * BRACK_X, 0, 0);
    outer.add(grp);
    // 竖直侧板：Shape 画在 (z,y) 平面（x_shape 取 −z），挤出 4mm 沿 X
    const sh = roundedRectShape(22, 74, 5);
    const h1 = new THREE.Path(); h1.absarc(0, -18, 4.4, 0, TAU, true); sh.holes.push(h1);
    const h2 = new THREE.Path(); h2.absarc(0, 24, 4.6, 0, TAU, true); sh.holes.push(h2);
    const pg = new THREE.ExtrudeGeometry(sh, { depth: 4, bevelEnabled: true, bevelThickness: 0.5, bevelSize: 0.5, bevelSegments: 1, curveSegments: 12 });
    pg.translate(0, 0, -2);
    pg.rotateY(Math.PI / 2);          // 挤出方向 → X，shape 的 x → −Z
    const plate = new THREE.Mesh(pg, PM.charcoal);
    plate.position.y = 2 + 37;        // 侧板 y = 2 … 76（管心 38、杆 66 都在内）
    grp.add(plate);
    // 水平弯脚（底面，沿 +Z 伸出 34mm 放接线柱）
    const foot = new THREE.Mesh(rboxGeo(18, 34, 4, 3, 0.5), PM.charcoal);
    foot.rotation.x = -Math.PI / 2;
    foot.position.set(0, 2, 7);       // 覆盖 z = −10 … +24
    grp.add(foot);
    // 三角加强筋（前后各一）
    [-1, 1].forEach((sz) => {
      const tri = new THREE.Shape();
      tri.moveTo(0, 0); tri.lineTo(18, 0); tri.lineTo(0, 22); tri.closePath();
      const tg = new THREE.ExtrudeGeometry(tri, { depth: 2.4, bevelEnabled: false });
      tg.translate(0, 0, -1.2);
      const rib = new THREE.Mesh(tg, PM.charcoal);
      rib.rotation.y = -Math.PI / 2;
      rib.position.set(2, 3, sz > 0 ? 8 : -8);
      if (sz > 0) rib.scale.z = -1;
      grp.add(rib);
    });
    // 橡胶脚
    [-1, 1].forEach((sz) => {
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 5, 3.2, 16), PM.rubber);
      pad.position.set(0, -0.6, 7 + sz * 10); grp.add(pad);
    });
    return grp;
  }
  makeBracket(-1); makeBracket(1);

  // —— 顶部亮铬滑杆 ——
  let termC = null, termD = null;
  const rod = mesh(outer, cyl(2.1, 2.1, ROD_HALF * 2, 24), PM.chrome, 0, ROD_Y, 0);
  rod.rotation.z = Math.PI / 2;
  [-1, 1].forEach((sx) => {
    const collar = mesh(outer, cyl(3.8, 3.8, 4, 20), PM.darkSteel, sx * (BRACK_X - 3), ROD_Y, 0);
    collar.rotation.z = Math.PI / 2;
    // 上排端子 C / D：橙色帽沿 ±X 水平伸出
    const hp = hPost(outer, sx * (BRACK_X + 3.5), ROD_Y, 0, PM.orange, sx < 0 ? 'C' : 'D', sx < 0 ? '-x' : '+x', { capR: 5.6, capH: 9.5 });
    if (sx < 0) termC = hp.anchor; else termD = hp.anchor;
  });

  // —— 下排端子 A / B：黑色帽，竖直立在两侧支架前脚上 ——
  const postA = vPost(outer, -BRACK_X, 17, 4, PM.black, 'A', { capR: 5.4, capH: 9 });
  const postB = vPost(outer, BRACK_X, 17, 4, PM.black, 'B', { capR: 5.4, capH: 9 });
  // 下端子到绕线端头的短引线（贴在支架内侧）
  [-1, 1].forEach((sx) => {
    const lead = mesh(outer, new THREE.BoxGeometry(2.4, 3.2, 26), PM.brass, sx * 47, TUBE_Y - 9, 8);
    lead.rotation.x = -0.62;
  });

  // —— 滑片组件（滑块 + 蓝底铭牌 + 弯曲黄铜弹片 + 触点）——
  const slider = new THREE.Group();
  outer.add(slider);
  const block = mesh(slider, rboxGeo(24, 9.5, 16, 3, 0.8), PM.caseGrey, 0, ROD_Y + 5.2, 0);
  block.rotation.x = -Math.PI / 2;
  // 顶部蓝底 20Ω 2A 标签
  const tagTex = canvasTex(512, 160, (g, w, h) => {
    g.fillStyle = '#1e3fa8'; rr(g, 0, 0, w, h, 22); g.fill();
    g.strokeStyle = '#f2f5ff'; g.lineWidth = 10; rr(g, 9, 9, w - 18, h - 18, 16); g.stroke();
    g.fillStyle = '#fff'; g.font = '800 92px Arial, "PingFang SC", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('20Ω  2A', w / 2, h / 2 + 5);
  });
  const tagMat = new THREE.MeshStandardMaterial({ map: tagTex, roughness: 0.55, metalness: 0.02, envMapIntensity: 0.35 });
  const tag = new THREE.Mesh(new THREE.PlaneGeometry(21, 6.6), tagMat);
  tag.position.set(0, ROD_Y + 4.8, 8.15); slider.add(tag);
  // 滑杆套筒
  const sleeve = mesh(slider, cyl(3.9, 3.9, 12, 20), PM.darkSteel, 0, ROD_Y, 0);
  sleeve.rotation.z = Math.PI / 2;
  // 竖臂（从滑块伸到管顶）
  const arm = mesh(slider, rboxGeo(6.2, TUBE_Y + 8 - (ROD_Y - 4), 3.2, 1.6, 0.4), PM.steel, 0, (ROD_Y - 4 + TUBE_Y + 8) / 2, 0);
  // 弯曲黄铜弹片（贴合瓷管前上表面）
  const leafCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, TUBE_Y + 12, 4),
    new THREE.Vector3(0, TUBE_Y + 8.5, WIND_R + 5),
    new THREE.Vector3(0, TUBE_Y + 3.5, WIND_R + 4.2),
    new THREE.Vector3(0, TUBE_Y - 1.2, WIND_R + 0.8),
  ]);
  const leaf = mesh(slider, new THREE.TubeGeometry(leafCurve, 24, 1.35, 8, false), PM.brass, 0, 0, 0);
  leaf.scale.set(1.6, 1, 1);
  // 触点（压在小凹坑处）
  const shoe = mesh(slider, new THREE.SphereGeometry(2.1, 14, 10), PM.brass, 0, TUBE_Y - 1.6, WIND_R + 0.5);
  shoe.scale.set(1.4, 0.8, 0.9);
  // 侧面紧固螺丝
  crossScrew(slider, 11.5, ROD_Y + 4.5, 2.5, 2.1, PM.brass, 'x');

  function slideX(s) { return SLIDE_MIN + (SLIDE_MAX - SLIDE_MIN) * s; }
  function setSlide(s) {
    curSlide = Math.max(0, Math.min(1, s));
    slider.position.x = slideX(curSlide);
    paintWire(curSlide);
  }
  function setActiveSide(side) {
    const v = (side === 'A' || side === 'B' || side === 'AB') ? side : 'A';
    if (v === activeSide) return;
    activeSide = v; paintWire(curSlide);
  }
  paintWire(0.5);
  const bounds = { hw: 104, hd: 36 };
  const termLocal = { A: postA.anchor.clone(), B: postB.anchor.clone(), C: termC.clone(), D: termD.clone() };
  const api = {
    group: outer, shadow, type: 'rheostat', label: '滑动变阻器', spec: '20 Ω　2 A',
    bounds, topY: 92, slider, slideX, termLocal,
    termIdx: { A: 0, B: 1, C: 2, D: 3 },
    localToWorld: (v) => outer.localToWorld(v.clone()),
    worldToLocal: (v) => outer.worldToLocal(v.clone()),
    setSlide, setActiveSide, getActiveSide: () => activeSide, getSlide: () => curSlide,
    previewR: (Rmax) => Rmax * (activeSide === 'B' ? 1 - curSlide : curSlide),
    setPrint(R, Imax) {
      // 供参数面板调用：重印滑片标签
    },
  };
  setSlide(opts.slide == null ? 0.5 : opts.slide);
  return api;
}

// ============================================================
//  2. 电表三件套：电流表 J0407 / 电压表 J0408 / 灵敏电流计 J0409
// ============================================================
const METER_DIM = { W: 124, BASE_H: 20, D: 96, BODY_H: 106 };
const ZERO_OFF = 0.045;

function drawDialCanvas(kind) {
  const W = 1024, H = 720;
  return canvasTex(W, H, (g) => {
    // 米白表盘纸
    g.fillStyle = '#f7f5ec'; g.fillRect(0, 0, W, H);
    const grd = g.createLinearGradient(0, 0, 0, H);
    grd.addColorStop(0, 'rgba(255,255,255,.55)'); grd.addColorStop(1, 'rgba(190,185,170,.16)');
    g.fillStyle = grd; g.fillRect(0, 0, W, H);
    // 外框细线
    g.strokeStyle = '#24262a'; g.lineWidth = 8; g.strokeRect(10, 10, W - 20, H - 20);

    const isG = kind === 'galvanometer';
    const isA = kind === 'ammeter';
    const pivotX = 512, pivotY = 626;
    const R = 566;
    // 刻度弧起止（屏幕坐标：+Y 向下；左为负角）
    // 指针角度（相对竖直向上）：zero + sweep*f。屏幕 x = pivotX + R*sin(theta), y = pivotY - R*cos(theta)
    const deg = (d) => d * Math.PI / 180;
    const thetaAt = (f) => {
      if (isG) return deg(41.5 * f);                    // f: -1..+1
      return deg(-20.75 + 62.25 * f);                   // f: 0..1
    };
    const pt = (theta, r) => [pivotX + r * Math.sin(theta), pivotY - r * Math.cos(theta)];

    // 弧形刻度线
    function arc(r, w, color, a0, a1) {
      g.beginPath();
      for (let i = 0; i <= 80; i++) {
        const th = a0 + (a1 - a0) * i / 80;
        const [x, y] = pt(th, r);
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.strokeStyle = color; g.lineWidth = w; g.stroke();
    }
    const a0 = isG ? thetaAt(-1) : thetaAt(0), a1 = isG ? thetaAt(1) : thetaAt(1);
    arc(R, 5, '#1e2024', a0, a1);
    arc(R - 42, 3, '#1e2024', a0, a1); // 镜面刻度弧

    // 刻度与数字
    g.textAlign = 'center'; g.textBaseline = 'middle';
    if (isG) {
      // 中心零位：-30..+30，每 2 格一小刻度
      for (let i = -30; i <= 30; i++) {
        const f = i / 30, th = thetaAt(f);
        const major = i % 10 === 0, mid = i % 5 === 0;
        const len = major ? 34 : mid ? 22 : 13;
        const [x1, y1] = pt(th, R), [x2, y2] = pt(th, R - len);
        g.strokeStyle = '#1b1d21'; g.lineWidth = major ? 5 : 3;
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
        if (major) {
          const [tx, ty] = pt(th, R + 42);
          g.fillStyle = '#14161a'; g.font = '700 46px Arial, sans-serif';
          g.fillText(i === 0 ? '0' : (i > 0 ? '+' + i : String(i)), tx, ty);
        }
      }
    } else {
      const nDiv = 30; // 30 小格
      for (let i = 0; i <= nDiv; i++) {
        const f = i / nDiv, th = thetaAt(f);
        const major = i % 10 === 0, mid = i % 5 === 0;
        const len = major ? 36 : mid ? 24 : 14;
        const [x1, y1] = pt(th, R), [x2, y2] = pt(th, R - len);
        g.strokeStyle = '#1b1d21'; g.lineWidth = major ? 5 : 3;
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
        if (major) {
          const outer = isA ? (i / 10) : (i / 10) * 5;   // A: 0..3 ; V: 0..15
          const [tx, ty] = pt(th, R + 46);
          g.fillStyle = '#14161a'; g.font = '700 46px Arial, sans-serif';
          g.fillText(String(outer), tx, ty);
          const inner = isA ? (i / 10) * 0.2 : (i / 10); // A: 0..0.6 ; V: 0..3
          const [ix, iy] = pt(th, R - 86);
          g.fillStyle = '#2c3038'; g.font = '700 34px Arial, sans-serif';
          g.fillText(String(+inner.toFixed(1)), ix, iy);
        }
      }
    }

    // 大符号 A / V / G
    g.fillStyle = '#14161a';
    g.font = '800 118px Georgia, "Times New Roman", serif';
    g.fillText(isG ? 'G' : isA ? 'A' : 'V', 512, isG ? 330 : 352);
    // 型号与小字
    g.font = '700 30px Arial, sans-serif'; g.fillStyle = '#2c3038';
    g.textAlign = 'left';
    g.fillText(isG ? 'J0409' : isA ? 'J0407' : 'J0408', 78, 620);
    g.fillText('BIN-LAB', 78, 658);
    g.font = '600 26px Arial, sans-serif';
    g.fillText(isG ? '±30 mA' : isA ? '0.6A / 3A' : '3V / 15V', 78, 694);
    g.textAlign = 'right';
    g.fillText('0.5 级', 946, 620);
    g.fillText('GB/T 7676', 946, 656);

    // 下方机芯观察窗（印刷金属质感：线圈、磁靴、游丝、宝石）
    const wx = 512, wy = 512;
    g.save();
    g.beginPath(); g.arc(wx, wy, 74, 0, TAU); g.clip();
    g.fillStyle = '#2a2d33'; g.fillRect(wx - 80, wy - 80, 160, 160);
    const mg = g.createLinearGradient(wx - 70, wy - 70, wx + 70, wy + 70);
    mg.addColorStop(0, '#8d949d'); mg.addColorStop(0.5, '#4a4f57'); mg.addColorStop(1, '#23262b');
    g.fillStyle = mg; g.fillRect(wx - 54, wy - 58, 108, 116);
    g.fillStyle = '#1a1c20'; rr(g, wx - 40, wy - 42, 80, 84, 10); g.fill();
    g.fillStyle = '#b88a3e'; g.beginPath(); g.arc(wx, wy, 24, 0, TAU); g.fill();
    g.fillStyle = '#e2b86a'; g.beginPath(); g.arc(wx, wy, 15, 0, TAU); g.fill();
    g.fillStyle = '#8f1f1f'; g.beginPath(); g.arc(wx, wy, 6, 0, TAU); g.fill();
    g.strokeStyle = '#d7b46a'; g.lineWidth = 3;
    for (let k = 0; k < 3; k++) { g.beginPath(); g.arc(wx, wy, 28 + k * 4, k, k + 4.6); g.stroke(); }
    g.fillStyle = '#c8ced6'; g.beginPath(); g.arc(wx - 46, wy - 44, 4, 0, TAU); g.fill(); g.beginPath(); g.arc(wx + 46, wy - 44, 4, 0, TAU); g.fill();
    g.restore();
    // 观察窗金属压圈
    g.strokeStyle = '#aeb4bc'; g.lineWidth = 8; g.beginPath(); g.arc(wx, wy, 76, 0, TAU); g.stroke();
    g.strokeStyle = '#3c4046'; g.lineWidth = 3; g.beginPath(); g.arc(wx, wy, 82, 0, TAU); g.stroke();

    // 调零螺丝位置（左下）
    g.fillStyle = '#3b3f46'; g.beginPath(); g.arc(236, 640, 20, 0, TAU); g.fill();
    g.strokeStyle = '#9aa1aa'; g.lineWidth = 4; g.beginPath(); g.arc(236, 640, 15, 0, TAU); g.stroke();
    g.strokeStyle = '#202328'; g.lineWidth = 5; g.beginPath(); g.moveTo(224, 640); g.lineTo(248, 640); g.stroke();
  });
}

function buildMeterPro(kindOpt) {
  const kind = typeof kindOpt === 'string' ? kindOpt : (kindOpt && kindOpt.kind) || 'ammeter';
  const isG = kind === 'galvanometer';
  const isA = kind === 'ammeter';
  const D = METER_DIM;
  const outer = new THREE.Group();
  const shadow = makeShadow(176, 148); outer.add(shadow);

  // —— 底座（深灰胶木圆角）——
  outer.add(baseBox(D.W, D.BASE_H, D.D, 8, PM.caseGrey, 0, 3));

  // —— 斜面机身（侧视轮廓挤出）——
  {
    const prof = new THREE.Shape();
    // 形状坐标 x = −z_world（挤出后 rotateY(+90°) 会翻回 +z），y = y_world
    // 机身占 z = −45 … +20，前缘留出 z=+20…+51 的底座平台放蓝铭牌条与接线柱
    const pts = [[45, 20], [-20, 20], [-4, 104], [36, 104], [45, 86]];
    prof.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) prof.lineTo(pts[i][0], pts[i][1]);
    prof.closePath();
    const geo = new THREE.ExtrudeGeometry(prof, { depth: 118, bevelEnabled: true, bevelThickness: 1.2, bevelSize: 1.2, bevelSegments: 2, curveSegments: 8 });
    geo.translate(0, 0, -59);
    geo.rotateY(Math.PI / 2);
    const body = new THREE.Mesh(geo, PM.caseGrey);
    outer.add(body);
  }

  // —— 表盘（倾斜面）——
  const slopeTilt = Math.atan2(16, 76);          // 从竖直向后倾
  const dialGrp = new THREE.Group();
  dialGrp.position.set(0, 66, 12.6);
  dialGrp.rotation.x = -slopeTilt;
  outer.add(dialGrp);

  // 表盘外框（压圈）
  const frame = new THREE.Mesh(rboxGeo(110, 78, 4.6, 5, 0.8), PM.charcoal);
  frame.position.z = -0.8; dialGrp.add(frame);

  const dialTex = drawDialCanvas(kind);
  const dialMat = new THREE.MeshStandardMaterial({
    map: dialTex, roughness: 0.74, metalness: 0.0, envMapIntensity: 0.28,
    emissive: 0xffffff, emissiveMap: dialTex, emissiveIntensity: 0.16,
  });
  const dial = new THREE.Mesh(new THREE.PlaneGeometry(102, 71.5), dialMat);
  dial.position.z = 1.55;
  dial.userData.role = 'face';
  dialGrp.add(dial);

  // 玻璃罩（菲涅尔）+ 细压边
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(106, 75.5), PM.glass);
  glass.position.z = 3.2; glass.renderOrder = 3; glass.raycast = () => {};
  dialGrp.add(glass);
  const rim = new THREE.Mesh(rboxGeo(108, 77.5, 2.2, 5, 0.5), PM.black);
  rim.position.z = 2.2; rim.raycast = () => {};
  // 用四边框代替实心板，避免遮住表盘
  rim.visible = false; dialGrp.add(rim);
  [[0, 37.8, 108, 3], [0, -37.8, 108, 3], [-52.5, 0, 3, 78], [52.5, 0, 3, 78]].forEach(([x, y, w, h]) => {
    const bar = new THREE.Mesh(rboxGeo(w, h, 2.6, 1.2, 0.4), PM.charcoal);
    bar.position.set(x, y, 2.4); dialGrp.add(bar);
  });
  // 四角小螺钉
  [[-49, 33.5], [49, 33.5], [-49, -33.5], [49, -33.5]].forEach(([x, y]) => {
    const sc = new THREE.Group(); sc.position.set(x, y, 2.6); dialGrp.add(sc);
    const h = new THREE.Mesh(cyl(1.7, 1.7, 0.8, 14), PM.steel); h.rotation.x = Math.PI / 2; sc.add(h);
    const sl = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.35, 0.2), PM.charcoal); sl.position.z = 0.55; sc.add(sl);
  });

  // —— 指针（真实 3D 绕轴旋转）——
  // 表盘坐标系：画布 1024x720 → 104? 实际贴图 102x71.5mm
  const pxToMmX = 102 / 1024, pxToMmY = 71.5 / 720;
  const pivotLocalX = (512 - 512) * pxToMmX;
  const pivotLocalY = (360 - 626) * pxToMmY;     // 画布 y 向下 → 平面 y 向上
  const needleLen = 566 * pxToMmX * 0.985;        // ≈ 55.5 mm
  const needlePivot = new THREE.Group();
  needlePivot.position.set(pivotLocalX, pivotLocalY, 2.35);
  dialGrp.add(needlePivot);
  {
    // 细长红指针（上尖下宽）+ 尾部配重
    const s = new THREE.Shape();
    s.moveTo(-0.9, -4); s.lineTo(0.9, -4); s.lineTo(0.28, needleLen); s.lineTo(0, needleLen + 1.2); s.lineTo(-0.28, needleLen); s.closePath();
    const ng = new THREE.ExtrudeGeometry(s, { depth: 0.55, bevelEnabled: false });
    const nm = new THREE.MeshStandardMaterial({ color: 0xc4271f, roughness: 0.45, metalness: 0.15, emissive: 0x3a0503, emissiveIntensity: 0.5 });
    const nmesh = new THREE.Mesh(ng, nm); nmesh.position.z = -0.27; needlePivot.add(nmesh);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(1.6, 7, 0.6), PM.darkSteel);
    tail.position.y = -6.5; needlePivot.add(tail);
    const hub = new THREE.Mesh(cyl(1.7, 1.7, 1.6, 16), PM.brass);
    hub.rotation.x = Math.PI / 2; hub.position.z = 0.3; needlePivot.add(hub);
  }
  // 限位柱（左右各一）
  [-1, 1].forEach((sx) => {
    const pin = new THREE.Mesh(cyl(0.55, 0.55, 4.5, 10), PM.steel);
    const ang = sx * (isG ? 44 : (sx < 0 ? 23 : 44)) * Math.PI / 180;
    const rr0 = needleLen * 0.82;
    pin.position.set(Math.sin(ang) * rr0, Math.cos(ang) * rr0, 2.1);
    pin.rotation.x = Math.PI / 2; pin.raycast = () => {};
    dialGrp.add(pin);
  });

  // 调零旋钮（3D 小滚花螺丝，可点）
  const zeroKnob = new THREE.Group();
  zeroKnob.position.set((236 - 512) * pxToMmX, (360 - 640) * pxToMmY, 3.2);
  zeroKnob.userData.role = 'zeroKnob';
  dialGrp.add(zeroKnob);
  {
    const knob = new THREE.Mesh(knurlCapGeo(3.6, 2.4, 16), PM.steel);
    knob.rotation.x = Math.PI / 2; knob.userData.role = 'zeroKnob'; zeroKnob.add(knob);
    const face = new THREE.Mesh(cyl(2.6, 2.6, 0.5, 20), PM.panelLight);
    face.rotation.x = Math.PI / 2; face.position.z = 1.3; face.userData.role = 'zeroKnob'; zeroKnob.add(face);
    const slot = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.65, 0.5), PM.charcoal);
    slot.position.z = 1.65; slot.userData.role = 'zeroKnob'; zeroKnob.add(slot);
  }

  // —— 前缘蓝底铭牌条 + 三只接线柱 ——
  const stripTex = canvasTex(768, 176, (g, w, h) => {
    g.fillStyle = '#1d3ea6'; rr(g, 0, 0, w, h, 26); g.fill();
    g.strokeStyle = '#eef3ff'; g.lineWidth = 9; rr(g, 8, 8, w - 16, h - 16, 20); g.stroke();
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    if (isG) {
      g.font = '800 78px Arial, sans-serif';
      g.fillText('−', w * 0.18, h / 2 + 4); g.fillText('+', w * 0.82, h / 2 + 4);
      g.font = '700 40px Arial, sans-serif';
      g.fillText('G0', w * 0.45, h / 2 - 28); g.fillText('G1', w * 0.45, h / 2 + 26);
    } else {
      g.font = '800 74px Arial, sans-serif';
      g.fillText('−', w * 0.16, h / 2 + 4);
      g.fillText(isA ? '0.6A' : '3V', w * 0.47, h / 2 + 4);
      g.fillText(isA ? '3A' : '15V', w * 0.79, h / 2 + 4);
    }
  });
  const stripMat = new THREE.MeshStandardMaterial({ map: stripTex, roughness: 0.52, metalness: 0.03, envMapIntensity: 0.4 });
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(112, 25.6), stripMat);
  strip.rotation.x = -Math.PI / 2; strip.position.set(0, 20.25, 35.5); outer.add(strip);

  let termLocal, termIdx;
  if (isG) {
    const pMinus = vPost(outer, -37, 35.5, 20, PM.black, '-', { capR: 5.4, capH: 9 });
    const pPlus = vPost(outer, 37, 35.5, 20, PM.orange, '+', { capR: 5.4, capH: 9 });
    termLocal = { '-': pMinus.anchor.clone(), '+': pPlus.anchor.clone() };
    termIdx = { '-': 0, '+': 1 };
  } else {
    const pMinus = vPost(outer, -36, 35.5, 20, PM.black, '-', { capR: 5.4, capH: 9 });
    const pLo = vPost(outer, 0, 35.5, 20, PM.orange, isA ? '0.6' : '3', { capR: 5.4, capH: 9 });
    const pHi = vPost(outer, 36, 35.5, 20, PM.orange, isA ? '3' : '15', { capR: 5.4, capH: 9 });
    termLocal = { '-': pMinus.anchor.clone(), [isA ? '0.6' : '3']: pLo.anchor.clone(), [isA ? '3' : '15']: pHi.anchor.clone() };
    termIdx = isA ? { '-': 0, '0.6': 1, '3': 2 } : { '-': 0, '3': 1, '15': 2 };
  }

  // —— 指针动力学 & API ——
  let range = isG ? 0.03 : (isA ? 0.6 : 3);
  let zeroed = true, showValue = false, weakI = false;
  let shown = 0, target = 0, vel = 0, zeroSpinTarget = 0;
  const valTex = canvasTex(256, 80, (g, w, h) => { g.clearRect(0, 0, w, h); });
  const valCanvas = valTex.image;
  function drawValue(txt) {
    const g = valCanvas.getContext('2d');
    g.clearRect(0, 0, 256, 80);
    g.fillStyle = 'rgba(8,12,18,.82)'; rr(g, 4, 8, 248, 64, 14); g.fill();
    g.strokeStyle = 'rgba(125,211,252,.8)'; g.lineWidth = 3; rr(g, 4, 8, 248, 64, 14); g.stroke();
    g.fillStyle = '#e0f2fe'; g.font = '700 40px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(txt, 128, 42);
    valTex.needsUpdate = true;
  }
  const valMesh = new THREE.Mesh(new THREE.PlaneGeometry(34, 10.6), new THREE.MeshBasicMaterial({ map: valTex, transparent: true, depthWrite: false }));
  valMesh.position.set(0, -29.5, 3.6); valMesh.visible = false; dialGrp.add(valMesh);

  function applyNeedle() {
    let deg;
    if (isG) deg = shown * 41.5;                 // 右偏为正
    else deg = -20.75 + 62.25 * shown;           // 0 → -20.75°(左零), 满偏 → +41.5°(右)
    needlePivot.rotation.z = -deg * Math.PI / 180;
  }
  function zeroVisual() {
    const z = zeroed ? 0 : ZERO_OFF;
    return z;
  }
  applyNeedle();

  const api = {
    group: outer, shadow, type: kind,
    label: isG ? '灵敏电流计' : (isA ? '电流表' : '电压表'),
    spec: isG ? 'J0409 · ±30 mA' : (isA ? '0.6 A / 3 A' : '3 V / 15 V'),
    bounds: { hw: 64, hd: 52 }, topY: 120,
    termLocal, termIdx, range, showValue, zeroed,
    zeroMode: zeroed ? 'on' : 'off', zeroKnob, zeroOffset: ZERO_OFF, weakI,
    localToWorld: (v) => outer.localToWorld(v.clone()),
    worldToLocal: (v) => outer.worldToLocal(v.clone()),
    getParams() {
      return { range: api.range, rInternal: isG ? 2 : 0, zeroed: api.zeroed, zeroMode: api.zeroed ? 'on' : 'off', showValue: api.showValue, weakI: api.weakI };
    },
    indicated(v) {
      const x = +v || 0;
      if (!zeroed && x >= 0) return x + ZERO_OFF * api.range * (isG ? -1 : 1);
      return x;
    },
    setZeroed(v) {
      const nv = !!v;
      if (nv && !zeroed) zeroSpinTarget += Math.PI;
      zeroed = nv; api.zeroed = nv; api.zeroMode = nv ? 'on' : 'off';
      return nv;
    },
    zero() {
      const was = zeroed;
      api.setZeroed(true); zeroSpinTarget += Math.PI * 0.75;
      return was;
    },
    setReading(rec) {
      if (!rec) { target = 0; return; }
      const rng = rec.rangeWired && rec.range ? rec.range : api.range;
      if (rec.rangeWired && rec.range) api.range = rec.range;
      let f = 0;
      if (isG) {
        if (rec.wired && !rec.reversed) f = (rec.reading || 0) / (rng || 0.03);
        else if (rec.reversed) f = -(rec.reading || 0) / (rng || 0.03);
        if (rec.overRange) f = Math.sign(f || 1) * 1.06;
        if (!zeroed) f += ZERO_OFF * 0.6;
        target = Math.max(-1.06, Math.min(1.06, f));
      } else {
        if (rec.wired && !rec.reversed) f = Math.abs(rec.reading || 0) / (rng || 1);
        else if (rec.reversed) f = -0.045;
        if (rec.overRange) f = 1.05;
        if (!zeroed && f >= 0) f += ZERO_OFF;
        target = Math.max(-0.08, Math.min(1.08, f));
      }
      if (valMesh.visible) {
        const v = api.indicated(rec.wired ? (rec.reading || 0) : 0);
        drawValue(Math.abs(v) < 5e-4 ? '0' : (isG ? (v * 1000).toFixed(1) + ' mA' : v.toFixed(2) + (isA ? ' A' : ' V')));
      }
    },
    step(dt) {
      // 弹簧阻尼指针（略带一点过冲，像真表）
      const k = 92, damp = 14;
      vel += (target - shown) * k * dt - vel * damp * dt;
      shown += vel * dt;
      if (Math.abs(target - shown) < 0.0008 && Math.abs(vel) < 0.004) { shown = target; vel = 0; }
      applyNeedle();
      const dz = zeroSpinTarget - zeroKnob.rotation.z;
      if (Math.abs(dz) >= 0.002) zeroKnob.rotation.z += dz * Math.min(1, dt * 12);
      else zeroKnob.rotation.z = zeroSpinTarget;
    },
    debugMeter() {
      return { needleRot: +needlePivot.rotation.z.toFixed(4), target: +target.toFixed(4), shown: +shown.toFixed(4), range: api.range, zeroed, zeroOffset: ZERO_OFF, knobRot: +zeroKnob.rotation.z.toFixed(3) };
    },
    setShowValue(on) { api.showValue = !!on; valMesh.visible = !!on; if (on) drawValue('0'); },
  };
  return api;
}
export const buildAmmeterPro = () => buildMeterPro({ kind: 'ammeter' });
export const buildVoltmeterPro = () => buildMeterPro({ kind: 'voltmeter' });
export const buildGalvanometerPro = () => buildMeterPro({ kind: 'galvanometer' });

// ============================================================
//  3. 单刀单掷 / 单刀双掷开关
// ============================================================
function buildSwitchBase(outer, W = 94, D = 50) {
  outer.add(baseBox(W, 16, D, 6, PM.bakelite2, 0, 0));
  // 顶面凹槽面板
  outer.add(baseBox(W - 10, 2.2, D - 10, 4, PM.caseGrey, 16, 0));
  // 四角橡胶脚
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
    mesh(outer, new THREE.CylinderGeometry(4, 4.4, 2.4, 14), PM.rubber, sx * (W / 2 - 9), -1, sz * (D / 2 - 9));
  });
}

function makeBlade(len, width, mat) {
  const g = new THREE.Group();
  // 带长槽的双片刀闸
  const s = new THREE.Shape();
  const hw = width / 2;
  s.moveTo(0, -hw); s.lineTo(len, -hw * 0.86); s.lineTo(len, hw * 0.86); s.lineTo(0, hw); s.closePath();
  const slot = new THREE.Path();
  slot.moveTo(len * 0.18, -1.7); slot.lineTo(len * 0.78, -1.2); slot.lineTo(len * 0.78, 1.2); slot.lineTo(len * 0.18, 1.7); slot.closePath();
  s.holes.push(slot);
  const geo = new THREE.ExtrudeGeometry(s, { depth: 2.4, bevelEnabled: true, bevelThickness: 0.35, bevelSize: 0.35, bevelSegments: 1 });
  geo.translate(0, 0, -1.2);
  const b = new THREE.Mesh(geo, mat); g.add(b);
  // 铰链耳
  const kn = new THREE.Mesh(cyl(hw * 0.9, hw * 0.9, 5.2, 18), PM.brass);
  kn.rotation.x = Math.PI / 2; g.add(kn);
  return g;
}

export function buildSwitchPro() {
  const outer = new THREE.Group();
  const shadow = makeShadow(130, 92); outer.add(shadow);
  buildSwitchBase(outer, 94, 50);

  const postA = vPost(outer, -36, 2, 16, PM.black, 'A', { capR: 5.6, capH: 9.5 });
  const postB = vPost(outer, 36, 2, 16, PM.orange, 'B', { capR: 5.6, capH: 9.5 });

  // 左端静触头夹（黄铜 U 形夹片）
  const clip = new THREE.Group(); clip.position.set(-29, 28, 0); outer.add(clip);
  const clipBase = new THREE.Mesh(rboxGeo(10, 8, 12, 2, 0.5), PM.brass); clipBase.rotation.x = -Math.PI / 2; clipBase.position.y = -4; clip.add(clipBase);
  [-1, 1].forEach((sz) => {
    const jaw = new THREE.Mesh(new THREE.BoxGeometry(9, 12, 1.5), PM.brass);
    jaw.position.set(0, 5, sz * 4.3); jaw.rotation.x = sz * 0.12; clip.add(jaw);
  });
  // 静触头到 A 柱的铜片（平贴在顶面板上）
  const linkA = mesh(outer, new THREE.BoxGeometry(3.2, 1.8, 26), PM.brass, -32.5, 19.6, 1);
  const linkB = mesh(outer, new THREE.BoxGeometry(3.2, 1.8, 22), PM.brass, 32.5, 19.6, 1);
  // 静触头底座（黄铜立柱，从面板撑到触头夹）
  mesh(outer, new THREE.BoxGeometry(8, 8, 10), PM.brass, -29, 22, 0);

  // 刀闸转轴（右侧）
  const pivot = new THREE.Group();
  pivot.position.set(29, 28.5, 0);
  outer.add(pivot);
  // 转轴支架（两片耳板 + 螺栓）
  [-1, 1].forEach((sz) => {
    const ear = mesh(outer, rboxGeo(10, 16, 2.4, 2, 0.4), PM.brass, 29, 24, sz * 6.2);
    ear.rotation.y = Math.PI / 2;
  });
  const bolt = mesh(outer, cyl(2.6, 2.6, 16, 16), PM.steel, 29, 28.5, 0);
  bolt.rotation.x = Math.PI / 2;
  // 刀片朝 -X 伸出（本地 +X 朝左：旋转 pivot 使其沿 -X）
  const blade = makeBlade(54, 9, PM.steel);
  blade.rotation.y = Math.PI;       // +X → -X
  blade.position.set(-3, 0, 0);
  pivot.add(blade);
  // 红色胶木手柄（带竖棱的锥形柄）
  const handleGrp = new THREE.Group();
  handleGrp.position.set(-56, 0, 0);
  pivot.add(handleGrp);
  const collar = new THREE.Mesh(cyl(3.4, 3.8, 5, 16), PM.brass); collar.rotation.z = Math.PI / 2; handleGrp.add(collar);
  const handleMat = new THREE.MeshStandardMaterial({ color: 0xd23a2a, roughness: 0.42, metalness: 0.02, envMapIntensity: 0.55 });
  const handle = new THREE.Mesh(knurlCapGeo(6.2, 20, 18), handleMat);
  handle.rotation.z = -Math.PI / 2; handle.position.set(-12, 0, 0); handleGrp.add(handle);
  const hEnd = new THREE.Mesh(new THREE.SphereGeometry(6.2, 18, 12), handleMat); hEnd.position.set(-22, 0, 0); handleGrp.add(hEnd);

  // —— API ——
  const OPEN = 0.96;                 // 55°
  let closed = false, cur = OPEN, goal = OPEN;
  pivot.rotation.z = -cur;
  const termLocal = { A: postA.anchor.clone(), B: postB.anchor.clone() };
  const api = {
    group: outer, shadow, type: 'switch', label: '开关', spec: '单刀单掷',
    bounds: { hw: 50, hd: 28 }, topY: 56, pivot, termLocal,
    termIdx: { A: 0, B: 1 },
    localToWorld: (v) => outer.localToWorld(v.clone()),
    worldToLocal: (v) => outer.worldToLocal(v.clone()),
    setClosed(on) { closed = !!on; goal = closed ? 0 : OPEN; },
    toggle() { api.setClosed(!closed); return closed; },
    isClosed: () => closed,
    getAngle: () => cur,
    stateText: () => (closed ? '闭合（通路）' : '断开（断路）'),
    step(dt) {
      const k = 1 - Math.pow(0.001, dt);
      cur += (goal - cur) * Math.min(1, k * 1.7);
      pivot.rotation.z = -cur;
    },
  };
  return api;
}

export function buildSpdtPro() {
  const outer = new THREE.Group();
  const shadow = makeShadow(130, 92); outer.add(shadow);
  buildSwitchBase(outer, 94, 54);

  const p1 = vPost(outer, -35, 12, 16, PM.black, '1', { capR: 5.4, capH: 9 });
  const p2 = vPost(outer, 35, 12, 16, PM.orange, '2', { capR: 5.4, capH: 9 });
  const pC = vPost(outer, 0, -16, 16, PM.orange, 'C', { capR: 5.4, capH: 9 });

  // 左右静触头夹
  [-1, 1].forEach((sx) => {
    const g = new THREE.Group(); g.position.set(sx * 27, 27, 12); outer.add(g);
    const bs = new THREE.Mesh(rboxGeo(9, 7, 11, 2, 0.4), PM.brass); bs.rotation.x = -Math.PI / 2; bs.position.y = -3.5; g.add(bs);
    [-1, 1].forEach((sz) => {
      const jaw = new THREE.Mesh(new THREE.BoxGeometry(8, 11, 1.4), PM.brass);
      jaw.position.set(0, 4.5, sz * 3.8); g.add(jaw);
    });
    const link = mesh(outer, new THREE.BoxGeometry(2.4, 2.4, 22), PM.brass, sx * 32, 21, 4);
    link.rotation.x = 0.4;
  });

  // 中央转轴 + 刀片（绕 Y 轴左右摆动）
  const pivot = new THREE.Group();
  pivot.position.set(0, 28, -8);
  outer.add(pivot);
  const capPost = mesh(outer, cyl(5.2, 5.6, 12, 20), PM.brass, 0, 25, -8);
  const blade = makeBlade(42, 8.4, PM.steel);
  blade.rotation.y = -Math.PI / 2;     // +X → +Z
  pivot.add(blade);
  const handleMat = new THREE.MeshStandardMaterial({ color: 0xd23a2a, roughness: 0.42, metalness: 0.02, envMapIntensity: 0.55 });
  const handle = new THREE.Mesh(knurlCapGeo(5.6, 17, 16), handleMat);
  handle.rotation.x = Math.PI / 2; handle.position.set(0, 2.5, 46); pivot.add(handle);
  const hEnd = new THREE.Mesh(new THREE.SphereGeometry(5.6, 16, 10), handleMat); hEnd.position.set(0, 2.5, 55); pivot.add(hEnd);

  let thr = 1, curYaw = 0, goalYaw = 0;   // throw=1 → 接左(1)，throw=2 → 接右(2)
  function yawOf(t) { return t === 1 ? -0.50 : 0.50; }  // 1 → 左触头(−X)，2 → 右触头(+X)
  goalYaw = yawOf(thr); curYaw = goalYaw; pivot.rotation.y = curYaw;
  const termLocal = { '1': p1.anchor.clone(), 'C': pC.anchor.clone(), '2': p2.anchor.clone() };
  const api = {
    group: outer, shadow, type: 'spdt', label: '单刀双掷开关', spec: '单刀双掷',
    bounds: { hw: 50, hd: 30 }, topY: 56, pivot, termLocal,
    termIdx: { '1': 0, 'C': 1, '2': 2 },
    localToWorld: (v) => outer.localToWorld(v.clone()),
    worldToLocal: (v) => outer.worldToLocal(v.clone()),
    get throw() { return thr; },
    getParams() { return { throw: thr }; },
    setThrow(t) { thr = t === 2 ? 2 : 1; goalYaw = yawOf(thr); },
    trigger() { api.setThrow(thr === 1 ? 2 : 1); return thr; },
    toggle() { return api.trigger(); },
    stateText() { return thr === 1 ? '接通 1—C' : '接通 2—C'; },
    step(dt) {
      const k = 1 - Math.pow(0.001, dt);
      curYaw += (goalYaw - curYaw) * Math.min(1, k * 1.7);
      pivot.rotation.y = curYaw;
    },
  };
  return api;
}

// ============================================================
//  4. 小灯泡（E10 螺口 + 透明玻璃 + 钨丝）
// ============================================================
export function buildBulbPro() {
  const outer = new THREE.Group();
  const shadow = makeShadow(120, 84); outer.add(shadow);
  // 底座：深灰胶木圆角盒
  outer.add(baseBox(94, 16, 52, 6, PM.bakelite2, 0, 0));
  const postA = vPost(outer, -33, 2, 16, PM.black, 'a', { capR: 5.6, capH: 9.5 });
  const postB = vPost(outer, 33, 2, 16, PM.orange, 'b', { capR: 5.6, capH: 9.5 });

  // 灯座：黑色胶木圆柱 + 黄铜螺口套
  const sock = mesh(outer, cyl(15, 16.5, 22, 32), PM.charcoal, 0, 27, 0);
  const sockRing = mesh(outer, new THREE.TorusGeometry(15.2, 1.6, 10, 32), PM.brass, 0, 37, 0);
  sockRing.rotation.x = Math.PI / 2;
  // E10 螺纹（4 圈螺旋）
  const thPts = [];
  for (let i = 0; i <= 96; i++) {
    const t = i / 96, a = t * 4 * TAU;
    thPts.push(new THREE.Vector3(Math.cos(a) * 9.6, 38 + t * 8.5, Math.sin(a) * 9.6));
  }
  const thCurve = new THREE.CatmullRomCurve3(thPts);
  mesh(outer, new THREE.TubeGeometry(thCurve, 96, 1.0, 8, false), PM.brass, 0, 0, 0);
  // 灯座内部深色孔
  mesh(outer, cyl(8.6, 8.6, 2, 20), PM.black, 0, 47.2, 0);

  // 灯泡玻璃壳（梨形车削）
  const bulbGrp = new THREE.Group(); outer.add(bulbGrp);
  const profile = [];
  const profPts = [[9.4, 0], [10.2, 3], [10.4, 7], [10.9, 12], [12.4, 18], [14.3, 25], [15.2, 32], [15.0, 38], [13.6, 43], [10.6, 47], [6.6, 49.6], [2.2, 50.6], [0.01, 50.9]];
  profPts.forEach(([r, y]) => profile.push(new THREE.Vector2(r, y)));
  const bulbGeo = new THREE.LatheGeometry(profile, 40);
  const glassMesh = new THREE.Mesh(bulbGeo, PM.glassBulb);
  glassMesh.position.y = 38; glassMesh.renderOrder = 3; glassMesh.raycast = () => {};
  bulbGrp.add(glassMesh);

  // 芯柱（玻璃柱）与两根导丝
  const stemMat = new THREE.MeshStandardMaterial({ color: 0xdfe8ef, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.32, depthWrite: false, envMapIntensity: 1.2 });
  const stem = mesh(bulbGrp, cyl(3.0, 5.4, 16, 16), stemMat, 0, 52, 0);
  stem.renderOrder = 2;
  const wireMat = new THREE.MeshStandardMaterial({ color: 0x9aa2ac, roughness: 0.3, metalness: 0.9 });
  [-1, 1].forEach((sx) => {
    const lead = mesh(bulbGrp, cyl(0.45, 0.45, 22, 8), wireMat, sx * 2.4, 62, 0);
  });
  // 钨丝（锯齿形线圈）
  const filPts = [];
  const fy0 = 71.5;
  filPts.push(new THREE.Vector3(-2.4, 68, 0));
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    filPts.push(new THREE.Vector3(-2.4 + t * 4.8, fy0 + (i % 2 ? 2.4 : 0), 0));
  }
  filPts.push(new THREE.Vector3(2.4, 68, 0));
  const filCurve = new THREE.CatmullRomCurve3(filPts);
  const matFilament = new THREE.MeshStandardMaterial({ color: 0x4a4640, roughness: 0.55, metalness: 0.65, emissive: 0x000000, emissiveIntensity: 0 });
  const filament = mesh(bulbGrp, new THREE.TubeGeometry(filCurve, 64, 0.42, 6, false), matFilament, 0, 0, 0);
  // 柔光晕 + 点光
  const glowTex = canvasTex(128, 128, (g) => {
    const rg = g.createRadialGradient(64, 64, 2, 64, 64, 62);
    rg.addColorStop(0, 'rgba(255,246,220,.95)'); rg.addColorStop(0.35, 'rgba(255,196,96,.55)'); rg.addColorStop(1, 'rgba(255,150,40,0)');
    g.fillStyle = rg; g.fillRect(0, 0, 128, 128);
  });
  const glowMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const glow = new THREE.Sprite(glowMat); glow.position.set(0, 84, 0); glow.scale.set(62, 62, 1); glow.raycast = () => {};
  bulbGrp.add(glow);
  const lamp = new THREE.PointLight(0xffc070, 0, 520, 2); lamp.position.set(0, 84, 6); bulbGrp.add(lamp);

  // —— 物理回灌 ——
  let lit = 0, shown = 0, tempC = 20, over = false, ratedV = 2.5, ratedW = 0.75, tempDependent = true, showTemp = false;
  const COLD = new THREE.Color(0x4a4640), HOT = new THREE.Color(0xfff0c8);
  function apply() {
    const b = Math.max(0, Math.min(1.4, shown));
    const c = COLD.clone().lerp(HOT, Math.min(1, b * 1.15));
    matFilament.color.copy(c);
    matFilament.emissive.copy(c);
    matFilament.emissiveIntensity = b * 2.8;
    glowMat.opacity = Math.min(0.75, b * 0.62);
    glow.scale.setScalar(58 + b * 20);
    lamp.intensity = b * 2.4;
    glassMesh.material = PM.glassBulb;
  }
  const api = {
    group: outer, shadow, type: 'bulb', label: '小灯泡', spec: '2.5 V　0.75 W',
    bounds: { hw: 51, hd: 31 }, topY: 142,
    termLocal: { a: postA.anchor.clone(), b: postB.anchor.clone() },
    termIdx: { a: 0, b: 1 },
    localToWorld: (v) => outer.localToWorld(v.clone()),
    worldToLocal: (v) => outer.worldToLocal(v.clone()),
    ratedV, ratedW, tempDependent, showTemp,
    getParams() { return { ratedV: api.ratedV, ratedW: api.ratedW, tempDependent: api.tempDependent, showTemp: api.showTemp }; },
    setLit(rec) {
      if (!rec) { lit = 0; return; }
      lit = rec.brightness == null ? 0 : rec.brightness;
      tempC = rec.tempC == null ? 20 : rec.tempC;
      over = !!rec.overload;
      api.spec = api.ratedV.toFixed(1) + ' V　' + api.ratedW.toFixed(2) + ' W';
    },
    step(dt) {
      const d = lit - shown;
      if (Math.abs(d) < 0.002) { if (shown !== lit) { shown = lit; apply(); } return; }
      shown += d * Math.min(1, dt * 7); apply();
    },
    getBrightness: () => shown,
    debugLit() {
      return { filament: [matFilament.color.r, matFilament.color.g, matFilament.color.b].map(v => +v.toFixed(3)), glassOpacity: +PM.glassBulb.opacity.toFixed(3), glowOpacity: +glowMat.opacity.toFixed(3), haloOpacity: +glowMat.opacity.toFixed(3), lightIntensity: +lamp.intensity.toFixed(3) };
    },
    getTempC: () => tempC, isOverload: () => over,
    setRated(v, w) { if (v != null) api.ratedV = v; if (w != null) api.ratedW = w; api.spec = api.ratedV.toFixed(1) + ' V　' + api.ratedW.toFixed(2) + ' W'; },
  };
  return api;
}

// ============================================================
//  5. 干电池组（1~3 节 1 号电池，真实可拆托架 + 弹簧）
// ============================================================
export function buildBatteryPro(opts) {
  opts = opts || {};
  const outer = new THREE.Group();
  const shadow = makeShadow(180, 96); outer.add(shadow);
  const dyn = new THREE.Group(); outer.add(dyn);
  let cells = Math.max(1, Math.min(3, opts.cells || 1));
  let reversed = false;
  let bounds = { hw: 60, hd: 30 };
  const termLocal = { '+': new THREE.Vector3(), '-': new THREE.Vector3() };
  let plusAnchor = new THREE.Vector3(), minusAnchor = new THREE.Vector3();

  function cellGeo(radius, len) {
    const g = new THREE.Group();
    const wrap = canvasTex(512, 256, (c, w, h) => {
      // 电池外皮：石墨黑主体 + 靠正极的窄金环 + 白字 + 正极标识
      c.fillStyle = '#22252b'; c.fillRect(0, 0, w, h);
      const gg = c.createLinearGradient(0, 0, 0, h);
      gg.addColorStop(0, 'rgba(255,255,255,.14)'); gg.addColorStop(0.5, 'rgba(0,0,0,0)'); gg.addColorStop(1, 'rgba(0,0,0,.25)');
      c.fillStyle = gg; c.fillRect(0, 0, w, h);
      c.fillStyle = '#d9a93c'; c.fillRect(0, 0, w * 0.14, h);
      c.fillStyle = '#c62a2a'; c.fillRect(w * 0.14, 0, w * 0.035, h);
      c.fillStyle = '#d9a93c'; c.fillRect(w * 0.78, 0, w * 0.04, h);
      c.fillStyle = '#f5f2e8'; c.font = '800 52px Arial, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('BIN-LAB', w * 0.48, h * 0.38);
      c.font = '700 40px Arial, sans-serif'; c.fillText('1.5V   D', w * 0.48, h * 0.63);
      c.fillStyle = '#d9a93c'; c.font = '800 56px Arial, sans-serif'; c.fillText('+', w * 0.075, h * 0.5);
    });
    const mat = new THREE.MeshStandardMaterial({ map: wrap, roughness: 0.48, metalness: 0.28, envMapIntensity: 0.65 });
    const body = mesh(g, cyl(radius, radius, len, 36), mat, 0, 0, 0);
    body.rotation.z = Math.PI / 2;
    body.rotation.x = -Math.PI * 0.5;   // 让文字正对 +Z 前方
    // 正极帽（+X 端）
    const cap = mesh(g, cyl(6.2, 6.8, 4.2, 20), PM.brass, len / 2 + 2, 0, 0);
    cap.rotation.z = Math.PI / 2;
    const ring = mesh(g, cyl(radius * 0.9, radius * 0.9, 2.2, 24), PM.steel, len / 2 - 0.5, 0, 0);
    ring.rotation.z = Math.PI / 2;
    // 负极底（-X 端）
    const base = mesh(g, cyl(radius * 0.94, radius * 0.94, 2.0, 24), PM.steel, -len / 2 - 0.4, 0, 0);
    base.rotation.z = Math.PI / 2;
    return g;
  }

  function rebuild(n) {
    cells = Math.max(1, Math.min(3, n || 1));
    while (dyn.children.length) dyn.remove(dyn.children[0]);
    // 长度：每节 76mm 间距
    const cellLen = 58, pitch = 76;
    const totalW = (cells - 1) * pitch + 86;
    bounds = { hw: totalW / 2, hd: 30 };
    // 托架底板
    const base = baseBox(totalW, 10, 48, 5, PM.charcoal, 0, 0); dyn.add(base);
    // 电池舱隔板（每节两侧弧形托）
    for (let i = 0; i < cells; i++) {
      const cx = (i - (cells - 1) / 2) * pitch;
      // 托槽半圆（简化：两侧小挡板）
      [-1, 1].forEach((sx) => {
        const rail = mesh(dyn, rboxGeo(4, 24, 46, 2, 0.5), PM.caseGrey, cx + sx * 24, 10 + 12, 0);
      });
      // 电池本体
      const cell = cellGeo(16.6, cellLen);
      cell.position.set(cx, 10 + 17.2, 0);
      cell.rotation.y = reversed ? Math.PI : 0;
      dyn.add(cell);
      // 负极弹簧（左侧）
      const springPts = [];
      for (let k = 0; k <= 48; k++) {
        const t = k / 48, a = t * 5.5 * TAU;
        springPts.push(new THREE.Vector3(cx - pitch / 2 + 8 + t * 10, 27 + Math.cos(a) * 6.5, Math.sin(a) * 6.5));
      }
      mesh(dyn, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(springPts), 64, 0.7, 6, false), PM.brass, 0, 0, 0);
      // 正极接触片（右侧）
      mesh(dyn, rboxGeo(2.2, 16, 14, 2, 0.3), PM.brass, cx + pitch / 2 - 2, 27, 0);
    }
    // 端柱：左负（黑）/ 右正（橙），reversed 时颜色与电气端子对调
    const leftMat = reversed ? PM.orange : PM.black;
    const rightMat = reversed ? PM.black : PM.orange;
    const leftTerm = reversed ? '+' : '-';
    const rightTerm = reversed ? '-' : '+';
    const lp = vPost(dyn, -totalW / 2 + 10, 0, 10, leftMat, leftTerm, { capR: 5.6, capH: 9.5 });
    const rp = vPost(dyn, totalW / 2 - 10, 0, 10, rightMat, rightTerm, { capR: 5.6, capH: 9.5 });
    plusAnchor = reversed ? lp.anchor.clone() : rp.anchor.clone();
    minusAnchor = reversed ? rp.anchor.clone() : lp.anchor.clone();
    termLocal['+'] = plusAnchor.clone(); termLocal['-'] = minusAnchor.clone();
    shadow.geometry.dispose();
    shadow.geometry = new THREE.PlaneGeometry(totalW + 46, 86);
    api.spec = cells + ' 节　' + (cells * 1.5).toFixed(1) + ' V';
  }

  const api = {
    group: outer, shadow, type: 'battery', label: '干电池组', spec: '1.5 V / 节',
    get bounds() { return bounds; }, topY: 56,
    termLocal, termIdx: { '+': 0, '-': 1 },
    localToWorld: (v) => outer.localToWorld(v.clone()),
    worldToLocal: (v) => outer.worldToLocal(v.clone()),
    getCells: () => cells,
    setCells(n) { rebuild(n); },
    isReversed: () => reversed,
    setReversed(v) {
      const nv = !!v; if (nv === reversed) return;
      reversed = nv;
      api.termIdx['+'] = reversed ? 1 : 0; api.termIdx['-'] = reversed ? 0 : 1;
      rebuild(cells);
    },
    getParams() { return { emf: cells * 1.5, rInt: 0, cells, emfPerCell: 1.5, rPerCell: 0 }; },
    emf: () => cells * 1.5,
  };
  rebuild(cells);
  return api;
}

// ============================================================
//  6. 蓄电池（3 × 2V 铅酸电池组，6V）
// ============================================================
export function buildStorageBatteryPro() {
  const outer = new THREE.Group();
  const shadow = makeShadow(250, 130); outer.add(shadow);
  const CW = 56, CH = 96, CD = 78;
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x2c3440, roughness: 0.52, metalness: 0.12, envMapIntensity: 0.6 });
  const capMat = PM.charcoal;
  for (let i = -1; i <= 1; i++) {
    const cx = i * (CW + 2);
    outer.add(baseBox(CW, CH, CD, 5, bodyMat, 0, 0).translateX(cx));
    // 竖棱
    for (let k = -2; k <= 2; k++) {
      const rib = mesh(outer, new THREE.BoxGeometry(2.4, CH - 20, 2.4), bodyMat, cx + k * 10.5, CH / 2, CD / 2 + 0.5);
    }
    // 顶盖
    const lid = mesh(outer, rboxGeo(CW - 4, CD - 4, 7, 4, 0.8), capMat, cx, CH + 3, 0);
    lid.rotation.x = -Math.PI / 2;
    // 两个加液口盖
    [-14, 14].forEach((zx) => {
      const vent = mesh(outer, cyl(5.2, 5.2, 4, 16), PM.black, cx + zx, CH + 8.5, 0);
    });
  }
  // 顶部汇流铜排（串联三节）
  [-1, 1].forEach((sx) => {
    const bar = mesh(outer, new THREE.BoxGeometry(18, 3.2, 9), PM.brass, sx * (CW + 2), CH + 8.2, 0);
    bar.rotation.z = 0.0;
  });
  mesh(outer, new THREE.BoxGeometry(CW - 12, 3.2, 9), PM.brass, 0, CH + 8.2, 0);
  // 正负端子（顶面左右前角）
  const totalW = 3 * CW + 4;
  const pNeg = vPost(outer, -totalW / 2 + 14, 24, CH + 8, PM.black, '-', { capR: 5.8, capH: 10 });
  const pPos = vPost(outer, totalW / 2 - 14, 24, CH + 8, PM.orange, '+', { capR: 5.8, capH: 10 });
  // 正面标签
  const labTex = canvasTex(512, 200, (g, w, h) => {
    g.fillStyle = '#15181d'; rr(g, 0, 0, w, h, 16); g.fill();
    g.strokeStyle = '#d3a64b'; g.lineWidth = 6; rr(g, 7, 7, w - 14, h - 14, 12); g.stroke();
    g.fillStyle = '#f3ead2'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '800 70px Arial, sans-serif'; g.fillText('6 V  4 Ah', w / 2, h * 0.42);
    g.font = '600 34px Arial, sans-serif'; g.fillStyle = '#d3a64b';
    g.fillText('铅酸蓄电池 · 3 × 2 V', w / 2, h * 0.72);
  });
  const labMat = new THREE.MeshStandardMaterial({ map: labTex, roughness: 0.6, metalness: 0.1, envMapIntensity: 0.4 });
  const lab = new THREE.Mesh(new THREE.PlaneGeometry(112, 44), labMat);
  lab.position.set(0, CH * 0.56, CD / 2 + 2.4); outer.add(lab);
  // 提手
  const hPts = [];
  for (let i = 0; i <= 20; i++) { const t = i / 20; hPts.push(new THREE.Vector3(-30 + t * 60, CH + 14 + Math.sin(t * Math.PI) * 12, -CD / 2 + 12)); }
  mesh(outer, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hPts), 28, 2.4, 8, false), PM.rubber, 0, 0, 0);

  return {
    group: outer, shadow, type: 'battery', label: '蓄电池', spec: '6 V（3 × 2 V）',
    bounds: { hw: totalW / 2 + 6, hd: CD / 2 + 6 }, topY: CH + 44,
    termLocal: { '-': pNeg.anchor.clone(), '+': pPos.anchor.clone() },
    termIdx: { '-': 0, '+': 1 },
    localToWorld: (v) => outer.localToWorld(v.clone()),
    worldToLocal: (v) => outer.worldToLocal(v.clone()),
    getCells: () => 3, emf: () => 6,
    getParams() { return { emf: 6, rInt: 0, cells: 3, emfPerCell: 2, rPerCell: 0 }; },
  };
}

// ============================================================
//  7. 定值电阻（线绕电阻 + 接线柱）
// ============================================================
export function buildResistorPro(opts) {
  opts = opts || {};
  const outer = new THREE.Group();
  const shadow = makeShadow(140, 70); outer.add(shadow);
  outer.add(baseBox(118, 9, 44, 4, PM.charcoal, 0, 0));
  // 瓷管（卧式）
  const tubeY = 30;
  mesh(outer, cyl(9, 9, 66, 28), PM.ceramic, 0, tubeY, 0).rotation.z = Math.PI / 2;
  // 绕线（细铜线 46 匝）
  const pts = [];
  for (let i = 0; i <= 46 * 8; i++) {
    const t = i / (46 * 8), a = t * 46 * TAU;
    pts.push(new THREE.Vector3(-30 + 60 * t, Math.cos(a) * 9.6, Math.sin(a) * 9.6));
  }
  mesh(outer, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 46 * 8, 0.42, 5, false), PM.copper, 0, tubeY, 0);
  // 两端金属箍
  [-1, 1].forEach((sx) => {
    const cap = mesh(outer, cyl(10.2, 10.2, 7, 24), PM.steel, sx * 36.5, tubeY, 0);
    cap.rotation.z = Math.PI / 2;
    // 引线到端子
    const lead = mesh(outer, new THREE.BoxGeometry(2, 2, 22), PM.brass, sx * 46, 22, 8);
    lead.rotation.x = 0.7;
  });
  // 支架（两端小托）
  [-1, 1].forEach((sx) => {
    const stand = mesh(outer, rboxGeo(6, 20, 24, 2, 0.4), PM.caseGrey, sx * 26, 18, 0);
  });
  const pA = vPost(outer, -46, 10, 9, PM.black, 'a', { capR: 5.2, capH: 9 });
  const pB = vPost(outer, 46, 10, 9, PM.orange, 'b', { capR: 5.2, capH: 9 });
  const labTex = canvasTex(256, 96, (g, w, h) => {
    g.fillStyle = '#1a1d22'; rr(g, 0, 0, w, h, 12); g.fill();
    g.strokeStyle = '#d3a64b'; g.lineWidth = 4; rr(g, 5, 5, w - 10, h - 10, 9); g.stroke();
    g.fillStyle = '#f3ead2'; g.font = '800 46px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('10 Ω  1 A', w / 2, h / 2 + 2);
  });
  const lab = new THREE.Mesh(new THREE.PlaneGeometry(44, 15), new THREE.MeshStandardMaterial({ map: labTex, roughness: 0.6, metalness: 0.1, envMapIntensity: 0.4 }));
  lab.rotation.x = -Math.PI / 2; lab.position.set(0, 9.2, 14); outer.add(lab);
  const api = {
    group: outer, shadow, type: 'resistor', label: '定值电阻', spec: '10 Ω',
    bounds: { hw: 60, hd: 26 }, topY: 52,
    termLocal: { a: pA.anchor.clone(), b: pB.anchor.clone() }, termIdx: { a: 0, b: 1 },
    localToWorld: (v) => outer.localToWorld(v.clone()), worldToLocal: (v) => outer.worldToLocal(v.clone()),
    R: opts.R || 10,
    getParams() { return { R: api.R }; },
    setR(v) { api.R = v; api.spec = v + ' Ω'; },
  };
  return api;
}

// ============================================================
//  8. 学生电源（喷塑机箱 + 拉丝面板 + 旋钮/翘板/显示/接线柱）
// ============================================================
export function buildPowerPro() {
  const outer = new THREE.Group();
  const shadow = makeShadow(260, 190); outer.add(shadow);
  const W = 210, H = 96, Dp = 150;
  // 机箱（米白喷塑）
  const caseMesh = baseBox(W, H, Dp, 7, PM.caseLight, 8, 0);
  outer.add(caseMesh);
  // 顶部提手 + 顶面铭牌
  {
    const hpts = [];
    for (let i = 0; i <= 24; i++) { const t = i / 24; hpts.push(new THREE.Vector3(-52 + t * 104, 8 + H + 2 + Math.sin(t * Math.PI) * 13, -8)); }
    mesh(outer, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hpts), 32, 3.0, 8, false), PM.rubber, 0, 0, 0);
    const topLab = canvasTex(512, 128, (g, w, h) => {
      g.fillStyle = 'rgba(0,0,0,0)'; g.clearRect(0, 0, w, h);
      g.fillStyle = '#3b4048'; g.font = '800 58px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('BIN-LAB  J1202', w / 2, h / 2);
    });
    const tl = new THREE.Mesh(new THREE.PlaneGeometry(96, 24), new THREE.MeshStandardMaterial({ map: topLab, transparent: true, roughness: 0.6, metalness: 0.05 }));
    tl.rotation.x = -Math.PI / 2; tl.position.set(0, 8 + H + 0.6, 26); outer.add(tl);
  }
  // 四个橡胶机脚
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
    mesh(outer, cyl(7, 7.8, 8, 18), PM.rubber, sx * (W / 2 - 22), 4, sz * (Dp / 2 - 22));
  });
  // 侧面散热槽
  [-1, 1].forEach((sx) => {
    for (let k = -3; k <= 3; k++) {
      const slot = mesh(outer, new THREE.BoxGeometry(1.6, 34, 3.2), PM.charcoal, sx * (W / 2 + 0.4), 48, k * 11);
    }
  });
  // 前面板（深色拉丝）
  const panelTex = canvasTex(1024, 480, (g, w, h) => {
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#2a2e35'); bg.addColorStop(0.5, '#22252b'); bg.addColorStop(1, '#1b1e23');
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    // 细拉丝纹
    g.globalAlpha = 0.06; g.strokeStyle = '#ffffff'; g.lineWidth = 1;
    for (let y = 0; y < h; y += 4) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    g.globalAlpha = 1;
    g.strokeStyle = '#c9a25a'; g.lineWidth = 4; rr(g, 8, 8, w - 16, h - 16, 14); g.stroke();
    g.fillStyle = '#f2ead8'; g.font = '800 40px Arial, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillText('BIN-LAB  学生电源', 40, 58);
    g.fillStyle = '#c9a25a'; g.font = '700 28px Arial, sans-serif';
    g.fillText('J1202  直流稳压 0 ~ 9 V', 40, 104);
    // 旋钮刻度盘（对应 3D 旋钮中心 x=250,y=310）
    const cx = 250, cy = 310, R = 122;
    g.strokeStyle = '#d7dde5'; g.lineWidth = 5; g.beginPath(); g.arc(cx, cy, R, Math.PI * 0.78, Math.PI * 2.22); g.stroke();
    for (let i = 0; i <= 9; i++) {
      const t = i / 9, a = Math.PI * 0.78 + t * Math.PI * 1.44;
      const x1 = cx + Math.cos(a) * (R - 6), y1 = cy + Math.sin(a) * (R - 6);
      const x2 = cx + Math.cos(a) * (R - 22), y2 = cy + Math.sin(a) * (R - 22);
      g.strokeStyle = '#f2ead8'; g.lineWidth = 4; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
      if (i % 3 === 0) {
        const tx = cx + Math.cos(a) * (R + 24), ty = cy + Math.sin(a) * (R + 24);
        g.fillStyle = '#f2ead8'; g.font = '700 30px Arial, sans-serif'; g.textAlign = 'center';
        g.fillText(String(i), tx, ty);
      }
    }
    g.fillStyle = '#9fb0c2'; g.font = '600 24px Arial, sans-serif'; g.textAlign = 'left';
    g.fillText('输出电压', 40, 432);
    g.fillText('输出', 790, 348);
    g.fillStyle = '#e9edf2'; g.font = '700 30px Arial, sans-serif';
    g.fillText('+', 846, 432); g.fillText('−', 928, 432);
    g.fillStyle = '#9fb0c2'; g.font = '600 24px Arial, sans-serif';
    g.fillText('电源开关', 700, 118);
  });
  const panelMat = new THREE.MeshStandardMaterial({ map: panelTex, roughness: 0.42, metalness: 0.55, envMapIntensity: 1.0 });
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(W - 18, 82), panelMat);
  panel.position.set(0, 52, Dp / 2 + 0.8); outer.add(panel);

  // 旋钮（3D）
  const knobGrp = new THREE.Group();
  knobGrp.position.set((250 / 1024 - 0.5) * (W - 18), 52 + (0.5 - 310 / 480) * 82, Dp / 2 + 2.5);
  outer.add(knobGrp);
  const knobBase = mesh(knobGrp, cyl(15.5, 16.5, 5, 32), PM.charcoal, 0, 0, 0); knobBase.rotation.x = Math.PI / 2;
  const knobCap = mesh(knobGrp, knurlCapGeo(12.5, 14, 22), PM.black, 0, 0, 8); knobCap.rotation.x = Math.PI / 2;
  const knobFace = mesh(knobGrp, cyl(10.5, 10.5, 1.6, 28), PM.panelLight, 0, 0, 15.4); knobFace.rotation.x = Math.PI / 2;
  const ptr = mesh(knobGrp, new THREE.BoxGeometry(1.8, 9.5, 1.2), PM.cream || PM.paper, 0, 4.2, 16.4);
  const knob = knobGrp;

  // 电源翘板开关（红色带灯）
  const rockerGrp = new THREE.Group();
  rockerGrp.position.set((700 / 1024 - 0.5) * (W - 18), 52 + (0.5 - 150 / 480) * 82, Dp / 2 + 2.2);
  outer.add(rockerGrp);
  mesh(rockerGrp, rboxGeo(22, 30, 3, 3, 0.4), PM.charcoal, 0, 0, 0.5);
  const rocker = mesh(rockerGrp, rboxGeo(16, 23, 5, 2.5, 0.8), PM.red, 0, 0, 3.2);
  rocker.rotation.x = 0.22;

  // 绿色电源指示灯
  const ledMat = new THREE.MeshStandardMaterial({ color: 0x2fae5a, roughness: 0.3, metalness: 0.1, emissive: 0x1f8a42, emissiveIntensity: 1.0 });
  const ledLamp = mesh(outer, new THREE.SphereGeometry(2.6, 16, 12), ledMat, (770 / 1024 - 0.5) * (W - 18), 52 + (0.5 - 250 / 480) * 82, Dp / 2 + 2.2);

  // 数字显示窗（Canvas 动态更新）
  const dispCv = document.createElement('canvas'); dispCv.width = 256; dispCv.height = 110;
  const dispTex = new THREE.CanvasTexture(dispCv); srgb(dispTex);
  function drawDisp(v) {
    const g = dispCv.getContext('2d');
    g.fillStyle = '#07120c'; rr(g, 0, 0, 256, 110, 14); g.fill();
    g.strokeStyle = '#1f6b47'; g.lineWidth = 4; rr(g, 4, 4, 248, 102, 11); g.stroke();
    g.fillStyle = '#6dffb0'; g.font = '700 68px Consolas, "SF Mono", monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(v.toFixed(1) + ' V', 128, 58);
    dispTex.needsUpdate = true;
  }
  const disp = new THREE.Mesh(new THREE.PlaneGeometry(34, 14.5), new THREE.MeshBasicMaterial({ map: dispTex }));
  disp.position.set((500 / 1024 - 0.5) * (W - 18), 52 + (0.5 - 395 / 480) * 82, Dp / 2 + 1.6); outer.add(disp);

  // 输出接线柱（水平朝前 +Z）
  const pPlus = hPost(outer, (846 / 1024 - 0.5) * (W - 18), 52 + (0.5 - 440 / 480) * 82, Dp / 2 + 1, PM.orange, '+', '+z', { studL: 10, capR: 5.4, capH: 9 });
  const pMinus = hPost(outer, (928 / 1024 - 0.5) * (W - 18), 52 + (0.5 - 440 / 480) * 82, Dp / 2 + 1, PM.black, '-', '+z', { studL: 10, capR: 5.4, capH: 9 });

  let emf = 6, on = true;
  const api = {
    group: outer, shadow, type: 'power', label: '学生电源', spec: '0~9 V 可调',
    bounds: { hw: W / 2 + 6, hd: Dp / 2 + 8 }, topY: H + 28,
    termLocal: { '+': pPlus.anchor.clone(), '-': pMinus.anchor.clone() }, termIdx: { '+': 0, '-': 1 },
    localToWorld: (v) => outer.localToWorld(v.clone()), worldToLocal: (v) => outer.worldToLocal(v.clone()),
    get emf() { return emf; },
    get on() { return on; },
    knob,
    getParams() { return { emf, rInt: 0, on }; },
    setEmf(v) {
      emf = Math.max(0, Math.min(9, +v || 0));
      api.spec = emf.toFixed(1) + ' V';
      const t = emf / 9;
      knob.rotation.z = -(Math.PI * 0.78 + t * Math.PI * 1.44) + Math.PI / 2;
      drawDisp(emf);
    },
    setOn(v) {
      on = !!v;
      rocker.rotation.x = on ? -0.24 : 0.24;
      ledMat.emissiveIntensity = on ? 1.2 : 0.05;
    },
  };
  drawDisp(6);
  api.setEmf(6); api.setOn(true);
  return api;
}

// ============================================================
//  9. 电阻箱（四盘 ZX21 风格：刻度盘 + 旋钮 + 黄铜柱）
// ============================================================
export function buildResistanceBoxPro() {
  const outer = new THREE.Group();
  const shadow = makeShadow(230, 160); outer.add(shadow);
  const W = 200, H = 46, D = 124;
  outer.add(baseBox(W, H, D, 6, PM.bakelite, 0, 0));
  // 顶面板（略浅的拉丝铝/胶木）
  outer.add(baseBox(W - 10, 3, D - 10, 5, PM.caseGrey, H, 0));
  // 四只旋盘
  const SPECS = [['d1000', '×1000'], ['d100', '×100'], ['d10', '×10'], ['d1', '×1']];
  const XS = [-66, -22, 22, 66];
  const dials = {};
  SPECS.forEach(([k, mul], idx) => {
    const cx = XS[idx], cz = -8;
    const tex = canvasTex(512, 512, (g, w, h) => {
      g.clearRect(0, 0, w, h);
      g.fillStyle = '#20242b'; g.beginPath(); g.arc(256, 256, 248, 0, TAU); g.fill();
      g.strokeStyle = '#c9a25a'; g.lineWidth = 8; g.beginPath(); g.arc(256, 256, 236, 0, TAU); g.stroke();
      for (let i = 0; i <= 20; i++) {
        const a = -Math.PI / 2 + i * TAU / 20;
        const major = i % 2 === 0;
        g.strokeStyle = '#e9edf2'; g.lineWidth = major ? 8 : 4;
        g.beginPath(); g.moveTo(256 + Math.cos(a) * 206, 256 + Math.sin(a) * 206);
        g.lineTo(256 + Math.cos(a) * (major ? 172 : 190), 256 + Math.sin(a) * (major ? 172 : 190)); g.stroke();
        if (major) {
          g.fillStyle = '#f5f2e8'; g.font = '700 46px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
          g.fillText(String(i / 2), 256 + Math.cos(a) * 140, 256 + Math.sin(a) * 140);
        }
      }
      g.fillStyle = '#c9a25a'; g.font = '800 40px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(mul, 256, 366);
    });
    const face = new THREE.Mesh(new THREE.CircleGeometry(23.5, 40), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.15, envMapIntensity: 0.5 }));
    face.rotation.x = -Math.PI / 2; face.position.set(cx, H + 4.6, cz); outer.add(face);
    // 旋钮组（绕 Y 旋转）
    const grp = new THREE.Group();
    grp.position.set(cx, H + 5.2, cz);
    outer.add(grp);
    const knob = mesh(grp, knurlCapGeo(15, 11, 20), PM.black, 0, 5.5, 0);
    const top = mesh(grp, cyl(12.5, 12.5, 1.4, 28), PM.caseGrey, 0, 11.4, 0);
    // 白色指针线（指向 +Z 为 0）
    const line = mesh(grp, new THREE.BoxGeometry(2.4, 1.2, 11), PM.paper, 0, 12.2, 7.2);
    const hub = mesh(grp, cyl(4.2, 4.2, 1.8, 20), PM.brass, 0, 12.6, 0);
    dials[k] = { grp };
  });
  // 接线柱
  const pA = vPost(outer, -86, 42, H + 3, PM.black, 'a', { capR: 5.6, capH: 9.5 });
  const pB = vPost(outer, 86, 42, H + 3, PM.orange, 'b', { capR: 5.6, capH: 9.5 });
  // 铭牌
  const labTex = canvasTex(512, 110, (g, w, h) => {
    g.fillStyle = '#15181d'; rr(g, 0, 0, w, h, 12); g.fill();
    g.strokeStyle = '#c9a25a'; g.lineWidth = 4; rr(g, 5, 5, w - 10, h - 10, 9); g.stroke();
    g.fillStyle = '#f3ead2'; g.font = '800 46px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('ZX21  电阻箱  0~9999 Ω', w / 2, h / 2 + 2);
  });
  const lab = new THREE.Mesh(new THREE.PlaneGeometry(96, 20), new THREE.MeshStandardMaterial({ map: labTex, roughness: 0.6, metalness: 0.1, envMapIntensity: 0.4 }));
  lab.rotation.x = -Math.PI / 2; lab.position.set(0, H + 4.4, 46); outer.add(lab);

  const api = {
    group: outer, shadow, type: 'resistancebox', label: '电阻箱', spec: '0~9999 Ω',
    bounds: { hw: W / 2 + 6, hd: D / 2 + 6 }, topY: H + 34,
    termLocal: { a: pA.anchor.clone(), b: pB.anchor.clone() }, termIdx: { a: 0, b: 1 },
    localToWorld: (v) => outer.localToWorld(v.clone()), worldToLocal: (v) => outer.worldToLocal(v.clone()),
    d1: 0, d10: 0, d100: 0, d1000: 0, dials,
    getParams() { return { d1: api.d1, d10: api.d10, d100: api.d100, d1000: api.d1000 }; },
    getR() { return api.d1 + api.d10 * 10 + api.d100 * 100 + api.d1000 * 1000; },
    setDigit(k, v) {
      api[k] = Math.max(0, Math.min(9, Math.round(v)));
      const d = dials[k];
      if (d) d.grp.rotation.y = -(api[k] / 10) * TAU;
      api.spec = api.getR() + ' Ω';
    },
  };
  SPECS.forEach(([k]) => api.setDigit(k, 0));
  return api;
}

// ============================================================
//  10. 发光二极管模块（Ø5 LED + 200Ω 色环电阻）
// ============================================================
const LED_COLORS = {
  red: { body: 0xd51e2a, emissive: 0xff2a22, label: '红色 1.8 V' },
  green: { body: 0x1fae52, emissive: 0x2cff74, label: '绿色 2.1 V' },
  blue: { body: 0x2257d6, emissive: 0x3f86ff, label: '蓝色 3.1 V' },
};
export function buildLedPro(opts) {
  opts = opts || {};
  let color = LED_COLORS[opts.color] ? opts.color : 'red';
  const outer = new THREE.Group();
  const shadow = makeShadow(116, 72); outer.add(shadow);
  outer.add(baseBox(86, 16, 46, 5, PM.bakelite2, 0, 0));
  // 标签
  const labTex = canvasTex(512, 128, (g, w, h) => {
    g.fillStyle = '#1a1d22'; rr(g, 0, 0, w, h, 12); g.fill();
    g.strokeStyle = '#c9a25a'; g.lineWidth = 4; rr(g, 5, 5, w - 10, h - 10, 9); g.stroke();
    g.fillStyle = '#f3ead2'; g.font = '800 54px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('LED + 200 Ω', w / 2, h / 2 + 3);
  });
  const lab = new THREE.Mesh(new THREE.PlaneGeometry(62, 15.5), new THREE.MeshStandardMaterial({ map: labTex, roughness: 0.6, metalness: 0.1, envMapIntensity: 0.4 }));
  lab.rotation.x = -Math.PI / 2; lab.position.set(0, 16.25, 11); outer.add(lab);

  // 接线柱（+ 橙 左 / − 黑 右）
  const pP = vPost(outer, -35, 4, 16, PM.orange, '+', { capR: 5.2, capH: 9 });
  const pN = vPost(outer, 35, 4, 16, PM.black, '-', { capR: 5.2, capH: 9 });
  // + 标记
  const plusTex = canvasTex(64, 64, (g) => {
    g.clearRect(0, 0, 64, 64); g.strokeStyle = '#f5e9c8'; g.lineWidth = 8; g.lineCap = 'round';
    g.beginPath(); g.moveTo(32, 12); g.lineTo(32, 52); g.moveTo(12, 32); g.lineTo(52, 32); g.stroke();
  });
  const pm = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshBasicMaterial({ map: plusTex, transparent: true }));
  pm.rotation.x = -Math.PI / 2; pm.position.set(-35, 16.4, 17); outer.add(pm);

  // LED 本体（Ø5 环氧树脂圆顶 + 两根引脚）
  const ledX = -13, ledZ = -2;
  const ledMat = new THREE.MeshPhysicalMaterial({ color: LED_COLORS[color].body, roughness: 0.14, metalness: 0.02, transparent: true, opacity: 0.92, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.1, emissive: LED_COLORS[color].emissive, emissiveIntensity: 0.08 });
  const ledGrp = new THREE.Group(); ledGrp.position.set(ledX, 16, ledZ); ledGrp.scale.setScalar(1.25); outer.add(ledGrp);
  const ledCyl = mesh(ledGrp, cyl(2.6, 2.6, 4.2, 20), ledMat, 0, 13, 0);
  const ledDome = mesh(ledGrp, new THREE.SphereGeometry(2.6, 20, 14, 0, TAU, 0, Math.PI / 2), ledMat, 0, 15.1, 0);
  const rimLed = mesh(ledGrp, cyl(3.1, 3.1, 1.0, 20), ledMat, 0, 10.9, 0);
  // 内部支架/芯片
  const dieMat = new THREE.MeshStandardMaterial({ color: 0x7a2020, roughness: 0.5, emissive: LED_COLORS[color].emissive, emissiveIntensity: 0.2 });
  mesh(ledGrp, new THREE.BoxGeometry(2.0, 1.4, 2.0), dieMat, 0, 12.2, 0);
  // 两根钢引脚（一长一短）
  [-1, 1].forEach((sx) => {
    mesh(ledGrp, cyl(0.55, 0.55, 15, 8), PM.steel, sx * 1.8, 6.5, 0);
  });
  // 光晕
  const glowTex = canvasTex(128, 128, (g) => {
    const rg = g.createRadialGradient(64, 64, 1, 64, 64, 62);
    rg.addColorStop(0, 'rgba(255,255,255,.95)'); rg.addColorStop(0.35, 'rgba(255,255,255,.4)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rg; g.fillRect(0, 0, 128, 128);
  });
  const glowMat = new THREE.SpriteMaterial({ map: glowTex, color: LED_COLORS[color].emissive, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const glow = new THREE.Sprite(glowMat); glow.position.set(ledX, 30, ledZ + 2); glow.scale.set(30, 30, 1); glow.raycast = () => {}; outer.add(glow);
  const lamp = new THREE.PointLight(LED_COLORS[color].emissive, 0, 160, 2); lamp.position.set(ledX, 30, ledZ + 4); outer.add(lamp);

  // 200Ω 色环电阻（卧式，红红棕金）
  const rz = 8;
  const rgrp = new THREE.Group(); rgrp.position.set(15, 24, rz); rgrp.rotation.z = Math.PI / 2; outer.add(rgrp);
  mesh(rgrp, cyl(3.3, 3.3, 16, 18), new THREE.MeshStandardMaterial({ color: 0xd8c49a, roughness: 0.45, metalness: 0.05 }), 0, 0, 0);
  [[-5.2, 0xb3261e], [-2.4, 0xb3261e], [0.4, 0x6b3a1e], [4.8, 0xc9a227]].forEach(([yy, cc]) => {
    const band = mesh(rgrp, cyl(3.45, 3.45, 1.5, 18), new THREE.MeshStandardMaterial({ color: cc, roughness: 0.4, metalness: 0.1 }), 0, yy, 0);
  });
  [-1, 1].forEach((sx) => {
    mesh(rgrp, cyl(0.5, 0.5, 8, 8), PM.steel, 0, sx * 11, 0);
  });
  // 电阻引脚到端子
  const lead1 = mesh(outer, new THREE.BoxGeometry(2.0, 1.2, 16), PM.steel, 21, 24, 1);
  lead1.rotation.x = 0.5;

  let lit = 0, shown = 0, over = false, flip = false;
  function apply() {
    const b = Math.max(0, Math.min(1, shown));
    ledMat.emissiveIntensity = 0.08 + b * 2.6;
    glowMat.opacity = b * 0.82;
    glow.scale.setScalar(24 + b * 18);
    lamp.intensity = b * 1.4;
  }
  const api = {
    group: outer, shadow, type: 'led', label: '发光二极管', spec: '红色 1.8 V',
    bounds: { hw: 46, hd: 26 }, topY: 42,
    termLocal: { '+': pP.anchor.clone(), '-': pN.anchor.clone() }, termIdx: { '+': 0, '-': 1 },
    localToWorld: (v) => outer.localToWorld(v.clone()), worldToLocal: (v) => outer.worldToLocal(v.clone()),
    color, flip,
    getParams() { return { color: api.color, flip: api.flip }; },
    setColor(c) {
      if (!LED_COLORS[c]) return;
      color = c; api.color = c;
      const C = LED_COLORS[c];
      ledMat.color.setHex(C.body); ledMat.emissive.setHex(C.emissive);
      dieMat.emissive.setHex(C.emissive);
      glowMat.color.setHex(C.emissive); lamp.color.setHex(C.emissive);
      api.spec = C.label; apply();
    },
    setLit(rec) {
      if (!rec) { lit = 0; return; }
      lit = rec.i && Math.abs(rec.i) > 1e-4 ? Math.min(1, Math.abs(rec.i) / 0.02) : 0;
      over = !!rec.overload;
    },
    step(dt) {
      const d = lit - shown;
      if (Math.abs(d) < 0.004) { if (shown !== lit) { shown = lit; apply(); } return; }
      shown += d * Math.min(1, dt * 10); apply();
    },
    debugLed() { return { glowOpacity: +glowMat.opacity.toFixed(3), light: +lamp.intensity.toFixed(3), shown: +shown.toFixed(3) }; },
    getBrightness: () => shown,
  };
  api.setColor(color);
  return api;
}

// ============================================================
//  11. 插入式电阻箱（5 只铜插塞：6/6/4/4/2 Ω）
// ============================================================
const PLUG_COILS = [6, 6, 4, 4, 2];
export function buildPlugboxPro() {
  const outer = new THREE.Group();
  const shadow = makeShadow(200, 100); outer.add(shadow);
  const W = 170, D = 72, H = 18;
  outer.add(baseBox(W, H, D, 6, PM.bakelite, 0, 0));
  // 面板印刷
  const panelTex = canvasTex(1024, 432, (g, w, h) => {
    g.fillStyle = '#1c2026'; rr(g, 0, 0, w, h, 18); g.fill();
    g.strokeStyle = '#c9a25a'; g.lineWidth = 5; rr(g, 7, 7, w - 14, h - 14, 13); g.stroke();
    g.fillStyle = '#f2ead8'; g.font = '800 36px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('插入式电阻箱  J2360', w / 2, 52);
    // 五个插孔下方的阻值标注与连接线
    const xs = [210, 360, 510, 660, 810];
    g.strokeStyle = '#d7b46a'; g.lineWidth = 6;
    g.beginPath(); g.moveTo(70, 250); g.lineTo(954, 250); g.stroke();
    xs.forEach((x, i) => {
      g.fillStyle = '#15181d'; g.beginPath(); g.arc(x, 250, 30, 0, TAU); g.fill();
      g.strokeStyle = '#d7b46a'; g.lineWidth = 5; g.beginPath(); g.arc(x, 250, 31, 0, TAU); g.stroke();
      g.fillStyle = '#f2ead8'; g.font = '800 40px Arial, sans-serif'; g.textAlign = 'center';
      g.fillText(PLUG_COILS[i] + 'Ω', x, 330);
      g.fillStyle = '#9fb0c2'; g.font = '600 26px Arial, sans-serif';
      g.fillText('P' + (i + 1), x, 374);
    });
    g.fillStyle = '#f2ead8'; g.font = '800 44px Arial, sans-serif'; g.textAlign = 'center';
    g.fillText('A', 46, 250); g.fillText('B', 978, 250);
    g.fillStyle = '#9fb0c2'; g.font = '600 24px Arial, sans-serif'; g.textAlign = 'center';
    g.fillText('拔出插塞 → 该段电阻丝接入电路；插回 → 被铜塞短接', w / 2, 408);
  });
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(W - 10, D - 10), new THREE.MeshStandardMaterial({ map: panelTex, roughness: 0.55, metalness: 0.12, envMapIntensity: 0.5 }));
  panel.rotation.x = -Math.PI / 2; panel.position.set(0, H + 0.35, 0); outer.add(panel);

  const pA = vPost(outer, -78, 0, H, PM.black, 'A', { capR: 5.2, capH: 9 });
  const pB = vPost(outer, 78, 0, H, PM.orange, 'B', { capR: 5.2, capH: 9 });

  // 五个插塞组件
  const plugs = [];
  const plugMat = PM.brass;
  const handleMats = [PM.orange, PM.orange, PM.black, PM.black, PM.orange];
  const xs = [-48, -24, 0, 24, 48];
  xs.forEach((x, i) => {
    const g = new THREE.Group();
    g.position.set(x, H + 2.2, -4);
    outer.add(g);
    // 铜插孔座
    const ring = mesh(g, new THREE.TorusGeometry(6.0, 1.5, 8, 24), PM.brass, 0, 0.6, 0);
    ring.rotation.x = Math.PI / 2;
    const hole = mesh(g, cyl(5.2, 5.2, 1.2, 20), PM.charcoal, 0, 0.4, 0);
    // 插塞（可抬起/倾斜）
    const plug = new THREE.Group();
    g.add(plug);
    const stem = mesh(plug, cyl(4.4, 4.4, 10, 20), plugMat, 0, 5, 0);
    const collar = mesh(plug, cyl(5.6, 5.6, 2.2, 20), plugMat, 0, 10.2, 0);
    const knob = mesh(plug, knurlCapGeo(6.4, 12, 16), handleMats[i], 0, 17.5, 0);
    const top = mesh(plug, new THREE.SphereGeometry(5.2, 16, 10), handleMats[i], 0, 24, 0);
    // 点击拾取标记
    [stem, collar, knob, top].forEach((m) => { m.userData.role = 'plug'; m.userData.plugIndex = i; });
    plugs.push({ g, plug, ring, hole });
  });

  const state = [0, 0, 1, 1, 0];
  const api = {
    group: outer, shadow, type: 'plugbox', label: '插入式电阻箱', spec: '6/6/4/4/2 Ω',
    bounds: { hw: W / 2 + 6, hd: D / 2 + 6 }, topY: H + 42,
    termLocal: { A: pA.anchor.clone(), B: pB.anchor.clone() }, termIdx: { A: 0, B: 1 },
    localToWorld: (v) => outer.localToWorld(v.clone()), worldToLocal: (v) => outer.worldToLocal(v.clone()),
    state,
    getParams() { return { p1: state[0], p2: state[1], p3: state[2], p4: state[3], p5: state[4] }; },
    getR() { return PLUG_COILS.reduce((s, r, i) => s + (state[i] ? r : 0), 0); },
    setPlug(i, on) {
      state[i] = on ? 1 : 0;
      const p = plugs[i];
      if (on) { p.plug.position.set(0, 13, 0); p.plug.rotation.z = 0.32; p.plug.rotation.x = -0.18; }
      else { p.plug.position.set(0, 0, 0); p.plug.rotation.set(0, 0, 0); }
      api.spec = '接入 ' + api.getR() + ' Ω';
      api.spec = '6/6/4/4/2 Ω';
    },
    togglePlug(i) { api.setPlug(i, !state[i]); return state[i]; },
    debugPlugbox() { return { state: state.slice(), R: api.getR(), ys: plugs.map(p => +p.plug.position.y.toFixed(1)) }; },
  };
  state.forEach((v, i) => api.setPlug(i, !!v));
  return api;
}

// ============================================================
//  12. 小电动机 / 小风扇
// ============================================================
export function buildMotorPro() {
  const outer = new THREE.Group();
  const shadow = makeShadow(120, 90); outer.add(shadow);
  outer.add(baseBox(78, 16, 54, 5, PM.bakelite2, 0, 0));
  // 电机托架
  const bracket = mesh(outer, rboxGeo(46, 26, 4, 2, 0.4), PM.darkSteel, 0, 28, -18);
  mesh(outer, rboxGeo(4, 34, 30, 2, 0.4), PM.darkSteel, -22, 26, -8);
  mesh(outer, rboxGeo(4, 34, 30, 2, 0.4), PM.darkSteel, 22, 26, -8);
  // 电机钢壳（轴向 +Z）
  const can = mesh(outer, cyl(14, 14, 32, 28), PM.steel, 0, 36, -8);
  can.rotation.x = Math.PI / 2;
  const canBand = mesh(outer, cyl(14.4, 14.4, 5, 28), PM.darkSteel, 0, 36, -12);
  canBand.rotation.x = Math.PI / 2;
  // 后端盖（黑色 + 铜刷架）
  const rear = mesh(outer, cyl(12.6, 13.6, 5, 24), PM.charcoal, 0, 36, -26);
  rear.rotation.x = Math.PI / 2;
  // 前端盖 + 轴承
  const front = mesh(outer, cyl(13, 13, 4, 24), PM.caseGrey, 0, 36, 8);
  front.rotation.x = Math.PI / 2;
  const bearing = mesh(outer, cyl(4.2, 4.2, 3, 16), PM.brass, 0, 36, 10.5);
  bearing.rotation.x = Math.PI / 2;
  // 转轴
  const shaft = mesh(outer, cyl(2.2, 2.2, 26, 16), PM.chrome, 0, 36, 18);
  shaft.rotation.x = Math.PI / 2;
  // 风扇（三片橙色扇叶）
  const fan = new THREE.Group();
  fan.position.set(0, 36, 25);
  outer.add(fan);
  const hub = mesh(fan, cyl(4.6, 5.4, 6, 20), PM.charcoal, 0, 0, 0);
  hub.rotation.x = Math.PI / 2;
  const fanMat = new THREE.MeshStandardMaterial({ color: 0xe95726, roughness: 0.42, metalness: 0.02, envMapIntensity: 0.55, side: THREE.DoubleSide });
  for (let k = 0; k < 3; k++) {
    const blade = new THREE.Group();
    blade.rotation.z = k * TAU / 3;
    fan.add(blade);
    const s = new THREE.Shape();
    s.moveTo(2, -2.5); s.quadraticCurveTo(14, -7, 22, -1); s.quadraticCurveTo(24, 3, 20, 6); s.quadraticCurveTo(10, 7, 2, 2.5); s.closePath();
    const bg = new THREE.ExtrudeGeometry(s, { depth: 1.2, bevelEnabled: false });
    const bm = new THREE.Mesh(bg, fanMat); bm.position.z = -0.6; bm.rotation.x = 0.35; blade.add(bm);
  }
  // 接线柱
  const pP = vPost(outer, -30, 14, 16, PM.orange, '+', { capR: 5.2, capH: 9 });
  const pN = vPost(outer, 30, 14, 16, PM.black, '-', { capR: 5.2, capH: 9 });
  // 标签
  const labTex = canvasTex(512, 128, (g, w, h) => {
    g.fillStyle = '#1a1d22'; rr(g, 0, 0, w, h, 12); g.fill();
    g.strokeStyle = '#c9a25a'; g.lineWidth = 4; rr(g, 5, 5, w - 10, h - 10, 9); g.stroke();
    g.fillStyle = '#f3ead2'; g.font = '800 52px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('3 V  小电动机', w / 2, h / 2 + 3);
  });
  const lab = new THREE.Mesh(new THREE.PlaneGeometry(50, 12.5), new THREE.MeshStandardMaterial({ map: labTex, roughness: 0.6, metalness: 0.1, envMapIntensity: 0.4 }));
  lab.rotation.x = -Math.PI / 2; lab.position.set(0, 16.3, 15); outer.add(lab);

  let rpm = 0, omega = 0, reversed = false, stall = false, spinVel = 0;
  const api = {
    group: outer, shadow, type: 'motor', label: '小电动机', spec: '3 V 小风扇',
    bounds: { hw: 42, hd: 32 }, topY: 66,
    termLocal: { '+': pP.anchor.clone(), '-': pN.anchor.clone() }, termIdx: { '+': 0, '-': 1 },
    localToWorld: (v) => outer.localToWorld(v.clone()), worldToLocal: (v) => outer.worldToLocal(v.clone()),
    Rcoil: 5, noLoadI: 0.05, rpmPerV: 800,
    get stall() { return stall; },
    set stall(v) { stall = !!v; },
    getParams() { return { Rcoil: api.Rcoil, noLoadI: api.noLoadI, rpmPerV: api.rpmPerV, stall }; },
    setSpin(rec) {
      if (!rec) { rpm = 0; omega = 0; return; }
      rpm = rec.rpm || 0; omega = rec.omega || 0; reversed = !!rec.reversed;
      api.spec = Math.round(Math.abs(rpm)) + ' r/min';
    },
    step(dt) {
      const target = stall ? 0 : Math.min(26, Math.abs(omega) * 0.085);
      spinVel += (target - spinVel) * Math.min(1, dt * 3);
      fan.rotation.z += spinVel * dt * (reversed ? -1 : 1);
    },
    getFanRot: () => fan.rotation.z,
    debugMotor() { return { rpm, omega: +omega.toFixed(2), spinVel: +spinVel.toFixed(2), fanRot: +fan.rotation.z.toFixed(3), reversed, stall }; },
  };
  return api;
}

// ============================================================
//  导出：Pro 构建表 + 新增器材目录
// ============================================================
export const PRO_BUILDERS = {
  rheostat: buildRheostatPro,
  battery: buildBatteryPro,
  switch: buildSwitchPro,
  bulb: buildBulbPro,
  storage: buildStorageBatteryPro,
  resistor: buildResistorPro,
  power: buildPowerPro,
  resistancebox: buildResistanceBoxPro,
  led: buildLedPro,
  ammeter: buildAmmeterPro,
  voltmeter: buildVoltmeterPro,
  galvanometer: buildGalvanometerPro,
  spdt: buildSpdtPro,
  plugbox: buildPlugboxPro,
  motor: buildMotorPro,
};

export const PRO_ITEMS = [
  {
    type: 'galvanometer', label: '灵敏电流计', spec: 'J0409 · ±30 mA',
    desc: '零刻度在表盘中央：电流从 + 柱进、− 柱出向右偏，反接向左偏；用来演示电磁感应里的微小电流方向。',
    build: buildGalvanometerPro, ready: true,
  },
  {
    type: 'spdt', label: '单刀双掷开关', spec: '单刀双掷',
    desc: '三柱 1 / C / 2：点刀片（或参数面板）在 1—C 与 2—C 两路之间切换，可做双路控制与换向。',
    build: buildSpdtPro, ready: true,
  },
  {
    type: 'plugbox', label: '插入式电阻箱', spec: '6/6/4/4/2 Ω',
    desc: '五只铜插塞：拔出的那一段电阻丝接入电路，全插 = 0 Ω；点插塞拔插，接入阻值直接读得出。',
    build: buildPlugboxPro, ready: true,
  },
  {
    type: 'motor', label: '小电动机', spec: '3 V 小风扇',
    desc: '通电后扇叶按真实转速旋转，电流越大转得越快；反转接法扇叶反向，卡住时电流变大。',
    build: buildMotorPro, ready: true,
  },
];
