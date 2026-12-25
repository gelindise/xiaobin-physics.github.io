/* ===========================================================================
 * optics-lab-engine.js — BIN物理虚拟实验平台 · 初中光学专题原创实验共享三维引擎
 * 适用：21 个免费原创初中光学独立实验页（人教八上第四章/第五章，沪科版对应节通用）
 * 依赖顺序：
 *   assets/three-global.min.js → optics-kit.js → optics-models.js → optics-sandbox-models.js
 *   → optics-sandbox-physics.js → optics-ext-kernels.js → optics-models-ext.js → 本文件
 * 设计铁律：
 *   1. 实物级三维外观：直接复用 OpticsKit 材质与 OpticsModelsExt.buildModelFor（与光学沙盒同一套模型）
 *   2. 精确物理内核：直接复用 OpticsSandboxPhysics.traceScene（不手绘假光路、不虚标角度）
 *   3. 每页内置 正例 / 反例 / 重置 三按钮、数据记录表、结论徽章、光屏观察窗、纯净全屏、一键导入沙盒
 *   4. 图标与 Logo 尺寸硬锁死，杜绝任何超大图标；移动端不横向溢出
 * ========================================================================= */
(function () {
  'use strict';

  const DEG = Math.PI / 180;
  let BEAM_Y = 72;

  // ---------------------------------------------------------------------------
  // 公共 CSS（仅在引擎启动时注入一次）
  // ---------------------------------------------------------------------------
  function injectCSS() {
    if (document.getElementById('olEngineCSS')) return;
    const st = document.createElement('style');
    st.id = 'olEngineCSS';
    st.textContent = `
      :root {
        --ol-bg0: #0b111c; --ol-bg1: #121b2b; --ol-panel: rgba(22,32,48,.9);
        --ol-border: rgba(148,176,220,.16); --ol-txt: #e8eef8; --ol-muted: #9fb0c8;
        --ol-cyan: #38bdf8; --ol-amber: #f59e0b; --ol-green: #34d399; --ol-red: #f87171;
      }
      * { box-sizing: border-box; }
      html, body { margin: 0; padding: 0; max-width: 100%; overflow-x: hidden; }
      body {
        background: radial-gradient(1200px 700px at 20% 0%, #172338 0%, var(--ol-bg0) 65%);
        color: var(--ol-txt);
        font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
      }
      .bin-topbar img { max-height: 38px !important; height: 38px !important; width: auto !important; }
      .bin-topbar svg { width: 16px !important; height: 16px !important; }
      a { color: var(--ol-cyan); text-decoration: none; }
      button { font-family: inherit; cursor: pointer; transition: all .16s ease; }
      .ol-page { max-width: 1560px; margin: 0 auto; padding: 14px 18px 42px; }
      .ol-hero { display: flex; align-items: flex-end; justify-content: space-between; gap: 14px; flex-wrap: wrap; margin-bottom: 12px; }
      .ol-eyebrow { font-size: 12px; letter-spacing: 1.5px; color: var(--ol-cyan); font-weight: 700; }
      .ol-hero h1 { margin: 4px 0 6px; font-size: clamp(20px, 2.3vw, 29px); letter-spacing: .4px; }
      .ol-hero-sub { margin: 0; color: var(--ol-muted); font-size: 13.5px; line-height: 1.6; max-width: 900px; }
      .ol-hero-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
      .ol-tag { font-size: 12px; padding: 4px 10px; border-radius: 999px; background: rgba(56,189,248,.12); border: 1px solid rgba(56,189,248,.28); color: #7dd3fc; }
      .ol-btn {
        padding: 7px 12px; border-radius: 9px; font-size: 12.5px; font-weight: 600;
        background: rgba(255,255,255,.075); color: #dbe7f7; border: 1px solid rgba(255,255,255,.12);
        display: inline-flex; align-items: center; gap: 5px; line-height: 1.35; min-height: 34px;
      }
      .ol-btn:hover { background: rgba(255,255,255,.15); }
      .ol-btn.active { background: rgba(56,189,248,.2); border-color: rgba(56,189,248,.55); color: #e0f2fe; }
      .ol-btn.primary { background: rgba(56,189,248,.2); border-color: rgba(56,189,248,.5); color: #e0f2fe; }
      .ol-btn.primary:hover { background: rgba(56,189,248,.32); }
      .ol-btn.pos { background: rgba(52,211,153,.16); border-color: rgba(52,211,153,.45); color: #a7f3d0; }
      .ol-btn.neg { background: rgba(248,113,113,.14); border-color: rgba(248,113,113,.4); color: #fecaca; }
      .ol-btn.reset { background: rgba(255,255,255,.08); }
      .ol-btn.ghost { background: transparent; color: var(--ol-muted); }
      .ol-btn.sm { padding: 5px 9px; font-size: 12px; min-height: 29px; }

      .ol-main-grid { display: grid; grid-template-columns: minmax(0, 1fr) 356px; gap: 14px; align-items: start; }
      .ol-stage-card, .ol-ctrl-card, .ol-card {
        background: var(--ol-panel); border: 1px solid var(--ol-border); border-radius: 16px;
        box-shadow: 0 16px 44px rgba(0,0,0,.32); overflow: hidden;
      }
      .ol-stage-bar {
        display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
        padding: 9px 12px; border-bottom: 1px solid var(--ol-border); background: rgba(13,20,32,.55);
      }
      .ol-bar-group { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
      .ol-stage-wrap { position: relative; width: 100%; height: 560px; background: #131b29; overflow: hidden; }
      .ol-canvas-mount, .ol-canvas-mount canvas.ol-webgl { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
      .ol-canvas-mount canvas.ol-webgl { touch-action: none; }
      .ol-overlay { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 4; }
      .ol-hud {
        position: absolute; left: 12px; top: 12px; z-index: 6; pointer-events: none;
        max-width: min(72%, 560px); display: flex; flex-direction: column; gap: 6px;
      }
      .ol-hud-pill {
        display: inline-block; align-self: flex-start; padding: 6px 11px; border-radius: 10px;
        background: rgba(10,16,26,.78); border: 1px solid rgba(56,189,248,.32); color: #e0f2fe;
        font-size: 12.5px; font-weight: 600; line-height: 1.45; backdrop-filter: blur(6px);
      }
      .ol-hud-pill.warn { border-color: rgba(248,113,113,.45); background: rgba(45,15,20,.8); color: #fecaca; }
      .ol-hud-pill.good { border-color: rgba(52,211,153,.45); background: rgba(10,38,28,.82); color: #bbf7d0; }
      .ol-stage-tip {
        position: absolute; left: 12px; bottom: 10px; z-index: 6; pointer-events: none;
        font-size: 11.5px; color: rgba(219,231,247,.78); background: rgba(10,16,26,.62);
        padding: 4px 9px; border-radius: 8px; max-width: calc(100% - 24px);
      }
      .ol-screen-win {
        position: absolute; right: 12px; top: 12px; z-index: 7; width: 248px;
        background: rgba(13,20,32,.92); border: 1px solid rgba(148,176,220,.28); border-radius: 12px;
        overflow: hidden; box-shadow: 0 10px 28px rgba(0,0,0,.4);
      }
      .ol-sw-head {
        display: flex; align-items: center; justify-content: space-between;
        padding: 6px 10px; font-size: 11.5px; font-weight: 700; color: #dbe7f7; background: rgba(255,255,255,.05);
      }
      .ol-sw-head button { background: none; border: none; color: #9fb0c8; font-size: 15px; padding: 0 2px; }
      .ol-screen-win canvas { width: 100%; height: auto; display: block; background: #101827; border-radius: 8px; }
      .ol-sw-sub { padding: 4px 8px; font-size: 11px; color: #9fb0c8; text-align: center; }
      .ol-fs-exit { display: none; position: absolute; right: 16px; bottom: 16px; z-index: 30; }

      /* 纯净全屏：只保留实验画布、左上精简控制、右上光屏观察窗、右下退出胶囊 */
      body.ol-fullscreen { overflow: hidden !important; }
      body.ol-fullscreen .bin-topbar, body.ol-fullscreen .ol-hero, body.ol-fullscreen .ol-ctrl-card,
      body.ol-fullscreen .ol-inquiry-card, body.ol-fullscreen .ol-notes-grid, body.ol-fullscreen .ol-stage-bar,
      body.ol-fullscreen .ol-quickbar, body.ol-fullscreen .ol-fs-floatbar { display: none !important; }
      body.ol-fullscreen .ol-page { max-width: none; padding: 0; margin: 0; }
      body.ol-fullscreen .ol-main-grid { display: block; }
      body.ol-fullscreen .ol-stage-card { position: fixed; inset: 0; z-index: 99990; border: none; border-radius: 0; }
      body.ol-fullscreen .ol-stage-wrap { height: 100vh !important; height: 100dvh !important; }
      body.ol-fullscreen .ol-fs-exit { display: inline-flex !important; }
      body.ol-fullscreen .ol-fs-quick {
        display: flex !important; position: absolute; left: 12px; bottom: 42px; z-index: 30; gap: 8px; flex-wrap: wrap;
      }
      .ol-fs-quick { display: none; }
      .ol-fs-quick .ol-btn { background: rgba(13,20,32,.88); backdrop-filter: blur(6px); padding: 8px 14px; font-size: 13px; }

      .ol-quickbar {
        display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 10px 12px;
        border-top: 1px solid var(--ol-border); background: rgba(13,20,32,.55);
      }
      .ol-quick-status { font-size: 12.5px; color: #cbd5e1; flex: 1; min-width: 180px; line-height: 1.45; }

      .ol-ctrl-card { padding: 0; }
      .ol-tabs { display: flex; border-bottom: 1px solid var(--ol-border); }
      .ol-tab {
        flex: 1; padding: 11px 8px; text-align: center; font-size: 13px; font-weight: 700;
        background: transparent; color: var(--ol-muted); border: none; border-bottom: 2px solid transparent;
      }
      .ol-tab.active { color: #7dd3fc; border-bottom-color: #38bdf8; background: rgba(56,189,248,.06); }
      .ol-tab-body { padding: 13px 14px 6px; max-height: 560px; overflow-y: auto; }
      .ol-group-title { font-size: 12px; color: #7dd3fc; font-weight: 700; margin: 8px 0 8px; letter-spacing: .5px; }
      .ol-group-title:first-child { margin-top: 0; }
      .ol-field { margin-bottom: 11px; }
      .ol-field-head { display: flex; justify-content: space-between; align-items: center; font-size: 12.5px; color: #dbe7f7; margin-bottom: 5px; }
      .ol-field-head output { color: #7dd3fc; font-weight: 700; font-variant-numeric: tabular-nums; }
      .ol-field input[type=range] { width: 100%; accent-color: #38bdf8; cursor: pointer; height: 24px; }
      .ol-field select, .ol-field input[type=number] {
        width: 100%; padding: 7px 9px; border-radius: 8px; border: 1px solid rgba(148,176,220,.28);
        background: #101929; color: #e8eef8; font-size: 13px; outline: none;
      }
      .ol-check-line { display: flex; align-items: center; gap: 8px; font-size: 13px; color: #dbe7f7; padding: 6px 0; cursor: pointer; }
      .ol-check-line input { width: 16px; height: 16px; accent-color: #38bdf8; cursor: pointer; }
      .ol-btn-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; margin: 6px 0 10px; }
      .ol-btn-grid.three { grid-template-columns: 1fr 1fr 1fr; }
      .ol-btn-grid .ol-btn { justify-content: center; text-align: center; }

      .ol-readings { border-top: 1px solid var(--ol-border); padding: 12px 14px 14px; background: rgba(10,16,26,.32); }
      .ol-readings h4 { margin: 0 0 9px; font-size: 13px; color: #e8eef8; }
      .ol-read-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }
      .ol-read-item {
        background: rgba(255,255,255,.045); border: 1px solid rgba(148,176,220,.12);
        border-radius: 10px; padding: 7px 9px;
      }
      .ol-read-item .k { font-size: 11px; color: var(--ol-muted); margin-bottom: 3px; }
      .ol-read-item .v { font-size: 15px; font-weight: 800; color: #7dd3fc; font-variant-numeric: tabular-nums; word-break: break-word; }
      .ol-read-item.hl { border-color: rgba(52,211,153,.4); background: rgba(52,211,153,.09); }
      .ol-read-item.hl .v { color: #6ee7b7; }
      .ol-reading-note { margin: 9px 0 0; font-size: 12px; color: #b6c5da; line-height: 1.55; }

      .ol-inquiry-card { margin-top: 16px; padding: 15px 18px 17px; }
      .ol-inq-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
      .ol-inq-head h3 { margin: 0; font-size: 16px; }
      .ol-inq-actions { display: flex; gap: 8px; flex-wrap: wrap; }
      .ol-inq-guide { color: var(--ol-muted); font-size: 13px; line-height: 1.6; margin: 8px 0 12px; }
      .ol-table-wrap { width: 100%; overflow-x: auto; border-radius: 10px; border: 1px solid rgba(148,176,220,.14); }
      .ol-table { width: 100%; border-collapse: collapse; font-size: 12.5px; min-width: 600px; }
      .ol-table th { background: rgba(56,189,248,.1); color: #bae6fd; font-weight: 700; padding: 9px 10px; text-align: left; white-space: nowrap; }
      .ol-table td { padding: 8px 10px; border-top: 1px solid rgba(148,176,220,.1); color: #e2e8f0; white-space: nowrap; }
      .ol-table tr:nth-child(even) td { background: rgba(255,255,255,.025); }
      .ol-empty-row td { text-align: center; color: #7c8ba1; padding: 18px 10px !important; }
      .ol-badges { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 13px; }
      .ol-badge {
        flex: 1; min-width: 210px; padding: 11px 13px; border-radius: 12px;
        border: 1px solid rgba(148,176,220,.18); background: rgba(255,255,255,.035); opacity: .58; transition: all .35s ease;
      }
      .ol-badge .b-title { font-size: 13px; font-weight: 800; color: #cbd5e1; }
      .ol-badge .b-desc { font-size: 12px; color: var(--ol-muted); margin-top: 4px; line-height: 1.45; }
      .ol-badge.lit {
        opacity: 1; border-color: rgba(52,211,153,.6); background: linear-gradient(135deg, rgba(52,211,153,.2), rgba(56,189,248,.14));
        box-shadow: 0 0 22px rgba(52,211,153,.2);
      }
      .ol-badge.lit .b-title { color: #6ee7b7; }
      .ol-conclusion {
        margin-top: 12px; padding: 12px 14px; border-radius: 12px; font-size: 13.5px; line-height: 1.7;
        background: rgba(56,189,248,.07); border: 1px solid rgba(56,189,248,.2); color: #e2e8f0;
      }
      .ol-conclusion b { color: #7dd3fc; }

      .ol-notes-grid { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 14px; margin-top: 16px; }
      .ol-card { padding: 15px 17px; }
      .ol-card h4 { margin: 0 0 9px; font-size: 14.5px; color: #7dd3fc; }
      .ol-card p, .ol-card li { font-size: 13px; line-height: 1.72; color: #cbd5e1; }
      .ol-card ul { margin: 6px 0 0; padding-left: 18px; }
      .ol-card b { color: #f8fafc; }
      .ol-link-list { display: flex; flex-direction: column; gap: 8px; }
      .ol-link-item {
        display: block; padding: 8px 10px; border-radius: 9px; background: rgba(255,255,255,.045);
        border: 1px solid rgba(148,176,220,.12); font-size: 12.5px; color: #dbe7f7;
      }
      .ol-link-item:hover { border-color: rgba(56,189,248,.45); background: rgba(56,189,248,.1); }
      .ol-link-item span { color: #7dd3fc; font-weight: 700; margin-right: 4px; }

      .ol-device-row { padding: 9px 0; border-bottom: 1px dashed rgba(148,176,220,.14); }
      .ol-device-row:last-child { border-bottom: none; }
      .ol-device-head { display: flex; align-items: center; justify-content: space-between; font-size: 12.5px; font-weight: 700; color: #dbe7f7; margin-bottom: 5px; }
      .ol-mini-ranges { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      .ol-mini-ranges label { font-size: 11px; color: var(--ol-muted); display: block; }
      .ol-mini-ranges input { width: 100%; accent-color: #38bdf8; }

      @media (max-width: 1180px) {
        .ol-main-grid { grid-template-columns: minmax(0, 1fr) 330px; }
        .ol-notes-grid { grid-template-columns: 1fr 1fr; }
      }
      @media (max-width: 920px) {
        .ol-page { padding: 10px 10px 28px; }
        .ol-main-grid { grid-template-columns: minmax(0, 1fr); }
        .ol-stage-wrap { height: 430px; }
        .ol-tab-body { max-height: none; }
        .ol-notes-grid { grid-template-columns: 1fr; }
        .ol-screen-win { width: 188px; right: 8px; top: 8px; }
        .ol-hud { max-width: calc(100% - 206px); left: 8px; top: 8px; }
        .ol-hud-pill { font-size: 11.5px; padding: 4px 8px; }
        .ol-table { min-width: 560px; }
      }
      @media (max-width: 520px) {
        .ol-stage-wrap { height: 370px; }
        .ol-screen-win { width: 150px; }
        .ol-hud { max-width: calc(100% - 166px); }
        .ol-read-grid { grid-template-columns: 1fr 1fr; }
      }

      /* ===== 2026-12 地毯体检修复：补齐自定义面板类名样式与右栏防重叠布局 ===== */
      .ol-stage { height: clamp(500px, calc(100vh - 218px), 800px) !important; }
      .ol-ctrl-card { display: flex; flex-direction: column; position: sticky; top: 8px; height: calc(clamp(500px, calc(100vh - 218px), 800px) + 50px); max-height: calc(clamp(500px, calc(100vh - 218px), 800px) + 50px); overflow: hidden; }
      .ol-tabs { flex: 0 0 auto; }
      .ol-tab-body { flex: 1 1 auto; min-height: 80px; max-height: none !important; overflow-y: auto !important; overflow-x: hidden; padding-bottom: 14px; scrollbar-width: thin; scrollbar-color: rgba(125,211,252,.45) rgba(15,23,42,.5); }
      .ol-tab-body::-webkit-scrollbar { width: 6px; display: block; }
      .ol-tab-body::-webkit-scrollbar-track { background: rgba(15,23,42,.5); border-radius: 3px; }
      .ol-tab-body::-webkit-scrollbar-thumb { background: rgba(125,211,252,.45); border-radius: 3px; }
      .ol-tab-body::-webkit-scrollbar-thumb:hover { background: rgba(125,211,252,.75); }
      .ol-readings { flex: 0 0 auto; max-height: 34%; overflow-y: auto; margin: 0; padding: 9px 12px 11px; border-top: 1px solid rgba(148,176,220,.18); background: rgba(10,17,28,.55); scrollbar-width: thin; }
      .ol-readings h4 { margin: 0 0 6px; font-size: 12px; }
      .ol-reading-note { font-size: 11.5px; line-height: 1.5; margin: 7px 0 0; }
      .ol-ctl-group { border: 1px solid rgba(148,176,220,.14); background: rgba(255,255,255,.028); border-radius: 12px; padding: 10px 11px 8px; margin-bottom: 10px; }
      .ol-ctl-group-t { font-size: 12px; font-weight: 700; color: #7dd3fc; letter-spacing: .4px; margin: 0 0 8px; display: flex; align-items: center; gap: 6px; }
      .ol-ctl-block { margin: 0 0 11px; }
      .ol-ctl-block:last-child { margin-bottom: 4px; }
      .ol-ctl-label { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; font-size: 12.5px; color: #e2e8f0; margin-bottom: 3px; line-height: 1.35; }
      .ol-ctl-label b { color: #7dd3fc; font-weight: 700; font-variant-numeric: tabular-nums; font-size: 12.5px; white-space: nowrap; }
      .ol-ctl-tip { font-size: 11px; color: #94a3b8; line-height: 1.45; margin-top: 2px; }
      #olCustomPanel input[type=range][data-bind], #olCustomPanel input[type=range] { width: 100% !important; display: block; accent-color: #38bdf8; height: 22px; margin: 0; cursor: pointer; }
      #olCustomPanel select[data-bind] { width: 100%; padding: 7px 10px; background: #182438; color: #e2e8f0; border: 1px solid rgba(148,176,220,.24); border-radius: 8px; font-size: 12.5px; outline: none; }
      .ol-ctl-check { display: flex !important; align-items: center; gap: 8px; font-size: 12.5px; color: #dbe7f7; margin: 6px 0 !important; cursor: pointer; line-height: 1.4; }
      .ol-ctl-check input[type=checkbox] { width: 15px; height: 15px; accent-color: #38bdf8; margin: 0; flex: 0 0 auto; }
      .ol-ctl-btns, #olCustomPanel .ol-btn-grid, #olCustomPanel .ol-ctl-btns { display: grid !important; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin: 6px 0 10px; }
      .ol-ctl-btns.cols3, #olCustomPanel .ol-ctl-btns.cols3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .ol-ctl-btns.cols1, #olCustomPanel .ol-ctl-btns.cols1 { grid-template-columns: minmax(0, 1fr); }
      .ol-ctl-btns .ol-btn, #olCustomPanel .ol-btn-grid .ol-btn { justify-content: center; text-align: center; white-space: normal; padding: 6px 6px; font-size: 12px; min-height: 32px; }
      .ol-quiz { border: 1px solid rgba(52,211,153,.3); background: rgba(16,185,129,.08); border-radius: 10px; padding: 9px 10px; margin: 4px 0 10px; font-size: 12px; line-height: 1.5; }
      .ol-quiz-q { color: #d1fae5; font-weight: 600; margin-bottom: 7px; }
      .ol-quiz-opts { display: grid; grid-template-columns: 1fr 1fr; gap: 5px; }
      .ol-quiz-fb { margin-top: 7px; font-size: 11.5px; color: #fde68a; line-height: 1.45; min-height: 16px; }
      @media (max-width: 980px) {
        .ol-ctrl-card { position: static; max-height: none; overflow: visible; }
        .ol-tab-body { max-height: none !important; overflow: visible !important; }
        .ol-readings { max-height: none; }
        .ol-stage { height: 430px !important; }
      }
    `;
    document.head.appendChild(st);
  }

  // ---------------------------------------------------------------------------
  // 数学小工具（Node 兼容测试通过）
  // ---------------------------------------------------------------------------
  const Mth = {
    clamp(v, a, b) { return Math.max(a, Math.min(b, v)); },
    deg2rad(d) { return d * DEG; },
    rad2deg(r) { return r / DEG; },
    // 薄透镜成像：f 带符号（凹透镜为负），u 实物距正；返回 { v, m, real, inverted, sameSizeLabel }
    lensImage(u, f) {
      if (Math.abs(u) < 1e-6) return { v: Infinity, m: Infinity };
      const denom = (1 / f - 1 / u);
      if (Math.abs(denom) < 1e-6) return { v: Infinity, m: Infinity };
      const v = 1 / denom;
      const m = -v / u;
      return { v, m };
    },
    // 折射角：n1*sin(i1)=n2*sin(i2)，返回 null 表示发生全反射
    snellDeg(iDeg, n1, n2) {
      const s = (n1 * Math.sin(iDeg * DEG)) / n2;
      if (Math.abs(s) > 1) return null;
      return Math.asin(s) / DEG;
    },
    criticalDeg(n1, n2) {
      if (n1 <= n2) return null;
      return Math.asin(n2 / n1) / DEG;
    },
    // 波长(nm) → 近似光谱 RGB hex（用于读数与图例）
    lambdaHex(lam) {
      if (lam >= 640) return '#ef4444';
      if (lam >= 595) return '#f97316';
      if (lam >= 568) return '#facc15';
      if (lam >= 500) return '#22c55e';
      if (lam >= 485) return '#06b6d4';
      if (lam >= 450) return '#3b82f6';
      return '#8b5cf6';
    }
  };

  // ---------------------------------------------------------------------------
  // 主入口：OpticsLab.start(config)
  // config 字段说明：
  //  id, title, defaultView ('iso'|'top'|'front'|'side')
  //  state: 初始状态对象（深拷贝）
  //  buildItems(state): 返回器材实例数组（type 来自沙盒 35 底层类型；可带 custom:true 的道具描述或忽略）
  //  compute(state, trace, api): 返回 { readings:[{k,v,hl}], note, row:[...], statusText, statusTone }
  //  tableColumns: [...]
  //  badges: [{ id, title, desc, check(rows, api) }]（可选；若提供 testCount:3 自动按记录行数点亮）
  //  conclusion: HTML 字符串（或 function(rows, api) 返回 HTML）
  //  positive(api) / negative(api) / onReset(state): 可返回 { patch:{...}, view:'top'|'iso'|..., message:'...' }
  //  drawOverlay(ctx, api): 专属 2D 标注钩子（世界坐标用 api.w2s(x,y,z)）
  //  buildExtra3D(extraGroup, state, api): 专属非标准器材三维道具钩子（如玻璃杯水、铅笔、水透镜外壳）
  //  animate(state, trace, api, tSec, dtSec): 每帧自定义动画（如游鱼摆动、液面波）
  //  onMount(api): 绑定自定义交互
  //  tableSeed: 可选，点「载入示范数据」时调 api.record() 的预设序列 [{patch, view}]
  // ---------------------------------------------------------------------------
  function start(cfg) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => start(cfg), { once: true });
      return null;
    }
    if (cfg && cfg.beamY && Number.isFinite(cfg.beamY)) BEAM_Y = cfg.beamY;
    if (typeof THREE === 'undefined' || !window.OpticsKit || !window.OpticsSandboxPhysics || !window.OpticsModelsExt) {
      console.error('[OpticsLab] 缺少依赖脚本（Three / OpticsKit / Physics / ModelsExt）');
      return null;
    }
    injectCSS();

    const K = window.OpticsKit;
    const P = window.OpticsSandboxPhysics;
    const EK = window.OpticsExtKernels || {};
    const ME = window.OpticsModelsExt;
    const M = K.createMaterials(K.makeStudioEnv ? null : undefined);

    // --- 准备 DOM 结构（若页面已提供 .ol-stage-wrap 等标准容器则复用，否则自动构建） ---
    ensureDomSkeleton(cfg);

    const mountEl = document.getElementById('olCanvasMount');
    const overlay = document.getElementById('olOverlayCanvas');
    const octx = overlay.getContext('2d');
    const wrapEl = document.getElementById('olStageWrap');
    const hudPill = document.getElementById('olHudPill');
    const stageTip = document.getElementById('olStageTip');

    // --- Three.js 渲染器与场景（完全沿用沙盒旗舰参数） ---
    const canvas = document.createElement('canvas');
    canvas.className = 'ol-webgl';
    mountEl.appendChild(canvas);
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = false;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#131b29');
    scene.fog = new THREE.Fog('#131b29', 4500, 13500);

    let envMetal = null, envGlass = null;
    try {
      envMetal = K.makeStudioEnv(renderer, 'metal');
      envGlass = K.makeStudioEnv(renderer, 'glass');
    } catch (e) { /* 环境贴图失败时仍可渲染 */ }
    const mats = K.createMaterials(envMetal);
    mats.lensGlass = mats.lensGlass || mats.glass;
    if (envMetal) scene.environment = envMetal;

    // 灯光（与沙盒一致，突出金属拉丝与玻璃质感）
    const hemi = new THREE.HemisphereLight('#dbeafe', '#1e293b', 1.05);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight('#ffffff', 2.1);
    keyLight.position.set(-420, 900, 620);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight('#93c5fd', 1.35);
    rimLight.position.set(680, 520, -560);
    scene.add(rimLight);
    const fillLight = new THREE.PointLight('#fde68a', 0.6, 2600);
    fillLight.position.set(0, 480, 520);
    scene.add(fillLight);

    // 深色实验台大桌面（顶面 y=0）与细腻噪点
    const deskTexCanvas = K.makeCanvas(1024, 1024);
    (function drawDeskTex() {
      const ctx = deskTexCanvas.getContext('2d');
      ctx.fillStyle = '#1d2634';
      ctx.fillRect(0, 0, 1024, 1024);
      for (let i = 0; i < 9000; i++) {
        const x = (i * 7919) % 1024, y = (i * 104729) % 1024;
        ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.012)' : 'rgba(0,0,0,0.02)';
        ctx.fillRect(x, y, 2, 2);
      }
    })();
    const deskTex = K.canvasTex(deskTexCanvas, true);
    deskTex.wrapS = deskTex.wrapT = THREE.RepeatWrapping;
    deskTex.repeat.set(3, 2);
    const deskMat = new THREE.MeshStandardMaterial({ color: '#5b6678', map: deskTex, roughness: 0.88, metalness: 0.06 });
    K.mesh(K.rboxGeo(6000, 40, 4800, 18, 6), deskMat, 0, -20, 0, scene);
    K.mesh(K.rboxGeo(6012, 8, 4812, 8, 4), mats.satinNickel || mats.brightAlu || deskMat, 0, -33, 0, scene);

    const faintGrid = (function buildFaintGrid() {
      const pts = [];
      for (let x = -2600; x <= 2600; x += 50) pts.push(x, 0.06, -2000, x, 0.06, 2000);
      for (let z = -2000; z <= 2000; z += 50) pts.push(-2600, 0.06, z, 2600, 0.06, z);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      const m = new THREE.LineBasicMaterial({ color: '#dbeafe', transparent: true, opacity: 0.13, depthWrite: false });
      const seg = new THREE.LineSegments(g, m);
      scene.add(seg);
      return seg;
    })();

    const camera = new THREE.PerspectiveCamera(38, 1, 2, 12000);
    const rig = new K.CameraRig(camera, canvas, { tx: 0, ty: 45, tz: 0, r: 1350, phi: 0.95, theta: -0.38, minR: 90, maxR: 6500 });
    rig.maxPhi = Math.PI * 0.492;

    // --- 光束渲染池：与光学沙盒逐字一致的 ShaderMaterial 柔光带 + 亮芯线 + 三维发光管 + 落点光斑 ---
    const MAX_BSEG = 7000;
    const bPos = new Float32Array(MAX_BSEG * 6 * 3);
    const bCol = new Float32Array(MAX_BSEG * 6 * 3);
    const bAlpha = new Float32Array(MAX_BSEG * 6);
    const bAcross = new Float32Array(MAX_BSEG * 6);
    const bFade = new Float32Array(MAX_BSEG * 6);
    const beamGeo = new THREE.BufferGeometry();
    beamGeo.setAttribute('position', new THREE.BufferAttribute(bPos, 3).setUsage(THREE.DynamicDrawUsage));
    beamGeo.setAttribute('aColor', new THREE.BufferAttribute(bCol, 3).setUsage(THREE.DynamicDrawUsage));
    beamGeo.setAttribute('aAlpha', new THREE.BufferAttribute(bAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    beamGeo.setAttribute('aAcross', new THREE.BufferAttribute(bAcross, 1).setUsage(THREE.DynamicDrawUsage));
    beamGeo.setAttribute('aEndFade', new THREE.BufferAttribute(bFade, 1).setUsage(THREE.DynamicDrawUsage));

    const beamMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.NormalBlending, side: THREE.DoubleSide,
      vertexShader: [
        'attribute vec3 aColor;',
        'attribute float aAlpha;',
        'attribute float aAcross;',
        'attribute float aEndFade;',
        'varying vec3 vColor; varying float vAlpha; varying float vAcross; varying float vEndFade;',
        'void main(){',
        '  vColor = aColor; vAlpha = aAlpha; vAcross = aAcross; vEndFade = aEndFade;',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}'
      ].join('\n'),
      fragmentShader: [
        'varying vec3 vColor; varying float vAlpha; varying float vAcross; varying float vEndFade;',
        'void main(){',
        '  float d = abs(vAcross - 0.5) * 2.0;',
        '  float core = exp(-d * d * 16.0);',
        '  float halo = exp(-d * d * 3.2) * 0.45;',
        '  float a = clamp((core * 0.92 + halo * 0.42) * vAlpha * vEndFade, 0.0, 0.96);',
        '  vec3 col = mix(vColor, vec3(1.0), core * 0.14);',
        '  gl_FragColor = vec4(col, a);',
        '}'
      ].join('\n')
    });
    const beamGroup = new THREE.Group();
    scene.add(beamGroup);
    const beamMesh = new THREE.Mesh(beamGeo, beamMat);
    beamMesh.frustumCulled = false;
    beamMesh.renderOrder = 12;
    beamGroup.add(beamMesh);

    const cPos = new Float32Array(MAX_BSEG * 2 * 3);
    const cCol = new Float32Array(MAX_BSEG * 2 * 3);
    const coreGeo = new THREE.BufferGeometry();
    coreGeo.setAttribute('position', new THREE.BufferAttribute(cPos, 3).setUsage(THREE.DynamicDrawUsage));
    coreGeo.setAttribute('color', new THREE.BufferAttribute(cCol, 3).setUsage(THREE.DynamicDrawUsage));
    coreGeo.setDrawRange(0, 0);
    const coreMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.92, blending: THREE.NormalBlending, depthWrite: false });
    const beamCoreLines = new THREE.LineSegments(coreGeo, coreMat);
    beamCoreLines.frustumCulled = false;
    beamCoreLines.renderOrder = 13;
    beamGroup.add(beamCoreLines);

    const _colorCache = {};
    function hexRgb(hex) {
      if (!_colorCache[hex]) {
        const c = new THREE.Color(hex || '#ff2a1a');
        _colorCache[hex] = { r: c.r, g: c.g, b: c.b };
      }
      return _colorCache[hex];
    }

    const SPOT_MAX = 700;
    const spotPositions = new Float32Array(SPOT_MAX * 3);
    const spotColors = new Float32Array(SPOT_MAX * 3);
    const spotGeo = new THREE.BufferGeometry();
    spotGeo.setAttribute('position', new THREE.BufferAttribute(spotPositions, 3).setUsage(THREE.DynamicDrawUsage));
    spotGeo.setAttribute('color', new THREE.BufferAttribute(spotColors, 3).setUsage(THREE.DynamicDrawUsage));
    spotGeo.setDrawRange(0, 0);
    const spotMat = new THREE.PointsMaterial({ size: 13, sizeAttenuation: false, map: K.glowTex('spot'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true });
    const spotPoints = new THREE.Points(spotGeo, spotMat);
    spotPoints.frustumCulled = false;
    spotPoints.renderOrder = 20;
    scene.add(spotPoints);

    const TUBE_MAX = 3000;
    const tubeGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
    tubeGeo.translate(0, 0.5, 0);
    tubeGeo.rotateZ(-Math.PI / 2);
    const tubeMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.72, blending: THREE.NormalBlending, depthWrite: false, toneMapped: false });
    const tubeMesh = new THREE.InstancedMesh(tubeGeo, tubeMat, TUBE_MAX);
    tubeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    tubeMesh.frustumCulled = false;
    tubeMesh.count = 0;
    tubeMesh.renderOrder = 9;
    scene.add(tubeMesh);
    tubeMesh.setColorAt(0, new THREE.Color('#ffffff'));
    tubeMesh.count = 0;

    const whiteTubeMat = new THREE.MeshBasicMaterial({ color: '#fffdf4', transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false });
    const whiteTubeMesh = new THREE.InstancedMesh(tubeGeo, whiteTubeMat, 600);
    whiteTubeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    whiteTubeMesh.frustumCulled = false;
    whiteTubeMesh.count = 0;
    whiteTubeMesh.renderOrder = 14;
    scene.add(whiteTubeMesh);

    const glowTubeMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.19, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const glowTubeMesh = new THREE.InstancedMesh(tubeGeo, glowTubeMat, TUBE_MAX);
    glowTubeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    glowTubeMesh.frustumCulled = false; glowTubeMesh.count = 0; glowTubeMesh.renderOrder = 8;
    scene.add(glowTubeMesh);
    glowTubeMesh.setColorAt(0, new THREE.Color('#ffffff'));

    const _tubeDummy = new THREE.Object3D();
    const _tubeXAxis = new THREE.Vector3(1, 0, 0);
    const _tubeDir = new THREE.Vector3();
    const _tubeCol = new THREE.Color();
    let _spot3DState = null;

    function writeTubeSeg(pool, idx, ax, ay, az, bx, by, bz, rad, hex, gain) {
      const cap = pool === whiteTubeMesh ? 600 : TUBE_MAX;
      if (idx >= cap) return idx;
      const dx = bx - ax, dy = by - ay, dz = bz - az;
      const len = Math.hypot(dx, dy, dz);
      if (len < 0.2) return idx;
      _tubeDir.set(dx / len, dy / len, dz / len);
      _tubeDummy.position.set(ax, ay, az);
      _tubeDummy.quaternion.setFromUnitVectors(_tubeXAxis, _tubeDir);
      _tubeDummy.scale.set(len, rad, rad);
      _tubeDummy.updateMatrix();
      pool.setMatrixAt(idx, _tubeDummy.matrix);
      if (pool !== whiteTubeMesh) {
        _tubeCol.set(hex || '#ff2a1a');
        const g = gain != null ? gain : 1.0;
        _tubeCol.r *= g; _tubeCol.g *= g; _tubeCol.b *= g;
        pool.setColorAt(idx, _tubeCol);
      }
      return idx + 1;
    }

    let _coreLineCount = 0;
    function writeBeamSegment(segIdx, ax, az, bx, bz, hw, rgb, inten, fadeA, fadeB, ribbonScale, lineScale, yOff) {
      if (segIdx >= MAX_BSEG) return;
      const dx = bx - ax, dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.02) return;
      const px = (-dz / len) * hw, pz = (dx / len) * hw;
      const y = BEAM_Y + (yOff || 0);
      const verts = [
        [ax - px, az - pz, 0, fadeA], [bx - px, bz - pz, 0, fadeB], [bx + px, bz + pz, 1, fadeB],
        [ax - px, az - pz, 0, fadeA], [bx + px, bz + pz, 1, fadeB], [ax + px, az + pz, 1, fadeA]
      ];
      const alphaBase = Mth.clamp(Math.pow(Math.max(0.0005, inten), 0.78) * (ribbonScale || 0.85), 0.012, 1.0);
      for (let k = 0; k < 6; k++) {
        const vi = segIdx * 6 + k;
        bPos[vi * 3] = verts[k][0]; bPos[vi * 3 + 1] = y; bPos[vi * 3 + 2] = verts[k][1];
        bCol[vi * 3] = rgb.r; bCol[vi * 3 + 1] = rgb.g; bCol[vi * 3 + 2] = rgb.b;
        bAlpha[vi] = alphaBase;
        bAcross[vi] = verts[k][2];
        bFade[vi] = verts[k][3];
      }
      if (inten >= 0.14 && lineScale !== 0) {
        const li = _coreLineCount++;
        cPos[li * 6] = ax; cPos[li * 6 + 1] = y; cPos[li * 6 + 2] = az;
        cPos[li * 6 + 3] = bx; cPos[li * 6 + 4] = y; cPos[li * 6 + 5] = bz;
        const ca = Mth.clamp((lineScale != null ? lineScale : 0.9) * 0.85, 0.4, 1.0);
        cCol[li * 6] = rgb.r * ca; cCol[li * 6 + 1] = rgb.g * ca; cCol[li * 6 + 2] = rgb.b * ca;
        cCol[li * 6 + 3] = rgb.r * ca * (0.35 + 0.65 * fadeB); cCol[li * 6 + 4] = rgb.g * ca * (0.35 + 0.65 * fadeB); cCol[li * 6 + 5] = rgb.b * ca * (0.35 + 0.65 * fadeB);
      }
    }

    // --- 引擎运行状态 ---
    const state = deepMerge(clone(cfg.state || {}), {});
    const initialSnapshot = clone(cfg.state || {});
    const instances = new Map();
    const extraGroup = new THREE.Group();
    scene.add(extraGroup);

    const labState = {
      showAngles: true,
      showNormals: true,
      showFocalMarks: true,
      showInvisible: false,
      showScreenWin: false,
      darkRoom: false,
      timeScale: 3.0,
      lastTrace: null,
      lastCompute: null,
      rows: [],
      litBadges: new Set(),
      lastAction: 'default',
      statusText: cfg.defaultTip || '拖动画面可旋转视角，滚轮缩放；右侧面板调节器材参数，或点击下方「正例演示 / 反例辨析」观察对比。',
      statusTone: '',
      dirty: true,
      thermoDirty: true
    };

    // 参数化器材构建器：把 state 中的参数映射为 items 数组，并保留温度计热惯性 _temp
    function syncItemsFromBuilder(forceTempReset) {
      if (typeof cfg.buildItems !== 'function') return;
      const prevItems = Array.isArray(state.items) ? state.items : [];
      const prevById = {};
      prevItems.forEach(o => { if (o && o.id) prevById[o.id] = o; });
      const tempMap = {};
      prevItems.forEach(o => {
        if (o && (o.type === 'thermoDigital' || o.type === 'thermoRed') && o._temp != null) {
          tempMap[o.irRole || o.id || o.type] = o._temp;
        }
      });
      const arr = cfg.buildItems(state, api);
      if (Array.isArray(arr)) {
        arr.forEach(o => {
          if (o && (o.type === 'thermoDigital' || o.type === 'thermoRed')) {
            const k = o.irRole || o.id || o.type;
            const reset = forceTempReset || labState._resetTempOnNext;
            if (!reset && tempMap[k] != null) { o._temp = tempMap[k]; o.tempC = tempMap[k]; }
            else if (o._temp == null) { o._temp = (o.tempC != null ? o.tempC : 22.0); }
          }
        });
        arr.forEach(o => {
          if (!o || !o.id) return;
          const prev = prevById[o.id];
          if (!forceTempReset && prev && prev._userMoved) {
            o.x = prev.x; o.z = prev.z; o.angle = prev.angle;
            o._userMoved = true;
          } else if (forceTempReset) {
            delete o._userMoved;
          }
        });
        state.items = arr;
      }
    }

    function disposeObject3D(root) {
      root.traverse(obj => {
        if (obj.geometry) {
          try { obj.geometry.dispose(); } catch (e) {}
        }
      });
    }

    function structKeyOf(it) {
      if (it.modelKey) return it.type + '|' + it.modelKey;
      return [
        it.type, it.lensStyle || '', it.lensKind || '', it.concave ? 1 : 0,
        it.aperture || '', it.wMm || '', it.hMm || '', it.big ? 1 : 0, it.face || '', it.Rmm || '',
        it.mode || '', it.pigment || '', it.glasses || '', it.tintTea ? 1 : 0, it.shape || '', it.kind || '', it.isWaterLens ? 'wl' : ''
      ].join('|');
    }

    function syncModels() {
      const items = state.items || [];
      const alive = new Set();
      for (const it of items) {
        if (it.customOnly || it.noModel) continue;
        alive.add(it.id);
        const sk = structKeyOf(it);
        let entry = instances.get(it.id);
        if (entry && entry.sk !== sk) {
          scene.remove(entry.api.group);
          disposeObject3D(entry.api.group);
          instances.delete(it.id);
          entry = null;
        }
        if (!entry) {
          const built = ME.buildModelFor(mats, it, BEAM_Y);
          built.group.position.set(it.x || 0, it.yOff || 0, it.z || 0);
          built.group.rotation.y = (it.angle || 0) * DEG;
          scene.add(built.group);
          entry = { api: built, sk, it };
          instances.set(it.id, entry);
        }
        entry.it = it;
        // 合并属性让 update 能读到新值，但保留内部私有状态（如 _temp）
        entry.api.group.position.set(it.x || 0, it.yOff || 0, it.z || 0);
        entry.api.group.rotation.y = (it.angle || 0) * DEG;
        entry.api.group.visible = it.hidden !== true;
        if (entry.api.update) entry.api.update(it, perfNowSec());
      }
      for (const [id, entry] of instances.entries()) {
        if (!alive.has(id)) {
          scene.remove(entry.api.group);
          disposeObject3D(entry.api.group);
          instances.delete(id);
        }
      }
    }

    function rebuildExtra3D() {
      while (extraGroup.children.length) {
        const ch = extraGroup.children.pop();
        extraGroup.remove(ch);
        disposeObject3D(ch);
      }
      if (typeof cfg.buildExtra3D === 'function') {
        cfg.buildExtra3D(extraGroup, state, api);
      }
    }

    function rebuildBeams(trace) {
      if (!trace) return;
      const itemsY = {};
      (state.items || []).forEach(it => { itemsY[it.id] = it.beamYOff || 0; });

      let segCount = 0;
      _coreLineCount = 0;
      let tubeN = 0, wTubeN = 0, glowN = 0;
      const mainTubeOn = cfg.mainBeamsTube !== false;

      for (const p of trace.paths) {
        const tag = p.kindTag || '';
        const isTorch = tag === 'torchSpot' || tag === 'flashBeam' || tag.indexOf('torch') === 0;
        const isAux = tag.indexOf('fFan') === 0 || tag.indexOf('fCone') === 0 || tag.indexOf('candle') === 0 || isTorch || tag.indexOf('omni') >= 0 || tag.indexOf('Omni') >= 0 || tag.indexOf('Scatter') >= 0 || tag.indexOf('torch') >= 0;
        const drawMainTube = !p.is3D && !p.invisible && !isAux && mainTubeOn;
        if (!p.is3D && !p.invisible && !drawMainTube) continue;
        if (p.invisible && !labState.showInvisible) continue;
        let rad = 1.05, gain = 1.0;
        if (p.is3D && tag.indexOf('eye') >= 0) { rad = (p.radiusMm || 0.8); gain = 0.95; }
        else if (p.is3D) { rad = p.tubeRad || 1.45; gain = 1.05; }
        else if (drawMainTube) { rad = p.tubeRad || 1.5; gain = 1.06; }
        else if (p.invisible) { rad = 0.9; gain = 0.5; }
        const itemsY0 = p.sourceId && itemsY[p.sourceId] ? itemsY[p.sourceId] : 0;
        for (let i = 0; i < p.pts.length - 1; i++) {
          const a = p.pts[i], b = p.pts[i + 1];
          const ay = (a.y != null ? a.y : BEAM_Y) + (!p.is3D ? itemsY0 : 0), by = (b.y != null ? b.y : BEAM_Y) + (!p.is3D ? itemsY0 : 0);
          const inten = p.segIntens && p.segIntens[i] != null ? p.segIntens[i] : (p.intensity != null ? p.intensity : 1);
          const g = gain * Mth.clamp(0.35 + Math.sqrt(Math.max(0, inten)) * 0.85, 0.25, 1.35);
          tubeN = writeTubeSeg(tubeMesh, tubeN, a.x, ay, a.z, b.x, by, b.z, rad, p.colorHex || '#ff2a1a', g);
          if (drawMainTube || (p.is3D && !isAux && p.softGlow !== false)) {
            glowN = writeTubeSeg(glowTubeMesh, glowN, a.x, ay, a.z, b.x, by, b.z, rad * 3.1, p.colorHex || '#ff2a1a', 0.7);
          }
        }
      }

      if (ME.groupBeamSegments) {
        const grouped = ME.groupBeamSegments(trace.paths, { beamY: BEAM_Y, showInvisible: labState.showInvisible });
        for (const s of grouped) {
          if (s.mergedWhite) wTubeN = writeTubeSeg(whiteTubeMesh, wTubeN, s.ax, s.ay, s.az, s.bx, s.by, s.bz, 1.15, '#fffdf4', 1);
        }
      }

      tubeMesh.count = tubeN;
      tubeMesh.instanceMatrix.needsUpdate = true;
      if (tubeMesh.instanceColor) tubeMesh.instanceColor.needsUpdate = true;
      glowTubeMesh.count = glowN;
      glowTubeMesh.instanceMatrix.needsUpdate = true;
      if (glowTubeMesh.instanceColor) glowTubeMesh.instanceColor.needsUpdate = true;
      whiteTubeMesh.count = wTubeN;
      whiteTubeMesh.instanceMatrix.needsUpdate = true;

      for (const p of trace.paths) {
        const tag0 = p.kindTag || '';
        if (p.is3D || (p.invisible && !labState.showInvisible)) continue;
        if (!p.invisible && (tag0 === 'torchSpot' || tag0 === 'flashBeam' || tag0.indexOf('torch') === 0)) continue;
        const rgb = hexRgb(p.colorHex || '#ff2a1a');
        const isFCone = tag0.indexOf('fCone') === 0;
        const isFFan = tag0.indexOf('fFan') === 0;
        // 小孔成像场景：fFan 是灯箱辅助扇面泛光且不受小孔遮挡，直接不画，只保留真实穿过小孔的 pinholeRay 光路
        if (isFFan && (state.items || []).some(o => o && o.type === 'pinhole')) continue;        const isCOmni = tag0.indexOf('candleOmni') === 0;
        const isCCone = tag0.indexOf('candleCone') === 0;
        let hw = 1.65, rScale = 0.78, lScale = 0.85;
        if (p.invisible) { hw = 1.0; rScale = 0.35; lScale = 0.35; }
        else if (isFCone) { hw = 0.95; rScale = 0.42; lScale = 0.62; }
        else if (isFFan) { hw = 1.0; rScale = 0.36; lScale = 0.5; }
        else if (isCOmni) { hw = 1.15; rScale = 0.15; lScale = 0; }
        else if (isCCone) { hw = 0.9; rScale = 0.34; lScale = 0.42; }
        const yOff = p.sourceId && itemsY[p.sourceId] ? itemsY[p.sourceId] : 0;
        for (let i = 0; i < p.pts.length - 1; i++) {
          if (segCount >= MAX_BSEG - 2) break;
          const a = p.pts[i], b = p.pts[i + 1];
          const inten = p.segIntens && p.segIntens[i] != null ? p.segIntens[i] : (p.intensity != null ? p.intensity : 1);
          const isLast = (i === p.pts.length - 2);
          const freeEnd = isLast && p.segSurface && !p.segSurface[i] && !p.invisible;
          if (freeEnd) {
            const dx = b.x - a.x, dz = b.z - a.z;
            const len = Math.hypot(dx, dz) || 1;
            if (isCOmni) {
              const s1 = Math.min(1, 230 / len), s2 = Math.min(1, 330 / len);
              if (s2 > 0.01) {
                writeBeamSegment(segCount++, a.x, a.z, a.x + dx * s1, a.z + dz * s1, hw, rgb, inten, 1.0, 1.0, rScale, lScale, yOff);
                if (s2 > s1) writeBeamSegment(segCount++, a.x + dx * s1, a.z + dz * s1, a.x + dx * s2, a.z + dz * s2, hw, rgb, inten, 1.0, 0.0, rScale, lScale, yOff);
              }
            } else {
              const fadeLen = Math.min(len * 0.85, 230);
              const cutFrac = (len - fadeLen) / len;
              const mx = a.x + dx * cutFrac, mz = a.z + dz * cutFrac;
              writeBeamSegment(segCount++, a.x, a.z, mx, mz, hw, rgb, inten, 1.0, 1.0, rScale, lScale, yOff);
              writeBeamSegment(segCount++, mx, mz, b.x, b.z, hw, rgb, inten, 1.0, 0.0, rScale, lScale, yOff);
            }
          } else {
            writeBeamSegment(segCount++, a.x, a.z, b.x, b.z, hw, rgb, inten, 1.0, 1.0, rScale, lScale, yOff);
          }
        }
      }

      beamGeo.setDrawRange(0, segCount * 6);
      beamGeo.attributes.position.needsUpdate = true;
      beamGeo.attributes.aColor.needsUpdate = true;
      beamGeo.attributes.aAlpha.needsUpdate = true;
      beamGeo.attributes.aAcross.needsUpdate = true;
      beamGeo.attributes.aEndFade.needsUpdate = true;
      coreGeo.setDrawRange(0, _coreLineCount * 2);
      coreGeo.attributes.position.needsUpdate = true;
      coreGeo.attributes.color.needsUpdate = true;

      let sc = 0;
      for (const s of (trace.spotHits || [])) {
        if (sc >= SPOT_MAX) break;
        spotPositions[sc * 3] = s.x; spotPositions[sc * 3 + 1] = (s.y != null ? s.y : BEAM_Y); spotPositions[sc * 3 + 2] = s.z;
        const rgb = hexRgb(s.colorHex);
        const k = Mth.clamp(Math.sqrt(Math.max(0, s.intensity || 0.5)) * 1.4, 0.12, 1.5);
        spotColors[sc * 3] = rgb.r * k; spotColors[sc * 3 + 1] = rgb.g * k; spotColors[sc * 3 + 2] = rgb.b * k;
        sc++;
      }
      spotGeo.setDrawRange(0, sc);
      spotGeo.attributes.position.needsUpdate = true;
      spotGeo.attributes.color.needsUpdate = true;

      for (const it of (state.items || [])) {
        if (it.type !== 'screen' && it.type !== 'deskScreen') continue;
        const entry = instances.get(it.id);
        if (!entry || !entry.api.renderHits) continue;
        const hits = (trace.screenHits[it.id] || []).slice().sort((a, b) => (b.intensity || 0) - (a.intensity || 0));
        entry.api.renderHits(hits, true);
      }
      if (ME.drawSpotHits) _spot3DState = ME.drawSpotHits(scene, trace.spotHits || [], _spot3DState);
    }

    // 光屏 2D 观察窗：直接把 trace.screenHits 画到右侧/右上角的观察窗 canvas
    function drawScreenWindow() {
      const win = document.getElementById('olScreenWin');
      if (!win) return;
      win.style.display = labState.showScreenWin ? '' : 'none';
      if (!labState.showScreenWin) return;
      const scr = (state.items || []).find(i => (i.type === 'screen' || i.type === 'deskScreen') && i.screenView !== false);
      const swCanvas = document.getElementById('olSwCanvas');
      const swSub = document.getElementById('olSwSub');
      if (!swCanvas) return;
      const ctx = swCanvas.getContext('2d');
      const W = swCanvas.width, H = swCanvas.height;
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#101827';
      ctx.fillRect(0, 0, W, H);
      if (typeof cfg.screenViewRenderer === 'function' || labState._forceCustomSW) {
        if (typeof cfg.screenViewRenderer === 'function') {
          try {
            ctx.save();
            cfg.screenViewRenderer(ctx, api, W, H, labState.lastTrace || {}, scr, (t, c) => { if (swSub) swSub.textContent = t; if (c) ctx.fillStyle = c; });
            ctx.restore();
          } catch (e) { console.warn('[optics-lab] screenViewRenderer error', e); }
          return;
        }
      }
      if (!scr) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '14px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('当前实验由实物表面/眼球直接承接现象', W / 2, H / 2);
        if (swSub) swSub.textContent = '三维画面直接观察';
        return;
      }
      const wMm = scr.wMm || (scr.big ? 200 : 100), hMm = scr.hMm || (scr.big ? 132 : 100);
      const pad = 18;
      const scale = Math.min((W - pad * 2) / wMm, (H - pad * 2 - 14) / hMm);
      const cx = W / 2, cy = (H - 14) / 2;
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1;
      ctx.strokeRect(cx - wMm * scale / 2, cy - hMm * scale / 2, wMm * scale, hMm * scale);

      const hits = (labState.lastTrace && labState.lastTrace.screenHits && labState.lastTrace.screenHits[scr.id]) || [];
      const visibleHits = hits.filter(h => !h.invisible);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      // 光斑（彩虹由 renderHits 在三维屏画连续带；观察窗画彩色光斑叠加自然形成彩虹带）
      for (const h of visibleHits) {
        // 正对光屏正面（局部 +X 法线）观察时，局部 +Z 在观察者左手侧（画面左方），与三维屏 renderHits 一致
        const px = cx - (h.localZ || 0) * scale;
        const py = cy - (h.localY || 0) * scale;
        const col = h.colorHex || '#ff3b30';
        const baseR = h.kindTag === 'pinholeSpot' ? (h.rMm || 3) : (h.rMm || (h.kindTag && h.kindTag.indexOf('fsource') >= 0 ? 5 : 4.2));
        const rpx = Math.max(2.5, baseR * scale * 1.15);
        const c = hexToRgb01(col);
        const a = Mth.clamp(0.55 * Math.sqrt(Math.max(0.05, h.intensity == null ? 0.8 : h.intensity)), 0.12, 0.85);
        const g = ctx.createRadialGradient(px, py, rpx * 0.1, px, py, rpx);
        g.addColorStop(0, `rgba(${Math.round(c.r*255)},${Math.round(c.g*255)},${Math.round(c.b*255)},${a})`);
        g.addColorStop(0.6, `rgba(${Math.round(c.r*255)},${Math.round(c.g*255)},${Math.round(c.b*255)},${a*0.65})`);
        g.addColorStop(1, `rgba(${Math.round(c.r*255)},${Math.round(c.g*255)},${Math.round(c.b*255)},0)`);
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(px, py, rpx, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();

      ctx.fillStyle = '#94a3b8';
      ctx.font = '11px "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      const nonEmpty = visibleHits.filter(h => (h.intensity == null ? 1 : h.intensity) > 0.015).length;
      const subTxt = scr.screenLabel || (nonEmpty ? `光屏有效受光 ${nonEmpty} 束 · 尺寸 ${wMm}×${hMm}mm` : '光屏上无清晰落点（光被挡住或未射到屏面）');
      ctx.fillText(subTxt, W / 2, H - 6);
      if (swSub) swSub.textContent = scr.screenTitle || '正对光屏看到的真实受光分布（实时计算）';
    }

    // --- 2D Overlay 标注工具与内置角度弧 ---
    function w2s(x, y, z) {
      const v = new THREE.Vector3(x, y, z);
      v.project(camera);
      const w = overlay.clientWidth || wrapEl.clientWidth || 800;
      const h = overlay.clientHeight || wrapEl.clientHeight || 560;
      return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, behind: v.z > 1 };
    }

    function drawLabel(text, sx, sy, color, opts) {
      opts = opts || {};
      if (!Number.isFinite(sx) || !Number.isFinite(sy)) return;
      octx.save();
      octx.font = (opts.bold === false ? '500 ' : '700 ') + (opts.size || 12) + 'px "PingFang SC", "Microsoft YaHei", sans-serif';
      const tw = octx.measureText(text).width;
      if (opts.bg !== false) {
        octx.fillStyle = opts.bgColor || 'rgba(10,16,26,0.72)';
        const pw = tw + 10, ph = (opts.size || 12) + 7;
        octx.beginPath();
        if (octx.roundRect) octx.roundRect(sx - pw / 2, sy - ph / 2, pw, ph, 5);
        else octx.rect(sx - pw / 2, sy - ph / 2, pw, ph);
        octx.fill();
      }
      octx.fillStyle = color || '#e0f2fe';
      octx.textAlign = 'center';
      octx.textBaseline = 'middle';
      octx.fillText(text, sx, sy + 0.5);
      octx.restore();
    }

    function drawDashedWorld(pts, color, dash, lineWidth) {
      if (!pts || pts.length < 2) return;
      octx.save();
      octx.strokeStyle = color || '#93c5fd';
      octx.lineWidth = lineWidth || 1.5;
      if (dash !== false) octx.setLineDash(dash || [6, 4]);
      octx.beginPath();
      let started = false;
      for (const p of pts) {
        const sp = w2s(p.x != null ? p.x : p[0], p.y != null ? p.y : (p[1] != null ? p[1] : BEAM_Y), p.z != null ? p.z : p[2]);
        if (sp.behind) { started = false; continue; }
        if (!started) { octx.moveTo(sp.x, sp.y); started = true; } else octx.lineTo(sp.x, sp.y);
      }
      octx.stroke();
      octx.restore();
    }

    function drawArrow2D(x1, y1, x2, y2, color, width) {
      octx.save();
      octx.strokeStyle = color || '#f59e0b';
      octx.fillStyle = color || '#f59e0b';
      octx.lineWidth = width || 2;
      octx.beginPath(); octx.moveTo(x1, y1); octx.lineTo(x2, y2); octx.stroke();
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const hl = 9;
      octx.beginPath();
      octx.moveTo(x2, y2);
      octx.lineTo(x2 - hl * Math.cos(ang - 0.45), y2 - hl * Math.sin(ang - 0.45));
      octx.lineTo(x2 - hl * Math.cos(ang + 0.45), y2 - hl * Math.sin(ang + 0.45));
      octx.closePath(); octx.fill();
      octx.restore();
    }

    function drawDimArrow(x1, y1, z1, x2, y2, z2, text, color) {
      const p1 = w2s(x1, y1, z1), p2 = w2s(x2, y2, z2);
      if (p1.behind || p2.behind) return;
      drawArrow2D(p1.x, p1.y, p2.x, p2.y, color, 1.8);
      drawArrow2D(p2.x, p2.y, p1.x, p1.y, color, 1.8);
      drawLabel(text, (p1.x + p2.x) / 2, (p1.y + p2.y) / 2 - 12, color || '#fbbf24', { size: 12 });
    }

    function drawArc2D(cx, cy, r, a1, a2, color, ccw) {
      octx.save();
      octx.strokeStyle = color || '#fbbf24';
      octx.lineWidth = 2;
      octx.beginPath();
      octx.arc(cx, cy, r, a1, a2, !!ccw);
      octx.stroke();
      octx.restore();
    }

    function angleLerpArc(o, v1, v2, radius, color, label, labelColor) {
      const a1 = Math.atan2(v1.y - o.y, v1.x - o.x);
      const a2 = Math.atan2(v2.y - o.y, v2.x - o.x);
      let d = a2 - a1;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      drawArc2D(o.x, o.y, radius, a1, a1 + d, color, d < 0);
      const mid = a1 + d * 0.5;
      if (label) {
        drawLabel(label, o.x + Math.cos(mid) * (radius + 20), o.y + Math.sin(mid) * (radius + 20), labelColor || color, { size: 11.5 });
      }
    }

    function drawBuiltInOverlay() {
      if (cfg.disableBuiltinOverlay) return;
      if (!labState.lastTrace) return;
      const tr = labState.lastTrace;
      // 反射法线与两角弧（去重、最多标 3 组避免密恐）
      if (labState.showNormals || labState.showAngles) {
        const groups = [];
        for (const ev of (tr.reflections || [])) {
          if (ev.angleInDeg < 1.5 || ev.angleInDeg > 89.2) continue;
          const pO = w2s(ev.x, BEAM_Y + 1, ev.z);
          if (pO.behind) continue;
          let g = groups.find(g => Math.hypot(g.sx - pO.x, g.sy - pO.y) < 26);
          if (!g) { g = { sx: pO.x, sy: pO.y, evs: [] }; groups.push(g); }
          if (!g.evs.some(e => Math.abs(e.angleInDeg - ev.angleInDeg) < 0.8)) g.evs.push(ev);
        }
        for (const g of groups.slice(0, 3)) {
          const ev = g.evs[0];
          const L = 60;
          const pO = w2s(ev.x, BEAM_Y + 1, ev.z);
          const pN = w2s(ev.x + ev.nx * L, BEAM_Y + 1, ev.z + ev.nz * L);
          const pNB = w2s(ev.x - ev.nx * 36, BEAM_Y + 1, ev.z - ev.nz * 36);
          if (labState.showNormals) {
            drawDashedWorld([
              { x: ev.x - ev.nx * 36, y: BEAM_Y + 1, z: ev.z - ev.nz * 36 },
              { x: ev.x + ev.nx * L, y: BEAM_Y + 1, z: ev.z + ev.nz * L }
            ], 'rgba(125,211,252,0.9)', [5, 4], 1.4);
            if (!pN.behind) drawLabel('法线 N', pN.x, pN.y - 10, '#7dd3fc', { size: 11 });
          }
          if (labState.showAngles) {
            const pIn = w2s(ev.x - ev.dxIn * L, BEAM_Y + 1, ev.z - ev.dzIn * L);
            const pOut = w2s(ev.x + ev.dxOut * L, BEAM_Y + 1, ev.z + ev.dzOut * L);
            if (!pIn.behind && !pOut.behind) {
              angleLerpArc(pO, pIn, { x: pO.x + (pN.x - pO.x), y: pO.y + (pN.y - pO.y) }, 30, '#f59e0b', 'i=' + ev.angleInDeg.toFixed(1) + '°', '#fbbf24');
              angleLerpArc(pO, pN, pOut, 46, '#38bdf8', 'r=' + (ev.angleOutDeg != null ? ev.angleOutDeg.toFixed(1) : ev.angleInDeg.toFixed(1)) + '°', '#7dd3fc');
            }
          }
        }
      }

      // 透镜主光轴 F / 2F 标记（仅凸/凹透镜 bench/round 类）
      if (labState.showFocalMarks) {
        for (const it of (state.items || [])) {
          if (it.type !== 'lens' || it.hideFocalMarks) continue;
          const f = it.fSigned != null ? it.fSigned : (it.concave ? -Math.abs(it.f || 100) : Math.abs(it.f || 100));
          if (!f || !Number.isFinite(f)) continue;
          const af = Math.abs(f);
          const ang = (it.angle || 0) * DEG;
          const dx = Math.cos(ang), dz = -Math.sin(ang);
          // 画主光轴虚线
          if (labState.showNormals) {
            drawDashedWorld([
              { x: it.x - dx * 260, y: BEAM_Y, z: it.z - dz * 260 },
              { x: it.x + dx * 260, y: BEAM_Y, z: it.z + dz * 260 }
            ], 'rgba(167,139,250,0.42)', [4, 5], 1.2);
          }
          for (const mult of [1, 2]) {
            for (const sign of [-1, 1]) {
              const px = it.x + dx * af * mult * sign, pz = it.z + dz * af * mult * sign;
              const sp = w2s(px, BEAM_Y, pz);
              if (sp.behind) continue;
              octx.save();
              octx.fillStyle = mult === 1 ? '#34d399' : '#f59e0b';
              octx.beginPath(); octx.arc(sp.x, sp.y, 3.6, 0, Math.PI * 2); octx.fill();
              octx.restore();
              drawLabel((mult === 1 ? 'F' : '2F') + (sign > 0 ? '' : '′'), sp.x, sp.y - 16, mult === 1 ? '#6ee7b7' : '#fcd34d', { size: 11, bg: false });
            }
          }
        }
      }
    }

    // --- 器材微调 Tab（自动生成可交互的位置/角度/开关控件） ---
    function buildDevicePanel() {
      const host = document.getElementById('olDevicePanelBody');
      if (!host) return;
      host.innerHTML = '';
      const editable = (state.items || []).filter(it => !it.lockMove && it.type !== 'bench' && it.type !== 'gridPaper');
      if (!editable.length) {
        host.innerHTML = '<p style="color:#9fb0c8;font-size:12.5px;">当前实验器材位置由专用滑块控制，切回「实验控制」即可调节。</p>';
        return;
      }
      const labelMap = { laser: '激光笔', laser3: '三线激光', key3Source: '三线光源盒', lens: '透镜', screen: '光屏', deskScreen: '桌面光屏', mirror: '平面镜', triPrism: '三棱镜', rectGlass: '玻璃砖', semiGlass: '半圆透镜', sphericalMirror: '球面镜', torch: '手电', roughBoard: '漫反射板', fsource: 'F光源', candle: '蜡烛', pinhole: '小孔板', thermoDigital: '电子温度计', thermoRed: '红水温度计', waterCup: '水杯' };
      editable.forEach(it => {
        const row = document.createElement('div');
        row.className = 'ol-device-row';
        const name = it.label || labelMap[it.type] || it.type;
        row.innerHTML = `
          <div class="ol-device-head"><span>${name}${it.label ? '（' + it.type + '）' : ''}</span></div>
          <div class="ol-mini-ranges">
            <label>左右位置 x (${Math.round(it.x || 0)})
              <input type="range" min="-380" max="380" step="5" value="${it.x || 0}" data-dev="x" data-id="${it.id}">
            </label>
            <label>前后位置 z (${Math.round(it.z || 0)})
              <input type="range" min="-260" max="260" step="5" value="${it.z || 0}" data-dev="z" data-id="${it.id}">
            </label>
            <label>朝向角 (${Math.round(it.angle || 0)}°)
              <input type="range" min="-180" max="180" step="1" value="${it.angle || 0}" data-dev="angle" data-id="${it.id}">
            </label>
          </div>`;
        host.appendChild(row);
      });
      host.querySelectorAll('input[data-dev]').forEach(inp => {
        inp.addEventListener('input', () => {
          const it = (state.items || []).find(x => x.id === inp.dataset.id);
          if (!it) return;
          it[inp.dataset.dev] = Number(inp.value);
          it._userMoved = true;
          api.rebuild({ light: true, skipBuildItems: true });
          const lbl = inp.parentNode;
          const t = lbl.childNodes[0];
          if (t && t.nodeType === 3) {
            const unit = inp.dataset.dev === 'angle' ? '°' : '';
            t.textContent = t.textContent.replace(/\([^)]*\)/, '(' + Math.round(it[inp.dataset.dev]) + unit + ')');
          }
        });
      });
    }

    // --- 自动数据绑定：所有带 data-bind 的 input/select/checkbox 与 state 双向同步 ---
    function readBindValue(el) {
      if (el.type === 'checkbox') return el.checked;
      if (el.dataset.type === 'string') return el.value;
      if (el.dataset.type === 'strList') return el.value.split(',').map(s => s.trim()).filter(Boolean);
      return Number(el.value);
    }

    function syncBindInputs() {
      document.querySelectorAll('[data-bind]').forEach(el => {
        const key = el.dataset.bind;
        if (state[key] === undefined) return;
        if (el.type === 'checkbox') el.checked = !!state[key];
        else el.value = state[key];
        updateOutFor(key);
      });
    }

    function updateOutFor(key) {
      document.querySelectorAll('output[data-out="' + key + '"]').forEach(out => {
        let v = state[key];
        if (elDecimals(key) !== null) v = Number(v).toFixed(elDecimals(key));
        out.textContent = v + (out.dataset.unit != null ? out.dataset.unit : '');
      });
    }

    const decimalMap = {};
    function elDecimals(key) { return decimalMap[key] !== undefined ? decimalMap[key] : null; }

    function bindInputs() {
      document.querySelectorAll('[data-bind]').forEach(el => {
        const key = el.dataset.bind;
        if (el.step && Number(el.step) < 1 && decimalMap[key] === undefined) {
          const s = String(el.step);
          decimalMap[key] = s.indexOf('.') >= 0 ? s.split('.')[1].length : 0;
        }
        const ev = (el.tagName === 'SELECT' || el.type === 'checkbox') ? 'change' : 'input';
        el.addEventListener(ev, () => {
          if (state[key] === undefined) return;
          state[key] = readBindValue(el);
          updateOutFor(key);
          labState.lastAction = 'manual:' + key;
          if (typeof cfg.onParamChange === 'function') {
            cfg.onParamChange(key, state[key], state, api);
          }
          api.rebuild();
        });
      });
      // 一键设置状态按钮：data-set='{"angle":40,...}' data-view="top"
      document.querySelectorAll('[data-set]').forEach(btn => {
        btn.addEventListener('click', () => {
          let patch = {};
          try { patch = JSON.parse(btn.dataset.set); } catch (e) { console.warn('data-set JSON 解析失败', btn.dataset.set); }
          Object.assign(state, patch);
          labState.lastAction = btn.dataset.actionTag || 'preset';
          labState.statusText = btn.dataset.msg || btn.textContent.trim();
          labState.statusTone = btn.dataset.tone || '';
          syncBindInputs();
          api.rebuild();
          if (btn.dataset.view) {
            if (btn.dataset.view.charAt(0) === '{') { try { setView(JSON.parse(btn.dataset.view)); } catch (_) { setView(btn.dataset.view); } }
            else setView(btn.dataset.view);
          }
        });
      });
    }

    // --- 视角预设 ---
    function computeFitRadius(padScale) {
      const its = (state.items || []).filter(i => i.type !== 'gridPaper' && i.type !== 'bench');
      let minX = -260, maxX = 260, minZ = -180, maxZ = 180;
      if (its.length) {
        minX = Math.min(...its.map(i => i.x || 0));
        maxX = Math.max(...its.map(i => i.x || 0));
        minZ = Math.min(...its.map(i => i.z || 0));
        maxZ = Math.max(...its.map(i => i.z || 0));
      }
      const span = Math.max(maxX - minX, (maxZ - minZ) * 1.35, 520);
      const w = wrapEl.clientWidth || 900, h = wrapEl.clientHeight || 560;
      const aspect = w / Math.max(1, h);
      const r = (span * 0.64) / Math.tan(38 * DEG / 2) / Math.min(1.15, Math.pow(aspect, 0.5));
      return { cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, r: Mth.clamp(r * (padScale || 1), 650, 3600) };
    }

    function setView(mode, immediate) {
      if (mode && typeof mode === 'object') {
        rig.minR = Math.min(rig.minR || 90, Number(mode.r) ? Math.max(40, Number(mode.r) * 0.6) : 60);
        rig.setView(mode, immediate !== false);
        document.querySelectorAll('[data-view-btn]').forEach(b => b.classList.remove('active'));
        return;
      }
      const f = computeFitRadius(mode === 'top' ? 0.98 : 1.08);
      if (mode === 'top') rig.setView({ tx: f.cx, ty: 0, tz: f.cz, r: f.r * 1.05, phi: 0.10, theta: 0 }, immediate !== false);
      else if (mode === 'front') rig.setView({ tx: f.cx, ty: BEAM_Y, tz: f.cz, r: f.r, phi: 1.48, theta: 0 }, immediate !== false);
      else if (mode === 'side') rig.setView({ tx: f.cx, ty: 50, tz: f.cz, r: f.r, phi: 1.32, theta: Math.PI / 2 }, immediate !== false);
      else rig.setView({ tx: f.cx, ty: 42, tz: f.cz, r: f.r * 0.96, phi: 0.76, theta: -0.32 }, immediate !== false);
      document.querySelectorAll('[data-view-btn]').forEach(b => b.classList.toggle('active', b.dataset.viewBtn === mode));
    }

    function faceScreenView(screenId) {
      const scr = (state.items || []).find(i => i.id === screenId) || (state.items || []).find(i => i.type === 'screen' || i.type === 'deskScreen');
      if (!scr) return;
      const ang = (scr.angle || 0) * DEG;
      // 光屏正面法线局部 +X：世界方向 (cos ang, -sin ang)
      const nx = Math.cos(ang), nz = -Math.sin(ang);
      // 自动避障：沿法线寻找前方最近器材的净空距离，相机放在屏幕与遮挡物之间
      let nearestD = 520;
      for (const it of (state.items || [])) {
        if (it.id === scr.id) continue;
        const dx = it.x - scr.x, dz = it.z - scr.z;
        const proj = dx * nx + dz * nz;
        if (proj > 18) {
          const perp = Math.abs(dx * nz - dz * nx);
          if (perp < 90) nearestD = Math.min(nearestD, proj);
        }
      }
      const r = nearestD >= 500 ? 430 : Mth.clamp(nearestD * 0.72, 95, 380);
      rig.minR = Math.min(rig.minR, 60);
      rig.setView({ tx: scr.x, ty: BEAM_Y, tz: scr.z, r, phi: 1.47, theta: Math.atan2(nx, nz) }, true);
    }

    // --- 数据记录与结论徽章 ---
    function renderTable() {
      const table = document.getElementById('olDataTable');
      if (!table) return;
      const thead = table.querySelector('thead');
      const tbody = table.querySelector('tbody');
      if (thead) thead.innerHTML = '<tr>' + (cfg.tableColumns || ['次数']).map(c => '<th>' + c + '</th>').join('') + '</tr>';
      if (!tbody) return;
      if (!labState.rows.length) {
        tbody.innerHTML = '<tr class="ol-empty-row"><td colspan="' + (cfg.tableColumns || ['次数']).length + '">还没有记录数据 —— 调好条件后点击「📝 记录当前数据」，或点「📥 载入示范数据」先看完整探究过程</td></tr>';
      } else {
        tbody.innerHTML = labState.rows.map((r, idx) => {
          const cells = Array.isArray(r) ? r.slice() : [];
          cells[0] = (idx + 1);
          return '<tr>' + cells.map((c, ci) => '<td' + (ci === 0 ? ' style="color:#7dd3fc;font-weight:700"' : '') + '>' + c + '</td>').join('') + '</tr>';
        }).join('');
      }
      checkBadges();
    }

    function checkBadges() {
      const host = document.getElementById('olBadges');
      if (!host) return;
      const badges = cfg.badges || [
        { id: 'b1', title: '① 观察正例现象', desc: '完成正例演示并记录至少 1 组典型数据', check: (rows, ls) => ls.seenPositive || rows.length >= 1 },
        { id: 'b2', title: '② 辨析反例/对照', desc: '完成反例辨析或对照组并记录数据', check: (rows, ls) => ls.seenNegative || rows.length >= 2 },
        { id: 'b3', title: '③ 多组数据归纳规律', desc: '累计记录 3 组及以上不同条件的数据', check: (rows) => rows.length >= 3 }
      ];
      host.innerHTML = badges.map(b => {
        const lit = labState.litBadges.has(b.id);
        return `<div class="ol-badge ${lit ? 'lit' : ''}" id="badge_${b.id}"><div class="b-title">${lit ? '🏅 ' : '🔒 '}${b.title}</div><div class="b-desc">${b.desc}</div></div>`;
      }).join('');
      for (const b of badges) {
        if (labState.litBadges.has(b.id)) continue;
        let ok = false;
        try { ok = b.check(labState.rows, labState, api); } catch (e) { ok = false; }
        if (ok) {
          labState.litBadges.add(b.id);
          const el = document.getElementById('badge_' + b.id);
          if (el) {
            el.classList.add('lit');
            const t = el.querySelector('.b-title');
            if (t) t.textContent = '🏅 ' + b.title;
          }
        }
      }
    }

    function updateConclusion() {
      const box = document.getElementById('olConclusionBox');
      if (!box || cfg.conclusion === undefined) return;
      box.innerHTML = typeof cfg.conclusion === 'function' ? cfg.conclusion(labState.rows, api) : cfg.conclusion;
    }

    function applyPatchAndRun(patch, view, message, tone, tag) {
      if (patch && typeof patch === 'object') {
        Object.assign(state, clone(patch));
      }
      labState.lastAction = tag || 'preset';
      labState.statusText = message || labState.statusText;
      labState.statusTone = tone || '';
      // 重置温度计积分起点（便于温度类实验每次从室温公平计时）
      if (patch && patch._resetThermo) {
        (state.items || []).forEach(it => {
          if (it.type === 'thermoDigital' || it.type === 'thermoRed') { delete it._temp; it.tempC = 22; }
        });
      }
      syncBindInputs();
      api.rebuild({ resetThermo: true });
      if (view) setView(view, true);
    }

    // --- 暴露给页面钩子的 API ---
    const api = {
      K, P, EK, ME, THREE, mats, scene, camera, rig, renderer,
      state, cfg, labState,
      get trace() { return labState.lastTrace; },
      drawScreenWindow() { drawScreenWindow(); },
      setView(m, im) { setView(m, im); },
      get computeResult() { return labState.lastCompute; },
      instances,
      extraGroup,
      rebuild(opts) {
        opts = opts || {};
        const resetT = opts.resetThermo === true;
        if (resetT) labState._resetTempOnNext = true;
        if (!opts.skipBuildItems) syncItemsFromBuilder(resetT);
        runTraceAndCompute(resetT, true);
        syncModels();
        rebuildExtra3D();
        labState.dirty = false;
        labState.thermoDirty = false;
        labState._resetTempOnNext = false;
        renderTable();
        renderHud();
        drawScreenWindow();
        if (document.getElementById('olDevicePanel').style.display !== 'none') buildDevicePanel();
      },
      refreshReadingsOnly() { updateReadingsOnly(); },
      patch(obj, view) {
        Object.assign(state, clone(obj || {}));
        syncBindInputs();
        this.rebuild();
        if (view) setView(view, true);
      },
      applyPresetObj(res, defaultTone) {
        if (!res) return;
        if (res.statePatch || res.patch) Object.assign(state, clone(res.statePatch || res.patch));
        if (res.view) setView(res.view, true);
        labState.statusText = res.message || labState.statusText;
        labState.statusTone = res.tone || defaultTone || '';
        syncBindInputs();
        this.rebuild({ resetThermo: true });
      },
      record() {
        const res = labState.lastCompute;
        const row = res && res.row ? res.row.slice() : [labState.rows.length + 1, '—'];
        while (row.length < (cfg.tableColumns || []).length) row.push('—');
        labState.rows.push(row);
        renderTable();
        updateConclusion();
        return row;
      },
      clearRecords() {
        labState.rows = [];
        labState.litBadges.clear();
        renderTable();
        updateConclusion();
      },
      loadDemoRows() {
        this.clearRecords();
        if (typeof cfg.demoSteps === 'function') {
          const steps = cfg.demoSteps() || [];
          steps.forEach(st => {
            Object.assign(state, clone(st.patch || {}));
            // 同步求值并预热温度等随时间量
            syncModels();
            rebuildExtra3D();
            runTraceAndCompute(true);
            if (st.warmupSec && typeof cfg.warmup === 'function') cfg.warmup(state, st.warmupSec, api);
            runTraceAndCompute(true);
            api.record();
          });
          // 演示完后停在第一步或指定结束状态
          if (steps.length) {
            Object.assign(state, clone((cfg.demoEndState || steps[0]).patch || steps[steps.length - 1].patch));
          }
        } else {
          // 默认演示：正例一次、反例一次、再正例微调一次
          const p = typeof cfg.positive === 'function' ? cfg.positive(api) : null;
          const n = typeof cfg.negative === 'function' ? cfg.negative(api) : null;
          const seq = [p, n, p].filter(Boolean);
          seq.forEach(s => {
            const patch = s.statePatch || s.patch || {};
            Object.assign(state, clone(patch));
            syncModels(); rebuildExtra3D(); runTraceAndCompute(true);
            if (typeof cfg.warmup === 'function') cfg.warmup(state, 8, api);
            runTraceAndCompute(true);
            api.record();
          });
        }
        syncBindInputs();
        api.rebuild({ resetThermo: true });
        labState.statusText = '已载入示范探究数据并归纳结论；你也可以改动任意滑块后点「记录当前数据」亲自验证。';
        labState.statusTone = 'good';
        labState.litBadges = new Set();
        renderTable();
        updateConclusion();
        renderHud();
      },
      w2s,
      drawLabel,
      drawDashedWorld,
      drawArrow2D,
      drawDimArrow,
      drawArc2D,
      angleLerpArc,
      setView,
      faceScreenView,
      findItem(id) { return (state.items || []).find(i => i.id === id); },
      findFirst(type) { return (state.items || []).find(i => i.type === type); },
      findAll(type) { return (state.items || []).filter(i => i.type === type); },
      rebuildExtra3D() { rebuildExtra3D(); },
      toast(msg, tone) {
        labState.statusText = msg;
        labState.statusTone = tone || '';
        renderHud();
      }
    };

    function perfNowSec() { return performance.now() / 1000; }

    function renderHud() {
      if (hudPill) {
        hudPill.textContent = labState.statusText;
        hudPill.className = 'ol-hud-pill ' + (labState.statusTone || '');
      }
      const stEl = document.getElementById('olActStatus');
      if (stEl) stEl.textContent = labState.statusText;
    }

    function updateReadingsOnly() {
      const r = labState.lastCompute;
      if (!r) return;
      const grid = document.getElementById('olReadingsGrid');
      if (grid && Array.isArray(r.readings)) {
        grid.innerHTML = r.readings.map(it => `<div class="ol-read-item ${it.hl ? 'hl' : ''}"><div class="k">${it.k}</div><div class="v">${it.v}</div></div>`).join('');
      }
      const note = document.getElementById('olReadingNote');
      if (note) note.innerHTML = r.note || '';
    }

    function runTraceAndCompute(resetTemp, skipRebuildItems) {
      if (!skipRebuildItems && typeof cfg.buildItems === 'function') syncItemsFromBuilder(resetTemp === true);
      const trace = P.traceScene(state.items || [], { beamY: BEAM_Y, boundX: cfg.traceBoundX || 1250, boundZ: cfg.traceBoundZ || 860, maxSegments: 6500, maxPaths: 3200 });
      if (cfg.pureCustomTrace) {
        trace.paths = [];
        trace.screenHits = {};
        trace.spotHits = [];
      }
      trace.custom = {};
      if (typeof cfg.buildExtraTrace === 'function') {
        try {
          const ext = cfg.buildExtraTrace(state, api) || {};
          trace.custom = ext.custom || {};
          const mkP = (raw, k) => {
            if (!raw) return null;
            const arr = Array.isArray(raw) ? raw : (raw.pts || []);
            const pts = arr.map(q => Array.isArray(q) ? { x: q[0], y: q.length > 2 ? q[1] : BEAM_Y, z: q.length > 2 ? q[2] : q[1] } : { x: q.x, y: q.y != null ? q.y : BEAM_Y, z: q.z });
            if (pts.length < 2) return null;
            const nSeg = pts.length - 1;
            const is3 = !Array.isArray(raw) ? (raw.is3D !== false) : true;
            return {
              pts,
              is3D: is3,
              invisible: !Array.isArray(raw) ? !!raw.invisible : false,
              colorHex: (!Array.isArray(raw) && raw.colorHex) || '#ff2a1a',
              intensity: (!Array.isArray(raw) && raw.intensity != null) ? raw.intensity : 1,
              kindTag: (!Array.isArray(raw) && raw.kindTag) || ('extraTrace' + k),
              tubeRad: (!Array.isArray(raw) && raw.tubeRad) || undefined,
              softGlow: (!Array.isArray(raw) && raw.softGlow === false) ? false : undefined,
              segSurface: (!Array.isArray(raw) && raw.segSurface) || new Array(nSeg).fill({ kind: 'custom' }),
              segIntens: (!Array.isArray(raw) && raw.segIntens) || null
            };
          };
          (ext.paths || []).forEach((raw, k) => {
            const np = mkP(raw, k);
            if (np) trace.paths.push(np);
          });
          (ext.spotHits || []).forEach(h => { (trace.spotHits = trace.spotHits || []).push(h); });
          if (ext.screenHits) {
            Object.keys(ext.screenHits).forEach(sid => {
              if (!trace.screenHits[sid]) trace.screenHits[sid] = [];
              ext.screenHits[sid].forEach(h => trace.screenHits[sid].push(h));
            });
          }
        } catch (e) { console.warn('[optics-lab] buildExtraTrace error', e); }
      }
      if (typeof cfg.postTraceFilter === 'function') { try { cfg.postTraceFilter(state, trace, api); } catch (err) { console.warn('postTraceFilter', err); } }
      labState.lastTrace = trace;
      rebuildBeams(trace);
      if (typeof cfg.computeCustom !== 'function') {
        // 兼容：extraTrace 更新屏幕命中后重贴光屏光斑已在 rebuildBeams 中完成
      }
      if (typeof cfg.compute === 'function') {
        labState.lastCompute = cfg.compute(state, trace, api) || {};
      } else labState.lastCompute = { readings: [], row: [1] };
      updateReadingsOnly();
    }

    // --- 正例 / 反例 / 重置 ---
    function runPositive() {
      const res = typeof cfg.positive === 'function' ? cfg.positive(api) : null;
      labState.seenPositive = true;
      if (res && res.view) setView(res.view, true);
      applyPatchAndRun((res && (res.statePatch || res.patch)) || (res && res.state), null, (res && res.message) || '✅ 正例演示：观察典型现象与读数，可点「记录当前数据」。', 'good', 'positive');
      renderHud();
    }

    function runNegative() {
      const res = typeof cfg.negative === 'function' ? cfg.negative(api) : null;
      labState.seenNegative = true;
      if (res && res.view) setView(res.view, true);
      applyPatchAndRun((res && (res.statePatch || res.patch)) || (res && res.state), null, (res && res.message) || '⚠️ 反例辨析：注意当前条件与正例的差异，思考为什么现象不同。', 'warn', 'negative');
      renderHud();
    }

    function runReset() {
      const savedRows = labState.rows.slice();
      Object.keys(state).forEach(k => delete state[k]);
      Object.assign(state, clone(initialSnapshot));
      if (typeof cfg.onReset === 'function') cfg.onReset(state, api);
      labState.lastAction = 'reset';
      labState.statusText = '↺ 已恢复实验初始状态（已记录的数据保留；如需清空点「清空记录」）。';
      labState.statusTone = '';
      syncBindInputs();
      api.rebuild({ resetThermo: true });
      setView(cfg.defaultView || 'iso', true);
      renderHud();
      labState.rows = savedRows;
    }

    // --- 绑定通用按钮 ---
    function bindCommonUI() {
      document.querySelectorAll('[data-view-btn]').forEach(btn => {
        btn.addEventListener('click', () => setView(btn.dataset.viewBtn, false));
      });
      const bindToggle = (id, prop, cb) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.classList.toggle('active', !!labState[prop]);
        el.addEventListener('click', () => {
          labState[prop] = !labState[prop];
          el.classList.toggle('active', !!labState[prop]);
          if (cb) cb(labState[prop]);
          if (labState.lastTrace) { rebuildBeams(labState.lastTrace); labState.dirty = true; }
        });
      };
      bindToggle('olTogAngles', 'showAngles');
      bindToggle('olTogNormals', 'showNormals');
      bindToggle('olTogGrid', 'showGrid', on => { faintGrid.visible = on; });
      bindToggle('olTogScreenWin', 'showScreenWin');
      bindToggle('olTogInvisible', 'showInvisible');
      const swClose = document.getElementById('olSwClose');
      if (swClose) swClose.addEventListener('click', () => {
        labState.showScreenWin = false;
        const t = document.getElementById('olTogScreenWin');
        if (t) t.classList.remove('active');
      });
      bindToggle('olTogDark', 'darkRoom', on => {
        renderer.toneMappingExposure = on ? 0.68 : 0.95;
        scene.background.set(on ? '#070b12' : '#131b29');
        scene.fog.color.set(on ? '#070b12' : '#131b29');
        hemi.intensity = on ? 0.42 : 1.05;
        keyLight.intensity = on ? 1.1 : 2.1;
        labState.dirty = true;
      });

      document.querySelectorAll('[data-cmd]').forEach(btn => {
        btn.addEventListener('click', () => {
          if (typeof cfg.onCommand !== 'function') return;
          labState.lastAction = 'cmd:' + btn.dataset.cmd;
          cfg.onCommand(btn.dataset.cmd, btn.dataset.val, state, api);
          syncBindInputs();
          api.rebuild();
          renderHud();
        });
      });

      document.querySelectorAll('[data-act]').forEach(btn => {
        btn.addEventListener('click', () => {
          if (btn.dataset.act === 'positive') runPositive();
          else if (btn.dataset.act === 'negative') runNegative();
          else if (btn.dataset.act === 'reset') runReset();
        });
      });

      const recBtn = document.getElementById('olRecordBtn');
      if (recBtn) recBtn.addEventListener('click', () => {
        api.record();
        labState.statusText = `已记录第 ${labState.rows.length} 组数据（已自动重新检验下方结论徽章）。`;
        labState.statusTone = 'good';
        renderHud();
      });
      const clrBtn = document.getElementById('olClearRecBtn');
      if (clrBtn) clrBtn.addEventListener('click', () => api.clearRecords());
      const seedBtn = document.getElementById('olSeedBtn');
      if (seedBtn) seedBtn.addEventListener('click', () => api.loadDemoRows());

      // 页签切换
      document.querySelectorAll('.ol-tab[data-tab]').forEach(tab => {
        tab.addEventListener('click', () => {
          document.querySelectorAll('.ol-tab[data-tab]').forEach(t => t.classList.toggle('active', t === tab));
          const isMain = tab.dataset.tab === 'main';
          document.getElementById('olCustomPanel').style.display = isMain ? '' : 'none';
          document.getElementById('olDevicePanel').style.display = isMain ? 'none' : '';
          if (!isMain) buildDevicePanel();
        });
      });

      // 全屏：纯净模式
      const enterFS = () => {
        document.body.classList.add('ol-fullscreen');
        if (document.documentElement.requestFullscreen) {
          try {
            const p = document.documentElement.requestFullscreen();
            if (p && p.catch) p.catch(() => {});
          } catch (e) {}
        }
        setTimeout(() => { resize(); }, 40);
        setTimeout(() => { resize(); }, 200);
      };
      const exitFS = () => {
        document.body.classList.remove('ol-fullscreen');
        if (document.fullscreenElement && document.exitFullscreen) {
          try { document.exitFullscreen().catch(() => {}); } catch (e) {}
        }
        setTimeout(() => { resize(); }, 40);
      };
      document.querySelectorAll('[data-fs-btn], #olFsFloatBtn').forEach(b => b.addEventListener('click', enterFS));
      const fsExit = document.getElementById('olFsExit');
      if (fsExit) fsExit.addEventListener('click', exitFS);
      document.addEventListener('fullscreenchange', () => {
        if (!document.fullscreenElement && document.body.classList.contains('ol-fullscreen')) {
          document.body.classList.remove('ol-fullscreen');
          setTimeout(resize, 40);
        }
      });
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && document.body.classList.contains('ol-fullscreen')) exitFS();
      });

      // 一键在光学沙盒中打开当前场景
      document.querySelectorAll('[data-open-sandbox]').forEach(btn => {
        btn.addEventListener('click', () => {
          try {
            const cleanItems = JSON.parse(JSON.stringify(state.items || [], (k, v) => (k === '_temp' || k[0] === '_' ? undefined : v)));
            const payloadStr = JSON.stringify({ title: cfg.title, items: cleanItems, ts: Date.now() });
            sessionStorage.setItem('__sb_import_scene', payloadStr);
            try { localStorage.setItem('__sb_import_scene_once', payloadStr); } catch (_) {}
          } catch (e) { console.warn('场景传递序列化失败', e); }
          const w = window.open('光学沙盒.html?importScene=1', '_blank');
          if (!w) window.location.href = '光学沙盒.html?importScene=1';
        });
      });

      window.addEventListener('resize', resize);
    }

    // --- 尺寸自适应 ---
    let stageW = 800, stageH = 560;
    function resize() {
      const w = Math.max(100, wrapEl.clientWidth || 800);
      const h = Math.max(100, wrapEl.clientHeight || 560);
      stageW = w; stageH = h;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      overlay.width = Math.round(w * dpr);
      overlay.height = Math.round(h * dpr);
      overlay.style.width = w + 'px';
      overlay.style.height = h + 'px';
      octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    // --- 初始构建 ---
    syncBindInputs();
    bindInputs();
    bindCommonUI();
    resize();
    if (cfg.tableSeedBtn !== false && !document.getElementById('olSeedBtn')) {
      const clr = document.getElementById('olClearRecBtn');
      if (clr) {
        const b = document.createElement('button');
        b.id = 'olSeedBtn';
        b.className = 'ol-btn';
        b.textContent = '📥 载入示范数据';
        b.addEventListener('click', () => api.loadDemoRows());
        clr.parentNode.insertBefore(b, clr);
      }
    }
    syncItemsFromBuilder(true);
    // 初始默认：台面含光屏（且未关闭观察窗 screenView）时自动打开右上角光屏直显窗；无屏实验保持纯净三维视图
    labState.showScreenWin = (state.items || []).some(i => (i.type === 'screen' || i.type === 'deskScreen') && i.screenView !== false);
    {
      const swTog = document.getElementById('olTogScreenWin');
      if (swTog) swTog.classList.toggle('active', !!labState.showScreenWin);
    }
    syncModels();
    rebuildExtra3D();
    runTraceAndCompute(true);
    renderTable();
    updateConclusion();
    renderHud();
    setView(cfg.defaultView || 'iso', true);
    if (typeof cfg.onMount === 'function') cfg.onMount(api);

    // 暴露全局供自动化验收测试调用
    // ---- 自动机位：按真实舞台尺寸拟合器材与光路的包围盒（页面初始化后调用一次） ----
    function frameBoxPoints() {
      const pts = [];
      const b = new THREE.Box3();
      const tmp = new THREE.Box3();
      const perItem = [];
      let any = false;
      instances.forEach(e => {
        if (!e.api || !e.api.group) return;
        e.api.group.updateWorldMatrix(true, true);
        const ib = new THREE.Box3();
        const ibStart = ib.clone();
        e.api.group.traverse(o => {
          if (!o || !o.isMesh || o.visible === false) return;
          const g = o.geometry;
          if (!g) return;
          if (!g.boundingBox) { try { g.computeBoundingBox(); } catch (err) { return; } }
          if (!g.boundingBox) return;
          tmp.copy(g.boundingBox).applyMatrix4(o.matrixWorld);
          const dx = tmp.max.x - tmp.min.x, dy = tmp.max.y - tmp.min.y, dz = tmp.max.z - tmp.min.z;
          // 剔除光晕/天空盒类超大辅助面片
          if (Math.max(dx, dy, dz) > 340) return;
          b.union(tmp); ib.union(tmp); any = true;
        });
        if (!ib.isEmpty()) perItem.push(ib);
      });
      // 关键：逐器材取包围盒再合并，避免「全局 AABB 的八个空角」把画面撑大
      perItem.forEach(bx => {
        for (let i = 0; i < 8; i++) {
          pts.push([i & 1 ? bx.max.x : bx.min.x, i & 2 ? bx.max.y : bx.min.y, i & 4 ? bx.max.z : bx.min.z]);
        }
      });
      if (any && !perItem.length) {
        for (let i = 0; i < 8; i++) {
          pts.push([i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z]);
        }
      }
      const tracePts = [];
      const tr = labState.lastTrace;
      if (tr && tr.paths) {
        for (const p of tr.paths) {
          if (p && p.hidden === true) continue;
          if (p && p.intensity != null && p.intensity < 0.12) continue;
          const q = (p && p.pts) || [];
          for (const v of q) {
            if (v && isFinite(v.x) && isFinite(v.z)) tracePts.push([v.x, v.y == null ? BEAM_Y : v.y, v.z]);
          }
        }
      }
      return { items: pts, trace: tracePts };
    }

    window.__opticsLab = {
      api, cfg, state, labState,
      runPositive, runNegative, runReset,
      setView, faceScreenView,
      getTrace: () => labState.lastTrace,
      getFramePoints: () => frameBoxPoints(),
      getStageSize: () => ({ w: stageW, h: stageH }),
      getReadings: () => (labState.lastCompute && labState.lastCompute.readings) || [],
      getRows: () => labState.rows.slice(),
      rebuildNow: () => { syncModels(); rebuildExtra3D(); runTraceAndCompute(true); renderTable(); renderHud(); }
    };

    let lastT = performance.now();
    function tick(nowMs) {
      const dt = Math.min(0.06, Math.max(0.001, (nowMs - lastT) / 1000));
      lastT = nowMs;
      const tSec = nowMs / 1000;

      // 温度升积分（与沙盒同模型：红外波段有效功率驱动牛顿冷却热平衡）
      let thermoChanged = false;
      const items = state.items || [];
      for (const th of items) {
        if (th.type !== 'thermoDigital' && th.type !== 'thermoRed') continue;
        if (labState._resetTempOnNext || th._temp == null) {
          th._temp = (th.tempC != null ? th.tempC : 22.0);
          if (labState._resetTempOnNext && !th.keepAmbientInit) th._temp = 22.0;
        }
        let powerRel = 0;
        if (labState.lastTrace && labState.lastTrace.heatHits) {
          for (const h of labState.lastTrace.heatHits) {
            if (h.itemId !== th.id) continue;
            powerRel += Math.max(0.15, h.intensity || 0.5) * P.thermoBandPowerRel(h.lambdaNm || 656, 3000);
          }
        }
        const effDt = dt * (labState.timeScale || 1) * (th.type === 'thermoRed' ? 0.8 : 1.3);
        const nextT = P.stepThermoTemp(th._temp, powerRel, effDt, { kGain: 6.2, tauSec: 16 });
        if (Math.abs(nextT - th._temp) > 0.005) thermoChanged = true;
        th._temp = nextT;
        th.tempC = nextT;
      }
      let animRebuild = false;
      if (typeof cfg.animate === 'function') {
        try {
          const ret = cfg.animate(state, labState.lastTrace, api, tSec, dt);
          if (ret === true) animRebuild = true;
        } catch (e) {}
      }
      if (labState._resetTempOnNext) {
        labState._resetTempOnNext = false;
        api.rebuild({ resetThermo: true, skipBuildItems: !animRebuild });
        animRebuild = false;
      } else if (labState.dirty || animRebuild) {
        labState.dirty = false;
        api.rebuild({ skipBuildItems: !animRebuild });
      }

      // 每帧模型轻量更新（火焰跳动、水滴/游鱼、显示屏）
      for (const entry of instances.values()) {
        if (entry.api.update) {
          try { entry.api.update(entry.it, tSec); } catch (e) {}
        }
      }
      if (thermoChanged) {
        state._drawAcc = (state._drawAcc || 0) + dt;
        if (state._drawAcc > 0.12) {
          state._drawAcc = 0;
          if (typeof cfg.onTempTick === 'function') {
            cfg.onTempTick(state, api);
            labState.lastCompute = cfg.compute(state, labState.lastTrace, api) || labState.lastCompute;
            updateReadingsOnly();
          } else if (typeof cfg.compute === 'function') {
            labState.lastCompute = cfg.compute(state, labState.lastTrace, api) || labState.lastCompute;
            updateReadingsOnly();
          }
        }
      }

      rig.update(dt);
      camera.updateMatrixWorld(true);
      renderer.render(scene, camera);

      // 2D 覆盖层：内置法线角度弧 + 自定义绘制
      octx.clearRect(0, 0, stageW, stageH);
      if (cfg.builtinOverlay !== false) drawBuiltInOverlay();
      if (typeof cfg.drawOverlay === 'function') {
        try { cfg.drawOverlay(octx, api); } catch (e) { if (!window.__olOverlayWarned) { console.warn('[OpticsLab] drawOverlay error', e); window.__olOverlayWarned = true; } }
      }

      // 光屏观察窗低频刷新（12fps 足够流畅且省 CPU）
      state._swAcc = (state._swAcc || 0) + dt;
      if (state._swAcc > 0.08) {
        state._swAcc = 0;
        drawScreenWindow();
      }

      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);

    // 预置 sandbox 导入桥：若 URL 带 ?importScene=1，引擎本身不负责（独立页不带这个参数，沙盒页处理）
    return api;
  }

  function deepMerge(base, extra) {
    const out = Object.assign({}, base);
    for (const k in extra) out[k] = extra[k];
    return out;
  }

  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  function hexToRgb01(hex) {
    const c = String(hex || '#ff3b30').replace('#', '');
    const full = c.length === 3 ? c.split('').map(x => x + x).join('') : c;
    const n = parseInt(full, 16);
    return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
  }

  // 若独立页 HTML 只写了主体骨架容器，本函数自动补全内部标准子容器
  function ensureDomSkeleton(cfg) {
    if (document.getElementById('olStageWrap')) return;
    const root = document.getElementById('olAppRoot') || document.body;
    root.innerHTML = `
      <div class="ol-page">
        <div class="ol-hero">
          <div>
            <div class="ol-eyebrow">${cfg.eyebrow || '初中物理 · 光学原创三维实验'}</div>
            <h1>${cfg.heading || cfg.title || '光学实验'}</h1>
            <p class="ol-hero-sub">${cfg.subtitle || ''}</p>
          </div>
          <div class="ol-hero-actions">
            <span class="ol-tag">免费</span>
            <button class="ol-btn" data-open-sandbox="1">🧰 在光学沙盒中打开</button>
            <a class="ol-btn" href="experiments.html">← 返回实验列表</a>
            <button class="ol-btn primary" data-fs-btn="1">⛶ 全屏演示</button>
          </div>
        </div>
        <div class="ol-main-grid">
          <section class="ol-stage-card">
            <div class="ol-stage-bar">
              <div class="ol-bar-group">
                <button class="ol-btn sm" data-view-btn="iso">立体视角</button>
                <button class="ol-btn sm" data-view-btn="top">俯视光路</button>
                <button class="ol-btn sm" data-view-btn="front">正视器材</button>
                <button class="ol-btn sm" data-view-btn="side">侧视机位</button>
              </div>
              <div class="ol-bar-group">
                <button class="ol-btn sm" id="olTogAngles">角度弧</button>
                <button class="ol-btn sm" id="olTogNormals">法线/光轴</button>
                <button class="ol-btn sm" id="olTogScreenWin">光屏观察窗</button>
                <button class="ol-btn sm" id="olTogDark">暗室</button>
              </div>
            </div>
            <div class="ol-stage-wrap" id="olStageWrap">
              <div class="ol-canvas-mount" id="olCanvasMount"></div>
              <canvas class="ol-overlay" id="olOverlayCanvas"></canvas>
              <div class="ol-hud"><div class="ol-hud-pill" id="olHudPill">正在载入三维实验…</div></div>
              <div class="ol-screen-win" id="olScreenWin">
                <div class="ol-sw-head"><span>📺 光屏观察窗</span><button id="olSwClose" title="关闭观察窗">×</button></div>
                <canvas id="olSwCanvas" width="440" height="290"></canvas>
                <div class="ol-sw-sub" id="olSwSub"></div>
              </div>
              <div class="ol-stage-tip" id="olStageTip">鼠标左键旋转 · 右键平移 · 滚轮缩放 · 触屏单指旋转双指缩放</div>
              <div class="ol-fs-quick">
                <button class="ol-btn pos" data-act="positive">✅ 正例演示</button>
                <button class="ol-btn neg" data-act="negative">⚠️ 反例辨析</button>
                <button class="ol-btn reset" data-act="reset">↺ 重置</button>
              </div>
              <button class="ol-btn primary ol-fs-exit" id="olFsExit">✕ 退出全屏 (Esc)</button>
            </div>
            <div class="ol-quickbar">
              <button class="ol-btn pos" data-act="positive">✅ 正例演示</button>
              <button class="ol-btn neg" data-act="negative">⚠️ 反例辨析</button>
              <button class="ol-btn reset" data-act="reset">↺ 重置实验</button>
              <span class="ol-quick-status" id="olActStatus"></span>
            </div>
          </section>
          <aside class="ol-ctrl-card">
            <div class="ol-tabs">
              <button class="ol-tab active" data-tab="main">实验控制</button>
              <button class="ol-tab" data-tab="device">器材微调</button>
            </div>
            <div class="ol-tab-body" id="olCustomPanel">${cfg.panelHtml || ''}</div>
            <div class="ol-tab-body" id="olDevicePanel" style="display:none"><div id="olDevicePanelBody"></div></div>
            <div class="ol-readings">
              <h4>📊 实时物理读数</h4>
              <div class="ol-read-grid" id="olReadingsGrid"></div>
              <p class="ol-reading-note" id="olReadingNote"></p>
            </div>
          </aside>
        </div>
        <section class="ol-card ol-inquiry-card">
          <div class="ol-inq-head">
            <h3>🔬 探究数据记录与结论归纳</h3>
            <div class="ol-inq-actions">
              <button class="ol-btn primary" id="olRecordBtn">📝 记录当前数据</button>
              <button class="ol-btn" id="olSeedBtn">📥 载入示范数据</button>
              <button class="ol-btn ghost" id="olClearRecBtn">清空记录</button>
            </div>
          </div>
          <p class="ol-inq-guide">${cfg.inquiryGuide || '依次改变条件，记录至少 3 组数据，观察读数之间的定量或定性关系；完成正例、反例对照后即可点亮结论徽章。'}</p>
          <div class="ol-table-wrap">
            <table class="ol-table" id="olDataTable"><thead></thead><tbody></tbody></table>
          </div>
          <div class="ol-badges" id="olBadges"></div>
          <div class="ol-conclusion" id="olConclusionBox"></div>
        </section>
        <section class="ol-notes-grid">
          <div class="ol-card"><h4>📖 实验原理与课标要求</h4>${cfg.principleHtml || ''}</div>
          <div class="ol-card"><h4>⚠️ 高频易错与误区辨析</h4>${cfg.mistakesHtml || ''}</div>
          <div class="ol-card"><h4>🔗 关联实验与拓展</h4><div class="ol-link-list">${cfg.linksHtml || ''}</div></div>
        </section>
      </div>`;
  }

  window.OpticsLab = { start, Mth };
})();
