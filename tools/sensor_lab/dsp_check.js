#!/usr/bin/env node
/**
 * 声学传感器实验 —— 信号处理路线离线精度验证
 * 纯 Node，无依赖。用合成信号（已知真值）跑四条路线，输出误差统计。
 *
 *   node tools/sensor_lab/dsp_check.js
 *
 * 目的：在写任何网页之前，先用数字回答「这个功能到底能不能测准」。
 */

// ============ 基础工具 ============
function fft(re, im) {           // 原地基-2 FFT
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}
function hann(n) { const w = new Float64Array(n); for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)); return w; }
function gauss() { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
function bandNoise(n, fs, f1, f2, rnd) {
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = rnd();
  fft(re, im);
  for (let k = 0; k < n; k++) {
    const f = k * fs / n, fm = f > fs / 2 ? fs - f : f;
    if (fm < f1 || fm > f2) { re[k] = 0; im[k] = 0; }
  }
  fft(im, re);                                  // 逆变换（交换实虚再取共轭的等价写法）
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = re[i] / n;
  return out;
}
const fmt = (v, d = 2) => Number(v).toFixed(d);

// =====================================================================
// 路线 1：稳态纯音的主频 —— FFT 峰值 + 对数抛物线插值
// =====================================================================
function fftPeakFreq(x, fs, N) {
  const re = new Float64Array(N), im = new Float64Array(N), w = hann(N);
  for (let i = 0; i < N; i++) { re[i] = x[i] * w[i]; im[i] = 0; }
  fft(re, im);
  const half = N / 2, mag = new Float64Array(half);
  for (let k = 0; k < half; k++) mag[k] = 10 * Math.log10(re[k] * re[k] + im[k] * im[k] + 1e-30);
  let kMax = 1;
  for (let k = 2; k < half - 1; k++) if (mag[k] > mag[kMax]) kMax = k;
  const a = mag[kMax - 1], b = mag[kMax], c = mag[kMax + 1];
  const den = a - 2 * b + c;
  const delta = Math.abs(den) > 1e-12 ? 0.5 * (a - c) / den : 0;
  return { freq: (kMax + delta) * fs / N, binHz: fs / N, rawBin: kMax * fs / N };
}

// =====================================================================
// 路线 2：带泛音/缺基频的语音类信号 —— YIN 求基频
// =====================================================================
function yin(x, fs, W, tauMin, tauMax, thresh = 0.12) {
  const d = new Float64Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau++) {
    let s = 0;
    for (let j = 0; j < W; j++) { const df = x[j] - x[j + tau]; s += df * df; }
    d[tau] = s;
  }
  const cm = new Float64Array(tauMax + 1);
  cm[0] = 1; let running = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    running += d[tau];
    cm[tau] = running > 1e-12 ? d[tau] * tau / running : 1;
  }
  let best = -1;
  for (let tau = tauMin; tau <= tauMax; tau++) {
    if (cm[tau] < thresh) {                 // 第一个低于阈值：优先选真实周期
      while (tau + 1 <= tauMax && cm[tau + 1] < cm[tau]) tau++;
      best = tau; break;
    }
  }
  if (best < 0) {                           // 兜底：全局最小
    best = tauMin; for (let t = tauMin; t <= tauMax; t++) if (cm[t] < cm[best]) best = t;
  }
  // 抛物线插值
  let delta = 0;
  if (best > 1 && best < tauMax) {
    const a = cm[best - 1], b = cm[best], c = cm[best + 1];
    const den = a - 2 * b + c;
    if (Math.abs(den) > 1e-12) delta = 0.5 * (a - c) / den;
  }
  return { f0: fs / (best + delta), clarity: 1 - cm[best], tau: best };
}

// =====================================================================
// 路线 3：拍手回声测距 —— 包络峰值法 vs 互相关法
// =====================================================================
function envelopeRms(x, fs, winMs = 5) {
  const L = Math.round(fs * winMs / 1000), env = new Float64Array(x.length);
  let acc = 0, acc2 = 0;
  for (let i = 0; i < x.length; i++) {
    acc += x[i]; acc2 += x[i] * x[i];
    if (i >= L) { acc -= x[i - L]; acc2 -= x[i - L] * x[i - L]; }
    env[i] = Math.sqrt(Math.max(acc2 / L - (acc / L) ** 2, 0));
  }
  return env;
}
function corrDelay(x, fs, tplLen, searchFrom) {
  // 用开头 tplLen 个样本当模板，做归一化互相关，搜索 searchFrom 之后的最大峰
  let energy = 0; for (let i = 0; i < tplLen; i++) energy += x[i] * x[i];
  let bestLag = searchFrom, bestVal = -1;
  const lags = [];
  for (let lag = searchFrom; lag < x.length - tplLen; lag++) {
    let s = 0;
    for (let j = 0; j < tplLen; j++) s += x[j] * x[j + lag];
    lags.push(s);
    if (s > bestVal) { bestVal = s; bestLag = lag; }
  }
  // 抛物线细化（对相关峰）
  const i0 = bestLag - searchFrom;
  let delta = 0;
  if (i0 > 0 && i0 < lags.length - 1) {
    const a = lags[i0 - 1], b = lags[i0], c = lags[i0 + 1], den = a - 2 * b + c;
    if (Math.abs(den) > 1e-12) delta = 0.5 * (a - c) / den;
  }
  return (bestLag + delta) / fs;
}

// =====================================================================
// 路线 4：多普勒「声呐感应」—— 19 kHz 载波 + 窄带陷波 + STFT 找边带
// =====================================================================
function biquadNotch(x, fs, f0, Q) {
  const w0 = 2 * Math.PI * f0 / fs, alpha = Math.sin(w0) / (2 * Q), cw = Math.cos(w0);
  const b0 = 1, b1 = -2 * cw, b2 = 1, a0 = 1 + alpha, a1 = -2 * cw, a2 = 1 - alpha;
  const B0 = b0 / a0, B1 = b1 / a0, B2 = b2 / a0, A1 = a1 / a0, A2 = a2 / a0;
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = B0 * x[i] + B1 * x1 + B2 * x2 - A1 * y1 - A2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

// =====================================================================
// 跑实验
// =====================================================================
const fs = 48000;
const line = (s) => console.log(s);
line('='.repeat(74));
line('声学传感器实验 · 信号处理精度离线验证   fs = 48 kHz');
line('='.repeat(74));

// —— 1. 纯音主频 ——
line('\n【1】稳态纯音主频（FFT 峰值 + 抛物线插值，N=32768）');
line(`    频率分辨率 = ${fmt(fs / 32768, 3)} Hz/格（不插值时的理论极限）`);
for (const fTrue of [261.63, 440, 1000, 2048.5]) {
  let errs = [];
  for (let t = 0; t < 20; t++) {
    const N = 32768, x = new Float64Array(N), phase = Math.random() * 6.28;
    for (let i = 0; i < N; i++) x[i] = 0.3 * Math.sin(2 * Math.PI * fTrue * i / fs + phase) + 0.002 * gauss();
    errs.push(fftPeakFreq(x, fs, N).freq - fTrue);
  }
  const abs = errs.map(Math.abs);
  line(`    真值 ${fmt(fTrue, 2)} Hz  →  平均误差 ${fmt(errs.reduce((a, b) => a + b) / errs.length, 3)} Hz，最大 |误差| ${fmt(Math.max(...abs), 3)} Hz`);
}

// —— 2. 语音类信号：FFT 峰值 vs YIN ——
line('\n【2】「我发出的最主要频率」—— 带泛音的人声（真值 F0）');
line('    对照：直接取 FFT 最强者  vs  YIN 基频检测');
function voiceLike(N, f0, fs, harmGain) {
  const x = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    let v = 0;
    for (let h = 1; h <= 10; h++) {
      const fh = f0 * h; if (fh > 5000) break;
      v += (harmGain[h] ?? 0.5 / h) * Math.sin(2 * Math.PI * fh * i / fs + h);
    }
    x[i] = v;
  }
  return x;
}
const cases = [
  { name: '男声 /a/（基频弱，3 次谐波最强）', f0: 120, gains: { 1: 0.15, 2: 0.5, 3: 1.0, 4: 0.5, 5: 0.3, 6: 0.2 } },
  { name: '女声 /i/（基频可见）', f0: 235, gains: { 1: 0.6, 2: 1.0, 3: 0.7, 4: 0.4, 5: 0.2 } },
  { name: '哼唱低音（基频缺失，只有 2/3/4 次）', f0: 98, gains: { 1: 0.0, 2: 1.0, 3: 0.7, 4: 0.4 } },
  { name: '吉他空弦 E2（谐波丰富）', f0: 82.41, gains: { 1: 0.8, 2: 1.0, 3: 0.8, 4: 0.6, 5: 0.5, 6: 0.4, 7: 0.3, 8: 0.2 } },
];
for (const c of cases) {
  const N = 32768;
  const raw = voiceLike(N, c.f0, fs, c.gains);
  const x = new Float64Array(N);
  for (let i = 0; i < N; i++) x[i] = 0.3 * raw[i] + 0.003 * gauss();
  const fftAns = fftPeakFreq(x, fs, N).freq;
  const yinAns = yin(x, fs, 1024, Math.floor(fs / 1000), Math.floor(fs / 60));
  line(`    ${c.name}`);
  line(`      真值 ${fmt(c.f0, 2)} Hz | FFT 最强者 ${fmt(fftAns, 1)} Hz（差 ${fmt(fftAns - c.f0, 1)} Hz）| YIN ${fmt(yinAns.f0, 2)} Hz（差 ${fmt(yinAns.f0 - c.f0, 2)} Hz，清晰度 ${fmt(yinAns.clarity, 2)}）`);
}

// —— 2b. YIN 在不同信噪比下的稳定性 ——
line('\n【2b】YIN 抗噪：真值 120 Hz，加不同强度白噪声（20 次）');
for (const noise of [0.001, 0.01, 0.03, 0.06]) {
  const errs = [];
  for (let t = 0; t < 20; t++) {
    const N = 4096, raw = voiceLike(N, 120, fs, { 1: 0.2, 2: 0.6, 3: 1.0, 4: 0.5 });
    const x = new Float64Array(N);
    for (let i = 0; i < N; i++) x[i] = 0.3 * raw[i] + noise * gauss();
    errs.push(yin(x, fs, 1024, Math.floor(fs / 1000), Math.floor(fs / 60)).f0 - 120);
  }
  const abs = errs.map(Math.abs);
  line(`    噪声幅度 ${fmt(noise, 3)}（≈ ${fmt(20 * Math.log10(noise / 0.3), 0)} dB 相对）→ 平均 |误差| ${fmt(abs.reduce((a, b) => a + b) / abs.length, 2)} Hz，最大 ${fmt(Math.max(...abs), 2)} Hz`);
}

// —— 3. 拍手回声测距 ——
line('\n【3】拍手回声测距（真值：墙距 10 m，往返 20 m ⇒ Δt = 58.3 ms）');
line('    对照：RMS 包络找峰  vs  互相关（匹配滤波）+ 抛物线细化');
function clapRecord(fs, distM, noiseRms, echoGain) {
  const dur = 2.0, N = Math.round(fs * dur);
  const clapLen = Math.round(0.015 * fs);
  const clap = bandNoise(1024, fs, 200, 5000, gauss);
  // 截取 15 ms、汉宁包络的一记拍手
  const x = new Float64Array(N);
  for (let i = 0; i < clapLen; i++) {
    const w = Math.sin(Math.PI * i / clapLen) ** 2;
    x[i] = clap[i % 1024] * w * 2.0;
  }
  const delay = Math.round(2 * distM / 343 * fs);
  for (let i = 0; i < clapLen; i++) {
    if (delay + i >= N) break;
    const w = Math.sin(Math.PI * i / clapLen) ** 2;
    x[delay + i] += clap[i % 1024] * w * 2.0 * echoGain;
  }
  for (let i = 0; i < N; i++) x[i] += noiseRms * gauss();
  return { x, delay, fs };
}
for (const [dist, echoDb] of [[3, -10], [5, -12], [10, -18], [20, -24]]) {
  const envErr = [], onsetErr = [], corrErr = [];
  for (let t = 0; t < 10; t++) {
    const { x, fs: sr } = clapRecord(fs, dist, 0.002, 10 ** (echoDb / 20));
    const winMs = 4, env = envelopeRms(x, sr, winMs);
    const from = Math.round(0.02 * sr);   // 20 ms 内的直达声/设备余振一律丢弃
    let peakIdx = from, peakVal = -1;
    for (let i = from; i < env.length; i++) if (env[i] > peakVal) { peakVal = env[i]; peakIdx = i; }
    envErr.push(peakIdx / sr * 343 / 2 - dist);              // 取包络最高点（错误示范）
    let onsetIdx = -1;
    for (let i = from; i < env.length; i++) if (env[i] > 0.25 * peakVal) { onsetIdx = i; break; }
    const tOnset = Math.max(onsetIdx, from) / sr - winMs / 2000;  // 起始沿 + 补偿半窗滞后
    onsetErr.push(tOnset * 343 / 2 - dist);
    const tCorr = corrDelay(x, sr, Math.round(0.03 * sr), Math.round(0.02 * sr));
    corrErr.push(tCorr * 343 / 2 - dist);
  }
  const stat = (a) => `${fmt(a.reduce((p, c) => p + c, 0) / a.length, 2)} m（最大 ${fmt(Math.max(...a.map(Math.abs)), 2)} m）`;
  line(`    ${dist} m / 回波 ${echoDb} dB → 包络取峰 ${stat(envErr)} | 包络起始沿 ${stat(onsetErr)} | 互相关 ${stat(corrErr)}`);
}

// —— 4. 多普勒 ——
line('\n【4】多普勒「声呐感应」：19 kHz 载波，手速 1 m/s（频移 ≈ 111 Hz），回波 -50 dB');
line('    关键在窗函数：载波比回波强 50 dB，窗的旁瓣决定「回波会不会被载波淹没」');
{
  const dur = 1.2, N = Math.round(fs * dur), f0 = 19000;
  const x = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const tt = i / fs;
    x[i] = 0.5 * Math.sin(2 * Math.PI * f0 * tt);                       // 直达声（很强）
    const t0 = 0.2, t1 = 1.0;
    if (tt > t0 && tt < t1) {                                          // 手挥动 → 回波带频移
      const env = Math.sin(Math.PI * (tt - t0) / (t1 - t0));
      const phase = 2 * Math.PI * (f0 * tt + 0.5 * 111 * Math.pow(tt - t0, 2));
      x[i] += 0.0016 * env * Math.sin(phase);
    }
    x[i] += 0.00006 * gauss();   // 房间本底噪声 ≈ -84 dBFS
  }
  const NFFT = 8192, seg = Math.round(0.5 * fs);
  const windows = {
    '汉宁 Hann': (n) => {
      const w = new Float64Array(n);
      for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1));
      return w;
    },
    '布莱克曼-哈里斯': (n) => {
      const w = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const t = 2 * Math.PI * i / (n - 1);
        w[i] = 0.35875 - 0.48829 * Math.cos(t) + 0.14128 * Math.cos(2 * t) - 0.01168 * Math.cos(3 * t);
      }
      return w;
    },
  };
  const sidebandHz = f0 + 111;
  for (const [name, winFn] of Object.entries(windows)) {
    const w = winFn(NFFT), re = new Float64Array(NFFT), im = new Float64Array(NFFT);
    for (let i = 0; i < NFFT; i++) re[i] = x[seg + i] * w[i];
    fft(re, im);
    const mag = new Float64Array(NFFT / 2);
    for (let k = 0; k < NFFT / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
    const binOf = (f) => Math.round(f * NFFT / fs);
    // 在 载波±[30,300] Hz 的边带区找最强峰（多普勒频移是扫动的，不能钉死一个 bin）
    let sb = 0, sbF = 0;
    for (let f = f0 - 300; f <= f0 - 30; f += 1) { const m = mag[binOf(f)]; if (m > sb) { sb = m; sbF = -f0 + f; } }
    for (let f = f0 + 30; f <= f0 + 300; f += 1) { const m = mag[binOf(f)]; if (m > sb) { sb = m; sbF = f - f0; } }
    // 噪声底：17.0–18.5 kHz 的中位数
    const floorBins = [];
    for (let k = binOf(17000); k < binOf(18500); k++) floorBins.push(mag[k]);
    floorBins.sort((a, b) => a - b);
    const floor = floorBins[Math.floor(floorBins.length / 2)];
    const snr = 20 * Math.log10(sb / floor + 1e-30);
    line(`    ${name.padEnd(16)} 最强边带 ${fmt(sbF, 0).padStart(5)} Hz 处 / 本底 = ${fmt(snr, 1)} dB  ${snr > 10 ? '✅ 可稳定检出' : '❌ 淹没在载波旁瓣里'}`);
  }
}

line('\n' + '='.repeat(74));
