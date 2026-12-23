(function () {
  'use strict';

  var isFrame = window.self !== window.top;
  var root = document.documentElement;
  var body = document.body;
  if (isFrame) {
    root.classList.add('bin-in-frame');
    if (body) body.classList.add('bin-in-frame');
  }

  function barHeight() {
    if (isFrame) return 0;
    var bar = document.querySelector('header.bin-topbar');
    return bar ? bar.getBoundingClientRect().height : 60;
  }

  function syncLayout() {
    if (!body) return;
    // 清理旧的隐藏态与触发条
    body.classList.remove('header-hidden');
    document.querySelectorAll('.header-trigger').forEach(function (el) {
      if (el.parentNode) el.parentNode.removeChild(el);
    });

    // 统一顶栏在文档流顶部时，清除 body 预留的顶部空白
    var bar = document.querySelector('header.bin-topbar');
    if (bar && !isFrame) {
      body.style.setProperty('padding-top', '0px', 'important');
    }

    var h = barHeight();
    // 让顶栏精确铺满视口宽度（不受 body/容器内边距或滚动条宽度影响，避免横向溢出）
    if (bar && !isFrame) {
      // 用相对宽度 100% + max-width:100vw 铺满视口，避免 resize 瞬间 clientWidth 未更新导致内联死像素残留（曾锁死在旧宽度造成整页横向滚动）
      bar.style.setProperty('margin-left', '0px', 'important');
      bar.style.setProperty('margin-right', '0px', 'important');
      bar.style.setProperty('width', '100%', 'important');
      bar.style.setProperty('max-width', '100vw', 'important');
      var leftNow = bar.getBoundingClientRect().left;
      if (Math.abs(leftNow) > 0.5) {
        bar.style.setProperty('margin-left', (-Math.round(leftNow * 100) / 100) + 'px', 'important');
      }
    }

    // PhET / JavaLab 等固定画布容器
    document.querySelectorAll('.sim-container').forEach(function (el) {
      el.classList.remove('expanded');
      el.style.transition = 'none';
      var cs = window.getComputedStyle(el);
      if (cs.position === 'fixed' || cs.position === 'absolute') {
        el.style.setProperty('top', h + 'px', 'important');
        el.style.setProperty('margin-top', '0px', 'important');
        el.style.setProperty('bottom', '0px', 'important');
        if (cs.height !== 'auto') {
          el.style.setProperty('height', h ? 'calc(100vh - ' + h + 'px)' : '100vh', 'important');
        }
      } else {
        el.style.setProperty('margin-top', '0px', 'important');
        // 原本为 calc(100vh - 56px) 的相对布局容器
        if (el.querySelector('iframe')) {
          el.style.setProperty('height', h ? 'calc(100vh - ' + h + 'px)' : '100vh', 'important');
        }
      }
    });

    // 飞象动画 iframe 容器（原 padding-top:56px 为固定页头让位）
    document.querySelectorAll('.iframe-container').forEach(function (el) {
      el.classList.remove('expanded');
      el.style.transition = 'none';
      el.style.setProperty('margin-top', '0px', 'important');
      el.style.setProperty('padding-top', (h ? 12 : 10) + 'px', 'important');
      var cs = window.getComputedStyle(el);
      if (cs.height !== 'auto' && parseFloat(cs.height) >= window.innerHeight - 90) {
        el.style.setProperty('height', h ? 'calc(100vh - ' + h + 'px)' : '100vh', 'important');
        el.style.setProperty('min-height', '0px', 'important');
      }
    });
    // 少量 fixed 浮动工具面板（top:16px）避开新顶栏
    if (h > 0) {
      document.querySelectorAll('.panel, .drawer, .full-tools, .full-tools2, .full-tools3').forEach(function (el) {
        var cs = window.getComputedStyle(el);
        if (cs.position !== 'fixed' || cs.display === 'none') return;
        var r = el.getBoundingClientRect();
        if (r.height > 0 && r.height < window.innerHeight * 0.95 && r.width < window.innerWidth * 0.85 && r.top < h + 4) {
          el.style.setProperty('top', (h + 12) + 'px', 'important');
        }
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', syncLayout);
  } else {
    syncLayout();
  }
  var resizeRaf = 0;
  window.addEventListener('resize', function () {
    if (resizeRaf) window.cancelAnimationFrame(resizeRaf);
    resizeRaf = window.requestAnimationFrame(function () {
      resizeRaf = 0;
      syncLayout();
    });
  });
  window.addEventListener('load', function () {
    setTimeout(syncLayout, 60);
    setTimeout(syncLayout, 500);
  });
})();
