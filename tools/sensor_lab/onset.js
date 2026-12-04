/**
 * 采样级起振检测（声学秒表 / 自由落体测 g / 弹跳球 / 声速 共用的地基）
 *
 * 为什么不用 analyser 轮询：
 *   analyser 每帧读一次，时间误差被帧率（16 ms）和缓冲长度（170 ms）吃掉。
 *   这里按采样点计数，48 kHz 下一个点 0.021 ms——"机器比人准得多"才是真的。
 *
 * 怎么判"响了一下"：
 *   1) 包络 env = max(|x|, env*衰减)（20 ms 释放），底噪 floor 慢慢跟；
 *   2) env 越过 max(绝对门限, 底噪×6) 就算"开始响"；
 *   3) 等它冲上峰值、再回落到峰值的 60%，这一声就算结束；
 *   4) 起振点回退到"上升沿第一次达到峰值 30%"的那个采样点——
 *      拍手的峰值在 2~5 ms 后，直接用峰值时刻会晚几毫秒；
 *   5) 只在"正在上升"时才起振：拍手的拖尾长时间留在门限之上，
 *      如果只看"越过了门限"，去抖时间一到就会对着拖尾凭空报出第二声；
 *   6) 最小间隔（去抖）：一声拍手内部有好几个尖峰，间隔 1~20 ms，
 *      加上回声也不过几十毫秒。默认 120 ms，把一次拍手压成一次。
 *
 * ⚠️ 本文件带 BEGIN/END 标记：页面里的内联副本必须与这一段逐字节一致，
 *    tools/sensor_lab/test_stopwatch.js 会拿两段做逐字节比对。
 */
/* ==== SENSOR_ONSET_BEGIN ==== */
function makeOnsetDetector(cfg) {
  cfg = cfg || {};
  var o = {
    minGapMs: cfg.minGapMs || 120,     // 去抖：两次触发的最小间隔
    gate: cfg.gate || 0.006,           // 绝对门限（约 −44 dBFS）
    floorK: cfg.floorK || 6,           // 相对门限：底噪的 6 倍
    riseMs: cfg.riseMs || 80,          // 一次起振最多观察 80 ms
    fallRatio: cfg.fallRatio || 0.6,
    riseK: cfg.riseK || 1.25,          // 比 4 ms 平均包络还高 25% 才算"往上冲"
    attackRatio: cfg.attackRatio || 0.3,
    total: 0,                          // 已处理的采样点数（时间基准）
    count: 0                           // 累计触发次数
  };
  var env = 0, envPrev = 0, envSlow = 0, floor = 0.0005, rel = Math.exp(-1 / (48000 * 0.02));
  var inRise = false, riseStart = 0, peak = 0;
  var riseBuf = new Float32Array(16384), riseN = 0;
  var lastOnset = -1e12, fs = 48000, relReady = false;

  return {
    cfg: o,
    /** 喂一个数据块，返回这一块里检测到的起振（可能 0 个或多个） */
    push: function (block, sampleRate) {
      if (sampleRate && !relReady) { fs = sampleRate; rel = Math.exp(-1 / (fs * 0.02)); relReady = true; }
      var out = [];
      var gap = Math.round(o.minGapMs / 1000 * fs);
      var riseMax = Math.round(o.riseMs / 1000 * fs);
      var minRise = Math.round(0.003 * fs);
      var thr = 0;
      for (var i = 0; i < block.length; i++) {
        var a = block[i] < 0 ? -block[i] : block[i];
        envPrev = env;
        env = a > env ? a : env * rel;
        envSlow += (env - envSlow) * 0.005;     // ≈4 ms 平均，用来判"是在往上冲还是在拖尾"
        o.total++;
        thr = Math.max(o.gate, floor * o.floorK);
        if (!inRise) {
          // 底噪 = 包络的"最低水位"：跌下去立刻跟，抬起来极慢（0.005/秒）。
          // 早先写成"均值跟踪"的后果很惨：一声拍手就能把门限顶上 0.3，
          // 之后连持续音自己的 5% 波动都会穿过门限，被当成一声声新的拍手。
          floor = env < floor ? env : floor + 0.005 / fs;
          // 两种情形才算"又来了一声"：
          //   a) 从门限以下穿上来（安静 → 有声，第一声拍手就是这样）
          //   b) 本来就还在响，但包络往上冲了（回波叠在拍手的拖尾上就是这种）
          // 拖尾一直在门限之上、又是往下走的，两条都不满足 —— 不会凭空多出一声。
          var crossed = env > thr && envPrev <= thr;
          var surging = env > thr && env > envSlow * o.riseK;
          if ((crossed || surging) && o.total - lastOnset > gap) {
            inRise = true; riseStart = o.total - 1; riseN = 0; peak = env;
          } else {
            continue;
          }
        }
        if (riseN < riseBuf.length) riseBuf[riseN++] = env;
        if (env > peak) peak = env;
        var rising = o.total - riseStart;
        if ((env < peak * o.fallRatio && rising > minRise) || rising > riseMax) {
          var k = 0;
          for (k = 0; k < riseN; k++) if (riseBuf[k] >= peak * o.attackRatio) break;
          var at = riseStart + k;
          out.push({ sample: at, t: at / fs, level: peak });
          o.count++;
          lastOnset = at;
          inRise = false;
        }
      }
      return out;
    },
    /** 当前时间（秒，以本检测器开始吃数据的那一刻为零点） */
    now: function () { return o.total / fs; },
    reset: function () {
      o.total = 0; o.count = 0; env = 0; envPrev = 0; envSlow = 0; floor = 0.0005;
      inRise = false; peak = 0; riseN = 0; lastOnset = -1e12;
    }
  };
}
/* ==== SENSOR_ONSET_END ==== */
if (typeof module !== 'undefined' && module.exports) module.exports = { makeOnsetDetector: makeOnsetDetector };
