// 什么情况下磁可以生电：对调磁极后磁感线掉头 + 斜向切割方向
// 用法：先 python3 -m http.server 8123，再 node tools/test_induction_magnet_flip.js
const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');

const BASE = process.env.BASE || 'http://127.0.0.1:8123';
const PAGE = '/什么情况下磁可以生电.html?trial=1';
const OUT = path.join(__dirname, '..', 'docs/实验巡检/九年级全一册/第二十章电与磁/磁生电磁极与斜向');
const results = [];
function ok(name, pass, detail) {
  results.push({ name, pass: !!pass, detail: detail || '' });
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
}

// 取画布中央竖直带上，磁感线箭头的“头”在上还是在下：比较墨绿像素的竖直分布
async function fieldArrow(page) {
  return page.evaluate(() => {
    const c = document.getElementById('simCanvas');
    const ctx = c.getContext('2d');
    // 取第 3 条磁感线所在列 x=349 附近，箭头头部三角较宽
    const probe = (x) => {
      const d = ctx.getImageData(x - 8, 160, 16, 212).data;
      let top = 0, bot = 0;
      for (let y = 0; y < 212; y++) {
        let n = 0;
        for (let i = 0; i < 16; i++) {
          const p = (y * 16 + i) * 4;
          if (d[p + 1] > 100 && d[p + 1] < 190 && d[p] < 90 && d[p + 2] < 130) n++;
        }
        if (n > 4) { if (y < 106) top++; else bot++; }
      }
      return { top, bot };
    };
    return { topProbe: probe(349), botProbe: probe(421) };
  });
}

// 折线两两求交，用来验证“磁感线不能交叉”
function segCross(a, b, c, d) {
  const r = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
  if (Math.abs(r) < 1e-12) return false;
  const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / r;
  const u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / r;
  const eps = 1e-7;
  return t > eps && t < 1 - eps && u > eps && u < 1 - eps;
}
function countCross(lines) {
  let hits = 0;
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const A = lines[i], B = lines[j];
    for (let p = 0; p < A.length - 1; p++) for (let q = 0; q < B.length - 1; q++) {
      if (segCross(A[p], A[p + 1], B[q], B[q + 1])) hits++;
    }
  }
  return hits;
}

(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('requestfailed', r => { if (!/favicon/.test(r.url())) errors.push('requestfailed ' + r.url()); });
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('response', r => { if (r.status() >= 400 && !/favicon/.test(r.url())) errors.push(r.status() + ' ' + r.url()); });

  await page.goto(BASE + encodeURI(PAGE), { waitUntil: 'networkidle0' });
  await page.waitForFunction('window.__inductionLab && window.__inductionLab.getState');
  fs.mkdirSync(OUT, { recursive: true });

  const s0 = await page.evaluate(() => __inductionLab.getState());
  ok('初始状态 N 在上、B 向下', s0.bDir === 1 && s0.motion === '静止', JSON.stringify({ bDir: s0.bDir }));

  // 初始：箭头头部在下方（下探墨绿更多）
  const f0 = await fieldArrow(page);
  ok('初始磁感线箭头朝下（下端更宽）', f0.topProbe.bot > f0.topProbe.top, JSON.stringify(f0.topProbe));
  await page.screenshot({ path: path.join(OUT, '01_磁极未对调.png'), clip: { x: 0, y: 120, width: 1280, height: 700 } });

  // 对调磁极
  await page.click('#magnetBtn');
  await new Promise(r => setTimeout(r, 260));
  const s1 = await page.evaluate(() => __inductionLab.getState());
  ok('点击后 bDir 取反为 -1', s1.bDir === -1, 'bDir=' + s1.bDir);
  const f1 = await fieldArrow(page);
  ok('对调磁极后磁感线箭头朝上（上端更宽）', f1.topProbe.top > f1.topProbe.bot, JSON.stringify(f1.topProbe));
  ok('箭头确实掉了头（前后朝向相反）', (f0.topProbe.top > f0.topProbe.bot) !== (f1.topProbe.top > f1.topProbe.bot));
  await page.screenshot({ path: path.join(OUT, '02_磁极对调后.png'), clip: { x: 0, y: 120, width: 1280, height: 700 } });
  const label = await page.evaluate(() => {
    const c = document.getElementById('simCanvas');
    return c.width;
  });

  // 斜向按钮存在且可点
  const btns = await page.evaluate(() => ['dlBtn', 'urBtn', 'ulBtn', 'drBtn'].map(id => {
    const b = document.getElementById(id);
    return { id, exists: !!b, text: b ? b.textContent.trim() : '' };
  }));
  ok('新增四个斜向按钮', btns.every(b => b.exists), btns.map(b => b.text).join(' / '));

  // 恢复磁极
  await page.click('#magnetBtn');
  await new Promise(r => setTimeout(r, 200));

  // 水平向右的最大偏转
  await page.click('#rightBtn');
  await new Promise(r => setTimeout(r, 240));
  const right = await page.evaluate(() => __inductionLab.getState());
  ok('向右切割：有感应电流且右偏', right.current > 0.9, 'current=' + right.current.toFixed(3));
  const rightPeak = Math.abs(right.needle);
  await page.screenshot({ path: path.join(OUT, '03_向右切割.png'), clip: { x: 0, y: 120, width: 1280, height: 700 } });
  await page.waitForFunction('!__inductionLab.getState().moving');
  await new Promise(r => setTimeout(r, 500));

  // 左下（斜向）
  await page.click('#dlBtn');
  await new Promise(r => setTimeout(r, 240));
  const dl = await page.evaluate(() => __inductionLab.getState());
  ok('左下：判为斜向且有切割', dl.diagonal && dl.moving, 'dir=' + dl.dir);
  ok('左下：偏转方向与向右相反', dl.current < -0.5, 'current=' + dl.current.toFixed(3));
  ok('左下：幅值≈水平的 0.7 倍', Math.abs(Math.abs(dl.current) - Math.SQRT1_2) < 0.06, 'current=' + dl.current.toFixed(3));
  const dlRead = await page.evaluate(() => document.getElementById('motionRead').textContent + '|' + document.getElementById('cutRead').textContent);
  ok('左下：读数显示左下/斜切', /左下/.test(dlRead) && /斜切/.test(dlRead), dlRead);
  const concl = await page.evaluate(() => document.getElementById('conclusion').textContent);
  ok('左下：结论解释水平分量', /水平分量/.test(concl), concl.slice(0, 40));
  await page.screenshot({ path: path.join(OUT, '04_左下斜切.png'), clip: { x: 0, y: 120, width: 1280, height: 700 } });
  await page.waitForFunction('!__inductionLab.getState().moving');
  await new Promise(r => setTimeout(r, 500));

  // 右上：与左下相反
  await page.click('#urBtn');
  await new Promise(r => setTimeout(r, 240));
  const ur = await page.evaluate(() => __inductionLab.getState());
  ok('右上：偏转与左下相反（右偏）', ur.current > 0.5, 'current=' + ur.current.toFixed(3));
  ok('右上：竖直分量为负（向上）', ur.vy < 0 && ur.vx > 0);
  await page.waitForFunction('!__inductionLab.getState().moving');
  await new Promise(r => setTimeout(r, 500));

  // 左上 / 右下
  await page.click('#ulBtn');
  await new Promise(r => setTimeout(r, 200));
  const ul = await page.evaluate(() => __inductionLab.getState());
  ok('左上：左偏（vx<0）', ul.current < -0.5 && ul.vx < 0 && ul.vy < 0, 'current=' + ul.current.toFixed(3));
  await page.waitForFunction('!__inductionLab.getState().moving');
  await new Promise(r => setTimeout(r, 400));
  await page.click('#drBtn');
  await new Promise(r => setTimeout(r, 200));
  const dr = await page.evaluate(() => __inductionLab.getState());
  ok('右下：右偏（vx>0）', dr.current > 0.5 && dr.vx > 0 && dr.vy > 0, 'current=' + dr.current.toFixed(3));
  await page.waitForFunction('!__inductionLab.getState().moving');
  await new Promise(r => setTimeout(r, 400));

  // 斜向 + 对调磁极 → 反向
  await page.click('#dlBtn');
  await new Promise(r => setTimeout(r, 200));
  const dl2 = await page.evaluate(() => __inductionLab.getState());
  await page.click('#magnetBtn');
  await new Promise(r => setTimeout(r, 200));
  const dl3 = await page.evaluate(() => __inductionLab.getState());
  ok('斜向运动中磁极对调 → 偏转反向', Math.sign(dl2.current) !== Math.sign(dl3.current), `${dl2.current.toFixed(2)} → ${dl3.current.toFixed(2)}`);
  await page.click('#resetBtn');
  await new Promise(r => setTimeout(r, 200));

  // 竖直运动仍不切割
  await page.click('#downBtn');
  await new Promise(r => setTimeout(r, 200));
  const down = await page.evaluate(() => __inductionLab.getState());
  ok('竖直向下：无感应电流、不切割', Math.abs(down.current) < 1e-6 && down.motion === '向下', 'current=' + down.current);

  // 记录功能能记下斜向
  await page.click('#resetBtn');
  await new Promise(r => setTimeout(r, 150));
  await page.click('#dlBtn');
  await new Promise(r => setTimeout(r, 160));
  await page.click('#recordBtn');
  const row = await page.evaluate(() => document.querySelector('#recordBody tr').textContent);
  ok('记录表写入斜向运动', /左下/.test(row), row.replace(/\s+/g, ' ').slice(0, 60));

  // ---- 磁铁外部场景 ----
  await page.evaluate(() => __inductionLab.setMode('outside'));
  await new Promise(r => setTimeout(r, 250));
  const om = await page.evaluate(() => __inductionLab.getState());
  ok('切到磁铁外部：mode/scale 正确', om.mode === 'outside' && Math.abs(om.scale - 0.3) < 1e-9, JSON.stringify({ mode: om.mode, scale: om.scale }));
  const btnState = await page.evaluate(() => [document.getElementById('gapBtn').className, document.getElementById('outBtn').className]);
  ok('位置按钮高亮同步', btnState[0] !== 'active' && btnState[1] === 'active', btnState.join(' / '));
  await page.screenshot({ path: path.join(OUT, '06_磁铁外部_静止.png'), clip: { x: 0, y: 120, width: 1280, height: 700 } });

  await page.click('#rightBtn');
  await new Promise(r => setTimeout(r, 260));
  const oRight = await page.evaluate(() => __inductionLab.getState());
  ok('外部向右切割：有电流且右偏', oRight.current > 0.25 && oRight.current < 0.35, 'current=' + oRight.current.toFixed(3));
  ok('外部电流约为磁极之间的 0.3 倍', Math.abs(oRight.current - 0.3) < 0.02, 'current=' + oRight.current.toFixed(3));
  const oConcl = await page.evaluate(() => document.getElementById('conclusion').textContent);
  ok('外部结论解释磁场弱', /磁铁外部也能生电/.test(oConcl) && /0\.3/.test(oConcl), oConcl.slice(0, 46));
  await page.screenshot({ path: path.join(OUT, '07_磁铁外部_向右切割.png'), clip: { x: 0, y: 120, width: 1280, height: 700 } });
  await page.waitForFunction('!__inductionLab.getState().moving');
  await new Promise(r => setTimeout(r, 450));

  await page.click('#downBtn');
  await new Promise(r => setTimeout(r, 220));
  const oDown = await page.evaluate(() => __inductionLab.getState());
  ok('外部竖直运动：仍无电流', Math.abs(oDown.current) < 1e-6, 'current=' + oDown.current);
  await page.waitForFunction('!__inductionLab.getState().moving');
  await new Promise(r => setTimeout(r, 350));

  await page.click('#urBtn');
  await new Promise(r => setTimeout(r, 220));
  const oDiag = await page.evaluate(() => __inductionLab.getState());
  ok('外部斜向：0.3×0.707≈0.212', Math.abs(Math.abs(oDiag.current) - 0.212) < 0.02, 'current=' + oDiag.current.toFixed(3));
  await page.waitForFunction('!__inductionLab.getState().moving');
  await new Promise(r => setTimeout(r, 350));

  await page.click('#rightBtn');
  await new Promise(r => setTimeout(r, 180));
  const before = await page.evaluate(() => __inductionLab.getState().current);
  await page.click('#magnetBtn');
  await new Promise(r => setTimeout(r, 180));
  const after = await page.evaluate(() => __inductionLab.getState().current);
  ok('外部对调磁极：偏转反向', Math.sign(before) !== Math.sign(after), before.toFixed(2) + ' → ' + after.toFixed(2));
  await page.click('#magnetBtn');
  await page.waitForFunction('!__inductionLab.getState().moving');
  await new Promise(r => setTimeout(r, 300));

  await page.click('#rightBtn');
  await new Promise(r => setTimeout(r, 180));
  await page.click('#recordBtn');
  const orow = await page.evaluate(() => document.querySelectorAll('#recordBody tr')[document.querySelectorAll('#recordBody tr').length - 1].textContent);
  ok('记录表写入位置=磁铁外部', /磁铁外部/.test(orow), orow.replace(/\s+/g, ' ').slice(0, 52));

  // ---- 磁感线不交叉 + U 型磁铁 ----
  const barLines = await page.evaluate(() => __inductionLab.getFieldLines());
  ok('条形磁铁外部磁感线 14 条', barLines.length === 14, 'n=' + barLines.length);
  ok('条形磁铁外部磁感线互不交叉', countCross(barLines) === 0, 'cross=' + countCross(barLines));
  await page.screenshot({ path: path.join(OUT, '06_磁铁外部_静止.png'), clip: { x: 0, y: 120, width: 1280, height: 700 } });

  const shapeBtns = await page.evaluate(() => ['barBtn', 'uBtn'].map(id => { const b = document.getElementById(id); return { id, exists: !!b, text: b ? b.textContent.trim() : '' }; }));
  ok('新增条形/U型磁铁切换按钮', shapeBtns.every(b => b.exists), shapeBtns.map(b => b.text).join(' / '));
  await page.click('#uBtn');
  await new Promise(r => setTimeout(r, 280));
  const us = await page.evaluate(() => __inductionLab.getState());
  ok('点击 U 型磁铁：shape=u 且在磁铁外部', us.shape === 'u' && us.mode === 'outside', JSON.stringify({ shape: us.shape, mode: us.mode }));
  const uLines = await page.evaluate(() => __inductionLab.getFieldLines());
  ok('U 型磁铁外部磁感线 10 条（7 层外环 + 3 条极间短弧）', uLines.length === 10, 'n=' + uLines.length);
  ok('U 型磁铁磁感线互不交叉', countCross(uLines) === 0, 'cross=' + countCross(uLines));
  const uHl = await page.evaluate(() => [document.getElementById('barBtn').className, document.getElementById('uBtn').className]);
  ok('磁体形状按钮高亮同步', uHl[0] !== 'active' && uHl[1] === 'active', uHl.join(' / '));
  await page.screenshot({ path: path.join(OUT, '09_U型磁铁外部_静止.png'), clip: { x: 0, y: 120, width: 1280, height: 700 } });
  await page.click('#rightBtn');
  await new Promise(r => setTimeout(r, 240));
  const uRight = await page.evaluate(() => __inductionLab.getState());
  ok('U 型磁铁外部向右切割：0.3 倍偏转', Math.abs(uRight.current - 0.3) < 0.02, 'current=' + uRight.current.toFixed(3));
  await page.screenshot({ path: path.join(OUT, '10_U型磁铁外部_向右切割.png'), clip: { x: 0, y: 120, width: 1280, height: 700 } });
  await page.waitForFunction('!__inductionLab.getState().moving');
  await new Promise(r => setTimeout(r, 350));
  await page.click('#leftBtn');
  await new Promise(r => setTimeout(r, 200));
  const uBefore = await page.evaluate(() => __inductionLab.getState().current);
  await page.click('#magnetBtn');
  await new Promise(r => setTimeout(r, 200));
  const uAfter = await page.evaluate(() => __inductionLab.getState().current);
  ok('U 型磁铁对调磁极：偏转反向', Math.sign(uBefore) !== Math.sign(uAfter) && Math.abs(Math.abs(uAfter) - 0.3) < 0.02, uBefore.toFixed(2) + ' → ' + uAfter.toFixed(2));
  await page.click('#recordBtn');
  const urow = await page.evaluate(() => document.querySelectorAll('#recordBody tr')[document.querySelectorAll('#recordBody tr').length - 1].textContent);
  ok('记录表写入位置=磁铁外部（U型）', /磁铁外部（U型）/.test(urow), urow.replace(/\s+/g, ' ').slice(0, 60));
  await page.click('#magnetBtn');
  await page.waitForFunction('!__inductionLab.getState().moving');
  await new Promise(r => setTimeout(r, 250));

  await page.click('#resetBtn');
  await new Promise(r => setTimeout(r, 220));
  const rs = await page.evaluate(() => __inductionLab.getState());
  ok('复位回到磁极之间且电流归零', rs.mode === 'gap' && rs.current === 0 && !rs.moving, JSON.stringify({ mode: rs.mode, current: rs.current }));
  ok('复位后形状回到条形磁铁', rs.shape === 'bar', 'shape=' + rs.shape);

  // ---- 刀闸开关（画面点击）、自动记录、放大表格 ----
  const canvasClick = async (x, y) => { await page.evaluate(() => document.getElementById('simCanvas').scrollIntoView({ block: 'center' })); await new Promise(r => setTimeout(r, 120)); const r = await page.evaluate(() => { const b = document.getElementById('simCanvas').getBoundingClientRect(); return { l: b.left, t: b.top, w: b.width, h: b.height }; }); await page.mouse.click(r.l + x * r.w / 960, r.t + y * r.h / 600); };
  const recBase = await page.evaluate(() => __inductionLab.getState().records.length);
  await page.click('#rightBtn');
  await new Promise(r => setTimeout(r, 180));
  const auto1 = await page.evaluate(() => __inductionLab.getState());
  const last1 = auto1.records[auto1.records.length - 1];
  ok('点击“向右切割”自动记录一行（无需点记录按钮）', auto1.records.length === recBase + 1 && /向右/.test(last1.motion) && /有感应电流/.test(last1.judge), JSON.stringify({ n: auto1.records.length, motion: last1.motion, meter: last1.meter }));
  await page.waitForFunction('!__inductionLab.getState().moving');
  await new Promise(r => setTimeout(r, 450));
  await page.screenshot({ path: path.join(OUT, '12_刀闸开关_闭合.png'), clip: { x: 0, y: 120, width: 1280, height: 700 } });

  const recBeforeSwitch = await page.evaluate(() => __inductionLab.getState().records.length);
  await canvasClick(820, 180);
  await new Promise(r => setTimeout(r, 320));
  const sw1 = await page.evaluate(() => __inductionLab.getState());
  ok('点击画面上的刀闸开关：刀片抬起、电路断开', sw1.closed === false && sw1.switchAngle < -0.4, 'closed=' + sw1.closed + ' angle=' + sw1.switchAngle.toFixed(3));
  ok('点击开关自动记录一行“断开 / 指零”', sw1.records.length === recBeforeSwitch + 1 && sw1.records[sw1.records.length - 1].closed === '断开' && sw1.records[sw1.records.length - 1].meter === '指零', JSON.stringify(sw1.records[sw1.records.length - 1]));
  const swLabel = await page.evaluate(() => document.getElementById('circuitRead').textContent + '|' + document.getElementById('switchBtn').textContent);
  ok('电路读数与按钮同步为断开', /断开/.test(swLabel), swLabel);
  await page.screenshot({ path: path.join(OUT, '13_刀闸开关_断开.png'), clip: { x: 0, y: 120, width: 1280, height: 700 } });
  await canvasClick(820, 180);
  await new Promise(r => setTimeout(r, 320));
  const sw2 = await page.evaluate(() => __inductionLab.getState());
  ok('再次点击开关：刀片落下、电路闭合', sw2.closed === true && sw2.switchAngle > -0.06, 'closed=' + sw2.closed + ' angle=' + sw2.switchAngle.toFixed(3));

  // 放大表格弹窗
  const recNow = await page.evaluate(() => __inductionLab.getState().records.length);
  await page.click('#zoomBtn');
  await new Promise(r => setTimeout(r, 220));
  const modal1 = await page.evaluate(() => ({ hidden: document.getElementById('recordModal').hidden, rows: document.querySelectorAll('#modalBody tr').length, font: parseFloat(getComputedStyle(document.getElementById('modalTable')).fontSize), bodyRows: document.querySelectorAll('#recordBody tr').length }));
  ok('点击“放大表格”打开弹窗并同步全部记录', modal1.hidden === false && modal1.rows === recNow && modal1.bodyRows === recNow, JSON.stringify(modal1));
  await page.click('#zoomIn'); await page.click('#zoomIn');
  await new Promise(r => setTimeout(r, 120));
  const font2 = await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById('modalTable')).fontSize));
  ok('弹窗 A＋ 可继续放大字号', font2 > modal1.font, modal1.font + ' → ' + font2);
  await page.screenshot({ path: path.join(OUT, '14_放大表格.png') });
  await page.click('#modalClose');
  await new Promise(r => setTimeout(r, 120));
  const modalClosed = await page.evaluate(() => document.getElementById('recordModal').hidden);
  ok('点击关闭收起放大表格', modalClosed === true);

  // ---- 导体前后（沿导体）移动 + 磁体左右移动 ----
  await page.click('#resetBtn');
  await new Promise(r => setTimeout(r, 200));
  await page.click('#mlBtn');
  await new Promise(r => setTimeout(r, 220));
  const ml = await page.evaluate(() => __inductionLab.getState());
  ok('磁体向左：磁体与磁感线左移、电流向右偏（相对导体向右切割）', ml.moving && ml.dir === 'ml' && ml.mx < -2 && ml.mvx < 0 && ml.current > 0.9, JSON.stringify({ mx: ml.mx, mvx: ml.mvx, cur: ml.current }));
  const mlRead = await page.evaluate(() => document.getElementById('cutRead').textContent + '|' + document.getElementById('conclusion').textContent);
  ok('磁体向左：读数“是（相对运动）”且结论说明相对切割', /相对运动/.test(mlRead) && /磁体左右移动/.test(mlRead), mlRead.slice(0, 80));
  const mlRow = ml.records[ml.records.length - 1];
  ok('磁体向左自动记录一行“有感应电流”', ml.records.length > 0 && /磁体向左/.test(mlRow.motion) && /有感应电流/.test(mlRow.judge), JSON.stringify(mlRow));
  await page.screenshot({ path: path.join(OUT, '16_磁体向左.png'), clip: { x: 0, y: 120, width: 1280, height: 700 } });
  await page.waitForFunction('!__inductionLab.getState().moving');
  const mlStop = await page.evaluate(() => __inductionLab.getState());
  ok('磁体移动结束：磁体停在左移位置、指针回零', mlStop.mx < -5 && mlStop.current === 0 && mlStop.moving === false, 'mx=' + mlStop.mx.toFixed(1) + ' cur=' + mlStop.current);

  await page.click('#mrBtn');
  await new Promise(r => setTimeout(r, 220));
  const mrMove = await page.evaluate(() => __inductionLab.getState());
  ok('磁体向右：电流反向（左偏），位移向右', mrMove.dir === 'mr' && mrMove.mx > 2 && mrMove.mvx > 0 && mrMove.current < -0.9, JSON.stringify({ mx: mrMove.mx, cur: mrMove.current }));
  await page.screenshot({ path: path.join(OUT, '17_磁体向右.png'), clip: { x: 0, y: 120, width: 1280, height: 700 } });
  await page.waitForFunction('!__inductionLab.getState().moving');
  await page.click('#magnetBtn');
  await new Promise(r => setTimeout(r, 120));
  await page.click('#mrBtn');
  await new Promise(r => setTimeout(r, 180));
  const mrFlip = await page.evaluate(() => __inductionLab.getState());
  ok('对调磁极后磁体向右：电流方向反转', mrFlip.bDir === -1 && mrFlip.current > 0.9, 'cur=' + mrFlip.current.toFixed(2));
  await page.waitForFunction('!__inductionLab.getState().moving');
  await page.click('#magnetBtn');
  await new Promise(r => setTimeout(r, 120));

  await page.click('#fwdBtn');
  await new Promise(r => setTimeout(r, 230));
  const fwd = await page.evaluate(() => __inductionLab.getState());
  ok('导体向前（沿导体轴）：不切割磁感线、电流为 0', fwd.moving && fwd.dir === 'fwd' && Math.abs(fwd.current) < 1e-9 && fwd.avx > 0 && fwd.avy < 0 && fwd.x > 2 && fwd.y < -2, JSON.stringify({ x: fwd.x, y: fwd.y, cur: fwd.current }));
  const fwdRead = await page.evaluate(() => document.getElementById('cutRead').textContent + '|' + document.getElementById('conclusion').textContent);
  ok('导体向前：读数“否”，结论说明沿导体未切割', /^否/.test(fwdRead) && /沿导体自身方向/.test(fwdRead), fwdRead.slice(0, 80));
  const fwdRow = fwd.records[fwd.records.length - 1];
  ok('导体向前自动记录一行“无感应电流”', /沿导体/.test(fwdRow.motion) && /无感应电流/.test(fwdRow.judge) && fwdRow.meter === '指零', JSON.stringify(fwdRow));
  await page.screenshot({ path: path.join(OUT, '18_导体向前.png'), clip: { x: 0, y: 120, width: 1280, height: 700 } });
  await page.waitForFunction('!__inductionLab.getState().moving');

  await page.click('#backBtn');
  await new Promise(r => setTimeout(r, 230));
  const back = await page.evaluate(() => __inductionLab.getState());
  ok('导体向后：沿导体反向抽动，仍不切割、电流为 0', back.dir === 'back' && Math.abs(back.current) < 1e-9 && back.avx < 0 && back.avy > 0 && back.x < -2 && back.y > 2, JSON.stringify({ x: back.x, y: back.y, cur: back.current }));
  await page.screenshot({ path: path.join(OUT, '19_导体向后.png'), clip: { x: 0, y: 120, width: 1280, height: 700 } });
  await page.waitForFunction('!__inductionLab.getState().moving');

  // 磁铁外部：磁体左右移动也产生约 0.3 倍电流
  await page.click('#outBtn');
  await new Promise(r => setTimeout(r, 180));
  await page.click('#mrBtn');
  await new Promise(r => setTimeout(r, 200));
  const outM = await page.evaluate(() => __inductionLab.getState());
  ok('磁铁外部磁体向右：产生约 0.3 倍反向电流', outM.mode === 'outside' && outM.mx > 2 && Math.abs(outM.current + 0.3) < 0.02, 'cur=' + outM.current.toFixed(3));
  await page.waitForFunction('!__inductionLab.getState().moving');
  await page.click('#stopBtn');
  await page.click('#resetBtn');
  await new Promise(r => setTimeout(r, 200));
  const resetM = await page.evaluate(() => __inductionLab.getState());
  ok('复位后磁体位移归零、电流为 0', resetM.mx === 0 && resetM.x === 0 && resetM.current === 0, JSON.stringify({ mx: resetM.mx, x: resetM.x }));
  const fwdBox = await page.evaluate(() => { const okAll = ['fwdBtn', 'backBtn', 'mlBtn', 'mrBtn'].every(id => { const b = document.getElementById(id).getBoundingClientRect(); return b.width > 40 && b.height > 30; }); return okAll; });
  ok('四个新运动按钮尺寸可点', fwdBox);

  // 手机端布局
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction('window.__inductionLab');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok('手机端无横向溢出', overflow <= 0, 'overflow=' + overflow);
  const canClick = await page.evaluate(() => {
    const b = document.getElementById('dlBtn').getBoundingClientRect();
    return b.width > 40 && b.height > 30;
  });
  ok('手机端斜向按钮可点', canClick);
  await page.screenshot({ path: path.join(OUT, '05_手机端.png'), fullPage: false });
  await page.evaluate(() => __inductionLab.setMode('outside'));
  await new Promise(r => setTimeout(r, 320));
  const over2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok('手机端外部场景无横向溢出', over2 <= 0, 'overflow=' + over2);
  const mBtn = await page.evaluate(() => { const b = document.getElementById('outBtn').getBoundingClientRect(); return b.width > 40 && b.height > 30; });
  ok('手机端位置按钮可点', mBtn);
  await page.screenshot({ path: path.join(OUT, '08_磁铁外部_手机.png'), fullPage: false });
  const uBtnOk = await page.evaluate(() => { const b = document.getElementById('uBtn').getBoundingClientRect(); return b.width > 40 && b.height > 30; });
  ok('手机端 U 型磁铁按钮可点', uBtnOk);
  await page.click('#uBtn');
  await new Promise(r => setTimeout(r, 320));
  const over3 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok('手机端 U 型磁铁场景无横向溢出', over3 <= 0, 'overflow=' + over3);
  await page.screenshot({ path: path.join(OUT, '11_U型磁铁_手机.png'), fullPage: false });

  // 手机端：点画面开关（外部场景开关在 800,105）与放大表格弹窗
  await page.evaluate(() => document.getElementById('simCanvas').scrollIntoView({ block: 'center' }));
  await new Promise(r => setTimeout(r, 200));
  const mr = await page.evaluate(() => { const r = document.getElementById('simCanvas').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; });
  await page.mouse.click(mr.l + 800 * mr.w / 960, mr.t + 105 * mr.h / 600);
  await new Promise(r => setTimeout(r, 260));
  const mSw = await page.evaluate(() => __inductionLab.getState());
  ok('手机端点击画面刀闸开关可断开', mSw.closed === false, 'closed=' + mSw.closed);
  await page.evaluate(() => document.getElementById('zoomBtn').click());
  await new Promise(r => setTimeout(r, 220));
  const mModal = await page.evaluate(() => {
    const m = document.getElementById('recordModal');
    const card = m.querySelector('.modal-card').getBoundingClientRect();
    return { hidden: m.hidden, cardW: Math.round(card.width), vw: window.innerWidth, pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  });
  ok('手机端放大表格弹窗不超出屏幕', mModal.hidden === false && mModal.cardW <= mModal.vw && mModal.pageOverflow <= 0, JSON.stringify(mModal));
  await page.screenshot({ path: path.join(OUT, '15_放大表格_手机.png'), fullPage: false });
  await page.evaluate(() => document.getElementById('modalClose').click());

  ok('无 JS 报错', errors.length === 0, errors.slice(0, 3).join(' | '));

  await browser.close();
  const pass = results.filter(r => r.pass).length;
  fs.writeFileSync(path.join(OUT, '验证结果.json'), JSON.stringify({ total: results.length, pass, results }, null, 2));
  console.log(`\n${pass}/${results.length} 通过`);
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
