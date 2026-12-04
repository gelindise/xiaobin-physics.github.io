#!/usr/bin/env node
/**
 * 起振检测（onset.js）离线校验：喂已知答案的 WAV，断言检出的时刻。
 *
 *   node tools/sensor_lab/make_test_wavs.js
 *   node tools/sensor_lab/onset_check.js
 */
const fs = require('fs');
const path = require('path');
const { makeOnsetDetector } = require('./onset.js');

const WAV = '/tmp/sensor_lab_wav';
let pass = 0, fail = 0;
const check = (b, what) => { if (b) { pass++; console.log('   ✓ ' + what); } else { fail++; console.log('   ❌ ' + what); } };

function readWav(file) {
  const b = fs.readFileSync(file);
  let off = 12, fmt = null, data = null;
  while (off < b.length) {
    const id = b.toString('ascii', off, off + 4), sz = b.readUInt32LE(off + 4);
    if (id === 'fmt ') fmt = { ch: b.readUInt16LE(off + 10), fs: b.readUInt32LE(off + 12), bits: b.readUInt16LE(off + 22) };
    else if (id === 'data') { data = b.subarray(off + 8, off + 8 + sz); break; }
    off += 8 + sz + (sz % 2);
  }
  if (!fmt || !data || fmt.bits !== 16) throw new Error('只支持 16-bit PCM');
  const n = data.length / 2 / fmt.ch, x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = data.readInt16LE(i * 2 * fmt.ch) / 32768;
  return { x: x, fs: fmt.fs };
}

function run(file, cfg, blockSize = 1024) {
  const { x, fs } = readWav(path.join(WAV, file));
  const det = makeOnsetDetector(cfg);
  const out = [];
  for (let i = 0; i < x.length; i += blockSize) {
    const got = det.push(x.subarray(i, Math.min(x.length, i + blockSize)), fs);
    for (const g of got) out.push(g);
  }
  return { onsets: out, fs: fs, det: det };
}
const ms = (o) => (o.t * 1000);

// ---------- 1. 三声拍手：0.50 / 1.20 / 2.00 s ----------
console.log('=== 1. claps_3.wav（真值 500 / 1200 / 2000 ms） ===');
{
  const r = run('claps_3.wav', {});
  console.log('   检出：' + r.onsets.map((o) => ms(o).toFixed(1) + ' ms(L' + o.level.toFixed(2) + ')').join(' , '));
  check(r.onsets.length === 3, '应恰好 3 声，实际 ' + r.onsets.length);
  const want = [500, 1200, 2000];
  want.forEach((w, i) => {
    const got = r.onsets[i] ? ms(r.onsets[i]) : NaN;
    check(Math.abs(got - w) <= 3, `第 ${i + 1} 声 ${got.toFixed(1)} ms，应 ${w} ± 3`);
  });
  if (r.onsets.length >= 3) {
    const i1 = ms(r.onsets[1]) - ms(r.onsets[0]), i2 = ms(r.onsets[2]) - ms(r.onsets[1]);
    console.log(`   间隔 ${i1.toFixed(1)} / ${i2.toFixed(1)} ms（真值 700 / 800）`);
    check(Math.abs(i1 - 700) <= 3 && Math.abs(i2 - 800) <= 3, '间隔 ' + i1.toFixed(1) + '/' + i2.toFixed(1) + '，应 700/800');
  }
}

// ---------- 2. 去抖：拍手 + 58 ms 后的回波 ----------
console.log('\n=== 2. clap10m.wav（拍手 + 58.3 ms 回波）：去抖该压成几声 ===');
{
  const a = run('clap10m.wav', { minGapMs: 120 });
  const b = run('clap10m.wav', { minGapMs: 40 });
  console.log('   最小间隔 120 ms → ' + a.onsets.length + ' 声；40 ms → ' + b.onsets.length + ' 声');
  check(a.onsets.length === 1, '120 ms 去抖后应只剩 1 声，实际 ' + a.onsets.length);
  check(b.onsets.length === 2, '40 ms 时应把回波也当一声（2 声），实际 ' + b.onsets.length);
  if (b.onsets.length === 2) {
    const d = ms(b.onsets[1]) - ms(b.onsets[0]);
    console.log('   两声间隔 ' + d.toFixed(1) + ' ms（真值 58.3）');
    check(Math.abs(d - 58.3) <= 3, '间隔 ' + d.toFixed(1) + ' ms，应 58.3 ± 3');
  }
}

// ---------- 3. 纯音不该被当成"一声响"反复触发 ----------
console.log('\n=== 3. tone440.wav（持续纯音）：只应在开头响一次 ===');
{
  const r = run('tone440.wav', {});
  console.log('   检出 ' + r.onsets.length + ' 声（0.5~2 s 持续音）');
  // 纯音没有"回落"，检测器在 riseMs=80 ms 后强制收尾 → 只会给一声；
  // 之后 env 一直在门限之上，但只要没回落到 60% 就不会重新起振
  check(r.onsets.length === 1, '持续纯音检出 ' + r.onsets.length + ' 次，应只有 1 次（没有回落就不该再报）');
}

// ---------- 4. 块大小无关性：时间基准不能随分块变化 ----------
console.log('\n=== 4. 分块大小 512 / 1024 / 2048 结果应一致 ===');
{
  const times = [512, 1024, 2048].map((bs) => run('claps_3.wav', {}, bs).onsets.map((o) => +ms(o).toFixed(1)));
  console.log('   ' + times.map((t) => t.join('/')).join('  |  '));
  const same = times.every((t) => t.length === 3 && Math.abs(t[0] - times[0][0]) < 0.3 && Math.abs(t[1] - times[0][1]) < 0.3);
  check(same, '不同分块大小算出的时刻不一致：' + JSON.stringify(times));
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
