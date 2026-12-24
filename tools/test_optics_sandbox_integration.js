#!/usr/bin/env node
/**
 * 光学沙盒专项验收 + 独立页互通端到端 + 旗舰页 CameraRig 回归测试
 * 用法：
 *   node tools/test_optics_sandbox_integration.js
 *   node tools/test_optics_sandbox_integration.js --base=https://www.xiaobinlaoshi.cn/
 *
 * 验证内容：
 *  1. 沙盒默认空白（0 件器材）、器材卡为 54 张且缩略图全部生成（含新增水透镜卡）、小图标不铺满屏
 *  2. #fullscreenBtn 纯净全屏进出（全屏仅器材栏+画布，按钮文字切为「退出全屏」）
 *  3. 水透镜属性面板「注水量」滑块（data-p="waterMl"）联动 concave / f 实时变化
 *  4. 新预设「双棱镜色散与合白」「水透镜注水变焦互动」「红外线热效应探究」一键加载且追迹有光路
 *  5. 独立实验页点击原生「🧰 在光学沙盒中打开」按钮（[data-open-sandbox]），
 *     在同 context 新 tab 通过 sessionStorage 完整导入器材（件数/类型/坐标一致，sessionStorage 已清除）
 *  6. 共用 optics-kit.js 的三个旗舰页（反射/平面镜/凸透镜2）相机与渲染回归（防 CameraRig NaN）
 */
const path = require('path');
const fs = require('fs');
const puppeteer = require(path.join(__dirname, '..', 'node_modules', 'puppeteer'));

const argBase = process.argv.find(a => a.startsWith('--base='));
const BASE = argBase ? argBase.slice(7) : 'http://127.0.0.1:8123/';
const SHOT_DIR = path.join(__dirname, '..', 'outputs', '外观升级对比', '沙盒专项验收');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const CHROME_PATH = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const u = file => BASE.replace(/\/?$/, '/') + encodeURIComponent(file);

function assert(cond, msg) {
  if (!cond) throw new Error('断言失败: ' + msg);
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: fs.existsSync(CHROME_PATH) ? CHROME_PATH : undefined,
    headless: 'new',
    args: ['--no-sandbox', '--no-proxy-server', '--use-angle=metal', '--enable-webgl', '--ignore-gpu-blocklist']
  });

  const results = [];
  async function runCase(name, fn) {
    const t0 = Date.now();
    try {
      await fn();
      results.push({ name, ok: true, sec: ((Date.now() - t0) / 1000).toFixed(1) });
      console.log(`✅ PASS ${name} (${results[results.length - 1].sec}s)`);
    } catch (e) {
      results.push({ name, ok: false, err: e.message });
      console.error(`❌ FAIL ${name}\n   ${e.stack ? e.stack.split('\n').slice(0, 3).join('\n   ') : e.message}`);
    }
  }

  function watchErrors(page, label) {
    const errs = [];
    page.on('pageerror', e => errs.push(String(e.message || e)));
    return errs;
  }

  // ---------- 1. 沙盒默认空白 + 54 卡 + 小图标 + 缩略图 ----------
  const sb = await browser.newPage();
  await sb.setViewport({ width: 1440, height: 900 });
  const sbErrs = watchErrors(sb, 'sandbox');
  await runCase('沙盒默认空白 / 54 卡小图标 / 缩略图（含水透镜）', async () => {
    await sb.goto(u('光学沙盒.html'), { waitUntil: 'networkidle2', timeout: 60000 });
    await sb.waitForFunction(() => window.__sandbox && window.__sandbox.catalog && window.__sandbox.catalog.length > 0, { timeout: 30000 });
    await sleep(1200);
    const info = await sb.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('.tool-card, .tool-item, [data-cat]'));
      const thumbs = cards.map(el => {
        const im = el.querySelector('.tool-thumb img, img');
        return im ? { w: im.getBoundingClientRect().width, h: im.getBoundingClientRect().height } : null;
      }).filter(Boolean);
      return {
        items: window.__sandbox.items().length,
        catLen: window.__sandbox.catalog.length,
        thumbKeys: Object.keys(window.__sandbox.thumbUrls || {}),
        maxThumbW: thumbs.length ? Math.max(...thumbs.map(t => t.w)) : 0,
        hasWaterCard: !!window.__sandbox.CATALOG_MAP['waterLensCard'] || window.__sandbox.catalog.some(c => c.key === 'waterLensCard' || c.id === 'waterLensCard')
      };
    });
    assert(info.items === 0, `默认实验台应为空白 0 件，实际 ${info.items}`);
    assert(info.catLen === 54, `器材卡应为 54 张，实际 ${info.catLen}`);
    assert(info.hasWaterCard, '器材栏应包含新增水透镜卡 waterLensCard');
    assert(info.maxThumbW <= 120, `器材栏图标宽度应小巧（≤120px），实测最大 ${info.maxThumbW}`);
    // 等待缩略图异步生成完毕（最多 30s）
    await sb.waitForFunction(expected => Object.keys(window.__sandbox.thumbUrls || {}).length >= expected, { timeout: 30000, polling: 500 }, info.catLen);
    const afterThumb = await sb.evaluate(() => Object.keys(window.__sandbox.thumbUrls || {}).length);
    assert(afterThumb >= info.catLen, `缩略图生成数 ${afterThumb} 应达到 ${info.catLen}`);
    await sb.screenshot({ path: path.join(SHOT_DIR, '01_沙盒默认空白与小图标栏.png') });
  });

  // ---------- 2. #fullscreenBtn 纯净全屏进出 ----------
  await runCase('#fullscreenBtn 纯净全屏进入与退出', async () => {
    await sb.click('#fullscreenBtn');
    await sleep(500);
    const fsState = await sb.evaluate(() => {
      const btn = document.getElementById('fsFloatBtn');
      const cs = getComputedStyle(btn);
      const r = btn.getBoundingClientRect();
      return {
        isFs: window.__sandbox.isFullscreen(),
        btnText: btn.textContent.trim(),
        btnVisible: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0,
        guideText: (document.getElementById('guideText') || {}).textContent || ''
      };
    });
    assert(fsState.isFs === true, '点击 #fullscreenBtn 后 isFullscreen 应为 true');
    assert(fsState.btnVisible && fsState.btnText.includes('退出全屏'), `全屏态浮动退出按钮 #fsFloatBtn 应可见且显示退出全屏，实际 ${fsState.btnText} (visible=${fsState.btnVisible})`);
    await sb.screenshot({ path: path.join(SHOT_DIR, '02_纯净全屏模式.png') });
    await sb.click('#fsFloatBtn');
    await sleep(400);
    const outFs = await sb.evaluate(() => window.__sandbox.isFullscreen());
    assert(outFs === false, '点击 #fsFloatBtn 应退出全屏');
  });

  // ---------- 3. 水透镜注水滑块联动 concave / f ----------
  await runCase('水透镜注水滑块 waterMl 联动焦距与凹凸', async () => {
    await sb.evaluate(() => window.__sandbox.preset('水透镜注水变焦互动'));
    await sleep(700);
    const before = await sb.evaluate(() => {
      const wl = window.__sandbox.items().find(i => i.isWaterLens);
      window.__sandbox.select(wl.id);
      window.__sandbox.renderPropsPanel();
      return { id: wl.id, waterMl: wl.waterMl, concave: wl.concave, f: wl.f, lensKind: wl.lensKind };
    });
    assert(before && before.waterMl === 25, '水透镜预设默认水量应为 25mL');
    await sb.evaluate(() => {
      const inp = document.querySelector('input[type="range"][data-p="waterMl"]');
      if (!inp) throw new Error('未找到水透镜注水量滑块 input[data-p="waterMl"]');
      inp.value = '-15';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await sleep(500);
    const after = await sb.evaluate(id => window.__sandbox.items().find(i => i.id === id), before.id);
    assert(after.waterMl === -15, `抽水后 waterMl 应为 -15，实际 ${after.waterMl}`);
    assert(after.concave !== before.concave || after.f !== before.f, `注水量改变应联动凹凸/焦距变化，前后 f=${before.f}->${after.f}, concave=${before.concave}->${after.concave}`);
    console.log(`   水透镜联动：25mL (concave=${before.concave}, f=${Number(before.f).toFixed(1)}) → -15mL (concave=${after.concave}, f=${Number(after.f).toFixed(1)})`);
    await sb.screenshot({ path: path.join(SHOT_DIR, '03_水透镜抽水变焦联动.png') });
  });

  // ---------- 4. 新预设一键演示 ----------
  await runCase('新预设「双棱镜色散与合白」「红外线热效应探究」加载有光路', async () => {
    for (const [pName, shot] of [['双棱镜色散与合白', '04_预设双棱镜色散与合白.png'], ['红外线热效应探究', '05_预设红外线热效应.png']]) {
      await sb.evaluate(name => window.__sandbox.preset(name), pName);
      await sleep(900);
      const st = await sb.evaluate(() => ({
        n: window.__sandbox.items().length,
        paths: (window.__sandbox.state.lastTrace && window.__sandbox.state.lastTrace.paths) ? window.__sandbox.state.lastTrace.paths.length : 0
      }));
      assert(st.n >= 3, `预设「${pName}」器材数应 ≥3，实际 ${st.n}`);
      assert(st.paths > 0, `预设「${pName}」追迹光路数应 >0，实际 ${st.paths}`);
      await sb.screenshot({ path: path.join(SHOT_DIR, shot) });
    }
    assert(sbErrs.length === 0, '沙盒运行中出现 JS pageerror: ' + sbErrs.join(' | '));
  });
  await sb.close();

  // ---------- 5. 独立页原生按钮互通端到端（点击 [data-open-sandbox]） ----------
  for (const labFile of ['光的色散演示仪.html', '近视与远视光学矫正.html']) {
    await runCase(`互通点击：${labFile} → 光学沙盒新 tab 完整导入`, async () => {
      const ctx = browser.defaultBrowserContext();
      const src = await ctx.newPage();
      await src.setViewport({ width: 1440, height: 900 });
      const srcErrs = watchErrors(src, labFile);
      await src.goto(u(labFile), { waitUntil: 'networkidle2', timeout: 60000 });
      await src.waitForFunction(() => window.__opticsLab && window.__opticsLab.getTrace && window.__opticsLab.getTrace(), { timeout: 30000 });
      // 先点正例演示，使场景进入典型光路状态
      await src.evaluate(() => {
        const b = document.querySelector('[data-positive], #btnPositive, .ol-btn.positive');
        if (b) b.click();
      });
      await sleep(600);
      const before = await src.evaluate(() => window.__opticsLab.state.items.map(i => ({ type: i.type, x: i.x, z: i.z, angle: i.angle })));
      const btnInfo = await src.evaluate(() => {
        const btn = document.querySelector('[data-open-sandbox]');
        return btn ? { found: true, text: btn.textContent.trim() } : { found: false };
      });
      assert(btnInfo.found, `${labFile} 页面上应有原生 [data-open-sandbox] 按钮`);
      assert(before.length > 0, `${labFile} 初始器材列表不应为空`);

      const newTargetPromise = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('点击互通按钮后 15s 内未捕获新 tab（可能弹窗被拦截且未降级跳转）')), 15000);
        const handler = target => {
          if (target.type() !== 'page') return;
          const url = target.url();
          if (url.includes('importScene=1') || url.includes('%E5%85%89%E5%AD%A6%E6%B2%99%E7%9B%92') || url.includes('光学沙盒')) {
            clearTimeout(timer);
            browser.off('targetcreated', handler);
            resolve(target);
          }
        };
        browser.on('targetcreated', handler);
      });

      await src.click('[data-open-sandbox]');
      let dstPage = null;
      try {
        const target = await newTargetPromise;
        dstPage = await target.page();
      } catch (e) {
        // 弹窗拦截降级 location.href 分支
        await sleep(2000);
        if ((await src.url()).includes('importScene=1')) {
          dstPage = src;
        } else throw e;
      }
      if (dstPage !== src) await dstPage.setViewport({ width: 1440, height: 900 });
      await dstPage.waitForFunction(() => window.__sandbox && typeof window.__sandbox.items === 'function', { timeout: 30000 });
      await sleep(1800);
      const dstInfo = await dstPage.evaluate(() => ({
        items: window.__sandbox.items().map(i => ({ type: i.type, x: i.x, z: i.z, angle: i.angle })),
        ssLeft: sessionStorage.getItem('__sb_import_scene'),
        guide: (document.getElementById('guideText') || {}).textContent || '',
        url: location.href
      }));
      assert(dstInfo.items.length === before.length, `导入器材件数应一致（源 ${before.length} vs 沙盒 ${dstInfo.items.length}），URL=${dstInfo.url}`);
      for (let k = 0; k < before.length; k++) {
        const a = before[k], b = dstInfo.items[k];
        assert(a.type === b.type, `第 ${k} 件器材类型不一致：${a.type} vs ${b.type}`);
        assert(Math.abs(a.x - b.x) < 1.5 && Math.abs(a.z - b.z) < 1.5, `第 ${k} 件坐标偏差过大：(${a.x},${a.z}) vs (${b.x},${b.z})`);
      }
      assert(dstInfo.ssLeft === null, '互通导入完成后 sessionStorage.__sb_import_scene 应已被消费清除');
      assert(dstInfo.guide.includes('完整导入') || dstInfo.guide.includes('导入'), '沙盒引导文案应提示已从实验页导入器材');
      assert(srcErrs.length === 0, `${labFile} 源页 JS 报错：${srcErrs.join(' | ')}`);
      const shotName = labFile.includes('色散') ? '06_互通导入_色散实验.png' : '07_互通导入_近视远视矫正.png';
      await dstPage.screenshot({ path: path.join(SHOT_DIR, shotName) });
      await dstPage.close();
      if (src !== dstPage) await src.close();
      else await src.close();
    });
  }

  // ---------- 6. 三个旗舰页 CameraRig 回归 ----------
  await runCase('旗舰三页共用 optics-kit.js 相机与渲染回归', async () => {
    for (const f of ['光的反射演示仪.html', '平面镜成像立体模型.html', '探究凸透镜成像规律2.html']) {
      const p = await browser.newPage();
      await p.setViewport({ width: 1280, height: 800 });
      const errs = watchErrors(p, f);
      await p.goto(u(f), { waitUntil: 'networkidle2', timeout: 60000 });
      await sleep(2500);
      const info = await p.evaluate(() => {
        // 遍历常见全局找 THREE camera（或通过 __opticsLab / rig / window.camera）
        const cands = [];
        if (window.camera && window.camera.position) cands.push(window.camera);
        if (window.rig && window.rig.camera) cands.push(window.rig.camera);
        if (window.__lab && window.__lab.camera) cands.push(window.__lab.camera);
        let camOk = true;
        for (const c of cands) {
          const p0 = c.position;
          if (!Number.isFinite(p0.x) || !Number.isFinite(p0.y) || !Number.isFinite(p0.z)) camOk = false;
        }
        const cvs = document.querySelectorAll('canvas');
        return { camCount: cands.length, camOk, canvasCount: cvs.length };
      });
      assert(info.camOk !== false, `${f} 相机坐标出现非有限值（NaN）`);
      assert(info.canvasCount >= 1, `${f} 应至少有一个渲染画布`);
      assert(errs.length === 0, `${f} 出现 JS pageerror：${errs.join(' | ')}`);
      await p.close();
    }
  });

  await browser.close();
  const pass = results.filter(r => r.ok).length, fail = results.filter(r => !r.ok).length;
  fs.writeFileSync(path.join(SHOT_DIR, '沙盒与互通验收结果.json'), JSON.stringify({ base: BASE, time: new Date().toISOString(), pass, fail, results }, null, 2), 'utf8');
  console.log(`\n===== 沙盒与互通验收汇总: ${pass} PASS / ${fail} FAIL =====`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
