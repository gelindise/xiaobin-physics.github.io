// Vercel 无服务器函数 - 用户操作代理（服务端执行，避免客户端直接暴露查询）
//
// ============ 安全模型（2026-10 安全整改） ============
//   · 【公开接口】PUBLIC_ACTIONS：只暴露登录 / 注册 / 查本人信息 / 兑换激活码所需的最小能力
//   · 【管理接口】ADMIN_ACTIONS：必须携带 x-admin-token，令牌比对的是【服务端保存】的口令哈希
//     —— 口令来源优先级：数据库 app_settings.admin_password（PBKDF2 哈希）
//        → 环境变量 ADMIN_PASSWORD（明文，兜底）→ 都没有则拒绝（fail-closed）
//   · 【白名单】不在两个名单里的 action 一律 400 —— 防止将来新增接口时被默认暴露
//   · 管理口令【不再】写在前端源码里；admin.html 只负责把口令交给本接口校验
//   · 注册时忽略客户端传来的 vip / expire —— 否则可以自己给自己开永久 VIP
//   · 激活码兑换走服务端 redeemCode（原子占用），前端不再直接改 users / activation_codes
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const crypto = require('crypto');

// 公开接口能看到的字段（不含 email / authCode / password / session_token）
var PUBLIC_FIELDS = 'username,vip,expire,created_at';
var ADMIN_SETTINGS_TABLE = 'app_settings';
var ADMIN_PASSWORD_KEY = 'admin_password';

var PUBLIC_ACTIONS = [
  'login', 'createUser', 'getUserPublic', 'checkSession', 'logout',
  'dropOtherSessions',
  'findByEmail', 'redeemCode', 'resetPasswordByCode', 'verifyAdmin',
  'redeemFunExpCode', 'checkFunExpCode', 'getFunExpChapter',
];
var ADMIN_ACTIONS = [
  'getUser', 'getUsers', 'updateUser', 'updateVIP', 'deleteUser',
  'getSessions', 'kickSession',
  'getActivationCode', 'getAllActivationCodes', 'createActivationCodes',
  'deleteActivationCode', 'updateActivationCode', 'getAdminStats', 'setAdminPassword',
  'createFunExpCodes', 'listFunExpCodes', 'updateFunExpCode', 'deleteFunExpCode',
  'importFunExpChapter', 'listFunExpChapters',
];

// ========== 密码处理 ==========
function hashPassword(password) {
  var salt = crypto.randomBytes(16).toString('hex');
  var hash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  return salt + ':' + hash;
}

function verifyPassword(password, stored) {
  if (!stored || stored.indexOf(':') === -1) {
    // 旧版明文密码（兼容迁移：登录成功时会自动哈希化）
    return stored === password;
  }
  var parts = stored.split(':');
  var salt = parts[0];
  var hash = parts[1];
  var verifyHash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(verifyHash));
  } catch (e) {
    return false;
  }
}

function generateSessionToken() {
  return 'sess_' + crypto.randomBytes(24).toString('hex');
}

function vipExpire(vipType) {
  var now = new Date();
  if (vipType === '7天VIP') { now.setDate(now.getDate() + 7); return now.toISOString().split('T')[0]; }
  if (vipType === '月度VIP') { now.setDate(now.getDate() + 30); return now.toISOString().split('T')[0]; }
  if (vipType === '年度VIP') { now.setDate(now.getDate() + 365); return now.toISOString().split('T')[0]; }
  return '永久';
}

// ========== Supabase 服务端访问 ==========
function svcHeaders(extra) {
  var h = {
    'Content-Type': 'application/json',
    apikey: SUPABASE_SERVICE_KEY,
    Authorization: 'Bearer ' + SUPABASE_SERVICE_KEY,
  };
  if (extra) { for (var k in extra) h[k] = extra[k]; }
  return h;
}
function sbFetch(path, opts) {
  return fetch(SUPABASE_URL + '/rest/v1/' + path, opts || {});
}
// PostgREST 单次请求默认最多返回 1000 行，直接数返回数组长度会在 1000 处封顶。
// 需要真实总数时用 count=exact，从响应的 Content-Range（形如 0-0/1234）里取总数。
// 空结果集时 PostgREST 会回 416 + "Content-Range: */0"，同样从这里取到 0；
// 真出错（无 Content-Range）返回 null，由调用方决定如何提示，不要伪装成 0。
async function sbCount(path) {
  var r = await sbFetch(path, { headers: svcHeaders({ Prefer: 'count=exact', Range: '0-0' }) });
  var cr = r.headers.get('content-range') || '';
  var n = parseInt(cr.split('/')[1], 10);
  return isNaN(n) ? null : n;
}

// ========== 管理员口令 ==========
var _adminHashCache = { value: undefined, at: 0 };
async function getAdminHash(force) {
  var now = Date.now();
  if (!force && _adminHashCache.at && (now - _adminHashCache.at) < 30000) return _adminHashCache.value;
  var value = null;
  try {
    var r = await sbFetch(ADMIN_SETTINGS_TABLE + '?key=eq.' + ADMIN_PASSWORD_KEY + '&select=value', {
      headers: svcHeaders({ Prefer: undefined }),
    });
    if (r.ok) {
      var d = await r.json();
      if (d && d[0] && d[0].value) value = d[0].value;
    }
  } catch (_) {}
  if (!value && process.env.ADMIN_PASSWORD) value = 'plain:' + process.env.ADMIN_PASSWORD;
  _adminHashCache = { value: value, at: now };
  return value;
}

function adminTokenOk(token, stored) {
  if (!stored || !token) return false;
  if (stored.indexOf('plain:') === 0) {
    var expect = stored.slice(6);
    if (expect.length !== token.length) return false;
    try { return crypto.timingSafeEqual(Buffer.from(expect), Buffer.from(token)); } catch (e) { return false; }
  }
  return verifyPassword(token, stored);
}

// ========== 轻量限频（按实例内存，够挡住脚本扫号/撞码） ==========
var _hits = new Map();
function rateLimited(key, limit, windowMs) {
  var now = Date.now();
  if (_hits.size > 5000) _hits.clear();
  var rec = _hits.get(key);
  if (!rec || (now - rec.at) > windowMs) { _hits.set(key, { at: now, n: 1 }); return false; }
  rec.n++;
  return rec.n > limit;
}
function clientIp(req) {
  var h = req.headers || {};
  // 🔴 EdgeOne 在最前面：线上链路是 用户 → EdgeOne → Vercel，
  //    到 Vercel 时 x-forwarded-for 的首段未必是真实客户端（可能是 EdgeOne 节点），
  //    而 EO-Connecting-IP 是 EdgeOne 认定的客户端地址，优先级最高。
  //    都没有时才退到 x-forwarded-for / x-real-ip（直连 Vercel 或本地调试）。
  var raw = h['eo-connecting-ip'] || h['x-forwarded-for'] || h['x-real-ip'] || 'unknown';
  return String(raw).split(',')[0].trim();
}

// ============ 多设备会话（终身会员：同城最多 5 台设备同时在线） ============
//  模型：
//   · 每次登录在 user_sessions 里落一行（token 为主键），checkSession 只认表里的 token
//   · 普通/月度/年度会员：limit = 1 —— 新登录把旧会话全部清掉（与改版前「单设备」一致）
//   · 终身VIP：limit = 5 台【不同设备】。第 6 台登录时自动挤掉「最久没活动」的那一台
//     （按 last_seen 最旧），不打断其它设备
//   · 🔴 计数单位是【设备】不是 IP：同一台设备开 10 个标签算 1 台；
//     不同设备连同一个 wifi（同一出口 IP）算 5 台 —— 早期按 IP 计数会把这种情况全放行。
//     设备标识 = 前端 localStorage 里的 deviceId（同一浏览器共享，无痕/换浏览器算新设备）。
//     老会话没有 device_id（改版前登录的）→ 退回按 IP 计数，兼容。
//   · 异地（新 IP 的城市与在线设备不同）→ 允许登录，但把原城市的设备全部下线（换城）
//   · 城市查不到（第三方接口抖动 / 内网 IP）→ 一律按「同城」处理。
//     宁可少踢一次，也不能因为接口抖动把正在上课的老师集体踢下线。
var SESSION_TTL_MS = 12 * 3600 * 1000;   // 会话闲置 12 小时自动失效
var MULTI_DEVICE_LIMIT = 5;              // 终身会员同城最多 5 台设备同时在线
var LIFETIME_VIP = '终身VIP';

function isLifetime(u) {
  if (!u) return false;
  var vip = String(u.vip || '');
  var exp = String(u.expire || '');
  return vip === LIFETIME_VIP || exp === '永久';
}

function maskIp(ip) {
  var s = String(ip || '');
  if (!s || s === 'unknown') return '未知';
  if (s.indexOf(':') !== -1) return s.split(':').slice(0, 3).join(':') + '::…';
  var p = s.split('.');
  return p.length === 4 ? p[0] + '.' + p[1] + '.*.*' : s;
}

// 一台设备的唯一键：优先 deviceId（前端 localStorage 持久化），没有则退回 IP（兼容老会话）
function deviceKey(s) {
  if (!s) return '';
  if (s.device_id) return 'dev:' + s.device_id;
  return s.ip ? 'ip:' + s.ip : '';
}

function uniqDevices(rows) {
  var out = [];
  (rows || []).forEach(function (x) {
    var k = deviceKey(x);
    if (k && out.indexOf(k) === -1) out.push(k);
  });
  return out;
}

// checkSession 的「重活」节流：每台设备 5 分钟才统计一次在线 IP / 同步 users.last_seen。
// 按实例内存记，多实例时实际频率会高一些，但都远低于「每 30 秒一次」。
var _heavyAt = new Map();
function heavyDue(token) {
  var now = Date.now();
  var last = _heavyAt.get(token) || 0;
  if (now - last < 5 * 60 * 1000) return false;
  if (_heavyAt.size > 5000) _heavyAt.clear();
  _heavyAt.set(token, now);
  return true;
}

// —— IP → 城市（带进程内缓存，避免每次登录都打第三方）——
var _geoCache = new Map();
var _geoDownUntil = 0;
var GEO_TTL_MS = 12 * 3600 * 1000;

function normCity(s) {
  return String(s || '').toLowerCase().replace(/[\s\-_.·]/g, '').replace(/(市|省|自治区|特别行政区|地区)$/, '');
}

function fetchJson(url, ms) {
  var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, ms);
  return fetch(url, { signal: ctrl ? ctrl.signal : undefined, headers: { 'User-Agent': 'xiaobin-physics/1.0' } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .catch(function () { return null; })
    .then(function (d) { clearTimeout(timer); return d; });
}

async function geoOf(ip) {
  if (!ip || ip === 'unknown') return { key: '', label: '', weak: true };
  var hit = _geoCache.get(ip);
  if (hit && (Date.now() - hit.at) < GEO_TTL_MS) return hit.value;

  var value = null;
  // 主：ip-api.com（45 次/分，免费版只走 http）。城市名稳定，同城判定就靠它。
  if (Date.now() > _geoDownUntil) {
    var d1 = await fetchJson('http://ip-api.com/json/' + encodeURIComponent(ip) + '?lang=zh-CN&fields=status,country,regionName,city', 1800);
    if (d1 && d1.status === 'success') {
      var c1 = d1.city || d1.regionName || d1.country || '';
      value = { key: normCity(c1), label: String(c1 || ''), weak: false };
    } else if (d1 && d1.status === 'fail' && /quota|limit|reserved|private/i.test(String(d1.message || ''))) {
      _geoDownUntil = Date.now() + 60000;   // 被限频就歇一分钟，别把登录拖慢
    }
  }
  // 备：ipapi.co（https）。城市名可能是英文，所以标记 weak —— 只用于显示，不用于踢人
  if (!value) {
    var d2 = await fetchJson('https://ipapi.co/' + encodeURIComponent(ip) + '/json/', 1800);
    if (d2 && d2.city) value = { key: normCity(d2.city), label: String(d2.city), weak: true };
  }
  if (!value) value = { key: '', label: '', weak: true };

  if (_geoCache.size > 3000) _geoCache.clear();
  _geoCache.set(ip, { at: Date.now(), value: value });
  return value;
}

// —— user_sessions 读写 ——
// 返回 null = 表不可用（还没执行 SQL / 数据库异常）⇒ 调用方降级为旧的单设备模式，
// 绝不能因为新表没建就让所有人都登不进来。
async function loadSessions(username) {
  // 🔴 用 select=* 而不是列名清单：device_id 是后加的列，
  //    写死列名时如果还没 ALTER，整个查询会报错 → 降级成单设备（等于功能失效）。
  var r = await sbFetch('user_sessions?username=eq.' + encodeURIComponent(username) +
    '&select=*&order=last_seen.asc',
    { headers: svcHeaders({ Prefer: undefined }) });
  if (!r.ok) return null;
  var rows = await r.json();
  var now = Date.now();
  var live = [];
  var stale = false;
  (rows || []).forEach(function (x) {
    var t = x.last_seen ? new Date(x.last_seen).getTime() : 0;
    if (now - t < SESSION_TTL_MS) live.push(x); else stale = true;
  });
  if (stale) pruneSessions(username);
  return live;
}

function pruneSessions(username) {
  var cutoff = new Date(Date.now() - SESSION_TTL_MS).toISOString();
  sbFetch('user_sessions?username=eq.' + encodeURIComponent(username) + '&last_seen=lt.' + encodeURIComponent(cutoff), {
    method: 'DELETE', headers: svcHeaders({ Prefer: 'return=minimal' }),
  }).catch(function () {});
}

// 清空该账号全部会话。顺手把 users.session_token 置空 —— 否则旧 token 会通过
// checkSession 的「改版前旧 token 迁移」分支被复活，等于踢了又没踢。
async function clearSessions(username) {
  var n = 0;
  try {
    var r = await sbFetch('user_sessions?username=eq.' + encodeURIComponent(username), {
      method: 'DELETE', headers: svcHeaders({ Prefer: 'return=representation' }),
    });
    if (r.ok) { var d = await r.json(); n = Array.isArray(d) ? d.length : 0; }
    await sbFetch('users?username=eq.' + encodeURIComponent(username), {
      method: 'PATCH', headers: svcHeaders({ Prefer: 'return=minimal' }),
      body: JSON.stringify({ session_token: null }),
    });
  } catch (_) {}
  return n;
}

async function deleteSession(username, token) {
  var ok = false;
  try {
    var r = await sbFetch('user_sessions?token=eq.' + encodeURIComponent(token) + '&username=eq.' + encodeURIComponent(username), {
      method: 'DELETE', headers: svcHeaders({ Prefer: 'return=minimal' }),
    });
    ok = r.ok;
    await sbFetch('users?username=eq.' + encodeURIComponent(username) + '&session_token=eq.' + encodeURIComponent(token), {
      method: 'PATCH', headers: svcHeaders({ Prefer: 'return=minimal' }),
      body: JSON.stringify({ session_token: null }),
    });
  } catch (_) {}
  return ok;
}
function readToken(req) {
  var h = req.headers || {};
  return String(h['x-admin-token'] || h['X-Admin-Token'] || (req.body && req.body.adminToken) || '');
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-token');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const action = req.method === 'GET' ? req.query.action : (req.body && req.body.action);
    if (!action) return res.status(400).json({ error: '缺少 action 参数' });

    // ---------- 白名单 + 管理鉴权 ----------
    var isAdminAction = ADMIN_ACTIONS.indexOf(action) !== -1;
    if (!isAdminAction && PUBLIC_ACTIONS.indexOf(action) === -1) {
      return res.status(400).json({ error: '未知 action: ' + action });
    }
    if (isAdminAction) {
      var stored = await getAdminHash();
      if (!stored) {
        return res.status(503).json({
          error: '服务端尚未配置管理员密码。二选一：① 执行 outputs/security-hardening.sql 建 app_settings 表（推荐，同时会关闭激活码与用户列表的匿名可读）；② 在 Vercel 设置环境变量 ADMIN_PASSWORD 后重新部署（无需建表）',
        });
      }
      if (!adminTokenOk(readToken(req), stored)) {
        return res.status(401).json({ error: '管理员身份校验失败，请重新登录后台' });
      }
    }

    // ========== 校验管理员口令（后台登录用） ==========
    if (action === 'verifyAdmin') {
      // 后台登录是口令爆破的唯一入口，必须限速（与 login / redeemCode 同一套计数器）。
      // 注意：这是单实例内存计数，Vercel 多实例下只是抬高爆破成本，不能替代强口令。
      if (rateLimited('verifyAdmin:' + clientIp(req), 8, 10 * 60 * 1000)) {
        return res.status(429).json({ error: '尝试次数过多，请 10 分钟后再试' });
      }
      var s = await getAdminHash();
      if (!s) {
        return res.status(503).json({
          error: '服务端尚未配置管理员密码。二选一：① 执行 outputs/security-hardening.sql 建 app_settings 表（推荐，同时会关闭激活码与用户列表的匿名可读）；② 在 Vercel 设置环境变量 ADMIN_PASSWORD 后重新部署（无需建表）',
        });
      }
      if (!adminTokenOk(readToken(req), s)) {
        return res.status(401).json({ error: '密码错误' });
      }
      return res.json({ success: true });
    }

    // ========== 修改管理员口令（需要当前口令） ==========
    if (action === 'setAdminPassword') {
      var np = req.body && req.body.newPassword;
      if (!np || String(np).length < 6) return res.status(400).json({ error: '新密码至少需要 6 位' });
      var newHash = hashPassword(String(np));
      var w = await sbFetch(ADMIN_SETTINGS_TABLE, {
        method: 'POST',
        headers: svcHeaders({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
        body: JSON.stringify({ key: ADMIN_PASSWORD_KEY, value: newHash, updated_at: new Date().toISOString() }),
      });
      if (!w.ok) return res.status(502).json({ error: '保存失败: ' + (await w.text()) });
      _adminHashCache = { value: newHash, at: Date.now() };
      return res.json({ success: true });
    }

    // ========== 查询单个用户（含敏感字段，仅管理员使用） ==========
    if (action === 'getUser') {
      const username = req.method === 'GET' ? req.query.username : (req.body && req.body.username);
      if (!username) return res.status(400).json({ error: '缺少 username' });
      const url = 'users?username=eq.' + encodeURIComponent(username) + '&select=*';
      const r = await sbFetch(url, { headers: svcHeaders({ Prefer: undefined }) });
      if (!r.ok) return res.status(502).json({ error: '查询失败: ' + (await r.text()) });
      const data = await r.json();
      return res.json({ success: true, user: data[0] || null });
    }

    // ========== 获取所有用户（仅管理员；不返回密码哈希与令牌） ==========
    if (action === 'getUsers') {
      const url = 'users?select=username,vip,expire,email,created_at,last_seen&order=username.asc';
      const r = await sbFetch(url, { headers: svcHeaders({ Prefer: undefined }) });
      if (!r.ok) return res.status(502).json({ error: '查询失败: ' + (await r.text()) });
      const data = await r.json();
      return res.json({ success: true, users: data });
    }

    // ========== 获取用户公开信息（不含邮箱/密码/令牌，前端使用） ==========
    if (action === 'getUserPublic') {
      const username = (req.body && req.body.username) || req.query.username;
      if (!username) return res.status(400).json({ error: '缺少 username' });
      const url = 'users?username=eq.' + encodeURIComponent(username) + '&select=' + PUBLIC_FIELDS;
      const r = await sbFetch(url, { headers: svcHeaders({ Prefer: undefined }) });
      if (!r.ok) return res.status(502).json({ error: '查询失败: ' + (await r.text()) });
      const data = await r.json();
      return res.json({ success: true, user: data[0] || null });
    }

    // ========== 按邮箱查找账号（找回密码用，只返回用户名） ==========
    if (action === 'findByEmail') {
      const email = req.body && req.body.email;
      if (!email) return res.status(400).json({ error: '缺少 email' });
      const ip = clientIp(req);
      if (rateLimited('findByEmail:' + ip, 20, 10 * 60 * 1000)) {
        return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
      }
      const url = 'users?email=eq.' + encodeURIComponent(email) + '&select=username';
      const r = await sbFetch(url, { headers: svcHeaders({ Prefer: undefined }) });
      if (!r.ok) return res.status(502).json({ error: '查询失败: ' + (await r.text()) });
      const data = await r.json();
      return res.json({ success: true, users: data || [] });
    }

    // ========== 创建用户（服务端密码哈希；忽略客户端传来的 vip/expire） ==========
    if (action === 'createUser') {
      const ip = clientIp(req);
      if (rateLimited('createUser:' + ip, 15, 60 * 60 * 1000)) {
        return res.status(429).json({ error: '注册过于频繁，请稍后再试' });
      }
      const body = (req.body && req.body.data) || req.body || {};
      var username = body.username;
      var password = body.password;
      var email = body.email || '';
      if (!username || !password) return res.status(400).json({ error: '缺少 username 或 password' });
      var url = 'users';
      var r = await sbFetch(url, {
        method: 'POST',
        headers: svcHeaders({ Prefer: 'return=representation' }),
        body: JSON.stringify({
          username: username,
          password: hashPassword(password),
          email: email,
          // 🔴 固定为普通用户：绝不能采用客户端传来的 vip / expire
          vip: '普通用户',
          expire: '',
          last_seen: new Date().toISOString(),
        }),
      });
      if (!r.ok) {
        var text = await r.text();
        if (text.indexOf('duplicate') !== -1 || text.indexOf('23505') !== -1) {
          return res.status(409).json({ error: '用户名已存在' });
        }
        return res.status(502).json({ error: '创建失败: ' + text });
      }
      var data = await r.json();
      // 返回不含密码的用户信息
      var user = Array.isArray(data) ? data[0] : data;
      if (user) { delete user.password; delete user.session_token; }
      return res.json({ success: true, user: user });
    }

    // ========== 登录（服务端验证密码 + 生成 session_token） ==========
    if (action === 'login') {
      var ip2 = clientIp(req);
      if (rateLimited('login:' + ip2, 30, 10 * 60 * 1000)) {
        return res.status(429).json({ error: '尝试过于频繁，请稍后再试' });
      }
      var loginName = req.body && req.body.username;
      var loginPwd = req.body && req.body.password;
      if (!loginName || !loginPwd) return res.status(400).json({ error: '缺少 username 或 password' });

      var url2 = 'users?username=eq.' + encodeURIComponent(loginName) + '&select=*';
      var r2 = await sbFetch(url2, { headers: svcHeaders({ Prefer: undefined }) });
      if (!r2.ok) return res.status(502).json({ error: '查询失败: ' + (await r2.text()) });
      var data2 = await r2.json();
      var userData = data2 && data2[0] ? data2[0] : null;

      if (!userData) {
        return res.status(401).json({ error: '用户不存在' });
      }

      if (!verifyPassword(loginPwd, userData.password)) {
        return res.status(401).json({ error: '密码错误' });
      }

      // 兼容迁移：如果旧版明文密码，验证通过后哈希化并更新
      var storedPwd = userData.password || '';
      if (storedPwd.indexOf(':') === -1) {
        console.log('[proxy-user] migrating plaintext password for:', loginName);
        var hashed = hashPassword(loginPwd);
        await sbFetch('users?username=eq.' + encodeURIComponent(loginName), {
          method: 'PATCH',
          headers: svcHeaders({ Prefer: 'return=minimal' }),
          body: JSON.stringify({ password: hashed }),
        });
      }

      // ===== 会话判定：IP 归属地 + 现有在线设备，两个查询并行 =====
      var deviceId = String((req.body && req.body.deviceId) || '').trim().slice(0, 64);
      var myKey = deviceId ? ('dev:' + deviceId) : (ip2 && ip2 !== 'unknown' ? 'ip:' + ip2 : '');

      var pair = await Promise.all([geoOf(ip2), loadSessions(loginName)]);
      var city = pair[0];
      var sessions = pair[1];
      var degraded = (sessions === null);   // 表不可用 → 旧单设备模式
      if (degraded) sessions = [];

      var lifetime = isLifetime(userData);
      var limit = lifetime ? MULTI_DEVICE_LIMIT : 1;
      var kicked = 0;        // 被下线的旧会话数
      var evicted = null;    // 被挤掉的那台（第 6 台设备登录时）

      if (!degraded && limit === 1) {
        // 非终身会员：单设备，新登录把旧会话全部清掉（与改版前一致）
        if (sessions.length) kicked = await clearSessions(loginName);
        sessions = [];
      } else if (!degraded) {
        // ① 异地判定：在线设备的城市（只认强结果）与本次登录城市不同 ⇒ 换城
        var strongCities = [];
        sessions.forEach(function (s) {
          if (s.city_key && !s.city_weak && strongCities.indexOf(s.city_key) === -1) strongCities.push(s.city_key);
        });
        if (city.key && !city.weak && strongCities.length === 1 && strongCities[0] !== city.key) {
          kicked = await clearSessions(loginName);   // 原城市的设备全部下线
          sessions = [];
        }

        // ② 设备数上限：满 5 台再来第 6 台 ⇒ 挤掉「最久没活动」的那台
        //    （用 while 而不是 if：万一历史上积了 6、7 台，一次登录也要收敛到 5 台）
        var guard = 0;
        while (guard++ < 12) {
          var devList = uniqDevices(sessions);
          if (!myKey || devList.indexOf(myKey) !== -1 || devList.length < limit) break;
          var victimKey = devList[0];            // last_seen.asc ⇒ 第 0 个就是最久没动的
          var victims = sessions.filter(function (s) { return deviceKey(s) === victimKey; });
          for (var vi = 0; vi < victims.length; vi++) {
            await deleteSession(loginName, victims[vi].token);
            kicked++;
          }
          evicted = { ip: maskIp(victims.length ? victims[0].ip : ''), lastSeen: victims.length ? victims[0].last_seen : '' };
          sessions = sessions.filter(function (s) { return deviceKey(s) !== victimKey; });
        }
      }

      // ===== 落库：新会话 =====
      var sessionToken = generateSessionToken();
      var nowIso = new Date().toISOString();

      // 同一台设备重新登录：先清掉它之前的旧会话，避免同一设备在表里堆多行
      // （device_id 列还不存在时这里会 400，吞掉即可，不影响主流程）
      if (!degraded && deviceId) {
        try {
          await sbFetch('user_sessions?username=eq.' + encodeURIComponent(loginName) +
            '&device_id=eq.' + encodeURIComponent(deviceId), {
            method: 'DELETE', headers: svcHeaders({ Prefer: 'return=minimal' }),
          });
        } catch (_) {}
      }

      if (!degraded) {
        var newRow = {
          token: sessionToken,
          username: loginName,
          ip: ip2,
          city_key: city.key || '',
          city_label: city.label || '',
          city_weak: !!city.weak,
          ua: String((req.headers && req.headers['user-agent']) || '').slice(0, 200),
          created_at: nowIso,
          last_seen: nowIso,
        };
        if (deviceId) newRow.device_id = deviceId;

        var ins = await sbFetch('user_sessions', {
          method: 'POST',
          headers: svcHeaders({ Prefer: 'return=minimal' }),
          body: JSON.stringify(newRow),
        });
        if (!ins.ok) {
          var err1 = await ins.text();
          // device_id 列还没加（ALTER 未执行）→ 去掉该列重试，退回按 IP 计数。
          // 这样「先部署后改表」也不会把功能整个打回单设备模式。
          if (deviceId) {
            delete newRow.device_id;
            ins = await sbFetch('user_sessions', {
              method: 'POST',
              headers: svcHeaders({ Prefer: 'return=minimal' }),
              body: JSON.stringify(newRow),
            });
            if (ins.ok) {
              deviceId = '';
              myKey = ip2 && ip2 !== 'unknown' ? 'ip:' + ip2 : '';
              console.warn('[proxy-user] device_id 列不存在，本次按 IP 计数（请执行 ALTER TABLE）');
            } else {
              console.warn('[proxy-user] user_sessions 写入失败（去掉 device_id 重试仍失败）:', err1, await ins.text());
            }
          } else {
            console.warn('[proxy-user] user_sessions 写入失败，本次降级为单设备:', err1);
          }
        }
        if (!ins.ok) degraded = true;
      }

      await sbFetch('users?username=eq.' + encodeURIComponent(loginName), {
        method: 'PATCH',
        headers: svcHeaders({ Prefer: 'return=minimal' }),
        body: JSON.stringify({ session_token: sessionToken, last_seen: nowIso }),
      });

      var deviceCount = 1;
      if (!degraded) {
        deviceCount = uniqDevices(sessions.concat([{ device_id: deviceId, ip: ip2 }])).length;
      }

      return res.json({
        success: true,
        token: sessionToken,
        user: {
          username: userData.username,
          vip: userData.vip || '普通用户',
          expire: userData.expire || '',
          email: userData.email || '',
        },
        session: {
          limit: limit,
          deviceCount: deviceCount,
          ip: maskIp(ip2),
          city: city.label || '',
          multi: limit > 1,
          degraded: degraded,
          kicked: kicked,
          evicted: evicted,
        },
      });
    }

    // ========== 退出登录 ==========
    if (action === 'logout') {
      var logoutName = req.body && req.body.username;
      var logoutToken = req.body && req.body.token;
      if (!logoutName) return res.status(400).json({ error: '缺少 username' });
      if (logoutToken) {
        // 多设备下只能退自己那一台，不能把别的设备一起退掉
        await deleteSession(logoutName, logoutToken);
      } else {
        await clearSessions(logoutName);   // 旧客户端不带 token → 保持原来的「全退」语义
      }
      return res.json({ success: true });
    }

    // ========== 校验会话（顺带刷新在线时间） ==========
    if (action === 'checkSession') {
      var csName = req.body && req.body.username;
      var csToken = req.body && req.body.token;
      if (!csName || !csToken) return res.status(400).json({ error: '缺少 username 或 token' });

      var sr = await sbFetch('user_sessions?token=eq.' + encodeURIComponent(csToken) +
        '&username=eq.' + encodeURIComponent(csName) +
        '&select=*', { headers: svcHeaders({ Prefer: undefined }) });

      if (sr.ok) {
        var rows = await sr.json();
        if (rows && rows.length) {
          var me = rows[0];
          var age = me.last_seen ? (Date.now() - new Date(me.last_seen).getTime()) : 0;
          if (age > SESSION_TTL_MS) {
            await deleteSession(csName, csToken);
            return res.json({ valid: false, reason: 'expired' });
          }
          // 心跳每 30 秒一次：只写本会话的 last_seen（1 次写）。
          // 「统计在线 IP 数 + 同步 users.last_seen + 查 VIP」每 5 分钟才做一次 ——
          // 否则 5 台设备 = 每分钟 20 次多余查询，白烧 Supabase 配额。
          try {
            await sbFetch('user_sessions?token=eq.' + encodeURIComponent(csToken), {
              method: 'PATCH', headers: svcHeaders({ Prefer: 'return=minimal' }),
              body: JSON.stringify({ last_seen: new Date().toISOString() }),
            });
          } catch (_) {}
          if (!heavyDue(csToken)) return res.json({ valid: true });

          var liveRes = await sbFetch('user_sessions?username=eq.' + encodeURIComponent(csName) + '&select=*', {
            headers: svcHeaders({ Prefer: undefined }),
          });
          var liveRows = liveRes.ok ? await liveRes.json() : [];
          var nowMs = Date.now();
          var liveDevs = [];
          (liveRows || []).forEach(function (x) {
            var t = x.last_seen ? new Date(x.last_seen).getTime() : 0;
            if (nowMs - t < SESSION_TTL_MS) {
              var k = deviceKey(x);
              if (k && liveDevs.indexOf(k) === -1) liveDevs.push(k);
            }
          });
          var nowIso2 = new Date().toISOString();
          try {
            await sbFetch('users?username=eq.' + encodeURIComponent(csName), {
              method: 'PATCH', headers: svcHeaders({ Prefer: 'return=minimal' }),
              body: JSON.stringify({ last_seen: nowIso2 }),
            });
          } catch (_) {}
          var ur0 = await sbFetch('users?username=eq.' + encodeURIComponent(csName) + '&select=vip,expire', { headers: svcHeaders({ Prefer: undefined }) });
          var uu0 = ur0.ok ? await ur0.json() : [];
          var life0 = isLifetime(uu0 && uu0[0]);
          return res.json({
            valid: true,
            session: {
              limit: life0 ? MULTI_DEVICE_LIMIT : 1,
              deviceCount: liveDevs.length,
              ip: maskIp(me.ip),
              city: me.city_label || '',
              multi: life0,
            },
          });
        }

        // token 不在表里：可能是改版前登录的旧 token。
        // 只在 users.session_token 正好等于它时才认（说明它仍是「最后一台」），
        // 认完立刻补一行正式会话 —— 否则老用户全部要重新登录一次。
        var lur = await sbFetch('users?username=eq.' + encodeURIComponent(csName) + '&select=session_token', {
          headers: svcHeaders({ Prefer: undefined }),
        });
        var luRows = lur.ok ? await lur.json() : [];
        var legacyToken = luRows && luRows[0] ? luRows[0].session_token : null;
        if (legacyToken && legacyToken === csToken) {
          var lip = clientIp(req);
          var lcity = await geoOf(lip);
          var lnow = new Date().toISOString();
          await sbFetch('user_sessions', {
            method: 'POST',
            headers: svcHeaders({ Prefer: 'return=minimal' }),
            body: JSON.stringify({
              token: csToken, username: csName, ip: lip,
              city_key: lcity.key || '', city_label: lcity.label || '', city_weak: !!lcity.weak,
              ua: String((req.headers && req.headers['user-agent']) || '').slice(0, 200),
              created_at: lnow, last_seen: lnow,
            }),
          });
          return res.json({ valid: true, migrated: true });
        }
        return res.json({ valid: false, reason: 'kicked' });
      }

      // 表不可用 → 退回旧的单值 token 校验（保证降级期间不掉线）
      var url3 = 'users?username=eq.' + encodeURIComponent(csName) + '&select=session_token';
      var r3 = await sbFetch(url3, { headers: svcHeaders({ Prefer: undefined }) });
      if (!r3.ok) return res.status(502).json({ error: '查询失败: ' + (await r3.text()) });
      var data3 = await r3.json();
      var serverToken = data3 && data3[0] ? data3[0].session_token : null;
      if (serverToken && serverToken !== csToken) {
        return res.json({ valid: false, reason: 'kicked' });
      }
      if (serverToken && serverToken === csToken) {
        try {
          await sbFetch('users?username=eq.' + encodeURIComponent(csName), {
            method: 'PATCH',
            headers: svcHeaders({ Prefer: 'return=minimal' }),
            body: JSON.stringify({ last_seen: new Date().toISOString() }),
          });
        } catch (_) {}
      }
      return res.json({ valid: true, degraded: true });
    }

    // ========== 下线本账号其它设备（本人自助，需持有有效 token） ==========
    if (action === 'dropOtherSessions') {
      var doName = req.body && req.body.username;
      var doToken = req.body && req.body.token;
      if (!doName || !doToken) return res.status(400).json({ error: '缺少 username 或 token' });
      var dchk = await sbFetch('user_sessions?token=eq.' + encodeURIComponent(doToken) + '&username=eq.' + encodeURIComponent(doName) + '&select=token', {
        headers: svcHeaders({ Prefer: undefined }),
      });
      var dRows = dchk.ok ? await dchk.json() : [];
      if (!dRows || !dRows.length) return res.status(401).json({ error: '当前会话已失效，请重新登录' });
      var del = await sbFetch('user_sessions?username=eq.' + encodeURIComponent(doName) + '&token=neq.' + encodeURIComponent(doToken), {
        method: 'DELETE', headers: svcHeaders({ Prefer: 'return=representation' }),
      });
      var delRows = del.ok ? await del.json() : [];
      return res.json({ success: true, dropped: Array.isArray(delRows) ? delRows.length : 0 });
    }

    // ========== 兑换激活码（服务端原子占用；取代前端直接改表） ==========
    if (action === 'redeemCode') {
      var rip = clientIp(req);
      if (rateLimited('redeem:' + rip, 12, 10 * 60 * 1000)) {
        return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
      }
      var rcName = String((req.body && req.body.username) || '').trim();
      var rcCode = String((req.body && req.body.code) || '').trim().toUpperCase().replace(/[\s-]/g, '');
      var rcType = String((req.body && req.body.vipType) || '').trim();
      if (!rcName || !rcCode) return res.status(400).json({ error: '缺少 username 或 code' });

      // 1) 用户必须存在
      var uRes = await sbFetch('users?username=eq.' + encodeURIComponent(rcName) + '&select=*', {
        headers: svcHeaders({ Prefer: undefined }),
      });
      if (!uRes.ok) return res.status(502).json({ error: '查询用户失败' });
      var uRows = await uRes.json();
      if (!uRows || !uRows.length) return res.status(404).json({ error: '用户不存在，请先注册账号' });
      var uRow = uRows[0];

      // 2) 新机制：activation_codes
      var cRes = await sbFetch('activation_codes?code=eq.' + encodeURIComponent(rcCode) + '&select=*', {
        headers: svcHeaders({ Prefer: undefined }),
      });
      var cRows = cRes.ok ? await cRes.json() : [];
      var vipType = null;

      if (cRows && cRows.length) {
        var rec = cRows[0];
        if (rec.status !== 'unused') {
          return res.status(409).json({ error: '此激活码已被使用' });
        }
        vipType = rec.vip_type;
        if (rcType && rcType !== vipType) {
          return res.status(409).json({ error: '此激活码是「' + vipType + '」专用，与所选套餐不匹配' });
        }
        // 原子占用：只有 status 仍为 unused 时才会被改到，拿不到行说明被别人抢先
        var claim = await sbFetch('activation_codes?code=eq.' + encodeURIComponent(rcCode) + '&status=eq.unused', {
          method: 'PATCH',
          headers: svcHeaders({ Prefer: 'return=representation' }),
          body: JSON.stringify({ status: 'used', used_by: rcName, used_at: new Date().toISOString() }),
        });
        var claimed = claim.ok ? await claim.json() : [];
        if (!claimed || !claimed.length) {
          return res.status(409).json({ error: '此激活码刚刚被使用，请换一个' });
        }
      } else {
        // 3) 兼容旧数据：users.authCode（该列若不存在则自然走到「激活码无效」）
        var legacy = String(uRow.authCode || '').trim().toUpperCase().replace(/[\s-]/g, '');
        if (!legacy || legacy !== rcCode) {
          return res.status(404).json({ error: '激活码无效' });
        }
        vipType = rcType || '月度VIP';
      }

      var exp = vipExpire(vipType);
      var pRes = await sbFetch('users?username=eq.' + encodeURIComponent(rcName), {
        method: 'PATCH',
        headers: svcHeaders({ Prefer: 'return=minimal' }),
        body: JSON.stringify({ vip: vipType, expire: exp }),
      });
      if (!pRes.ok) return res.status(502).json({ error: 'VIP 更新失败: ' + (await pRes.text()) });

      return res.json({ success: true, vip: vipType, expire: exp });
    }

    // ========== 趣味实验「玩」全攻略 · 解锁码兑换（公开，凭码免登录） ==========
    //   码由后台生成，表里只放随机码，不含任何可推算规律。
    //   一次兑换会把「设备号」写进 funexp_bindings，同设备重复兑换幂等。
    if (action === 'redeemFunExpCode') {
      var feIp = clientIp(req);
      if (rateLimited('funexp:' + feIp, 15, 10 * 60 * 1000)) {
        return res.status(429).json({ error: '尝试次数过多，请 10 分钟后再试' });
      }
      var feCode = String((req.body && req.body.code) || '').toUpperCase().replace(/[\s-]/g, '');
      var feDevice = String((req.body && req.body.device) || '').trim().slice(0, 64);
      if (!feCode || !feDevice) return res.status(400).json({ error: '缺少 code 或 device' });

      var feRes = await sbFetch('funexp_codes?code=eq.' + encodeURIComponent(feCode) + '&select=*', {
        headers: svcHeaders({ Prefer: undefined }),
      });
      if (!feRes.ok) return res.status(502).json({ error: '解锁服务暂时不可用：' + (await feRes.text()) });
      var feRows = await feRes.json();
      if (!feRows || !feRows.length) {
        return res.status(404).json({ error: '解锁码不存在，请检查是否输错' });
      }
      var feRec = feRows[0];
      if (feRec.status === 'disabled') {
        return res.status(409).json({ error: '这个解锁码已被停用，请联系老师' });
      }
      if (feRec.expires_at && new Date(feRec.expires_at).getTime() < Date.now()) {
        return res.status(409).json({ error: '这个解锁码已过期，请联系老师' });
      }

      // 这台设备是否已经绑过（幂等：换网络、清 localStorage 后重输同一个码不会多占名额）
      var bindRes = await sbFetch(
        'funexp_bindings?code=eq.' + encodeURIComponent(feCode) +
        '&device=eq.' + encodeURIComponent(feDevice) + '&select=id',
        { headers: svcHeaders({ Prefer: undefined }) }
      );
      var feBound = bindRes.ok ? await bindRes.json() : [];
      // 已绑定设备总数
      var allRes = await sbFetch(
        'funexp_bindings?code=eq.' + encodeURIComponent(feCode) + '&select=id',
        { headers: svcHeaders({ Prefer: undefined }) }
      );
      var feAll = allRes.ok ? await allRes.json() : [];
      var feUsed = (feAll || []).length;
      var feLimit = Math.max(1, Number(feRec.device_limit) || 1);

      if (!(feBound && feBound.length)) {
        if (feUsed >= feLimit) {
          return res.status(409).json({
            error: '这个解锁码已经绑定了 ' + feUsed + ' 台设备，无法再解锁（如需换设备请联系老师）',
          });
        }
        var insRes = await sbFetch('funexp_bindings', {
          method: 'POST',
          headers: svcHeaders({ Prefer: 'return=minimal' }),
          body: JSON.stringify([{ code: feCode, device: feDevice }]),
        });
        if (!insRes.ok) return res.status(502).json({ error: '绑定设备失败：' + (await insRes.text()) });
        feUsed += 1;
        await sbFetch('funexp_codes?id=eq.' + encodeURIComponent(feRec.id), {
          method: 'PATCH',
          headers: svcHeaders({ Prefer: 'return=minimal' }),
          body: JSON.stringify({ used_count: feUsed, last_used_at: new Date().toISOString() }),
        });
      }

      return res.json({
        success: true,
        code: feRec.code,
        note: feRec.note || '',
        expires_at: feRec.expires_at || null,
        device_limit: feLimit,
        used_count: feUsed,
      });
    }

    // ========== 趣味实验解锁码：本机复核（公开） ==========
    //   用途：码被停用 / 删除 / 过期后，已解锁的设备下次打开就失效。
    //   只认「已绑定该设备」的码，避免把复核接口当成绕过设备上限的入口。
    if (action === 'checkFunExpCode') {
      var ckCode = String((req.body && req.body.code) || '').toUpperCase().replace(/[\s-]/g, '');
      var ckDevice = String((req.body && req.body.device) || '').trim().slice(0, 64);
      if (!ckCode || !ckDevice) return res.status(400).json({ valid: false, error: '缺少 code 或 device' });
      var ckRes = await sbFetch('funexp_codes?code=eq.' + encodeURIComponent(ckCode) + '&select=status,expires_at,note', {
        headers: svcHeaders({ Prefer: undefined }),
      });
      if (!ckRes.ok) return res.status(502).json({ valid: false, error: '复核服务不可用' });
      var ckRows = await ckRes.json();
      if (!ckRows || !ckRows.length) return res.json({ valid: false, reason: 'not_found' });
      if (ckRows[0].status === 'disabled') return res.json({ valid: false, reason: 'disabled' });
      if (ckRows[0].expires_at && new Date(ckRows[0].expires_at).getTime() < Date.now()) {
        return res.json({ valid: false, reason: 'expired' });
      }
      var ckB = await sbFetch(
        'funexp_bindings?code=eq.' + encodeURIComponent(ckCode) +
        '&device=eq.' + encodeURIComponent(ckDevice) + '&select=id',
        { headers: svcHeaders({ Prefer: undefined }) }
      );
      var ckBound = ckB.ok ? await ckB.json() : [];
      if (!ckBound || !ckBound.length) return res.json({ valid: false, reason: 'unbound' });
      return res.json({ valid: true, expires_at: ckRows[0].expires_at || null, note: ckRows[0].note || '' });
    }

    // ========== 趣味实验：按码下发章节正文（公开，但必须持有有效解锁码） ==========
    //   正文不在静态文件里，没解锁的人即便猜到文件名也拿不到内容。
    //   校验链：码存在 → 未停用 → 未过期 → 本设备已绑定。
    if (action === 'getFunExpChapter') {
      var gcIp = clientIp(req);
      if (rateLimited('fxchapter:' + gcIp, 80, 10 * 60 * 1000)) {
        return res.status(429).json({ error: '请求太频繁，请稍后再试' });
      }
      var gcCode = String((req.body && req.body.code) || '').toUpperCase().replace(/[\s-]/g, '');
      var gcDevice = String((req.body && req.body.device) || '').trim().slice(0, 64);
      var gcNo = parseInt((req.body && req.body.chapter), 10);
      if (!gcCode || !gcDevice || !gcNo || gcNo < 1 || gcNo > 40) {
        return res.status(400).json({ error: '参数不完整' });
      }

      var gcRes = await sbFetch('funexp_codes?code=eq.' + encodeURIComponent(gcCode) + '&select=status,expires_at', {
        headers: svcHeaders({ Prefer: undefined }),
      });
      if (!gcRes.ok) return res.status(502).json({ error: '解锁服务暂时不可用' });
      var gcRows = await gcRes.json();
      if (!gcRows || !gcRows.length) return res.status(403).json({ error: '解锁码无效', reason: 'not_found' });
      if (gcRows[0].status === 'disabled') return res.status(403).json({ error: '解锁码已被停用', reason: 'disabled' });
      if (gcRows[0].expires_at && new Date(gcRows[0].expires_at).getTime() < Date.now()) {
        return res.status(403).json({ error: '解锁码已过期', reason: 'expired' });
      }

      var gcBind = await sbFetch(
        'funexp_bindings?code=eq.' + encodeURIComponent(gcCode) +
        '&device=eq.' + encodeURIComponent(gcDevice) + '&select=id',
        { headers: svcHeaders({ Prefer: undefined }) }
      );
      var gcBound = gcBind.ok ? await gcBind.json() : [];
      if (!gcBound || !gcBound.length) {
        return res.status(403).json({ error: '这台设备还没有解锁，请输入解锁码', reason: 'unbound' });
      }

      var gcCh = await sbFetch('funexp_chapters?chapter=eq.' + gcNo + '&select=payload,updated_at', {
        headers: svcHeaders({ Prefer: undefined }),
      });
      if (!gcCh.ok) return res.status(502).json({ error: '正文服务暂时不可用' });
      var gcChRows = await gcCh.json();
      if (!gcChRows || !gcChRows.length) {
        return res.status(404).json({ error: '这一章还没有同步到服务器，请联系老师' });
      }
      res.setHeader('Cache-Control', 'private, max-age=300');
      return res.json({
        chapter: gcNo,
        payload: gcChRows[0].payload,
        updated_at: gcChRows[0].updated_at || null,
      });
    }

    // ========== 凭激活码重置密码（公开；身份凭证 = 邮箱 + 该账号已兑换过的激活码） ==========
    //   链路：邮箱 → 账号名 → 激活码绑定账号 → 二者必须是同一账号 → 才允许改密。
    //   激活码的 used_by 就是当初兑换它的账号，天然与账号对应（见 redeemCode）。
    if (action === 'resetPasswordByCode') {
      var rpIp = clientIp(req);
      if (rateLimited('resetByCode:' + rpIp, 10, 10 * 60 * 1000)) {
        return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
      }
      var rpEmail = String((req.body && req.body.email) || '').trim();
      var rpCode = String((req.body && req.body.code) || '').trim().toUpperCase().replace(/[\s-]/g, '');
      var rpPwd = String((req.body && req.body.newPassword) || '');
      if (!rpEmail || !rpCode) return res.status(400).json({ error: '缺少 email 或 code' });
      if (rpPwd.length < 6) return res.status(400).json({ error: '新密码至少需要 6 位' });

      // 1) 邮箱 → 账号（一个邮箱可能关联多个账号）
      var ruRes = await sbFetch('users?email=eq.' + encodeURIComponent(rpEmail) + '&select=username,authCode', {
        headers: svcHeaders({ Prefer: undefined }),
      });
      if (!ruRes.ok) return res.status(502).json({ error: '查询失败: ' + (await ruRes.text()) });
      var ruRows = (await ruRes.json()) || [];
      if (!ruRows.length) return res.status(404).json({ error: '该邮箱没有关联的账号' });
      var emailUsers = ruRows.map(function(x) { return x.username; });

      // 2) 激活码 → 绑定的账号（只认「已被兑换」的码；未兑换的码没有主人）
      var rcRes = await sbFetch('activation_codes?code=eq.' + encodeURIComponent(rpCode) + '&select=code,status,used_by', {
        headers: svcHeaders({ Prefer: undefined }),
      });
      var rcRows = rcRes.ok ? await rcRes.json() : [];
      var boundTo = null;
      if (rcRows && rcRows.length) {
        if (rcRows[0].status !== 'used' || !rcRows[0].used_by) {
          return res.status(409).json({ error: '此激活码尚未被任何账号兑换，无法用于找回密码' });
        }
        boundTo = rcRows[0].used_by;
      } else {
        // 兼容旧数据：users.authCode（该列不存在时会自然走到「无效」）
        var legacy = ruRows.filter(function(x) {
          return String(x.authCode || '').trim().toUpperCase().replace(/[\s-]/g, '') === rpCode;
        });
        boundTo = legacy.length ? legacy[0].username : null;
      }

      // 3) 两道信息必须指向同一账号（防止拿别人的码改自己的密码，或反之）
      if (!boundTo || emailUsers.indexOf(boundTo) === -1) {
        return res.status(403).json({ error: '激活码无效，或与该邮箱不匹配' });
      }

      // 4) 写入新密码，并清空该账号的全部会话 → 所有旧设备下次校验即被踢下线
      //    （改多设备后不能再靠「换 session_token」踢人：终身会员有 5 条会话）
      var rpRes = await sbFetch('users?username=eq.' + encodeURIComponent(boundTo), {
        method: 'PATCH',
        headers: svcHeaders({ Prefer: 'return=minimal' }),
        body: JSON.stringify({ password: hashPassword(rpPwd), session_token: null }),
      });
      if (!rpRes.ok) return res.status(502).json({ error: '重置失败: ' + (await rpRes.text()) });
      await clearSessions(boundTo);

      return res.json({ success: true, username: boundTo });
    }

    // ========== 更新用户（仅管理员） ==========
    if (action === 'updateUser') {
      const { username, data: fields } = req.body;
      if (!username || !fields) return res.status(400).json({ error: '缺少 username 或 data' });
      // 如果更新密码，服务端哈希
      if (fields.password) {
        fields.password = hashPassword(fields.password);
      }
      var url4 = 'users?username=eq.' + encodeURIComponent(username);
      var r4 = await sbFetch(url4, {
        method: 'PATCH',
        headers: svcHeaders({ Prefer: 'return=representation' }),
        body: JSON.stringify(fields),
      });
      if (!r4.ok) return res.status(502).json({ error: '更新失败: ' + (await r4.text()) });
      var data4 = await r4.json();
      var user4 = Array.isArray(data4) ? data4[0] : data4;
      if (user4) { delete user4.password; delete user4.session_token; }
      return res.json({ success: true, user: user4 || null });
    }

    // ========== 更新 VIP（仅管理员） ==========
    if (action === 'updateVIP') {
      const { username, vip, expire } = req.body;
      if (!username || !vip) return res.status(400).json({ error: '缺少 username 或 vip' });
      var url5 = 'users?username=eq.' + encodeURIComponent(username);
      var r5 = await sbFetch(url5, {
        method: 'PATCH',
        headers: svcHeaders({ Prefer: 'return=representation' }),
        body: JSON.stringify({ vip: vip, expire: expire || '', last_seen: new Date().toISOString() }),
      });
      if (!r5.ok) return res.status(502).json({ error: 'VIP更新失败: ' + (await r5.text()) });
      var data5 = await r5.json();
      return res.json({ success: true, user: Array.isArray(data5) ? data5[0] : data5 });
    }

    // ========== 查看某账号的在线设备（仅管理员，用于客服排查） ==========
    if (action === 'getSessions') {
      var gsName = String((req.body && req.body.username) || '').trim();
      if (!gsName) return res.status(400).json({ error: '缺少 username' });
      var gsRows = await loadSessions(gsName);
      if (gsRows === null) {
        return res.status(503).json({ error: 'user_sessions 表不可用，请先执行 outputs/multi-device-sessions.sql' });
      }
      var guRes = await sbFetch('users?username=eq.' + encodeURIComponent(gsName) + '&select=vip,expire', {
        headers: svcHeaders({ Prefer: undefined }),
      });
      var guRows = guRes.ok ? await guRes.json() : [];
      var gLife = isLifetime(guRows && guRows[0]);
      var callerIp = clientIp(req);
      var callerCity = await geoOf(callerIp);
      return res.json({
        success: true,
        lifetime: gLife,
        limit: gLife ? MULTI_DEVICE_LIMIT : 1,
        deviceCount: uniqDevices(gsRows).length,
        sessions: gsRows.map(function (s) {
          return {
            token: s.token,
            device: s.device_id || '',
            ip: maskIp(s.ip),
            city: s.city_label || '',
            cityWeak: !!s.city_weak,
            createdAt: s.created_at,
            lastSeen: s.last_seen,
            ua: s.ua || '',
          };
        }),
        caller: { ip: maskIp(callerIp), city: callerCity.label || '', cityWeak: !!callerCity.weak },
      });
    }

    // ========== 踢掉指定会话（仅管理员） ==========
    if (action === 'kickSession') {
      var ksName = String((req.body && req.body.username) || '').trim();
      var ksToken = String((req.body && req.body.token) || '').trim();
      if (!ksName || !ksToken) return res.status(400).json({ error: '缺少 username 或 token' });
      var ksOk = await deleteSession(ksName, ksToken);
      return res.json({ success: true, deleted: ksOk });
    }

    // ========== 删除用户（仅管理员） ==========
    if (action === 'deleteUser') {
      const { username } = req.body;
      if (!username) return res.status(400).json({ error: '缺少 username' });
      var url6 = 'users?username=eq.' + encodeURIComponent(username);
      var r6 = await sbFetch(url6, { method: 'DELETE', headers: svcHeaders({ Prefer: undefined }) });
      if (!r6.ok) return res.status(502).json({ error: '删除失败: ' + (await r6.text()) });
      // 会话一并清掉，否则删号后旧 token 还能通过 checkSession
      try {
        await sbFetch('user_sessions?username=eq.' + encodeURIComponent(username), {
          method: 'DELETE', headers: svcHeaders({ Prefer: 'return=minimal' }),
        });
      } catch (_) {}
      return res.json({ success: true });
    }

    // ========== 查询激活码（仅管理员） ==========
    if (action === 'getActivationCode') {
      const code = req.body && req.body.code;
      if (!code) return res.status(400).json({ error: '缺少 code' });
      var url7 = 'activation_codes?code=eq.' + encodeURIComponent(code) + '&select=*';
      var r7 = await sbFetch(url7, { headers: svcHeaders({ Prefer: undefined }) });
      if (!r7.ok) return res.status(502).json({ error: '查询失败: ' + (await r7.text()) });
      var data7 = await r7.json();
      return res.json({ success: true, codes: data7 });
    }

    // ========== 按码删除激活码（仅管理员） ==========
    if (action === 'deleteActivationCode') {
      const code = req.body && req.body.code;
      if (!code) return res.status(400).json({ error: '缺少 code' });
      var url8 = 'activation_codes?code=eq.' + encodeURIComponent(code);
      var r8 = await sbFetch(url8, { method: 'DELETE', headers: svcHeaders({ Prefer: 'return=representation' }) });
      if (!r8.ok) return res.status(502).json({ error: '删除失败: ' + (await r8.text()) });
      var data8 = await r8.json();
      return res.json({ success: true, deleted: (data8 || []).length });
    }

    // ========== 更新激活码（仅管理员） ==========
    if (action === 'updateActivationCode') {
      const { id, data: fields } = req.body;
      if (!id || !fields) return res.status(400).json({ error: '缺少 id 或 data' });
      var url9 = 'activation_codes?id=eq.' + encodeURIComponent(id);
      var r9 = await sbFetch(url9, {
        method: 'PATCH',
        headers: svcHeaders({ Prefer: 'return=minimal' }),
        body: JSON.stringify(fields),
      });
      if (!r9.ok) return res.status(502).json({ error: '更新失败: ' + (await r9.text()) });
      return res.json({ success: true });
    }

    // ========== 获取所有激活码（仅管理员） ==========
    if (action === 'getAllActivationCodes') {
      var filterStatus = (req.body && req.body.filter) || 'all';
      var url10 = 'activation_codes?select=*&order=created_at.desc';
      if (filterStatus !== 'all') url10 += '&status=eq.' + filterStatus;
      var r10 = await sbFetch(url10, { headers: svcHeaders({ Prefer: undefined }) });
      if (!r10.ok) return res.status(502).json({ error: '查询失败: ' + (await r10.text()) });
      var data10 = await r10.json();
      return res.json({ success: true, codes: data10 });
    }

    // ========== 批量创建激活码（仅管理员） ==========
    if (action === 'createActivationCodes') {
      var codes = req.body && req.body.codes;
      if (!codes || !codes.length) return res.status(400).json({ error: '缺少 codes' });
      var r11 = await sbFetch('activation_codes', {
        method: 'POST',
        headers: svcHeaders({ Prefer: 'return=minimal' }),
        body: JSON.stringify(codes),
      });
      if (!r11.ok) return res.status(502).json({ error: '创建失败: ' + (await r11.text()) });
      return res.json({ success: true });
    }

    // ========== 趣味实验正文：入库（管理员，一次性把章节内容推进数据库） ==========
    if (action === 'importFunExpChapter') {
      var icNo = parseInt((req.body && req.body.chapter), 10);
      var icPayload = (req.body && req.body.payload) || null;
      if (!icNo || icNo < 1 || icNo > 40) return res.status(400).json({ error: '章节号不合法' });
      if (!icPayload || !Array.isArray(icPayload.items)) {
        return res.status(400).json({ error: '正文数据格式不对（需要 items 数组）' });
      }
      var icBody = JSON.stringify(icPayload);
      if (icBody.length > 3 * 1024 * 1024) return res.status(413).json({ error: '这一章太大，超过 3MB' });
      var icRes = await sbFetch('funexp_chapters', {
        method: 'POST',
        headers: svcHeaders({
          Prefer: 'resolution=merge-duplicates,return=minimal',
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify([{ chapter: icNo, payload: icPayload, bytes: icBody.length, updated_at: new Date().toISOString() }]),
      });
      if (!icRes.ok) return res.status(502).json({ error: '入库失败：' + (await icRes.text()) });
      return res.json({ success: true, chapter: icNo, bytes: icBody.length, items: icPayload.items.length });
    }

    if (action === 'listFunExpChapters') {
      var lcRes = await sbFetch('funexp_chapters?select=chapter,bytes,updated_at&order=chapter.asc', {
        headers: svcHeaders({ Prefer: undefined }),
      });
      if (!lcRes.ok) return res.status(502).json({ error: '读取失败：' + (await lcRes.text()) });
      var lcRows = await lcRes.json();
      return res.json({ success: true, chapters: lcRows || [] });
    }

    // ========== 趣味实验解锁码：批量生成（仅管理员） ==========
    if (action === 'createFunExpCodes') {
      var feQty = Math.max(1, Math.min(100, parseInt((req.body && req.body.count) || 1, 10)));
      var feNote = String((req.body && req.body.note) || '').slice(0, 60);
      var feDays = Math.max(0, Math.min(3650, parseInt((req.body && req.body.days) || 0, 10)));
      var feDeviceLimit = Math.max(1, Math.min(10, parseInt((req.body && req.body.deviceLimit) || 1, 10)));
      var feExpires = feDays > 0 ? new Date(Date.now() + feDays * 86400000).toISOString() : null;
      var feChars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      var feBatch = [];
      for (var fi = 0; fi < feQty; fi++) {
        var body = 'FX';
        for (var fj = 0; fj < 12; fj++) body += feChars[crypto.randomInt(0, feChars.length)];
        feBatch.push({
          code: body,
          note: feNote,
          status: 'active',
          device_limit: feDeviceLimit,
          used_count: 0,
          expires_at: feExpires,
        });
      }
      var feCreate = await sbFetch('funexp_codes', {
        method: 'POST',
        headers: svcHeaders({ Prefer: 'return=representation' }),
        body: JSON.stringify(feBatch),
      });
      if (!feCreate.ok) {
        var feErrText = await feCreate.text();
        return res.status(502).json({ error: '生成失败（是否已执行 api/funexp_codes.sql？）：' + feErrText });
      }
      var feCreated = await feCreate.json();
      return res.json({ success: true, codes: feCreated });
    }

    // ========== 趣味实验解锁码：列表（仅管理员） ==========
    if (action === 'listFunExpCodes') {
      var feFilter = String((req.body && req.body.filter) || 'all');
      var feUrl = 'funexp_codes?select=*&order=created_at.desc&limit=300';
      if (feFilter === 'active' || feFilter === 'disabled') feUrl += '&status=eq.' + feFilter;
      var feListRes = await sbFetch(feUrl, { headers: svcHeaders({ Prefer: undefined }) });
      if (!feListRes.ok) {
        return res.status(502).json({ error: '查询失败（是否已执行 api/funexp_codes.sql？）：' + (await feListRes.text()) });
      }
      var feList = await feListRes.json();
      return res.json({ success: true, codes: feList });
    }

    // ========== 趣味实验解锁码：停用 / 启用（仅管理员） ==========
    if (action === 'updateFunExpCode') {
      var feUid = req.body && req.body.id;
      var feChange = (req.body && req.body.data) || {};
      if (!feUid) return res.status(400).json({ error: '缺少 id' });
      var fePatch = {};
      if (feChange.status) fePatch.status = feChange.status === 'disabled' ? 'disabled' : 'active';
      if (feChange.note != null) fePatch.note = String(feChange.note).slice(0, 60);
      if (feChange.device_limit) fePatch.device_limit = Math.max(1, Math.min(10, Number(feChange.device_limit)));
      if (!Object.keys(fePatch).length) return res.status(400).json({ error: '没有可更新的字段' });
      var feUp = await sbFetch('funexp_codes?id=eq.' + encodeURIComponent(feUid), {
        method: 'PATCH',
        headers: svcHeaders({ Prefer: 'return=minimal' }),
        body: JSON.stringify(fePatch),
      });
      if (!feUp.ok) return res.status(502).json({ error: '更新失败：' + (await feUp.text()) });
      return res.json({ success: true });
    }

    // ========== 趣味实验解锁码：删除（仅管理员） ==========
    if (action === 'deleteFunExpCode') {
      var feDid = req.body && req.body.id;
      if (!feDid) return res.status(400).json({ error: '缺少 id' });
      var feDel = await sbFetch('funexp_codes?id=eq.' + encodeURIComponent(feDid), {
        method: 'DELETE',
        headers: svcHeaders({ Prefer: 'return=minimal' }),
      });
      if (!feDel.ok) return res.status(502).json({ error: '删除失败：' + (await feDel.text()) });
      return res.json({ success: true });
    }

    // ========== 管理员统计数据（仅管理员） ==========
    if (action === 'getAdminStats') {
      var todayStr = new Date().toISOString().split('T')[0];
      var since = todayStr + 'T00:00:00';
      var results = await Promise.all([
        sbCount('users?select=id'),
        sbCount('users?select=id&vip=not.is.null&vip=neq.' + encodeURIComponent('普通用户')),
        sbCount('visits?select=id&created_at=gte.' + since),
        sbCount('users?select=id&created_at=gte.' + since),
      ]);
      if (results.some(function(x) { return x === null; })) return res.status(502).json({ error: '查询失败' });
      return res.json({ success: true, stats: {
        totalUsers: results[0], vipCount: results[1],
        visitsToday: results[2], newUsersToday: results[3],
      } });
    }

    return res.status(400).json({ error: '未知 action: ' + action });
  } catch (e) {
    console.error('[proxy-user] error:', e);
    return res.status(500).json({ error: e.message });
  }
};
