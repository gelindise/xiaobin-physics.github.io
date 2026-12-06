// ========== 核心配置 ==========
// Supabase 在 supabase.js 中配置：SUPABASE_URL / SUPABASE_ANON_KEY / SB 工具对象

// ========== 页面访问追踪 ==========
(function trackVisit() {
  try {
    fetch(`${SUPABASE_URL}/rest/v1/visits`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({ path: location.pathname }),
    }).catch(() => {});
  } catch (_) {}
})();

// ========== 获取【当前登录用户】的信息 ==========
// 🔴 安全整改：原来这里调 action:'getUsers' 把整张用户表（含所有人邮箱）拉下来写进 localStorage，
//    那是个无鉴权的全表枚举接口。现在只查【自己】那一条，并合并进本地缓存。
//    函数名保留，是因为下面 getCurrentUser / toggleProfile / window.onload 三处都在用它，
//    语义仍是「拿到 {用户名: {vip, expire, email}} 这张表」，只是表里只有自己。
async function getUsersFromTable() {
  var cached = {};
  try { cached = JSON.parse(localStorage.getItem("users") || "{}") || {}; } catch (_) { cached = {}; }
  var name = localStorage.getItem("currentUser");
  if (!name) return cached;
  try {
    var resp = await fetch('/api/proxy-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'getUserPublic', username: name }),
    });
    var result = await resp.json();
    if (!result.success || !result.user) throw new Error(result.error || '用户不存在');
    cached[name] = {
      vip: result.user.vip || "普通用户",
      expire: result.user.expire || "",
      // 公开接口不再返回邮箱，保留缓存里已有的（登录时写入的是本人邮箱）
      email: (cached[name] && cached[name].email) || "",
    };
    localStorage.setItem("users", JSON.stringify(cached));
    return cached;
  } catch (e) {
    console.warn("[系统] 读取用户失败:", e.message);
    return cached;
  }
}

// ========== 注册功能 ==========
async function userRegister() {
  const btn = document.querySelector('.auth-btn');
  const user = document.getElementById("regUser").value.trim();
  const pwd = document.getElementById("regPwd").value.trim();
  const email = document.getElementById("regEmail").value.trim();
  const tip = document.getElementById("regTip");
  const pwd2El = document.getElementById("regPwd2");
  const pwd2 = pwd2El ? pwd2El.value.trim() : "";

  if (!user || !pwd || !email) {
    if (tip) { tip.className = "auth-tip error"; tip.textContent = "⚠️ 请填写用户名、密码和邮箱（邮箱用于找回密码）"; }
    return;
  }

  if (pwd !== pwd2) {
    if (tip) { tip.className = "auth-tip error"; tip.textContent = "⚠️ 两次输入的密码不一致"; }
    return;
  }

  if (user.length < 2) {
    if (tip) { tip.className = "auth-tip error"; tip.textContent = "⚠️ 用户名至少需要2个字符"; }
    return;
  }

  if (pwd.length < 4) {
    if (tip) { tip.className = "auth-tip error"; tip.textContent = "⚠️ 密码至少需要4个字符"; }
    return;
  }

  if (btn) { btn.textContent = '注册中...'; btn.disabled = true; btn.style.opacity = '0.7'; }
  if (tip) { tip.className = "auth-tip"; tip.textContent = "⏳ 正在连接服务器..."; }

  function restoreBtn() {
    if (btn) { btn.textContent = '立即注册'; btn.disabled = false; btn.style.opacity = '1'; }
  }

  try {
    var resp = await fetch('/api/proxy-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'createUser', username: user, password: pwd, email: email }),
    });
    var result = await resp.json();

    if (!result.success) {
      if (tip) { tip.className = "auth-tip error"; tip.textContent = "⚠️ " + (result.error || '注册失败，请稍后重试'); }
      restoreBtn();
      return;
    }

    // 同步到 localStorage 缓存（不含密码）
    var cached = JSON.parse(localStorage.getItem("users") || "{}");
    var userInfo = result.user || {};
    cached[user] = { vip: userInfo.vip || '普通用户', expire: userInfo.expire || '', email: email };
    localStorage.setItem("users", JSON.stringify(cached));

    restoreBtn();

    if (tip) {
      tip.className = "auth-tip success";
      var regParams = new URLSearchParams(window.location.search);
      var regRedirect = regParams.get('redirect');
      var loginUrl = regRedirect ? "login.html?redirect=" + encodeURIComponent(regRedirect) : "login.html";
      tip.innerHTML = "✅ 注册成功！账号已激活，<a href='" + loginUrl + "' style='color:var(--secondary);font-weight:600;'>立即登录</a>";
    }

    document.getElementById("regUser").value = "";
    document.getElementById("regPwd").value = "";
  } catch (e) {
    console.error("[注册] 请求失败:", e.message);
    if (tip) { tip.className = "auth-tip error"; tip.textContent = "❌ 网络错误，请稍后重试"; }
    restoreBtn();
  }
}

// ========== 设备标识（「一个账号最多 5 台设备同时在线」的计数依据）==========
// 同一浏览器（含多个标签页）共享同一个 deviceId ⇒ 只算 1 台；
// 换浏览器 / 无痕窗口 / 换电脑手机 ⇒ 新 deviceId ⇒ 算新的一台。
// 🔴 不能按 IP 计数：教室里 6 台设备连同一个 wifi 就是同一个出口 IP，会全被当成 1 台。
function getDeviceId() {
  var id = null;
  try { id = localStorage.getItem('deviceId'); } catch (_) {}
  if (!id) {
    id = 'dev_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    try { localStorage.setItem('deviceId', id); } catch (_) {}
  }
  return id;
}

// ========== 登录功能 ==========
async function userLogin() {
  const btn = document.querySelector('.auth-btn');
  const user = document.getElementById("loginUser").value.trim();
  const pwd = document.getElementById("loginPwd").value.trim();
  const tip = document.getElementById("loginTip");

  if (!user || !pwd) {
    if (tip) { tip.className = "auth-tip error"; tip.textContent = "⚠️ 请输入用户名和密码"; }
    return;
  }

  // 禁用按钮，防止重复提交
  if (btn) { btn.textContent = '登录中...'; btn.disabled = true; btn.style.opacity = '0.7'; }
  if (tip) { tip.className = "auth-tip"; tip.textContent = "⏳ 验证中..."; }

  function restoreBtn() {
    if (btn) { btn.textContent = '立即登录'; btn.disabled = false; btn.style.opacity = '1'; }
  }

  try {
    var resp = await fetch('/api/proxy-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'login', username: user, password: pwd, deviceId: getDeviceId() }),
    });
    var result = await resp.json();

    if (!result.success) {
      var msg = result.error || '登录失败';
      if (msg === '用户不存在') msg = '用户不存在，请检查用户名或先注册';
      else if (msg === '密码错误') msg = '密码错误，请重试';
      if (tip) { tip.className = "auth-tip error"; tip.textContent = "❌ " + msg; }
      restoreBtn();
      return;
    }

    localStorage.setItem("currentUser", user);
    localStorage.setItem("sessionToken", result.token);
    // 在线设备信息（终身会员同城 5 个 IP）：个人弹窗里显示「x/5」
    if (result.session) localStorage.setItem("sessionMeta", JSON.stringify(result.session));

    // 缓存 VIP 信息到 localStorage（不含密码）
    if (result.user) {
      var cached = JSON.parse(localStorage.getItem("users") || "{}");
      cached[user] = { vip: result.user.vip, expire: result.user.expire, email: result.user.email || '' };
      localStorage.setItem("users", JSON.stringify(cached));
    }

    var params = new URLSearchParams(window.location.search);
    var redirect = params.get('redirect');
    location.href = redirect || "experiments.html";
  } catch (e) {
    console.error("[登录] 请求失败:", e.message);
    if (tip) { tip.className = "auth-tip error"; tip.textContent = "❌ 网络错误，请稍后重试"; }
    restoreBtn();
  }
}

// ========== 支付验证逻辑 ==========
async function simulatePaySuccess(user, type, code) {
  console.log('[激活] 开始验证。用户:', user, '套餐:', type, '码:', code);

  // 规范化：去空格、转大写、去分隔符
  const cleanCode = code.toString().trim().toUpperCase().replace(/[\s-]/g, '');

  // 🔴 安全整改：整个兑换过程改由服务端 redeemCode 原子完成。
  //    原来这里是「查激活码 → 改 users → 改 activation_codes」三个【无鉴权】接口各写一次，
  //    等于把「改任意用户 VIP」「改任意激活码状态」的能力直接开放给了浏览器。
  var redeem = await fetch('/api/proxy-user', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'redeemCode', username: user, code: cleanCode, vipType: type }),
  }).then(function (r) { return r.json(); }).catch(function (e) {
    console.error('[激活] 请求失败:', e.message);
    return null;
  });

  if (!redeem) { simulatePaySuccess.lastError = '网络错误，请稍后重试'; return false; }
  if (!redeem.success) { simulatePaySuccess.lastError = redeem.error || '激活失败'; return false; }
  simulatePaySuccess.lastError = '';

  // 同步本地缓存
  const cached = JSON.parse(localStorage.getItem('users') || '{}');
  if (cached[user]) { cached[user].vip = redeem.vip; cached[user].expire = redeem.expire; localStorage.setItem('users', JSON.stringify(cached)); }
  localStorage.setItem('currentUser', user);

  console.log('[激活] SUCCESS:', user, '->', redeem.vip, redeem.expire, '码:', code);
  return redeem; // { vip, expire }：会员类型由激活码决定，前端据此提示
}

// 复制文本（https 下用剪贴板 API，其余环境回退到 execCommand）
async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) { /* 落到下面的兜底 */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (e) { return false; }
}

// ========== 领取 7 天 VIP 引导弹窗 ==========
function vipClaimEsc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function openVipClaim() {
  var modal = document.getElementById('vipClaimModal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'vipClaimModal';
    modal.className = 'vip-claim-modal';
    modal.innerHTML =
      '<div class="vip-claim-card" role="dialog" aria-modal="true" aria-labelledby="vipClaimTitle">' +
        '<button type="button" class="vip-claim-close" aria-label="关闭" onclick="closeVipClaim()">✕</button>' +
        '<h3 id="vipClaimTitle">🎁 领取 7 天 VIP 体验</h3>' +
        '<p class="vip-claim-sub">按下面几步操作，管理员核对后发你 7 天 VIP 激活码，全站实验免费体验。</p>' +
        '<ol class="vip-claim-steps" id="vipClaimSteps"></ol>' +
        '<div class="vip-claim-actions" id="vipClaimActions"></div>' +
        '<p class="vip-claim-note">💡 7 天体验到期后自动恢复普通用户，不影响账号和已有数据；到期后如需继续使用，可随时开通正式 VIP。</p>' +
      '</div>';
    modal.addEventListener('click', function (e) { if (e.target === modal) closeVipClaim(); });
    document.body.appendChild(modal);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && modal.classList.contains('show')) closeVipClaim();
    });
  }

  var user = '';
  try { user = localStorage.getItem('currentUser') || ''; } catch (e) {}

  var step1 = user
    ? '已登录账号 <b style="color:#fcd34d;">' + vipClaimEsc(user) + '</b>，可跳过注册。'
    : '先<a href="register.html" style="color:#7dd3fc;font-weight:700;">注册网站账号</a>（30 秒），用来接收 VIP 权限。';

  document.getElementById('vipClaimSteps').innerHTML =
    '<li><span class="step-no">1</span><span>' + step1 + '</span></li>' +
    '<li><span class="step-no">2</span><span>添加管理员微信：' +
      '<span class="vip-claim-wx"><b id="vipClaimWx">gelindise</b>' +
      '<button type="button" class="vip-claim-copy" onclick="copyVipClaimWx(this)">复制</button></span>' +
      '</span></li>' +
    '<li><span class="step-no">3</span><span>微信回复备注「<b style="color:#fcd34d;">领取7天VIP</b>」并报上注册账号名，管理员核对后把 <b style="color:#fcd34d;">7 天 VIP 激活码</b>发给你。</span></li>' +
    '<li><span class="step-no">4</span><span>到<a href="vip.html" style="color:#7dd3fc;font-weight:700;">开通 VIP 页</a>输入激活码，立即生效。</span></li>';

  document.getElementById('vipClaimActions').innerHTML =
    (user
      ? '<a class="vip-claim-btn primary" href="vip.html">去输入激活码</a>'
      : '<a class="vip-claim-btn primary" href="register.html">立即注册</a>') +
    '<a class="vip-claim-btn ghost" href="free-trial.html">先看看免费实验</a>';

  modal.classList.add('show');
  document.body.style.overflow = 'hidden';
}

function closeVipClaim() {
  var modal = document.getElementById('vipClaimModal');
  if (!modal) return;
  modal.classList.remove('show');
  document.body.style.overflow = '';
}

async function copyVipClaimWx(btn) {
  var ok = await copyText('gelindise');
  btn.textContent = ok ? '已复制 ✓' : '请手动复制';
  setTimeout(function () { btn.textContent = '复制'; }, 1800);
}

// ========== 头像生成 ==========
function generateAvatar(name, size = 40) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');

  const colors = [
    ['#3b82f6','#1d4ed8'], ['#8b5cf6','#6d28d9'], ['#06b6d4','#0891b2'],
    ['#22c55e','#16a34a'], ['#f59e0b','#d97706'], ['#ef4444','#dc2626'],
    ['#ec4899','#db2777'], ['#14b8a6','#0d9488'],
  ];

  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  const [bg, bgDark] = colors[Math.abs(hash) % colors.length];

  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, bg); grad.addColorStop(1, bgDark);
  ctx.beginPath(); ctx.arc(size/2, size/2, size/2, 0, Math.PI * 2);
  ctx.fillStyle = grad; ctx.fill();

  ctx.fillStyle = 'white';
  ctx.font = `bold ${size * 0.46}px -apple-system,sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(name.charAt(0).toUpperCase(), size/2, size/2 + 1);

  return c.toDataURL();
}

// ========== 搜索功能 ==========
var _searchDebounce = null;

function initSearch() {
  var input = document.getElementById('experimentSearch');
  var clearBtn = document.getElementById('searchClear');
  var dropdown = document.getElementById('searchDropdown');
  if (!input) return;

  input.addEventListener('input', function() {
    var q = this.value.trim();
    clearBtn.style.display = q ? 'flex' : 'none';
    clearTimeout(_searchDebounce);
    _searchDebounce = setTimeout(function() { filterExperiments(q); }, 200);
  });

  input.addEventListener('focus', function() {
    if (this.value.trim()) filterExperiments(this.value.trim());
  });

  clearBtn.addEventListener('click', function() {
    input.value = '';
    clearBtn.style.display = 'none';
    clearTimeout(_searchDebounce);
    hideSearchDropdown();
    input.focus();
  });

  // Click outside to close dropdown
  document.addEventListener('click', function(e) {
    if (dropdown && !dropdown.parentElement.contains(e.target)) {
      hideSearchDropdown();
    }
  });
}

function hideSearchDropdown() {
  var dropdown = document.getElementById('searchDropdown');
  if (dropdown) dropdown.style.display = 'none';
}

function filterExperiments(query) {
  var q = query.toLowerCase();
  var dropdown = document.getElementById('searchDropdown');
  var resultsEl = document.getElementById('searchResults');
  var countEl = document.getElementById('searchCount');
  if (!dropdown || !resultsEl) return;

  if (!q) {
    hideSearchDropdown();
    return;
  }

  // Category keyword mapping
  var catMap = {
    '力学': '力 运动 牛顿 惯性 压强 浮力 机械能 杠杆 滑轮 摩擦 弹力 重力 弹簧 抛体 碰撞 平衡 阿基米德 密度',
    '光学': '光 镜 透镜 折射 反射 色散 颜色 小孔 成像 光学',
    '电学': '电 电路 电流 电压 电阻 欧姆 电荷 静电 焦耳 功率 导线 串联 并联 莱顿',
    '磁学': '磁 电磁 洛伦兹 法拉第 电动机 发电机 螺线管 奥斯特 磁铁',
    '声学': '声 音 波 波形 和弦 驻波 傅里叶 麦克风 扬声器 音调 音叉',
    '热学': '热 内能 物态 扩散 温度 膨胀 分子 物态变化',
    '原子': '原子 卢瑟福 电子 元素 核 粒子',
    '浮力': '浮力 阿基米德 浮沉 排开',
    '电与磁': '磁 电磁 洛伦兹 法拉第 电动机 发电机 螺线管 奥斯特 磁铁 电流 磁场',
    '功和能': '功 能 动能 势能 机械能 能量 守恒 转化',
  };

  var searchWords = [q];
  if (catMap[q]) searchWords = catMap[q].split(' ');

  var results = [];
  var allCards = document.querySelectorAll('.grade-content .card');

  allCards.forEach(function(card) {
    var title = (card.querySelector('h4')?.textContent || '').trim();
    var tag = (card.querySelector('.tag')?.textContent || '').trim();
    var icon = (card.querySelector('.card-icon')?.textContent || '').trim();
    var chapter = (card.closest('.chapter')?.querySelector('.chapter-header')?.textContent || '').replace(/[▼▶▸]/g, '').trim();
    var section = (card.closest('.section-item')?.querySelector('.section-header')?.textContent || '').replace(/[▼▶▸]/g, '').trim();
    var cardText = (title + ' ' + tag + ' ' + chapter + ' ' + section).toLowerCase();

    var matches = searchWords.some(function(w) { return cardText.indexOf(w) !== -1; });
    if (!matches) return;

    var onclick = card.getAttribute('onclick') || '';
    var urlMatch = onclick.match(/['\"]([^'\"]+\.html)['\"]/);
    var url = urlMatch ? urlMatch[1] : '';
    var isLocked = card.classList.contains('lock');
    var isVip = tag.indexOf('VIP') !== -1 || tag.indexOf('vip') !== -1;

    results.push({
      title: title,
      icon: icon,
      chapter: chapter,
      section: section,
      url: url,
      isLocked: isLocked,
      isVip: isVip,
      tag: tag
    });
  });

  // Build dropdown HTML
  var html = '';
  for (var i = 0; i < results.length; i++) {
    var r = results[i];
    var escapedUrl = r.url.replace(/'/g, "\\'");
    var action = r.isLocked ? "checkVip('" + escapedUrl + "')" : "openLab('" + escapedUrl + "')";
    var iconHtml = r.icon ? '<span class="search-result-icon">' + r.icon + '</span>' : '';
    var tagClass = r.isVip ? 'vip' : 'free';
    var tagHtml = r.tag ? '<span class="search-result-tag ' + tagClass + '">' + r.tag + '</span>' : '';
    var meta = [r.chapter, r.section].filter(Boolean).join(' · ');

    html += '<div class="search-result-item" onclick="' + action + '" data-url="' + escapedUrl + '">' +
      iconHtml +
      '<div class="search-result-info">' +
        '<div class="search-result-title">' + r.title + '</div>' +
        (meta ? '<div class="search-result-meta">' + meta + '</div>' : '') +
      '</div>' +
      tagHtml +
    '</div>';
  }

  if (!results.length) {
    html = '<div class="search-results-empty">未找到匹配的实验，试试其他关键词</div>';
  }

  resultsEl.innerHTML = html;
  countEl.textContent = results.length > 0 ? '找到 ' + results.length + ' 个实验' : '无匹配结果';
  countEl.style.color = results.length > 0 ? 'var(--secondary)' : '#ef4444';
  dropdown.style.display = 'block';
}

async function getCurrentUser() {
  let name = localStorage.getItem("currentUser");
  if (!name) return null;
  let users = await getUsersFromTable();
  return users[name] || null;
}

async function checkVip(lab) {
  let user = await getCurrentUser();
  if (!user) { alert("请先登录！"); location.href = "login.html"; return; }
  const now = new Date();
  const isVip = user.vip && user.vip !== "普通用户";
  const isExpired = isVip && user.expire !== "永久" && now > new Date(user.expire);
  if (!isVip || isExpired) { alert("⚠️ VIP 权限不足或已过期，请开通"); location.href = "vip.html"; return; }
  openInFrame(lab);
}

function showGrade(btn, gradeId) {
  document.querySelectorAll('.grade-content').forEach(c => c.classList.remove('active'));
  document.getElementById(gradeId).classList.add('active');
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  document.querySelectorAll('.chapter').forEach(ch => ch.classList.remove('active'));
}

function toggleChapter(header) {
  const chapter = header.parentElement;
  const isActive = chapter.classList.contains('active');
  document.querySelectorAll('.chapter').forEach(ch => ch.classList.remove('active'));
  if (!isActive) chapter.classList.add('active');
}

function toggleSection(header) {
  const section = header.parentElement;
  const isActive = section.classList.contains('active');
  section.parentElement.querySelectorAll('.section-item').forEach(s => s.classList.remove('active'));
  if (!isActive) section.classList.add('active');
}

function openInFrame(url) {
  localStorage.setItem('_tk', Date.now());
  var overlay = document.getElementById('labOverlay');
  var frame = document.getElementById('labFrame');
  if (overlay && frame) {
    overlay.style.display = 'block';
    frame.src = url;
    document.body.style.overflow = 'hidden';
  } else {
    window.open(url, '_blank');
  }
}
function closeLab() {
  var overlay = document.getElementById('labOverlay');
  var frame = document.getElementById('labFrame');
  if (overlay) overlay.style.display = 'none';
  if (frame) frame.src = '';
  document.body.style.overflow = '';
}
function openLab(lab) { openInFrame(lab); }

function buyVip(type) {
  let user = localStorage.getItem("currentUser");
  if (!user) { alert("请先登录"); location.href = "login.html"; return; }
  location.href = 'vip.html';
}

async function logout() {
  var user = localStorage.getItem("currentUser");
  var token = localStorage.getItem("sessionToken");
  localStorage.removeItem("currentUser");
  localStorage.removeItem("sessionToken");
  localStorage.removeItem("sessionMeta");
  if (user) {
    try {
      // 多设备：只退当前这一台，别把老师其它教室的设备一起退掉
      await fetch('/api/proxy-user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'logout', username: user, token: token || '' }),
      });
    } catch (e) {
      console.warn("[退出] 请求失败:", e.message);
    }
  }
  location.href = "index.html";
}

async function toggleProfile() {
  const uName = localStorage.getItem("currentUser");
  const users = await getUsersFromTable();
  const user = users[uName];
  if (!user) return;
  let modal = document.getElementById('profileModal');
  if (!modal) {
    modal = document.createElement('div'); modal.id = 'profileModal'; modal.className = 'profile-modal';
    modal.onclick = (e) => { if(e.target === modal) modal.style.display = 'none'; };
    document.body.appendChild(modal);
  }
  const isVip = user.vip && user.vip !== "普通用户";
  const isExpired = isVip && user.expire !== "永久" && new Date() > new Date(user.expire);
  const avatarDataUrl = generateAvatar(uName, 80);
  // 在线设备：终身会员同城最多 5 台设备；普通/月度/年度仍是单设备
  let meta = null;
  try { meta = JSON.parse(localStorage.getItem("sessionMeta") || "null"); } catch (_) { meta = null; }
  let deviceRow = '';
  if (meta && meta.limit) {
    const used = (meta.deviceCount != null ? meta.deviceCount : (meta.ipCount || 0));
    const cnt = used + ' / ' + meta.limit;
    const cityTxt = meta.city ? ('　·　' + meta.city) : '';
    deviceRow = `<div class="profile-info-row"><span>在线设备</span><span>${cnt}${cityTxt}</span></div>`;
    if (meta.limit > 1) {
      deviceRow += `<button class="btn" style="margin-top:0.75rem;width:100%;background:rgba(239,68,68,0.14);color:#f87171;border:1px solid rgba(239,68,68,0.35);font-size:0.85rem;padding:0.6rem;" onclick="dropOtherDevices()">下线其它设备</button>`;
    }
  }
  modal.innerHTML = `<div class="profile-card"><div class="profile-avatar" style="background:none;box-shadow:none;"><img src="${avatarDataUrl}" style="width:80px;height:80px;border-radius:50%;box-shadow:0 0 20px rgba(59,130,246,0.4);"></div><h2>${uName}</h2><p style="color:${isExpired?'#ef4444':(isVip?'#fbbf24':'#94a3b8')};font-weight:bold;">${isExpired?'VIP已到期':(isVip?user.vip:'普通用户')}</p><div class="profile-info-row"><span>账号类型</span><span>${isVip?'VIP会员':'普通会员'}</span></div><div class="profile-info-row"><span>到期时间</span><span>${user.expire||'无'}</span></div>${deviceRow}<button class="btn" style="margin-top:2.5rem;width:100%;" onclick="document.getElementById('profileModal').style.display='none'">关闭</button></div>`;
  modal.style.display = 'flex';
}

// 只保留当前这台设备，其它在线设备全部下线
async function dropOtherDevices() {
  var u = localStorage.getItem("currentUser");
  var t = localStorage.getItem("sessionToken");
  if (!u || !t) { alert("请先登录"); return; }
  if (!confirm("确定让其它设备下线吗？只保留当前这一台。")) return;
  try {
    var r = await fetch('/api/proxy-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'dropOtherSessions', username: u, token: t }),
    });
    var d = await r.json();
    if (!d.success) { alert(d.error || "操作失败，请稍后重试"); return; }
    var m = null;
    try { m = JSON.parse(localStorage.getItem("sessionMeta") || "null"); } catch (_) {}
    if (m) { m.deviceCount = 1; localStorage.setItem("sessionMeta", JSON.stringify(m)); }
    var pm = document.getElementById('profileModal');
    if (pm) pm.style.display = 'none';
    alert("已下线 " + (d.dropped || 0) + " 台设备。");
  } catch (e) {
    alert("网络错误，请稍后重试");
  }
}

window.onload = async function() {
  initParticles();
  initSearch();
  const users = await getUsersFromTable();
  const uName = localStorage.getItem("currentUser");
  const user = uName ? users[uName] : null;
  if (user) {
    let nav = document.querySelector(".nav");
    if (nav) {
      const isVip = user.vip && user.vip !== "普通用户";
      const isExpired = isVip && user.expire !== "永久" && new Date() > new Date(user.expire);
      let vipBadge = isVip ? (isExpired ? `<span style="background:#ef4444;color:white;padding:2px 8px;border-radius:4px;font-size:0.7rem;margin-right:8px;">VIP已到期</span>` : `<span style="background:linear-gradient(135deg,#fbbf24,#d97706);color:white;padding:2px 8px;border-radius:4px;font-size:0.7rem;font-weight:bold;margin-right:8px;box-shadow:0 0 10px rgba(251,191,36,0.5);">💎 VIP</span>`) : `<span style="background:#475569;color:white;padding:2px 8px;border-radius:4px;font-size:0.7rem;margin-right:8px;">普通用户</span>`;
      const avatarDataUrl = generateAvatar(uName);
      nav.innerHTML = `<a href="index.html">首页</a><a href="experiments.html">实验列表</a><a href="fun.html">趣味实验</a><a href="联合开发者.html" style="color:#f7d488;font-weight:700;">联合开发者</a><a href="free-trial.html" style="color:#fbbf24;font-weight:700;">免费体验</a><a href="javascript:void(0)" class="nav-claim" onclick="openVipClaim()">🎁 领取7天VIP</a><a href="vip.html">开通VIP</a><button class="nav-install js-install-entry" type="button" title="把本站添加到桌面，像 App 一样打开">📲 添加到桌面</button><div style="display:inline-flex;align-items:center;margin-left:2rem;padding:0.25rem 1rem 0.25rem 0.25rem;background:rgba(255,255,255,0.05);border-radius:50px;border:1px solid var(--glass-border);cursor:pointer;" onclick="toggleProfile()"><img src="${avatarDataUrl}" style="width:30px;height:30px;border-radius:50%;margin-right:8px;flex-shrink:0;box-shadow:0 0 8px rgba(59,130,246,0.3);">${vipBadge}<div style="display:flex;flex-direction:column;line-height:1.2;"><span style="color:var(--text-main);font-size:0.9rem;font-weight:600;">${uName}</span></div><a href="javascript:logout()" style="color:var(--accent);margin-left:1.2rem;font-size:0.8rem;text-decoration:none;opacity:0.7;" onclick="event.stopPropagation()">[退出]</a></div>`;
      if (isVip && !isExpired) {
        document.querySelectorAll('.card.lock').forEach(card => {
          card.classList.remove('lock');
          const tag = card.querySelector('.tag.vip');
          if (tag) { tag.innerText = "已解锁"; tag.style.background = "rgba(34, 197, 94, 0.2)"; tag.style.color = "#4ade80"; }
        });
      }
      // 在线状态（last_seen）改由 checkSession 的服务端刷新负责
      // —— 原来这里公开调用 updateUser 写 last_seen，等于开放「改任意用户字段」的入口
    }
  }

  // 会话心跳：每 30 秒校验一次（被挤掉 / 被管理员下线 / 异地换城 / 闲置过期都在这里落地）
  // 放在 if(user) 外面 —— 本地用户缓存缺失时也要能发现自己已被踢下线
  startSessionWatch();
};

function startSessionWatch() {
  if (!localStorage.getItem("currentUser") || !localStorage.getItem("sessionToken")) return;
  if (window.__sessionWatchTimer) return;
  window.__sessionWatchTimer = setInterval(async function() {
    var curUser = localStorage.getItem("currentUser");
    var curToken = localStorage.getItem("sessionToken");
    if (!curUser || !curToken) return;
    try {
      var resp = await fetch('/api/proxy-user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'checkSession', username: curUser, token: curToken }),
      });
      var result = await resp.json();
      if (result.valid === false) {
        localStorage.removeItem("currentUser");
        localStorage.removeItem("sessionToken");
        localStorage.removeItem("sessionMeta");
        var expired = result.reason === 'expired';
        alert(expired
          ? "登录状态已过期（长时间未使用），请重新登录。"
          : "您的账号已在其它设备或其它城市登录，当前设备已下线。");
        location.href = "login.html?reason=" + (expired ? 'expired' : 'kicked');
        return;
      }
      // 同步在线设备数（终身会员同城 5 个 IP）
      if (result.session) localStorage.setItem("sessionMeta", JSON.stringify(result.session));
    } catch (e) {}
  }, 30000);
}

function initParticles() {
  const canvas = document.createElement('canvas'); canvas.id = 'particle-canvas'; canvas.style.position = 'fixed'; canvas.style.top = '0'; canvas.style.left = '0'; canvas.style.width = '100%'; canvas.style.height = '100%'; canvas.style.zIndex = '-2'; canvas.style.pointerEvents = 'none'; document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d'); let particles = [];
  function resize() { canvas.width = window.innerWidth; canvas.height = window.innerHeight; }
  window.addEventListener('resize', resize); resize();
  class Particle {
    constructor() { this.reset(); }
    reset() { this.x = Math.random() * canvas.width; this.y = Math.random() * canvas.height; this.vx = (Math.random() - 0.5) * 0.5; this.vy = (Math.random() - 0.5) * 0.5; this.size = Math.random() * 2; this.alpha = Math.random() * 0.5; }
    update() { this.x += this.vx; this.y += this.vy; if (this.x < 0 || this.x > canvas.width || this.y < 0 || this.y > canvas.height) this.reset(); }
    draw() { ctx.fillStyle = `rgba(59, 130, 246, ${this.alpha})`; ctx.beginPath(); ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2); ctx.fill(); }
  }
  for (let i = 0; i < 100; i++) particles.push(new Particle());
  function animate() { ctx.clearRect(0, 0, canvas.width, canvas.height); particles.forEach(p => { p.update(); p.draw(); }); requestAnimationFrame(animate); }
  animate();
}

// ========== 「一键添加到桌面」==========
// Chromium 系（Chrome/Edge/安卓Chrome）走 beforeinstallprompt，点按钮即原生安装；
// 其余浏览器（微信/Safari/Firefox）没有可编程的安装 API，落回分平台图文引导。
// 入口在导航栏，而登录后 window.onload 会用 nav.innerHTML 重绘整个导航，
// 所以点击用事件委托绑定，并在导航变动后重新同步「是否隐藏入口」。
(function () {
  function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
           window.navigator.standalone === true;
  }

  function removeEntries() {
    Array.prototype.forEach.call(document.querySelectorAll('.js-install-entry'), function (el) {
      if (el.parentNode) el.parentNode.removeChild(el);
    });
  }

  var deferredPrompt = null;

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
  });
  window.addEventListener('appinstalled', removeEntries);

  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest && e.target.closest('.js-install-entry');
    if (!el) return;
    e.preventDefault();
    if (deferredPrompt) {
      var p = deferredPrompt;
      deferredPrompt = null;            // prompt() 每次事件只能用一次
      p.prompt();
      if (p.userChoice) {
        p.userChoice.then(function (choice) {
          if (choice && choice.outcome === 'accepted') removeEntries();
        }).catch(function () {});
      }
      return;
    }
    showGuide();
  });

  var GUIDES = {
    'wechat': {
      title: '先跳出微信，再添加到桌面',
      sub: '微信内置浏览器不能添加桌面图标',
      steps: ['点右上角的「···」', '选择「在浏览器打开」', '在浏览器里再点「📲 添加到桌面」']
    },
    'ios-safari': {
      title: '添加到主屏幕',
      sub: 'iPhone / iPad 用 Safari 的分享菜单添加',
      steps: ['点底部中间的「分享」按钮 ⬆️', '在菜单里找到「添加到主屏幕」', '点右上角「添加」']
    },
    'ios-other': {
      title: '请改用 Safari 打开',
      sub: 'iOS 上只有 Safari 能添加主屏幕图标',
      steps: ['复制本页网址', '打开 Safari 粘贴访问', '再点「📲 添加到桌面」按提示操作']
    },
    'android': {
      title: '添加到主屏幕',
      sub: '在安卓浏览器的菜单里添加',
      steps: ['点浏览器右上角菜单「⋮」', '选择「添加到主屏幕」或「安装应用」', '确认即可']
    },
    'desktop-chromium': {
      title: '安装到桌面',
      sub: 'Chrome / Edge 可以像 App 一样安装',
      steps: ['看地址栏右侧有没有「安装」小图标 ⊕，点它', '没有的话点右上角「⋮」菜单', '选「更多工具 → 创建快捷方式」，勾上「在窗口中打开」'],
      tip: '安装后桌面/开始菜单会出现图标，点开即是全屏应用，没有浏览器地址栏。'
    },
    'mac-safari': {
      title: '添加到程序坞',
      sub: 'macOS Safari 可把网页变成 App',
      steps: ['在菜单栏点「文件」', '选择「添加到程序坞」', '起个名字，点「添加」'],
      tip: '此功能需要 Safari 17（macOS Sonoma）及以上。'
    },
    'firefox': {
      title: '建议改用 Chrome / Edge',
      sub: 'Firefox 暂不支持把网页装到桌面',
      steps: ['用 Chrome 或 Edge 打开本页', '点「📲 添加到桌面」一键安装']
    },
    'other': {
      title: '添加到桌面',
      sub: '在浏览器菜单里找相关选项',
      steps: ['打开浏览器菜单', '找「添加到主屏幕」/「安装应用」/「创建快捷方式」', '确认即可']
    }
  };

  function detectEnv() {
    var ua = navigator.userAgent || '';
    if (/MicroMessenger/i.test(ua)) return 'wechat';
    var isIOS = /iPad|iPhone|iPod/.test(ua) ||
                (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (isIOS) {
      var safari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|MicroMessenger/.test(ua);
      return safari ? 'ios-safari' : 'ios-other';
    }
    if (/Android/i.test(ua)) return 'android';
    if (/Firefox|FxiOS/i.test(ua)) return 'firefox';
    if (/Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|OPR/.test(ua)) return 'mac-safari';
    if (/Edg\/|Chrome|Chromium/.test(ua)) return 'desktop-chromium';
    return 'other';
  }

  var overlay = null, card = null;

  function ensureModal() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.className = 'install-modal';
    card = document.createElement('div');
    card.className = 'install-card';
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closeGuide(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeGuide(); });
  }

  function showGuide() {
    ensureModal();
    var g = GUIDES[detectEnv()] || GUIDES['other'];
    card.innerHTML = '<button class="install-close" type="button" aria-label="关闭">×</button>' +
      '<h3>' + g.title + '</h3>' +
      '<div class="install-sub">' + g.sub + '</div>' +
      '<ul class="install-steps">' + g.steps.map(function (s, i) {
        return '<li><span class="step-no">' + (i + 1) + '</span><span>' + s + '</span></li>';
      }).join('') + '</ul>' +
      (g.tip ? '<div class="install-tip">' + g.tip + '</div>' : '') +
      '<button class="btn" type="button" style="width:100%;margin-top:1.3rem;">我知道了</button>';
    overlay.classList.add('show');
    document.body.style.overflow = 'hidden';
    card.querySelector('.install-close').onclick = closeGuide;
    card.querySelector('.btn').onclick = closeGuide;
  }

  function closeGuide() {
    if (!overlay) return;
    overlay.classList.remove('show');
    document.body.style.overflow = '';
  }

  function sync() { if (isStandalone()) removeEntries(); }
  sync();

  var nav = document.querySelector('.nav');
  if (nav && window.MutationObserver) {
    new MutationObserver(sync).observe(nav, { childList: true });
  }

  // 零缓存直通 Service Worker，仅供可安装性判定（失败静默）
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    });
  }
})();
