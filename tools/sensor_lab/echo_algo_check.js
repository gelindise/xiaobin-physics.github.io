/**
 * 用已知答案的 WAV 校验 echo_algo.js（多反射面版本）
 *
 *   node tools/sensor_lab/make_test_wavs.js && node tools/sensor_lab/echo_algo_check.js
 */
const fs = require('fs');
const path = require('path');
const { echoAnalyse } = require('./echo_algo');

const WAV = '/tmp/sensor_lab_wav';

function readWav(file) {
  const b = fs.readFileSync(file);
  const rate = b.readUInt32LE(24), ch = b.readUInt16LE(22), bits = b.readUInt16LE(34);
  let off = 12;
  while (off < b.length - 8) {
    const id = b.toString('ascii', off, off + 4), sz = b.readUInt32LE(off + 4);
    if (id === 'data') { off += 8; break; }
    off += 8 + sz;
  }
  const n = Math.floor((b.length - off) / (bits / 8) / ch);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = b.readInt16LE(off + i * 2 * ch) / 32768;
  return { x, rate };
}

// 裁剪到拍手附近（页面里也是这么做的）
function trim(x, fs) {
  const env = new Float32Array(x.length);
  let acc = 0;
  const L = Math.round(0.008 * fs);
  for (let i = 0; i < x.length; i++) {
    acc += x[i] * x[i];
    if (i >= L) acc -= x[i - L] * x[i - L];
    env[i] = Math.sqrt(Math.max(acc / L, 1e-14));
  }
  let im = 0;
  for (let i = 1; i < env.length; i++) if (env[i] > env[im]) im = i;
  const a = Math.max(0, im - Math.round(0.15 * fs));
  const b = Math.min(x.length, im + Math.round(1.1 * fs));
  return x.subarray(a, b);
}

const cases = [
  { f: 'clap10m.wav', desc: '单墙 10 m', truth: [10], single: true },
  { f: 'clap_room.wav', desc: '侧墙 4.5 m + 后墙 7.1 m', truth: [4.5, 7.1], single: true },
  { f: 'clap_corridor.wav', desc: '走廊 4 m，多次往返', truth: [4, 8, 12, 16], single: false },
];

let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('   ❌ ' + msg); } };

for (const c of cases) {
  const { x, rate } = readWav(path.join(WAV, c.f));
  const trimmed = trim(x, rate);
  const r = echoAnalyse(trimmed, rate, 343);
  console.log(`=== ${c.desc}（${c.f}）真值 ${c.truth.join(' / ')} m ===`);
  if (!r.ok) { console.log('   ❌ 没检出任何回波'); fail++; continue; }
  r.peaks.forEach((p, i) => {
    console.log(`   ${i + 1}. ${p.dist.toFixed(2)} m　Δt ${(p.dt * 1000).toFixed(1)} ms　` +
      `${p.db.toFixed(1)} dB　残差 ${(p.residual || 0).toFixed(1)} dB　` +
      `判定 ${p.cls}${p.mult ? ' / ' + p.mult + '×' : ''}　NCC ${p.ncc.toFixed(2)}`);
  });
  console.log(`   主读数（最近单次反射）：${r.peaks[r.primary].dist.toFixed(2)} m　` +
    `单次反射峰 ${r.nSingle} 个　盲区内有强反射：${r.nearMasked ? '是' : '否'}`);
  if (r.arith) console.log(`   等差：Δt₀ ${r.arith.dt0ms.toFixed(1)} ms → 平行面间距 ${r.arith.dist.toFixed(2)} m，命中 ${r.arith.count} 个峰`);

  // 断言
  if (c.single) {
    // 真值里每个距离都要有一个峰对上（±0.3 m）
    c.truth.forEach((d) => {
      const hit = r.peaks.some((p) => Math.abs(p.dist - d) <= 0.3);
      ok(hit, `没找到 ${d} m 的峰（±0.3）`);
    });
    ok(Math.abs(r.peaks[r.primary].dist - c.truth[0]) <= 0.3,
      `主读数 ${r.peaks[r.primary].dist.toFixed(2)} 应接近最近的 ${c.truth[0]} m`);
  } else {
    ok(!!r.arith, '没识别出等差数列');
    if (r.arith) {
      ok(Math.abs(r.arith.dist - 4) <= 0.25, `平行面间距 ${r.arith.dist.toFixed(2)} 应 ≈ 4 m`);
      ok(r.arith.count >= 3, `等差命中 ${r.arith.count} 个峰，应 ≥3`);
    }
  }
  console.log('');
}

console.log(`通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
