/**
 * 多反射面情形下的回声检测验证
 *
 * 问题：真实房间里一次拍手会收到 N 个回声（四周墙 + 天花板 + 地板 + 多次反射）。
 * 现有算法取「第一个够强的局部峰」，等价于「最近的反射面」，
 * 不一定是学生正对着的那面墙。这里用已知答案的合成信号把这件事量出来。
 *
 * 运行：node tools/sensor_lab/poly_echo_check.js
 */
const fs = require('fs');

const FS = 48000;
const V = 343;

function rng(seed) { let s = seed >>> 0; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }
const rand = rng(20261204);

/** 拍手：15 ms 宽带脉冲（1 kHz 高通噪声 × 指数包络） */
function clap(ms = 15) {
  const n = Math.round(FS * ms / 1000), x = new Float32Array(n);
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const w = rand() * 2 - 1;
    const hp = w - prev * 0.9; prev = w;          // 一阶高通，压掉低频
    x[i] = hp * Math.exp(-4 * t) * (1 - Math.exp(-60 * t));
  }
  let mx = 0; for (let i = 0; i < n; i++) mx = Math.max(mx, Math.abs(x[i]));
  for (let i = 0; i < n; i++) x[i] *= 0.5 / mx;
  return x;
}

/** 场景：拍手 + 若干反射（距离 m → 延迟 2d/v、按 1/(2d)² 衰减），最后加底噪 */
function scene(reflectors, durS = 1.2, noiseDb = -62) {
  const n = Math.round(FS * durS), x = new Float32Array(n);
  const c = clap();
  const at = Math.round(0.08 * FS);
  for (let i = 0; i < c.length; i++) x[at + i] += c[i];
  const truth = [];
  reflectors.forEach((r) => {
    const dt = 2 * r.d / V, lag = Math.round(dt * FS);
    const gain = 0.85 / (2 * r.d);                   // 球面扩散：声压 ∝ 1/声程
    for (let i = 0; i < c.length; i++) x[at + lag + i] += c[i] * gain;
    truth.push({ d: r.d, dt, lag, name: r.name });
  });
  const amp = Math.pow(10, noiseDb / 20);
  for (let i = 0; i < n; i++) x[i] += (rand() * 2 - 1) * amp;
  return { x, truth, at };
}

function envelope(x, winMs) {
  const L = Math.round(FS * winMs / 1000), env = new Float64Array(x.length);
  let acc = 0;
  for (let i = 0; i < x.length; i++) {
    acc += x[i] * x[i];
    if (i >= L) acc -= x[i - L] * x[i - L];
    env[i] = Math.sqrt(Math.max(acc / L, 1e-14));
  }
  return env;
}

/** 找所有局部峰，用「突出度」过滤：峰高必须比两侧谷底高出 promDb */
function findPeaks(env, minMs, maxMs, iOn, promDb = 6) {
  const a = iOn + Math.round(minMs / 1000 * FS), b = Math.min(env.length, iOn + Math.round(maxMs / 1000 * FS));
  const peaks = [];
  for (let i = a + 1; i < b - 1; i++) {
    if (!(env[i] >= env[i - 1] && env[i] >= env[i + 1])) continue;
    // 向左、右各找一个谷底
    let lv = env[i], l = i;
    while (l > a && env[l - 1] < env[l]) { l--; lv = Math.min(lv, env[l]); }
    let rv = env[i], r = i;
    while (r < b - 1 && env[r + 1] < env[r]) { r++; rv = Math.min(rv, env[r]); }
    const prom = 20 * Math.log10(env[i] / Math.max(Math.min(lv, rv), 1e-12));
    if (prom >= promDb) peaks.push({ i, prom });
  }
  // 合并靠得太近的峰（<6 ms），取高的
  const out = [];
  peaks.sort((p, q) => p.i - q.i);
  for (const p of peaks) {
    if (out.length && (p.i - out[out.length - 1].i) < 0.006 * FS) {
      if (env[p.i] > env[out[out.length - 1].i]) out[out.length - 1] = p;
    } else out.push(p);
  }
  return out;
}

function onsetOf(env) {
  let im = 0;
  for (let i = 1; i < env.length; i++) if (env[i] > env[im]) im = i;
  let i = im;
  while (i > 0 && env[i] > env[im] * 0.2) i--;
  return i;
}

function analyse(name, x, iOn) {
  const env = envelope(x, 8);
  const peaks = findPeaks(env, 6, 400, iOn, 6);
  let iref = iOn; for (let i = iOn; i < iOn + Math.round(0.03 * FS); i++) if (env[i] > env[iref]) iref = i;
  const ref = env[iref];
  const list = peaks.map((p) => {
    const dt = (p.i - iOn) / FS;
    return { dt, d: V * dt / 2, db: 20 * Math.log10(env[p.i] / ref), prom: p.prom };
  });
  return { name, list };
}

/** 等差结构：找 Δt0，使尽量多的峰落在 1×,2×,3×… 上（容差 4%） */
function arith(list) {
  if (list.length < 3) return null;
  let best = null;
  for (let d0 = 8; d0 <= 80; d0 += 0.5) {
    const used = list.filter((p) => {
      const k = p.dt * 1000 / d0;
      return k > 0.6 && k < 6.2 && Math.abs(k - Math.round(k)) <= 0.04 * Math.round(k);
    });
    if (used.length >= 3 && (!best || used.length > best.used.length)) best = { d0, used };
  }
  return best;
}

// ---------------- 三个场景 ----------------
const scenarios = [
  { key: 'A 单墙（原来的测试）', refl: [{ d: 10, name: '后墙' }] },
  { key: 'B 教室：侧墙 3.2 / 天花板 3.5 / 后墙 7.1', refl: [{ d: 3.2, name: '侧墙' }, { d: 3.5, name: '天花板' }, { d: 7.1, name: '后墙' }] },
  { key: 'C 走廊：4 m 宽，多次往返 1×2×3×4×', refl: [{ d: 4, name: '往返1' }, { d: 8, name: '往返2' }, { d: 12, name: '往返3' }, { d: 16, name: '往返4' }] },
];

console.log('=== 多反射面：一次拍手到底收到几个回声 ===\n');
for (const sc of scenarios) {
  const { x, truth, at } = scene(sc.refl);
  const env = envelope(x, 8);
  let iOn = onsetOf(env);
  const r = analyse(sc.key, x, iOn);
  console.log(sc.key);
  console.log('  真值：' + truth.map((t) => `${t.name} ${t.d}m(Δt ${(t.dt * 1000).toFixed(1)}ms)`).join('  '));
  console.log('  检出：' + (r.list.length ? r.list.map((p) => `${p.d.toFixed(2)}m(Δt ${(p.dt * 1000).toFixed(1)}ms, ${p.db.toFixed(1)}dB, 突出${p.prom.toFixed(0)}dB)`).join('  ') : '无'));
  const first = r.list[0];
  console.log(`  若按「第一个够强的峰」报距离 → ${first ? first.d.toFixed(2) + ' m' : '—'}；` +
    `最近真值是 ${Math.min(...truth.map((t) => t.d))} m，` +
    `学生正对的那面墙是 ${truth[truth.length - 1].d} m`);
  const a = arith(r.list);
  if (a) console.log(`  等差结构：Δt₀ ≈ ${a.d0.toFixed(1)} ms → 单程 ${(V * a.d0 / 2000).toFixed(2)} m，命中 ${a.used.length} 个峰`);
  console.log('');
}

// ---------------- 同一面墙，转个身就变 ----------------
console.log('=== 换个站法，同一个算法报出的"距离"会变 ===\n');
const poses = [
  { key: '正对后墙（后墙 7.1 m，两侧 6 m 无近墙）', refl: [{ d: 7.1, name: '后墙' }] },
  { key: '正对后墙，但旁边 3.2 m 有侧墙', refl: [{ d: 3.2, name: '侧墙' }, { d: 7.1, name: '后墙' }] },
  { key: '背对后墙、面朝 4 m 的前墙', refl: [{ d: 4, name: '前墙' }, { d: 7.1, name: '后墙' }] },
];
for (const p of poses) {
  const { x, at } = scene(p.refl);
  const env = envelope(x, 8);
  let iOn = onsetOf(env);
  const r = analyse(p.key, x, iOn);
  console.log(p.key);
  console.log('  → 报 ' + (r.list[0] ? r.list[0].d.toFixed(2) + ' m' : '—') + '　（全部峰：' + r.list.map((q) => q.d.toFixed(1)).join(' / ') + ' m）');
}
