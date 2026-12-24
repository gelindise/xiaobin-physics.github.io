#!/usr/bin/env node
/**
 * 21 张初中光学新免费实验卡在 experiments.html 中的上架与免费直开验证
 * 用法：
 *   node tools/test_optics_free_cards.js
 *   node tools/test_optics_free_cards.js --base=https://www.xiaobinlaoshi.cn/   （建议在未登录干净浏览器环境运行）
 * 断言：每张卡均为 class="card"（不含 lock）+ .tag.free 标签 + onclick="openLab(...)"；
 *       依次调用 openLab 后 #labFrame 真实加载对应实验页，window.__opticsLab 与 canvas 就绪，绝不跳 login.html。
 */
const path = require('path');
const puppeteer = require(path.join(__dirname, '..', 'node_modules', 'puppeteer'));
const argBase = process.argv.find(a => a.startsWith('--base='));
const BASE = (argBase ? argBase.slice(7) : 'http://127.0.0.1:8123/').replace(/\/?$/, '/');
(async () => {
  const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox','--no-proxy-server'] });
  const p = await b.newPage();
  await p.setViewport({ width: 1440, height: 900 });
  await p.goto(BASE + 'experiments.html', { waitUntil: 'networkidle2' });
  const names = ['镜面反射与漫反射.html','凹面镜与凸面镜.html','两次反射与潜望镜.html','平行玻璃砖与三棱镜对比.html','玻璃砖折射与侧移.html','三棱镜光路偏折探究.html','半圆透镜折射与全反射.html','光的折射规律演示仪.html','光的折射现象演示.html','观察凹透镜.html','认识凸透镜和凹透镜.html','水中铅笔错位实验.html','水中鱼像与视深实验.html','小孔成像与光的直线传播.html','水透镜焦距探究.html','光的色散演示仪.html','色光的混合.html','红外线热效应探究.html','色光与色素混合对比.html','眼睛与眼镜模型.html','近视与远视光学矫正.html'];
  const cards = await p.evaluate(list => list.map(n => {
    const c = Array.from(document.querySelectorAll('.card')).find(el => (el.getAttribute('onclick') || '').indexOf(n) !== -1);
    if (!c) return { n, ok: false, reason: '未找到卡片' };
    const cls = c.className || '';
    const onclick = c.getAttribute('onclick') || '';
    const freeTag = !!c.querySelector('.tag.free');
    const ok = cls.indexOf('lock') === -1 && freeTag && onclick.indexOf('openLab') === 0;
    return { n, ok, cls, freeTag, reason: ok ? '' : `cls=${cls} freeTag=${freeTag} onclick=${onclick}` };
  }), names);
  const bad = cards.filter(c => !c.ok);
  console.log('21 张免费卡属性检查: OK=' + (21 - bad.length) + '/21, bad=', JSON.stringify(bad));

  // 逐个点开全部 21 张免费卡，验证同源 iframe (#labFrame) 内真实加载对应实验、不跳 login、不弹 VIP 锁
  // 直接通过同源 DOM 元素 contentWindow 轮询（最多 15s），避免公网延迟下 p.frames() 快照滞后导致假阴性
  let iframeOk = 0;
  const fails = [];
  for (const n of names) {
    await p.evaluate(name => {
      window.openLab(name);
    }, n);
    let st = null;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      st = await p.evaluate(targetName => {
        const f = document.getElementById('labFrame');
        if (!f || !f.src) return { ready: false, reason: 'no-frame-src' };
        try {
          const cw = f.contentWindow;
          const doc = cw.document;
          const href = cw.location.href || '';
          const path = decodeURIComponent(cw.location.pathname || '');
          const onTarget = path.endsWith('/' + targetName);
          const login = href.indexOf('login.html') !== -1;
          const labOk = !!cw.__opticsLab && (typeof cw.__opticsLab.getTrace !== 'function' || !!cw.__opticsLab.getTrace());
          const hasCanvas = !!doc.querySelector('canvas');
          return { ready: onTarget && !login && labOk && hasCanvas, src: f.src, innerHref: href, onTarget, login, labOk, hasCanvas, mainUrl: location.href };
        } catch (e) {
          return { ready: false, reason: 'cross-origin-or-loading:' + e.message, src: f.src };
        }
      }, n);
      if (st.ready || (st.login && st.innerHref)) break;
      await new Promise(r => setTimeout(r, 300));
    }
    const pass = st && st.ready && st.mainUrl.indexOf('login.html') === -1;
    if (pass) iframeOk++; else fails.push({ n, detail: st });
  }
  console.log(`iframe 内真实加载 openLab 实验页: ${iframeOk}/21 PASS`, fails.length ? JSON.stringify(fails) : '');
  await b.close();
  process.exit(bad.length === 0 && iframeOk === 21 ? 0 : 1);
})();
