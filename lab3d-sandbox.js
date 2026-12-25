/*!
 * lab3d-sandbox.js —— 「电学沙盒 3D」应用层
 * ============================================================
 * 这一层只做三件事：① 搭出实验室（房间 + 实验桌）；② 把器材库里的器材放到桌上、
 * 拖动、选中、删除；③ 把参数面板 / 读数 / 标签 / 全屏接到这些状态上。
 * 器材本身的建模全在 `lab3d-kit.js` —— 以后加新器材不用改这个文件。
 *
 * 坐标：1 世界单位 = 1 mm。桌面【上表面】= y 0；桌子总高 740；地面 y = −740。
 * 器材 group 的局部原点就在底面中心 ⇒ 页面只改 position.x / z，y 恒为 0。
 */
import * as THREE from './assets/optics-three.min.js';
// 🔴 import 必须带版本号：不带的话这个子模块【没有缓存键】，改了 kit 页面看上去没变。
import { CATALOG, buildRheostat, buildSwitch, buildBattery, buildBulb, buildMeter,
  buildStorageBattery, buildResistor, buildPower,
  buildResistanceBox, buildRheoboard, buildLed, buildJoule, buildCalorimeter,
  buildPotentiometer, RBOARD_WIRES, DIM } from './lab3d-kit.js?build=32';
// Pro 器材库：重做的高精度器材 + 4 件新增器材（灵敏电流计 / 单刀双掷 / 插入式电阻箱 / 小电动机）
import { PRO_BUILDERS, PRO_ITEMS } from './lab3d-kit-pro.js?build=1';
const CATALOG_ALL = CATALOG.map((c) => {
  const k = c.key || c.type;
  return PRO_BUILDERS[k] ? Object.assign({}, c, { build: PRO_BUILDERS[k] }) : c;
}).concat(PRO_ITEMS);

const $ = (id) => document.getElementById(id);

// ============================================================
//  场景常量
// ============================================================
// 🔴🔴 「无限拓展的实验桌」：桌面不是固定尺寸，而是【随器材增长】的一张长桌。
//    旧版写死 1000×560，摆到第 5、6 件器材就得往桌沿外挤；器材又按 1:1 放大
//    2.2~2.8 倍，于是画面里「桌子小、元件大」，一点实验台的样子都没有。
//    现在的规则：
//      · 桌面最小 1680×1000（真实实验台），装不下就按 DESK_STEP 加宽 / 加深；
//      · 器材统一乘 KIT_SCALE（0.68）—— 变阻器宽 170 mm 占桌面 10%，
//        和真实「20 cm 变阻器摆 1.8 m 实验台」的比例对得上；
//      · 相机按桌面尺寸【自动取景】(fitDistance)，桌面永远铺满画面。
const DESK_MIN = { w: 1400, d: 1000 };
const DESK_STEP = 240;                                // 每次扩展的步长（拼板整齐）
const DESK = { w: DESK_MIN.w, d: DESK_MIN.d };        // 当前桌面（mm，中心在原点）
const DESK_MAX = { w: 3600, d: 2200 };                // 再大就出房间了（地面 5200×4200）
let gridOn = false;                                  // 桌面网格开关（buildTable 早于 state 声明，故独立存放）
const TABLE_T = 34;                                   // 台面厚度
const TABLE_H = 740;                                  // 桌面离地高度
const FLOOR_Y = -TABLE_H;
const KIT_SCALE = 0.68;                               // 器材整体缩放（相对 1:1 建模）
const EDGE = 14;                                      // 器材外缘离桌沿留的余量

// 器材半宽 / 半深（已乘 KIT_SCALE）。api.bounds 是 1:1 建模值，别直接拿来夹位置。
function boundsOf(it) {
  const b = (it && it.api && it.api.bounds) || { hw: 120, hd: 60 };
  const k = (it && it.scale) || KIT_SCALE;
  return { hw: b.hw * k, hd: b.hd * k };
}
function limitOf(it) {
  const b = boundsOf(it);
  return {
    x: Math.max(30, DESK.w / 2 - b.hw - EDGE),
    z: Math.max(30, DESK.d / 2 - b.hd - EDGE),
  };
}
// 台面上真正能摆东西的矩形（前沿 +z、后沿 −z）
function placeArea() {
  return { x: DESK.w / 2 - EDGE - 40, zFront: DESK.d / 2 - EDGE - 46, zBack: -(DESK.d / 2 - EDGE - 46) };
}

// ============================================================
//  渲染器 / 场景 / 相机
// ============================================================
const stageEl = $('stage');
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
if ('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;
// 实验室是「白墙 + 两排灯管」，线性渲染会直接顶到 255（实测画面 99.96% 的像素亮度 >40）。
// 用 ACES 把高光压下来，墙面才有层次。
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
// 参考站风格：纯深灰背景（无房间墙面 / 柜子 / 窗户 / 地砖），器材直接摆在深色台面上。
scene.background = new THREE.Color(0x17191d);
scene.fog = new THREE.Fog(0x17191d, 4200, 8200);

const camera = new THREE.PerspectiveCamera(40, 1.6, 1, 12000);

// 环境反射：自建 PMREM 摄影棚柔光箱（渐变穹顶 + 4 条高亮灯带 + 暖色地面反弹），
// 金属件（滑杆 / 滚花柱 / 绕线 / 铜片）才有真正的条形高光反射。
(function buildEnv() {
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = new THREE.Scene();
    // 渐变穹顶（顶点色）
    const domeGeo = new THREE.SphereGeometry(30, 32, 20);
    const pos = domeGeo.attributes.position, col = new Float32Array(pos.count * 3);
    const cTop = new THREE.Color(0xdfe8f5), cMid = new THREE.Color(0x3b4250), cBot = new THREE.Color(0x111316);
    const tmpC = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const t = Math.max(0, Math.min(1, pos.getY(i) / 30 * 0.5 + 0.5));
      if (t > 0.55) tmpC.copy(cMid).lerp(cTop, (t - 0.55) / 0.45);
      else tmpC.copy(cBot).lerp(cMid, t / 0.55);
      col[i * 3] = tmpC.r; col[i * 3 + 1] = tmpC.g; col[i * 3 + 2] = tmpC.b;
    }
    domeGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    env.add(new THREE.Mesh(domeGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
    // 柔光箱灯带（toneMapped:false 的高亮片）
    const boxMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(7.5, 7.8, 8.4), toneMapped: false, side: THREE.DoubleSide });
    const warmMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(6.4, 5.4, 4.2), toneMapped: false, side: THREE.DoubleSide });
    const coolMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.2, 5.2, 6.6), toneMapped: false, side: THREE.DoubleSide });
    const addBox = (w, h, mat, x, y, z) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      m.position.set(x, y, z); m.lookAt(0, 1.2, 0); env.add(m);
    };
    addBox(14, 2.2, boxMat, 0, 10, 3);
    addBox(10, 1.6, warmMat, -11, 5.5, 4);
    addBox(10, 1.6, coolMat, 11, 5.5, -3);
    addBox(12, 1.4, coolMat, 0, 4.5, -12);
    addBox(9, 1.2, boxMat, -4, 7.5, -8);
    // 地面暖反弹
    const bounce = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.16, 0.145, 0.12) }));
    bounce.rotation.x = -Math.PI / 2; bounce.position.y = -4; env.add(bounce);
    const rt = pmrem.fromScene(env, 0.035, 0.1, 100);
    scene.environment = rt.texture;
    try { pmrem.dispose(); } catch (_) {}
  } catch (e) { console.warn('[lab3d] env', e); }
})();

// ============================================================
//  实验室：地面 / 墙 / 柜子 / 窗 / 灯
// ============================================================
function tileTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const g = cv.getContext('2d');
  g.fillStyle = '#aeb7c1'; g.fillRect(0, 0, 256, 256);
  // 4×4 块瓷砖 + 缝隙
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const v = 168 + ((i * 7 + j * 13) % 5) * 5;
      g.fillStyle = 'rgb(' + v + ',' + (v + 4) + ',' + (v + 8) + ')';
      g.fillRect(i * 64 + 1.5, j * 64 + 1.5, 61, 61);
    }
  }
  g.strokeStyle = 'rgba(120,132,146,.55)';
  g.lineWidth = 2;
  for (let i = 0; i <= 4; i++) {
    g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64, 256); g.stroke();
    g.beginPath(); g.moveTo(0, i * 64); g.lineTo(256, i * 64); g.stroke();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 8);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const matFloor = new THREE.MeshStandardMaterial({ map: tileTexture(), roughness: 0.55, metalness: 0.08 });
const matWall = new THREE.MeshStandardMaterial({ color: 0xc6d2df, roughness: 0.92, metalness: 0.02 });
const matWallDark = new THREE.MeshStandardMaterial({ color: 0xa8b6c6, roughness: 0.9, metalness: 0.02 });
const matCabinet = new THREE.MeshStandardMaterial({ color: 0xb9c6d3, roughness: 0.72, metalness: 0.12 });
const matCabinetDark = new THREE.MeshStandardMaterial({ color: 0x8b9aa9, roughness: 0.7, metalness: 0.16 });
const matGlass = new THREE.MeshPhysicalMaterial({
  color: 0xd7ecf7, roughness: 0.06, metalness: 0.0, transparent: true, opacity: 0.22,
  side: THREE.DoubleSide, depthWrite: false,
});
const matWood = new THREE.MeshStandardMaterial({ color: 0x9a7452, roughness: 0.62, metalness: 0.06 });
const matTop = new THREE.MeshStandardMaterial({
  color: 0x1e2227, roughness: 0.72, metalness: 0.1, envMapIntensity: 0.38,
});
const matRim = new THREE.MeshStandardMaterial({ color: 0x131518, roughness: 0.68, metalness: 0.15, envMapIntensity: 0.35 });
const matLeg = new THREE.MeshStandardMaterial({ color: 0x7c8895, roughness: 0.42, metalness: 0.62 });
const matLamp = new THREE.MeshBasicMaterial({ color: 0xfff6e2 });

(function buildRoom() {
  // 参考站风格：去掉房间墙面 / 柜子 / 窗户 / 守则牌 / 天花板灯管，
  // 只留一块超大深色接地平面，承接器材的接触阴影，背景与台面之间靠明暗区分。
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(9000, 7000),
    new THREE.MeshStandardMaterial({ color: 0x1f1f1f, roughness: 0.92, metalness: 0.02 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = FLOOR_Y;
  scene.add(ground);
})();

// ============================================================
//  实验桌（可扩展：DESK 一变就重建，见 resizeDesk）
// ------------------------------------------------------------
// 结构 = 台面 + 木色包边 + 拼接缝 + 桌腿（按宽度分段）+ 横梁 + 下层隔板。
// 🔴 拼接缝是「无限拓展」的视觉线索：桌子变长时缝数跟着变多，
//    学生看到的是一条可以一直加长的实验台，而不是一张被拉变形的桌子。
// ============================================================
const tableGroup = new THREE.Group();
scene.add(tableGroup);
function clearGroup(g) {
  g.children.slice().forEach((o) => {
    g.remove(o);
    o.traverse((m) => {
      if (m.isMesh) {
        if (m.geometry && !m.geometry.userData.shared) m.geometry.dispose();
        if (m.material && m.material.map && !m.material.userData.shared) m.material.dispose();
      }
    });
  });
}
function buildTable() {
  clearGroup(tableGroup);
  const W = DESK.w, D = DESK.d;
  const top = new THREE.Mesh(new THREE.BoxGeometry(W, TABLE_T, D), matTop);
  top.position.y = -TABLE_T / 2;
  top.receiveShadow = true;
  top.userData.role = 'deskTop';
  tableGroup.add(top);
  // 深色包边（一圈，比台面高一点点）
  const rimY = 2;
  [[0, rimY, -D / 2 - 4, W + 16, 10, 8], [0, rimY, D / 2 + 4, W + 16, 10, 8],
   [-W / 2 - 4, rimY, 0, 8, 10, D + 16], [W / 2 + 4, rimY, 0, 8, 10, D + 16]]
    .forEach(([x, y, z, w, h, d]) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), matRim);
      m.position.set(x, y, z);
      tableGroup.add(m);
    });
  // 拼接缝：每 800 mm 一条
  const seamMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.85, metalness: 0.04 });
  for (let x = -W / 2 + 800; x < W / 2 - 40; x += 800) {
    const seam = new THREE.Mesh(new THREE.BoxGeometry(3, 0.6, D - 16), seamMat);
    seam.position.set(x, 0.2, 0);
    tableGroup.add(seam);
  }
  // 桌面网格（参考站「网格」开关，100 mm 一格；淡青灰，压在台面上方）
  if (gridOn) {
    const div = Math.max(4, Math.round(W / 100));
    const gh = new THREE.GridHelper(W, div, 0x46566a, 0x33404d);
    gh.scale.z = D / W;
    gh.position.y = 0.8;
    gh.material.transparent = true;
    gh.material.opacity = 0.5;
    gh.material.depthWrite = false;
    tableGroup.add(gh);
  }
  // 参考站风格：不露桌腿 / 横梁 / 下层隔板，台面像一块悬浮的实验台板。
}
buildTable();
// 桌面尺寸变化 ⇒ 重建 + 重新取景（器材的世界坐标不动，桌子绕中心长大）
function resizeDesk(w, d) {
  const nw = Math.min(DESK_MAX.w, Math.max(DESK_MIN.w, Math.round(w / DESK_STEP) * DESK_STEP));
  const nd = Math.min(DESK_MAX.d, Math.max(DESK_MIN.d, Math.round(d / DESK_STEP) * DESK_STEP));
  if (nw === DESK.w && nd === DESK.d) return false;
  DESK.w = nw; DESK.d = nd;
  buildTable();
  fitToDesk();
  return true;
}

// 灯光：暖白主光（带 2048 软阴影）+ 半球环境 + 冷补光 + 轮廓光
const hemi = new THREE.HemisphereLight(0xf3f5fa, 0x2c2a27, 0.42);
scene.add(hemi);
const key = new THREE.DirectionalLight(0xfff4e6, 1.8);
key.position.set(760, 1500, 980);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.left = -1500; key.shadow.camera.right = 1500;
key.shadow.camera.top = 1300; key.shadow.camera.bottom = -1300;
key.shadow.camera.near = 200; key.shadow.camera.far = 4200;
key.shadow.bias = -0.0006;
key.shadow.normalBias = 1.2;
key.shadow.radius = 4;
scene.add(key);
const fill = new THREE.DirectionalLight(0xcfdcf2, 0.38);
fill.position.set(-1100, 820, 760);
scene.add(fill);
const rim = new THREE.DirectionalLight(0xffffff, 0.55);
rim.position.set(180, 760, -1250);
scene.add(rim);

// ============================================================
//  相机（轨道）
// ============================================================
const cam = {
  yaw: -0.34, pitch: 0.30, dist: 2200,
  target: new THREE.Vector3(0, 150, 0),
  yawT: -0.34, pitchT: 0.30, distT: 2200,
  targetT: new THREE.Vector3(0, 150, 0),
};
// 视角只描述「从哪看」，距离一律由 fitDistance() 按桌面尺寸现算 ——
// 桌面会随器材增长，写死 dist 的话加几件器材桌子就出画了。
const VIEWS = {
  persp:   { yaw: -0.42, pitch: 0.39, k: 1.00, target: [0, 0, 0] },
  front:   { yaw: 0,     pitch: 0.19, k: 0.98, target: [0, 0, 0] },
  top:     { yaw: 0,     pitch: 1.05, k: 0.98, target: [0, 0, 0] },
  closeup: { yaw: -0.32, pitch: 0.33, k: 0.72, target: [0, 0, 0] },
};
// 取景：把 DESK 完整框进【没被器材箱挡住的那块画幅】里。
// 🔴 器材箱是舞台内的浮层（全屏里也在），它压着画面左侧约 210 px。
//    只按整幅画面取景的话，最左边那件器材永远躲在箱子后面 ——
//    所以可用宽度要扣掉这一段，再把桌子在画面上整体往右推半个被挡宽度。
const KIT_PX = 210;
function kitFrac() {
  const kb = $('kitbox');
  if (kb && kb.classList.contains('hide')) return 0.015;   // 器材箱收起 / 手机小屏：不再预留左侧宽度
  const cw = Math.max(620, canvas.clientWidth || 1200);
  return Math.min(0.26, KIT_PX / cw);
}
function itemsExtent() {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, maxH = 0;
  items.forEach((it) => {
    const b = boundsOf(it);
    const x = it.group.position.x, z = it.group.position.z;
    minX = Math.min(minX, x - b.hw); maxX = Math.max(maxX, x + b.hw);
    minZ = Math.min(minZ, z - b.hd); maxZ = Math.max(maxZ, z + b.hd);
    const ty = ((it.api && it.api.topY) || 120) * (it.scale || KIT_SCALE);
    maxH = Math.max(maxH, ty);
  });
  if (!items.length) return { cx: 0, cz: 0, w: 720, d: 460, h: 230 };
  return {
    cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2,
    w: Math.max(440, maxX - minX), d: Math.max(300, maxZ - minZ),
    h: Math.max(170, maxH),
  };
}
function fitFrame(pitch, k) {
  const fovV = (camera.fov * Math.PI) / 180;
  const f = kitFrac();
  const ex = itemsExtent();
  // 取景按【器材群】而不是整张桌面：只有一台变阻器时也要占画面 1/3 以上。
  const spanW = Math.max(430, ex.w * 1.06) / Math.max(0.5, 1 - f);
  const spanH = Math.max(300, ex.d * Math.sin(Math.max(0.12, pitch)) + ex.h * 0.9 + 155);
  const dW = (spanW / 2) / (Math.tan(fovV / 2) * Math.max(0.45, camera.aspect));
  const dH = (spanH / 2) / Math.tan(fovV / 2);
  return {
    dist: Math.max(dW, dH) * 1.03 * (k || 1),
    tx: ex.cx - (ex.w + 260) * f * 0.55,
    tz: ex.cz,
    ty: ex.h * 0.36,
  };
}
function applyView(name) {
  const v = VIEWS[name] || VIEWS.persp;
  state.view = name;
  const fr = fitFrame(v.pitch, v.k);
  cam.yawT = v.yaw; cam.pitchT = v.pitch;
  cam.distT = fr.dist;
  cam.targetT.set(fr.tx + (v.target[0] || 0), fr.ty + (v.target[1] || 0), fr.tz + (v.target[2] || 0));
  document.querySelectorAll('[data-view]').forEach((b) => {
    b.classList.toggle('on', b.dataset.view === name);
  });
}
// 器材变化 / 画幅变化 ⇒ 重新按器材群取景（平滑缓动，不跳视角）
function fitToDesk() {
  const v = VIEWS[state.view] || VIEWS.persp;
  const fr = fitFrame(v.pitch, v.k);
  cam.distT = fr.dist;
  cam.targetT.x = fr.tx + (v.target[0] || 0);
  cam.targetT.y = fr.ty + (v.target[1] || 0);
  cam.targetT.z = fr.tz + (v.target[2] || 0);
}
function updateCamera() {
  cam.yaw += (cam.yawT - cam.yaw) * 0.18;
  cam.pitch += (cam.pitchT - cam.pitch) * 0.18;
  cam.dist += (cam.distT - cam.dist) * 0.16;
  cam.target.lerp(cam.targetT, 0.18);
  const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  camera.position.set(
    cam.target.x + cam.dist * cp * Math.sin(cam.yaw),
    cam.target.y + cam.dist * sp,
    cam.target.z + cam.dist * cp * Math.cos(cam.yaw)
  );
  camera.lookAt(cam.target);
  camera.updateMatrixWorld(true);
}

// ============================================================
//  器材管理
// ============================================================
const state = {
  view: 'persp',
  // 🔴 器材名标签默认【关】：桌上摆一排器材、每个头顶挂个名字，把器材本身挡住了。
  //    要看名字点一下器材就行（参数面板里有名字），或在面板里勾上「器材名标签」。
  labels: false,
  shadow: true,
  selected: null,
  // —— 参考站式工具栏开关（阶段 2）——
  lockCam: false,     // 锁定视角：拖空白不再转/缩镜头
  showGrid: false,    // 桌面 25 mm 网格
  showCurrent: true,  // 电流流动动画（粒子预留，阶段 3 接）
  autoRead: true,     // 电表上方直接显示读数
  // —— 接线模式：connect=点柱接线（默认）；draw=按住拖出画线走向 ——
  wireMode: 'connect',
};
const items = [];          // { id, api, type, group, el, Rmax }
let itemSeq = 0;

const BUILDERS = {
  rheostat: buildRheostat, switch: buildSwitch, battery: buildBattery, bulb: buildBulb,
  ammeter: () => buildMeter({ kind: 'ammeter' }),
  voltmeter: () => buildMeter({ kind: 'voltmeter' }),
  storage: buildStorageBattery,
  resistor: () => buildResistor({ R: 10 }),
  power: buildPower,
  resistancebox: buildResistanceBox,
  rheoboard: buildRheoboard,
  led: () => buildLed({ color: 'red' }),
  joule: buildJoule,
  calorimeter: buildCalorimeter,
  potentiometer: buildPotentiometer,
};
// 🔴 卡片键（key）≠ 物理类型（type）：蓄电池、干电池组在 circuit-core 里都是
//    `battery`，但外观完全不同 ⇒ 器材库按 key 建卡片、求解按 type 认元件。
const META = {};
CATALOG_ALL.forEach((c) => { META[c.key || c.type] = c; });
const metaOf = (it) => META[it.key || it.type] || META[it.type] || { label: it.type };

// ── 有序排布 ──────────────────────────────────────────────────
// 规则：先按器材总宽定桌面宽度，再分行、每行【居中】摆；桌深不够就加长桌子。
// 🔴 旧版是一个从左往右的游标，器材永远贴着桌子左前沿堆 ⇒ 桌面明明很大，
//    东西却挤在角上。这里每次新增都【整桌重排一遍】，每行按实际总宽居中。
// 🔴 桌面尺寸【跟着内容走】：器材少时是一张普通实验台，器材多了自动变长 ——
//    这才是「无限拓展的实验桌」，而不是一张固定大桌子让器材缩在中间。
// 🔴 用户手动拖过的器材（auto=false）不参与重排，位置归他自己。
const ROW_MAX_W = 2200;      // 一行最多摆这么宽，超了才换行（能一行排开就一行，前后不遮挡）
const ROW_GAP = 58;
function relayoutAuto() {
  const autos = items.filter((it) => it.auto !== false);
  if (!autos.length) return;
  const bs = autos.map((o) => boundsOf(o));
  const gap = 52;
  const sumW = bs.reduce((s, b) => s + b.hw * 2, 0);
  // 目标行宽：器材多时自动折成 2~3 行紧凑矩阵（不再是 3600mm 的一字长蛇），
  // 器材群聚在画面中央，每件都能看清细节。
  let rowMax = Math.min(1160, Math.max(540, Math.sqrt(Math.max(1, sumW) * 430 * 1.5)));
  if (autos.length <= 2) rowMax = Math.max(rowMax, sumW + gap);
  const rows = [];
  let row = [], rowW = 0, rowH = 0;
  autos.forEach((o, i) => {
    const b = bs[i], w = b.hw * 2, h = b.hd * 2;
    if (row.length && rowW + gap + w > rowMax) {
      rows.push({ items: row, w: rowW, h: rowH });
      row = []; rowW = 0; rowH = 0;
    }
    if (row.length) rowW += gap;
    row.push(o); rowW += w; rowH = Math.max(rowH, h);
  });
  if (row.length) rows.push({ items: row, w: rowW, h: rowH });
  const widest = Math.max(...rows.map((r) => r.w));
  const totalD = rows.reduce((s, r) => s + r.h, 0) + gap * (rows.length - 1);
  const deskW = Math.max(DESK_MIN.w, widest + EDGE * 2 + 140);
  const deskD = Math.max(DESK_MIN.d, totalD + EDGE * 2 + 180);
  resizeDesk(deskW, deskD);
  let zc = -totalD / 2;
  rows.forEach((r) => {
    const maxHd = Math.max(...r.items.map((o) => boundsOf(o).hd));
    let cx = -r.w / 2;
    r.items.forEach((o, i) => {
      const b = boundsOf(o);
      const lim = limitOf(o);
      o.group.position.x = Math.max(-lim.x, Math.min(lim.x, cx + b.hw));
      o.group.position.z = Math.max(-lim.z, Math.min(lim.z, zc + maxHd + (r.h / 2 - maxHd)));
      cx += b.hw * 2 + gap;
      refreshWiresFor(o);
    });
    zc += r.h + gap;
  });
  applyView(state.view || 'persp');
}

// 器材「变宽」以后可能压到邻居身上（电池 2 节→3 节）：
// 先沿 x 找最近的空位，x 满了再往后一行，都不行就把桌子加大。只挪自己，不动别人。
function nudgeIfOverlap(item) {
  if (!item) return false;
  const b = boundsOf(item);
  const hit = (x, z) => items.some((it) => {
    if (it === item) return false;
    const o = boundsOf(it);
    return Math.abs(x - it.group.position.x) < b.hw + o.hw + 10 &&
           Math.abs(z - it.group.position.z) < b.hd + o.hd + 10;
  });
  const x0 = item.group.position.x, z0 = item.group.position.z;
  if (!hit(x0, z0)) return false;
  let lim = limitOf(item);
  for (let d = 20; d <= lim.x * 2; d += 20) {
    for (const sx of [1, -1]) {
      const x = x0 + sx * d;
      if (Math.abs(x) > lim.x) continue;
      if (!hit(x, z0)) {
        item.group.position.x = x;
        measureSolid(item);
        refreshWiresFor(item);
        toast('器材变宽了，给它挪了个位置');
        return true;
      }
    }
  }
  for (let d = 20; d <= DESK.d; d += 20) {
    const z = z0 - d;
    if (z < -lim.z) break;
    if (!hit(x0, z)) {
      item.group.position.z = z;
      refreshWiresFor(item);
      toast('器材变宽了，给它挪了个位置');
      return true;
    }
  }
  // 桌面实在挤不下 ⇒ 加长桌面，再整桌重排一遍
  if (resizeDesk(DESK.w + DESK_STEP * 2, DESK.d + DESK_STEP)) {
    relayoutAuto();
    refreshWiresFor(item);
    toast('桌面加长了，给器材腾出位置');
    return true;
  }
  return false;
}

function addItem(key, worldPos) {
  const before = historyPaused ? null : snapshotTable();
  const item = addItemRaw(key, worldPos);
  if (item && !historyPaused) pushMemento(before, snapshotTable(), '放上器材');
  return item;
}

function addItemRaw(key, worldPos) {
  const meta = META[key] || META[BUILDERS[key] ? key : ''];
  const build = (meta && meta.build) || BUILDERS[key] || (meta && BUILDERS[meta.type]);
  if (!build) { toast('这件器材还在开发中'); return null; }
  const api = build();
  const physType = (meta && meta.type) || key;
  const g = api.group;
  // 器材统一缩放：1:1 建模时变阻器只有 130 mm，放在 1680 mm 的桌上只剩一小截；
  // 放大 2.2 倍又显得「桌子小、元件大」。KIT_SCALE 取中间值，比例才对得上真实实验台。
  g.scale.setScalar(KIT_SCALE);
  // 真实投影：金属/胶木都投下软阴影；玻璃与接触影平面不投影
  g.traverse((o) => {
    if (!o.isMesh) return;
    if (o.userData.role === 'shadow') { o.castShadow = false; o.receiveShadow = false; return; }
    const m = o.material;
    const glass = (m && m.userData && m.userData.proGlass) || (m && m.transparent && m.opacity < 0.4);
    o.castShadow = !glass; o.receiveShadow = !glass;
  });
  scene.add(g);
  if (api.shadow) api.shadow.visible = state.shadow;

  itemSeq += 1;
  // 拖放过来的器材位置由用户定（auto=false，不参与自动重排）；点卡片放的由 relayoutAuto 摆。
  const item = { id: 'c' + itemSeq, api, type: physType, key, group: g, el: null, Rmax: 20,
    scale: KIT_SCALE, auto: !worldPos };
  items.push(item);
  if (worldPos) {
    const lim = limitOf(item);
    g.position.set(clamp(worldPos.x, -lim.x, lim.x), 0, clamp(worldPos.z, -lim.z, lim.z));
  } else {
    g.position.set(0, 0, 0);
    relayoutAuto();
  }
  measureSolid(item);
  buildLabel(item);
  select(item);
  syncUI();
  recompute();
  if (!worldPos) fitToDesk();
  if (!historyPaused) toast('放上了 ' + (meta ? meta.label : physType));
  return item;
}

function removeItem(item) {
  if (!item) return;
  const before = historyPaused ? null : snapshotTable();
  removeItemRaw(item);
  if (!historyPaused) pushMemento(before, snapshotTable(), '移除器材');
}

function removeItemRaw(item) {
  if (!item) return;
  const i = items.indexOf(item);
  if (i === -1) return;
  items.splice(i, 1);
  // 挂在这台器材上的导线一起剪掉（端点没了，导线留着就是断头线）
  wires.filter((w) => w.a.item === item || w.b.item === item)
    .forEach((w) => removeWireRaw(w.id));
  scene.remove(item.group);
  item.group.traverse((o) => {
    // 几何是每实例独立建的（绕线要按 slide 改顶点色），这里一并释放
    if (o.isMesh && o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
  });
  if (item.el && item.el.parentNode) item.el.parentNode.removeChild(item.el);
  if (item.tempEl && item.tempEl.parentNode) item.tempEl.parentNode.removeChild(item.tempEl);
  if (state.selected === item) state.selected = null;
  if (state.focusMeter === item) state.focusMeter = null;   // 放大表盘的那件被拿走了就退出放大
  syncUI();
  recompute();
  fitToDesk();
}

function clearAll() {
  const before = snapshotTable();
  clearAllRaw();
  pushMemento(before, snapshotTable(), '清空桌面');
}
function clearAllRaw() {
  items.slice().forEach(removeItemRaw);
  wires.slice().forEach((w) => removeWireRaw(w.id));
  cancelPending();
  selectWire(null);
  if (!historyPaused) toast('桌面已清空');
}

function select(item) {
  state.selected = item || null;
  // 🔴 点了器材就把参数面板摊开：用户要的是「点一下就能看到它的参数」，
  //    面板默认收起时，点器材只是高亮，参数藏在右上角一个小药丸后面，等于没有。
  const smallScr = typeof matchMedia === 'function' && matchMedia('(max-width:760px)').matches;
  if (item && !smallScr) setParamsOpen(true);
  syncUI();
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ============================================================
//  接线柱与导线
// ------------------------------------------------------------
// 这一版导线【只连形状，不通电流】：电源与求解内核还没进场，所以不做任何电气判断。
// 但连线这一层现在就要做对 —— 端点绑在「器材 + 柱号」上，器材一移动导线跟着走，
// 器材一删除导线一起消失。等电源进场时，只要把 wires 交给 circuit-core 求解即可。
// ============================================================
const wires = [];
let wireSeq = 0;
let pending = null;         // { item, term } —— 已选中一个柱、等第二个
let selectedWire = null;
let pendingMark = null;

// ============================================================
//  撤销 / 重做：整桌快照（器材位置/朝向 + 导线拓扑与颜色）
//  只记录结构类操作：摆放、移除、接线、拆线、移动、旋转、清空；
//  滑片阻值、开关开合、电表量程等参数微调不入栈。
// ============================================================
const undoStack = [];
const redoStack = [];
const HISTORY_LIMIT = 50;
let historyPaused = false;

function snapshotTable() {
  return {
    items: items.map((it) => ({
      id: it.id, key: it.key, type: it.type,
      x: it.group.position.x, z: it.group.position.z,
      rot: it.group.rotation.y, auto: !!it.auto,
    })),
    wires: wires.map((w) => ({
      ai: w.a.item.id, at: w.a.term, bi: w.b.item.id, bt: w.b.term, color: w.color,
      slack: w.slack, waypoints: w.waypoints || null,
    })),
  };
}

function pushMemento(before, after, label) {
  if (historyPaused) return;
  undoStack.push({ before, after, label });
  if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
  redoStack.length = 0;
  syncHistoryButtons();
}

function restoreTable(snap) {
  historyPaused = true;
  wires.slice().forEach((w) => removeWireRaw(w.id));
  items.slice().forEach((it) => removeItemRaw(it));
  const idMap = {};
  snap.items.forEach((s) => {
    const it = addItemRaw(s.key, s.auto ? null : { x: s.x, z: s.z });
    if (!it) return;
    idMap[s.id] = it;
    it.group.rotation.y = s.rot;
    it.auto = s.auto;
    measureSolid(it);
  });
  snap.wires.forEach((wd) => {
    const A = idMap[wd.ai], B = idMap[wd.bi];
    if (A && B) addWireRaw({ item: A, term: wd.at }, { item: B, term: wd.bt }, wd.color,
      { slack: wd.slack, waypoints: wd.waypoints });
  });
  historyPaused = false;
  selectWire(null);
  syncUI();
  recompute();
}

function undoHistory() {
  const m = undoStack.pop();
  if (!m) { toast('没有可撤销的操作'); return; }
  restoreTable(m.before);
  redoStack.push(m);
  syncHistoryButtons();
  toast('已撤销：' + m.label);
}

function redoHistory() {
  const m = redoStack.pop();
  if (!m) { toast('没有可重做的操作'); return; }
  restoreTable(m.after);
  undoStack.push(m);
  syncHistoryButtons();
  toast('已重做：' + m.label);
}

function syncHistoryButtons() {
  const u = $('heUndo'), r = $('heRedo');
  if (u) u.disabled = !undoStack.length;
  if (r) r.disabled = !redoStack.length;
}

// 导线颜色：真实实验台上一把导线就这几种颜色，学生靠颜色区分「哪根接哪」。
// 每种颜色一份共享材质（不是每根一份），改色只换 material 引用。
const WIRE_COLORS = [
  { id: 'red', name: '红', hex: 0xb03a2e },
  { id: 'black', name: '黑', hex: 0x22272f },
  { id: 'blue', name: '蓝', hex: 0x2563eb },
  { id: 'yellow', name: '黄', hex: 0xc99a12 },
  { id: 'green', name: '绿', hex: 0x1f8a4c },
  { id: 'white', name: '白', hex: 0xe8e6df },
];
// 导线长度三档（参考站：短 150 / 中 270 / 长 400 mm）。
// 本地用松弛弧幅近似：档越长，桌面段中间的自然弧度越大。
const WIRE_LENGTHS = [
  { id: 'short', label: '短', mm: 150, bulge: 0.22 },
  { id: 'mid', label: '中', mm: 270, bulge: 0.62 },
  { id: 'long', label: '长', mm: 400, bulge: 1.05 },
];
const wireMats = {}, wireMatsSel = {};
WIRE_COLORS.forEach((c) => {
  wireMats[c.id] = new THREE.MeshStandardMaterial({ color: c.hex, roughness: 0.48, metalness: 0.22 });
  // 选中态用【同一颜色的亮版】而不是统一橙色：否则选中时改颜色根本看不出变化
  // （实测：换成蓝色后材质仍是高亮色，学生以为没生效）。
  const bright = new THREE.Color(c.hex).lerp(new THREE.Color(0xffffff), 0.42);
  wireMatsSel[c.id] = new THREE.MeshStandardMaterial({
    color: bright, roughness: 0.36, metalness: 0.2,
    emissive: new THREE.Color(c.hex).multiplyScalar(0.35),
  });
});
const wireMatOf = (w) => wireMats[(w && w.color) || 'red'] || wireMats.red;
const wireMatSelOf = (w) => wireMatsSel[(w && w.color) || 'red'] || wireMatsSel.red;

// 选中导线时弹出的颜色选择（六种导线，与参考站一致）
const wireColorsEl = $('wireColors');
const wcRow = $('wcRow');
WIRE_COLORS.forEach((c) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'wc-swatch';
  b.dataset.c = c.id;
  b.title = c.name;
  b.style.background = '#' + c.hex.toString(16).padStart(6, '0');
  b.addEventListener('click', () => {
    const w = wires.find((x) => x.id === selectedWire);
    if (!w) return;
    w.color = c.id;
    w.mesh.material = (selectedWire === w.id) ? wireMatSelOf(w) : wireMatOf(w);
    refreshWireColors();
  });
  wcRow.appendChild(b);
});
// 选中导线时弹出的长度三档（短 150 / 中 270 / 长 400 mm）
const wcLenRow = $('wcLenRow');
WIRE_LENGTHS.forEach((l) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'wc-pill';
  b.dataset.l = l.id;
  b.textContent = l.label;
  b.title = l.mm + ' mm';
  b.addEventListener('click', () => {
    const w = wires.find((x) => x.id === selectedWire);
    if (!w) return;
    w.slack = l.id;
    rebuildWire(w);
    refreshWireColors();
  });
  wcLenRow.appendChild(b);
});
function refreshWireColors() {
  if (!wireColorsEl) return;
  const w = wires.find((x) => x.id === selectedWire);
  wireColorsEl.hidden = !w;
  if (!w) return;
  wcRow.querySelectorAll('.wc-swatch').forEach((s) => s.classList.toggle('on', s.dataset.c === w.color));
  wcLenRow.querySelectorAll('.wc-pill').forEach((p) => p.classList.toggle('on', p.dataset.l === (w.slack || 'mid')));
}

(function buildPendingMark() {
  const g = new THREE.Group();
  const ball = new THREE.Mesh(new THREE.SphereGeometry(4.2, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0x67e8f9 }));
  g.add(ball);
  const ring = new THREE.Mesh(new THREE.RingGeometry(7.5, 10.5, 26),
    new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.6, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2;
  g.add(ring);
  g.visible = false;
  scene.add(g);
  pendingMark = g;
})();

const wireMatPrev = new THREE.MeshStandardMaterial({
  color: 0x22d3ee, roughness: 0.4, metalness: 0.2, transparent: true, opacity: 0.7,
});
let previewWire = null;
function showPreview(p1, p2, dir1, dir2, skipA, skipB) {
  if (!previewWire) {
    previewWire = new THREE.Mesh(new THREE.BufferGeometry(), wireMatPrev);
    previewWire.visible = false;
    scene.add(previewWire);
  }
  if (previewWire.geometry) previewWire.geometry.dispose();
  previewWire.geometry = wireGeoFor(p1, p2, 1, skipA || null, skipB || null, dir1, dir2);
  previewWire.visible = true;
}
function hidePreview() { if (previewWire) previewWire.visible = false; }

// 接线柱的「外法线」：导线离开这根柱子时必须朝这个方向走。
// 🔴 这一条不能想当然地用「器材中心 → 柱子」：
//    电流表的三根柱子在【前面排成一排】，从中心连出去的话，左右两根得到的是
//    两个斜向（±x 偏多），导线就从表的左/右侧面钻出去，再绕到表后面——
//    这正是用户说的「线总是跑到电表后面」。真实的情况是：三根柱子的线
//    一律朝【正前方】出来，落在接线板上，再从表前沿翻到桌面。
//    判据：柱子在包围盒【边上】（干电池那种横着支出来的柱）⇒ 沿那一侧；
//          柱子排成一条横排（仪表、开关）⇒ 垂直于那一排、朝外。
function exitDir(item, p) {
  const s = item.solid;
  const cx = item.group.position.x + (s ? s.cx : 0);
  const cz = item.group.position.z + (s ? s.cz : 0);
  if (s) {
    const rx = Math.abs(p.x - cx) / Math.max(1, s.hw);
    const rz = Math.abs(p.z - cz) / Math.max(1, s.hd);
    // 柱子本身就顶在包围盒边缘上 ⇒ 它是「横着支出来」的柱（干电池）
    if (rx > 0.86 && rx >= rz && Math.abs(p.x - cx) > 4) {
      return new THREE.Vector3(Math.sign(p.x - cx), 0, 0);
    }
    if (rz > 0.86 && rz > rx && Math.abs(p.z - cz) > 4) {
      return new THREE.Vector3(0, 0, Math.sign(p.z - cz));
    }
  }
  const terms = (item.api && item.api.termLocal) ? Object.keys(item.api.termLocal) : [];
  if (terms.length >= 2) {
    let xMin = Infinity, xMax = -Infinity, zMin = Infinity, zMax = -Infinity;
    terms.forEach((t) => {
      const v = termWorld(item, t);
      if (v.x < xMin) xMin = v.x;
      if (v.x > xMax) xMax = v.x;
      if (v.z < zMin) zMin = v.z;
      if (v.z > zMax) zMax = v.z;
    });
    // 一整排柱子的 z 都一样 ⇒ 它们都在器材的「正面」，出线方向就是正前方
    if (zMax - zMin < 8 && Math.abs(p.z - cz) > 8) {
      return new THREE.Vector3(0, 0, Math.sign(p.z - cz));
    }
    if (xMax - xMin < 8 && Math.abs(p.x - cx) > 8) {
      return new THREE.Vector3(Math.sign(p.x - cx), 0, 0);
    }
  }
  // 兜底（滑动变阻器这种四面都有柱的）：中心→柱子，吸附到主轴而不是取斜向，
  // 斜向出门会让导线绕出一圈弧，看着像在桌上画圈。
  const dx = p.x - cx, dz = p.z - cz;
  if (Math.abs(dx) < 1e-3 && Math.abs(dz) < 1e-3) return new THREE.Vector3(0, 0, 1);
  if (Math.abs(dx) >= Math.abs(dz)) return new THREE.Vector3(Math.sign(dx), 0, 0);
  return new THREE.Vector3(0, 0, Math.sign(dz));
}

function termWorld(item, term) {
  const v = item.api.termLocal[term].clone();
  item.group.localToWorld(v);
  return v;
}

// 接线柱的真实压接位置：柱帽【底面】外侧的金属片上。
// 导线从柱帽里穿出来是用户明确指出的错误；现在量出柱帽网格的世界包围盒，
// 把金属片放在帽底，导线只接到片端 —— 塑料帽在上、金属片在下，像真器材一样压紧。
//
// 🔴 柱子有两种方向，不能一律按「竖直柱」算：
//    电流表/电压表是竖直的滚花帽（帽轴 +y），干电池是【水平伸出】的柱子（帽轴 ±x）。
//    只取包围盒 min.y 当「帽底」的话，水平柱的帽底其实是柱子的【侧面】，
//    垫圈会横着飘在柱子下面。这里改成：从柱帽的局部长轴算出它的真实轴线，
//    垫圈就套在【贴器材那一端】的轴上，铜片沿垂直于轴线的方向伸出去。
const WIRE_LUG_MAT = new THREE.MeshStandardMaterial({
  color: 0xc8d0d8, roughness: 0.28, metalness: 0.78,
});
const _hwSize = new THREE.Vector3();
const _hwBox = new THREE.Box3();
const _hwCenter = new THREE.Vector3();
function terminalHardware(item, term) {
  const anchor = termWorld(item, term);
  let cap = null;
  item.group.traverse((o) => {
    if (!cap && o.isMesh && o.userData && o.userData.termId === term) cap = o;
  });
  let radius = 6;
  let halfLen = 6;
  let axis = new THREE.Vector3(0, 1, 0);
  const ringC = anchor.clone();
  const capC = anchor.clone();
  // 铜片伸出的方向：一律沿柱子朝外。
  // 🔴 别把水平柱的铜片掰成「垂直于柱轴」：干电池的两根柱子在机身两侧，
  //    垂直方向正好是机身内部，导线一出门就落在机身包围盒里，
  //    避障会把这一整段抬到电池顶上 —— 屏幕上就是柱子上方拱一个圈再垂下来。
  const out = exitDir(item, anchor);
  if (cap) {
    cap.updateWorldMatrix(true, false);
    _hwBox.setFromObject(cap);
    if (!_hwBox.isEmpty()) {
      _hwBox.getCenter(_hwCenter);
      capC.copy(_hwCenter);
      _hwBox.getSize(_hwSize);
      // 柱帽是一段圆柱：世界尺寸里最长的那条边就是它的轴线方向。
      if (!cap.geometry.boundingBox) cap.geometry.computeBoundingBox();
      const lb = cap.geometry.boundingBox;
      const m = cap.matrixWorld.elements;
      const cand = [
        { v: new THREE.Vector3(m[0], m[1], m[2]), len: lb.max.x - lb.min.x },
        { v: new THREE.Vector3(m[4], m[5], m[6]), len: lb.max.y - lb.min.y },
        { v: new THREE.Vector3(m[8], m[9], m[10]), len: lb.max.z - lb.min.z },
      ].sort((a2, b2) => b2.len - a2.len);
      if (cand[0].v.lengthSq() > 1e-6) axis = cand[0].v.normalize(); else axis.set(0, 1, 0);
      // 🔴 局部轴的方向和世界 ±方向没有固定关系（圆柱转 90° 后 +y 可能指向 −x），
      //    必须统一掰成【朝外】：竖直柱朝上、水平柱朝背离器材的一侧。
      //    不掰的话垫圈会跑到柱帽的外端，看上去像套在帽尖上。
      if (Math.abs(axis.y) > 0.7) {
        if (axis.y < 0) axis.negate();
      } else if (axis.dot(out) < 0) {
        axis.negate();
      }
      const ss = [_hwSize.x, _hwSize.y, _hwSize.z].sort((a2, b2) => a2 - b2);
      radius = (ss[0] + ss[1]) / 4;                 // 两个短边的平均半径
      halfLen = ss[2] / 2;
      // 垫圈套在「贴器材那一端」：帽轴朝外，所以往 −axis 退半个帽长再抬 1.2
      ringC.copy(_hwCenter).addScaledVector(axis, -(halfLen - 1.2));
    }
  }
  radius = Math.max(4.2, Math.min(9.5, radius));
  const y = ringC.y;
  const center = new THREE.Vector3(ringC.x, y, ringC.z);
  const tabLen = 7.5 + radius * 1.15;
  // 铜片的起点：竖直柱从垫圈外缘起步（压在帽檐下面）；
  // 水平柱从【柱帽外端面】起步 —— 从垫圈起步的话整片铜片都埋在柱帽里，屏幕上看不见。
  const horiz = Math.abs(axis.y) <= 0.7;
  const tabBase = horiz ? capC.clone() : center.clone();
  const tabStart = horiz ? halfLen : radius - 0.7;
  const point = tabBase.clone().addScaledVector(out, tabStart + tabLen);
  return {
    anchor, point, out, y,
    center, axis, radius, tabLen, tabBase, tabStart,
  };
}

// 每根导线两端各一块压接片：环形垫片 + 伸向帽外的扁铜片
// 🔴 垫圈要【比柱帽大一圈】才看得见：和帽子一样大就被整个压住了，
//    屏幕上只剩一根线头贴在柱子旁边，看不出「压在帽子下面」。
const _qTmp = new THREE.Quaternion();
const _zAxis = new THREE.Vector3(0, 0, 1);
function makeWireLug(item, term, h, wireId) {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(h.radius * 1.18, Math.max(1.05, h.radius * 0.2), 8, 26),
    WIRE_LUG_MAT);
  // 圆环默认绕 z 轴，转到柱帽的轴线上（竖直柱就平躺、水平柱就立起来套在柱子上）
  ring.quaternion.copy(_qTmp.setFromUnitVectors(_zAxis, h.axis));
  ring.position.copy(h.center);
  g.add(ring);
  const tab = new THREE.Mesh(
    new THREE.BoxGeometry(h.tabLen, 1.35, Math.max(4.8, h.radius * 1.05)),
    WIRE_LUG_MAT);
  tab.position.copy(h.tabBase).addScaledVector(h.out, h.tabStart + h.tabLen / 2);
  tab.rotation.y = -Math.atan2(h.out.z, h.out.x);
  g.add(tab);
  // 压接片本身也能被点中：点它等于点这根导线
  g.traverse((o) => { o.userData.wireId = wireId; });
  return g;
}

// 鼠标没落在接线柱上时的临时终点：优先搭在鼠标下面的器材表面，
// 再不行才落到桌面；两者都不会让预览线钻进器材内部。
function freeWireEnd(clientX, clientY, hit, fromY) {
  const p = tablePoint(clientX, clientY);
  let x, z, y;
  if (p) { x = p.x; z = p.z; y = WIRE_G; }
  else {
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(fromY || WIRE_G));
    setRay(clientX, clientY);
    if (!raycaster.ray.intersectPlane(plane, p)) return null;
    x = p.x; z = p.z; y = fromY || WIRE_G;
  }
  // 鼠标射线其实先命中了器材：终点压在那个命中点上，并留出导线半径。
  if (hit && hit.item && hit.point) {
    x = hit.point.x; z = hit.point.z;
    y = Math.max(y, hit.point.y + WIRE_R * 0.55);
  }
  y = Math.max(y, clearanceAt(x, z, null, null));
  return new THREE.Vector3(x, y, z);
}

function previewToPointer(from, clientX, clientY, hit) {
  const hA = terminalHardware(from.item, from.term);
  let end = null, outB = new THREE.Vector3(), endItem = null;
  if (hit && hit.term && !(hit.item === from.item && hit.term === from.term)) {
    const hB = terminalHardware(hit.item, hit.term);
    end = hB.point; outB = hB.out; endItem = hit.item;
  } else {
    end = freeWireEnd(clientX, clientY, hit, hA.point.y);
  }
  if (end) showPreview(hA.point, end, hA.out, outB, from.item, endItem);
}

// ── 导线几何 ──────────────────────────────────────────────────
// 🔴🔴 导线到底该怎么走 —— 按「一根真实的软线」来建模，不是「两点之间连条线」。
//
//    真实的接法（用户的原话）：线从接线柱的铜片下出来 → 落在仪表那块接线板上 →
//    顺着板子走到表的前沿 → 从边缘翻下去垂到桌面 → 在桌面上绕过挡路的器材 →
//    再从另一台表的前沿翻上去、落在它的接线板上 → 接到柱子。
//    它【不会】穿进任何壳体，也【不会】跑到器材背后。
//
//    之前两版都错在同一处：把器材当成一个「实心大矩形」，于是柱到柱的直线
//    一进矩形就得绕行/抬高，导线被逼着从侧面出去再绕到表背后，或者被抬到
//    表顶上方 200 mm 再从壳里穿出来。
//
//    这一版把「器材」拆成两个概念，问题就没了：
//      · 障碍（挡住去路的）：只有【别的】器材，以及端点器材「柱子背后」的那半边；
//      · 承托面（线搭在上面）：柱子脚下的那块板 / 桌面 —— 由 raycast 量出来，
//        不是猜的。端点器材的【柱子这一侧】是敞开的，导线可以贴着自己的底座走。
//
//    于是同一台表两根柱之间的短线，就是「贴着接线板走的一小段弧」，
//    长线则是「下桌 → 绕过别的器材 → 上来」，从任何角度看都是对的。
const WIRE_R = 1.9;
const WIRE_G = 3.5;           // 桌面段离台面的高度（≈ 导线半径 ×1.9：
                              // CatmullRom 在两端会下冲一点，抬到 5.6 才不会陷进台面）
const WIRE_PAD = WIRE_R + 7; // 绕行时离别的器材轮廓留 7 mm（软线不贴着壳走，也不把桌面切成迷宫）
const WIRE_STEP = 6;          // 折线重采样步长（mm）：y 的过渡要靠它来铺开
const WIRE_SLOPE = 1.0;       // 导线允许的最大爬升斜率（1 = 45°，软线不会更陡）
// 电流流动粒子：沿线移动的琥珀色小珠
const beadGeo = new THREE.SphereGeometry(WIRE_R * 0.92, 12, 8);
const beadMat = new THREE.MeshBasicMaterial({ color: 0xffd166 });
const BEADS_PER_WIRE = 4;
// 某个桌面位置上「至少要抬到多高」才能从器材上面跨过去（给自由端预览用）。
function clearanceAt(x, z, skipA, skipB, skipPts) {
  let y = 0;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it.solid) continue;
    const s = it.solid;
    if (it === skipA || it === skipB) {
      const p = it === skipA ? (skipPts && skipPts[0]) : (skipPts && skipPts[1]);
      if (!p || Math.hypot(x - p.x, z - p.z) < 24) continue;
    }
    if (Math.abs(x - (it.group.position.x + s.cx)) < s.hw + 3 &&
        Math.abs(z - (it.group.position.z + s.cz)) < s.hd + 3) {
      if (s.top + WIRE_R + 1.5 > y) y = s.top + WIRE_R + 1.5;
    }
  }
  return y;
}

// 器材的桌面投影（膨胀 pad）—— 导线绕行时的障碍
function wireRect(it, pad) {
  const s = it && it.solid;
  if (!s) return null;
  const cx = it.group.position.x + s.cx;
  const cz = it.group.position.z + s.cz;
  return {
    minX: cx - s.hw - pad, maxX: cx + s.hw + pad,
    minZ: cz - s.hd - pad, maxZ: cz + s.hd + pad,
  };
}

// 线段是否真的穿过矩形内部（只擦过角、或端点落在边上不算）
function segCrossRect(x1, z1, x2, z2, r, minSpan) {
  const dx = x2 - x1, dz = z2 - z1;
  let t0 = 0, t1 = 1;
  const ps = [[-dx, x1 - r.minX], [dx, r.maxX - x1], [-dz, z1 - r.minZ], [dz, r.maxZ - z1]];
  for (let i = 0; i < 4; i++) {
    const p = ps[i][0], q = ps[i][1];
    if (Math.abs(p) < 1e-9) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
    else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return (t1 - t0) * Math.hypot(dx, dz) > (minSpan == null ? 0.8 : minSpan);
}

// 线离开器材的落脚点：柱子跟前 13 mm，落在【柱子脚下那个面】上。
// 🔴 不能落到桌面（WIRE_G）！仪表的柱子长在一块接线板上，柱端正下方就是那块板，
//    落到桌面等于穿过板子 / 从底座里钻出来 —— 这正是之前「线像从壳里冒出来」的根。
//    那个面的高度用 raycast 量（见 deckUnder），不猜。
const WIRE_LEAVE = 2;

function inRect(q, r, m) {
  if (!r) return false;
  const p = m || 0;
  return q.x >= r.minX - p && q.x <= r.maxX + p && q.z >= r.minZ - p && q.z <= r.maxZ + p;
}

// 柱子脚下那个「承托面」的高度：从柱子跟前垂直往下打一条射线，命中谁就是谁。
// 仪表 → 绿接线板；干电池 → 桌面（柱子在托架外侧悬空）；打空 → 桌面。
// 🔴 结果按「柱子跟前的本地坐标」缓存：拖动器材时导线每帧重建，
//    不缓存的话每帧要打十几条射线（一个场景 5 根线 = 10 条/帧）。
//    承托面高度和器材在桌面上的位置无关，所以本地坐标就能当键。
const _deckRay = new THREE.Raycaster();
const _deckDown = new THREE.Vector3(0, -1, 0);
const _deckFrom = new THREE.Vector3();
const _deckLocal = new THREE.Vector3();
function deckUnder(item, x, y, z) {
  if (!item || !item.group) return null;
  _deckLocal.set(x, 0, z);
  item.group.worldToLocal(_deckLocal);
  const key = Math.round(_deckLocal.x / 2) + '_' + Math.round(_deckLocal.z / 2);
  if (!item._deck) item._deck = {};
  if (item._deck[key] !== undefined) return item._deck[key];
  _deckFrom.set(x, y + 1, z);
  _deckRay.set(_deckFrom, _deckDown);
  _deckRay.near = 0;
  _deckRay.far = 800;
  const hits = _deckRay.intersectObject(item.group, true);
  let res = null;
  for (let i = 0; i < hits.length; i++) {
    const o = hits[i].object;
    if (!o.isMesh) continue;
    if (o.userData && o.userData.termId) continue;      // 柱帽自己不算承托面
    res = hits[i].point.y;
    break;
  }
  item._deck[key] = res;
  return res;
}

// 端点器材的障碍：把【柱子所在的那一侧】从矩形里切掉，留一条能走的空档。
// 这样导线才能「贴着自己的底座/接线板」从柱子走到板子边缘，而不是被迫绕到侧面、
// 绕到背后（之前就是这么绕出去的）。
function postSideRect(item, p, out, pad) {
  const r = wireRect(item, pad);
  if (!r) return null;
  if (Math.abs(out.x) >= Math.abs(out.z)) {
    if (out.x > 0) r.maxX = Math.min(r.maxX, p.x - 5);
    else r.minX = Math.max(r.minX, p.x + 5);
  } else {
    if (out.z > 0) r.maxZ = Math.min(r.maxZ, p.z - 5);
    else r.minZ = Math.max(r.minZ, p.z + 5);
  }
  if (r.maxX - r.minX < 6 || r.maxZ - r.minZ < 6) return null;
  return r;
}

// 一根导线两端的「地盘」信息：真实轮廓（判断搭在哪个面上）、敞开的条带（障碍）、
// 以及承托面高度。
function endpointInfo(item, p, out) {
  if (!item) return null;
  const rect = wireRect(item, 0);
  const clip = postSideRect(item, p, out, 4);
  const tab = p.clone().addScaledVector(out, WIRE_LEAVE);
  let deck = WIRE_G;
  const hy = deckUnder(item, tab.x, p.y, tab.z);
  if (hy != null) deck = Math.max(WIRE_G, hy + WIRE_R * 0.85);
  return { rect, clip, deck };
}

// 这个桌面位置上，线该躺在多高：桌面 / 端点器材的承托面 / 别的器材顶上（兜底）
function wireYAt(q, eA, eB, skipA, skipB) {
  let y = WIRE_G;
  if (eA && inRect(q, eA.rect)) y = Math.max(y, eA.deck);
  if (eB && inRect(q, eB.rect)) y = Math.max(y, eB.deck);
  const c = clearanceOverOthers(q.x, q.z, skipA, skipB);
  if (c > y) y = c;
  return y;
}

// 折线按固定步长重采样（只算 XZ，y 稍后按位置填）
function resampleXZ(pts, step) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.ceil(L / step));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    }
  }
  const last = pts[pts.length - 1];
  out.push({ x: last.x, z: last.z });
  return out;
}

// 沿弧长做「只抬不压」的锥形平滑：导线是软的，从柱子下来、从底座边缘翻下去，
// 都要有一个 45° 以内的过渡段。原来是硬拐，屏幕上像线头折了一下。
function smoothWireY(pts, step, slope) {
  const lift = step * slope;
  for (let i = 1; i < pts.length; i++) pts[i].y = Math.max(pts[i].y, pts[i - 1].y - lift);
  for (let i = pts.length - 2; i >= 0; i--) pts[i].y = Math.max(pts[i].y, pts[i + 1].y - lift);
  for (let i = 0; i < pts.length; i++) if (pts[i].y < WIRE_G) pts[i].y = WIRE_G;
}

// 桌面网格 A* 寻路：18 mm 栅格、8 邻域（禁止斜穿障碍角）。
// 旧版可见性图在重叠障碍矩形边界上会沿角点连续折返，导线绕成弹簧；
// 栅格 A* 得到的是真正干净的最短折线，再压成转折点 + 倒圆即可。
function wireRouteOnTable(s, g, rects) {
  const STEP = 18;
  // 直线可通就直连（最常见，零开销）
  const straightClear = (() => {
    for (let i = 0; i < rects.length; i++) {
      if (segCrossRect(s.x, s.z, g.x, g.z, rects[i], 1)) return false;
    }
    return true;
  })();
  if (straightClear) return [{ x: s.x, z: s.z }, { x: g.x, z: g.z }];

  let minX = Math.min(s.x, g.x), maxX = Math.max(s.x, g.x);
  let minZ = Math.min(s.z, g.z), maxZ = Math.max(s.z, g.z);
  rects.forEach((r) => {
    minX = Math.min(minX, r.minX); maxX = Math.max(maxX, r.maxX);
    minZ = Math.min(minZ, r.minZ); maxZ = Math.max(maxZ, r.maxZ);
  });
  const padG = STEP * 2;
  minX -= padG; maxX += padG; minZ -= padG; maxZ += padG;
  const W = Math.max(2, Math.ceil((maxX - minX) / STEP) + 1);
  const H = Math.max(2, Math.ceil((maxZ - minZ) / STEP) + 1);
  if (W * H > 9000) return [{ x: s.x, z: s.z }, { x: g.x, z: g.z }]; // 极端情况兜底
  const gx = (x) => Math.max(0, Math.min(W - 1, Math.round((x - minX) / STEP)));
  const gz = (z) => Math.max(0, Math.min(H - 1, Math.round((z - minZ) / STEP)));
  const wx = (ix) => minX + ix * STEP, wz = (iz) => minZ + iz * STEP;
  // 0 = 可走，1 = 障碍
  const blocked = new Uint8Array(W * H);
  for (let iz = 0; iz < H; iz++) {
    for (let ix = 0; ix < W; ix++) {
      const x = wx(ix), z = wz(iz);
      for (let k = 0; k < rects.length; k++) {
        const r = rects[k];
        if (x > r.minX && x < r.maxX && z > r.minZ && z < r.maxZ) { blocked[iz * W + ix] = 1; break; }
      }
    }
  }
  const sx = gx(s.x), sz = gz(s.z), tx = gx(g.x), tz = gz(g.z);
  blocked[sz * W + sx] = 0; blocked[tz * W + tx] = 0;
  // 起终点所在格若压在障碍里，把周围一格也清开，避免出不去
  const openNear = (cx, cz) => {
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const ix = cx + dx, iz = cz + dz;
      if (ix >= 0 && ix < W && iz >= 0 && iz < H && !blocked[iz * W + ix]) return [ix, iz];
    }
    return null;
  };
  const sN = openNear(sx, sz), tN = openNear(tx, tz);
  if (!sN || !tN) return [{ x: s.x, z: s.z }, { x: g.x, z: g.z }];
  const S = sN[1] * W + sN[0], T = tN[1] * W + tN[0];
  const N = W * H;
  const gScore = new Float32Array(N).fill(Infinity);
  const fScore = new Float32Array(N).fill(Infinity);
  const came = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const open = [S];
  gScore[S] = 0;
  const heur = (i) => {
    const ix = i % W, iz = (i - ix) / W;
    const dx = Math.abs(ix - tN[0]), dz = Math.abs(iz - tN[1]);
    return Math.max(dx, dz) + 0.4142 * Math.min(dx, dz);
  };
  fScore[S] = heur(S);
  const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142]];
  let found = false, guard = 0;
  while (open.length && guard++ < 12000) {
    // 线性取最小 f（规模小，够快）
    let bi = 0;
    for (let k = 1; k < open.length; k++) if (fScore[open[k]] < fScore[open[bi]]) bi = k;
    const cur = open[bi]; open[bi] = open[open.length - 1]; open.pop();
    if (cur === T) { found = true; break; }
    if (closed[cur]) continue;
    closed[cur] = 1;
    const cx = cur % W, cz = (cur - cx) / W;
    for (const [dx, dz, cost] of DIRS) {
      const nx = cx + dx, nz = cz + dz;
      if (nx < 0 || nx >= W || nz < 0 || nz >= H) continue;
      const ni = nz * W + nx;
      if (blocked[ni] || closed[ni]) continue;
      // 斜走不许穿过两个直角邻格都是障碍的角
      if (dx && dz) {
        if (blocked[cz * W + nx] || blocked[nz * W + cx]) continue;
      }
      const ng = gScore[cur] + cost;
      if (ng < gScore[ni] - 1e-6) {
        gScore[ni] = ng; fScore[ni] = ng + heur(ni); came[ni] = cur;
        open.push(ni);
      }
    }
  }
  if (!found) return [{ x: s.x, z: s.z }, { x: g.x, z: g.z }];
  const chain = [];
  for (let k = T; k !== -1; k = came[k]) {
    const ix = k % W, iz = (k - ix) / W;
    chain.push({ x: wx(ix), z: wz(iz) });
    if (k === S) break;
  }
  chain.reverse();
  // 起点/终点用真实坐标替换栅格点
  chain[0] = { x: s.x, z: s.z };
  chain[chain.length - 1] = { x: g.x, z: g.z };
  // 只保留真正的转折点（共线点全部丢掉）
  const turns = [chain[0]];
  for (let i = 1; i < chain.length - 1; i++) {
    const a = turns[turns.length - 1], b = chain[i], c = chain[i + 1];
    const ax = b.x - a.x, az = b.z - a.z, bx = c.x - b.x, bz = c.z - b.z;
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
    if (la < 1e-3 || lb < 1e-3) continue;
    const cross = (ax * bz - az * bx) / (la * lb);
    const dot = (ax * bx + az * bz) / (la * lb);
    if (Math.abs(cross) > 0.22 || dot < 0) turns.push(b);
  }
  turns.push(chain[chain.length - 1]);
  return turns;
}

// 去掉共线点与极短折返：可见性图在重叠障碍角点之间会给出很多碎折点，
// 不化简的话每个折点都倒一次圆，导线就会绕成弹簧。
function simplifyXZ(pts, minSeg = 6, minTurnDeg = 16) {
  if (!pts || pts.length < 3) return pts || [];
  const out = [pts[0]];
  const cosLim = Math.cos(minTurnDeg * Math.PI / 180);
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i], last = out[out.length - 1];
    if (Math.hypot(p.x - last.x, p.z - last.z) < minSeg) continue;
    let j = i + 1;
    while (j < pts.length && Math.hypot(pts[j].x - p.x, pts[j].z - p.z) < minSeg) j++;
    if (j >= pts.length) break;
    const q = pts[j];
    const ax = last.x - p.x, az = last.z - p.z, bx = q.x - p.x, bz = q.z - p.z;
    const la = Math.hypot(ax, az) || 1, lb = Math.hypot(bx, bz) || 1;
    const cosT = (ax * bx + az * bz) / (la * lb);
    if (cosT < cosLim) out.push(p);     // 只有真的拐弯才保留
  }
  const lastPt = pts[pts.length - 1];
  const tail = out[out.length - 1];
  if (!tail || Math.hypot(lastPt.x - tail.x, lastPt.z - tail.z) >= 0.01) out.push(lastPt);
  else out[out.length - 1] = lastPt;
  return out;
}

// 折线拐角倒圆（二次贝塞尔，控制点就是拐点）：导线不会走直角
function wireRoundCorners(pts, radius) {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const v1x = a.x - b.x, v1z = a.z - b.z;
    const v2x = c.x - b.x, v2z = c.z - b.z;
    const l1 = Math.hypot(v1x, v1z), l2 = Math.hypot(v2x, v2z);
    if (l1 < 0.5 || l2 < 0.5) { out.push({ x: b.x, z: b.z }); continue; }
    const r1 = Math.min(radius, l1 * 0.45), r2 = Math.min(radius, l2 * 0.45);
    const p1x = b.x + (v1x / l1) * r1, p1z = b.z + (v1z / l1) * r1;
    const p2x = b.x + (v2x / l2) * r2, p2z = b.z + (v2z / l2) * r2;
    const SEG = 7;
    for (let s2 = 0; s2 <= SEG; s2++) {
      const t = s2 / SEG, u = 1 - t;
      out.push({
        x: u * u * p1x + 2 * u * t * b.x + t * t * p2x,
        z: u * u * p1z + 2 * u * t * b.z + t * t * p2z,
      });
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

// 兜底：这个位置如果要抬到某件器材顶上，要抬到多高（跳过起终点器材 ——
// 它们的外壁就是要贴着走的，见注释①）
function clearanceOverOthers(x, z, skipA, skipB) {
  let y = 0;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it.solid || it === skipA || it === skipB) continue;
    const s = it.solid;
    if (Math.abs(x - (it.group.position.x + s.cx)) < s.hw + 3 &&
        Math.abs(z - (it.group.position.z + s.cz)) < s.hd + 3) {
      const h = s.top + WIRE_R + 1.5;
      if (h > y) y = h;
    }
  }
  return y;
}

function wireGeoFor(p1, p2, side, skipA, skipB, dir1, dir2, opts) {
  opts = opts || {};
  const waypoints = opts.waypoints || null;
  const slack = opts.slack || WIRE_LENGTHS[1];
  const out1 = (dir1 && dir1.lengthSq && dir1.lengthSq() > 1e-6)
    ? dir1.clone().normalize() : new THREE.Vector3(0, 0, 1);
  const out2 = (dir2 && dir2.lengthSq && dir2.lengthSq() > 1e-6)
    ? dir2.clone().normalize() : new THREE.Vector3(0, 0, 1);
  const freeEnd = !skipB;                 // 预览时另一头还在鼠标上，不在柱子上

  // 两端的「地盘」：真实轮廓、敞开的条带、柱子脚下的承托面高度
  const eA = endpointInfo(skipA, p1, out1);
  const eB = freeEnd ? null : endpointInfo(skipB, p2, out2);

  // 障碍只有两种：别的器材（留 WIRE_PAD）、端点器材【柱子背后】的那半边。
  // 柱子这一侧留空，导线才能贴着自己的底座/接线板走 —— 这就是「搭在上面」。
  const rects = [];
  items.forEach((it) => {
    if (it === skipA || it === skipB) return;
    const r = wireRect(it, WIRE_PAD);
    if (r) rects.push(r);
  });
  if (eA && eA.clip) rects.push(eA.clip);
  // 同一台表的两端：切开后的矩形多半完全一样，重复推只会让最短路白算一遍
  const sameRect = (r1, r2) => r1 && r2 &&
    Math.abs(r1.minX - r2.minX) < 1e-3 && Math.abs(r1.maxX - r2.maxX) < 1e-3 &&
    Math.abs(r1.minZ - r2.minZ) < 1e-3 && Math.abs(r1.maxZ - r2.maxZ) < 1e-3;
  if (eB && eB.clip && !sameRect(eA && eA.clip, eB.clip)) rects.push(eB.clip);

  // 柱子跟前 13 mm 的落脚点，落在柱子脚下那个面上（仪表接线板 / 桌面）
  const a1 = p1.clone().addScaledVector(out1, WIRE_LEAVE);
  a1.y = eA ? eA.deck : WIRE_G;
  const a2 = p2.clone();
  if (!freeEnd) {
    a2.addScaledVector(out2, WIRE_LEAVE);
    a2.y = eB ? eB.deck : WIRE_G;
  }

  // 桌面上绕开障碍（可见性图最短路），拐角倒圆 —— 线是软的，不会走直角。
  // 画线模式下用用户拖出的路径作为走线，不再走自动最短路。
  let flat = (waypoints && waypoints.length >= 2)
    ? waypoints.map((pt) => ({ x: pt.x, z: pt.z }))
    : wireRouteOnTable(a1, a2, rects);
  if (!flat || flat.length < 2) {
    // 两端被器材围死、绕不出去 ⇒ 退回直连，靠 y 的兜底抬高（很少见）
    flat = [{ x: a1.x, z: a1.z }, { x: a2.x, z: a2.z }];
  }
  flat = simplifyXZ(flat, 8, 18);
  flat = wireRoundCorners(flat, 22);
  const dense = resampleXZ(flat, WIRE_STEP);

  // 长度档：档越长，桌面段中间的自然横向弧度越大（端点钉死在柱上不动）。
  if (slack.bulge > 0 && dense.length > 2) {
    const n = dense.length;
    dense.forEach((q, i) => {
      if (i === 0 || i === n - 1) return;
      const prev = dense[i - 1], next = dense[i + 1];
      let nx = -(next.z - prev.z), nz = next.x - prev.x;
      const nl = Math.hypot(nx, nz) || 1;
      nx /= nl; nz /= nl;
      const amp = slack.bulge * WIRE_PAD * Math.sin(Math.PI * i / (n - 1)) * side;
      q.x += nx * amp;
      q.z += nz * amp;
    });
  }

  // 每个点该躺在多高：桌面 / 端点器材的承托面 / 别的器材顶上（兜底）
  dense.forEach((q) => { q.y = wireYAt(q, eA, eB, skipA, skipB); });

  // 整条折线：柱 → 柱（两端必须精确落在铜片端点上）
  const pts = [{ x: p1.x, z: p1.z, y: p1.y }];
  dense.forEach((q) => pts.push({ x: q.x, z: q.z, y: q.y }));
  if (!freeEnd) {
    pts.push({ x: p2.x, z: p2.z, y: p2.y });
  } else if (pts.length > 1) {
    // 鼠标停在器材表面上时，线头就该落在那个表面上，不能硬拉回桌面
    pts[pts.length - 1].y = Math.max(WIRE_G, p2.y);
  }

  // 落差用 45° 以内的斜坡铺开：从柱子下来、从底座前沿翻下去都不会是直角
  smoothWireY(pts, WIRE_STEP, WIRE_SLOPE);

  const v3 = pts.map((q) => new THREE.Vector3(q.x, q.y, q.z));
  const curve = new THREE.CatmullRomCurve3(v3, false, 'centripetal', 0.5);
  const seg = Math.max(120, Math.min(360, v3.length * 2));
  const geo = new THREE.TubeGeometry(curve, seg, WIRE_R, 10, false);
  geo.userData.curve = curve;   // 供电流粒子沿曲线取点
  return geo;
}

function disposeWireLugs(w) {
  if (!w.lugs) return;
  scene.remove(w.lugs);
  w.lugs.traverse((o) => {
    if (o.isMesh && o.geometry) o.geometry.dispose();
  });
  w.lugs = null;
}

// 一根导线 = 中间软线 + 两端压在柱帽下的金属片。器材移动、旋转后整根重算。
function rebuildWire(w) {
  const hA = terminalHardware(w.a.item, w.a.term);
  const hB = terminalHardware(w.b.item, w.b.term);
  if (w.mesh.geometry) w.mesh.geometry.dispose();
  const slack = WIRE_LENGTHS.find((l) => l.id === w.slack) || WIRE_LENGTHS[1];
  w.mesh.geometry = wireGeoFor(hA.point, hB.point, w.side, w.a.item, w.b.item, hA.out, hB.out,
    { waypoints: w.waypoints, slack });
  w.curve = w.mesh.geometry.userData.curve || null;
  disposeWireLugs(w);
  w.lugs = new THREE.Group();
  w.lugs.add(makeWireLug(w.a.item, w.a.term, hA, w.id));
  w.lugs.add(makeWireLug(w.b.item, w.b.term, hB, w.id));
  scene.add(w.lugs);
}

function addWire(a, b, color, meta) {
  const before = historyPaused ? null : snapshotTable();
  const w = addWireRaw(a, b, color, meta);
  if (w && !historyPaused) pushMemento(before, snapshotTable(), '连接导线');
  return w;
}

function addWireRaw(a, b, color, meta) {
  meta = meta || {};
  wireSeq += 1;
  const side = wireSeq % 2 ? 1 : -1;      // 相邻导线往两侧弯，不会叠成一条
  const useColor = color || (wireSeq % 2 ? 'red' : 'black');
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), wireMats[useColor]);
  mesh.userData.wireId = wireSeq;
  scene.add(mesh);
  const beads = new THREE.Group();
  beads.visible = false;
  for (let k = 0; k < BEADS_PER_WIRE; k++) beads.add(new THREE.Mesh(beadGeo, beadMat));
  scene.add(beads);
  const w = {
    id: wireSeq, a, b, mesh, lugs: null, side, color: useColor, beads, curve: null, energized: false,
    slack: meta.slack || 'mid', waypoints: meta.waypoints || null,
  };
  wires.push(w);
  rebuildWire(w);
  syncUI();
  recompute();
  if (!historyPaused) toast(a.term + ' → ' + b.term + ' 接上了');
  return w;
}

function removeWire(id) {
  const before = historyPaused ? null : snapshotTable();
  removeWireRaw(id);
  if (!historyPaused) pushMemento(before, snapshotTable(), '剪断导线');
}

function removeWireRaw(id) {
  const i = wires.findIndex((w) => w.id === id);
  if (i === -1) return;
  const w = wires[i];
  disposeWireLugs(w);
  scene.remove(w.mesh);
  if (w.mesh.geometry) w.mesh.geometry.dispose();
  if (w.beads) { scene.remove(w.beads); w.beads = null; }
  wires.splice(i, 1);
  if (selectedWire === id) selectedWire = null;
  refreshWireColors();
  syncUI();
  recompute();
}

function selectWire(id) {
  selectedWire = id;
  // 选中导线就取消器材的选中：参数面板只有一个，两边同时「选中」会打架
  // （实测：先点过电池再点导线，面板一直显示电池参数，颜色块根本不出现）。
  if (id != null && state.selected) { state.selected = null; }
  wires.forEach((w) => { w.mesh.material = (w.id === id) ? wireMatSelOf(w) : wireMatOf(w); });
  updateWireX();
  buildParams();
  refreshWireColors();
}

// 选中导线时，在它中点放一个小叉（点一下剪断）。位置每帧跟着相机走。
const wireXEl = $('wireX');
function updateWireX() {
  if (!wireXEl) return;
  const w = selectedWire != null ? wires.find((x) => x.id === selectedWire) : null;
  if (!w) { wireXEl.classList.remove('show'); return; }
  if (!w.mesh.geometry.boundingBox) w.mesh.geometry.computeBoundingBox();
  const c = w.mesh.geometry.boundingBox.getCenter(new THREE.Vector3());
  const rect = canvas.getBoundingClientRect();
  const q = c.clone().project(camera);
  if (q.z > 1 || q.z < -1) { wireXEl.classList.remove('show'); return; }
  wireXEl.classList.add('show');
  wireXEl.style.left = ((q.x * 0.5 + 0.5) * rect.width).toFixed(1) + 'px';
  wireXEl.style.top = ((-q.y * 0.5 + 0.5) * rect.height).toFixed(1) + 'px';
}

// 器材一动，挂在它身上的导线跟着重算
function refreshWiresFor(item) {
  wires.forEach((w) => {
    if (w.a.item === item || w.b.item === item) rebuildWire(w);
  });
}

function cancelPending() {
  pending = null;
  hidePreview();
  if (pendingMark) pendingMark.visible = false;
}

function handleTermClick(hit) {
  if (!pending) {
    pending = { item: hit.item, term: hit.term };
    pendingMark.position.copy(termWorld(hit.item, hit.term)).add(new THREE.Vector3(0, 7, 0));
    pendingMark.visible = true;
    toast('已选中 ' + hit.term + ' 柱 —— 再点另一个接线柱就连上');
    return;
  }
  if (pending.item === hit.item && pending.term === hit.term) {
    cancelPending();
    toast('已取消');
    return;
  }
  addWire(pending, { item: hit.item, term: hit.term });
  cancelPending();
}

// ============================================================
//  电路求解：与「电路实验沙盒」用【同一份内核】
// ------------------------------------------------------------
// 这一页只换了元件外观，物理必须一模一样：元件 id + 类型 + 参数 + 端子下标
// 交给 circuit-core 的 solve()，读数、短路、接法判断全部由它算。
// 元件的位置（x/y/rot）在求解里只用来算端子几何，而拓扑 union 只认
// 「compId:termIdx」，所以这里给 0 不影响结果。
// ============================================================
const CORE = window.CircuitCore || null;
let results = null;

function paramsOf(it) {
  if (it.type === 'rheostat') return { Rmax: it.Rmax, slide: it.api.getSlide() };
  if (it.type === 'switch') return { closed: it.api.isClosed() };
  if (it.type === 'battery') return it.api.getParams();
  if (it.type === 'bulb') return it.api.getParams();
  if (it.type === 'ammeter' || it.type === 'voltmeter') return it.api.getParams();
  if (it.type === 'resistor') return it.api.getParams();
  if (it.type === 'power') return it.api.getParams();
  if (it.type === 'resistancebox' || it.type === 'rheoboard' || it.type === 'led' ||
      it.type === 'joule' || it.type === 'calorimeter' || it.type === 'potentiometer' ||
      it.type === 'galvanometer' || it.type === 'spdt' || it.type === 'plugbox' || it.type === 'motor') {
    return it.api.getParams();
  }
  return {};
}
function termIdxOf(it, term) {
  return (it.api.termIdx && it.api.termIdx[term] != null) ? it.api.termIdx[term] : 0;
}

function recompute() {
  if (!CORE) return;
  const comps = items.map((it) => ({
    id: it.id, type: it.type, x: 0, y: 0, rot: 0, params: paramsOf(it),
  }));
  const wd = wires.map((w) => ({
    a: { compId: w.a.item.id, termIdx: termIdxOf(w.a.item, w.a.term) },
    b: { compId: w.b.item.id, termIdx: termIdxOf(w.b.item, w.b.term) },
  }));
  try {
    results = CORE.solve(comps, wd, {});
  } catch (e) {
    results = null;
    console.error('[lab3d] solve failed', e);
  }
  // 把求解结果推给会「发光」的器材。灯泡的亮度、灯丝温度、过载全部来自
  // circuit-core 的 fillLamp（rec.brightness / rec.tempC / rec.overload），
  // 3D 这一层只负责把它画成光，不自己算任何电学量。
  items.forEach((it) => {
    const rec = results && results.components ? results.components[it.id] : null;
    // 🔴 变阻器：橙色「接入段」必须跟着【实际接线柱】走，不能写死左半。
    //    下端接 B（右下）时，电流走的是滑片到 B 那一段 —— 只涂左半会指错半根丝。
    //    判断只看「这根柱子有没有接线」，不看 core 的 mode（mode 是给文案用的）。
    if (it.type === 'rheostat' && it.api.setActiveSide) {
      let hasA = false, hasB = false;
      wires.forEach((w) => {
        if (w.a.item === it) { if (w.a.term === 'A') hasA = true; if (w.a.term === 'B') hasB = true; }
        if (w.b.item === it) { if (w.b.term === 'A') hasA = true; if (w.b.term === 'B') hasB = true; }
      });
      it.api.setActiveSide(hasA && hasB ? 'AB' : (hasB ? 'B' : 'A'));
    }
    if (it.type === 'bulb' && it.api.setLit) it.api.setLit(rec);
    if ((it.type === 'ammeter' || it.type === 'voltmeter' || it.type === 'galvanometer') && it.api.setReading) {
      it.api.setReading(rec);
    }
    if (it.type === 'motor' && it.api.setSpin) it.api.setSpin(rec);
    if (it.type === 'led' && it.api.setLit) it.api.setLit(rec);
    if (it.type === 'calorimeter' && it.api.setTemp) it.api.setTemp(rec);
    if (it.type === 'joule' && it.api.setBox && rec && rec.boxes) {
      it.api.setBox(0, rec.boxes[0]);
      it.api.setBox(1, rec.boxes[1]);
    }
  });
  // 导线是否有电流：任一端口所在支路电流大于阈值即视为通电（粒子沿它流动）
  wires.forEach((w) => {
    const ra = results && results.components ? results.components[w.a.item.id] : null;
    const rb = results && results.components ? results.components[w.b.item.id] : null;
    w.flow = Math.max(Math.abs((ra && ra.i) || 0), Math.abs((rb && rb.i) || 0));
    w.energized = w.flow > 1e-3;
  });
  syncResultsUI();
}

// 拖动滑片时每帧都会变 —— 用一帧一次的节流，别让求解排队
let recomputeQueued = false;
function scheduleRecompute() {
  if (recomputeQueued) return;
  recomputeQueued = true;
  requestAnimationFrame(() => { recomputeQueued = false; recompute(); });
}

const fmtV = (v) => {
  if (v == null || !isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a < 1e-4) return '0';
  if (a < 0.01) return v.toFixed(4);
  if (a < 1) return v.toFixed(3);
  if (a < 10) return v.toFixed(2);
  return v.toFixed(1);
};

function syncResultsUI() {
  const body = $('recBody');
  const pill = $('circPill');
  const warn = $('warnBox');
  if (!body) return;

  if (!items.length) {
    body.innerHTML = '<tr><td class="empty" colspan="4">桌上还没有器材</td></tr>';
    pill.textContent = '空桌'; pill.className = 'pill';
    warn.innerHTML = '';
    return;
  }

  let maxI = 0;
  const rows = items.map((it) => {
    const r = results && results.components ? results.components[it.id] : null;
    const label = metaOf(it).label;
    const i = r ? Math.abs(r.i || 0) : null;
    if (i != null) maxI = Math.max(maxI, i);
    return '<tr><td>' + label + '</td>' +
      '<td>' + (r ? fmtV(i) : '—') + '</td>' +
      '<td>' + (r ? fmtV(Math.abs(r.v || 0)) : '—') + '</td>' +
      '<td>' + (r ? fmtV(Math.abs(r.p || 0)) : '—') + '</td></tr>';
  });
  body.innerHTML = rows.join('');

  const ws = (results && results.warnings) || [];
  if (ws.length) {
    pill.textContent = ws[0].code === 'SHORT_CIRCUIT' ? '短路！' : '注意';
    pill.className = 'pill bad';
    warn.innerHTML = '<p class="note bad">' + ws.map((w) => w.message).join('；') + '</p>';
  } else if (maxI > 1e-6) {
    pill.textContent = '通路';
    pill.className = 'pill ok';
    warn.innerHTML = '';
  } else {
    pill.textContent = items.some((it) => it.type === 'battery') ? '断路' : '未成回路';
    pill.className = 'pill warn';
    warn.innerHTML = '';
  }

  // 读数卡统一由 syncReadout 负责（它也要读 results，两份逻辑会打架）
  syncReadout();
}

// ============================================================
//  标签（DOM 投影）
// ============================================================
const labelLayer = $('labels');
function buildLabel(item) {
  const el = document.createElement('div');
  el.className = 'plabel';
  el.textContent = metaOf(item).label;
  labelLayer.appendChild(el);
  item.el = el;
  // 灯泡多一块「灯丝温度」浮标：默认不显示，参数面板里勾上才出现。
  // 位置在名称标签【上方】—— 和 2D 沙盒「灯泡上方温度牌」是同一个约定。
  if (item.type === 'bulb') {
    const t = document.createElement('div');
    t.className = 'plabel temp off';
    t.textContent = '20 ℃';
    labelLayer.appendChild(t);
    item.tempEl = t;
  }
}
function updateLabels() {
  const rect = canvas.getBoundingClientRect();
  const W = rect.width, H = rect.height;
  items.forEach((item) => {
    if (!item.el) return;
    if (!state.labels) { item.el.classList.add('off'); return; }
    // 标签高度按器材自己的 topY（表、焦耳演示器比小器材高得多），再乘器材缩放
    const ly = ((item.api && item.api.topY) || 190) * (item.scale || 1);
    const p = new THREE.Vector3(item.group.position.x, ly, item.group.position.z).project(camera);
    if (p.z > 1 || p.z < -1) { item.el.classList.add('off'); return; }
    const x = (p.x * 0.5 + 0.5) * W;
    const y = (-p.y * 0.5 + 0.5) * H;
    if (x < -40 || x > W + 40 || y < -20 || y > H + 20) { item.el.classList.add('off'); return; }
    item.el.classList.remove('off');
    item.el.style.transform = 'translate(-50%,-50%) translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px)';
    item.el.classList.toggle('sel', state.selected === item);

    if (item.tempEl) {
      const show = !!(item.api && item.api.showTemp);
      if (!show) { item.tempEl.classList.add('off'); }
      else {
        item.tempEl.classList.remove('off');
        const tc = item.api.getTempC ? item.api.getTempC() : 20;
        item.tempEl.textContent = Math.round(tc) + ' ℃';
        // 灯丝越热越白，浮标底色跟着走一点，学生能看出「温度」和「亮」是一回事
        const hot = Math.min(1, Math.max(0, (tc - 20) / 2000));
        item.tempEl.style.color = 'rgb(' + Math.round(165 + 90 * hot) + ',' +
          Math.round(243 - 60 * hot) + ',' + Math.round(252 - 40 * hot) + ')';
        item.tempEl.style.transform = 'translate(-50%,-50%) translate(' + x.toFixed(1) + 'px,' +
          (y - 21).toFixed(1) + 'px)';
      }
    }
  });
}

// ============================================================
//  拾取
// ============================================================
const raycaster = new THREE.Raycaster();
// 接线柱的「射线-球」拾取半径（mm）：柱子本身直径约 9~12，留一点手指容错
const TERM_PICK_R = 11;
// 导线中心线的「点偏也算」半径（mm）
const WIRE_HIT_R = 9;
const ndc = new THREE.Vector2();
const TABLE_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

function setRay(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(ndc, camera);
}

// 返回 { item, onSlider, term, wireId, point }
function pick(clientX, clientY) {
  setRay(clientX, clientY);
  // 🔴 拖动导线时原 mesh 被设成 visible=false，但 Raycaster【不看 visible】——
  //    不过滤的话，拖动中的那根线照样会被命中，hover 判断全乱。
  const targets = items.map((i) => i.group)
    .concat(wires.filter((w) => w.mesh.visible).map((w) => w.mesh));
  const hits = raycaster.intersectObjects(targets, true);
  let wireHit = null;          // 先记下最近的导线命中，但不让它挡住紧贴其后的器材
  for (const h of hits) {
    // 导线：记下最近一根，继续往后找有没有紧贴着的器材
    if (h.object.userData && h.object.userData.wireId) {
      if (!wireHit) wireHit = h;
      continue;
    }
    let o = h.object;
    let item = null;
    while (o && !item) {
      item = items.find((it) => it.group === o) || null;
      o = o.parent;
    }
    if (!item) continue;
    // 点中的是不是滑片？顺着父链找 api.slider
    let q = h.object, onSlider = false;
    while (q) {
      if (q === item.api.slider) { onSlider = true; break; }
      q = q.parent;
    }
    // 点中的是不是表盘面？（点表盘 = 放大读数）
    let qf = h.object, onFace = false;
    while (qf) {
      if (qf.userData && qf.userData.role === 'face') { onFace = true; break; }
      qf = qf.parent;
    }
    // 点中的是不是电表的调零旋钮？（点一下把指针归零）
    let qz = h.object, onZeroKnob = false;
    while (qz) {
      if (qz.userData && qz.userData.role === 'zeroKnob') { onZeroKnob = true; break; }
      qz = qz.parent;
    }
    // 点中的是不是刀闸/单刀双掷的转动部分？（刀片、手柄、转轴）
    let onBlade = false;
    if (item.api && item.api.pivot) {
      let qb = h.object;
      while (qb) { if (qb === item.api.pivot) { onBlade = true; break; } qb = qb.parent; }
    }
    // 点中的是不是接线柱？kit 里给柱子的 mesh 打了 termId
    let r = h.object, term = null;
    while (r) {
      if (r.userData && r.userData.termId) { term = r.userData.termId; break; }
      r = r.parent;
    }
    // 刀片/手柄、表盘、调零旋钮区域命中时，绝不能因为「离柱子近」被抢判成点柱子
    const skipTermFallback = onBlade || onZeroKnob || onFace;
    // 🔴 兜底：柱子 mesh 没打 termId 的器材（新增器材极容易漏，实测定值电阻、
    //    蓄电池、学生电源、电阻箱、导线板、LED、焦耳、电热瓶、电位器九件全漏 ⇒
    //    「两个接线柱接不上线」）。这里按「命中点离端子锚点多近」再判一次，
    //    锚点就是 termLocal 转成世界坐标的那个点。
    if (!term && !skipTermFallback && item.api.termLocal) {
      let best = null, bestD = 14;
      Object.keys(item.api.termLocal).forEach((k) => {
        const d = termWorld(item, k).distanceTo(h.point);
        if (d < bestD) { bestD = d; best = k; }
      });
      term = best;
    }
    // 🔴 再兜底一层：柱子在器材壳【后面】时（干电池组的负极端就是这样），
    //    射线先打到壳，命中点离柱子锚点很远 ⇒ 上面那层也救不回来。
    //    这时改判「射线有没有从柱子的球里穿过」，有就算点中这个柱。
    if (!term && !skipTermFallback && item.api.termLocal) {
      let best = null, bestD = Infinity;
      const hitPt = new THREE.Vector3();
      Object.keys(item.api.termLocal).forEach((k) => {
        const sph = new THREE.Sphere(termWorld(item, k), TERM_PICK_R);
        if (raycaster.ray.intersectSphere(sph, hitPt)) {
          const dd = raycaster.ray.origin.distanceTo(hitPt);
          if (dd < bestD) { bestD = dd; best = k; }
        }
      });
      term = best;
    }
    let qp = h.object, onPlug = false, plugIndex = -1;
    while (qp) {
      if (qp.userData && qp.userData.role === 'plug') { onPlug = true; plugIndex = qp.userData.plugIndex; break; }
      qp = qp.parent;
    }
    // 导线在器材前面很远（>30mm）才判为点导线；贴着器材表面掠过的细线不抢点击
    if (wireHit && h.distance - wireHit.distance > 30) {
      return { item: null, wireId: wireHit.object.userData.wireId, point: wireHit.point };
    }
    return { item, onSlider, onFace, onZeroKnob, onPlug, plugIndex, onBlade, term, point: h.point };
  }
  if (wireHit) return { item: null, wireId: wireHit.object.userData.wireId, point: wireHit.point };
  // 🔴 导线只有 6 mm 粗，鼠标点偏两三毫米就「点空」了（用户的原话是「点击导线就可以」）。
  //    这里补一层：射线到导线中心线的距离 < WIRE_HIT_R 也算点中。
  const near = nearestWire(clientX, clientY);
  if (near) return { item: null, wireId: near.id, point: near.point };
  return null;
}

// 射线到各导线中心线的最近距离（只在「什么都没点中」时兜底，避免抢走器材的点击）
const _v3 = new THREE.Vector3();
function nearestWire(clientX, clientY) {
  if (!wires.length) return null;
  setRay(clientX, clientY);
  let best = null, bestD = WIRE_HIT_R, bestPt = null;
  wires.forEach((w) => {
    const pos = w.mesh.geometry.attributes.position;
    if (!pos) return;
    const stride = Math.max(1, Math.floor(pos.count / 80));
    for (let i = 0; i < pos.count; i += stride) {
      _v3.fromBufferAttribute(pos, i);
      const d = raycaster.ray.distanceToPoint(_v3);
      if (d < bestD) { bestD = d; best = w; bestPt = _v3.clone(); }
    }
  });
  return best ? { id: best.id, point: bestPt } : null;
}

// 世界坐标 → 画布内像素（判断「拖的是导线哪一端」用）
function screenOf(v) {
  const rect = canvas.getBoundingClientRect();
  const q = v.clone().project(camera);
  return { x: (q.x * 0.5 + 0.5) * rect.width, y: (-q.y * 0.5 + 0.5) * rect.height };
}

// 点表盘 = 把镜头怼到表盘上读数（再点一次还原）。
// 表盘只有 ~95 mm 宽，正常视角下刻度只有十几个像素，学生根本读不出。
function focusMeter(it) {
  state.focusMeter = it;
  const g = it.group.position;
  const h = ((it.api.topY || 120) * (it.scale || 1)) * 0.55;
  cam.targetT.set(g.x, h, g.z);
  cam.yawT = 0;
  cam.pitchT = 0.12;
  cam.distT = 330;
  toast('表盘已放大 —— 再点一次表盘还原');
}
function unfocusMeter() {
  if (!state.focusMeter) return false;
  state.focusMeter = null;
  applyView(state.view);
  toast('已还原视角');
  return true;
}

// 点电表上的调零旋钮：机械调零只改指针零位，不改电路本身
function operateZeroKnob(it) {
  if (!it || !it.api || !it.api.zero) return;
  const wasZeroed = !!it.api.zeroed;
  it.api.zero();
  recompute();
  buildParams();
  syncReadout();
  toast(wasZeroed ? '指针已经在零刻度上' : '已调零：指针回到零刻度');
}

function tablePoint(clientX, clientY) {
  setRay(clientX, clientY);
  const p = new THREE.Vector3();
  if (!raycaster.ray.intersectPlane(TABLE_PLANE, p)) return null;
  return p;
}

// ============================================================
//  指针交互：转视角 / 挪器材 / 拖滑片 / 点选
// ============================================================
let drag = null;

canvas.addEventListener('pointerdown', (e) => {
  const hit = pick(e.clientX, e.clientY);
  drag = {
    x: e.clientX, y: e.clientY, moved: 0,
    // 🔴 点中导线时 hit.item 是 null：这里必须先认 wireId，否则会掉进 move 分支
    //    去读 hit.item.group（实测直接抛 TypeError，拖动整根线就废了）。
    mode: hit ? (hit.onSlider ? 'slide' : (hit.wireId ? 'wireDrag' : 'move')) : 'orbit',
    item: (hit && !hit.wireId) ? hit.item : null,
    offX: 0, offZ: 0,
  };
  if (hit && drag.mode === 'move' && drag.item) {
    const p = tablePoint(e.clientX, e.clientY);
    if (p) {
      drag.offX = hit.item.group.position.x - p.x;
      drag.offZ = hit.item.group.position.z - p.z;
    }
    drag.beforeSnap = snapshotTable();
  }
  if (hit && hit.wireId) {
    // 按在导线上 = 准备把它从接线柱上【拔下来】：哪一端离手近就拔哪一端
    const w = wires.find((x) => x.id === hit.wireId);
    if (w) {
      drag.mode = 'wireDrag';
      drag.wire = w;
      const pa = screenOf(termWorld(w.a.item, w.a.term));
      const pb = screenOf(termWorld(w.b.item, w.b.term));
      const da = Math.hypot(pa.x - e.clientX, pa.y - e.clientY);
      const db = Math.hypot(pb.x - e.clientX, pb.y - e.clientY);
      drag.end = da <= db ? 'a' : 'b';
      w.mesh.visible = false;         // 拖动期间先藏起来，不然会和预览线叠成两根
      if (w.lugs) w.lugs.visible = false;
      selectWire(w.id);
    }
  }
  if (hit && hit.term && !pending) {
    // 按在接线柱上 = 直接「拉一根线」出来（松手落在另一个柱上就接上）
    drag.mode = 'wire';
    drag.from = { item: hit.item, term: hit.term };
    drag.hover = null;
    // 画线模式：记录拖出的桌面路径，松手落柱就按这条路径走线
    const tp = tablePoint(e.clientX, e.clientY);
    drag.points = state.wireMode === 'draw' && tp ? [{ x: tp.x, z: tp.z }] : null;
    pendingMark.position.copy(termWorld(hit.item, hit.term)).add(new THREE.Vector3(0, 7, 0));
    pendingMark.visible = true;
  }
  if (hit && drag.mode === 'slide') {
    // 先把「滑片行程在屏幕上有多长」量出来：整段 slide 0→1 投影后的像素宽度。
    const it = hit.item;
    const sy = (it.api.slider && it.api.slider.children.length) ? 70 : DIM.ROD_Y;
    const a = new THREE.Vector3(it.api.slideX(0), sy, 0);
    const b = new THREE.Vector3(it.api.slideX(1), sy, 0);
    it.group.localToWorld(a); it.group.localToWorld(b);
    const rect = canvas.getBoundingClientRect();
    const pa = a.project(camera), pb = b.project(camera);
    const px = Math.abs((pb.x - pa.x) * rect.width / 2);
    drag.slide0 = it.api.getSlide();
    drag.startX = e.clientX;
    drag.pxPer = Math.max(44, px * 1.45);
  }
  canvas.classList.add('grabbing');
  try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
});

canvas.addEventListener('pointermove', (e) => {
  if (!drag) {
    const hit = pick(e.clientX, e.clientY);
    canvas.classList.toggle('hot', !!hit && !hit.onSlider);
    canvas.classList.toggle('slide', !!hit && hit.onSlider);
    // 鼠标经过接线柱就给它一个光环：学生一眼知道「这里能接」。
    // 已经选了一个柱在等另一端时，标记留在原来那根柱上，不跟着鼠标跑。
    if (hit && hit.term && !pending) {
      pendingMark.position.copy(termWorld(hit.item, hit.term)).add(new THREE.Vector3(0, 7, 0));
      pendingMark.visible = true;
    } else if (!hit || !hit.term) {
      if (!pending) pendingMark.visible = false;
    }
    // 点过第一根柱之后，导线预览就像真线一样跟着鼠标伸展
    if (pending) previewToPointer(pending, e.clientX, e.clientY, hit);
    else hidePreview();
    return;
  }
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.moved += Math.abs(dx) + Math.abs(dy);
  drag.x = e.clientX; drag.y = e.clientY;

  if (drag.mode === 'wireDrag') {
    const w = drag.wire;
    const fixed = drag.end === 'a' ? w.b : w.a;
    const h2 = pick(e.clientX, e.clientY);
    drag.hover = h2 && h2.term ? { item: h2.item, term: h2.term } : null;
    previewToPointer(fixed, e.clientX, e.clientY, h2);
    return;
  }
  if (drag.mode === 'wire') {
    const h2 = pick(e.clientX, e.clientY);
    drag.hover = (h2 && h2.term && !(h2.item === drag.from.item && h2.term === drag.from.term))
      ? { item: h2.item, term: h2.term } : null;
    if (drag.points) {
      const tp = tablePoint(e.clientX, e.clientY);
      if (tp) {
        const last = drag.points[drag.points.length - 1];
        if (Math.hypot(tp.x - last.x, tp.z - last.z) > 10) drag.points.push({ x: tp.x, z: tp.z });
      }
    }
    // 没落在柱上时终点贴鼠标；落在器材上就压在器材表面，不穿过外壳
    previewToPointer(drag.from, e.clientX, e.clientY, h2);
    return;
  }
  if (drag.mode === 'orbit') {
    hidePreview();
    if (!state.lockCam && drag.moved > 3) {
      cam.yawT -= dx * 0.007;
      cam.pitchT = clamp(cam.pitchT + dy * 0.005, -0.05, 1.25);
    }
    return;
  }
  if (drag.mode === 'move' && drag.item) {
    const p = tablePoint(e.clientX, e.clientY);
    if (p) {
      const lim = limitOf(drag.item);
      drag.item.group.position.x = clamp(p.x + drag.offX, -lim.x, lim.x);
      drag.item.group.position.z = clamp(p.z + drag.offZ, -lim.z, lim.z);
      refreshWiresFor(drag.item);
    }
    return;
  }
  if (drag.mode === 'slide' && drag.item) {
    const t = drag.slide0 + (e.clientX - drag.startX) / drag.pxPer;
    drag.item.api.setSlide(clamp(t, 0, 1));
    // 只刷数值，不重建面板：syncUI() 会重建 range 控件，拖拽过程中重建等于把它换掉
    refreshParams();
    scheduleRecompute();
  }
});

canvas.addEventListener('pointerup', (e) => {
  canvas.classList.remove('grabbing');
  // 用户亲手拖过的器材就归他摆：之后新增器材不再把它重排走
  if (drag && drag.item && drag.moved >= 6) drag.item.auto = false;
  if (drag && drag.mode === 'move' && drag.item && drag.moved >= 6 && drag.beforeSnap) {
    pushMemento(drag.beforeSnap, snapshotTable(), '移动器材');
  }
  if (drag && drag.mode === 'wireDrag') {
    hidePreview();
    const w = drag.wire;
    // 🔴 只是「点了一下」导线（没拖动）：只选中它，不能当成拔掉 ——
    //    否则点导线看颜色，线当场就没了。
    if (drag.moved < 6) {
      w.mesh.visible = true;
      if (w.lugs) w.lugs.visible = true;
      selectWire(w.id);
      drag = null;
      return;
    }
    const fixed = drag.end === 'a' ? w.b : w.a;
    const movingTerm = (drag.end === 'a' ? w.a : w.b).term;
    const h2 = pick(e.clientX, e.clientY);
    const canAttach = h2 && h2.term && !(h2.item === fixed.item && h2.term === fixed.term);
    const beforeRe = snapshotTable();
    removeWireRaw(w.id);                       // 旧的先剪掉（拖动期间已经藏起来了）
    if (canAttach) {
      addWireRaw({ item: fixed.item, term: fixed.term }, { item: h2.item, term: h2.term });
      pushMemento(beforeRe, snapshotTable(), '导线改接');
      toast('导线改接到 ' + h2.term + ' 柱上了');
    } else {
      pushMemento(beforeRe, snapshotTable(), '拔掉导线');
      toast('导线已从 ' + movingTerm + ' 柱上拔掉');
    }
    selectWire(null);
    drag = null;
    return;
  }
  if (drag && drag.mode === 'wire') {
    const from = drag.from;
    const h2 = pick(e.clientX, e.clientY);
    const onOther = h2 && h2.term && !(h2.item === from.item && h2.term === from.term);
    hidePreview();
    if (onOther) {
      const wp = drag.points && drag.points.length >= 2 ? drag.points : null;
      addWire(from, { item: h2.item, term: h2.term }, null, { waypoints: wp });
      cancelPending();
    } else if (drag.moved < 6 && h2 && h2.term) {
      // 原地点一下 = 走「点两次」那条老路（先选柱、再点另一个柱）
      select(from.item); selectWire(null);
      handleTermClick(h2);
    } else {
      cancelPending();
      if (drag.moved >= 6) toast('要接在接线柱上 —— 拖到另一个柱再松手');
    }
    drag = null;
    return;
  }
  if (drag && drag.moved < 6) {
    const hit = pick(e.clientX, e.clientY);
    if (!hit) {
      select(null); selectWire(null); cancelPending();
    } else if (hit.wireId) {
      select(null); cancelPending(); selectWire(hit.wireId);
      toast('选中一根导线（按 Delete 剪掉）');
    } else if (hit.term) {
      select(hit.item); selectWire(null); handleTermClick(hit);
    } else if (hit.onPlug && hit.item.type === 'plugbox') {
      select(hit.item); selectWire(null);
      const on = hit.item.api.togglePlug(hit.plugIndex);
      recompute();
      toast('插塞 P' + (hit.plugIndex + 1) + (on ? ' 拔出：该段电阻丝接入，R = ' + hit.item.api.getR() + ' Ω' : ' 插回：该段被短接，R = ' + hit.item.api.getR() + ' Ω'));
    } else if (hit.onZeroKnob && (hit.item.type === 'ammeter' || hit.item.type === 'voltmeter' || hit.item.type === 'galvanometer')) {
      select(hit.item);
      selectWire(null);
      operateZeroKnob(hit.item);
    } else if (hit.onFace && (hit.item.type === 'ammeter' || hit.item.type === 'voltmeter' || hit.item.type === 'galvanometer')) {
      // 点表盘：放大 / 还原
      select(hit.item);
      selectWire(null);
      if (state.focusMeter === hit.item) unfocusMeter();
      else focusMeter(hit.item);
    } else if (hit.item.type === 'switch' && !hit.onSlider) {
      // 点刀片 / 手柄 = 合闸或拉闸
      cancelPending();
      hit.item.api.toggle();
      select(hit.item); selectWire(null);
      recompute();
      toast('开关' + (hit.item.api.isClosed() ? '闭合（通路）' : '断开（断路）'));
    } else if (hit.item.type === 'spdt' && !hit.onSlider) {
      cancelPending();
      hit.item.api.trigger();
      select(hit.item); selectWire(null);
      recompute();
      toast('单刀双掷开关：' + hit.item.api.stateText());
    } else if (hit.item.type === 'motor' && !hit.onSlider) {
      cancelPending();
      hit.item.api.stall = !hit.item.api.stall;
      select(hit.item); selectWire(null);
      recompute();
      toast('小电动机' + (hit.item.api.stall ? '被卡住：扇叶停转，电流变大' : '松开：扇叶重新转动'));
    } else if (pending) {
      // 正在等第二个接线柱：点到器材别处只是「点偏了」，别把已经选好的那个柱丢掉
      select(hit.item);
      toast('要接在红色接线柱上 —— 再点另一个柱');
    } else {
      select(hit.item); selectWire(null);
    }
  }
  drag = null;
});
canvas.addEventListener('pointercancel', () => {
  if (drag && drag.mode === 'wireDrag' && drag.wire) {
    hidePreview();
    removeWire(drag.wire.id);
  }
  drag = null;
  canvas.classList.remove('grabbing');
});

canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (state.lockCam) return;
  hidePreview();
  cam.distT = clamp(cam.distT * (1 + e.deltaY * 0.0011), 420, 3600);
}, { passive: false });

// 键盘：R 旋转 / Delete 移除
window.addEventListener('keydown', (e) => {
  if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
    e.preventDefault();
    if (e.shiftKey) redoHistory(); else undoHistory();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) {
    e.preventDefault();
    redoHistory();
    return;
  }
  if ((e.key === 'r' || e.key === 'R') && state.selected) rotateSelected();
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (selectedWire != null) { e.preventDefault(); removeWire(selectedWire); toast('导线已剪掉'); }
    else if (state.selected) { e.preventDefault(); removeItem(state.selected); }
  }
});

// 量一件器材的「实体包围盒」（相对 group 原点的偏移 + 半宽半深 + 顶面绝对高度）。
// 🔴 必须排除接触阴影：那是块比器材宽 1.6 倍的大平面，混进来会让导线在离器材
//    还有十几毫米的地方就开始爬坡，看着像「无缘无故拱起来」。
function measureSolid(item) {
  const g = item.group;
  g.updateWorldMatrix(true, true);
  const box = new THREE.Box3(), tmp = new THREE.Box3();
  g.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    if (item.api.shadow && o === item.api.shadow) return;
    if (o.userData.role === 'shadow') return;
    tmp.setFromObject(o);
    if (!tmp.isEmpty()) box.union(tmp);
  });
  if (box.isEmpty()) { item.solid = null; return; }
  item.solid = {
    cx: (box.min.x + box.max.x) / 2 - g.position.x,
    cz: (box.min.z + box.max.z) / 2 - g.position.z,
    hw: (box.max.x - box.min.x) / 2,
    hd: (box.max.z - box.min.z) / 2,
    top: box.max.y,
  };
}

function rotateSelected() {
  if (!state.selected) { toast('先点一台器材'); return; }
  const before = snapshotTable();
  state.selected.group.rotation.y += Math.PI / 2;
  measureSolid(state.selected);
  refreshWiresFor(state.selected);
  pushMemento(before, snapshotTable(), '旋转器材');
}

// ============================================================
//  渲染循环
// ============================================================
let lastT = 0, renderCount = 0;
let beadPhase = 0;
function stepWires(dt) {
  const on = state.showCurrent;
  wires.forEach((w) => {
    const show = on && w.energized && w.curve && w.beads;
    if (w.beads) w.beads.visible = !!show;
    if (!show) return;
    // 流速按电流饱和曲线：小电流也看得见，大电流不会飞成虚线
    const spd = 0.16 + 0.62 * (1 - Math.exp(-Math.min(40, w.flow || 0) / 0.45));
    w.phase = ((w.phase || 0) + dt * spd) % 1;
    w.beads.children.forEach((b, k) => {
      const t = (w.phase + k / BEADS_PER_WIRE) % 1;
      b.position.copy(w.curve.getPointAt(t));
    });
  });
}
function render() {
  renderer.render(scene, camera);
  renderCount++;
  updateLabels();
  updateWireX();
}
function loop(t) {
  // 🔴 dt 上限放到 0.1：软件渲染/低端机上一帧可能 300 ms，clamp 到 0.05 会让
  //    所有缓动（开关刀片）比真实时间慢好几倍 —— 看着像「点了没反应」。
  const dt = Math.min(0.1, (t - lastT) / 1000 || 0.016);
  lastT = t;
  updateCamera();
  items.forEach((it) => { if (it.api.step) it.api.step(dt); });
  stepWires(dt);
  render();
  requestAnimationFrame(loop);
}

let layoutCalls = 0;
function layout() {
  const w = Math.max(1, canvas.clientWidth);
  const h = Math.max(1, canvas.clientHeight);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  layoutCalls++;
  render();
}

// ============================================================
//  器材库面板（按 CATALOG 自动生成卡片）
// ============================================================
const ICONS = {
  rheostat: '<svg viewBox="0 0 44 32"><g stroke="#334155" stroke-width="1.6" fill="none">' +
    '<rect x="4" y="19" width="36" height="3" rx="1.2" fill="#cbd5e1"/>' +
    '<rect x="9" y="9" width="26" height="9" rx="4.5" fill="#e2e8f0" stroke="#64748b"/>' +
    '<path d="M6 9h32" stroke="#94a3b8" stroke-width="2"/>' +
    '<rect x="19" y="4" width="7" height="7" rx="1.5" fill="#475569" stroke="#334155"/>' +
    '<path d="M22.5 11v4" stroke="#b45309" stroke-width="2"/>' +
    '<circle cx="9" cy="15" r="2" fill="#dc2626" stroke="none"/><circle cx="35" cy="15" r="2" fill="#dc2626" stroke="none"/>' +
    '</g></svg>',
  battery: '<svg viewBox="0 0 44 32"><g stroke="#334155" stroke-width="1.5" fill="none">' +
    '<rect x="6" y="10" width="32" height="13" rx="2" fill="#e2e8f0"/>' +
    '<path d="M22 10v13" stroke="#94a3b8"/><path d="M13 6v4M31 6v4" stroke="#475569"/>' +
    '<text x="11" y="20" font-size="7" fill="#b91c1c" stroke="none">+</text>' +
    '<text x="28" y="20" font-size="7" fill="#1d4ed8" stroke="none">−</text></g></svg>',
  switch: '<svg viewBox="0 0 44 32"><g stroke="#334155" stroke-width="1.5" fill="none">' +
    '<rect x="4" y="20" width="36" height="3" rx="1.2" fill="#cbd5e1"/>' +
    '<circle cx="12" cy="20" r="2.6" fill="#94a3b8"/><circle cx="32" cy="20" r="2.6" fill="#94a3b8"/>' +
    '<path d="M12 19l17-9" stroke="#475569" stroke-width="2.4" stroke-linecap="round"/></g></svg>',
  bulb: '<svg viewBox="0 0 44 32"><g stroke="#334155" stroke-width="1.5" fill="none">' +
    '<circle cx="22" cy="14" r="8.5" fill="#fef9c3"/>' +
    '<path d="M18 22h8M19 25h6" stroke="#94a3b8"/>' +
    '<path d="M19 15l3-4 3 4-3 3z" stroke="#b45309" fill="none"/></g></svg>',
  ammeter: '<svg viewBox="0 0 44 32"><g stroke="#334155" stroke-width="1.5" fill="none">' +
    '<rect x="7" y="4" width="30" height="24" rx="3" fill="#f1f5f9"/>' +
    '<path d="M22 23l8-11" stroke="#b91c1c" stroke-width="2" stroke-linecap="round"/>' +
    '<circle cx="22" cy="23" r="1.8" fill="#334155" stroke="none"/>' +
    '<path d="M13 9q9-5 18 0" stroke="#94a3b8"/>' +
    '<text x="22" y="20" font-size="7" font-weight="700" fill="#334155" stroke="none" text-anchor="middle">A</text></g></svg>',
  voltmeter: '<svg viewBox="0 0 44 32"><g stroke="#334155" stroke-width="1.5" fill="none">' +
    '<rect x="7" y="4" width="30" height="24" rx="3" fill="#f1f5f9"/>' +
    '<path d="M22 23l8-11" stroke="#b91c1c" stroke-width="2" stroke-linecap="round"/>' +
    '<circle cx="22" cy="23" r="1.8" fill="#334155" stroke="none"/>' +
    '<path d="M13 9q9-5 18 0" stroke="#94a3b8"/>' +
    '<text x="22" y="20" font-size="7" font-weight="700" fill="#334155" stroke="none" text-anchor="middle">V</text></g></svg>',
  meter: '<svg viewBox="0 0 44 32"><g stroke="#334155" stroke-width="1.5" fill="none">' +
    '<rect x="7" y="5" width="30" height="22" rx="3" fill="#f1f5f9"/>' +
    '<path d="M22 22l7-9" stroke="#b91c1c" stroke-width="2" stroke-linecap="round"/>' +
    '<circle cx="22" cy="22" r="2" fill="#334155" stroke="none"/>' +
    '<path d="M13 10q9-5 18 0" stroke="#94a3b8"/></g></svg>',
};

Object.assign(ICONS, {
  galvanometer: '<svg viewBox="0 0 44 32"><g stroke="#334155" stroke-width="1.5" fill="none"><rect x="8" y="5" width="28" height="22" rx="3" fill="#f8fafc"/><path d="M12 21a12 12 0 0 1 20 0" stroke="#94a3b8"/><path d="M22 20l4-10" stroke="#dc2626" stroke-width="1.8"/><circle cx="22" cy="20" r="1.8" fill="#475569"/><text x="22" y="13" font-size="7" text-anchor="middle" fill="#0f172a" stroke="none">G</text></g></svg>',
  spdt: '<svg viewBox="0 0 44 32"><g stroke="#334155" stroke-width="1.5" fill="none"><rect x="4" y="20" width="36" height="4" rx="1.5" fill="#1e293b"/><circle cx="10" cy="19" r="2.2" fill="#94a3b8"/><circle cx="34" cy="19" r="2.2" fill="#94a3b8"/><circle cx="22" cy="19" r="2.2" fill="#f59e0b"/><path d="M22 18L11 9" stroke="#475569" stroke-width="2.4" stroke-linecap="round"/></g></svg>',
  plugbox: '<svg viewBox="0 0 44 32"><g stroke="#334155" stroke-width="1.4" fill="none"><rect x="4" y="12" width="36" height="12" rx="2.5" fill="#1e293b"/><circle cx="11" cy="18" r="2.6" fill="#f59e0b"/><circle cx="19" cy="18" r="2.6" fill="#f59e0b"/><circle cx="27" cy="18" r="2.6" fill="#94a3b8"/><circle cx="35" cy="18" r="2.6" fill="#f59e0b"/></g></svg>',
  motor: '<svg viewBox="0 0 44 32"><g stroke="#334155" stroke-width="1.5" fill="none"><rect x="6" y="19" width="32" height="6" rx="2" fill="#1e293b"/><circle cx="22" cy="15" r="7" fill="#e2e8f0"/><path d="M22 15l7-5M22 15l-7-4M22 15l1 8" stroke="#f97316" stroke-width="2.6" stroke-linecap="round"/></g></svg>',
});

// ============================================================
//  器材库缩略图：用一台【离屏 WebGL】把真器材拍成小图
// ------------------------------------------------------------
// 🔴 以前卡片上是一套手绘 SVG（`ICONS`），只覆盖 6 件，其余全靠兜底 ——
//    用户的原话是「缩略图没做好，要和它是一样的」。手绘再怎么画也不可能和
//    建模一致，所以干脆【拍真身】：同一个 buildXxx()、同一套光照，渲染成 PNG。
//    以后新增器材自动有图，不用再画一遍。
// ============================================================
let thumbR = null, thumbScene = null, thumbCam = null;
const THUMB_W = 176, THUMB_H = 132;
function ensureThumb() {
  if (thumbR) return true;
  try {
    const cv = document.createElement('canvas');
    cv.width = THUMB_W; cv.height = THUMB_H;
    thumbR = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: false, preserveDrawingBuffer: true });
    thumbR.setPixelRatio(1);
    if ('outputColorSpace' in thumbR) thumbR.outputColorSpace = THREE.SRGBColorSpace;
    thumbR.toneMapping = THREE.ACESFilmicToneMapping;
    thumbR.toneMappingExposure = 1.18;
    thumbR.setClearColor(0xe9eff7, 1);
    thumbScene = new THREE.Scene();
    thumbScene.environment = scene.environment;
    thumbScene.add(new THREE.HemisphereLight(0xffffff, 0x9aa9bb, 2.0));
    const d1 = new THREE.DirectionalLight(0xffffff, 2.3);
    d1.position.set(260, 380, 460);
    thumbScene.add(d1);
    const d2 = new THREE.DirectionalLight(0xbcd8ff, 0.6);
    d2.position.set(-340, 200, -260);
    thumbScene.add(d2);
    thumbCam = new THREE.PerspectiveCamera(32, THUMB_W / THUMB_H, 1, 60000);
    return true;
  } catch (e) {
    thumbR = null;
    return false;
  }
}

// 拍一件器材（1:1 尺寸，斜上前方看，和它在桌面上的角度一致）
function thumbDataUrl(buildFn) {
  if (!ensureThumb()) return null;
  let api = null;
  try {
    api = buildFn();
    const g = api.group;
    g.scale.setScalar(1);
    g.position.set(0, 0, 0);
    thumbScene.add(g);
    g.updateWorldMatrix(true, true);
    const box = new THREE.Box3(), tmp = new THREE.Box3();
    g.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      if (api.shadow && o === api.shadow) return;      // 接触阴影会把包围盒撑大
      tmp.setFromObject(o);
      if (!tmp.isEmpty()) box.union(tmp);
    });
    if (box.isEmpty()) { thumbScene.remove(g); return null; }
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const rad = Math.max(size.x, size.y, size.z) * 0.5;
    const fov = (thumbCam.fov * Math.PI) / 180;
    const dist = (rad / Math.sin(fov / 2)) * 1.06;
    const dir = new THREE.Vector3(0.6, 0.62, 0.9).normalize();
    thumbCam.position.copy(c).addScaledVector(dir, dist);
    thumbCam.lookAt(c);
    thumbCam.near = Math.max(0.4, dist - rad * 4);
    thumbCam.far = dist + rad * 8;
    thumbCam.updateProjectionMatrix();
    thumbR.render(thumbScene, thumbCam);
    const url = thumbR.domElement.toDataURL('image/png');
    thumbScene.remove(g);
    g.traverse((o) => {
      if (o.isMesh && o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
    });
    return url;
  } catch (e) {
    return null;
  }
}

// 逐件补图（一件一帧，别把首屏卡住）
function paintThumbs() {
  const cards = Array.prototype.slice.call(paletteEl.querySelectorAll('.kit-card'));
  let i = 0;
  const step = () => {
    if (i >= cards.length) {
      if (thumbR) { try { thumbR.forceContextLoss(); thumbR.dispose(); } catch (_) {} thumbR = null; }
      return;
    }
    const card = cards[i++];
    const meta = META[card.dataset.key];
    const build = meta && meta.build;
    if (build) {
      const url = thumbDataUrl(build);
      if (url) {
        const ic = card.querySelector('.ic');
        if (ic) ic.innerHTML = '<img src="' + url + '" alt="">';
      }
    }
    // 0 ms 间隔：headless / 后台标签页会把 setTimeout 节流到 ~1 s，
    // 用 12 ms 实测 6 秒只补出 7 张图。
    setTimeout(step, 0);
  };
  setTimeout(step, 240);
}

const paletteEl = $('palette');
function buildPalette() {
  CATALOG_ALL.forEach((c) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'kit-card' + (c.ready ? '' : ' soon');
    b.dataset.key = c.key || c.type;
    b.innerHTML =
      '<span class="ic">' + (ICONS[c.key || c.type] || ICONS[c.type] || '') + '</span>' +
      '<span class="tx"><span class="nm">' + c.label + '</span>' +
      '<span class="sp">' + (c.ready ? c.spec : '待加入') + '</span></span>';
    paletteEl.appendChild(b);
  });
}
buildPalette();
paintThumbs();

// 点击放一台 / 按住拖到桌面松手放
let cardDrag = null;
paletteEl.addEventListener('pointerdown', (e) => {
  const card = e.target.closest('.kit-card');
  if (!card) return;
  const meta = META[card.dataset.key];
  if (!meta || !meta.ready) {
    toast(meta ? meta.label + ' 还在开发中' : '这件器材还没做');
    return;
  }
  cardDrag = { key: card.dataset.key, x: e.clientX, y: e.clientY, moved: 0, ghost: null };
  try { card.setPointerCapture(e.pointerId); } catch (_) {}
});
paletteEl.addEventListener('pointermove', (e) => {
  if (!cardDrag) return;
  const dx = e.clientX - cardDrag.x, dy = e.clientY - cardDrag.y;
  cardDrag.moved += Math.abs(dx) + Math.abs(dy);
  cardDrag.x = e.clientX; cardDrag.y = e.clientY;
  if (cardDrag.moved > 6 && !cardDrag.ghost) {
    const g = document.createElement('div');
    g.className = 'pal-ghost';
    g.innerHTML = '<span class="nm">' + META[cardDrag.key].label + '</span>';
    document.body.appendChild(g);
    cardDrag.ghost = g;
    stageEl.classList.add('dropping');
  }
  if (cardDrag.ghost) {
    cardDrag.ghost.style.left = (e.clientX + 12) + 'px';
    cardDrag.ghost.style.top = (e.clientY - 18) + 'px';
  }
});
paletteEl.addEventListener('pointerup', (e) => {
  if (!cardDrag) return;
  const d = cardDrag;
  cardDrag = null;
  stageEl.classList.remove('dropping');
  if (d.ghost && d.ghost.parentNode) d.ghost.parentNode.removeChild(d.ghost);
  const rect = stageEl.getBoundingClientRect();
  const inside = e.clientX >= rect.left && e.clientX <= rect.right &&
                 e.clientY >= rect.top && e.clientY <= rect.bottom;
  if (d.moved > 6) {
    if (!inside) return;
    const p = tablePoint(e.clientX, e.clientY);
    addItem(d.key, p ? { x: p.x, z: p.z } : null);
  } else {
    addItem(d.key, null);
  }
});
paletteEl.addEventListener('pointercancel', () => {
  if (cardDrag && cardDrag.ghost && cardDrag.ghost.parentNode) cardDrag.ghost.parentNode.removeChild(cardDrag.ghost);
  cardDrag = null;
  stageEl.classList.remove('dropping');
});

// ============================================================
//  参数面板（选中器材时才出现）
// ============================================================
const paramsBox = $('params'), paramsHead = $('paramsHead'),
      paramsToggle = $('paramsToggle'), paramsBody = $('paramsBody'), pSel = $('pSel');
const paramsIsOpen = () => !!paramsBox && !paramsBox.classList.contains('collapsed');
function setParamsOpen(on) {
  if (!paramsBox) return;
  paramsBox.classList.toggle('collapsed', !on);
  paramsToggle.setAttribute('aria-expanded', on ? 'true' : 'false');
  paramsToggle.textContent = on ? '▾ 收起' : '▸ 展开';
  paramsToggle.title = on ? '收起参数面板' : '展开参数面板';
}
paramsToggle.addEventListener('click', (e) => { e.stopPropagation(); setParamsOpen(!paramsIsOpen()); });
paramsHead.addEventListener('click', (e) => {
  if (e.target.closest && e.target.closest('#paramsToggle')) return;
  setParamsOpen(!paramsIsOpen());
});
paramsBox.addEventListener('pointerdown', (e) => e.stopPropagation());
paramsBox.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });

let pSlideEl = null, pSlideOut = null, pRmaxEl = null, pRmaxOut = null;

function buildParams() {
  const delBtn = $('paramsDel');
  if (delBtn) delBtn.classList.toggle('show', !!state.selected);
  const it = state.selected;
  // ── 选中的是导线：换颜色 / 剪断 ────────────────────────────
  const selW = selectedWire != null ? wires.find((w) => w.id === selectedWire) : null;
  if (!it && selW) {
    pSlideEl = pSlideOut = pRmaxEl = pRmaxOut = null;
    pSel.innerHTML =
      '<div class="lab3d-field">' +
        '<label>导线颜色</label>' +
        '<div class="wire-colors">' +
          WIRE_COLORS.map((c) => '<button type="button" data-wc="' + c.id + '"' +
            (selW.color === c.id ? ' class="on"' : '') +
            ' style="background:#' + c.hex.toString(16).padStart(6, '0') + '"' +
            ' title="' + c.name + '色">' + c.name + '</button>').join('') +
        '</div>' +
        '<small>这根线接在 <b>' + selW.a.term + '</b> 与 <b>' + selW.b.term + '</b> 之间。' +
        '按住导线的任意一端往外拖，就能把它从接线柱上<b>拔下来</b>。</small>' +
      '</div>' +
      '<div class="lab3d-btnrow">' +
        '<button type="button" id="pWireDel">✂ 剪断</button>' +
        '<button type="button" id="pWireCancel">取消选择</button>' +
      '</div>';
    pSel.querySelectorAll('[data-wc]').forEach((b) => {
      b.addEventListener('click', () => {
        selW.color = b.dataset.wc;
        selW.mesh.material = (selectedWire === selW.id) ? wireMatSelOf(selW) : wireMatOf(selW);
        buildParams();
      });
    });
    $('pWireDel').addEventListener('click', () => { removeWire(selW.id); selectWire(null); });
    $('pWireCancel').addEventListener('click', () => selectWire(null));
    return;
  }
  if (!it) {
    pSel.innerHTML = '<div class="params-empty">点桌面上的器材，这里出现它的参数；点一根导线可以改颜色或剪断。</div>';
    pSlideEl = pSlideOut = pRmaxEl = pRmaxOut = null;
    return;
  }

  // ── 电池：节数（外观与电动势一起变）────────────────────────
  if (it.type === 'battery') {
    pSlideEl = pSlideOut = pRmaxEl = pRmaxOut = null;
    const n = it.api.getCells();
    pSel.innerHTML =
      '<div class="lab3d-field">' +
        '<label for="pBatCells">电池节数 <output id="pBatOut">' + n + ' 节 · ' + it.api.emf().toFixed(1) + ' V</output></label>' +
        '<input id="pBatCells" type="range" min="1" max="3" step="1" value="' + n + '">' +
        (it.key === 'storage'
          ? '<small>每节 <b>2 V</b>，三节固定串联，总电动势 6 V。</small>'
          : '<small>每节 <b>1.5 V</b>：一节 1.5 V、两节 3 V、三节 4.5 V。电池盒会跟着变长，读数按总电动势重算。</small>') +
      '</div>' +
      (it.api.setReversed
        ? '<div class="lab3d-field"><label class="chk"><input type="checkbox" id="pBatRev"' +
          (it.api.isReversed() ? ' checked' : '') + '> 正负极对调（电池反装）</label>' +
          '<small>勾上以后红柱和 ⊕ 一起换到另一头，电流方向随之反向 —— ' +
          '电表指针会朝反方向偏，正好用来演示「电池接反了」。</small></div>'
        : '') +
      '<div class="lab3d-btnrow">' +
        '<button type="button" id="pRotate">⟳ 转 90°</button>' +
        '<button type="button" id="pRemove">🗑 从桌上拿走</button>' +
      '</div>' +
      '<small style="display:block;margin-top:8px;color:#64748b;font-size:10px;line-height:1.55">' +
        (it.key === 'storage'
          ? '最左前侧银柱是<b>负极</b>、最右后侧<b>红柱是正极</b>；黄色联条已在内部把三节电池串联。</small>'
          : '默认<b>右端红柱是正极</b>、左端银柱是负极 —— 接反了电流方向相反（电表会反偏）。</small>');
    if (!it.api.setCells) {
      // 蓄电池：节数定死 3 节（2 V/节），面板只显示、不给滑条
      $('pBatCells').disabled = true;
      $('pBatCells').style.opacity = 0.45;
    }
    $('pBatCells').addEventListener('input', (e) => {
      if (!it.api.setCells) return;
      it.api.setCells(+e.target.value);
      nudgeIfOverlap(it);
      const o = $('pBatOut');
      if (o) o.textContent = it.api.getCells() + ' 节 · ' + it.api.emf().toFixed(1) + ' V';
      recompute();
      syncReadout();
    });
    if ($('pBatRev')) {
      $('pBatRev').addEventListener('change', (e) => {
        it.api.setReversed(e.target.checked);
        measureSolid(it);
        refreshWiresFor(it);
        recompute();
        syncReadout();
        toast(e.target.checked ? '电池反装了（正负极对调）' : '电池恢复正装');
      });
    }
    $('pRotate').addEventListener('click', rotateSelected);
    $('pRemove').addEventListener('click', () => removeItem(it));
    return;
  }

  // ── 电阻箱：四个转盘 + 总阻值 ──────────────────────────────
  if (it.type === 'resistancebox') {
    pSlideEl = pSlideOut = pRmaxEl = pRmaxOut = null;
    const DIG = [['d1000', '×1 k'], ['d100', '×100'], ['d10', '×10'], ['d1', '×1']];
    pSel.innerHTML =
      '<div class="lab3d-field">' +
        '<label>转盘 <output id="pRBoxOut">' + it.api.getR() + ' Ω</output></label>' +
        DIG.map(([k, lab]) =>
          '<label for="pRBox_' + k + '" style="margin-top:6px">' + lab +
            ' <output id="pRBoxV_' + k + '">' + it.api[k] + '</output></label>' +
          '<input id="pRBox_' + k + '" type="range" min="0" max="9" step="1" value="' + it.api[k] + '">'
        ).join('') +
        '<small>R = 千位×1000 + 百位×100 + 十位×10 + 个位 —— 和真电阻箱一样<b>跳档</b>，' +
        '刻度上直接读得出接入的阻值。</small>' +
      '</div>' +
      '<div class="lab3d-btnrow">' +
        '<button type="button" id="pRotate">⟳ 转 90°</button>' +
        '<button type="button" id="pRemove">🗑 从桌上拿走</button>' +
      '</div>';
    DIG.forEach(([k]) => {
      $('pRBox_' + k).addEventListener('input', (e) => {
        it.api.setDigit(k, +e.target.value);
        $('pRBoxV_' + k).textContent = it.api[k];
        $('pRBoxOut').textContent = it.api.getR() + ' Ω';
        recompute(); syncReadout();
      });
    });
    $('pRotate').addEventListener('click', rotateSelected);
    $('pRemove').addEventListener('click', () => removeItem(it));
    return;
  }

  // ── 导线电阻演示板：四根丝的规格 ────────────────────────────
  if (it.type === 'rheoboard') {
    pSlideEl = pSlideOut = pRmaxEl = pRmaxOut = null;
    pSel.innerHTML =
      '<div class="lab3d-field">' +
        '<label>板上四根电阻丝</label>' +
        '<div style="font-size:11px;line-height:1.9;color:#cbd5e1">' +
          RBOARD_WIRES.map((w, i) =>
            '<div><b>' + w.id + '</b>　' + w.spec +
            '　<button type="button" class="mini" data-wire="' + (i + 1) + 'a">接这根</button></div>'
          ).join('') +
        '</div>' +
        '<small>每根丝两头各一个接线柱（' + '<b>1a/1b</b> … <b>4a/4b</b>）。' +
        '换一根只要把两根导线挪到另一对柱子上 —— 「只变一个因素」就是一次接线动作。</small>' +
      '</div>' +
      '<div class="lab3d-btnrow">' +
        '<button type="button" id="pRotate">⟳ 转 90°</button>' +
        '<button type="button" id="pRemove">🗑 从桌上拿走</button>' +
      '</div>';
    pSel.querySelectorAll('[data-wire]').forEach((b) => {
      b.addEventListener('click', () => {
        toast('把导线接到 ' + b.dataset.wire + ' 柱上就能换成这根丝');
      });
    });
    $('pRotate').addEventListener('click', rotateSelected);
    $('pRemove').addEventListener('click', () => removeItem(it));
    return;
  }

  // ── 发光二极管：颜色 + 极性 ────────────────────────────────
  if (it.type === 'led') {
    pSlideEl = pSlideOut = pRmaxEl = pRmaxOut = null;
    const COLS = [['red', '红色 1.8V'], ['green', '绿色 2.1V'], ['blue', '蓝色 3.1V']];
    pSel.innerHTML =
      '<div class="lab3d-field">' +
        '<label>颜色</label>' +
        '<div class="lab3d-presets" style="grid-template-columns:repeat(3,1fr)">' +
          COLS.map(([c, lab]) =>
            '<button type="button" data-led="' + c + '"' +
            (it.api.color === c ? ' class="on"' : '') + '>' + lab + '</button>').join('') +
        '</div>' +
        '<label class="chk" style="margin-top:8px"><input id="pLedFlip" type="checkbox"' +
          (it.api.flip ? ' checked' : '') + '><span>引脚接反（长脚接 −）</span></label>' +
        '<small>二极管<b>只让电流单向通过</b>：从长脚（+）进才导通、才发光；' +
        '接反了几乎不导电，灯不亮 —— 这正是它和灯泡最要紧的区别。</small>' +
      '</div>' +
      '<div class="lab3d-btnrow">' +
        '<button type="button" id="pRotate">⟳ 转 90°</button>' +
        '<button type="button" id="pRemove">🗑 从桌上拿走</button>' +
      '</div>';
    pSel.querySelectorAll('[data-led]').forEach((b) => {
      b.addEventListener('click', () => {
        it.api.setColor(b.dataset.led);
        buildParams(); recompute(); syncReadout();
      });
    });
    $('pLedFlip').addEventListener('change', (e) => {
      it.api.flip = e.target.checked;
      recompute(); syncReadout();
    });
    $('pRotate').addEventListener('click', rotateSelected);
    $('pRemove').addEventListener('click', () => removeItem(it));
    return;
  }

  // ── 焦耳定律演示器：两只瓶的电阻 + 乙的并联丝 ────────────────
  if (it.type === 'joule') {
    pSlideEl = pSlideOut = pRmaxEl = pRmaxOut = null;
    const SEL = (k, lab, opts, cur) =>
      '<div class="lab3d-field"><label>' + lab + '</label>' +
      '<div class="lab3d-presets" style="grid-template-columns:repeat(' + opts.length + ',1fr)">' +
      opts.map((o) => '<button type="button" data-j="' + k + '" data-v="' + o[0] + '"' +
        (cur === o[0] ? ' class="on"' : '') + '>' + o[1] + '</button>').join('') +
      '</div></div>';
    pSel.innerHTML =
      SEL('R1', '甲 电阻', [[5, '5Ω'], [10, '10Ω'], [20, '20Ω']], it.api.R1) +
      SEL('R2', '乙 电阻', [[5, '5Ω'], [10, '10Ω'], [20, '20Ω']], it.api.R2) +
      SEL('R2b', '乙 并联丝', [[0, '不装'], [5, '5Ω'], [10, '10Ω'], [20, '20Ω']], it.api.R2b) +
      '<div class="lab3d-field"><small>接 <b>甲+/甲−</b>、<b>乙+/乙−</b> 两组柱。' +
      '通电后电阻丝放热，U 形管里的液柱被顶高 —— <b>谁升得快，谁产热多</b>。' +
      '把两只瓶的电阻调成一样、再看液柱，就能反过来验「Q 与 R 无关、只与 I²Rt 有关」。</small></div>' +
      '<div class="lab3d-btnrow">' +
        '<button type="button" id="pJouleReset">↺ 液柱归零</button>' +
        '<button type="button" id="pRemove">🗑 从桌上拿走</button>' +
      '</div>';
    pSel.querySelectorAll('[data-j]').forEach((b) => {
      b.addEventListener('click', () => {
        it.api[b.dataset.j] = +b.dataset.v;
        buildParams(); recompute(); syncReadout();
      });
    });
    $('pJouleReset').addEventListener('click', () => { it.api.resetHeat(); });
    $('pRemove').addEventListener('click', () => removeItem(it));
    return;
  }

  // ── 电热瓶：瓶里那段丝的阻值 ────────────────────────────────
  if (it.type === 'calorimeter') {
    pSlideEl = pSlideOut = pRmaxEl = pRmaxOut = null;
    pSel.innerHTML =
      '<div class="lab3d-field">' +
        '<label for="pCalR">电阻丝 <output id="pCalOut">' + it.api.R + ' Ω</output></label>' +
        '<input id="pCalR" type="range" min="1" max="50" step="1" value="' + it.api.R + '">' +
        '<small>瓶里的液体种类和质量是器材定死的，学生要变的是「换一段不同阻值的丝」。' +
        '通电后温度计升到多少度，就是这段丝放出的热。</small>' +
      '</div>' +
      '<div class="lab3d-btnrow">' +
        '<button type="button" id="pRotate">⟳ 转 90°</button>' +
        '<button type="button" id="pRemove">🗑 从桌上拿走</button>' +
      '</div>';
    $('pCalR').addEventListener('input', (e) => {
      it.api.setR(+e.target.value);
      $('pCalOut').textContent = it.api.R + ' Ω';
      recompute(); syncReadout();
    });
    $('pRotate').addEventListener('click', rotateSelected);
    $('pRemove').addEventListener('click', () => removeItem(it));
    return;
  }

  // ── 电位器：最大阻值 + 滑片位置 ────────────────────────────
  if (it.type === 'potentiometer') {
    pSlideEl = pSlideOut = pRmaxEl = pRmaxOut = null;
    const rab = (it.api.Rmax * it.api.pos).toFixed(1);
    const rbc = (it.api.Rmax * (1 - it.api.pos)).toFixed(1);
    pSel.innerHTML =
      '<div class="lab3d-field">' +
        '<label for="pPotR">最大阻值 <output id="pPotROut">' + it.api.Rmax + ' Ω</output></label>' +
        '<input id="pPotR" type="range" min="5" max="50" step="5" value="' + it.api.Rmax + '">' +
      '</div>' +
      '<div class="lab3d-field">' +
        '<label for="pPotP">滑片位置 <output id="pPotPOut">' + Math.round(it.api.pos * 100) + '%</output></label>' +
        '<input id="pPotP" type="range" min="0" max="1" step="0.01" value="' + it.api.pos + '">' +
        '<small>此刻 <b>a—b = ' + rab + ' Ω</b>、<b>b—c = ' + rbc + ' Ω</b>（两段之和恒等于 R<sub>max</sub>）。' +
        '接 a、b 两柱就是一个可调电阻；三柱全接就是分压器。</small>' +
      '</div>' +
      '<div class="lab3d-btnrow">' +
        '<button type="button" id="pRotate">⟳ 转 90°</button>' +
        '<button type="button" id="pRemove">🗑 从桌上拿走</button>' +
      '</div>';
    $('pPotR').addEventListener('input', (e) => {
      it.api.setRmax(+e.target.value);
      buildParams(); recompute(); syncReadout();
    });
    $('pPotP').addEventListener('input', (e) => {
      it.api.setPos(+e.target.value);
      const p = it.api.pos;
      $('pPotPOut').textContent = Math.round(p * 100) + '%';
      const small = pSel.querySelector('small');
      if (small) small.innerHTML = '此刻 <b>a—b = ' + (it.api.Rmax * p).toFixed(1) +
        ' Ω</b>、<b>b—c = ' + (it.api.Rmax * (1 - p)).toFixed(1) + ' Ω</b>（两段之和恒等于 R<sub>max</sub>）。' +
        '接 a、b 两柱就是一个可调电阻；三柱全接就是分压器。';
      recompute(); syncReadout();
    });
    $('pRotate').addEventListener('click', rotateSelected);
    $('pRemove').addEventListener('click', () => removeItem(it));
    return;
  }

  // ── 定值电阻：常用阻值 + 滑条 ──────────────────────────────
  if (it.type === 'resistor') {
    pSlideEl = pSlideOut = pRmaxEl = pRmaxOut = null;
    const PRES = [5, 10, 15, 20, 25];
    pSel.innerHTML =
      '<div class="lab3d-field">' +
        '<label>常用阻值</label>' +
        '<div class="lab3d-presets" style="grid-template-columns:repeat(5,1fr)">' +
          PRES.map((v) => '<button type="button" data-r="' + v + '">' + v + 'Ω</button>').join('') +
        '</div>' +
      '</div>' +
      '<div class="lab3d-field">' +
        '<label for="pResR">阻值 <output id="pResOut">' + it.api.R.toFixed(1) + ' Ω</output></label>' +
        '<input id="pResR" type="range" min="0.1" max="100" step="0.1" value="' + it.api.R + '">' +
        '<small>接 <b>a、b</b> 两柱。定值电阻的阻值不随温度、电压变 —— 正是「欧姆定律」里那个 R。</small>' +
      '</div>' +
      '<div class="lab3d-btnrow">' +
        '<button type="button" id="pRotate">⟳ 转 90°</button>' +
        '<button type="button" id="pRemove">🗑 从桌上拿走</button>' +
      '</div>';
    pSel.querySelectorAll('[data-r]').forEach((b) => {
      b.addEventListener('click', () => {
        it.api.setR(+b.dataset.r);
        buildParams(); recompute(); syncReadout();
      });
    });
    $('pResR').addEventListener('input', (e) => {
      it.api.setR(+e.target.value);
      $('pResOut').textContent = it.api.R.toFixed(1) + ' Ω';
      recompute(); syncReadout();
    });
    $('pRotate').addEventListener('click', rotateSelected);
    $('pRemove').addEventListener('click', () => removeItem(it));
    return;
  }

  // ── 学生电源：输出电压 0~9 V + 电源开关 ────────────────────
  if (it.type === 'power') {
    pSlideEl = pSlideOut = pRmaxEl = pRmaxOut = null;
    pSel.innerHTML =
      '<div class="lab3d-field">' +
        '<label for="pPwrV">输出电压 <output id="pPwrOut">' + it.api.emf.toFixed(1) + ' V</output></label>' +
        '<input id="pPwrV" type="range" min="0" max="9" step="0.5" value="' + it.api.emf + '">' +
        '<small>旋钮转到哪儿，输出就是多少伏（<b>0~9 V</b>，每格 0.5 V）。' +
        '真实的学生电源还有限流旋钮，这里只留调压。</small>' +
      '</div>' +
      '<div class="lab3d-field">' +
        '<label class="chk"><input id="pPwrOn" type="checkbox"' + (it.api.on ? ' checked' : '') + '>' +
          '<span>电源开关合上（有输出）</span></label>' +
      '</div>' +
      '<div class="lab3d-btnrow">' +
        '<button type="button" id="pRotate">⟳ 转 90°</button>' +
        '<button type="button" id="pRemove">🗑 从桌上拿走</button>' +
      '</div>';
    $('pPwrV').addEventListener('input', (e) => {
      it.api.setEmf(+e.target.value);
      $('pPwrOut').textContent = it.api.emf.toFixed(1) + ' V';
      recompute(); syncReadout();
    });
    $('pPwrOn').addEventListener('change', (e) => {
      it.api.setOn(e.target.checked);
      recompute(); syncReadout();
    });
    $('pRotate').addEventListener('click', rotateSelected);
    $('pRemove').addEventListener('click', () => removeItem(it));
    return;
  }

  // ── 电流表 / 电压表：量程由「接在哪个红柱」决定，这里只显示 + 调零 + 示数
  if (it.type === 'galvanometer') {
    pSlideEl = pSlideOut = pRmaxEl = pRmaxOut = null;
    const rec = results && results.components ? results.components[it.id] : null;
    const mA = rec && rec.wired ? (rec.reading || 0) * 1000 : 0;
    pSel.innerHTML =
      '<div class="lab3d-field">' +
        '<label>中心零位读数 <output>' + (rec && rec.wired ? ((mA >= 0 ? '+' : '') + mA.toFixed(1) + ' mA') : '—') + '</output></label>' +
        '<small>零刻度在表盘中央：电流从 <b>+</b> 柱进、<b>−</b> 柱出向右偏，反接向左偏。量程 ±30 mA，内阻约 2 Ω。</small>' +
      '</div>' +
      '<div class="lab3d-field">' +
        '<label>表针</label>' +
        '<div class="lab3d-presets" style="grid-template-columns:1fr 1fr">' +
          '<button type="button" id="pGalZero">' + (it.api.zeroed ? '✓ 已调零（再拧一下）' : '拧调零旋钮') + '</button>' +
          '<button type="button" id="pGalShow">' + (it.api.showValue ? '隐藏数显' : '表盘显示数显') + '</button>' +
        '</div>' +
      '</div>';
    $('pGalZero').addEventListener('click', () => { it.api.zero(); recompute(); buildParams(); });
    $('pGalShow').addEventListener('click', () => { it.api.setShowValue(!it.api.showValue); buildParams(); });
    return;
  }
  if (it.type === 'spdt') {
    pSlideEl = pSlideOut = pRmaxEl = pRmaxOut = null;
    const th = it.api.throw;
    pSel.innerHTML =
      '<div class="lab3d-field">' +
        '<label>刀片投向 <output>' + it.api.stateText() + '</output></label>' +
        '<div class="lab3d-presets" style="grid-template-columns:1fr 1fr">' +
          '<button type="button" id="pSp1" class="' + (th === 1 ? 'primary' : '') + '">投向 1</button>' +
          '<button type="button" id="pSp2" class="' + (th === 2 ? 'primary' : '') + '">投向 2</button>' +
        '</div>' +
        '<small>公共柱 <b>C</b> 与 <b>1</b> 或 <b>2</b> 接通：可做双路切换、换向或楼梯双控演示。</small>' +
      '</div>';
    $('pSp1').addEventListener('click', () => { it.api.setThrow(1); recompute(); buildParams(); });
    $('pSp2').addEventListener('click', () => { it.api.setThrow(2); recompute(); buildParams(); });
    return;
  }
  if (it.type === 'plugbox') {
    pSlideEl = pSlideOut = pRmaxEl = pRmaxOut = null;
    const st = it.api.state;
    const COILS = [6, 6, 4, 4, 2];
    pSel.innerHTML =
      '<div class="lab3d-field">' +
        '<label>接入阻值 <output>' + it.api.getR() + ' Ω</output></label>' +
        '<div class="lab3d-presets" style="grid-template-columns:repeat(5,1fr)">' +
          COILS.map((r, i) => '<button type="button" data-plug="' + i + '" class="' + (st[i] ? 'primary' : '') + '">P' + (i + 1) + '<br><small>' + r + 'Ω</small></button>').join('') +
        '</div>' +
        '<small><b>拔出</b>插塞 = 该段电阻丝接入；<b>插回</b> = 被铜塞短接。直接点桌上的铜插塞也可以拔插。</small>' +
      '</div>';
    pSel.querySelectorAll('[data-plug]').forEach((b) => {
      b.addEventListener('click', () => {
        it.api.togglePlug(+b.dataset.plug);
        recompute(); buildParams();
      });
    });
    return;
  }
  if (it.type === 'motor') {
    pSlideEl = pSlideOut = pRmaxEl = pRmaxOut = null;
    const rec = results && results.components ? results.components[it.id] : null;
    const rpm = rec ? Math.round(Math.abs(rec.rpm || 0)) : 0;
    pSel.innerHTML =
      '<div class="lab3d-field">' +
        '<label>转速 <output>' + rpm + ' r/min</output></label>' +
        '<small>通电后扇叶按真实转速旋转；反转接法扇叶反向。点扇叶或下面的按钮可以模拟<b>卡住</b>：电流变大、扇叶停转。</small>' +
      '</div>' +
      '<div class="lab3d-field">' +
        '<label>电枢电阻</label>' +
        '<div class="lab3d-presets" style="grid-template-columns:repeat(3,1fr)">' +
          [5, 10, 15].map((r) => '<button type="button" data-mr="' + r + '" class="' + (it.api.Rcoil === r ? 'primary' : '') + '">' + r + ' Ω</button>').join('') +
        '</div>' +
      '</div>' +
      '<div class="lab3d-btnrow">' +
        '<button type="button" id="pMotorStall">' + (it.api.stall ? '松开扇叶' : '卡住扇叶') + '</button>' +
      '</div>';
    pSel.querySelectorAll('[data-mr]').forEach((b) => b.addEventListener('click', () => { it.api.Rcoil = +b.dataset.mr; recompute(); buildParams(); }));
    $('pMotorStall').addEventListener('click', () => { it.api.stall = !it.api.stall; recompute(); buildParams(); });
    return;
  }
  if (it.type === 'ammeter' || it.type === 'voltmeter') {
    pSlideEl = pSlideOut = pRmaxEl = pRmaxOut = null;
    const isA = it.type === 'ammeter';
    const rec = results && results.components ? results.components[it.id] : null;
    const rng = rec && rec.rangeWired ? rec.range : it.api.range;
    const unit = isA ? 'A' : 'V';
    const reading = rec && rec.wired ? (rec.reading || 0) : 0;
    const taps = isA ? ['0.6', '3'] : ['3', '15'];
    pSel.innerHTML =
      '<div class="lab3d-field">' +
        '<label>当前量程 <output>' + (rec && rec.rangeWired ? rng + ' ' + unit : '未接量程柱') + '</output></label>' +
        '<small>量程由<b>导线接在哪个红柱</b>决定：接 <b>' + taps[0] + '</b> 柱是 0～' + taps[0] +
        ' ' + unit + '，接 <b>' + taps[1] + '</b> 柱是 0～' + taps[1] + ' ' + unit +
        '。黑柱是公共端（' + (isA ? '电流从红柱进、黑柱出' : '并联在被测元件两端') + '）。</small>' +
      '</div>' +
      '<div class="lab3d-field">' +
        '<label class="chk"><input id="pMeterZero" type="checkbox"' + (it.api.zeroed ? ' checked' : '') + '>' +
          '<span>指针已调零（在零刻度线上）</span></label>' +
        '<label class="chk"><input id="pMeterValue" type="checkbox"' + (it.api.showValue ? ' checked' : '') + '>' +
          '<span>在表盘上显示读数</span></label>' +
        '<small>取消调零后指针会偏离零刻度；点表盘右下角的<b>调零旋钮</b>即可归零。' +
        '指针示数 = <b>' + (it.api.indicated ? it.api.indicated(reading).toFixed(3) : reading.toFixed(3)) +
        ' ' + unit + '</b>' +
        (rec && rec.reversed ? ' · <b style="color:#fca5a5">正负接线柱接反，指针顶在左边</b>' : '') +
        (rec && rec.overRange ? ' · <b style="color:#fca5a5">超过量程</b>' : '') +
        '</small>' +
      '</div>' +
      '<div class="lab3d-btnrow">' +
        '<button type="button" id="pRotate">⟳ 转 90°</button>' +
        '<button type="button" id="pRemove">🗑 从桌上拿走</button>' +
      '</div>';
    $('pMeterZero').addEventListener('change', (e) => {
      it.api.setZeroed(e.target.checked);
      recompute();
      syncReadout();
      toast(e.target.checked ? '电表已调零' : '指针已偏离零刻度 —— 点表盘右下角的调零旋钮可归零');
    });
    $('pMeterValue').addEventListener('change', (e) => {
      it.api.setShowValue(e.target.checked);
    });
    $('pRotate').addEventListener('click', rotateSelected);
    $('pRemove').addEventListener('click', () => removeItem(it));
    return;
  }

  // ── 灯泡：额定电压 / 额定功率 / 灯丝温度两项开关 ────────────
  // 规格与 2D「电路实验沙盒」的 PARAM_UI.bulb 一一对应（含三个常用规格按钮）。
  if (it.type === 'bulb') {
    pSlideEl = pSlideOut = pRmaxEl = pRmaxOut = null;
    const PRESETS = [
      { v: 2.5, w: 0.75, t: '2.5V / 0.75W（0.3A）—— 实验室最常见的那只' },
      { v: 3.8, w: 1.1, t: '3.8V / 1.1W（0.3A）—— 手电筒灯泡' },
      { v: 1.5, w: 0.3, t: '1.5V / 0.3W（0.2A）—— 一节干电池就能点亮的小电珠' },
    ];
    const presetHtml = PRESETS.map((p) =>
      '<button type="button" data-bv="' + p.v + '" data-bw="' + p.w + '" title="' + p.t + '">' +
        p.v.toFixed(1) + 'V<small>' + p.w.toFixed(2) + 'W</small></button>').join('');
    pSel.innerHTML =
      '<div class="lab3d-field">' +
        '<label>常用规格</label>' +
        '<div class="lab3d-presets">' + presetHtml + '</div>' +
      '</div>' +
      '<div class="lab3d-field">' +
        '<label for="pBulbV">额定电压 <output id="pBulbVOut">' + it.api.ratedV.toFixed(1) + ' V</output></label>' +
        '<input id="pBulbV" type="range" min="1.5" max="6" step="0.1" value="' + it.api.ratedV + '">' +
      '</div>' +
      '<div class="lab3d-field">' +
        '<label for="pBulbW">额定功率 <output id="pBulbWOut">' + it.api.ratedW.toFixed(2) + ' W</output></label>' +
        '<input id="pBulbW" type="range" min="0.2" max="3" step="0.1" value="' + it.api.ratedW + '">' +
      '</div>' +
      '<div class="lab3d-field">' +
        '<label class="chk"><input id="pBulbTemp" type="checkbox"' + (it.api.tempDependent ? ' checked' : '') + '>' +
          '<span>灯丝电阻随温度升高而增大</span></label>' +
        '<label class="chk"><input id="pBulbShowT" type="checkbox"' + (it.api.showTemp ? ' checked' : '') + '>' +
          '<span>在灯泡上方显示灯丝温度</span></label>' +
        '<small>额定电阻 = U<sub>额</sub>²/P<sub>额</sub>；勾上第一项后，灯丝越热电阻越大，' +
        '实际功率就达不到「U²/R」算出来的那个值 —— 这正是真灯泡和定值电阻的区别。</small>' +
      '</div>' +
      '<div class="lab3d-btnrow">' +
        '<button type="button" id="pRotate">⟳ 转 90°</button>' +
        '<button type="button" id="pRemove">🗑 从桌上拿走</button>' +
      '</div>';

    const applyPreset = (v, w) => {
      it.api.setRated(v, w);
      buildParams();          // 重画面板（滑条位置要跟着跳）
      recompute();
      syncReadout();
    };
    pSel.querySelectorAll('[data-bv]').forEach((b) => {
      b.addEventListener('click', () => applyPreset(+b.dataset.bv, +b.dataset.bw));
    });
    $('pBulbV').addEventListener('input', (e) => {
      it.api.setRated(+e.target.value, null);
      $('pBulbVOut').textContent = it.api.ratedV.toFixed(1) + ' V';
      recompute(); syncReadout();
    });
    $('pBulbW').addEventListener('input', (e) => {
      it.api.setRated(null, +e.target.value);
      $('pBulbWOut').textContent = it.api.ratedW.toFixed(2) + ' W';
      recompute(); syncReadout();
    });
    $('pBulbTemp').addEventListener('change', (e) => {
      it.api.tempDependent = e.target.checked;
      recompute(); syncReadout();
    });
    $('pBulbShowT').addEventListener('change', (e) => {
      it.api.showTemp = e.target.checked;
      updateLabels(); syncReadout();
    });
    $('pRotate').addEventListener('click', rotateSelected);
    $('pRemove').addEventListener('click', () => removeItem(it));
    return;
  }

  // ── 开关：只有一个「合上 / 抬起」──────────────────────────
  if (it.type === 'switch') {
    pSlideEl = pSlideOut = pRmaxEl = pRmaxOut = null;
    const closed = it.api.isClosed();
    pSel.innerHTML =
      '<div class="lab3d-field">' +
        '<label>刀片状态 <output id="pSwOut">' + it.api.stateText() + '</output></label>' +
        '<small>点画面里的<b>刀片</b>或那只浅蓝手柄，也能直接开合。</small>' +
      '</div>' +
      '<div class="lab3d-btnrow">' +
        '<button type="button" class="primary" id="pSwToggle">' + (closed ? '↥ 抬起（断开）' : '↧ 合上（闭合）') + '</button>' +
        '<button type="button" id="pRotate">⟳ 转 90°</button>' +
      '</div>' +
      '<div class="lab3d-btnrow">' +
        '<button type="button" id="pRemove">🗑 从桌上拿走</button>' +
      '</div>' +
      '<small style="display:block;margin-top:8px;color:#64748b;font-size:10px;line-height:1.55">' +
        'A、B 两个红色滚花柱就是接线柱：<b>先点一个、再点另一个</b>，就接出一根导线。' +
        '接上电池组就是一个真回路，读数在右侧。</small>';
    $('pSwToggle').addEventListener('click', () => {
      it.api.toggle();
      buildParams();
      recompute();
      toast('开关' + (it.api.isClosed() ? '闭合（通路）' : '断开（断路）'));
    });
    $('pRotate').addEventListener('click', rotateSelected);
    $('pRemove').addEventListener('click', () => removeItem(it));
    return;
  }

  pSel.innerHTML =
    '<div class="lab3d-field">' +
      '<label for="pSlide">滑片位置 <output id="pSlideOut">' + Math.round(it.api.getSlide() * 100) + ' %</output></label>' +
      '<input id="pSlide" type="range" min="0" max="100" step="1" value="' + Math.round(it.api.getSlide() * 100) + '">' +
      '<small>拖它，接入的那段丝（橙色）跟着变长变短。</small>' +
    '</div>' +
    '<div class="lab3d-field">' +
      '<label for="pRmax">最大阻值 R<sub>max</sub> <output id="pRmaxOut">' + it.Rmax + ' Ω</output></label>' +
      '<input id="pRmax" type="range" min="5" max="50" step="5" value="' + it.Rmax + '">' +
      '<small>实验室那只的铭牌通常是 <b>20 Ω 2 A</b>。</small>' +
    '</div>' +
    '<div class="lab3d-btnrow">' +
      '<button type="button" id="pRotate">⟳ 转 90°</button>' +
      '<button type="button" id="pRemove">🗑 从桌上拿走</button>' +
    '</div>';
  pSlideEl = $('pSlide'); pSlideOut = $('pSlideOut');
  pRmaxEl = $('pRmax'); pRmaxOut = $('pRmaxOut');
  pSlideEl.addEventListener('input', (e) => {
    if (!state.selected) return;
    state.selected.api.setSlide(+e.target.value / 100);
    refreshParams();
    scheduleRecompute();
  });
  pRmaxEl.addEventListener('input', (e) => {
    if (!state.selected) return;
    state.selected.Rmax = +e.target.value;
    refreshParams();
    scheduleRecompute();
  });
  $('pRotate').addEventListener('click', rotateSelected);
  $('pRemove').addEventListener('click', () => removeItem(state.selected));
}

function refreshParams() {
  const it = state.selected;
  if (it && it.type === 'battery') {
    const o = $('pBatOut');
    if (o) o.textContent = it.api.getCells() + ' 节 · ' + it.api.emf().toFixed(1) + ' V';
    syncReadout();
    syncCtl();
    return;
  }
  if (it && it.type === 'switch') {
    const o = $('pSwOut');
    if (o) o.textContent = it.api.stateText();
    syncReadout();
    syncCtl();
    return;
  }
  if (it && pSlideEl) {
    const s = Math.round(it.api.getSlide() * 100);
    pSlideEl.value = s;
    pSlideOut.textContent = s + ' %';
    pRmaxOut.textContent = it.Rmax + ' Ω';
  }
  syncReadout();
  syncCtl();
}

function syncReadout() {
  const it = state.selected;
  if (!it) {
    const comps = results && results.components ? Object.values(results.components) : [];
    let maxI = 0, main = null;
    comps.forEach((c) => {
      if (c.type === 'ammeter' || c.type === 'voltmeter' || c.type === 'galvanometer') return;
      const ai = Math.abs(c.i || 0);
      if (ai > maxI) { maxI = ai; main = c; }
    });
    if (main && maxI > 1e-4) {
      const bulb = comps.find((c) => c.type === 'bulb');
      $('roR').innerHTML = fmtV(maxI) + '<small>A</small>';
      $('roSub').innerHTML = '电路已接通' + (bulb ? ' · 灯泡 ' + fmtV(bulb.v || 0) + ' V · 亮度 ' + Math.round((bulb.brightness || 0) * 100) + '%' : '');
    } else {
      $('roR').innerHTML = '—<small>Ω</small>';
      $('roSub').textContent = items.length ? '点一台器材看它的读数' : '桌上还没有器材';
    }
    return;
  }
  // 🔴 读数卡的三条分支必须【互斥且齐全】：漏一个 type，非变阻器就会掉进
  //    `it.api.previewR` 里 —— 那台器材没有这个方法，整页在 addItem 里就崩了。
  const r = results && results.components ? results.components[it.id] : null;
  const cur = r ? ' · I = ' + fmtV(Math.abs(r.i || 0)) + ' A' : '';
  if (it.type === 'switch') {
    const closed = it.api.isClosed();
    $('roR').innerHTML = closed ? '通<small>路</small>' : '断<small>路</small>';
    $('roSub').innerHTML = '开关' + (closed ? '<b>已合上</b>' : '<b>已抬起</b>') +
      ' · 导线 ' + wires.length + ' 根' + cur;
    return;
  }
  if (it.type === 'battery') {
    $('roR').innerHTML = it.api.emf().toFixed(1) + '<small>V</small>';
    $('roSub').innerHTML = it.api.getCells() + ' 节 × ' + (it.key === 'storage' ? '2' : '1.5') + ' V' + cur;
    return;
  }
  if (it.type === 'resistancebox') {
    const r = results && results.components ? results.components[it.id] : null;
    $('roR').innerHTML = it.api.getR() + '<small>Ω</small>';
    $('roSub').innerHTML = '电阻箱' + (r ? ' · I = ' + fmtV(Math.abs(r.i || 0)) + ' A' : '');
    return;
  }
  if (it.type === 'rheoboard') {
    const r = results && results.components ? results.components[it.id] : null;
    $('roR').innerHTML = '4<small>根丝</small>';
    $('roSub').innerHTML = '电阻示教板' + (r ? ' · I = ' + fmtV(Math.abs(r.i || 0)) + ' A' : ' · 选一对柱子接入');
    return;
  }
  if (it.type === 'led') {
    const r = results && results.components ? results.components[it.id] : null;
    const on = it.api.getBrightness() > 0.05;
    $('roR').innerHTML = on ? '导<small>通</small>' : '截<small>止</small>';
    $('roSub').innerHTML = '发光二极管 · ' +
      ({ red: '红 1.8V', green: '绿 2.1V', blue: '蓝 3.1V' })[it.api.color] +
      (r ? ' · I = ' + fmtV(Math.abs(r.i || 0)) + ' A' : '') +
      (r && r.overload ? ' · <b style="color:#fca5a5">电流过大</b>' : '');
    return;
  }
  if (it.type === 'joule') {
    const r = results && results.components ? results.components[it.id] : null;
    const p0 = r && r.boxes ? r.boxes[0].p : 0;
    const p1 = r && r.boxes ? r.boxes[1].p : 0;
    $('roR').innerHTML = fmtV(p0 + p1) + '<small>W</small>';
    $('roSub').innerHTML = '甲 ' + fmtV(p0) + ' W · 乙 ' + fmtV(p1) + ' W';
    return;
  }
  if (it.type === 'calorimeter') {
    const r = results && results.components ? results.components[it.id] : null;
    $('roR').innerHTML = Math.round(it.api.getTemp()) + '<small>℃</small>';
    $('roSub').innerHTML = '电热瓶 · ' + it.api.R + ' Ω' +
      (r ? ' · P = ' + fmtV(Math.abs(r.p || 0)) + ' W' : '');
    return;
  }
  if (it.type === 'potentiometer') {
    const r = results && results.components ? results.components[it.id] : null;
    $('roR').innerHTML = (it.api.Rmax * it.api.pos).toFixed(1) + '<small>Ω</small>';
    $('roSub').innerHTML = 'a—b 段 · b—c = ' + (it.api.Rmax * (1 - it.api.pos)).toFixed(1) + ' Ω' +
      (r ? ' · I = ' + fmtV(Math.abs(r.i || 0)) + ' A' : '');
    return;
  }
  if (it.type === 'resistor') {
    const r = results && results.components ? results.components[it.id] : null;
    $('roR').innerHTML = it.api.R.toFixed(1) + '<small>Ω</small>';
    $('roSub').innerHTML = '定值电阻' + (r ? ' · I = ' + fmtV(Math.abs(r.i || 0)) + ' A' : '');
    return;
  }
  if (it.type === 'power') {
    const r = results && results.components ? results.components[it.id] : null;
    $('roR').innerHTML = it.api.emf.toFixed(1) + '<small>V</small>';
    $('roSub').innerHTML = '学生电源' + (it.api.on ? '' : ' · <b>开关断开</b>') +
      (r ? ' · I = ' + fmtV(Math.abs(r.i || 0)) + ' A' : '');
    return;
  }
  if (it.type === 'galvanometer') {
    const rec = results && results.components ? results.components[it.id] : null;
    const mA = rec && rec.wired ? (rec.reading || 0) * 1000 : 0;
    $('roR').innerHTML = (rec && rec.wired ? ((mA >= 0 ? '+' : '') + mA.toFixed(1)) : '0') + '<small>mA</small>';
    const dirTxt = mA < -0.05 ? ' · <b style="color:#fca5a5">电流反向（指针向左）</b>' : (mA > 0.05 ? ' · 指针向右' : '');
    $('roSub').innerHTML = '灵敏电流计 · 中心零位' + dirTxt + cur;
    return;
  }
  if (it.type === 'spdt') {
    $('roR').innerHTML = it.api.throw === 1 ? '1—<small>C</small>' : '2—<small>C</small>';
    $('roSub').innerHTML = '单刀双掷开关 · ' + it.api.stateText() + ' · 导线 ' + wires.length + ' 根' + cur;
    return;
  }
  if (it.type === 'plugbox') {
    $('roR').innerHTML = it.api.getR() + '<small>Ω</small>';
    $('roSub').innerHTML = '插入式电阻箱 · 拔出 ' + it.api.state.filter(Boolean).length + ' 只插塞' + cur;
    return;
  }
  if (it.type === 'motor') {
    const rec = results && results.components ? results.components[it.id] : null;
    const rpm = rec ? Math.round(Math.abs(rec.rpm || 0)) : 0;
    $('roR').innerHTML = rpm + '<small>r/min</small>';
    $('roSub').innerHTML = '小电动机' + (it.api.stall ? ' · <b>卡住</b>' : '') + (rec && rec.reversed ? ' · 反转' : '') + cur;
    return;
  }
  if (it.type === 'ammeter' || it.type === 'voltmeter') {
    const isA = it.type === 'ammeter';
    const unit = isA ? 'A' : 'V';
    const rec = results && results.components ? results.components[it.id] : null;
    const v = rec && rec.wired ? (rec.reading || 0) : 0;
    $('roR').innerHTML = (Math.abs(v) < 5e-4 ? '0' : v.toFixed(2)) + '<small>' + unit + '</small>';
    const bits = [];
    if (rec && rec.rangeWired) bits.push('量程 0～' + rec.range + ' ' + unit);
    else bits.push('未接量程柱');
    if (rec && rec.reversed) bits.push('<b style="color:#fca5a5">接反</b>');
    if (rec && rec.overRange) bits.push('<b style="color:#fca5a5">超量程</b>');
    $('roSub').innerHTML = bits.join(' · ');
    return;
  }
  if (it.type === 'bulb') {
    const br = it.api.getBrightness();
    const tc = it.api.getTempC();
    // 主读数给「实际功率占额定的比例」，因为那才是学生看到的「多亮」；
    // 电流放在副行，和读数表里那一行对得上。
    $('roR').innerHTML = (br * 100).toFixed(0) + '<small>% 亮度</small>';
    $('roSub').innerHTML = '灯丝 <b>' + Math.round(tc) + ' ℃</b>' +
      (r ? ' · I = ' + fmtV(Math.abs(r.i || 0)) + ' A' : '') +
      (it.api.isOverload() ? ' · <b style="color:#fca5a5">超过额定功率</b>' : '');
    return;
  }
  if (it.type === 'rheostat') {
    const rr = it.api.previewR(it.Rmax);
    $('roR').innerHTML = rr.toFixed(1) + '<small>Ω</small>';
    $('roSub').innerHTML = '滑片 <b>' + Math.round(it.api.getSlide() * 100) + '%</b>' +
      (cur || ' · 按 A—C 接法预演');
    return;
  }
  $('roR').innerHTML = '—';
  $('roSub').textContent = metaOf(it).label;
}

function syncCtl() {
  const it = state.selected;
  const sl = $('cSlide'), out = $('cSlideV');
  if (it && typeof it.api.setSlide !== 'function') {
    sl.disabled = true;
    out.textContent = '—';
    $('btnRotate').disabled = false;
    $('btnDelete').disabled = false;
    $('cRotate').disabled = false;
    $('cDelete').disabled = false;
    return;
  }
  if (it) {
    sl.disabled = false;
    const s = Math.round(it.api.getSlide() * 100);
    sl.value = s;
    out.textContent = s + '%';
  } else {
    sl.disabled = true;
    out.textContent = '—';
  }
  $('btnRotate').disabled = !it;
  $('btnDelete').disabled = !it;
  $('cRotate').disabled = !it;
  $('cDelete').disabled = !it;
}

function syncRoad() {
  const road = $('road');
  const ready = CATALOG_ALL.filter((c) => c.ready).length;
  road.innerHTML = CATALOG_ALL.map((c) =>
    '<li class="' + (c.ready ? 'done' : '') + '"><span class="dot"></span>' +
    '<span>' + c.label + '</span>' +
    '<span class="tag">' + (c.ready ? '已加入' : '待开发') + '</span></li>'
  ).join('');
  $('roadPill').textContent = ready + ' / ' + CATALOG_ALL.length;
  $('kitCount').textContent = ready + ' 件';
}

function syncUI() {
  buildParams();
  refreshParams();
  syncRoad();
  if (guidePanel && !guidePanel.hidden) refreshGuideGear();
  if (schemOpen) renderSchematic();
  syncHistoryButtons();
}

// ============================================================
//  事件绑定
// ============================================================
$('cSlide').addEventListener('input', (e) => {
  if (!state.selected) return;
  state.selected.api.setSlide(+e.target.value / 100);
  refreshParams();
  scheduleRecompute();
});
$('cRotate').addEventListener('click', rotateSelected);
$('cDelete').addEventListener('click', () => removeItem(state.selected));
$('btnRotate').addEventListener('click', rotateSelected);
$('btnDelete').addEventListener('click', () => removeItem(state.selected));
$('btnClear').addEventListener('click', clearAll);

// 导线中点的小叉：点一下就剪断
if (wireXEl) {
  wireXEl.addEventListener('click', (e) => {
    e.stopPropagation();
    if (selectedWire == null) return;
    const id = selectedWire;
    selectWire(null);
    removeWire(id);
    toast('导线剪断了');
  });
}
// 参数面板左上角的叉：把选中的器材从桌上拿走
$('paramsDel').addEventListener('click', (e) => {
  e.stopPropagation();                 // 别冒泡到 paramsHead（那会把面板折叠起来）
  if (!state.selected) return;
  const nm = metaOf(state.selected).label;
  removeItem(state.selected);
  toast('已把 ' + nm + ' 从桌上拿走');
});
$('cView').addEventListener('click', () => {
  const order = ['persp', 'front', 'top', 'closeup'];
  const i = order.indexOf(state.view);
  applyView(order[(i + 1) % order.length]);
});
document.querySelectorAll('.tb-funcs [data-view]').forEach((b) => {
  b.addEventListener('click', () => applyView(b.dataset.view));
});

// —— 参考站式竖栏 / 底部工具条（阶段 2）——
function clearAllWires() {
  const before = snapshotTable();
  wires.slice().forEach((w) => removeWireRaw(w.id));
  selectWire(null);
  cancelPending();
  pushMemento(before, snapshotTable(), '拆下全部导线');
  toast('导线已全部拆下');
}
$('heClearWires').addEventListener('click', clearAllWires);
$('heClearAll').addEventListener('click', clearAll);
$('heUndo').addEventListener('click', undoHistory);
$('heRedo').addEventListener('click', redoHistory);
$('heReset').addEventListener('click', clearAll);
$('heFit').addEventListener('click', () => { applyView('persp'); fitToDesk(); });
$('heCenter').addEventListener('click', () => { fitToDesk(); toast('已居中显示'); });
const settingsPanel = $('heSettingsPanel');
function toggleSettings(force) {
  const open = force != null ? force : settingsPanel.hidden;
  settingsPanel.hidden = !open;
  $('heSettings').classList.toggle('on', open);
  if (open) {
    $('sShadow').checked = state.shadow;
    $('sLabels').checked = state.labels;
    $('sCurrent').checked = state.showCurrent;
    $('sAutoRead').checked = state.autoRead;
  }
}
$('heSettings').addEventListener('click', () => toggleSettings());
$('heSettingsClose').addEventListener('click', () => toggleSettings(false));
// —— 指南抽屉 ——
const guidePanel = $('heGuidePanel');
function refreshGuideGear() {
  const ul = $('guideGear');
  if (!ul) return;
  if (!items.length) { ul.innerHTML = '<li>桌面上还没有器材，从左侧器材箱取一件摆上来。</li>'; return; }
  ul.innerHTML = items.map((it) => {
    const m = metaOf(it);
    return `<li>${m.label}${m.spec ? ' · ' + m.spec : ''}</li>`;
  }).join('');
}
function toggleGuide(force) {
  const open = force != null ? force : guidePanel.hidden;
  guidePanel.hidden = !open;
  $('heGuide').classList.toggle('on', open);
  if (open) refreshGuideGear();
}
$('heGuide').addEventListener('click', () => toggleGuide());
$('heGuideClose').addEventListener('click', () => toggleGuide(false));
document.querySelectorAll('#guideTabs button').forEach((b) => {
  b.addEventListener('click', () => {
    document.querySelectorAll('#guideTabs button').forEach((x) => x.classList.toggle('on', x === b));
    ['gear', 'step', 'data', 'conc', 'prin', 'wrong'].forEach((s) => {
      const sec = $('sec-' + s); if (sec) sec.hidden = s !== b.dataset.sec;
    });
  });
});
// —— 数据记录表：记录这一组 / 清空数据 ——
let records = [];
function loadRows() {
  const out = [];
  items.forEach((it) => {
    const r = results && results.components ? results.components[it.id] : null;
    if (!r) return;
    const m = metaOf(it);
    let bright = '—';
    if (it.api && typeof it.api.getBrightness === 'function') {
      bright = Math.round(it.api.getBrightness() * 100) + '%';
    }
    out.push({ name: m.label, v: r.v || 0, i: r.i || 0, p: r.p || 0, bright });
  });
  return out;
}
function renderRecords() {
  const wrap = $('recWrap');
  const cnt = $('recCnt');
  if (cnt) cnt.textContent = records.length;
  if (!records.length) {
    wrap.innerHTML = '<p class="rec-empty">还没有记录。改一次条件，点「记录这一组」。</p>';
    return;
  }
  let html = '<table class="hd-rec-table"><thead><tr><th>组</th><th>器材</th><th>U/V</th><th>I/A</th><th>P/W</th><th>亮度</th></tr></thead><tbody>';
  records.forEach((rec) => {
    rec.rows.forEach((row, k) => {
      html += `<tr><td>${k === 0 ? rec.no : ''}</td><td class="nm">${row.name}</td><td>${row.v.toFixed(2)}</td><td>${row.i.toFixed(3)}</td><td>${row.p.toFixed(2)}</td><td>${row.bright}</td></tr>`;
    });
  });
  html += '</tbody></table>';
  wrap.innerHTML = html;
}
$('recAdd').addEventListener('click', () => {
  const rows = loadRows();
  if (!rows.length) { toast('先在桌上接好电路，再记录这一组'); return; }
  records.push({ no: records.length + 1, rows });
  renderRecords();
});
$('recClear').addEventListener('click', () => { records = []; renderRecords(); });

// ============================================================
//  电路图弹窗：按当前器材画一张教材风格示意图
// ============================================================
const schemPanel = $('heSchemPanel');
let schemOpen = false;
const SCHEM_LOADS = ['bulb', 'resistor', 'led', 'rheostat', 'resistancebox',
  'potentiometer', 'calorimeter', 'joule', 'rheoboard'];

function schemClassify() {
  return {
    sources: items.filter((it) => it.type === 'battery' || it.type === 'power'),
    switches: items.filter((it) => it.type === 'switch'),
    ammeters: items.filter((it) => it.type === 'ammeter'),
    voltmeters: items.filter((it) => it.type === 'voltmeter'),
    loads: items.filter((it) => SCHEM_LOADS.includes(it.type)),
  };
}

function schemSymbol(it, cx, cy, c) {
  const r = 18;
  switch (it.type) {
    case 'battery':
      return `<line x1="${cx - 8}" y1="${cy - 18}" x2="${cx - 8}" y2="${cy + 18}" stroke="${c.ink}" stroke-width="3"/>` +
        `<line x1="${cx + 8}" y1="${cy - 10}" x2="${cx + 8}" y2="${cy + 10}" stroke="${c.accent}" stroke-width="6"/>` +
        `<text x="${cx - 8}" y="${cy - 26}" text-anchor="middle" font-size="11" fill="${c.ink}">−</text>` +
        `<text x="${cx + 8}" y="${cy - 26}" text-anchor="middle" font-size="11" fill="${c.ink}">+</text>`;
    case 'power':
      return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${c.fill}" stroke="${c.ink}" stroke-width="2"/>` +
        `<text x="${cx}" y="${cy + 5}" text-anchor="middle" font-size="15" font-weight="700" fill="${c.ink}">~</text>`;
    case 'switch': {
      const closed = it.api && it.api.isClosed && it.api.isClosed();
      const lx = cx - 18, rx = cx + 18;
      const lever = closed
        ? `<line x1="${lx}" y1="${cy}" x2="${rx}" y2="${cy}" stroke="${c.ink}" stroke-width="2.4"/>`
        : `<line x1="${lx}" y1="${cy}" x2="${rx}" y2="${cy - 16}" stroke="${c.ink}" stroke-width="2.4"/>`;
      return `<circle cx="${lx}" cy="${cy}" r="3" fill="${c.ink}"/><circle cx="${rx}" cy="${cy}" r="3" fill="${c.ink}"/>` + lever;
    }
    case 'bulb':
      return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${c.fill}" stroke="${c.ink}" stroke-width="2"/>` +
        `<line x1="${cx - 11}" y1="${cy - 11}" x2="${cx + 11}" y2="${cy + 11}" stroke="${c.ink}" stroke-width="1.6"/>` +
        `<line x1="${cx + 11}" y1="${cy - 11}" x2="${cx - 11}" y2="${cy + 11}" stroke="${c.ink}" stroke-width="1.6"/>`;
    case 'led':
      return `<path d="M ${cx - 14} ${cy - 10} L ${cx + 8} ${cy} L ${cx - 14} ${cy + 10} Z" fill="${c.fill}" stroke="${c.ink}" stroke-width="1.8"/>` +
        `<line x1="${cx + 8}" y1="${cy - 10}" x2="${cx + 8}" y2="${cy + 10}" stroke="${c.ink}" stroke-width="2.4"/>` +
        `<line x1="${cx - 14}" y1="${cy - 14}" x2="${cx - 14}" y2="${cy + 14}" stroke="${c.ink}" stroke-width="1.6"/>`;
    case 'ammeter':
      return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${c.fill}" stroke="${c.ink}" stroke-width="2"/>` +
        `<text x="${cx}" y="${cy + 5}" text-anchor="middle" font-size="15" font-weight="700" fill="${c.ink}">A</text>`;
    case 'voltmeter':
      return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${c.fill}" stroke="${c.ink}" stroke-width="2"/>` +
        `<text x="${cx}" y="${cy + 5}" text-anchor="middle" font-size="15" font-weight="700" fill="${c.ink}">V</text>`;
    default: {
      const box = `<rect x="${cx - 22}" y="${cy - 9}" width="44" height="18" fill="${c.fill}" stroke="${c.ink}" stroke-width="1.8"/>`;
      const arrow = it.type === 'rheostat'
        ? `<line x1="${cx - 12}" y1="${cy + 16}" x2="${cx + 12}" y2="${cy - 16}" stroke="${c.accent}" stroke-width="1.6"/>` +
          `<path d="M ${cx + 12} ${cy - 16} l-7 -1 M ${cx + 12} ${cy - 16} l1 7" stroke="${c.accent}" stroke-width="1.6" fill="none"/>` : '';
      return box + arrow;
    }
  }
}

function renderSchematic() {
  const stage = $('schemStage');
  if (!stage) return;
  const cls = schemClassify();
  const main = [...cls.sources, ...cls.switches, ...cls.ammeters, ...cls.loads];
  const beauty = $('schemBeauty').checked;
  const c = beauty
    ? { wire: '#7dd3fc', ink: '#e2e8f0', fill: '#0b111a', accent: '#f59e0b' }
    : { wire: '#94a3b8', ink: '#cbd5e1', fill: '#0b111a', accent: '#cbd5e1' };

  if (!items.length) {
    stage.innerHTML = '<p class="he-schem-empty">桌面上还没有器材。从器材库摆上电源、开关和用电器，这里会自动画出对应电路图。</p>';
    return;
  }
  if (!cls.sources.length || !cls.loads.length) {
    stage.innerHTML = '<p class="he-schem-empty">当前器材还不能组成完整电路：至少需要一个<b>电源</b>和一个<b>用电器</b>，开关、电流表串联、电压表并联。</p>';
    return;
  }

  const W = 640, H = 360, railY = 170, botY = 290, pad = 46;
  const n = main.length;
  const slot = (W - pad * 2) / n;
  const xs = main.map((_, i) => pad + slot * (i + 0.5));
  let svg = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">`;
  svg += `<path d="M ${pad} ${railY} H ${xs[0]}" stroke="${c.wire}" stroke-width="2" fill="none"/>`;
  for (let i = 0; i < n - 1; i++) {
    svg += `<path d="M ${xs[i]} ${railY} H ${xs[i + 1]}" stroke="${c.wire}" stroke-width="2" fill="none"/>`;
  }
  svg += `<path d="M ${xs[n - 1]} ${railY} H ${W - pad} V ${botY} H ${pad} V ${railY}" stroke="${c.wire}" stroke-width="2" fill="none"/>`;
  main.forEach((it, i) => {
    svg += schemSymbol(it, xs[i], railY, c);
    svg += `<text x="${xs[i]}" y="${railY + 34}" text-anchor="middle" font-size="10.5" fill="#94a3b8">${metaOf(it).label}</text>`;
  });
  if (cls.voltmeters.length) {
    const vy = 80;
    svg += `<path d="M ${pad} ${railY} V ${vy} H ${W - pad} V ${railY}" stroke="${c.wire}" stroke-width="1.6" fill="none" stroke-dasharray="5 4"/>`;
    const vn = cls.voltmeters.length;
    const vslot = (W - pad * 2) / vn;
    cls.voltmeters.forEach((v, i) => {
      const vx = pad + vslot * (i + 0.5);
      svg += schemSymbol(v, vx, vy, c);
      svg += `<text x="${vx}" y="${vy - 28}" text-anchor="middle" font-size="10.5" fill="#94a3b8">电压表</text>`;
    });
  }
  svg += '</svg>';
  stage.innerHTML = svg;
}

function toggleSchem(force) {
  schemOpen = force != null ? force : !schemOpen;
  schemPanel.hidden = !schemOpen;
  $('heSchematic').classList.toggle('on', schemOpen);
  if (schemOpen) renderSchematic();
}
$('heSchematic').addEventListener('click', () => toggleSchem());
$('heSchemClose').addEventListener('click', () => toggleSchem(false));
$('schemBeauty').addEventListener('change', renderSchematic);

const lockBtn = $('heLock');
lockBtn.addEventListener('click', () => {
  state.lockCam = !state.lockCam;
  lockBtn.classList.toggle('on', state.lockCam);
  toast(state.lockCam ? '视角已锁定，拖空白不再转镜头' : '视角已解锁');
});
const gridBtn = $('heGrid');
gridBtn.addEventListener('click', () => {
  gridOn = !gridOn;
  state.showGrid = gridOn;
  gridBtn.classList.toggle('on', gridOn);
  buildTable();
  fitToDesk();
});
const curBtn = $('heCurrent');
curBtn.addEventListener('click', () => {
  state.showCurrent = !state.showCurrent;
  curBtn.classList.toggle('on', state.showCurrent);
});
// 画线 / 接线 双模式切换
const modeDrawBtn = $('heModeDraw'), modeConnBtn = $('heModeConnect');
function setWireMode(m) {
  state.wireMode = m;
  modeDrawBtn.classList.toggle('on', m === 'draw');
  modeConnBtn.classList.toggle('on', m === 'connect');
  cancelPending();
}
modeDrawBtn.addEventListener('click', () => setWireMode('draw'));
modeConnBtn.addEventListener('click', () => setWireMode('connect'));
document.querySelectorAll('#heToolbar [data-view]').forEach((b) => {
  b.addEventListener('click', () => applyView(b.dataset.view));
});

// —— 设置抽屉：台面颜色 + 显示开关 ——
const DESK_COLORS = {
  '0x333333': [0x333333, 0x262626],
  '0x1f3d2b': [0x1f3d2b, 0x16291d],
  '0x16181d': [0x16181d, 0x0e1013],
  '0x1e3a5f': [0x1e3a5f, 0x152a45],
  '0xd8dde3': [0xd8dde3, 0xb9c2cc],
};
document.querySelectorAll('#deskColors button').forEach((b) => {
  b.addEventListener('click', () => {
    const [top, rim] = DESK_COLORS[b.dataset.c] || DESK_COLORS['0x333333'];
    matTop.color.setHex(top);
    matRim.color.setHex(rim);
    document.querySelectorAll('#deskColors button').forEach((x) => x.classList.toggle('on', x === b));
  });
});
function applyShadow() {
  items.forEach((it) => { if (it.api.shadow) it.api.shadow.visible = state.shadow; });
}
$('sShadow').addEventListener('change', (e) => {
  state.shadow = e.target.checked; applyShadow();
  const cs = $('cShadow'); if (cs) cs.checked = state.shadow;
});
$('sLabels').addEventListener('change', (e) => {
  state.labels = e.target.checked; updateLabels();
  const cl = $('cLabels'); if (cl) cl.checked = state.labels;
});
$('sCurrent').addEventListener('change', (e) => {
  state.showCurrent = e.target.checked;
  curBtn.classList.toggle('on', state.showCurrent);
});
$('sAutoRead').addEventListener('change', (e) => { state.autoRead = e.target.checked; });

$('pAddRheo').addEventListener('click', () => addItem('rheostat', null));
$('pResetView').addEventListener('click', () => applyView('persp'));
$('cLabels').addEventListener('change', (e) => { state.labels = e.target.checked; updateLabels(); });
$('cShadow').addEventListener('change', (e) => {
  state.shadow = e.target.checked;
  items.forEach((it) => { if (it.api.shadow) it.api.shadow.visible = state.shadow; });
});

// 器材箱开合（器材箱在舞台内部 ⇒ 全屏里也能开合）
function setKitOpen(on) {
  const box = $('kitbox'), op = $('kitOpen'), btn = $('btnKit');
  if (!box) return;
  box.classList.toggle('hide', !on);
  if (op) op.classList.toggle('show', !on);
  if (btn) btn.classList.toggle('on', on);
  layout();
}
$('btnKit').addEventListener('click', () => setKitOpen($('kitbox').classList.contains('hide')));
$('kitFold').addEventListener('click', () => setKitOpen(false));
$('kitOpen').addEventListener('click', () => setKitOpen(true));
$('btnSide').addEventListener('click', () => {
  const app = $('app');
  app.classList.toggle('noside');
  $('btnSide').classList.toggle('on', !app.classList.contains('noside'));
  layout();
});
$('btnFold').addEventListener('click', () => {
  const app = $('app');
  app.classList.toggle('folded');
  const folded = app.classList.contains('folded');
  $('btnFold').textContent = folded ? '▾ 展开' : '▴ 收起';
  layout();
});

// ============================================================
//  全屏（目标 = 整个舞台；参数面板与底部控制带都是它的后代）
// ============================================================
const fsBtn = $('fsBtn');
let fsLayouts = 0;
function fsLayout() { layout(); fsLayouts++; }
const fsIsOn = () => document.fullscreenElement === stageEl || document.webkitFullscreenElement === stageEl;
fsBtn.addEventListener('click', () => {
  if (document.fullscreenElement || document.webkitFullscreenElement) {
    (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  } else if (stageEl.requestFullscreen) {
    stageEl.requestFullscreen();
  } else if (stageEl.webkitRequestFullscreen) {
    stageEl.webkitRequestFullscreen();
  }
});
function onFsChange() {
  const on = fsIsOn();
  const ex = fsBtn.querySelector('.fs-expand'), cp = fsBtn.querySelector('.fs-compress'), lb = fsBtn.querySelector('.lbl');
  if (ex) ex.style.display = on ? 'none' : '';
  if (cp) cp.style.display = on ? '' : 'none';
  if (lb) lb.textContent = on ? '退出' : '全屏';
  fsBtn.title = on ? '退出全屏' : '全屏显示实验画面';
  fsBtn.setAttribute('aria-label', fsBtn.title);
  // 🔴 立刻两次：headless / 软件渲染下 rAF 与 setTimeout 都可能被主线程拖到很晚，
  //    只靠「晚一帧 + 兜底」实测只跑到 1 次（全屏判据要求 ≥2）。
  // 全屏 / 退出全屏 ⇒ aspect 变了，按新画幅重新取一次景（否则桌面会出画或缩成一小块）
  fsLayout();
  applyView(state.view);
  fsLayout();
  requestAnimationFrame(() => requestAnimationFrame(fsLayout));
  setTimeout(fsLayout, 90);
}
document.addEventListener('fullscreenchange', onFsChange);
document.addEventListener('webkitfullscreenchange', onFsChange);

// ============================================================
//  提示
// ============================================================
let toastTimer = 0;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1700);
}

// ============================================================
//  启动
// ============================================================
layout();
applyView('persp');
window.addEventListener('resize', () => {
  layout();
  // 进入窄屏（手机竖屏 / 窗口拉窄）：自动收起器材箱与参数面板，把画面让给 3D 舞台
  if (typeof matchMedia === 'function' && matchMedia('(max-width:760px)').matches) {
    if (!$('kitbox').classList.contains('hide')) setKitOpen(false);
    if (!paramsBox.classList.contains('collapsed')) setParamsOpen(false);
  }
  // 画幅一变（手机竖屏 ↔ 桌面横屏、拉窗口）就重新取景：器材群始终完整落在可见区
  fitToDesk();
});
syncRoad();
if (typeof matchMedia === 'function' && matchMedia('(max-width:760px)').matches) setKitOpen(false);
// 首屏演示电路：电源(2 节) — 开关 — 滑动变阻器 — 电流表 — 小灯泡 串联，
// 电压表并联在灯泡两端。一打开就是通电工作态：灯亮、表偏、电流粒子在流动。
function loadDemoCircuit() {
  historyPaused = true;
  try {
    const pos = {
      battery: [-350, -150], switch: [-175, -150], rheostat: [0, -150], ammeter: [195, -150], bulb: [360, -150],
      voltmeter: [300, 95],
    };
    const it = {};
    Object.keys(pos).forEach((k) => {
      it[k] = addItemRaw(k, { x: pos[k][0], z: pos[k][1] });
    });
    if (it.battery && it.battery.api.setCells) {
      it.battery.api.setCells(3);
      measureSolid(it.battery);
    }
    if (it.rheostat && it.rheostat.api.setSlide) it.rheostat.api.setSlide(0.35);
    if (it.switch && it.switch.api.setClosed) it.switch.api.setClosed(true);
    const T = (o, t) => ({ item: o, term: t });
    const W = (a, b, c) => addWireRaw(a, b, c);
    if (it.battery && it.switch) W(T(it.battery, '+'), T(it.switch, 'A'), 'red');
    if (it.switch && it.rheostat) W(T(it.switch, 'B'), T(it.rheostat, 'A'), 'red');
    if (it.rheostat && it.ammeter) W(T(it.rheostat, 'C'), T(it.ammeter, '0.6'), 'red');
    if (it.ammeter && it.bulb) W(T(it.ammeter, '-'), T(it.bulb, 'a'), 'red');
    if (it.bulb && it.battery) W(T(it.bulb, 'b'), T(it.battery, '-'), 'black');
    if (it.voltmeter && it.bulb) {
      W(T(it.voltmeter, '3'), T(it.bulb, 'a'), 'blue');
      W(T(it.voltmeter, '-'), T(it.bulb, 'b'), 'black');
    }
    items.forEach((o) => { measureSolid(o); });
    wires.forEach((w) => { rebuildWire(w); });
    recompute();
    select(null); selectWire(null);
    setParamsOpen(false);
  } catch (e) { console.warn('[lab3d] demo', e); }
  historyPaused = false;
  undoStack.length = 0; redoStack.length = 0; syncHistoryButtons();
  const tt = $('toast'); if (tt) tt.classList.remove('show');
}
loadDemoCircuit();
applyView('persp');
requestAnimationFrame(loop);
setTimeout(() => { if (renderCount === 0) { layout(); render(); } }, 1200);

// ============================================================
//  自检钩子
// ============================================================
window.__lab = {
  THREE, scene, camera, renderer, items, state, cam, DIM, CATALOG: CATALOG_ALL,
  addItem, removeItem, clearAll, select, rotateSelected, recompute, relayoutAuto,
  cancelPending, measureSolid, selectWire, updateWireX, thumbDataUrl,
  paintThumbsNow() { paintThumbs(); },
  pickAt: (x, y) => { const h = pick(x, y); return h ? { item: h.item ? h.item.type : null, term: h.term || null, wireId: h.wireId || null } : null; },
  get wires() { return wires; }, get selectedWire() { return selectedWire; },
  get itemCount() { return items.length; },
  get undoCount() { return undoStack.length; },
  get redoCount() { return redoStack.length; },
  undo: undoHistory, redo: redoHistory,
  get layoutCalls() { return layoutCalls; },
  get fsLayouts() { return fsLayouts; },
  get renderCount() { return renderCount; },
  itemInfo(i) {
    const it = items[i || 0];
    if (!it) return null;
    return {
      type: it.type,
      pos: { x: it.group.position.x, y: it.group.position.y, z: it.group.position.z },
      rotY: it.group.rotation.y,
      slide: it.api.getSlide ? it.api.getSlide() : null,
      sliderX: it.api.slider ? it.api.slider.position.x : null,
      Rmax: it.Rmax,
      previewR: it.api.previewR ? it.api.previewR(it.Rmax) : null,
      closed: it.api.isClosed ? it.api.isClosed() : null,
      bladeAngle: it.api.getAngle ? it.api.getAngle() : null,
      // 🔴 读【刀片组真实的角度】，不是内部缓动变量：只改状态不转几何的变异
      //    在 bladeAngle 上照样合格（断言会空转）。
      bladeRot: it.api.pivot ? it.api.pivot.rotation.z : null,
      shadowVisible: !!(it.api.shadow && it.api.shadow.visible),
      selected: state.selected === it,
    };
  },
  // ── 求解结果（自检用）──────────────────────────────────
  solveInfo() {
    if (!results) return null;
    return {
      status: results.status,
      warnings: (results.warnings || []).map((w) => w.code),
      comps: Object.keys(results.components || {}).map((id) => {
        const r = results.components[id];
        return {
          id, type: (items.find((it) => it.id === id) || {}).type,
          i: +(r.i || 0).toFixed(4), v: +(r.v || 0).toFixed(4), p: +(r.p || 0).toFixed(4),
          emf: r.emf, cells: r.cells, mode: r.mode, rUsed: r.rUsed,
          // 下面这些是「只读给自检」的字段：不补的话，焦耳演示器的两瓶功率、
          // 量热瓶的温度、表头的读数在探针里全是 undefined（断言会静默空转）。
          reading: r.reading, range: r.range, rangeWired: r.rangeWired,
          reversed: r.reversed, overRange: r.overRange, wired: r.wired,
          temp: r.temp, brightness: r.brightness, tempC: r.tempC, overload: r.overload,
          boxes: r.boxes ? r.boxes.map((b2) => ({
            idx: b2.idx, R: b2.R, i: +(b2.i || 0).toFixed(4),
            p: +(b2.p || 0).toFixed(4), wired: b2.wired,
          })) : undefined,
          levels: r.levels,
          rpm: r.rpm, omega: r.omega, stalled: r.stalled, Rset: r.Rset,
          throw: r.throw, closed: r.closed, outs: r.outs, centerZero: r.centerZero, R: r.R,
        };
      }),
    };
  },
  recomputeNow() { recompute(); return true; },
  setCells(i, n) {
    const it = items[i || 0];
    if (!it || !it.api.setCells) return null;
    it.api.setCells(n);
    nudgeIfOverlap(it);
    recompute(); syncUI();
    return it.api.getCells();
  },
  // 器材之间的 AABB 重叠对数（自检判「摆放不穿模」）
  overlaps() {
    const out = [];
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i], c = items[j];
        const ba = boundsOf(a), bc = boundsOf(c);
        const dx = Math.abs(a.group.position.x - c.group.position.x);
        const dz = Math.abs(a.group.position.z - c.group.position.z);
        if (dx < ba.hw + bc.hw && dz < ba.hd + bc.hd) {
          out.push({ a: i, b: j, dx: +dx.toFixed(1), dz: +dz.toFixed(1),
                     needX: +(ba.hw + bc.hw).toFixed(1), needZ: +(ba.hd + bc.hd).toFixed(1) });
        }
      }
    }
    return out;
  },
  // 器材外缘是否都在桌面内（桌面会随器材长大，判据用当前 DESK）
  onTable() {
    return items.map((it) => {
      const b = boundsOf(it);
      return {
        type: it.type,
        overX: +(Math.abs(it.group.position.x) + b.hw - DESK.w / 2).toFixed(1),
        overZ: +(Math.abs(it.group.position.z) + b.hd - DESK.d / 2).toFixed(1),
      };
    });
  },
  get desk() { return { w: DESK.w, d: DESK.d, minW: DESK_MIN.w, minD: DESK_MIN.d }; },
  // ── 接线柱 / 导线（自检与后续接电源都要用）────────────────
  get wireCount() { return wires.length; },
  wireInfo() {
    return wires.map((w) => ({
      id: w.id,
      a: { type: w.a.item.type, term: w.a.term, world: termWorld(w.a.item, w.a.term).toArray().map((n) => Math.round(n)) },
      b: { type: w.b.item.type, term: w.b.term, world: termWorld(w.b.item, w.b.term).toArray().map((n) => Math.round(n)) },
      // 🔴 上面两个 world 是【现算】的（从器材位置推），器材一移它自己就变 ——
      //    拿它判「导线跟没跟」会空转。这里量的是导线 mesh 自己几何的中心。
      meshCenter: (() => {
        if (!w.mesh.geometry.boundingBox) w.mesh.geometry.computeBoundingBox();
        const c = w.mesh.geometry.boundingBox.getCenter(new THREE.Vector3());
        return c.toArray().map((n) => Math.round(n * 10) / 10);
      })(),
      selected: selectedWire === w.id,
    }));
  },
  pendingInfo() {
    return pending ? { term: pending.term, idx: items.indexOf(pending.item) } : null;
  },
  // 预览导线的当前状态（自检用：点完柱子移动鼠标，看预览线有没有跟着长出来）
  previewInfo() {
    if (!previewWire) return { exists: false };
    const g = previewWire.geometry;
    let box = null, verts = 0;
    if (g && g.attributes && g.attributes.position) {
      verts = g.attributes.position.count;
      if (!g.boundingBox) g.computeBoundingBox();
      const b = g.boundingBox;
      box = {
        min: [+b.min.x.toFixed(1), +b.min.y.toFixed(1), +b.min.z.toFixed(1)],
        max: [+b.max.x.toFixed(1), +b.max.y.toFixed(1), +b.max.z.toFixed(1)],
      };
    }
    return { exists: true, visible: previewWire.visible, verts, box };
  },
  // 让预览线走到某个屏幕坐标（不依赖真实 pointermove 的时序，自检用）
  previewAt(x, y) {
    if (!pending) return null;
    previewToPointer(pending, x, y, pick(x, y));
    return this.previewInfo();
  },
  addWireByTerm(iA, tA, iB, tB) {
    addWire({ item: items[iA], term: tA }, { item: items[iB], term: tB });
    return wires.length;
  },
  removeWireById(id) { removeWire(id); return wires.length; },
  // 接线柱在屏幕上的位置（自检用真实鼠标去点它）
  // ── 零件几何（按 kit 里打的 role 取世界包围盒）────────────────
  // 🔴 判「位置对不对」必须量【世界包围盒】，不能看代码里的 translate 参数：
  //    挤出几何的 y 起点是 0 还是 depth 全靠 rotateX 之后才知道，肉眼看代码最容易错一遍。
  partsGeom(i) {
    const it = items[i || 0];
    if (!it) return null;
    it.group.updateWorldMatrix(true, true);
    const out = {};
    it.group.traverse((o) => {
      if (!o.isMesh || !o.userData.role) return;
      const b = new THREE.Box3().setFromObject(o);
      const sz = b.getSize(new THREE.Vector3());
      const rec = {
        min: [+b.min.x.toFixed(1), +b.min.y.toFixed(1), +b.min.z.toFixed(1)],
        max: [+b.max.x.toFixed(1), +b.max.y.toFixed(1), +b.max.z.toFixed(1)],
        size: [+sz.x.toFixed(1), +sz.y.toFixed(1), +sz.z.toFixed(1)],
      };
      const r = o.userData.role;
      // 同名多件（电池、夹环）收成数组
      if (!out[r]) out[r] = rec;
      else if (Array.isArray(out[r])) out[r].push(rec);
      else out[r] = [out[r], rec];
    });
    return out;
  },
  termWorldOf(i, term) {
    const it = items[i || 0];
    if (!it || !it.api.termLocal || !it.api.termLocal[term]) return null;
    return termWorld(it, term).toArray().map((n) => Math.round(n * 10) / 10);
  },
  termScreen(i, term) {
    const it = items[i || 0];
    if (!it || !it.api.termLocal || !it.api.termLocal[term]) return null;
    const rect = canvas.getBoundingClientRect();
    const p = termWorld(it, term).project(camera);
    return {
      x: rect.left + (p.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-p.y * 0.5 + 0.5) * rect.height,
      inFront: p.z > -1 && p.z < 1,
    };
  },
  // 柱帽 mesh 自己的世界位置 / 尺寸：和 termLocal 换算出来的锚点对比，
  // 就能看出「锚点是不是飘在帽子上面」（飘了 raycast 的兜底就永远接不上）。
  termMeshWorld(i, term) {
    const it = items[i || 0];
    if (!it) return null;
    let cap = null;
    it.group.traverse((o) => {
      if (!cap && o.isMesh && o.userData && o.userData.termId === term) cap = o;
    });
    if (!cap) return { found: false };
    cap.updateWorldMatrix(true, false);
    const b = new THREE.Box3().setFromObject(cap);
    const c = b.getCenter(new THREE.Vector3());
    const sz = b.getSize(new THREE.Vector3());
    const a = termWorld(it, term);
    return {
      found: true,
      capCenter: c.toArray().map((n) => Math.round(n * 10) / 10),
      capSize: sz.toArray().map((n) => Math.round(n * 10) / 10),
      anchor: a.toArray().map((n) => Math.round(n * 10) / 10),
      dist: +a.distanceTo(c).toFixed(1),
      role: cap.userData.role || null,
    };
  },
  // 某个屏幕坐标下，射线依次打到谁（排查「点柱子点不中」）
  rayHits(x, y, n) {
    setRay(x, y);
    const targets = items.map((i) => i.group).concat(wires.map((w) => w.mesh));
    const hits = raycaster.intersectObjects(targets, true);
    return hits.slice(0, n || 6).map((h) => {
      let o = h.object, term = null, role = null;
      while (o) {
        if (!term && o.userData && o.userData.termId) term = o.userData.termId;
        if (!role && o.userData && o.userData.role) role = o.userData.role;
        o = o.parent;
      }
      return {
        term, role, name: h.object.name || null,
        d: +h.distance.toFixed(1),
        p: h.point.toArray().map((v) => Math.round(v * 10) / 10),
      };
    });
  },
  // 刀片（开关的可点区域）在屏幕上的位置
  bladeScreen(i) {
    const it = items[i || 0];
    if (!it || !it.api.pivot) return null;
    const rect = canvas.getBoundingClientRect();
    const v = new THREE.Vector3(40, 0, 0);
    it.api.pivot.localToWorld(v);
    const p = v.project(camera);
    return {
      x: rect.left + (p.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-p.y * 0.5 + 0.5) * rect.height,
      inFront: p.z > -1 && p.z < 1,
    };
  },
  setSlide(i, s) {
    const it = items[i || 0];
    if (!it) return null;
    it.api.setSlide(s);
    syncUI();
    return it.api.getSlide();
  },
  setRmax(i, v) {
    const it = items[i || 0];
    if (!it) return null;
    it.Rmax = v;
    syncUI();
    return it.Rmax;
  },
  moveItem(i, x, z) {
    const it = items[i || 0];
    if (!it) return null;
    const lim = limitOf(it);
    it.group.position.x = clamp(x, -lim.x, lim.x);
    it.group.position.z = clamp(z, -lim.z, lim.z);
    refreshWiresFor(it);          // 和真实拖动走同一条路：挪了器材就得重算导线
    return { x: it.group.position.x, z: it.group.position.z };
  },
  // 器材在屏幕上的位置（自检用真实鼠标去点/拖）。
  // 🔴 y 是【器材局部 mm】（0 = 桌面，60 = 机身中部），必须经 inner 的 localToWorld 变换，
  //    直接当世界坐标用会落到桌面下面 —— 于是 pick 什么都点不到，测试还以为是「拖不动」。
  project(i, y) {
    const it = items[i || 0];
    if (!it) return null;
    const rect = canvas.getBoundingClientRect();
    const wp = it.api.localToWorld(new THREE.Vector3(0, y == null ? 0 : y, 0));
    const p = wp.project(camera);
    return {
      x: rect.left + (p.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-p.y * 0.5 + 0.5) * rect.height,
      inFront: p.z > -1 && p.z < 1,
    };
  },
  // 滑片在屏幕上的位置（拖滑片用）
  projectSlider(i) {
    const it = items[i || 0];
    if (!it || !it.api.slider) return null;
    // 滑片手柄的世界位置：直接取滑块组的真实世界包围盒中心（新旧变阻器通用）
    it.group.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(it.api.slider);
    const v = box.getCenter(new THREE.Vector3());
    const rect = canvas.getBoundingClientRect();
    const p = v.project(camera);
    return {
      x: rect.left + (p.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-p.y * 0.5 + 0.5) * rect.height,
    };
  },
  pixels() {
    render();
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const buf = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    let sum = 0, warm = 0, bright = 0;
    for (let i = 0; i < buf.length; i += 4) {
      const r = buf[i], g = buf[i + 1], b = buf[i + 2];
      const l = (r + g + b) / 3;
      sum += l;
      if (l > 40) bright++;
      if (r > 130 && r - b > 40 && g > 80 && g < 195 && b < 115) warm++;
    }
    const total = w * h;
    return { w, h, mean: sum / total, brightRatio: bright / total, warmRatio: warm / total };
  },
  pixelSignature() {
    render();
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const buf = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    const out = [];
    for (let y = 0; y < h; y += 12) {
      for (let x = 0; x < w; x += 12) {
        const i = (y * w + x) * 4;
        out.push(Math.round((buf[i] + buf[i + 1] + buf[i + 2]) / 3));
      }
    }
    return out;
  },
  // 🔴 必须查【真实的 DOM 标签】，不能从 items 派生：
  //    派生出来的列表在「删了器材却忘了删标签」时仍然是正确的 —— 断言会空转。
  // 🔴 只算名称标签：灯泡还多一块「灯丝温度」浮标（.plabel.temp），
  //    混在一起会让「删了器材标签数应回到 0」这类断言莫名其妙多 1。
  tempLabels() {
    return [...labelLayer.querySelectorAll('.plabel.temp')].map((el) => {
      const r = el.getBoundingClientRect();
      return { text: el.textContent, off: el.classList.contains('off'), x: r.x, y: r.y };
    });
  },
  updateLabelsNow() { updateLabels(); return true; },
  labels() {
    return [...labelLayer.querySelectorAll('.plabel:not(.temp)')].map((el) => {
      const r = el.getBoundingClientRect();
      return { text: el.textContent, off: el.classList.contains('off'), x: r.x, y: r.y };
    });
  },
  paramsInfo() {
    const r = paramsBox.getBoundingClientRect();
    const s = stageEl.getBoundingClientRect();
    return {
      collapsed: paramsBox.classList.contains('collapsed'),
      inStage: stageEl.contains(paramsBox),
      areaRatio: (r.width * r.height) / (s.width * s.height),
      controlsInBody: paramsBody.querySelectorAll('input,select,button').length,
      bodyScrollable: paramsBody.scrollHeight > paramsBody.clientHeight,
    };
  },
  dragInfo() {
    return drag ? {
      mode: drag.mode,
      hasItem: !!drag.item,
      slide0: drag.slide0,
      pxPer: drag.pxPer,
      startX: drag.startX,
      moved: drag.moved,
    } : null;
  },
  ctlInfo() {
    const r = $('ctl').getBoundingClientRect();
    const s = stageEl.getBoundingClientRect();
    return { y: r.y, bottom: r.bottom, stageBottom: s.bottom, inView: r.bottom <= window.innerHeight + 1 };
  },
};
