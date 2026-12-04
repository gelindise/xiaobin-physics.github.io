/**
 * sonar_algo.js 离线校验（合成信号，已知答案）
 * 运行：node tools/sensor_lab/sonar_check.js
 */
const { snChirp, snDecimate, snCorr, snAnalyse } = require('./sonar_algo.js');

let pass = 0, fail = 0;
const check = (b, what, extra) => { if (b) pass++; else { fail++; console.log('   ❌ ' + what + (extra ? ' → ' + extra : '')); } };

const FS = 48000, DUR = 3, F0 = 1600, F1 = 5000;
// xorshift32：真·伪随机。别用 (a*x+c) & 0x7fffffff 那类 LCG —— 低位周期极短，
// 造出来的"噪声"其实是周期性信号，会和啾模板相干出 0.9 以上的假峰。
let seed = 2463534242;
const rnd = () => {
  seed ^= seed << 13; seed >>>= 0;
  seed ^= seed >>> 17;
  seed ^= seed << 5; seed >>>= 0;
  return (seed / 4294967296) * 2 - 1;
};

/** 造一段录音：直达啾 + 若干个回波（每个 [距离 m, 相对 dB]） */
function makeRec(hits, noise = 0.002, lenS = 0.2) {
  const n = Math.round(lenS * FS), x = new Float32Array(n);
  const ch = snChirp(FS, DUR, F0, F1);
  const at = Math.round(0.02 * FS);                 // 直达声位置
  for (let i = 0; i < ch.length; i++) x[at + i] += ch[i];
  hits.forEach(([d, db]) => {
    const lag = Math.round(2 * d / 343 * FS);
    const g = Math.pow(10, db / 20);
    for (let i = 0; i < ch.length; i++) if (at + lag + i < n) x[at + lag + i] += ch[i] * g;
  });
  for (let i = 0; i < n; i++) x[i] += noise * rnd();
  return x;
}

console.log('=== A. 单个回波：距离精度 ===');
for (const d of [0.85, 1.0, 1.5, 3.0, 5.0]) {
  const r = snAnalyse(makeRec([[d, -14]]), FS, { durMs: DUR, f0: F0, f1: F1 });
  const got = r.peaks[0];
  const err = got ? got.dist - d : NaN;
  console.log(`   ${d.toFixed(1)} m → ${got ? got.dist.toFixed(2) + ' m (' + (err * 1000).toFixed(0) + ' mm, ncc ' + got.ncc.toFixed(2) + ')' : '没找到'}`);
  check(got && Math.abs(err) < 0.08, d + ' m 误差应 < 80 mm', got && err.toFixed(3));
}

console.log('\n=== B. 两个回波：都要认出来，且不串 ===');
{
  const r = snAnalyse(makeRec([[1.2, -12], [3.0, -18]]), FS, { durMs: DUR, f0: F0, f1: F1 });
  console.log('   ' + r.peaks.map((p) => p.dist.toFixed(2) + 'm/' + p.db.toFixed(0) + 'dB').join('　'));
  check(r.peaks.length === 2, '应认出 2 个回波，实际 ' + r.peaks.length);
  check(r.peaks[0] && Math.abs(r.peaks[0].dist - 1.2) < 0.08, '第一个 1.20 m');
  check(r.peaks[1] && Math.abs(r.peaks[1].dist - 3.0) < 0.08, '第二个 3.00 m');
  check(r.peaks[0] && r.peaks[0].db > r.peaks[1].db, '近的那面墙应该更响');
}

console.log('\n=== C. 盲区：比盲区近的回波应该被滤掉 ===');
{
  const r = snAnalyse(makeRec([[0.30, -6], [2.0, -14]]), FS, { durMs: DUR, f0: F0, f1: F1 });
  console.log(`   盲区 ${r.blind.toFixed(2)} m　认出 ` + r.peaks.map((p) => p.dist.toFixed(2)).join('/'));
  check(r.blind < 0.8, '盲区应 < 0.8 m（拍手回声是 3.4 m），实际 ' + r.blind.toFixed(2));
  check(r.peaks.length === 1, '0.30 m 在盲区内应被滤掉，只剩 2.00 m，实际 ' + r.peaks.length);
  check(r.peaks[0] && Math.abs(r.peaks[0].dist - 2.0) < 0.1, '留下的是 2.00 m');
}

console.log('\n=== D. 很弱的回波（−30 dB）也要认得出 ===');
{
  const r = snAnalyse(makeRec([[2.5, -30]]), FS, { durMs: DUR, f0: F0, f1: F1 });
  console.log('   ' + (r.peaks[0] ? r.peaks[0].dist.toFixed(2) + ' m, ncc ' + r.peaks[0].ncc.toFixed(2) : '没找到'));
  check(r.peaks.length && Math.abs(r.peaks[0].dist - 2.5) < 0.1, '−30 dB 的回波应能认出 2.50 m');
}

console.log('\n=== E. 只有噪声：不许无中生有 ===');
{
  const n = Math.round(0.2 * FS), x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.02 * rnd();
  const r = snAnalyse(x, FS, { durMs: DUR, f0: F0, f1: F1 });
  console.log('   ok=' + r.ok + ' peaks=' + r.peaks.length);
  check(!r.ok && r.peaks.length === 0, '纯噪声不该报出回波');
}

console.log('\n=== H. 直达声不够突出时，宁可不报 ===');
{
  // 只有两面墙的回波、没有直达声 —— 这正是"3.0 m 被报成 1.8 m"的现场
  const n = Math.round(0.2 * FS), x = new Float32Array(n);
  const ch = snChirp(FS, DUR, F0, F1);
  [[1.2, -12], [3.0, -18]].forEach(([d, db]) => {
    const at = Math.round(0.04 * FS) + Math.round(2 * d / 343 * FS), g = Math.pow(10, db / 20);
    for (let i = 0; i < ch.length; i++) if (at + i < n) x[at + i] += ch[i] * g;
  });
  for (let i = 0; i < n; i++) x[i] += 0.0008 * rnd();
  const r = snAnalyse(x, FS, { durMs: DUR, f0: F0, f1: F1 });
  console.log('   ok=' + r.ok + ' peaks=' + r.peaks.length);
  check(!r.ok, '没有直达声时不该报出任何距离（否则会把 3.0 报成 1.8）');
}

console.log('\n=== F. 起止窗（Hann）确实压掉了"咔"声 ===');
{
  const ch = snChirp(12000, DUR, F0, F1);
  check(Math.abs(ch[0]) < 0.02 && Math.abs(ch[ch.length - 1]) < 0.02, '啾的两端应接近 0');
  const mid = ch[Math.floor(ch.length / 2)];
  check(Math.abs(mid) > 0.05, '中间应有能量，实际 ' + mid);
}

console.log('\n=== G. 抽取 / 相关的基本性质 ===');
{
  const y = makeRec([[3.0, -18]], 0.001);
  const dec = snDecimate(y, 4);
  check(dec.length === Math.floor(y.length / 4), '抽取后长度应为 1/4');
  const tpl = snChirp(12000, DUR, F0, F1);
  const ce = snCorr(dec, tpl), c = ce.c;
  check(c && c.length === dec.length - tpl.length + 1, '相关长度应为 N-M+1');
  check(ce.e && ce.e.length === c.length, '能量数组应与相关等长');
  let mx = 0; for (let i = 0; i < c.length; i++) mx = Math.max(mx, Math.abs(c[i]));
  check(mx <= 1.0001, '归一化相关不应超过 1，实际 ' + mx.toFixed(3));
}

console.log(`\n=== 结果：${pass} 通过 / ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);
