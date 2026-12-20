const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");
const ai = require("./ai");

const { fail, customer, email } = require("./common");
const { cors, limit, staff, operator } = require("./control");
const renderUrl = process.env.RENDER_EXTERNAL_URL;
const production = process.env.NODE_ENV === "production" || Boolean(renderUrl);
const servePanel = require("./admin/server");
const port = Number(process.env.PORT) || 3000;
function origin(value) {
  const url = new URL(value);
  if (
    url.origin !== value ||
    !["https:", "http:"].includes(url.protocol) ||
    (production && url.protocol !== "https:")
  )
    throw Error("Проверьте SITE_ORIGIN и ADMIN_ORIGIN");
  return value;
}
const site = origin(process.env.SITE_ORIGIN || renderUrl || "http://localhost:" + port);
const panel = origin(process.env.ADMIN_ORIGIN || (production ? site : "http://localhost:3001"));
const panelUrl = panel === site ? site + "/admin/" : panel;
const connectionString = process.env.DATABASE_URL;
if ((renderUrl || process.env.RENDER === "true") && !connectionString)
  throw Error("Render требует DATABASE_URL для постоянного хранения данных.");
if (production && (!process.env.ADMIN_EMAIL || (process.env.ADMIN_PASSWORD || "").length < 12))
  throw Error("Задайте ADMIN_EMAIL и ADMIN_PASSWORD от 12 символов.");
const databaseHost = connectionString ? new URL(connectionString).hostname : "";
// Для удалённой PostgreSQL проверка сертификата включена по умолчанию.
// Для базы с самоподписанным сертификатом задайте PGSSL=allow явно
// или передайте корневой сертификат через PG_CA.
const pgSSL = process.env.PGSSL || "verify";
const db = connectionString
  ? new Pool({
      connectionString,
      max: 5,
      connectionTimeoutMillis: 15000,
      ssl:
        pgSSL === "disable" || ["localhost", "127.0.0.1"].includes(databaseHost)
          ? false
          : {
              rejectUnauthorized: pgSSL === "verify",
              ...(process.env.PG_CA ? { ca: process.env.PG_CA.replaceAll("\\n", "\n") } : {}),
            },
    })
  : null;
db?.on("error", () => console.error("Потеряно подключение к PostgreSQL"));
let dbReady = false;
let persistentMenu = null;
let persistentNews = null;
let persistentUsers = null;
let persistentSessions = null;
async function initMessagingDb() {
  if (!db) return;
  await db.query(
    `CREATE TABLE IF NOT EXISTS makosh_auth_store (store_key TEXT PRIMARY KEY, store_value JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`
  );
  const usersStored = await db.query("SELECT store_value FROM makosh_auth_store WHERE store_key='users'");
  if (usersStored.rows.length)
    persistentUsers = Array.isArray(usersStored.rows[0].store_value) ? usersStored.rows[0].store_value : [];
  else {
    persistentUsers = readJson(usersFile, []);
    if (!Array.isArray(persistentUsers)) persistentUsers = [];
    await db.query(
      "INSERT INTO makosh_auth_store(store_key,store_value) VALUES('users',$1::jsonb) ON CONFLICT(store_key) DO NOTHING",
      [JSON.stringify(persistentUsers)]
    );
  }
  const sessionsStored = await db.query(
    "SELECT store_value FROM makosh_auth_store WHERE store_key='sessions'"
  );
  if (sessionsStored.rows.length) persistentSessions = sessionsStored.rows[0].store_value || {};
  else {
    persistentSessions = readJson(sessionsFile, {});
    if (!persistentSessions || typeof persistentSessions !== "object") persistentSessions = {};
    await db.query(
      "INSERT INTO makosh_auth_store(store_key,store_value) VALUES('sessions',$1::jsonb) ON CONFLICT(store_key) DO NOTHING",
      [JSON.stringify(persistentSessions)]
    );
  }
  await db.query(
    `CREATE TABLE IF NOT EXISTS makosh_notifications (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, news_id TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), read_at TIMESTAMPTZ)`
  );
  await db.query(
    `CREATE INDEX IF NOT EXISTS makosh_notifications_user_idx ON makosh_notifications(user_id, created_at DESC)`
  );
  await db.query(
    `CREATE TABLE IF NOT EXISTS makosh_messages (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, sender_id TEXT NOT NULL, sender_role TEXT NOT NULL, body TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), read_at TIMESTAMPTZ)`
  );
  await db.query(
    `CREATE INDEX IF NOT EXISTS makosh_messages_thread_idx ON makosh_messages(user_id, created_at ASC)`
  );
  await db.query(
    `CREATE TABLE IF NOT EXISTS makosh_site_content (content_key TEXT PRIMARY KEY, content JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`
  );
  const menuResult = await db.query("SELECT content FROM makosh_site_content WHERE content_key='menu'");
  if (menuResult.rows.length)
    persistentMenu = Array.isArray(menuResult.rows[0].content) ? menuResult.rows[0].content : [];
  else {
    persistentMenu = readMenu();
    await db.query(
      "INSERT INTO makosh_site_content(content_key,content) VALUES('menu',$1::jsonb) ON CONFLICT(content_key) DO NOTHING",
      [JSON.stringify(persistentMenu)]
    );
  }
  const newsResult = await db.query("SELECT content FROM makosh_site_content WHERE content_key='news'");
  if (newsResult.rows.length)
    persistentNews = Array.isArray(newsResult.rows[0].content) ? newsResult.rows[0].content : [];
  else {
    persistentNews = readNews();
    await db.query(
      "INSERT INTO makosh_site_content(content_key,content) VALUES('news',$1::jsonb) ON CONFLICT(content_key) DO NOTHING",
      [JSON.stringify(persistentNews)]
    );
  }
  dbReady = true;
}
function requireMessagingDb(res) {
  if (!db || !dbReady) {
    send(res, 503, {
      error:
        "Система сообщений пока не подключена. Администратору нужно добавить PostgreSQL и DATABASE_URL в Render.",
    });
    return false;
  }
  return true;
}

const root = __dirname;
const dataDir = process.env.DATA_DIR || path.join(root, "data");
const usersFile = path.join(dataDir, "users.json");
const menuFile = path.join(dataDir, "menu.json");
const newsFile = path.join(dataDir, "news.json");
const sessionsFile = path.join(dataDir, "sessions.json");

const menuSeedFile = path.join(root, "menu_seed.json");

const ADMIN_EMAIL = email(process.env.ADMIN_EMAIL || "admin@makosh.ru");
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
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
  ".woff2": "font/woff2",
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
async function writeUsers(users) {
  if (db)
    await db.query(
      "INSERT INTO makosh_auth_store(store_key,store_value,updated_at) VALUES('users',$1::jsonb,NOW()) ON CONFLICT(store_key) DO UPDATE SET store_value=EXCLUDED.store_value,updated_at=NOW()",
      [JSON.stringify(users)]
    );
  try {
    writeJson(usersFile, users);
  } catch (e) {
    if (!db) throw e;
    console.error("Не записана резервная копия users");
  }
  persistentUsers = users;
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
function readNews() {
  if (Array.isArray(persistentNews)) return persistentNews;
  const data = readJson(newsFile, []);
  return Array.isArray(data) ? data : [];
}
let state;
function readOrders() {
  return state.read("orders");
}
async function writeOrders(orders) {
  await state.write("orders", orders);
}

function pointsEligibleItem(item) {
  return !/напит|drink|вода|сок|лимонад|кофе|чай/i.test(`${item?.cat || ""} ${item?.name || ""}`);
}

function calculateOrderPoints(items) {
  const eligible = Array.isArray(items)
    ? items.reduce((sum, item) => {
        const price = Number(item?.price) || 0;
        const qty = Number(item?.qty) || 0;
        return sum + (pointsEligibleItem(item) ? price * qty : 0);
      }, 0)
    : 0;
  // Баллы начисляются за всю подходящую еду в каждом заказе.
  return Math.max(0, Math.floor(eligible));
}

function findOrderOwner(order, users) {
  return users.find((u) => order.userId && String(u.id) === String(order.userId)) ||
    users.find((u) => order.userEmail && u.email && String(u.email).toLowerCase() === String(order.userEmail).toLowerCase()) ||
    null;
}

function syncOrderPoints(order, users) {
  const owner = findOrderOwner(order, users);
  const current = Math.floor(Number(order.pointsApplied) || 0);
  const earned = Math.max(0, Math.floor(Number(order.pointsEarned) || 0));
  const redeemed = Math.max(0, Math.floor(Number(order.redeemedPoints) || 0));
  const active = !["cancelled", "returned"].includes(normalizeOrderStatus(order.status));
  const desired = owner && customer(owner) && active ? earned - redeemed : 0;
  const delta = desired - current;
  if (owner && delta) owner.points = Math.max(0, Math.floor(Number(owner.points) || 0) + delta);
  order.pointsApplied = desired;
  return { owner, delta };
}

function readSessions() {
  if (persistentSessions && typeof persistentSessions === "object") return persistentSessions;
  const data = readJson(sessionsFile, {});
  return data && typeof data === "object" ? data : {};
}
async function writeSessions(sessions) {
  if (db)
    await db.query(
      "INSERT INTO makosh_auth_store(store_key,store_value,updated_at) VALUES('sessions',$1::jsonb,NOW()) ON CONFLICT(store_key) DO UPDATE SET store_value=EXCLUDED.store_value,updated_at=NOW()",
      [JSON.stringify(sessions)]
    );
  try {
    writeJson(sessionsFile, sessions);
  } catch (e) {
    if (!db) throw e;
    console.error("Не записана резервная копия sessions");
  }
  persistentSessions = sessions;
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
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

async function readBody(req) {
  if (req.body) return req.body;
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= 7 * 1024 * 1024) chunks.push(chunk);
  }
  if (size > 7 * 1024 * 1024) fail(413, "Тело запроса слишком большое.");
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    fail(400, "Некорректный JSON.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) fail(400, "Ожидается объект JSON.");
  return data;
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
  return crypto.timingSafeEqual(Buffer.from(result.hash, "hex"), Buffer.from(user.passwordHash, "hex"));
}

function publicUser(u) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone || null,
    points: u.points || 0,
    certificateId: u.certificateId || null,
    role: u.role || "user",
    banned: !!u.banned,
    ...(staff(u) ? { panelUrl } : {}),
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
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const sess = readSessions()[token];
  if (!sess) return null;
  if (sess.expires && Date.now() > sess.expires) return null;
  req.panel = !!sess.panel;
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
    if (userEmail && o.userEmail && String(o.userEmail).toLowerCase() === String(userEmail).toLowerCase())
      return true;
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
      items:
        o.itemsLabel || (Array.isArray(o.items) ? o.items.map((x) => x.name + " × " + x.qty).join(", ") : ""),
      address: o.address || null,
      phone: o.phone || null,
    })),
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

// Периоды считаются по календарю UTC. Это делает отчёты стабильными при
// запуске приложения в разных часовых поясах и не меняет исторические суммы.
function periodWindow(period = "month", now = new Date()) {
  const end = new Date(now);
  const start = new Date(end);
  if (period === "day") start.setUTCHours(0, 0, 0, 0);
  else if (period === "week") {
    start.setUTCHours(0, 0, 0, 0);
    const weekday = start.getUTCDay() || 7;
    start.setUTCDate(start.getUTCDate() - weekday + 1);
  } else if (period === "halfyear") {
    start.setUTCHours(0, 0, 0, 0);
    start.setUTCDate(1);
    start.setUTCMonth(start.getUTCMonth() - 5);
  } else if (period === "year") {
    start.setUTCHours(0, 0, 0, 0);
    start.setUTCMonth(0, 1);
  } else {
    start.setUTCHours(0, 0, 0, 0);
    start.setUTCDate(1);
  }
  return { period, from: start, to: end };
}
function periodOrders(orders, period) {
  const window = periodWindow(period);
  const list = orders.filter((o) => {
    const created = new Date(o.createdAt || 0);
    return Number.isFinite(created.getTime()) && created >= window.from && created <= window.to;
  });
  const byStatus = {};
  for (const o of list) {
    const status = normalizeOrderStatus(o.status);
    const bucket = byStatus[status] || { count: 0, amount: 0 };
    bucket.count += 1;
    bucket.amount += Number(o.payable) || 0;
    byStatus[status] = bucket;
  }
  const site = {
    ...siteOrderStats(list),
    clients: new Set(list.map((order) => order.userId || order.userEmail).filter(Boolean)).size,
  };
  return {
    period,
    from: window.from.toISOString(),
    to: window.to.toISOString(),
    orders: list,
    site,
    byStatus,
  };
}
function loyaltyConditionValue(condition, metrics) {
  if (condition.type === "orders_count") return metrics.orders;
  if (condition.type === "points") return metrics.points;
  return metrics.turnover;
}
function loyaltyConditionPassed(condition, metrics) {
  const current = loyaltyConditionValue(condition, metrics);
  const target = Number(condition.value) || 0;
  if (condition.operator === "gt") return current > target;
  if (condition.operator === "lte") return current <= target;
  if (condition.operator === "lt") return current < target;
  return current >= target;
}
function loyaltyConditionProgress(condition, metrics) {
  const current = loyaltyConditionValue(condition, metrics);
  const target = Number(condition.value) || 0;
  if (loyaltyConditionPassed(condition, metrics)) return 1;
  if (target <= 0) return 0;
  if (["lt", "lte"].includes(condition.operator)) return 0;
  return Math.max(0, Math.min(1, current / target));
}
function loyaltyForUser(user, orders) {
  const ownOrders = orders.filter((o) =>
    (o.userId && String(o.userId) === String(user.id)) ||
    (o.userEmail && user.email && String(o.userEmail).toLowerCase() === String(user.email).toLowerCase())
  );
  const validOrders = ownOrders.filter((o) => !["cancelled", "returned"].includes(normalizeOrderStatus(o.status)));
  const metrics = {
    turnover: validOrders.reduce((sum, o) => sum + (Number(o.payable) || 0), 0),
    orders: validOrders.length,
    points: Number(user.points) || 0,
  };
  const configured = Array.isArray(state?.read("certificates")) ? state.read("certificates") : [];
  let currentIndex = -1;
  const certificates = configured.map((certificate, index) => {
    const conditions = Array.isArray(certificate.conditions) ? certificate.conditions : [];
    const progress = conditions.length
      ? Math.max(...conditions.map((condition) => loyaltyConditionProgress(condition, metrics)))
      : 0;
    const achieved = conditions.some((condition) => loyaltyConditionPassed(condition, metrics));
    if (achieved) currentIndex = index;
    return {
      id: certificate.id,
      name: certificate.name,
      discountPercent: Number(certificate.discountPercent) || 0,
      redemptionPercent: Number(certificate.redemptionPercent) || 0,
      conditions,
      achieved,
      progress,
    };
  });
  const manualIndex = user.certificateId
    ? certificates.findIndex((certificate) => String(certificate.id) === String(user.certificateId))
    : -1;
  if (manualIndex >= 0) {
    certificates.forEach((certificate, index) => {
      certificate.achieved = index <= manualIndex;
      if (index <= manualIndex) certificate.progress = 1;
    });
    currentIndex = manualIndex;
  }
  const current = currentIndex >= 0 ? certificates[currentIndex] : null;
  const next = currentIndex + 1 < certificates.length ? certificates[currentIndex + 1] : null;
  return {
    metrics,
    currentId: current?.id || null,
    currentName: current?.name || null,
    nextId: next?.id || null,
    nextName: next?.name || null,
    certificates,
  };
}
function userProfile(user, orders) {
  const all = orders
    .filter((o) => (o.userId && String(o.userId) === String(user.id)) || (o.userEmail && user.email && String(o.userEmail).toLowerCase() === String(user.email).toLowerCase()))
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  const turnover = (period) => periodOrders(all, period).site.turnover;
  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email || null,
      phone: user.phone || null,
      points: user.points || 0,
      certificateId: user.certificateId || null,
      createdAt: user.createdAt || null,
    },
    turnover: {
      day: turnover("day"),
      week: turnover("week"),
      month: turnover("month"),
      halfyear: turnover("halfyear"),
      year: turnover("year"),
    },
    loyalty: loyaltyForUser(user, orders),
    orders: all.map((o) => ({
      id: o.id,
      createdAt: o.createdAt,
      payable: Number(o.payable) || 0,
      total: Number(o.total) || 0,
      redeemedPoints: Number(o.redeemedPoints) || 0,
      pointsEarned: Number(o.pointsEarned) || 0,
      paymentType: o.paymentType || "Картой при получении",
      status: normalizeOrderStatus(o.status),
      items: o.itemsLabel || "",
      phone: o.phone || null,
      address: o.address || null,
    })),
  };
}

let catalog, mail, control;
async function initialize() {
  ensureDir();
  if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12 || ADMIN_PASSWORD.length > 200)
    throw Error("Укажите ADMIN_PASSWORD длиной от 12 до 200 символов");
  const users = readUsers().slice();
  let admin = users.find((u) => u.email?.toLowerCase() === ADMIN_EMAIL);
  if (!admin && users.some((u) => u.role === "admin"))
    throw Error(
      "Укажите ADMIN_EMAIL существующего администратора. Создание второго владельца при старте запрещено."
    );
  if (admin && admin.role !== "admin") throw Error("ADMIN_EMAIL уже принадлежит другой учётной записи");
  if (!admin || !(await verifyPassword(ADMIN_PASSWORD, admin))) {
    const { salt, hash } = await hashPassword(ADMIN_PASSWORD);
    if (!admin) {
      admin = {
        id: crypto.randomUUID(),
        name: ADMIN_NAME,
        email: ADMIN_EMAIL,
        role: "admin",
        points: 0,
        banned: false,
        createdAt: new Date().toISOString(),
      };
      users.push(admin);
    }
    Object.assign(admin, { salt, passwordHash: hash });
    await writeUsers(users);
  }
  const sessions = readSessions();
  const customers = new Set(users.filter(customer).map((u) => u.id));
  const active = Object.fromEntries(
    Object.entries(sessions).filter(([, v]) => v.expires > Date.now() && customers.has(v.userId))
  );
  if (Object.keys(active).length !== Object.keys(sessions).length) await writeSessions(active);
  if (!fs.existsSync(newsFile)) writeJson(newsFile, readNews());
  state = await require("./state")({ db, dataDir, readJson, writeJson });
  const shared = { state, db, dataDir, readJson, writeJson, readUsers, readOrders, send };
  catalog = await require("./catalog")({ ...shared, readMenu, readNews });
  mail = require("./mail")({ ...shared, origin: site });
  control = require("./control").create({
    ...shared,
    readSessions,
    writeSessions,
    writeUsers,
    publicUser,
    hashPassword,
    site,
    panel: panelUrl,
    mail,
  });
}
let pending = Promise.resolve();
const server = http.createServer(async (req, res) => {
  try {
    let url;
    try {
      url = new URL(req.url, "http://localhost");
    } catch {
      fail(400, "Некорректный адрес.");
    }
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      fail(400, "Некорректный путь.");
    }
    if (pathname.startsWith("/api/")) {
      cors(req, res, site, panel);
      if (req.method === "OPTIONS") {
        res.writeHead(204);
        return res.end();
      }
      if (["/api/subscription/confirm", "/api/subscription/unsubscribe"].includes(pathname))
        return await mail.link(req, res, url, pathname.endsWith("/confirm"));
      if (["/api/login", "/api/register"].includes(pathname)) {
        const ip =
          process.env.TRUST_PROXY === "1" ? req.headers["x-forwarded-for"]?.split(",").pop().trim() : null;
        limit("auth:" + (ip || req.socket.remoteAddress), 30);
      }
      if (["POST", "DELETE"].includes(req.method)) {
        req.body = await readBody(req);
        if (!pathname.startsWith("/api/admin/ai/")) {
          const work = pending.then(() => route(req, res, pathname));
          pending = work.catch(() => {});
          return await work;
        }
      }
    }
    await route(req, res, pathname);
  } catch (e) {
    if (!e.status) console.error("Ошибка обработки", e.stack || e.code || e.name);
    if (!res.headersSent)
      send(res, e.status || 500, { error: e.status ? e.message : "Не удалось обработать запрос." });
    else res.end();
  }
});
function publicCmsContent() {
  const content = { ...(control.config().content || {}) };
  for (const [key, name] of [["heroImage", "hero"], ["loyaltyImage", "loyalty"]]) {
    if (/^data:image\/(?:jpeg|png|gif|webp);base64,/.test(content[key] || "")) {
      const digest = crypto.createHash("sha1").update(content[key]).digest("hex").slice(0, 12);
      content[key] = `/api/site-image/${name}?v=${digest}`;
    }
  }
  return content;
}
async function route(req, res, pathname) {
  const method = req.method;
  if (pathname === "/api/site" && method === "GET") {
    const config = control.config();
    const content = publicCmsContent();
    return send(res, 200, {
      ...config,
      content,
      siteContent: content,
      mailEnabled: mail.enabled,
      ...catalog.versions(),
    });
  }
  if (pathname === "/api/site-image/hero" || pathname === "/api/site-image/loyalty") {
    if (method !== "GET") return send(res, 405, { error: "Method not allowed" });
    const key = pathname.endsWith("/hero") ? "heroImage" : "loyaltyImage";
    const value = control.config().content?.[key] || "";
    const match = /^data:(image\/(?:jpeg|png|gif|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(value);
    if (!match) {
      res.writeHead(404, { "Cache-Control": "no-store" });
      return res.end("Not found");
    }
    const data = Buffer.from(match[2], "base64");
    res.writeHead(200, {
      "Content-Type": match[1],
      "Content-Length": data.length,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    });
    return res.end(data);
  }
  if (pathname === "/api/site-content" && method === "GET")
    return send(res, 200, { content: publicCmsContent() });
  if (
    pathname.startsWith("/api/admin/") ||
    pathname === "/api/messages" ||
    pathname === "/api/subscription"
  ) {
    const sess = getSessionUser(req);
    req.actor = sess?.user;
    if (method !== "GET" && req.actor && staff(req.actor)) control.audit(req, res, pathname);
    if (!sess) fail(401, "Требуется вход.");
    if (pathname === "/api/subscription") return mail.subscription(req, res);
    if (pathname.startsWith("/api/admin/")) {
      const route = pathname.slice("/api/admin/".length);
      const content = route.match(/^(menu|news|categories)(?:\/([^/]+))?$/);
      const allowed =
        sess.user.role === "admin" ||
        (sess.user.role === "editor" && (content || route.startsWith("ai/"))) ||
        (sess.user.role === "operator" &&
          (["orders", "orders/status", "users"].includes(route) || /^users\//.test(route) ||
            (route === "conversations" && method === "GET")));
      if (!allowed) fail(403, "Недостаточно прав.");
      if (content) return catalog.handle(req, res, content[1], content[2]);
      if (["staff", "settings", "revoke", "audit", "certificates"].includes(route))
        return control.handle(req, res, route);
      if (/^(mail|templates|campaigns)(\/|$)/.test(route)) return mail.admin(req, res, route);
      if (route.startsWith("ai/")) limit("ai:" + sess.user.id, 15);
    }
  }

  if (req.method === "GET" && pathname === "/api/health") {
    return send(res, 200, { ok: true, service: "makosh-auth", storage: db ? "postgres" : "files" });
  }

  if (method === "GET" && pathname.startsWith("/api/menu-image/"))
    return catalog.serveImage(res, pathname);

  // Public menu
  if (req.method === "GET" && pathname === "/api/menu") {
    return send(res, 200, { items: catalog.publicMenu() });
  }

  // Public news
  if (req.method === "GET" && pathname === "/api/news") {
    const news = catalog.publicNews();
    return send(res, 200, { items: news });
  }

  // Auth: register / login
  if (req.method === "POST" && (pathname === "/api/register" || pathname === "/api/login")) {
    if (pathname === "/api/login" && req.body.staff === true) control.audit(req, res, pathname);
    try {
      const body = await readBody(req);
      // Поддерживаем текущую форму и старые версии админки, которые
      // отправляли единое поле login.
      const submittedLogin = String(body.login || "").trim();
      const submittedEmail = String(body.email || "").trim() ||
        (submittedLogin.includes("@") ? submittedLogin : "");
      const submittedPhone = String(body.phone || "").trim() ||
        (!submittedLogin.includes("@") ? submittedLogin : "");
      const rawPhone = submittedPhone;
      const phone = normalizePhone(rawPhone);
      const legacyEmail = submittedEmail.toLowerCase();
      const password = String(body.password || "");
      if (pathname === "/api/register" && !phone)
        return send(res, 400, { error: "Укажите корректный номер телефона." });
      if (pathname === "/api/login" && !phone && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(legacyEmail))
        return send(res, 400, { error: "Укажите номер телефона." });
      if (password.length < 6 || password.length > 200) {
        return send(res, 400, { error: "Пароль должен содержать минимум 6 символов." });
      }
      const users = readUsers().slice();

      if (pathname === "/api/register") {
        if (users.some((u) => u.phone && normalizePhone(u.phone) === phone)) {
          return send(res, 409, { error: "Этот номер телефона уже зарегистрирован." });
        }
        const name = String(body.name || "")
          .trim()
          .slice(0, 100);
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
          createdAt: new Date().toISOString(),
        };
        users.push(user);
        await writeUsers(users);
        const token = createToken();
        const sessions = { ...readSessions() };
        sessions[token] = { userId: user.id, expires: Date.now() + 30 * 24 * 60 * 60 * 1000 };
        await writeSessions(sessions);
        return send(res, 201, { user: publicUser(user), token });
      }

      // login
      // Phone is the primary login identifier. Existing administrator/legacy accounts can still use email.
      const user = phone
        ? users.find((u) => u.phone && normalizePhone(u.phone) === phone)
        : users.find((u) => String(u.email || "").toLowerCase() === legacyEmail);
      if (!user || !(await verifyPassword(password, user))) {
        return send(res, 401, { error: "Проверьте номер телефона и пароль." });
      }
      if (body.staff === true && !staff(user))
        return send(res, 403, { error: "Доступ только для сотрудников." });
      if (staff(user)) {
        req.actor = user;
        if (body.staff !== true) control.audit(req, res, pathname);
      }
      if (user.banned) {
        return send(res, 403, { error: "Аккаунт заблокирован. Обратитесь в кафе." });
      }
      const token = createToken();
      const sessions = { ...readSessions() };
      sessions[token] = {
        userId: user.id,
        panel: body.staff === true,
        expires: Date.now() + (staff(user) ? 8 : 720) * 3600000,
      };
      await writeSessions(sessions);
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
      const sess = getSessionUser(req);
      if (sess && staff(sess.user)) {
        req.actor = sess.user;
        control.audit(req, res, pathname);
      }
      const sessions = { ...readSessions() };
      if (!Object.hasOwn(sessions, token)) return send(res, 200, { ok: true });
      delete sessions[token];
      await writeSessions(sessions);
    }
    return send(res, 200, { ok: true });
  }

  // Me (refresh profile)
  if (req.method === "GET" && pathname === "/api/me") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    return send(res, 200, { user: publicUser(sess.user) });
  }

  // Broadcast notifications for the current customer.
  if (req.method === "GET" && pathname === "/api/notifications") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (!requireMessagingDb(res)) return;
    const result = await db.query(
      'SELECT id,news_id AS "newsId",title,body,created_at AS "createdAt",read_at AS "readAt" FROM makosh_notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100',
      [sess.user.id]
    );
    return send(res, 200, { items: result.rows });
  }

  if (req.method === "POST" && pathname === "/api/notifications/read") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (!requireMessagingDb(res)) return;
    const body = await readBody(req);
    await db.query("UPDATE makosh_notifications SET read_at=NOW() WHERE id=$1 AND user_id=$2", [
      String(body.id || ""),
      sess.user.id,
    ]);
    return send(res, 200, { ok: true });
  }

  // Private support chat: a customer talks only to admins; admins choose a customer thread.
  if (req.method === "GET" && pathname === "/api/messages") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (!requireMessagingDb(res)) return;
    const url = new URL(req.url, "http://localhost");
    const targetUserId = operator(sess.user) ? String(url.searchParams.get("userId") || "") : sess.user.id;
    if (!targetUserId) return send(res, 400, { error: "Выберите диалог." });
    if (!operator(sess.user) && targetUserId !== sess.user.id)
      return send(res, 403, { error: "Нет доступа к этому диалогу." });
    const target = readUsers().find((u) => u.id === targetUserId);
    if (!target || !customer(target)) return send(res, 404, { error: "Покупатель не найден." });
    const result = await db.query(
      'SELECT id,user_id AS "userId",sender_id AS "senderId",sender_role AS "senderRole",body,created_at AS "createdAt" FROM (SELECT * FROM makosh_messages WHERE user_id=$1 ORDER BY created_at DESC LIMIT 500) recent ORDER BY created_at ASC',
      [targetUserId]
    );
    await db.query(
      "UPDATE makosh_messages SET read_at=NOW() WHERE user_id=$1 AND sender_role<>$2 AND read_at IS NULL",
      [targetUserId, operator(sess.user) ? "admin" : "user"]
    );
    return send(res, 200, {
      user: { id: target.id, name: target.name, email: target.email },
      items: result.rows,
    });
  }

  if (req.method === "GET" && pathname === "/api/admin/conversations") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (!operator(sess.user)) return send(res, 403, { error: "Недостаточно прав." });
    if (!requireMessagingDb(res)) return;
    const result = await db.query(`SELECT user_id AS "userId", MAX(created_at) AS "lastAt",
      (SELECT body FROM makosh_messages mm WHERE mm.user_id=makosh_messages.user_id ORDER BY mm.created_at DESC LIMIT 1) AS "lastMessage"
      FROM makosh_messages GROUP BY user_id ORDER BY MAX(created_at) DESC`);
    const users = readUsers();
    const items = result.rows
      .map((row) => {
        const u = users.find((x) => x.id === row.userId);
        return u ? { ...row, name: u.name, email: u.email } : null;
      })
      .filter(Boolean);
    return send(res, 200, { items });
  }

  if (req.method === "POST" && pathname === "/api/messages") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (!requireMessagingDb(res)) return;
    const body = await readBody(req);
    const userId = operator(sess.user) ? String(body.userId || "") : sess.user.id;
    const message = String(body.body || "")
      .trim()
      .slice(0, 3000);
    const target = readUsers().find((u) => u.id === userId);
    if (!target || !customer(target)) return send(res, 404, { error: "Покупатель не найден." });
    if (!message) return send(res, 400, { error: "Введите сообщение." });
    const id = crypto.randomUUID();
    await db.query(
      "INSERT INTO makosh_messages(id,user_id,sender_id,sender_role,body) VALUES($1,$2,$3,$4,$5)",
      [id, userId, sess.user.id, operator(sess.user) ? "admin" : "user", message]
    );
    return send(res, 201, {
      item: {
        id,
        userId,
        senderId: sess.user.id,
        senderRole: sess.user.role,
        body: message,
        createdAt: new Date().toISOString(),
      },
    });
  }

  // Admin deletes a support chat (entire thread with a customer)
  if (req.method === "DELETE" && pathname === "/api/admin/conversations") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (!operator(sess.user)) return send(res, 403, { error: "Недостаточно прав." });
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
    const target = readUsers().find((u) => u.id === userId);
    if (!target || !customer(target)) return send(res, 404, { error: "Покупатель не найден." });
    const result = await db.query("DELETE FROM makosh_messages WHERE user_id=$1", [userId]);
    return send(res, 200, { ok: true, deleted: result.rowCount || 0, userId });
  }

  // Admin deletes a single support message
  if (req.method === "DELETE" && pathname.startsWith("/api/admin/messages/")) {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (!operator(sess.user)) return send(res, 403, { error: "Недостаточно прав." });
    if (!requireMessagingDb(res)) return;
    const messageId = pathname.slice("/api/admin/messages/".length);
    if (!messageId) return send(res, 400, { error: "Не указано сообщение." });
    const result = await db.query('DELETE FROM makosh_messages WHERE id=$1 RETURNING user_id AS "userId"', [
      messageId,
    ]);
    if (!result.rowCount) return send(res, 404, { error: "Сообщение не найдено." });
    return send(res, 200, { ok: true, userId: result.rows[0].userId });
  }

  // Разрешения на конкретные операции проверены в начале route.
  const requireStaff = () => {
    const sess = getSessionUser(req);
    if (!sess) return { error: 401, msg: "Требуется вход." };
    if (!staff(sess.user)) return { error: 403, msg: "Недостаточно прав." };
    return { sess };
  };

  // AI helpers: optional service, isolated errors never affect core site features.
  if (
    req.method === "POST" &&
    (pathname === "/api/admin/ai/news-review" || pathname === "/api/admin/ai/menu-description")
  ) {
    const auth = requireStaff();
    if (auth.error) return send(res, auth.error, { error: auth.msg });
    try {
      const body = await readBody(req);
      const result = pathname.endsWith("news-review")
        ? await ai.reviewNews(body.text)
        : await ai.describeDish(body);
      return send(res, 200, { result });
    } catch (error) {
      return send(res, 503, {
        error:
          error.name === "AbortError"
            ? "ИИ не ответил вовремя. Попробуйте позже."
            : "ИИ временно недоступен. Проверьте подключение и ключ.",
      });
    }
  }

  // Update a customer's points and manually selected certificate.
  if (req.method === "POST" && pathname.startsWith("/api/admin/users/")) {
    const auth = requireStaff();
    if (auth.error) return send(res, auth.error, { error: auth.msg });
    const userId = pathname.slice("/api/admin/users/".length);
    const users = readUsers().map((u) => ({ ...u }));
    const target = users.find((u) => String(u.id) === String(userId) && customer(u));
    if (!target) return send(res, 404, { error: "Клиент не найден." });
    const body = await readBody(req);
    if (body.points !== undefined) {
      const points = Number(body.points);
      if (!Number.isFinite(points) || points < 0 || points > 1000000000)
        return send(res, 400, { error: "Укажите корректное количество баллов." });
      target.points = Math.floor(points);
    }
    if (Object.hasOwn(body, "certificateId")) {
      const certificateId = String(body.certificateId || "").trim();
      const certificates = Array.isArray(state.read("certificates")) ? state.read("certificates") : [];
      if (certificateId && !certificates.some((certificate) => String(certificate.id) === certificateId))
        return send(res, 400, { error: "Такой сертификат не найден." });
      target.certificateId = certificateId || null;
    }
    await writeUsers(users);
    return send(res, 200, {
      user: publicUser(target),
      loyalty: loyaltyForUser(target, readOrders()),
    });
  }

  // List users with order stats
  if (req.method === "GET" && pathname.startsWith("/api/admin/users/")) {
    const auth = requireStaff();
    if (auth.error) return send(res, auth.error, { error: auth.msg });
    const userId = pathname.slice("/api/admin/users/".length);
    const target = readUsers().find((u) => String(u.id) === String(userId) && customer(u));
    if (!target) return send(res, 404, { error: "Клиент не найден." });
    return send(res, 200, userProfile(target, readOrders()));
  }
  if (req.method === "GET" && pathname === "/api/admin/users") {
    const auth = requireStaff();
    if (auth.error) return send(res, auth.error, { error: auth.msg });
    const orders = readOrders();
    const users = readUsers()
      .filter((u) => customer(u) || (u.role === "admin" && auth.sess.user.role === "admin"))
      .map((u) => {
        const st = orderStatsForUser(orders, u.id, u.email);
        return {
          id: u.id,
          name: u.name,
          email: u.email,
          phone: u.phone || null,
          role: u.role || "user",
          banned: !!u.banned,
          points: u.points || 0,
          certificateId: u.certificateId || null,
          createdAt: u.createdAt || null,
          stats: {
            purchases: st.purchases,
            returns: st.returns,
            turnover: st.turnover,
            returnedSum: st.returnedSum,
            netRevenue: st.netRevenue,
            orderCount: st.orderCount,
            lastOrderAt: st.lastOrderAt,
          },
          lastOrders: st.lastOrders,
        };
      });
    return send(res, 200, { users, site: siteOrderStats(orders) });
  }

  // Ban / unban
  if (req.method === "POST" && pathname === "/api/admin/ban") {
    try {
      const auth = requireStaff();
      if (auth.error) return send(res, auth.error, { error: auth.msg });
      const body = await readBody(req);
      const userId = String(body.userId || "");
      if (typeof body.banned !== "boolean") return send(res, 400, { error: "Проверьте статус блокировки." });
      const banned = body.banned;
      if (!userId) return send(res, 400, { error: "Не указан пользователь." });
      const users = readUsers().map((u) => ({ ...u }));
      const target = users.find((u) => u.id === userId);
      if (!target) return send(res, 404, { error: "Пользователь не найден." });
      if (!customer(target)) return send(res, 403, { error: "Нельзя заблокировать администратора." });
      target.banned = banned;
      await writeUsers(users);
      // kill sessions of banned user
      if (banned) {
        const sessions = { ...readSessions() };
        for (const [t, s] of Object.entries(sessions)) {
          if (s.userId === userId) delete sessions[t];
        }
        await writeSessions(sessions);
      }
      return send(res, 200, { user: { id: target.id, banned: target.banned } });
    } catch (e) {
      console.error(e);
      return send(res, 500, { error: "Ошибка сервера." });
    }
  }

  // Create order
  if (req.method === "POST" && pathname === "/api/orders") {
    try {
      const body = await readBody(req);
      const sess = getSessionUser(req);
      if (!sess)
        return send(res, 401, { error: "Для оформления заказа зарегистрируйтесь или войдите в аккаунт." });
      if (!control.config().acceptOrders) fail(409, "Приём заказов временно приостановлен.");
      const { normalized, total, payable, redeemedPoints } = catalog.quote(body, sess.user);
      const earnedPoints = calculateOrderPoints(normalized);
      const pointsDelta = earnedPoints - redeemedPoints;
      const users = readUsers().map((u) => ({ ...u }));
      const owner = users.find((u) => String(u.id) === String(sess.user.id));
      const phone = body.phone
        ? normalizePhone(body.phone) || String(body.phone).trim().slice(0, 30)
        : (sess && sess.user.phone) || null;
      const order = {
        id: crypto.randomUUID(),
        userId: sess ? sess.user.id : null,
        userEmail: sess
          ? sess.user.email
          : String(body.email || "")
              .trim()
              .toLowerCase() || null,
        userName: sess
          ? sess.user.name
          : String(body.name || "")
              .trim()
              .slice(0, 100),
        phone,
        items: normalized,
        itemsLabel: normalized.map((x) => x.name + " × " + x.qty).join(", "),
        total,
        redeemedPoints,
        payable,
        paymentType: String(body.paymentType || "Картой при получении").slice(0, 80),
        pointsEarned: earnedPoints,
        pointsApplied: owner && customer(owner) ? pointsDelta : 0,
        address: String(body.address || "")
          .trim()
          .slice(0, 300),
        comment: String(body.comment || "")
          .trim()
          .slice(0, 500),
        status: "new",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const orders = readOrders();
      orders.push(order);
      await writeOrders(orders);
      if (owner && customer(owner)) {
        owner.points = Math.max(0, Math.floor(Number(owner.points) || 0) + pointsDelta);
        await writeUsers(users);
      }
      return send(res, 201, {
        user: owner ? publicUser(owner) : publicUser(sess.user),
        pointsEarned: earnedPoints,
        order: {
          id: order.id,
          createdAt: order.createdAt,
          payable: order.payable,
          total: order.total,
          status: order.status,
          itemsLabel: order.itemsLabel,
        },
      });
    } catch (e) {
      if (e.status) throw e;
      console.error(e);
      return send(res, 500, { error: "Не удалось сохранить заказ." });
    }
  }

  // My orders
  if (req.method === "GET" && pathname === "/api/orders/me") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    const allOrders = readOrders();
    const orders = allOrders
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
        status: normalizeOrderStatus(o.status),
      }));
    return send(res, 200, { user: publicUser(sess.user), orders, loyalty: loyaltyForUser(sess.user, allOrders) });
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
          error: "Заказ уже в доставке или завершён — отменить можно только через кафе.",
        });
      }
      order.status = "cancelled";
      order.updatedAt = new Date().toISOString();
      order.cancelledBy = "user";
      const users = readUsers().map((u) => ({ ...u }));
      const pointSync = syncOrderPoints(order, users);
      await writeOrders(orders);
      if (pointSync.owner && pointSync.delta) await writeUsers(users);
      return send(res, 200, {
        user: pointSync.owner ? publicUser(pointSync.owner) : publicUser(sess.user),
        order: {
          id: order.id,
          status: "cancelled",
          payable: order.payable,
        },
      });
    } catch (e) {
      console.error(e);
      return send(res, 500, { error: "Не удалось отменить заказ." });
    }
  }

  // Admin: all orders or by user
  if (req.method === "GET" && pathname === "/api/admin/orders") {
    const auth = requireStaff();
    if (auth.error) return send(res, auth.error, { error: auth.msg });
    const url = new URL(req.url, "http://localhost");
    if (url.searchParams.get("watch") === "1") {
      const watchedOrders = readOrders()
        .slice()
        .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
      return send(res, 200, {
        total: watchedOrders.length,
        latest: watchedOrders[0]?.id || null,
      });
    }
    const userId = url.searchParams.get("userId");
    const period = ["day", "week", "month", "halfyear", "year"].includes(url.searchParams.get("period"))
      ? url.searchParams.get("period")
      : "month";
    let orders = readOrders();
    if (userId) orders = orders.filter((o) => String(o.userId) === String(userId));
    const allForPeriod = periodOrders(orders, period);
    orders = allForPeriod.orders
      .slice()
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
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
        pointsEarned: o.pointsEarned || 0,
        paymentType: o.paymentType || "Картой при получении",
        status: normalizeOrderStatus(o.status),
        items: o.itemsLabel,
        address: o.address,
        comment: o.comment,
      }));
    const all = allForPeriod.orders.map((o) => ({ ...o, status: normalizeOrderStatus(o.status) }));
    const { orders: _periodOrders, ...periodMeta } = allForPeriod;
    const counts = {
      new: all.filter((o) => o.status === "new").length,
      in_progress: all.filter((o) => o.status === "in_progress").length,
      delivering: all.filter((o) => o.status === "delivering").length,
      completed: all.filter((o) => o.status === "completed").length,
      returned: all.filter((o) => o.status === "returned").length,
      cancelled: all.filter((o) => o.status === "cancelled").length,
    };
    return send(res, 200, {
      orders,
      counts,
      site: allForPeriod.site,
      period: periodMeta,
      statusSummary: allForPeriod.byStatus,
    });
  }

  // Admin: change order status
  if (req.method === "POST" && pathname === "/api/admin/orders/status") {
    try {
      const auth = requireStaff();
      if (auth.error) return send(res, auth.error, { error: auth.msg });
      const body = await readBody(req);
      const orderId = String(body.orderId || "");
      const status = String(body.status || "").trim();
      const allowed = [
        "new",
        "pending",
        "in_progress",
        "delivering",
        "confirmed",
        "completed",
        "returned",
        "cancelled",
      ];
      if (!orderId || !allowed.includes(status)) {
        return send(res, 400, { error: "Укажите orderId и статус: " + allowed.join(", ") });
      }
      const orders = readOrders();
      const order = orders.find((o) => o.id === orderId);
      if (!order) return send(res, 404, { error: "Заказ не найден." });
      if (
        (req.panel || body.expectedStatus !== undefined) &&
        body.expectedStatus !== normalizeOrderStatus(order.status)
      )
        return send(res, 409, { error: "Заказ уже изменён. Обновите список." });
      order.status = status;
      order.updatedAt = new Date().toISOString();
      const users = readUsers().map((u) => ({ ...u }));
      const pointSync = syncOrderPoints(order, users);
      await writeOrders(orders);
      if (pointSync.owner && pointSync.delta) await writeUsers(users);
      return send(res, 200, {
        user: pointSync.owner ? publicUser(pointSync.owner) : null,
        order: { id: order.id, status: order.status, payable: order.payable, userId: order.userId },
      });
    } catch (e) {
      console.error(e);
      return send(res, 500, { error: "Ошибка сервера." });
    }
  }

  if (pathname.startsWith("/api/")) return send(res, 404, { error: "API endpoint not found" });

  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    if (pathname === "/admin") {
      res.writeHead(308, { Location: "/admin/" });
      return res.end();
    }
    return servePanel(req, res, pathname.slice(6), site);
  }
  // Static
  const relative = pathname === "/" || pathname === "/index.html" ? "site.html" : pathname.replace(/^\/+/, "");
  if (
    !/^(?:site\.html|(?:assets\/)?[\w/-]+\.(?:jpg|jpeg|png|webp))$/i.test(relative) ||
    (relative.includes("/") && !relative.startsWith("assets/"))
  ) {
    res.writeHead(404);
    return res.end("Not found");
  }
  // Старые адреса остаются действительными после удаления дубликатов.
  const folder = /^uds-\d{2}\.webp$/.test(relative) ? "assets/menu/uds_fixed"
    : /^(hero|story)\.jpg$/.test(relative) ? "assets" : ".";
  const file = path.resolve(root, folder, relative);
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
}

initMessagingDb()
  .then(() => initialize())
  .then(async () => {
    server.listen(port, "0.0.0.0", () =>
      console.log(`«Макошь» запущен на порту ${port}; данные: ${dataDir}; админ: ${ADMIN_EMAIL}`)
    );
  })
  .catch((err) => {
    console.error(
      "Ошибка запуска:",
      err.code === "DEPTH_ZERO_SELF_SIGNED_CERT"
        ? "PostgreSQL использует самоподписанный сертификат. Задайте PG_CA или явно PGSSL=allow."
        : err.code ||
          (err.message.includes("ADMIN_") ? err.message : "Проверьте подключение к PostgreSQL и настройки.")
    );
    process.exit(1);
  });
