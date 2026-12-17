const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");

const db = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_URL.includes("localhost") ? false : { rejectUnauthorized: false } }) : null;
let dbReady = false;
let persistentMenu = null;
let persistentNews = null;
let persistentUsers = null;
let persistentSessions = null;
async function initMessagingDb() {
  if (!db) return;
  await db.query(`CREATE TABLE IF NOT EXISTS makosh_auth_store (store_key TEXT PRIMARY KEY, store_value JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  const usersStored = await db.query("SELECT store_value FROM makosh_auth_store WHERE store_key='users'");
  if (usersStored.rows.length) persistentUsers = Array.isArray(usersStored.rows[0].store_value) ? usersStored.rows[0].store_value : [];
  else {
    persistentUsers = readJson(usersFile, []);
    if (!Array.isArray(persistentUsers)) persistentUsers = [];
    await db.query("INSERT INTO makosh_auth_store(store_key,store_value) VALUES('users',$1::jsonb) ON CONFLICT(store_key) DO NOTHING", [JSON.stringify(persistentUsers)]);
  }
  const sessionsStored = await db.query("SELECT store_value FROM makosh_auth_store WHERE store_key='sessions'");
  if (sessionsStored.rows.length) persistentSessions = sessionsStored.rows[0].store_value || {};
  else {
    persistentSessions = readJson(sessionsFile, {});
    if (!persistentSessions || typeof persistentSessions !== 'object') persistentSessions = {};
    await db.query("INSERT INTO makosh_auth_store(store_key,store_value) VALUES('sessions',$1::jsonb) ON CONFLICT(store_key) DO NOTHING", [JSON.stringify(persistentSessions)]);
  }
  await db.query(`CREATE TABLE IF NOT EXISTS makosh_notifications (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, news_id TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), read_at TIMESTAMPTZ)`);
  await db.query(`CREATE INDEX IF NOT EXISTS makosh_notifications_user_idx ON makosh_notifications(user_id, created_at DESC)`);
  await db.query(`CREATE TABLE IF NOT EXISTS makosh_messages (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, sender_id TEXT NOT NULL, sender_role TEXT NOT NULL, body TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), read_at TIMESTAMPTZ)`);
  await db.query(`CREATE INDEX IF NOT EXISTS makosh_messages_thread_idx ON makosh_messages(user_id, created_at ASC)`);
  await db.query(`CREATE TABLE IF NOT EXISTS makosh_site_content (content_key TEXT PRIMARY KEY, content JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  const menuResult = await db.query("SELECT content FROM makosh_site_content WHERE content_key='menu'");
  if (menuResult.rows.length) persistentMenu = Array.isArray(menuResult.rows[0].content) ? menuResult.rows[0].content : [];
  else {
    persistentMenu = readMenu();
    await db.query("INSERT INTO makosh_site_content(content_key,content) VALUES('menu',$1::jsonb) ON CONFLICT(content_key) DO NOTHING", [JSON.stringify(persistentMenu)]);
  }
  const newsResult = await db.query("SELECT content FROM makosh_site_content WHERE content_key='news'");
  if (newsResult.rows.length) persistentNews = Array.isArray(newsResult.rows[0].content) ? newsResult.rows[0].content : [];
  else {
    persistentNews = readNews();
    await db.query("INSERT INTO makosh_site_content(content_key,content) VALUES('news',$1::jsonb) ON CONFLICT(content_key) DO NOTHING", [JSON.stringify(persistentNews)]);
  }
  dbReady = true;
}
async function persistSiteContent(key, value) {
  if (db && dbReady) {
    await db.query(
      "INSERT INTO makosh_site_content(content_key,content,updated_at) VALUES($1,$2::jsonb,NOW()) ON CONFLICT(content_key) DO UPDATE SET content=EXCLUDED.content, updated_at=NOW()",
      [key, JSON.stringify(value)]
    );
  }
}
function requireMessagingDb(res) { if (!db || !dbReady) { send(res, 503, { error: "Система сообщений пока не подключена. Администратору нужно добавить PostgreSQL и DATABASE_URL в Render." }); return false; } return true; }

const root = __dirname;
const dataDir = process.env.DATA_DIR || path.join(root, "data");
const usersFile = path.join(dataDir, "users.json");
const menuFile = path.join(dataDir, "menu.json");
const newsFile = path.join(dataDir, "news.json");
const sessionsFile = path.join(dataDir, "sessions.json");
const ordersFile = path.join(dataDir, "orders.json");
const menuSeedFile = path.join(root, "menu_seed.json");

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "admin@makosh.ru").trim().toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "MakoshAdmin2024!";
const ADMIN_NAME = process.env.ADMIN_NAME || "Администратор";

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2"
};

function ensureDir() {
  fs.mkdirSync(dataDir, { recursive: true });
}

function readJson(file, fallback) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return data;
  } catch (e) {
    if (e.code === "ENOENT") return fallback;
    throw e;
  }
}

function writeJson(file, data) {
  ensureDir();
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function readUsers() {
  if (Array.isArray(persistentUsers)) return persistentUsers;
  const data = readJson(usersFile, []);
  return Array.isArray(data) ? data : [];
}
function writeUsers(users) {
  persistentUsers = users;
  writeJson(usersFile, users);
  if (db && dbReady) db.query("INSERT INTO makosh_auth_store(store_key,store_value,updated_at) VALUES('users',$1::jsonb,NOW()) ON CONFLICT(store_key) DO UPDATE SET store_value=EXCLUDED.store_value,updated_at=NOW()", [JSON.stringify(users)]).catch(err => console.error("Не удалось сохранить пользователей в PostgreSQL:", err.message));
}

function readMenu() {
  if (Array.isArray(persistentMenu)) return persistentMenu;
  const data = readJson(menuFile, null);
  if (Array.isArray(data)) return data;
  // seed from menu_seed.json once
  try {
    const seed = JSON.parse(fs.readFileSync(menuSeedFile, "utf8"));
    if (Array.isArray(seed) && seed.length) {
      writeJson(menuFile, seed);
      return seed;
    }
  } catch (_) {}
  writeJson(menuFile, []);
  return [];
}
function writeMenu(menu) {
  persistentMenu = menu;
  writeJson(menuFile, menu);
}

function readNews() {
  if (Array.isArray(persistentNews)) return persistentNews;
  const data = readJson(newsFile, []);
  return Array.isArray(data) ? data : [];
}
function writeNews(news) {
  persistentNews = news;
  writeJson(newsFile, news);
}

function readOrders() {
  const data = readJson(ordersFile, []);
  return Array.isArray(data) ? data : [];
}
function writeOrders(orders) {
  writeJson(ordersFile, orders);
}

function readSessions() {
  if (persistentSessions && typeof persistentSessions === "object") return persistentSessions;
  const data = readJson(sessionsFile, {});
  return data && typeof data === "object" ? data : {};
}
function writeSessions(sessions) {
  persistentSessions = sessions;
  writeJson(sessionsFile, sessions);
  if (db && dbReady) db.query("INSERT INTO makosh_auth_store(store_key,store_value,updated_at) VALUES('sessions',$1::jsonb,NOW()) ON CONFLICT(store_key) DO UPDATE SET store_value=EXCLUDED.store_value,updated_at=NOW()", [JSON.stringify(sessions)]).catch(err => console.error("Не удалось сохранить сессии в PostgreSQL:", err.message));
}

function normalizePhone(value) {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 11 && digits[0] === "8") digits = "7" + digits.slice(1);
  else if (digits.length === 10) digits = "7" + digits;
  if (digits.length < 10 || digits.length > 15) return null;
  return "+" + digits;
}

function send(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(payload));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 7 * 1024 * 1024) {
        reject(new Error("too_large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(body || "{}"));
      } catch (_) {
        reject(new Error("bad_json"));
      }
    });
    req.on("error", reject);
  });
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  return new Promise((resolve, reject) =>
    crypto.scrypt(password, salt, 64, (err, key) =>
      err ? reject(err) : resolve({ salt, hash: key.toString("hex") })
    )
  );
}

async function verifyPassword(password, user) {
  const result = await hashPassword(password, user.salt);
  return crypto.timingSafeEqual(
    Buffer.from(result.hash, "hex"),
    Buffer.from(user.passwordHash, "hex")
  );
}

function publicUser(u) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone || null,
    points: u.points || 0,
    role: u.role || "user",
    banned: !!u.banned
  };
}

function createToken() {
  return crypto.randomBytes(32).toString("hex");
}

function getToken(req) {
  const h = req.headers.authorization || "";
  if (h.toLowerCase().startsWith("bearer ")) return h.slice(7).trim();
  return null;
}

function getSessionUser(req) {
  const token = getToken(req);
  if (!token) return null;
  const sessions = readSessions();
  const sess = sessions[token];
  if (!sess) return null;
  if (sess.expires && Date.now() > sess.expires) {
    delete sessions[token];
    writeSessions(sessions);
    return null;
  }
  const users = readUsers();
  const user = users.find((u) => u.id === sess.userId);
  if (!user || user.banned) return null;
  return { user, token };
}



function normalizeOrderStatus(st) {
  const s = st || "new";
  if (s === "pending" || s === "confirmed") return s === "confirmed" ? "in_progress" : "new";
  return s;
}

function orderStatsForUser(orders, userId, userEmail) {
  const list = orders.filter((o) => {
    if (userId && o.userId && String(o.userId) === String(userId)) return true;
    if (userEmail && o.userEmail && String(o.userEmail).toLowerCase() === String(userEmail).toLowerCase()) return true;
    return false;
  });
  list.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  let purchases = 0;
  let returns = 0;
  let turnover = 0;
  let returnedSum = 0;
  for (const o of list) {
    const st = o.status || "new";
    const pay = Number(o.payable) || 0;
    if (st === "returned") {
      returns += 1;
      returnedSum += pay;
    } else if (st !== "cancelled") {
      purchases += 1;
      turnover += pay;
    }
  }
  const last = list[0] || null;
  return {
    orderCount: list.length,
    purchases,
    returns,
    turnover,
    returnedSum,
    netRevenue: turnover,
    lastOrderAt: last ? last.createdAt : null,
    lastOrders: list.slice(0, 5).map((o) => ({
      id: o.id,
      createdAt: o.createdAt,
      payable: o.payable,
      total: o.total,
      status: normalizeOrderStatus(o.status),
      items: o.itemsLabel || (Array.isArray(o.items) ? o.items.map((x) => x.name + " × " + x.qty).join(", ") : ""),
      address: o.address || null,
      phone: o.phone || null
    }))
  };
}

function siteOrderStats(orders) {
  let purchases = 0;
  let returns = 0;
  let turnover = 0;
  let returnedSum = 0;
  for (const o of orders) {
    const st = o.status || "new";
    const pay = Number(o.payable) || 0;
    if (st === "returned") {
      returns += 1;
      returnedSum += pay;
    } else if (st !== "cancelled") {
      purchases += 1;
      turnover += pay;
    }
  }
  return { purchases, returns, turnover, returnedSum, netRevenue: turnover, orderCount: orders.length };
}

async function ensureAdmin() {
  const users = readUsers();
  let admin = users.find((u) => u.email === ADMIN_EMAIL);
  if (!admin) {
    const credentials = await hashPassword(ADMIN_PASSWORD);
    admin = {
      id: crypto.randomUUID(),
      name: ADMIN_NAME,
      email: ADMIN_EMAIL,
      phone: null,
      salt: credentials.salt,
      passwordHash: credentials.hash,
      points: 0,
      role: "admin",
      banned: false,
      createdAt: new Date().toISOString()
    };
    users.push(admin);
    writeUsers(users);
    console.log(`Создан админ-аккаунт: ${ADMIN_EMAIL}`);
  } else if (admin.role !== "admin") {
    admin.role = "admin";
    admin.banned = false;
    writeUsers(users);
  }
  // always ensure menu exists
  readMenu();
  if (!fs.existsSync(newsFile)) writeNews([]);
  if (!fs.existsSync(ordersFile)) writeOrders([]);
}

const server = http.createServer(async (req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);

  // CORS-ish for same origin is fine; health
  if (req.method === "GET" && pathname === "/api/health") {
    return send(res, 200, { ok: true, service: "makosh-auth" });
  }

  // Public menu
  if (req.method === "GET" && pathname === "/api/menu") {
    return send(res, 200, { items: readMenu() });
  }

  // Public news
  if (req.method === "GET" && pathname === "/api/news") {
    const news = readNews().slice().sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
    return send(res, 200, { items: news });
  }

  // Auth: register / login
  if (req.method === "POST" && (pathname === "/api/register" || pathname === "/api/login")) {
    try {
      const body = await readBody(req);
      const rawPhone = String(body.phone || "").trim();
      const phone = normalizePhone(rawPhone);
      const legacyEmail = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (pathname === "/api/register" && !phone) return send(res, 400, { error: "Укажите корректный номер телефона." });
      if (pathname === "/api/login" && !phone && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(legacyEmail)) return send(res, 400, { error: "Укажите номер телефона." });
      if (password.length < 6 || password.length > 200) {
        return send(res, 400, { error: "Пароль должен содержать минимум 6 символов." });
      }
      const users = readUsers();

      if (pathname === "/api/register") {
        if (users.some((u) => u.phone && normalizePhone(u.phone) === phone)) {
          return send(res, 409, { error: "Этот номер телефона уже зарегистрирован." });
        }
        const name = String(body.name || "").trim().slice(0, 100);
        if (!name) {
          return send(res, 400, { error: "Укажите имя." });
        }
        const credentials = await hashPassword(password);
        const user = {
          id: crypto.randomUUID(),
          name,
          email: null,
          phone,
          salt: credentials.salt,
          passwordHash: credentials.hash,
          points: 0,
          role: "user",
          banned: false,
          createdAt: new Date().toISOString()
        };
        users.push(user);
        writeUsers(users);
        const token = createToken();
        const sessions = readSessions();
        sessions[token] = { userId: user.id, expires: Date.now() + 30 * 24 * 60 * 60 * 1000 };
        writeSessions(sessions);
        return send(res, 201, { user: publicUser(user), token });
      }

      // login
      // Phone is the primary login identifier. Existing administrator/legacy accounts can still use email.
      const user = phone ? users.find((u) => u.phone && normalizePhone(u.phone) === phone) : users.find((u) => String(u.email || "").toLowerCase() === legacyEmail);
      if (!user || !(await verifyPassword(password, user))) {
        return send(res, 401, { error: "Проверьте номер телефона и пароль." });
      }
      if (user.banned) {
        return send(res, 403, { error: "Аккаунт заблокирован. Обратитесь в кафе." });
      }
      const token = createToken();
      const sessions = readSessions();
      sessions[token] = { userId: user.id, expires: Date.now() + 30 * 24 * 60 * 60 * 1000 };
      writeSessions(sessions);
      return send(res, 200, { user: publicUser(user), token });
    } catch (error) {
      console.error("Auth API error:", error);
      return send(res, 500, { error: "Не удалось обработать запрос. Попробуйте ещё раз." });
    }
  }

  // Logout
  if (req.method === "POST" && pathname === "/api/logout") {
    const token = getToken(req);
    if (token) {
      const sessions = readSessions();
      delete sessions[token];
      writeSessions(sessions);
    }
    return send(res, 200, { ok: true });
  }

  // Me (refresh profile)
  if (req.method === "GET" && pathname === "/api/me") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    return send(res, 200, { user: publicUser(sess.user) });
  }

  // Change own display name
  if (req.method === "POST" && pathname === "/api/profile/name") {
    try {
      const sess = getSessionUser(req);
      if (!sess) return send(res, 401, { error: "Требуется вход." });
      const body = await readBody(req);
      const name = String(body.name || "").trim().slice(0, 100);
      if (!name || name.length < 2) return send(res, 400, { error: "Имя должно быть не короче 2 символов." });
      const users = readUsers();
      const u = users.find((x) => x.id === sess.user.id);
      if (!u) return send(res, 404, { error: "Пользователь не найден." });
      u.name = name;
      writeUsers(users);
      return send(res, 200, { user: publicUser(u) });
    } catch (e) {
      console.error(e);
      return send(res, 500, { error: "Не удалось сменить имя." });
    }
  }

  // Broadcast notifications for the current customer.
  if (req.method === "GET" && pathname === "/api/notifications") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (!requireMessagingDb(res)) return;
    const result = await db.query("SELECT id,news_id AS \"newsId\",title,body,created_at AS \"createdAt\",read_at AS \"readAt\" FROM makosh_notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100", [sess.user.id]);
    return send(res, 200, { items: result.rows });
  }

  if (req.method === "POST" && pathname === "/api/notifications/read") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (!requireMessagingDb(res)) return;
    const body = await readBody(req);
    await db.query("UPDATE makosh_notifications SET read_at=NOW() WHERE id=$1 AND user_id=$2", [String(body.id || ""), sess.user.id]);
    return send(res, 200, { ok: true });
  }

  // Private support chat: a customer talks only to admins; admins choose a customer thread.
  if (req.method === "GET" && pathname === "/api/messages") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (!requireMessagingDb(res)) return;
    const url = new URL(req.url, "http://localhost");
    const targetUserId = sess.user.role === "admin" ? String(url.searchParams.get("userId") || "") : sess.user.id;
    if (!targetUserId) return send(res, 400, { error: "Выберите диалог." });
    if (sess.user.role !== "admin" && targetUserId !== sess.user.id) return send(res, 403, { error: "Нет доступа к этому диалогу." });
    const target = readUsers().find(u => u.id === targetUserId);
    if (!target || target.role === "admin") return send(res, 404, { error: "Покупатель не найден." });
    const result = await db.query("SELECT id,user_id AS \"userId\",sender_id AS \"senderId\",sender_role AS \"senderRole\",body,created_at AS \"createdAt\" FROM makosh_messages WHERE user_id=$1 ORDER BY created_at ASC LIMIT 500", [targetUserId]);
    await db.query("UPDATE makosh_messages SET read_at=NOW() WHERE user_id=$1 AND sender_role<>$2 AND read_at IS NULL", [targetUserId, sess.user.role]);
    return send(res, 200, { user: { id: target.id, name: target.name, email: target.email }, items: result.rows });
  }

  if (req.method === "GET" && pathname === "/api/admin/conversations") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (sess.user.role !== "admin") return send(res, 403, { error: "Недостаточно прав." });
    if (!requireMessagingDb(res)) return;
    const result = await db.query(`SELECT user_id AS "userId", MAX(created_at) AS "lastAt",
      (SELECT body FROM makosh_messages mm WHERE mm.user_id=makosh_messages.user_id ORDER BY mm.created_at DESC LIMIT 1) AS "lastMessage"
      FROM makosh_messages GROUP BY user_id ORDER BY MAX(created_at) DESC`);
    const users = readUsers();
    const items = result.rows.map(row => { const u = users.find(x => x.id === row.userId); return u ? { ...row, name: u.name, email: u.email } : null; }).filter(Boolean);
    return send(res, 200, { items });
  }

  if (req.method === "POST" && pathname === "/api/messages") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (!requireMessagingDb(res)) return;
    const body = await readBody(req);
    const userId = sess.user.role === "admin" ? String(body.userId || "") : sess.user.id;
    const message = String(body.body || "").trim().slice(0, 3000);
    const target = readUsers().find(u => u.id === userId);
    if (!target || target.role === "admin") return send(res, 404, { error: "Покупатель не найден." });
    if (!message) return send(res, 400, { error: "Введите сообщение." });
    const id = crypto.randomUUID();
    await db.query("INSERT INTO makosh_messages(id,user_id,sender_id,sender_role,body) VALUES($1,$2,$3,$4,$5)", [id,userId,sess.user.id,sess.user.role === "admin" ? "admin" : "user",message]);
    return send(res, 201, { item: { id, userId, senderId: sess.user.id, senderRole: sess.user.role, body: message, createdAt: new Date().toISOString() } });
  }

  // Admin deletes a support chat (entire thread with a customer)
  if (req.method === "DELETE" && pathname === "/api/admin/conversations") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (sess.user.role !== "admin") return send(res, 403, { error: "Недостаточно прав." });
    if (!requireMessagingDb(res)) return;
    const url = new URL(req.url, "http://localhost");
    let userId = String(url.searchParams.get("userId") || "");
    if (!userId) {
      try {
        const body = await readBody(req);
        userId = String(body.userId || "");
      } catch (_) {}
    }
    if (!userId) return send(res, 400, { error: "Укажите пользователя." });
    const target = readUsers().find(u => u.id === userId);
    if (!target || target.role === "admin") return send(res, 404, { error: "Покупатель не найден." });
    const result = await db.query("DELETE FROM makosh_messages WHERE user_id=$1", [userId]);
    return send(res, 200, { ok: true, deleted: result.rowCount || 0, userId });
  }

  // Admin deletes a single support message
  if (req.method === "DELETE" && pathname.startsWith("/api/admin/messages/")) {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (sess.user.role !== "admin") return send(res, 403, { error: "Недостаточно прав." });
    if (!requireMessagingDb(res)) return;
    const messageId = pathname.slice("/api/admin/messages/".length);
    if (!messageId) return send(res, 400, { error: "Не указано сообщение." });
    const result = await db.query("DELETE FROM makosh_messages WHERE id=$1 RETURNING user_id AS \"userId\"", [messageId]);
    if (!result.rowCount) return send(res, 404, { error: "Сообщение не найдено." });
    return send(res, 200, { ok: true, userId: result.rows[0].userId });
  }

  // ---- Admin only ----
  const requireAdmin = () => {
    const sess = getSessionUser(req);
    if (!sess) return { error: 401, msg: "Требуется вход." };
    if (sess.user.role !== "admin") return { error: 403, msg: "Недостаточно прав." };
    return { sess };
  };

  // List users with order stats
  if (req.method === "GET" && pathname === "/api/admin/users") {
    const auth = requireAdmin();
    if (auth.error) return send(res, auth.error, { error: auth.msg });
    const orders = readOrders();
    const users = readUsers().map((u) => {
      const st = orderStatsForUser(orders, u.id, u.email);
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        phone: u.phone || null,
        role: u.role || "user",
        banned: !!u.banned,
        points: u.points || 0,
        createdAt: u.createdAt || null,
        stats: {
          purchases: st.purchases,
          returns: st.returns,
          turnover: st.turnover,
          returnedSum: st.returnedSum,
          netRevenue: st.netRevenue,
          orderCount: st.orderCount,
          lastOrderAt: st.lastOrderAt
        },
        lastOrders: st.lastOrders
      };
    });
    return send(res, 200, { users, site: siteOrderStats(orders) });
  }

  // Ban / unban
  if (req.method === "POST" && pathname === "/api/admin/ban") {
    try {
      const auth = requireAdmin();
      if (auth.error) return send(res, auth.error, { error: auth.msg });
      const body = await readBody(req);
      const userId = String(body.userId || "");
      const banned = !!body.banned;
      if (!userId) return send(res, 400, { error: "Не указан пользователь." });
      const users = readUsers();
      const target = users.find((u) => u.id === userId);
      if (!target) return send(res, 404, { error: "Пользователь не найден." });
      if (target.role === "admin") return send(res, 403, { error: "Нельзя заблокировать администратора." });
      target.banned = banned;
      writeUsers(users);
      // kill sessions of banned user
      if (banned) {
        const sessions = readSessions();
        for (const [t, s] of Object.entries(sessions)) {
          if (s.userId === userId) delete sessions[t];
        }
        writeSessions(sessions);
      }
      return send(res, 200, { user: { id: target.id, banned: target.banned } });
    } catch (e) {
      console.error(e);
      return send(res, 500, { error: "Ошибка сервера." });
    }
  }

  
  // Admin quickly renames a user
  if (req.method === "POST" && pathname === "/api/admin/users/name") {
    try {
      const auth = requireAdmin();
      if (auth.error) return send(res, auth.error, { error: auth.msg });
      const body = await readBody(req);
      const userId = String(body.userId || "");
      const name = String(body.name || "").trim().slice(0, 100);
      if (!userId) return send(res, 400, { error: "Не указан пользователь." });
      if (!name || name.length < 2) return send(res, 400, { error: "Имя должно быть не короче 2 символов." });
      const users = readUsers();
      const target = users.find((u) => u.id === userId);
      if (!target) return send(res, 404, { error: "Пользователь не найден." });
      target.name = name;
      writeUsers(users);
      return send(res, 200, { user: { id: target.id, name: target.name } });
    } catch (e) {
      console.error(e);
      return send(res, 500, { error: "Не удалось сменить имя." });
    }
  }

// Create / update menu item
  if (req.method === "POST" && pathname === "/api/admin/menu") {
    try {
      const auth = requireAdmin();
      if (auth.error) return send(res, auth.error, { error: auth.msg });
      const body = await readBody(req);
      const name = String(body.name || "").trim().slice(0, 120);
      const desc = String(body.desc || "").trim().slice(0, 400);
      const price = Number(body.price);
      const cat = String(body.cat || "Другое").trim().slice(0, 60) || "Другое";
      const img = String(body.img || "assets/menu/uds_fixed/uds-01.webp").trim().slice(0, 300);
      const tag = String(body.tag || "").trim().slice(0, 40);
      if (!name || !Number.isFinite(price) || price < 0) {
        return send(res, 400, { error: "Укажите название и корректную цену." });
      }
      const menu = readMenu();
      if (body.id) {
        const idx = menu.findIndex((x) => String(x.id) === String(body.id));
        if (idx === -1) return send(res, 404, { error: "Блюдо не найдено." });
        menu[idx] = { ...menu[idx], name, desc, price, cat, img, tag };
        writeMenu(menu);
        await persistSiteContent("menu", menu);
        return send(res, 200, { item: menu[idx] });
      }
      const item = {
        id: crypto.randomUUID(),
        name,
        desc,
        price,
        cat,
        img,
        tag
      };
      menu.push(item);
      writeMenu(menu);
      await persistSiteContent("menu", menu);
      // Публикуем новость о новом блюде автоматически.
      const news = readNews();
      const newsItem = {
        id: crypto.randomUUID(),
        title: "Новое блюдо: " + item.name,
        body: item.desc || ("Новинка уже появилась в меню кафе «Макошь». Цена: " + item.price + " ₽."),
        image: item.img || null,
        createdAt: new Date().toISOString(),
        author: auth.sess.user.name
      };
      news.push(newsItem);
      writeNews(news);
      await persistSiteContent("news", news);
      return send(res, 201, { item, news: newsItem });
    } catch (e) {
      console.error(e);
      return send(res, 500, { error: "Ошибка сервера." });
    }
  }

  // Delete menu item
  if (req.method === "DELETE" && pathname.startsWith("/api/admin/menu/")) {
    const auth = requireAdmin();
    if (auth.error) return send(res, auth.error, { error: auth.msg });
    const id = pathname.slice("/api/admin/menu/".length);
    const menu = readMenu();
    const next = menu.filter((x) => String(x.id) !== String(id));
    if (next.length === menu.length) return send(res, 404, { error: "Блюдо не найдено." });
    writeMenu(next);
    await persistSiteContent("menu", next);
    return send(res, 200, { ok: true });
  }

  // Create news
  if (req.method === "POST" && pathname === "/api/admin/news") {
    try {
      const auth = requireAdmin();
      if (auth.error) return send(res, auth.error, { error: auth.msg });
      const body = await readBody(req);
      const title = String(body.title || "").trim().slice(0, 160);
      const bodyText = String(body.body || "").trim().slice(0, 4000);
      const imageRaw = String(body.image || "").trim();
      const image = imageRaw.startsWith("data:image/") && imageRaw.length < 5_700_000 ? imageRaw : null;
      if (!title || !bodyText) {
        return send(res, 400, { error: "Укажите заголовок и текст новости." });
      }
      const news = readNews();
      const item = {
        id: crypto.randomUUID(),
        title,
        body: bodyText,
        image: image || null,
        createdAt: new Date().toISOString(),
        author: auth.sess.user.name
      };
      news.push(item);
      writeNews(news);
      await persistSiteContent("news", news);
      if (db && dbReady) {
        const users = readUsers().filter(u => u.role !== "admin");
        for (const u of users) {
          await db.query(
            "INSERT INTO makosh_notifications(id,user_id,news_id,title,body) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING",
            [crypto.randomUUID(), u.id, item.id, item.title, item.body]
          );
        }
      }
      return send(res, 201, { item, broadcastTo: readUsers().filter(u => u.role !== "admin").length });
    } catch (e) {
      console.error(e);
      return send(res, 500, { error: "Ошибка сервера." });
    }
  }

  // Delete news
  if (req.method === "DELETE" && pathname.startsWith("/api/admin/news/")) {
    const auth = requireAdmin();
    if (auth.error) return send(res, auth.error, { error: auth.msg });
    const id = pathname.slice("/api/admin/news/".length);
    const news = readNews();
    const next = news.filter((x) => String(x.id) !== String(id));
    if (next.length === news.length) return send(res, 404, { error: "Новость не найдена." });
    writeNews(next);
    await persistSiteContent("news", next);
    return send(res, 200, { ok: true });
  }


  // Create order (logged-in preferred; guest allowed)
  if (req.method === "POST" && pathname === "/api/orders") {
    try {
      const body = await readBody(req);
      const sess = getSessionUser(req);
      if (!sess) return send(res, 401, { error: "Для оформления заказа зарегистрируйтесь или войдите в аккаунт." });
      const items = Array.isArray(body.items) ? body.items : [];
      if (!items.length) return send(res, 400, { error: "Корзина пуста." });
      const normalized = items.slice(0, 50).map((x) => ({
        name: String(x.name || "").trim().slice(0, 120),
        price: Number(x.price) || 0,
        qty: Math.max(1, Math.min(100000, Math.floor(Number(x.qty) || 1))),
        cat: String(x.cat || "").trim().slice(0, 60)
      })).filter((x) => x.name);
      if (!normalized.length) return send(res, 400, { error: "Нет позиций заказа." });
      const total = Number(body.total);
      const payable = Number(body.payable);
      const redeemedPoints = Number(body.redeemedPoints) || 0;
      if (!Number.isFinite(total) || !Number.isFinite(payable) || total < 0 || payable < 0) {
        return send(res, 400, { error: "Некорректная сумма заказа." });
      }
      const phone = body.phone ? (normalizePhone(body.phone) || String(body.phone).trim().slice(0, 30)) : (sess && sess.user.phone) || null;
      const order = {
        id: crypto.randomUUID(),
        userId: sess ? sess.user.id : null,
        userEmail: sess ? sess.user.email : (String(body.email || "").trim().toLowerCase() || null),
        userName: sess ? sess.user.name : String(body.name || "").trim().slice(0, 100),
        phone,
        items: normalized,
        itemsLabel: normalized.map((x) => x.name + " × " + x.qty).join(", "),
        total,
        redeemedPoints,
        payable,
        address: String(body.address || "").trim().slice(0, 300),
        comment: String(body.comment || "").trim().slice(0, 500),
        status: "new",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      const orders = readOrders();
      orders.push(order);
      writeOrders(orders);
      return send(res, 201, {
        order: {
          id: order.id,
          createdAt: order.createdAt,
          payable: order.payable,
          total: order.total,
          status: order.status,
          itemsLabel: order.itemsLabel
        }
      });
    } catch (e) {
      console.error(e);
      return send(res, 500, { error: "Не удалось сохранить заказ." });
    }
  }

  // My orders
  if (req.method === "GET" && pathname === "/api/orders/me") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    const orders = readOrders()
      .filter((o) => o.userId === sess.user.id || (o.userEmail && o.userEmail === sess.user.email))
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
      .slice(0, 50)
      .map((o) => ({
        id: o.id,
        date: o.createdAt,
        items: o.itemsLabel,
        total: o.total,
        redeemedPoints: o.redeemedPoints,
        payable: o.payable,
        address: o.address,
        status: normalizeOrderStatus(o.status)
      }));
    return send(res, 200, { orders });
  }


  // User cancels own order
  if (req.method === "POST" && pathname === "/api/orders/cancel") {
    try {
      const sess = getSessionUser(req);
      if (!sess) return send(res, 401, { error: "Требуется вход." });
      const body = await readBody(req);
      const orderId = String(body.orderId || "");
      if (!orderId) return send(res, 400, { error: "Не указан заказ." });
      const orders = readOrders();
      const order = orders.find((o) => o.id === orderId);
      if (!order) return send(res, 404, { error: "Заказ не найден." });
      const owns =
        (order.userId && order.userId === sess.user.id) ||
        (order.userEmail && order.userEmail === sess.user.email);
      if (!owns) return send(res, 403, { error: "Это не ваш заказ." });
      const st = normalizeOrderStatus(order.status);
      if (!["new", "pending", "in_progress", "confirmed"].includes(st)) {
        return send(res, 400, {
          error: "Заказ уже в доставке или завершён — отменить можно только через кафе."
        });
      }
      order.status = "cancelled";
      order.updatedAt = new Date().toISOString();
      order.cancelledBy = "user";
      writeOrders(orders);
      return send(res, 200, {
        order: {
          id: order.id,
          status: "cancelled",
          payable: order.payable
        }
      });
    } catch (e) {
      console.error(e);
      return send(res, 500, { error: "Не удалось отменить заказ." });
    }
  }


  // Admin: all orders or by user
  if (req.method === "GET" && pathname === "/api/admin/orders") {
    const auth = requireAdmin();
    if (auth.error) return send(res, auth.error, { error: auth.msg });
    const url = new URL(req.url, "http://localhost");
    const userId = url.searchParams.get("userId");
    let orders = readOrders();
    if (userId) orders = orders.filter((o) => String(o.userId) === String(userId));
    orders = orders
      .slice()
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
      .slice(0, 200)
      .map((o) => ({
        id: o.id,
        userId: o.userId,
        userName: o.userName,
        userEmail: o.userEmail,
        phone: o.phone,
        createdAt: o.createdAt,
        payable: o.payable,
        total: o.total,
        redeemedPoints: o.redeemedPoints,
        status: normalizeOrderStatus(o.status),
        items: o.itemsLabel,
        address: o.address,
        comment: o.comment
      }));
    const all = readOrders().map((o) => ({ ...o, status: normalizeOrderStatus(o.status) }));
    const counts = {
      new: all.filter((o) => o.status === "new").length,
      in_progress: all.filter((o) => o.status === "in_progress").length,
      delivering: all.filter((o) => o.status === "delivering").length,
      completed: all.filter((o) => o.status === "completed").length,
      returned: all.filter((o) => o.status === "returned").length,
      cancelled: all.filter((o) => o.status === "cancelled").length
    };
    return send(res, 200, { orders, counts, site: siteOrderStats(all) });
  }

  // Admin: change order status
  if (req.method === "POST" && pathname === "/api/admin/orders/status") {
    try {
      const auth = requireAdmin();
      if (auth.error) return send(res, auth.error, { error: auth.msg });
      const body = await readBody(req);
      const orderId = String(body.orderId || "");
      const status = String(body.status || "").trim();
      const allowed = ["new", "pending", "in_progress", "delivering", "confirmed", "completed", "returned", "cancelled"];
      if (!orderId || !allowed.includes(status)) {
        return send(res, 400, { error: "Укажите orderId и статус: " + allowed.join(", ") });
      }
      const orders = readOrders();
      const order = orders.find((o) => o.id === orderId);
      if (!order) return send(res, 404, { error: "Заказ не найден." });
      order.status = status;
      order.updatedAt = new Date().toISOString();
      writeOrders(orders);
      return send(res, 200, { order: { id: order.id, status: order.status, payable: order.payable, userId: order.userId } });
    } catch (e) {
      console.error(e);
      return send(res, 500, { error: "Ошибка сервера." });
    }
  }


  if (pathname.startsWith("/api/")) return send(res, 404, { error: "API endpoint not found" });

  // Static
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const file = path.resolve(root, relative);
  if (file !== root && !file.startsWith(root + path.sep)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Not found");
    }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
});

initMessagingDb()
  .then(() => ensureAdmin())
  .then(async () => {
    const port = Number(process.env.PORT) || 3000;
    server.listen(port, "0.0.0.0", () =>
      console.log(`«Макошь» запущен на порту ${port}; данные: ${dataDir}; админ: ${ADMIN_EMAIL}`)
    );
  })
  .catch((err) => {
    console.error("Не удалось инициализировать админа:", err);
    process.exit(1);
  });
