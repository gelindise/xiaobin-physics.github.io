/**
 * 回声测距：多反射面分析算法（版本 2）
 *
 * 与《回声测距实测台.html》里的实现同源：两者之间用 BEGIN/END 标记包住同一段代码，
 * tools/sensor_lab/test_echo.js 会校验两段逐字节一致，防止改了一边忘了另一边。
 *
 * 设计要点：
 *  - 不再「替你挑一堵墙」，而是把所有够强的回波峰列出来，给每个峰一个判定标签；
 *  - 判据三条：① 20 ms 盲区（3.4 m 以内物理上分不开）② 强度-距离一致性（1/声程 衰减）
 *    ③ 等差数列（同一对平行面之间的多次往返，其 Δt 是某个基元的整数倍）。
 *
 * 运行验证：node tools/sensor_lab/echo_algo_check.js
 */

/* ==== ECHO ALGO BEGIN ==== */
/** 滑动 RMS 包络（winMs 毫秒窗） */
function eoEnvelope(x, fs, winMs) {
  var L = Math.max(1, Math.round(fs * winMs / 1000)), env = new Float32Array(x.length), acc = 0;
  for (var i = 0; i < x.length; i++) {
    acc += x[i] * x[i];
    if (i >= L) acc -= x[i - L] * x[i - L];
    env[i] = Math.sqrt(Math.max(acc / L, 1e-14));
  }
  return env;
}

/** 线性降采样（盒式平均），48 kHz → 12 kHz 足够：拍手能量都在 5 kHz 以下 */
function eoDecimate(x, f) {
  var out = new Float32Array(Math.floor(x.length / f));
  for (var i = 0; i < out.length; i++) {
    var s = 0, b = i * f;
    for (var j = 0; j < f; j++) s += x[b + j];
    out[i] = s / f;
  }
  return out;
}

/** 拍手起振点：取包络最大处，再往前退到 20% 的位置 */
function eoOnset(env) {
  var im = 0;
  for (var i = 1; i < env.length; i++) if (env[i] > env[im]) im = i;
  var k = im, thr = env[im] * 0.2;
  while (k > 0 && env[k] > thr) k--;
  return k;
}

/** 找所有够突出的局部峰：峰高比两侧谷底高出 promDb 才算 */
function eoFindPeaks(env, a, b, promDb) {
  var peaks = [];
  for (var i = a + 1; i < b - 1; i++) {
    if (!(env[i] >= env[i - 1] && env[i] >= env[i + 1])) continue;
    var l = i, lv = env[i];
    while (l > a && env[l - 1] < env[l]) { l--; if (env[l] < lv) lv = env[l]; }
    var r = i, rv = env[i];
    while (r < b - 1 && env[r + 1] < env[r]) { r++; if (env[r] < rv) rv = env[r]; }
    var prom = 20 * Math.log10(env[i] / Math.max(Math.min(lv, rv), 1e-12));
    if (prom >= promDb) peaks.push({ i: i, prom: prom });
  }
  var out = [];
  for (var k = 0; k < peaks.length; k++) out.push(peaks[k]);
  return out;
}

/** 用拍手模板做归一化互相关，在粗定位 ±half 采样点内细化到亚采样精度 */
function eoRefine(dec, tpl, coarse, back, fwd) {
  var e1 = 0;
  for (var j = 0; j < tpl.length; j++) e1 += tpl[j] * tpl[j];
  var lo = Math.max(1, coarse - back), hi = Math.min(dec.length - tpl.length - 2, coarse + fwd);
  var best = -2, bestLag = coarse, arr = {};
  for (var lag = lo; lag <= hi; lag++) {
    var num = 0, e2 = 0;
    for (var k = 0; k < tpl.length; k++) {
      var v = dec[lag + k];
      num += tpl[k] * v;
      e2 += v * v;
    }
    var ncc = num / Math.sqrt(e1 * e2 + 1e-24);
    arr[lag] = ncc;
    if (ncc > best) { best = ncc; bestLag = lag; }
  }
  var sub = 0;
  if (arr[bestLag - 1] !== undefined && arr[bestLag + 1] !== undefined) {
    var ca = arr[bestLag - 1], cb = arr[bestLag], cc = arr[bestLag + 1], cd = ca - 2 * cb + cc;
    if (Math.abs(cd) > 1e-12) sub = 0.5 * (ca - cc) / cd;
  }
  return { lag: bestLag + sub, ncc: best };
}

/**
 * 主分析
 * @param x  Float32Array 单声道
 * @param fs 采样率
 * @param v  声速 m/s
 */
function echoAnalyse(x, fs, v) {
  var factor = Math.max(1, Math.round(fs / 12000));
  var dec = eoDecimate(x, factor), fsn = fs / factor;
  var env = eoEnvelope(dec, fsn, 4);
  var iOn = eoOnset(env);

  // 拍手峰（dB 基准、模板起点）
  var iref = iOn, lim = Math.min(env.length - 1, iOn + Math.round(0.03 * fsn));
  for (var q = iOn; q <= lim; q++) if (env[q] > env[iref]) iref = q;
  var ref = env[iref];

  // 候选回波峰：盲区之后、0.4 s 之内
  var a = iOn + Math.round(0.020 * fsn);
  var b = Math.min(env.length - 1, iOn + Math.round(0.400 * fsn));
  var raw = eoFindPeaks(env, a, b, 6);

  var tplLen = Math.round(0.030 * fsn);
  var tpl = new Float32Array(tplLen);
  for (var t = 0; t < tplLen; t++) tpl[t] = dec[iOn + t] || 0;

  // 细化 + 过滤：向左找 14 ms、向右只找 4 ms（包络峰本身偏晚）
  var cand = [];
  for (var p = 0; p < raw.length; p++) {
    var rf = eoRefine(dec, tpl, raw[p].i, Math.round(0.014 * fsn), Math.round(0.004 * fsn));
    var dt = (rf.lag - iOn) / fsn;
    if (dt <= 0.019) continue;
    if (rf.ncc < 0.35) continue;          // 和拍手波形不像 ⇒ 噪声或混响尾巴，不是回声
    cand.push({
      i: raw[p].i, prom: raw[p].prom, ncc: rf.ncc,
      dt: dt, dist: v * dt / 2,
      db: 20 * Math.log10(env[raw[p].i] / ref)
    });
  }
  // 同一个时延只留一个（取包络更高的）
  cand.sort(function (x, y) { return x.dt - y.dt; });
  var peaks = [];
  for (var c2 = 0; c2 < cand.length; c2++) {
    var last = peaks[peaks.length - 1];
    if (last && (cand[c2].dt - last.dt) < 0.004) {
      if (cand[c2].db > last.db) peaks[peaks.length - 1] = cand[c2];
    } else peaks.push(cand[c2]);
  }

  var out = {
    ok: peaks.length > 0, fsn: fsn, env: env, iOn: iOn, ref: ref, peaks: peaks,
    blindMs: 20,
    arith: null, primary: -1, nSingle: 0
  };
  if (!peaks.length) return out;

  // ---- 判据②：强度-距离一致性（单次反射应 ∝ 1/声程） ----
  var d0 = peaks[0].dist, db0 = peaks[0].db;
  for (var m = 0; m < peaks.length; m++) {
    var pk = peaks[m];
    var expect = db0 - 20 * Math.log10(pk.dist / d0);
    pk.residual = pk.db - expect;
    pk.cls = pk.db < -50 ? 'weak' : (pk.residual < -8 ? 'multi' : 'single');
    if (pk.cls === 'single') out.nSingle++;
  }

  // ---- 判据③：等差数列（平行面多次往返） ----
  var bestArith = null;
  if (peaks.length >= 3) {
    for (var step = 8; step <= 80; step += 0.5) {
      var hits = [], hasOne = false, hasMore = false;
      for (var n2 = 0; n2 < peaks.length; n2++) {
        var k = (peaks[n2].dt * 1000) / step;
        if (k < 0.6 || k > 6.2) continue;
        var kr = Math.round(k);
        if (Math.abs(k - kr) <= 0.04 * kr) {
          hits.push({ idx: n2, k: kr });
          if (kr === 1) hasOne = true;
          if (kr >= 2) hasMore = true;
        }
      }
      if (hits.length >= 3 && hasOne && hasMore) {
        if (!bestArith || hits.length > bestArith.hits.length) bestArith = { dt0: step, hits: hits };
      }
    }
  }
  if (bestArith) {
    // 用 dt = k·dt0 过原点最小二乘重估基元：扫描步长 0.5 ms 太粗，这一步能压到 0.05 ms
    var sk = 0, skk = 0, skd = 0;
    for (var h = 0; h < bestArith.hits.length; h++) {
      var hp = peaks[bestArith.hits[h].idx], kk = bestArith.hits[h].k;
      hp.mult = kk;
      sk += kk; skk += kk * kk; skd += kk * hp.dt;
    }
    var dt0 = skk > 0 ? skd / skk : bestArith.dt0 / 1000;
    out.arith = {
      dt0ms: dt0 * 1000,
      dist: v * dt0 / 2,
      count: bestArith.hits.length
    };
  }

  // ---- 主读数：最近的「单次反射」峰（没有就退回最近的峰） ----
  out.primary = 0;
  for (var s = 0; s < peaks.length; s++) {
    if (peaks[s].cls === 'single') { out.primary = s; break; }
  }
  return out;
}
/* ==== ECHO ALGO END ==== */

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { eoEnvelope: eoEnvelope, eoDecimate: eoDecimate, eoOnset: eoOnset, echoAnalyse: echoAnalyse };
}
