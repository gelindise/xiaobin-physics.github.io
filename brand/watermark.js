/* ============================================================
   BIN-LAB 品牌角标：自动在页面主实验画布右下角叠加品牌水印
   - 自动挑选页面里面积最大的可见 canvas（实验画布）
   - 深色画面用白色水印 logo-watermark.png，浅色画面用深藏蓝版 logo-watermark-dark.png
   - 画布尺寸 / 窗口尺寸变化时自动跟随
   用法：在实验页 </body> 前引入 <script src="brand/watermark.js" defer></script>
   ============================================================ */
(function () {
  'use strict';
  if (window.__binLabWatermark) return;
  window.__binLabWatermark = true;

  var WHITE = 'brand/logo-watermark.png';
  var DARK = 'brand/logo-watermark-dark.png';
  var RATIO = 195 / 719;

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

  // 采样画布右下区域（水印所在区域）的像素亮度，判断该配白色还是深色水印。
  // 能识别 canvas 自己画的深/浅底；读不到（WebGL / 跨域）或画面还没画出来时看 CSS 背景。
  var themeCanvas = null, themeKey = '', themeLight = null;

  function sampleCanvasLight(canvas) {
    try {
      var ctx = canvas.getContext('2d');
      if (!ctx || canvas.width <= 0 || canvas.height <= 0) return null;
      var xs = [0.55, 0.68, 0.8, 0.9, 0.97];
      var ys = [0.55, 0.68, 0.8, 0.9, 0.97];
      var sum = 0, n = 0;
      for (var i = 0; i < xs.length; i++) {
        for (var j = 0; j < ys.length; j++) {
          var px = Math.min(canvas.width - 1, Math.max(0, Math.floor(canvas.width * xs[i])));
          var py = Math.min(canvas.height - 1, Math.max(0, Math.floor(canvas.height * ys[j])));
          var d = ctx.getImageData(px, py, 1, 1).data;
          if (d[3] > 40) { sum += luminance({ r: d[0], g: d[1], b: d[2] }); n++; }
        }
      }
      if (n >= 4) return sum / n > 0.56;
    } catch (e) { /* 跨域画布或 WebGL 上下文，忽略 */ }
    return null;
  }

  function canvasIsLight(canvas) {
    var key = canvas.width + 'x' + canvas.height;
    if (canvas === themeCanvas && key === themeKey && themeLight !== null) return themeLight;
    var sampled = sampleCanvasLight(canvas);
    if (sampled !== null) {
      themeCanvas = canvas; themeKey = key; themeLight = sampled;
      return sampled;
    }
    return bgIsLight(canvas) || bgIsLight(canvas.parentElement || document.body);
  }

  function pickCanvas() {
    var best = null, bestArea = 0;
    var list = document.querySelectorAll('canvas');
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (c.id === 'particle-canvas' || c.id === 'bg-canvas') continue; // 背景粒子画布不算实验画布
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

  var wm = null, canvas = null;

  function place() {
    if (!wm || !canvas) return;
    if (!canvas.isConnected) { wm.remove(); wm = null; canvas = null; return; }
    var parent = wm.parentElement;
    if (!parent) return;
    var cr = canvas.getBoundingClientRect();
    var pr = parent.getBoundingClientRect();
    if (cr.width < 10 || cr.height < 10) return;
    // 画布可能比视口还宽（如全屏 canvas 被撑大），按可见宽度来定位水印
    var vw = document.documentElement.clientWidth || window.innerWidth;
    var effW = Math.min(cr.width, Math.max(0, vw - cr.left));
    if (effW < 10) effW = cr.width;
    var w = Math.round(Math.min(Math.max(effW * 0.16, 104), 200));
    var h = Math.round(w * RATIO);
    var padX = Math.max(12, Math.round(effW * 0.016));
    var padY = Math.max(9, Math.round(effW * 0.012));
    wm.style.width = w + 'px';
    wm.style.height = h + 'px';
    wm.style.left = Math.round(cr.left - pr.left + effW - w - padX) + 'px';
    wm.style.top = Math.round(cr.top - pr.top + cr.height - h - padY) + 'px';
    var light = canvasIsLight(canvas);
    wm.style.backgroundImage = 'url("' + (light ? DARK : WHITE) + '")';
    wm.style.opacity = light ? '0.5' : '0.62';
  }

  function mount() {
    if (wm) return;
    canvas = pickCanvas();
    if (!canvas) return;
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
    st.zIndex = '4';
    parent.appendChild(wm);
    place();
  }

  var raf = 0;
  function schedule() {
    if (raf) return;
    raf = requestAnimationFrame(function () {
      raf = 0;
      if (!canvas || !canvas.isConnected) {
        if (wm) { wm.remove(); wm = null; canvas = null; }
        mount();
      }
      place();
    });
  }

  function init() {
    mount();
    window.addEventListener('resize', schedule);
    window.addEventListener('load', schedule);
    document.addEventListener('scroll', schedule, true);
    if (window.ResizeObserver) {
      var ro = new ResizeObserver(schedule);
      var cs = document.querySelectorAll('canvas');
      for (var i = 0; i < cs.length; i++) ro.observe(cs[i]);
    }
    // 有些页面先画加载动画、或延迟创建 canvas，这里多看几次
    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      if (!wm || (canvas && !canvas.isConnected)) mount();
      place();
      if (tries >= 10) clearInterval(timer);
    }, 600);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();