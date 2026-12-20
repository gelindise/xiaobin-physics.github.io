#!/usr/bin/env node
/*
 * 章节实验主动巡检器：从 experiments.html 抽取指定章节，逐页做健康、控件和响应式冒烟测试。
 * 用法：node tools/audit_chapter.js --chapter="第二十章 电与磁" --out="docs/实验巡检/第二十章电与磁"
 * 需要先启动：python3 -m http.server 8123
 * 注意：本脚本不替代教材场景与物理结论的人工验收。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const puppeteer = require('puppeteer');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
function arg(name, fallback) {
  const hit = args.find(x => x === `--${name}` || x.startsWith(`--${name}=`));
  if (!hit) return fallback;
  if (hit.includes('=')) return hit.slice(hit.indexOf('=') + 1);
  const i = args.indexOf(hit);
  return args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true;
}
const CHAPTER = String(arg('chapter', '第二十章 电与磁'));
const OUT = path.resolve(ROOT, String(arg('out', 'docs/实验巡检/本章巡检')));
const BASE = String(arg('base', 'http://127.0.0.1:8123'));
const ONLY = arg('only', '');
const MOBILE = arg('mobile', true) !== false;
const WAIT = Number(arg('wait', 1500));
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(path.join(OUT, '截图'), { recursive: true });

function text(html) {
  return html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
}
function manifest() {
  const src = fs.readFileSync(path.join(ROOT, 'experiments.html'), 'utf8');
  const needle = CHAPTER.split(' ').join('\\s*');
  const h = new RegExp(`<h3[^>]*class=["'][^"']*chapter-header[^"']*["'][^>]*>[\\s\\S]*?${needle}[\\s\\S]*?<\\/h3>`, 'i');
  const m = h.exec(src);
  if (!m) throw new Error(`找不到章节：${CHAPTER}`);
  const start = src.indexOf('<div class="chapter-content">', m.index + m[0].length);
  if (start < 0) throw new Error('章节缺少 chapter-content');
  const next = src.indexOf('<div class="chapter">', start);
  const block = src.slice(start, next < 0 ? src.length : next);
  const cards = [];
  const re = /<div class="card(?:\s[^"']*)?["']?[\s\S]*?(?=<div class="card(?:\s|$)|<\/div>\s*<\/div>\s*<\/div>\s*<div class="section-item"|<\/div>\s*<\/div>\s*<div class="section-item"|$)/g;
  // 用 onclick 定位卡片，再向前取 card 起点、向后取下一张卡，避免依赖嵌套 div 计数。
  const oc = /onclick="(?:checkVip|openLab)\('([^']+)'\)"/g;
  let hit;
  while ((hit = oc.exec(block))) {
    const before = block.lastIndexOf('<div class="card', hit.index);
    const sectionBefore = block.slice(0, before);
    const sh = /<div class="section-header"[^>]*>([\s\S]*?)<\/div>/g;
    let s, section = '';
    while ((s = sh.exec(sectionBefore))) section = text(s[1]);
    const after = block.slice(hit.index, oc.lastIndex + 4000);
    const tm = /<h4>([\s\S]*?)<\/h4>/.exec(after);
    cards.push({ index: cards.length + 1, file: hit[1], title: tm ? text(tm[1]) : '', section });
  }
  // 去重：正则窗口只在真实 onclick 上触发，正常不会重复；保留防御。
  return cards.filter((c, i, a) => a.findIndex(x => x.file === c.file && x.section === c.section) === i);
}

async function inspect(page, phase) {
  return page.evaluate((phaseName) => {
    const visible = el => {
      const r = el.getBoundingClientRect(), s = getComputedStyle(el);
      return r.width > 1 && r.height > 1 && s.display !== 'none' && s.visibility !== 'hidden';
    };
    const controls = Array.from(document.querySelectorAll('button, input, select')).filter(visible).map((el, i) => ({
      i, tag: el.tagName.toLowerCase(), type: el.type || '', id: el.id || '',
      text: (el.innerText || el.value || el.getAttribute('aria-label') || el.title || '').trim().replace(/\s+/g, ' ').slice(0, 100),
      checked: el.checked, value: el.value, disabled: !!el.disabled
    }));
    const canvases = Array.from(document.querySelectorAll('canvas')).map((c, i) => {
      const out = { i, id: c.id || '', width: c.width, height: c.height, cssWidth: Math.round(c.getBoundingClientRect().width), cssHeight: Math.round(c.getBoundingClientRect().height), visible: visible(c), kind: 'none', unique: 0, opaque: 0, samples: 0, hash: '' };
      try {
        const ctx = c.getContext('2d');
        if (ctx && c.width && c.height) {
          out.kind = '2d';
          const d = ctx.getImageData(0, 0, c.width, c.height).data;
          const colors = new Set(); let hash = 2166136261;
          const nx = Math.min(c.width, 48), ny = Math.min(c.height, 32);
          for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
            const px = Math.min(c.width - 1, Math.floor((x + .5) * c.width / nx));
            const py = Math.min(c.height - 1, Math.floor((y + .5) * c.height / ny));
            const k = (py * c.width + px) * 4;
            const rgb = `${d[k]},${d[k+1]},${d[k+2]},${d[k+3]}`;
            colors.add(rgb); out.samples++; if (d[k+3] > 10) out.opaque++;
            hash = Math.imul(hash ^ d[k] ^ (d[k+1] << 8) ^ (d[k+2] << 16) ^ (d[k+3] << 24), 16777619);
          }
          out.unique = colors.size; out.hash = (hash >>> 0).toString(16);
        } else if (c.width && c.height) {
          out.kind = 'webgl-or-other'; out.unique = -1;
        }
      } catch (e) { out.error = e.message; }
      return out;
    });
    const de = document.documentElement;
    const bodyText = (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 16000);
    return {
      phase: phaseName, title: document.title, url: location.href,
      bodyText,
      controls, canvases,
      iframes: Array.from(document.querySelectorAll('iframe')).map(f => f.src),
      layout: {
        viewport: [innerWidth, innerHeight], scrollWidth: Math.max(de.scrollWidth, document.body.scrollWidth),
        clientWidth: de.clientWidth, scrollHeight: de.scrollHeight,
        horizontalOverflow: Math.max(de.scrollWidth, document.body.scrollWidth) > de.clientWidth + 2
      }
    };
  }, phase);
}

async function interact(page) {
  const result = { ranges: 0, selects: 0, toggles: 0, buttons: [], interactionErrors: [] };
  result.ranges = await page.$$eval('input[type="range"]', els => els.length);
  const rangeCount = Math.min(result.ranges, 16);
  for (let i = 0; i < rangeCount; i++) {
    try {
      const ranges = await page.$$('input[type="range"]');
      const el = ranges[i];
      if (!el) continue;
      await el.evaluate(e => {
        const old = e.value;
        e.dataset.auditOld = old;
        e.value = e.min || '0';
        e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
        e.value = e.max || '100';
        e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
        e.value = old;
        e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
      });
    } catch (e) { result.interactionErrors.push(`range[${i}]: ${e.message}`); }
  }
  const selects = await page.$$('select');
  result.selects = selects.length;
  for (let i = 0; i < Math.min(selects.length, 12); i++) {
    try {
      const ss = await page.$$('select');
      await ss[i].evaluate(e => {
        const old = e.value;
        if (e.options.length > 1) {
          e.selectedIndex = (e.selectedIndex + 1) % e.options.length;
          e.dispatchEvent(new Event('change', { bubbles: true }));
        }
        e.value = old; e.dispatchEvent(new Event('change', { bubbles: true }));
      });
    } catch (e) { result.interactionErrors.push(`select[${i}]: ${e.message}`); }
  }
  const toggles = await page.$$('input[type="checkbox"], input[type="radio"]');
  result.toggles = toggles.length;
  for (let i = 0; i < Math.min(toggles.length, 20); i++) {
    try {
      const tt = await page.$$('input[type="checkbox"], input[type="radio"]');
      await tt[i].evaluate(e => { e.click(); e.click(); });
    } catch (e) { result.interactionErrors.push(`toggle[${i}]: ${e.message}`); }
  }
  const safe = /开始|暂停|继续|重置|复位|切换|反向|撒|轻敲|通电|断电|闭合|断开|注水|加热|停止|运行|演示|观察|探究|铁芯|线圈|磁体|磁铁|条形|异名|同名|向左|向右|向上|向下|测量|记录|自动|手动|安全水位|报警水位|只敲一下|正转|反转|搅拌|归零|转动|静止/;
  const ban = /全屏|退出|返回|首页|登录|注册|支付|下载|提交|答案|解析|下一题|上一题|闯关|挑战|测验|分享|删除|清空记录|视频/;
  const buttons = await page.$$('button');
  for (let i = 0; i < Math.min(buttons.length, 45); i++) {
    try {
      const bs = await page.$$('button');
      const b = bs[i];
      if (!b) continue;
      const info = await b.evaluate(e => ({ text: (e.innerText || e.value || e.title || '').trim().replace(/\s+/g, ' '), visible: !!(e.offsetWidth || e.offsetHeight), disabled: e.disabled }));
      if (!info.visible || info.disabled || !safe.test(info.text) || ban.test(info.text)) continue;
      await b.click({ delay: 15 });
      await new Promise(r => setTimeout(r, 90));
      result.buttons.push(info.text.slice(0, 70));
      if (result.buttons.length >= 20) break;
    } catch (e) { result.interactionErrors.push(`button[${i}]: ${e.message}`); }
  }
  return result;
}

async function main() {
  const items = manifest();
  if (!items.length) throw new Error('章节中未抽到实验卡');
  const selected = ONLY ? items.filter(x => String(x.index) === String(ONLY) || x.file.includes(String(ONLY))) : items;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  const results = [];
  try {
    for (const item of selected) {
      const started = Date.now();
      const localFile = item.file.split('#')[0].split('?')[0];
      const r = { ...item, exists: fs.existsSync(path.join(ROOT, localFile)), errors: [], warnings: [], requestFailures: [], interactions: null, desktop: null, mobile: null, screenshots: [] };
      if (!r.exists) { r.errors.push('入口文件不存在'); results.push(r); continue; }
      const page = await browser.newPage();
      await page.setDefaultNavigationTimeout(35000);
      await page.setDefaultTimeout(10000);
      page.on('pageerror', e => r.errors.push(`JS: ${e.message}`));
      page.on('console', msg => { if (msg.type() === 'error') r.warnings.push(`console: ${msg.text().slice(0, 500)}`); });
      page.on('requestfailed', req => r.requestFailures.push(`${req.resourceType()} ${req.url().slice(0, 350)} :: ${req.failure() && req.failure().errorText}`));
      page.on('dialog', async d => { try { await d.dismiss(); } catch (_) {} });
      const fileParts = localFile.split('/').map(encodeURIComponent).join('/');
      const separator = item.file.includes('?') ? '&' : '?';
      const url = `${BASE}/${fileParts}${item.file.includes('?') ? item.file.slice(item.file.indexOf('?')) : ''}${separator}trial=1`;
      try {
        await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
        const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35000 });
        r.httpStatus = resp ? resp.status() : 0;
        await new Promise(resolve => setTimeout(resolve, item.file.startsWith('phet_') ? Math.max(WAIT, 12000) : WAIT));
        r.desktop = await inspect(page, 'desktop-before');
        const shot1 = path.join(OUT, '截图', `${String(item.index).padStart(2, '0')}_桌面首屏.png`);
        await page.screenshot({ path: shot1, fullPage: false }); r.screenshots.push(path.relative(ROOT, shot1));
        r.interactions = await interact(page);
        await new Promise(resolve => setTimeout(resolve, 500));
        r.desktop.after = await inspect(page, 'desktop-after');
        const shot2 = path.join(OUT, '截图', `${String(item.index).padStart(2, '0')}_桌面操作后.png`);
        await page.screenshot({ path: shot2, fullPage: false }); r.screenshots.push(path.relative(ROOT, shot2));
        if (MOBILE) {
          await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35000 });
          await new Promise(resolve => setTimeout(resolve, item.file.startsWith('phet_') ? Math.max(WAIT, 12000) : 1100));
          r.mobile = await inspect(page, 'mobile');
          const shot3 = path.join(OUT, '截图', `${String(item.index).padStart(2, '0')}_手机首屏.png`);
          await page.screenshot({ path: shot3, fullPage: false }); r.screenshots.push(path.relative(ROOT, shot3));
        }
      } catch (e) { r.errors.push(`导航/巡检: ${e.message}`); }
      await page.close();
      r.requestFailures = [...new Set(r.requestFailures)].slice(0, 30);
      r.warnings = [...new Set(r.warnings)].slice(0, 30);
      r.errors = [...new Set(r.errors)];
      r.durationMs = Date.now() - started;
      results.push(r);
      console.log(`[${item.index}/${items.length}] ${item.file} | JS错误 ${r.errors.length} | 控件 ${r.desktop ? r.desktop.controls.length : 0} | 按钮操作 ${r.interactions ? r.interactions.buttons.length : 0} | 手机溢出 ${r.mobile ? r.mobile.layout.horizontalOverflow : '-'}`);
      fs.writeFileSync(path.join(OUT, '机器巡检结果.json'), JSON.stringify({ chapter: CHAPTER, generatedAt: new Date().toISOString(), base: BASE, total: items.length, results }, null, 2));
    }
  } finally { await browser.close(); }
  fs.writeFileSync(path.join(OUT, '入口清单.json'), JSON.stringify(items, null, 2));
  const summary = {
    chapter: CHAPTER, total: items.length, tested: results.length,
    missing: results.filter(r => !r.exists).map(r => r.file),
    jsErrors: results.filter(r => r.errors.length).map(r => ({ file: r.file, errors: r.errors })),
    mobileOverflow: results.filter(r => r.mobile && r.mobile.layout.horizontalOverflow).map(r => r.file),
    blank2d: results.filter(r => r.desktop && r.desktop.canvases.some(c => c.kind === '2d' && c.id === 'simCanvas' && c.visible && c.unique <= 1)).map(r => r.file),
    noControls: results.filter(r => r.desktop && !r.desktop.controls.length && !r.desktop.iframes.length).map(r => r.file)
  };
  fs.writeFileSync(path.join(OUT, '机器巡检摘要.json'), JSON.stringify(summary, null, 2));
  console.log('\n' + JSON.stringify(summary, null, 2));
}
main().catch(e => { console.error(e.stack || e); process.exit(1); });
