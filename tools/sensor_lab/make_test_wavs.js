#!/usr/bin/env node
/**
 * 生成三个「标准样本」WAV，喂给 Chrome 假麦克风做端到端验证。
 *   node tools/sensor_lab/make_test_wavs.js
 * 输出 /tmp/sensor_lab_wav/
 *   tone440.wav   纯 440 Hz（对应音叉/A4）        → 主频仪应读 440.0 Hz
 *   voice120.wav  基频 120 Hz、3 次谐波最响（人声） → YIN 应读 120，FFT 峰会跳到 360
 *   clap10m.wav   拍手 + 10 m 处回波（Δt=58.3 ms）  → 回声测距应读 10.0 m
 *   clap_room.wav      拍手 + 侧墙 4.5 m + 后墙 7.1 m（多反射面：要能列出两个峰）
 *   clap_corridor.wav  拍手 + 平行墙 4 m 的 1× 2× 3× 4× 往返（要能识别等差数列）
 */
const fs = require('fs');
const path = require('path');

const FS = 48000;
const OUT = '/tmp/sensor_lab_wav';
fs.mkdirSync(OUT, { recursive: true });

function writeWav(file, samples) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22); buf.writeUInt32LE(FS, 24); buf.writeUInt32LE(FS * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    let v = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  fs.writeFileSync(file, buf);
  return file;
}
const rnd = () => Math.random() * 2 - 1;

// ① 纯 440 Hz，2 秒
{
  const n = FS * 2, x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.35 * Math.sin(2 * Math.PI * 440 * i / FS) + 0.0008 * rnd();
  writeWav(path.join(OUT, 'tone440.wav'), x);
}

// ② 人声样本：F0 = 120 Hz，谐波幅度 1:3.3:6.6…（3 次最响），2 秒
{
  const n = FS * 2, x = new Float32Array(n), f0 = 120;
  const g = [0.15, 0.5, 1.0, 0.5, 0.3, 0.2, 0.12, 0.08];
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let h = 1; h <= g.length; h++) v += g[h - 1] * Math.sin(2 * Math.PI * f0 * h * i / FS + h * 1.1);
    x[i] = 0.22 * v + 0.0008 * rnd();
  }
  writeWav(path.join(OUT, 'voice120.wav'), x);
}

// ③ 拍手 + 10 m 回波：Δt = 2*10/343 = 58.31 ms
{
  const dur = 4.0, n = Math.round(FS * dur), x = new Float32Array(n);
  const clapLen = Math.round(0.015 * FS);
  const clap = new Float32Array(clapLen);
  let lp = 0;
  for (let i = 0; i < clapLen; i++) {                      // 带通噪声 + 汉宁包络当拍手
    const w = Math.pow(Math.sin(Math.PI * i / clapLen), 2);
    lp = lp * 0.55 + rnd() * 0.45;                          // 简单低通，压掉刺耳高频
    const hp = rnd() - lp;                                  // 粗略带通
    clap[i] = hp * w * 1.2;
  }
  const start = Math.round(0.25 * FS);                      // 0.25 s 处拍手
  for (let i = 0; i < clapLen; i++) x[start + i] += clap[i];
  const delay = Math.round(2 * 10 / 343 * FS);              // 58.3 ms
  for (let i = 0; i < clapLen; i++) {
    if (start + delay + i >= n) break;
    x[start + delay + i] += clap[i] * 10 ** (-18 / 20);      // 回波 -18 dB
  }
  for (let i = 0; i < n; i++) x[i] += 0.0015 * rnd();       // 房间底噪
  writeWav(path.join(OUT, 'clap10m.wav'), x);
}


// ⑦ 三次拍手：0.50 / 1.20 / 2.00 s（声学秒表的已知答案：间隔 700 ms、800 ms）
{
  const dur = 3.0, n = Math.round(FS * dur), x = new Float32Array(n);
  const clapLen = Math.round(0.012 * FS);
  const clap = new Float32Array(clapLen);
  let lp = 0;
  for (let i = 0; i < clapLen; i++) {                     // 一声拍手：短促噪声 + 汉宁包络
    const w = Math.pow(Math.sin(Math.PI * i / clapLen), 2);
    lp = lp * 0.6 + rnd() * 0.4;
    clap[i] = (rnd() - lp) * w * 1.5;
  }
  [0.50, 1.20, 2.00].forEach((t) => {
    const s0 = Math.round(t * FS);
    for (let i = 0; i < clapLen; i++) if (s0 + i < n) x[s0 + i] += clap[i];
  });
  for (let i = 0; i < n; i++) x[i] += 0.0012 * rnd();
  writeWav(path.join(OUT, 'claps_3.wav'), x);
}

// ⑦' 自由落体测 g：三组「拍手 + 落地」，内置 0.20 s 松手延迟（真实实验里就是这个延迟把单点法拖低的）
//     h = 0.5 / 1.0 / 1.5 m，T = sqrt(2h/g)，落地声出现在「拍手 + T + 0.20 s」
//     三组的拍手放在 1.4 / 3.0 / 4.6 s（避开页面开麦后 0.9 s 的预热窗口，自动化测试才能一次对齐）
//     已知答案：单点法 g = 2h/t² 会算出 3.7 / 4.7 / 5.3（全偏低），
//              √h–t 回归能同时还原 g ≈ 9.80 和 δ ≈ 0.20 s
{
  const dur = 7.4, n = Math.round(FS * dur), x = new Float32Array(n);
  const G = 9.8, DELTA = 0.20;
  function burst(lenMs, gain, lpK) {
    const L = Math.round(lenMs / 1000 * FS), b = new Float32Array(L);
    let lp = 0;
    for (let i = 0; i < L; i++) {
      const w = Math.pow(Math.sin(Math.PI * i / L), 2);
      lp = lp * lpK + rnd() * (1 - lpK);
      b[i] = (rnd() - lp) * w * gain;
    }
    return b;
  }
  const clap = burst(12, 1.5, 0.6);       // 拍手：脆，高频多
  const thud = burst(9, 0.7, 0.9);        // 落地：短、闷，低频多
  [[1.4, 0.5], [3.0, 1.0], [4.6, 1.5]].forEach(([t0, h]) => {
    const s0 = Math.round(t0 * FS);
    for (let i = 0; i < clap.length && s0 + i < n; i++) x[s0 + i] += clap[i];
    const s1 = s0 + Math.round((Math.sqrt(2 * h / G) + DELTA) * FS);
    for (let i = 0; i < thud.length && s1 + i < n; i++) x[s1 + i] += thud[i];
  });
  for (let i = 0; i < n; i++) x[i] += 0.0012 * rnd();
  writeWav(path.join(OUT, 'drops_3.wav'), x);
}

// ⑦'' 弹跳球：h₀ = 1 m、e = 0.80 的一串"咚、咚、咚"（8 次撞击）
//      时间：t₁ = √(2h₀/g)，之后每段间隔 Δtₙ = 2√(2hₙ/g)，hₙ = e^(2n)·h₀
//      已知答案：间隔 722.8 / 578.2 / 462.6 / 370.1 / 296.1 / 236.9 / 189.5 ms，e = 0.800
//      7.0 s 循环：0~2.0 s 静音（给自动化留"安静时再点开始"的窗口），撞击 2.2~5.51 s，之后静音
{
  const G = 9.8, E = 0.80, H0 = 1.0;
  const dur = 7.0, n = Math.round(FS * dur), x = new Float32Array(n);
  const times = [];
  let t = Math.sqrt(2 * H0 / G);                  // 第一次落地（松手时刻算 0）
  let h = E * E * H0;                             // 第一次弹起高度
  for (let k = 0; k < 8; k++) {
    times.push(t);
    const dt = 2 * Math.sqrt(2 * h / G);
    t += dt;
    h *= E * E;
  }
  function thud(lenMs, gain, lpK) {
    const L = Math.round(lenMs / 1000 * FS), b = new Float32Array(L);
    let lp = 0;
    for (let i = 0; i < L; i++) {
      const w = Math.pow(Math.sin(Math.PI * i / L), 2);
      lp = lp * lpK + rnd() * (1 - lpK);
      b[i] = (rnd() - lp) * w * gain;
    }
    return b;
  }
  const base = Math.round(2.2 * FS);               // 整串起点（相对循环）
  times.forEach((tt, k) => {
    const amp = 0.95 * Math.pow(0.82, k);          // 越弹越轻
    const b = thud(9, amp, 0.88);
    const s0 = base + Math.round(tt * FS);
    for (let i = 0; i < b.length && s0 + i < n; i++) x[s0 + i] += b[i];
  });
  for (let i = 0; i < n; i++) x[i] += 0.0012 * rnd();
  writeWav(path.join(OUT, 'bounce_1m.wav'), x);
  console.log('   弹跳已知答案（ms）：' + times.slice(1).map((v, i) => ((v - times[i]) * 1000).toFixed(1)).join(' / '));
}

// ④ 多反射面：侧墙 4.5 m + 后墙 7.1 m（都要在 3.4 m 盲区之外，才检得出来）
{
  const dur = 4.0, n = Math.round(FS * dur), x = new Float32Array(n);
  const clapLen = Math.round(0.015 * FS), clap = new Float32Array(clapLen);
  let lp = 0;
  for (let i = 0; i < clapLen; i++) {
    const w = Math.pow(Math.sin(Math.PI * i / clapLen), 2);
    lp = lp * 0.55 + rnd() * 0.45;
    clap[i] = (rnd() - lp) * w * 1.2;
  }
  const start = Math.round(0.25 * FS);
  for (let i = 0; i < clapLen; i++) x[start + i] += clap[i];
  // 强度按球面扩散：以 10 m 回波 -18 dB 为基准，db = -18 + 20lg(10/d)
  [[4.5, -18 + 20 * Math.log10(10 / 4.5)], [7.1, -18 + 20 * Math.log10(10 / 7.1)]]
    .forEach(([d, db]) => {
      const delay = Math.round(2 * d / 343 * FS), g = Math.pow(10, db / 20);
      for (let i = 0; i < clapLen; i++) {
        if (start + delay + i >= n) break;
        x[start + delay + i] += clap[i] * g;
      }
    });
  for (let i = 0; i < n; i++) x[i] += 0.0015 * rnd();
  writeWav(path.join(OUT, 'clap_room.wav'), x);
}

// ⑤ 走廊：平行墙相距 4 m，拍一次手听得到 1×2×3×4× 往返（每次往返多损失 3 dB）
{
  const dur = 4.0, n = Math.round(FS * dur), x = new Float32Array(n);
  const clapLen = Math.round(0.015 * FS), clap = new Float32Array(clapLen);
  let lp = 0;
  for (let i = 0; i < clapLen; i++) {
    const w = Math.pow(Math.sin(Math.PI * i / clapLen), 2);
    lp = lp * 0.55 + rnd() * 0.45;
    clap[i] = (rnd() - lp) * w * 1.2;
  }
  const start = Math.round(0.25 * FS);
  for (let i = 0; i < clapLen; i++) x[start + i] += clap[i];
  const W = 4;                                   // 平行墙间距
  for (let k = 1; k <= 4; k++) {
    const d = W * k;                             // 第 k 次往回的等效声程（单程）
    const db = -18 + 20 * Math.log10(10 / d) - 3 * (k - 1);
    const delay = Math.round(2 * d / 343 * FS), g = Math.pow(10, db / 20);
    for (let i = 0; i < clapLen; i++) {
      if (start + delay + i >= n) break;
      x[start + delay + i] += clap[i] * g;
    }
  }
  // 一点混响尾巴：真实走廊拍手不是干净的一声
  let tail = 0;
  for (let i = 0; i < n; i++) {
    const t = i - start;
    if (t < 0 || t > 0.6 * FS) continue;
    tail = tail * 0.7 + rnd() * 0.3;
    x[i] += tail * 0.02 * Math.exp(-t / (0.12 * FS));
  }
  for (let i = 0; i < n; i++) x[i] += 0.0015 * rnd();
  writeWav(path.join(OUT, 'clap_corridor.wav'), x);
}

// ⑨ 声呐房间：直达"啾" + 1.2 m 墙回波（−12 dB）+ 3.0 m 墙回波（−18 dB），2 s 循环一次
//    和页面用同一个 snChirp 生成 —— 模板对不上就什么都测不出来
{
  const A = require('./sonar_algo.js');
  const dur = 2.0, n = Math.round(FS * dur), x = new Float32Array(n);
  const ch = A.snChirp(FS, 3, 1600, 5000);
  const at = Math.round(0.60 * FS);
  for (let i = 0; i < ch.length; i++) x[at + i] += ch[i] * 0.55;          // 直达声
  [[1.2, -12], [3.0, -18]].forEach(([d, db]) => {                          // 两面墙
    const lag = Math.round(2 * d / 343 * FS), g = Math.pow(10, db / 20) * 0.55;
    for (let i = 0; i < ch.length; i++) if (at + lag + i < n) x[at + lag + i] += ch[i] * g;
  });
  for (let i = 0; i < n; i++) x[i] += 0.0008 * rnd();                      // 一点底噪
  writeWav(path.join(OUT, 'sonar_room.wav'), x);
}

// ⑩ 声呐·演示版：啾每 0.25 s 就出现一次（和页面的扫描节拍同步），
//    用来截图/演示 —— 每一发"发一声"都能框住直达声 + 两面墙
{
  const A = require('./sonar_algo.js');
  const dur = 0.25, n = Math.round(FS * dur), x = new Float32Array(n);
  const ch = A.snChirp(FS, 3, 1600, 5000);
  const at = Math.round(0.05 * FS);
  for (let i = 0; i < ch.length; i++) x[at + i] += ch[i] * 0.55;
  [[1.2, -12], [3.0, -18]].forEach(([d, db]) => {
    const lag = Math.round(2 * d / 343 * FS), g = Math.pow(10, db / 20) * 0.55;
    for (let i = 0; i < ch.length; i++) if (at + lag + i < n) x[at + lag + i] += ch[i] * g;
  });
  for (let i = 0; i < n; i++) x[i] += 0.0008 * rnd();
  writeWav(path.join(OUT, 'sonar_quick.wav'), x);
}

console.log('已生成：');
require('fs').readdirSync(OUT).filter(f => f.endsWith('.wav')).sort().forEach(f => {
  const p = path.join(OUT, f);
  console.log('  ' + p + '  ' + (fs.statSync(p).size / 1024).toFixed(0) + ' KB');
});
