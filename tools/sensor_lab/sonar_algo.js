/**
 * 手机声呐的最小算法集（页面与离线校验共用）
 *
 * 思路：
 *   1) 发一串很短的"啾"（线性调频，3 ms，1.6→5.0 kHz）——不是拍手，波形我们是知道的；
 *   2) 录音里用「匹配滤波」去找它自己：把录音和这串"啾"做归一化互相关，
 *      回波哪怕比直达声弱二三十倍，也能被认出来（这是雷达/声呐的核心一步）；
 *   3) 第一个相关峰是「直接传到麦克风的那一声」，拿它的位置当零点，
 *      后面每个峰晚到多少，就是来回多走的那段路：d = v·Δt/2。
 *
 * 为什么比拍手强：
 *   - 拍手是宽带的"啪"，波形未知，只能靠包络找峰；20 ms 盲区 → 3.4 m 以内分不开。
 *   - 3 ms 的"啾"盲区只有 ≈0.5 m，时间分辨率 1/(5.0−1.6) kHz ≈ 0.3 ms（≈5 cm）。
 *
 * 两个必须踩住的坑（合成信号上验证过）：
 *   a) 归一化相关在「白噪声」里也能冒出 0.4 的假峰（模板只有 36 个点，方差大）。
 *      所以不能只看相关值，必须同时看「这一小段的能量」——太安静的地方，
 *      说明根本没有什么东西反射回来，相关值再好看也不认。
 *   b) 线性调频的自相关有很长的"裙边"：主峰旁边 1 ms 处会拖着 0.3~0.4 的假峰。
 *      所以峰与峰之间强制留 0.9 ms 间隔（≈0.15 m），把裙边并进主峰里。
 */
/* ==== SONAR ALGO BEGIN ==== */
var SN_V = 343;                     // 声速 m/s（20 ℃ 空气）

/** 线性调频「啾」：Hanning 包络，避免起止的"咔"声 */
function snChirp(fs, durMs, f0, f1) {
  var n = Math.max(8, Math.round(fs * durMs / 1000));
  var x = new Float32Array(n), ph = 0;
  for (var i = 0; i < n; i++) {
    var u = n > 1 ? i / (n - 1) : 0;
    var f = f0 + (f1 - f0) * u;
    ph += 2 * Math.PI * f / fs;
    x[i] = Math.sin(ph) * (0.5 - 0.5 * Math.cos(2 * Math.PI * u));
  }
  return x;
}

/** 盒式低通 + 抽取（48k → 12k 足够处理 5 kHz 的啾） */
function snDecimate(x, f) {
  var m = Math.floor(x.length / f), y = new Float32Array(m);
  for (var i = 0; i < m; i++) {
    var s = 0;
    for (var k = 0; k < f; k++) s += x[i * f + k];
    y[i] = s / f;
  }
  return y;
}

/**
 * 归一化互相关 + 同步算出每个位置的局部能量
 * @returns {c, e}：c 为相关系数（−1..1），e 为对应窗口的均方值（能量的度量）
 */
function snCorr(y, tpl) {
  var n = y.length - tpl.length + 1;
  if (n <= 0) return null;
  var L = tpl.length, et = 0, i;
  for (i = 0; i < L; i++) et += tpl[i] * tpl[i];
  if (et <= 0) return null;
  var c = new Float32Array(n), e = new Float32Array(n), acc = 0;
  for (i = 0; i < L; i++) acc += y[i] * y[i];
  for (var s = 0; s < n; s++) {
    if (s > 0) acc += y[s + L - 1] * y[s + L - 1] - y[s - 1] * y[s - 1];
    var ee = Math.max(acc, 0) / L;
    e[s] = ee;
    var sum = 0;
    for (var j = 0; j < L; j++) sum += y[s + j] * tpl[j];
    c[s] = ee > 1e-12 ? sum / Math.sqrt(acc * et) : 0;
  }
  return { c: c, e: e };
}

/** 取 |c| 的局部极大，按高度排序，峰间至少隔 minGap 个样本 */
function snPeaks(c, minGap, thr) {
  var out = [], i, k;
  for (i = 1; i + 1 < c.length; i++) {
    var a = Math.abs(c[i]);
    if (a < thr) continue;
    if (a >= Math.abs(c[i - 1]) && a >= Math.abs(c[i + 1])) out.push({ i: i, v: a });
  }
  out.sort(function (p, q) { return q.v - p.v; });
  var keep = [];
  for (i = 0; i < out.length; i++) {
    var ok = true;
    for (k = 0; k < keep.length; k++) {
      if (Math.abs(out[i].i - keep[k].i) < minGap) { ok = false; break; }
    }
    if (ok) keep.push(out[i]);
    if (keep.length >= 16) break;
  }
  keep.sort(function (p, q) { return p.i - q.i; });
  return keep;
}

/**
 * 分析一段录音，找回波
 * @param y     录音（原始采样率 fs）
 * @param fs    采样率
 * @param opt   {durMs, f0, f1, fsd, v}
 * @returns {ok, fsd, peaks:[{i,lag,dist,ncc,db}], direct, corr, energy, blind}
 */
function snAnalyse(y, fs, opt) {
  opt = opt || {};
  var durMs = opt.durMs || 3, f0 = opt.f0 || 1600, f1 = opt.f1 || 5000;
  var fsd = opt.fsd || 12000, v = opt.v || SN_V;
  var factor = Math.max(1, Math.round(fs / fsd));
  var dec = snDecimate(y, factor);
  fsd = fs / factor;
  var tpl = snChirp(fsd, durMs, f0, f1);
  var ce = snCorr(dec, tpl);
  // 盲区只跟"啾有多长"和声速有关，跟找不找得到回波无关 —— 先算好，
  // 否则某一声没扫到东西时，界面上的盲区会莫名其妙变成 0.00
  var blindS = (durMs / 1000 + 0.0015) * fsd;
  var out = { ok: false, fsd: fsd, peaks: [], direct: -1,
              blind: v * (blindS / fsd) / 2, corr: null, energy: null, tpl: tpl };
  if (!ce) return out;
  var c = ce.c, en = ce.e;
  out.corr = c; out.energy = en;

  var minGap = Math.max(3, Math.round(0.0009 * fsd));      // 0.9 ms（≈0.15 m）内的峰算同一个
  var raw = snPeaks(c, minGap, 0.32);

  // 时间零点 = 窗口前段里**能量最大**的那个强峰。
  //
  // 为什么不用"全场最大的相关峰"：手机扬声器和麦克风挨在一起，直达声常常被削波，
  //   削波会让相关峰变矮，反而比墙的回波还矮 —— 一取最大就把零点挪到墙上，全体距离一起偏。
  //   但削波不影响"能量"：再削，直达声也还是这一段里最响的。
  // 为什么不用"最早那个强峰"：一旦前端没框住直达声，最早的强峰就变成 1.2 m 的墙，
  //   3.0 m 的墙会被算成 1.8 m（返工实测踩到过这个假读数）。
  // 所以再加一条：零点必须落在窗口前 170 ms 以内，否则这一窗作废（没框住"自己"）。
  var bv = 0, i, best = -1, bE = 0;
  var maxI = Math.round((opt.maxDirectMs || 170) / 1000 * fsd);
  for (i = 0; i < raw.length; i++) if (raw[i].v > bv) bv = raw[i].v;
  if (bv < 0.5) return out;                                // 连个强峰都没有
  for (i = 0; i < raw.length; i++) {
    if (raw[i].v < 0.5) continue;
    if (raw[i].i > maxI) continue;
    if (en[raw[i].i] > bE) { bE = en[raw[i].i]; best = raw[i].i; }
  }
  if (best < 0) return out;

  // 最后一道关：直达声必须**明显**比别的峰响（≥8 dB）。
  // 手机扬声器和麦克风只隔 2 cm，直达声通常比墙的回波响 15~30 dB；
  // 如果只高出 6 dB，那多半是这一窗根本没框住直达声，最强的那个"峰"已经是某面墙了 ——
  // 这时宁可不报，也不能把 3.0 m 的墙报成 1.8 m（那正是踩过的坑）。
  // 只跟"盲区外面"的峰比：盲区里的回波（比如 0.3 m 的桌面）本来就该被滤掉，
  // 拿它来质疑时间零点是没有道理的（它比直达声只弱 6 dB，很正常）。
  var eOther = 0;
  for (i = 0; i < raw.length; i++) {
    if (Math.abs(raw[i].i - best) < blindS) continue;
    if (en[raw[i].i] > eOther) eOther = en[raw[i].i];
  }
  if (eOther > 0 && en[best] < eOther * 6.3) { out.direct = -1; return out; }

  // 底噪水位：全段能量的中位数（结实、不被个别大峰带偏）
  var samp = [];
  for (i = 0; i < en.length; i += 7) samp.push(en[i]);
  samp.sort(function (a, b) { return a - b; });
  var eFloor = Math.max(samp[samp.length >> 1] || 0, 1e-12);
  out.floorDb = 10 * Math.log10(eFloor);
  // 我发的那一声必须明显高过屋子里的底噪（+12 dB），否则这一段里根本没"我"的声音
  if (en[best] < eFloor * 16) { out.direct = -1; return out; }
  out.direct = best;

  var eMax = Math.max(en[best], 1e-12);
  // 两条闸门：既要高过底噪 6 dB（不是噪声凑出来的），也不能比直达声弱太多（34 dB 以外不可信）
  var eGate = Math.max(eFloor * 4, eMax * 4e-4);

  for (i = 0; i < raw.length; i++) {
    var lag = raw[i].i - best;
    if (lag < blindS) continue;                            // 直达声自身和盲区内的
    if (en[raw[i].i] < eGate) continue;                    // 太安静：那是噪声凑出来的相关峰
    out.peaks.push({
      i: raw[i].i, lag: lag, dist: v * (lag / fsd) / 2,
      ncc: raw[i].v,
      db: 10 * Math.log10(Math.max(en[raw[i].i], 1e-12) / eMax)
    });
  }
  out.peaks.sort(function (a, b) { return a.dist - b.dist; });
  if (out.peaks.length > 8) out.peaks.length = 8;
  out.ok = out.peaks.length > 0;
  return out;
}
/* ==== SONAR ALGO END ==== */

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { snChirp: snChirp, snDecimate: snDecimate, snCorr: snCorr, snPeaks: snPeaks, snAnalyse: snAnalyse, SN_V: SN_V };
}
