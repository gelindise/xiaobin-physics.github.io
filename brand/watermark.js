/* ============================================================
   BIN-LAB 品牌角标：自动贴合主实验画布，四角智能避让文字/信息浮层
   - 优先右下角；右下角被文字、按钮、信息面板或画布内文字占用时，
     在左下 / 右上 / 左上中选最干净的一角；四角都有遮挡则固定右下角
   - 深色画面配白色 logo，浅色画面配深藏蓝 logo（按当前所在角像素亮度判断）
   用法：在实验页 </body> 前引入 <script src="brand/watermark.js" defer></script>
   ============================================================ */
(function () {
  'use strict';
  if (window.__binLabWatermark) return;
  window.__binLabWatermark = true;

  var WHITE = 'brand/logo-watermark.png';
  var DARK = 'brand/logo-watermark-dark.png';
  var RATIO = 195 / 719;
  var ORDER = ['br', 'bl', 'tr', 'tl'];
  var CLEAN_DOM = 0.10;     // DOM 浮层与候选框重叠超过 10% 视为遮挡
  var CLEAN_INK = 0.04;     // 画布局部非背景像素占比 < 4% 视为干净

  var wm = null, canvas = null, ctxCache = (typeof WeakMap !== 'undefined' ? new WeakMap() : null);
  var currentCorner = 'br', brCleanStreak = 0;

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  function parseColor(str) {
    var m = /rgba?\(([^)]+)\)/.exec(str || '');
    if (!m) return null;
    var p = m[1].split(',').map(function (v) { return parseFloat(v); });
    if (p.length < 3) return null;
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }

  function luminance(c) {
    return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
  }

  function bgIsLight(el) {
    while (el && el.nodeType === 1) {
      var c = parseColor(getComputedStyle(el).backgroundColor);
      if (c && c.a > 0.35) return luminance(c) > 0.56;
      el = el.parentElement;
    }
    return false;
  }

  function get2DContext(c) {
    if (ctxCache) {
      var cached = ctxCache.get(c);
      if (cached !== undefined) return cached || null;
    }
    var ctx = null;
    try { ctx = c.getContext('2d'); } catch (e) { ctx = null; }
    if (ctxCache) ctxCache.set(c, ctx);
    return ctx;
  }

  function pickCanvas() {
    var best = null, bestArea = 0;
    var list = document.querySelectorAll('canvas');
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (c.id === 'particle-canvas' || c.id === 'bg-canvas') continue;
      var st = getComputedStyle(c);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) continue;
      if (parseInt(st.zIndex, 10) < 0) continue;
      var r = c.getBoundingClientRect();
      if (r.width < 180 || r.height < 110) continue;
      var area = r.width * r.height;
      if (area > bestArea) { bestArea = area; best = c; }
    }
    return best;
  }

  function isSmallOrLeafText(el, cr) {
    var er = el.getBoundingClientRect();
    if (er.width >= cr.width * 0.72 || er.height >= cr.height * 0.72) return false;
    for (var i = 0; i < el.childNodes.length; i++) {
      var n = el.childNodes[i];
      if (n.nodeType === 3 && n.nodeValue && n.nodeValue.trim().length > 0) return true;
    }
    return el.children.length === 0 && (el.textContent || '').trim().length > 0;
  }

  // 收集画布周围可见的角落浮层（不依赖 pointer-events，因此 pointer-events:none 的提示文字也能识别）
  function collectDomObstacles(cr) {
    var out = [];
    var selectors = 'button, input, select, textarea, [role="button"], ' +
      '[class*="hint"], [class*="tip"], [class*="help"], [class*="toast"], [class*="hud"], ' +
      '[class*="badge"], [class*="legend"], [class*="status"], [class*="overlay"], [class*="float"], ' +
      '[class*="ctrl"], [class*="bar"], [class*="tag"], [class*="pill"]';
    var nodes = [];
    var seenNodes = new Set();
    function addList(list) {
      for (var i = 0; i < list.length; i++) {
        if (!seenNodes.has(list[i])) { seenNodes.add(list[i]); nodes.push(list[i]); }
      }
    }
    var scope = (canvas && canvas.parentElement) ? canvas.parentElement : document.body;
    // 画布同级父容器内所有后代（捕捉普通 div/span 提示文字）+ 全站浮层特征类
    if (scope && scope !== document.body) addList(scope.querySelectorAll('*'));
    addList(document.querySelectorAll(selectors));
    // 固定定位在 body 下的提示条也纳入
    addList(document.body.children);

    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el === canvas || el === wm || el === document.body || el === document.documentElement) continue;
      if (wm && (wm.contains(el) || el.contains(wm))) continue;
      if (el.closest && el.closest('.bin-topbar')) continue;
      var tag = el.tagName;
      if (tag === 'CANVAS' || tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'IFRAME' || tag === 'SVG') continue;
      var st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) continue;
      var er = el.getBoundingClientRect();
      if (er.width < 6 || er.height < 6) continue;
      // 快速排除与画布完全不相交的元素
      var ix = Math.min(er.right, cr.right) - Math.max(er.left, cr.left);
      var iy = Math.min(er.bottom, cr.bottom) - Math.max(er.top, cr.top);
      if (ix <= 0 || iy <= 0) continue;
      var coversMostCanvas = er.width >= cr.width * 0.82 && er.height >= cr.height * 0.82;
      if (coversMostCanvas) continue;

      var bg = parseColor(st.backgroundColor);
      var hasBg = bg && bg.a > 0.16;
      var isCtrl = tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || el.getAttribute('role') === 'button' || (st.cursor === 'pointer' && smallBox);
      var smallBox = er.width < cr.width * 0.68 && er.height < cr.height * 0.68;
      var textLike = isSmallOrLeafText(el, cr);
      if (!isCtrl && !textLike && !(hasBg && smallBox && st.position !== 'static')) continue;

      // 若已被先收进列表的祖先完整包含（矩形包含），跳过子元素避免重复累加面积
      var coveredByParent = false;
      for (var j = 0; j < out.length; j++) {
        if (out[j].rect.left <= er.left + 1 && out[j].rect.right >= er.right - 1 &&
            out[j].rect.top <= er.top + 1 && out[j].rect.bottom >= er.bottom - 1) {
          coveredByParent = true; break;
        }
      }
      if (!coveredByParent) out.push({ el: el, rect: er, area: er.width * er.height });
    }
    return out;
  }

  function rectOverlapArea(a, b) {
    var w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    var h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return (w > 0 && h > 0) ? w * h : 0;
  }

  function domScoreForRect(R, obstacles) {
    var totalArea = R.width * R.height;
    var sumOv = 0, maxOv = 0;
    for (var i = 0; i < obstacles.length; i++) {
      var ov = rectOverlapArea(obstacles[i].rect, R);
      if (ov > 0) {
        sumOv += ov;
        if (ov > maxOv) maxOv = ov;
      }
    }
    // 不相交重叠部分去重上界：估算覆盖率用 min(1, sumOv/totalArea)，结合最大单块重叠
    var cov = totalArea ? Math.min(1, sumOv / totalArea) : 0;
    var maxCov = totalArea ? maxOv / totalArea : 0;
    return { score: cov, maxOv: maxCov, blocked: maxCov > CLEAN_DOM || cov > CLEAN_DOM + 0.03 };
  }

  function canvasScoreForRect(R, cr, primaryCtx) {
    // 主画布 + 叠在主画布上方的 2D 辅助画布一起检测（WebGL 读不到像素时忽略）
    var candidates = [{ c: canvas, ctx: primaryCtx }];
    var all = document.querySelectorAll('canvas');
    for (var i = 0; i < all.length; i++) {
      var c = all[i];
      if (c === canvas || c.id === 'particle-canvas' || c.id === 'bg-canvas') continue;
      var r = c.getBoundingClientRect();
      if (r.width < 40 || r.height < 40) continue;
      if (rectOverlapArea(r, R) < R.width * R.height * 0.2) continue;
      var st = getComputedStyle(c);
      if (st.display === 'none' || st.visibility === 'hidden') continue;
      var ctx = get2DContext(c);
      if (ctx) candidates.push({ c: c, ctx: ctx, rect: r });
    }

    var best = { ink: 0, readable: false, light: null };
    for (var k = 0; k < candidates.length; k++) {
      var item = candidates[k];
      var target = item.c, ctx = item.ctx;
      var targetRect = item.rect || cr;
      var sx = target.width / targetRect.width, sy = target.height / targetRect.height;
      var x0 = clamp(Math.round((Math.max(R.left, targetRect.left) - targetRect.left) * sx), 0, target.width - 1);
      var y0 = clamp(Math.round((Math.max(R.top, targetRect.top) - targetRect.top) * sy), 0, target.height - 1);
      var rx1 = clamp(Math.round((Math.min(R.right, targetRect.right) - targetRect.left) * sx), 0, target.width);
      var ry1 = clamp(Math.round((Math.min(R.bottom, targetRect.bottom) - targetRect.top) * sy), 0, target.height);
      var w0 = rx1 - x0, h0 = ry1 - y0;
      if (w0 < 6 || h0 < 6 || target.width <= 0 || target.height <= 0) continue;
      try {
        var img = ctx.getImageData(x0, y0, w0, h0).data;
        var cols = Math.min(72, w0), rows = Math.min(26, h0);
        var bins = Object.create(null), samples = [];
        for (var r = 0; r < rows; r++) {
          var py = Math.min(h0 - 1, Math.floor((r + 0.5) * h0 / rows));
          for (var cc = 0; cc < cols; cc++) {
            var px = Math.min(w0 - 1, Math.floor((cc + 0.5) * w0 / cols));
            var idx = (py * w0 + px) * 4;
            var a = img[idx + 3], Rr = img[idx], Gg = img[idx + 1], Bb = img[idx + 2];
            samples.push([Rr, Gg, Bb, a]);
            var key = a < 40 ? 'T' : ((Rr >> 4) + '_' + (Gg >> 4) + '_' + (Bb >> 4));
            if (!bins[key]) bins[key] = { n: 0, sr: 0, sg: 0, sb: 0, a: a < 40 ? 0 : 255 };
            bins[key].n++; bins[key].sr += Rr; bins[key].sg += Gg; bins[key].sb += Bb;
          }
        }
        var bestKey = null, bestN = -1;
        for (var bk in bins) {
          if (bins[bk].n > bestN) { bestN = bins[bk].n; bestKey = bk; }
        }
        var b0 = bins[bestKey];
        var br = b0.sr / b0.n, bg = b0.sg / b0.n, bb = b0.sb / b0.n;
        var ink = 0, lumSum = 0, lumN = 0;
        for (var s = 0; s < samples.length; s++) {
          var p = samples[s];
          if (p[3] > 60) { lumSum += luminance({ r: p[0], g: p[1], b: p[2] }); lumN++; }
          var isInk;
          if (b0.a === 0) isInk = p[3] > 60;
          else {
            var dr = p[0] - br, dg = p[1] - bg, db = p[2] - bb;
            isInk = p[3] > 40 && (dr * dr + dg * dg + db * db) > 1764;
          }
          if (isInk) ink++;
        }
        var inkFrac = ink / samples.length;
        if (inkFrac > best.ink || best.light === null) {
          if (lumN >= 5) best.light = (lumSum / lumN) > 0.56;
        }
        if (inkFrac > best.ink) best.ink = inkFrac;
        best.readable = true;
      } catch (e) { /* WebGL / 跨域画布读不到像素 */ }
    }
    return best;
  }

  function candidateRects(cr) {
    var vw = document.documentElement.clientWidth || window.innerWidth;
    var vh = document.documentElement.clientHeight || window.innerHeight;
    var visL = Math.max(cr.left, 0), visR = Math.min(cr.right, vw);
    var visT = Math.max(cr.top, 0), visB = Math.min(cr.bottom, vh);
    if (visR - visL < 60 || visB - visT < 50) {
      visL = cr.left; visR = cr.right; visT = cr.top; visB = cr.bottom;
    }
    var effW = visR - visL, effH = visB - visT;
    var w = Math.round(clamp(effW * 0.16, 104, 200));
    if (effH < w * RATIO + 40) w = Math.max(84, Math.round(effH * 1.8));
    var h = Math.round(w * RATIO);
    var padX = Math.max(12, Math.round(effW * 0.016));
    var padY = Math.max(9, Math.round(effH * 0.014));
    var rects = {
      br: { left: visR - padX - w, top: visB - padY - h, width: w, height: h },
      bl: { left: visL + padX, top: visB - padY - h, width: w, height: h },
      tr: { left: visR - padX - w, top: visT + padY, width: w, height: h },
      tl: { left: visL + padX, top: visT + padY, width: w, height: h }
    };
    for (var k in rects) {
      var R = rects[k];
      R.left = clamp(R.left, visL + 4, Math.max(visL + 4, visR - R.width - 4));
      R.top = clamp(R.top, visT + 4, Math.max(visT + 4, visB - R.height - 4));
      R.right = R.left + R.width;
      R.bottom = R.top + R.height;
    }
    return rects;
  }

  function evaluateCorner(allowBrReturn) {
    if (!wm || !canvas || !canvas.isConnected) return;
    var cr = canvas.getBoundingClientRect();
    var rects = candidateRects(cr);
    var ctx = get2DContext(canvas);
    var obstacles = collectDomObstacles(cr);
    var stats = {};
    for (var i = 0; i < ORDER.length; i++) {
      var key = ORDER[i];
      var R = rects[key];
      var ds = domScoreForRect(R, obstacles);
      var cs = canvasScoreForRect(R, cr, ctx);
      var combined = ds.score * 1.6 + (cs.readable ? cs.ink : 0);
      var clean = !ds.blocked && (!cs.readable || cs.ink < CLEAN_INK);
      stats[key] = { rect: R, clean: clean, score: combined, dom: ds.score, ink: cs.ink, light: cs.light };
    }

    var chosen = 'br';
    if (stats.br.clean) {
      chosen = 'br';
      brCleanStreak++;
    } else {
      brCleanStreak = 0;
      var alternatives = ['bl', 'tr', 'tl'].filter(function (k) { return stats[k].clean; });
      if (alternatives.length) {
        // 优先选干净且得分最低的一角；若当前所在角也干净，保持当前角防抖动
        if (currentCorner !== 'br' && stats[currentCorner] && stats[currentCorner].clean) {
          chosen = currentCorner;
        } else {
          alternatives.sort(function (a, b) { return stats[a].score - stats[b].score; });
          chosen = alternatives[0];
        }
      } else {
        // 四个角都有遮挡 → 按用户规则固定放右下角
        chosen = 'br';
      }
    }

    // 若当前在干净的备用角、而右下角刚刚变干净：连续两次确认后再回右下角，避免来回跳
    if (chosen === 'br' && stats.br.clean && currentCorner !== 'br' && brCleanStreak < 2) {
      // 右下角刚变干净时稍等一次复检确认，避免来回跳角
    } else {
      currentCorner = chosen;
    }

    var st = stats[currentCorner];
    var R = st.rect;
    var parent = wm.parentElement;
    var pr = parent.getBoundingClientRect();
    wm.style.width = R.width + 'px';
    wm.style.height = R.height + 'px';
    wm.style.left = Math.round(R.left - pr.left) + 'px';
    wm.style.top = Math.round(R.top - pr.top) + 'px';
    wm.setAttribute('data-corner', currentCorner);

    // 深浅色判断：优先当前角像素亮度
    var light = st.light;
    if (light === null || light === undefined) {
      light = bgIsLight(canvas) || bgIsLight(parent);
    }
    wm.style.backgroundImage = 'url("' + (light ? DARK : WHITE) + '")';
    wm.style.opacity = light ? '0.52' : '0.62';
  }

  // 滚动/缩放时只做轻量位置跟随（不重新做像素扫描），避免角标位置滞后
  function fastFollow() {
    if (!wm || !canvas || !canvas.isConnected) return;
    var R = candidateRects(canvas.getBoundingClientRect())[currentCorner];
    var pr = wm.parentElement.getBoundingClientRect();
    wm.style.width = R.width + 'px';
    wm.style.height = R.height + 'px';
    wm.style.left = Math.round(R.left - pr.left) + 'px';
    wm.style.top = Math.round(R.top - pr.top) + 'px';
  }

  function ensureMounted() {
    var best = pickCanvas();
    if (!best) return;
    if (!canvas || !canvas.isConnected) {
      canvas = best;
    } else {
      // 页面切换实验子画布时，切到更大的可见主画布
      var aNew = best.getBoundingClientRect(), aOld = canvas.getBoundingClientRect();
      if (best !== canvas && aNew.width * aNew.height > aOld.width * aOld.height * 1.18) canvas = best;
    }
    if (wm && wm.parentElement === canvas.parentElement) return;
    if (wm && wm.parentElement !== canvas.parentElement) { wm.remove(); wm = null; }
    var parent = canvas.parentElement;
    if (!parent) return;
    if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
    wm = document.createElement('div');
    wm.className = 'bin-canvas-watermark';
    wm.setAttribute('aria-hidden', 'true');
    var st = wm.style;
    st.position = 'absolute';
    st.pointerEvents = 'none';
    st.backgroundRepeat = 'no-repeat';
    st.backgroundPosition = 'right bottom';
    st.backgroundSize = 'contain';
    st.zIndex = '8';
    st.transition = 'left .26s ease, top .26s ease, background-image .2s ease';
    parent.appendChild(wm);
    currentCorner = 'br';
  }

  var raf = 0;
  function scheduleFast() {
    if (raf) return;
    raf = requestAnimationFrame(function () {
      raf = 0;
      if (!canvas || !canvas.isConnected) ensureMounted();
      fastFollow();
    });
  }

  function fullCheck() {
    ensureMounted();
    evaluateCorner(true);
  }

  function init() {
    fullCheck();
    window.addEventListener('resize', fullCheck);
    window.addEventListener('load', function () { setTimeout(fullCheck, 300); });
    document.addEventListener('scroll', scheduleFast, true);
    if (window.ResizeObserver) {
      var ro = new ResizeObserver(scheduleFast);
      ro.observe(document.documentElement);
    }
    // 定期重检四角占用（信息提示弹出/消隐、画布内文字变化、深浅色切换）
    var ticks = 0;
    setInterval(function () {
      ticks++;
      if (document.hidden) return;
      fullCheck();
      // 前 12 秒内加密补检，兼容延迟初始化的画布；之后每 1.8 秒一次
      if (ticks < 8) {
        setTimeout(function () { if (!document.hidden) fullCheck(); }, 900);
      }
    }, 1800);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
