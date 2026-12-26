const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");
const ai = require("./ai");
const images = require("./site-images");
const gifts = require("./gifts");
let greetings;
const localAI = require("./local-ai");

const { fail, customer, email, field } = require("./common");
const { cors, limit, staff, operator } = require("./control");
const renderUrl = process.env.RENDER_EXTERNAL_URL;
const production = process.env.NODE_ENV === "production" || Boolean(renderUrl);
// Панель раздаёт основной сервер. Для запуска не нужен модуль admin/server.js.
const panelFiles = {
  "/index.html": "text/html",
  "/app.js": "text/javascript",
  "/style.css": "text/css",
  "/greetings.css": "text/css",
  "/greetings.js": "text/javascript",
  "/rewards.js": "text/javascript",
  "/icons.svg": "image/svg+xml",
  "/config.js": "text/javascript",
};
// Резерв разметки, иконок и стилей для установок без папки admin. Скрипт панели хранится в admin-app.js.
const panelFallback = JSON.parse(require("node:zlib").gunzipSync(
  Buffer.from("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", "base64")
).toString("utf8"));
async function servePanel(req, res, url, apiOrigin) {
  const file = url === "/" ? "/index.html" : url;
  if (req.method !== "GET" || !Object.hasOwn(panelFiles, file)) {
    res.writeHead(404);
    return res.end();
  }
  let content;
  if (file === "/config.js") {
    content = "window.API=" + JSON.stringify(apiOrigin);
  } else {
    const name = file.slice(1);
    // Поддерживаем и прежнее расположение исходников в admin/.
    for (const candidate of ["admin-" + name, path.join("admin", name), name]) {
      try {
        content = await fs.promises.readFile(path.join(__dirname, candidate));
        break;
      } catch (error) {
        if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      }
    }
    content ??= panelFallback[file];
    if (content == null) {
      console.error("Отсутствует файл панели: admin-" + name);
      res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      return res.end("Файлы панели загружены не полностью. Обновите проект из архива.");
    }
  }
  res.writeHead(200, {
    "Content-Type": panelFiles[file] + "; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy":
      "default-src 'self'; connect-src " + apiOrigin + "; img-src 'self' data: https: " + apiOrigin + "; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'",
  });
  res.end(content);
}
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
    `CREATE TABLE IF NOT EXISTS makosh_messages (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, sender_id TEXT NOT NULL, sender_role TEXT NOT NULL, body TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), delivered_at TIMESTAMPTZ, read_at TIMESTAMPTZ)`
  );
  await db.query("ALTER TABLE makosh_messages ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ");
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
const reviewsFile = path.join(dataDir, "reviews.json");
const sessionsFile = path.join(dataDir, "sessions.json");

const menuSeedFile = path.join(root, "menu_seed.json");

const ADMIN_EMAIL = email(process.env.ADMIN_EMAIL || "noreplymakosh@gmail.com");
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

function storedUsers() {
  if (Array.isArray(persistentUsers)) return persistentUsers;
  const data = readJson(usersFile, []);
  return Array.isArray(data) ? data : [];
}
function readUsers() {
  const users = structuredClone(storedUsers());
  const now = Date.now();
  for (const user of users) gifts.expire(user, now);
  return users;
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
  const status = normalizeOrderStatus(order.status);
  const active = !["cancelled", "returned"].includes(status);
  // Кешбек начисляется только после завершения заказа. Списанные баллы
  // резервируются сразу, чтобы их нельзя было потратить в двух заказах.
  const desired = owner && customer(owner) && active
    ? (redeemed > 0 ? -redeemed : status === "completed" ? earned : 0)
    : 0;
  const delta = desired - current;
  if (owner && delta) gifts.adjust(owner, delta, order);
  order.pointsApplied = desired;
  return { owner, delta };
}

function syncBirthdayBonuses() {
  return greetings.sweep(structuredClone(storedUsers()));
}
function queueBirthdayBonuses() {
  const work = pending.then(syncBirthdayBonuses);
  pending = work.catch(() => {});
  return work;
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

function normalizeBirthDate(value) {
  const raw = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const date = new Date(raw + "T00:00:00.000Z");
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) return null;
  if (date.getTime() > Date.now()) return null;
  return raw;
}

function send(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

async function readBody(req, maxBytes = 7 * 1024 * 1024) {
  if (req.body) return req.body;
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= maxBytes) chunks.push(chunk);
  }
  if (size > maxBytes) fail(413, "Тело запроса слишком большое.");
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
  const loyalty = state ? loyaltyForUser(u, readOrders()) : null;
  const currentCertificate = loyalty?.currentId
    ? loyalty.certificates.find((certificate) => String(certificate.id) === String(loyalty.currentId))
    : null;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone || null,
    birthDate: u.birthDate || null,
    points: u.points || 0,
    expiringGifts: gifts.active(u).map(g => ({ points:g.left, expires:g.expires })),
    certificateId: loyalty?.currentId || u.certificateId || null,
    certificateName: currentCertificate?.name || null,
    ...state.read("rewardRates"),
    redemptionPercent: Number(currentCertificate?.redemptionPercent ?? 7),
    role: u.role || "user",
    banned: !!u.banned,
    emailVerified: u.email ? u.emailVerified !== false : null,
    ...(staff(u) ? { panelUrl } : {}),
  };
}

function createToken() {
  return crypto.randomBytes(32).toString("hex");
}
function hashToken(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest("hex");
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

const paymentLabels = { card: "Картой при получении", cash: "Наличными при получении" };

function checkoutOptions(body, content) {
  // Прежняя витрина отправляла только адрес и подразумевала доставку.
  const legacy = body.deliveryType === undefined && body.paymentMethod === undefined && body.paymentType === undefined;
  const deliveryType = legacy ? "delivery" : body.deliveryType;
  const paymentMethod = legacy ? "card" : body.paymentMethod;
  if (!["delivery", "pickup"].includes(deliveryType)) fail(400, "Выберите доставку или самовывоз.");
  if (!["cash", "card"].includes(paymentMethod)) fail(400, "Выберите оплату наличными или картой.");
  const pickup = deliveryType === "pickup";
  const address = !pickup && typeof body.address === "string" ? body.address.trim() : "";
  if (!pickup && (!address || address.length > 300)) fail(400, "Укажите адрес доставки до 300 символов.");
  return {
    deliveryType,
    address,
    pickupAddress: pickup ? content.contactAddress || "г. Зерноград, ул. Карла Маркса, 21" : null,
    paymentMethod,
    paymentType: paymentLabels[paymentMethod],
  };
}

function orderOptions(order) {
  const pickup = order.deliveryType === "pickup";
  return {
    discount: Number(order.discount) || 0,
    discountPercent: Number(order.discountPercent) || 0,
    cashbackPercent: Number(order.cashbackPercent) || 0,
    deliveryType: pickup ? "pickup" : "delivery",
    address: pickup ? "" : order.address || "",
    pickupAddress: pickup ? order.pickupAddress : null,
    deliveryFee: pickup ? 0 : Math.max(0, Number(order.deliveryFee) || 0),
    paymentMethod: order.paymentMethod || null,
    paymentType: order.paymentType || "Способ оплаты не указан",
  };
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
    averageCheck: purchases ? turnover / purchases : 0,
    lastOrderAt: last ? last.createdAt : null,
    lastOrders: list.slice(0, 5).map((o) => ({
      id: o.id,
      createdAt: o.createdAt,
      payable: o.payable,
      total: o.total,
      status: normalizeOrderStatus(o.status),
      items:
        o.itemsLabel || (Array.isArray(o.items) ? o.items.map((x) => x.name + " × " + x.qty).join(", ") : ""),
      ...orderOptions(o),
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
  if (period === "all") start.setTime(0);
  else if (period === "day") start.setUTCHours(0, 0, 0, 0);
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
  const rates = state.read("rewardRates");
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
      ...rates,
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
  // У каждого клиента должен быть базовый сертификат. Если пользователь ещё
  // не достиг ни одного порога и сертификат не выбран вручную, используем
  // первый сертификат из настроек как текущий.
  if (currentIndex < 0 && certificates.length) currentIndex = 0;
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
  const stats = orderStatsForUser(orders, user.id, user.email);
  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email || null,
      phone: user.phone || null,
      birthDate: user.birthDate || null,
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
    stats: {
      purchases: stats.purchases,
      returns: stats.returns,
      turnover: stats.turnover,
      returnedSum: stats.returnedSum,
      averageCheck: stats.averageCheck,
      lastOrderAt: stats.lastOrderAt,
    },
    pointsHistory: Array.isArray(user.pointsHistory) ? user.pointsHistory.slice().sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || ""))).slice(0, 100) : [],
    loyalty: loyaltyForUser(user, orders),
    orders: all.map((o) => ({
      id: o.id,
      createdAt: o.createdAt,
      payable: Number(o.payable) || 0,
      total: Number(o.total) || 0,
      redeemedPoints: Number(o.redeemedPoints) || 0,
      pointsEarned: Number(o.pointsEarned) || 0,
      status: normalizeOrderStatus(o.status),
      items: o.itemsLabel || "",
      phone: o.phone || null,
      comment: o.comment || "",
      ...orderOptions(o),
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
  if (!admin) {
    const existingAdmins = users.filter((u) => u.role === "admin");
    const collision = users.find((u) => u.email?.toLowerCase() === ADMIN_EMAIL && u.role !== "admin");
    if (collision) throw Error("ADMIN_EMAIL уже принадлежит другой учётной записи");
    if (existingAdmins.length === 1) {
      admin = existingAdmins[0];
      admin.email = ADMIN_EMAIL;
      await writeUsers(users);
    } else if (existingAdmins.length > 1) {
      throw Error("Найдено несколько администраторов. Укажите ADMIN_EMAIL существующего владельца.");
    }
  }
  if (admin && admin.role !== "admin") throw Error("ADMIN_EMAIL уже принадлежит другой учётной записи");
  if (!admin || !admin.passwordHash || !admin.salt) {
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
        deliveredAt: null,
        readAt: null,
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
  if (!fs.existsSync(reviewsFile)) writeJson(reviewsFile, []);
  state = await require("./state")({ db, dataDir, readJson, writeJson });
  const shared = { state, db, dataDir, readJson, writeJson, readUsers, readOrders, send };
  catalog = await require("./catalog")({ ...shared, readMenu, readNews, reviewsFile });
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
  greetings = gifts.create({ ...shared, writeUsers, mail, settings: control.config });
}
// Не задерживаем заказы и вход других пользователей во время загрузки фото.
// При записи заново проверяем сессию, роль и ревизию в общей очереди.
async function preparePictures(req, pathname) {
  const match = /^\/api\/admin\/(news|menu|settings)$/.exec(pathname);
  if (!match) return;
  const actor = getSessionUser(req)?.user;
  const kind = match[1];
  if (!actor || !(actor.role === "admin" || (actor.role === "editor" && kind !== "settings"))) return;
  if (kind !== "settings") return catalog.preparePicture(req.body, kind, site);
  const content = req.body.content;
  if (!content) return;
  const before = control.config().content;
  for (const key of ["heroImage", "loyaltyImage"]) {
    if (content[key] && content[key] !== before[key])
      content[key] = await images.prepare(content[key], site, key);
  }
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
      if (pathname.startsWith("/api/local-ai/"))
        return await localAI.handle(req, res, pathname, send, readBody);
      if (["/api/subscription/confirm", "/api/subscription/unsubscribe"].includes(pathname))
        return await mail.link(req, res, url, pathname.endsWith("/confirm"));
      if (["/api/login", "/api/register", "/api/password/forgot", "/api/password/reset", "/api/admin/password/forgot", "/api/admin/password/reset"].includes(pathname)) {
        const ip =
          process.env.TRUST_PROXY === "1" ? req.headers["x-forwarded-for"]?.split(",").pop().trim() : null;
        limit("auth:" + (ip || req.socket.remoteAddress), 30);
      }
      if (pathname === "/api/verify-email" && req.method === "GET") {
        const work = pending.then(() => route(req, res, pathname));
        pending = work.catch(() => {});
        return await work;
      }
      if (["POST", "DELETE"].includes(req.method)) {
        req.body = await readBody(req, pathname === "/api/admin/settings" ? 12 * 1024 * 1024 : undefined);
        if (req.method === "POST") await preparePictures(req, pathname);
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
function ordersAreOpen(settings, now = new Date()) {
  const schedule = settings?.workingHours;
  if (!schedule || schedule.alwaysOpen === true) return true;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Moscow", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const weekday = parts.find((part) => part.type === "weekday")?.value;
  const dayIndex = { Sun: 6, Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5 }[weekday];
  const day = schedule.days?.[dayIndex];
  if (!day || day.enabled === false) return false;
  const current = Number(parts.find((part) => part.type === "hour")?.value || 0) * 60 + Number(parts.find((part) => part.type === "minute")?.value || 0);
  const toMinutes = (value) => { const match = /^(\d{2}):(\d{2})$/.exec(String(value || "")); return match ? Number(match[1]) * 60 + Number(match[2]) : null; };
  const open = toMinutes(day.open), close = toMinutes(day.close);
  if (open == null || close == null || open === close) return open === close && open === 0;
  return close > open ? current >= open && current < close : current >= open || current < close;
}

const closedMessage = "В данный момент заказы не принимаются.";
function canOrder(config) {
  return !config.sitePaused && config.acceptOrders && ordersAreOpen(config);
}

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
  if (method === "POST" && ["/api/orders", "/api/bookings", "/api/reviews", "/api/register"].includes(pathname)
      && control.config().sitePaused)
    fail(503, "Сайт находится в разработке.");
  if (pathname === "/api/site" && method === "GET") {
    const config = control.config();
    const content = publicCmsContent();
    return send(res, 200, {
      ...config,
      ordersOpen: canOrder(config),
      content,
      siteContent: content,
      mailEnabled: mail.enabled,
      rewardRates:state.read("rewardRates"),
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
  if (pathname === "/api/news-image" && method === "GET") {
    const source = new URL(req.url, "http://localhost").searchParams.get("url") || "";
    const data = await images.legacyImage(source);
    res.writeHead(200, {
      "Content-Type": "image/webp", "Content-Length": data.length,
      "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff"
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
      const reviewDelete = route.match(/^reviews\/([^/]+)$/);
      const allowed =
        sess.user.role === "admin" ||
        (sess.user.role === "editor" && (content || route.startsWith("ai/") || route === "birthday-settings")) ||
        (sess.user.role === "operator" &&
          (["orders", "orders/status", "users"].includes(route) || /^users\//.test(route) ||
            (route === "conversations" && method === "GET")));
      if (!allowed) fail(403, "Недостаточно прав.");
      if (reviewDelete) {
        if (sess.user.role !== "admin" || method !== "DELETE") fail(403, "Удалять отзывы может только администратор.");
        await catalog.deleteReview(reviewDelete[1]);
        return send(res, 200, { ok: true });
      }
      if (route === "greetings" || route.startsWith("greetings/")) {
        if (sess.user.role !== "admin") fail(403, "Требуются права администратора.");
        return greetings.handle(req, res, route);
      }
      if (content) return catalog.handle(req, res, content[1], content[2]);
      if (route === "bookings" || route === "bookings/status") {
        if (sess.user.role !== "admin") fail(403, "Недостаточно прав.");
        const bookings = state.read("bookings");
        if (route === "bookings" && method === "GET") {
          const users = readUsers();
          const items = bookings.slice().sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || ""))).map((booking) => {
            const user = booking.userId ? users.find((item) => String(item.id) === String(booking.userId)) : null;
            return { ...booking, profile: user ? publicUser(user) : null };
          });
          return send(res, 200, { items });
        }
        if (route === "bookings/status" && method === "POST") {
          const id = String(req.body?.id || "");
          const status = String(req.body?.status || "");
          if (!id || !["new", "confirmed", "cancelled", "completed"].includes(status)) fail(400, "Укажите корректный статус заявки.");
          const item = bookings.find((booking) => String(booking.id) === id);
          if (!item) fail(404, "Заявка на бронирование не найдена.");
          if (req.body.expectedStatus !== undefined && String(req.body.expectedStatus) !== String(item.status))
            fail(409, "Заявка уже изменена. Обновите список.");
          item.status = status;
          item.updatedAt = new Date().toISOString();
          await state.write("bookings", bookings);
          return send(res, 200, { item });
        }
        fail(404, "Нет такого метода.");
      }
      if (["staff", "settings", "revoke", "audit", "certificates", "birthday-settings", "reward-rates"].includes(route))
        return control.handle(req, res, route);
      if (/^(mail|templates|campaigns|birthday-mail)(\/|$)/.test(route)) return mail.admin(req, res, route);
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

  // Public reviews
  if (req.method === "GET" && pathname === "/api/reviews") {
    return send(res, 200, { items: catalog.publicReviews() });
  }
  if (req.method === "POST" && pathname === "/api/reviews") {
    const ip = process.env.TRUST_PROXY === "1" ? req.headers["x-forwarded-for"]?.split(",").pop().trim() : null;
    limit("review:" + (ip || req.socket.remoteAddress), 5);
    const item = await catalog.submitReview(req.body || {});
    return send(res, 201, { item });
  }

  // Public table bookings
  if (req.method === "POST" && pathname === "/api/bookings") {
    const ip = process.env.TRUST_PROXY === "1" ? req.headers["x-forwarded-for"]?.split(",").pop().trim() : null;
    limit("booking:" + (ip || req.socket.remoteAddress), 10);
    const body = req.body || {};
    const session = getSessionUser(req);
    const actor = session?.user || null;
    const name = String(body.name || actor?.name || "").trim();
    const phone = String(body.phone || actor?.phone || "").trim();
    const date = String(body.date || "").trim();
    const time = String(body.time || "").trim();
    const guests = Number(body.guests);
    const occasion = String(body.occasion || "Обычный визит").trim();
    const comment = String(body.comment || "").trim();
    if (name.length < 2 || name.length > 100) fail(400, "Укажите имя от 2 до 100 символов.");
    if (phone.length < 5 || phone.length > 40) fail(400, "Укажите корректный телефон.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(new Date(date + "T00:00:00").getTime()) || date < new Date().toISOString().slice(0, 10)) fail(400, "Выберите будущую дату.");
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fail(400, "Укажите корректное время.");
    if (!Number.isInteger(guests) || guests < 1 || guests > 30) fail(400, "Количество гостей должно быть от 1 до 30.");
    if (occasion.length > 100 || comment.length > 1000) fail(400, "Проверьте длину полей заявки.");
    const bookings = state.read("bookings");
    const item = { id: crypto.randomUUID(), userId: actor?.role === "user" ? actor.id : null, name, phone, email: actor?.email || null, date, time, guests, occasion, comment, status: "new", createdAt: new Date().toISOString() };
    bookings.push(item);
    await state.write("bookings", bookings);
    return send(res, 201, { item: { id: item.id, status: item.status } });
  }

  // E-mail verification and password recovery stay server-side. The Resend key is never sent to the browser.
  if (req.method === "GET" && pathname === "/api/verify-email") {
    const token = String(url.searchParams.get("token") || "");
    const users = readUsers().slice();
    const user = users.find((item) => item.emailVerificationToken === hashToken(token));
    const valid = user && user.emailVerificationExpiresAt && Date.parse(user.emailVerificationExpiresAt) > Date.now();
    const page = (status, title, message) => {
      res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" });
      res.end(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><body style="margin:0;padding:32px;background:#f4efe7;color:#27372c;font-family:Arial,sans-serif"><main style="max-width:560px;margin:12vh auto;padding:34px;background:#fff;border:1px solid #e6ddd1;border-radius:20px;text-align:center"><div style="font:700 32px Georgia,serif;color:#173d2e">Макошь</div><h1 style="font:700 28px Georgia,serif;color:#173d2e">${title}</h1><p style="color:#59635a;line-height:1.6">${message}</p><a href="${site}" style="display:inline-block;margin-top:12px;padding:13px 20px;border-radius:999px;background:#c68b45;color:#fff;text-decoration:none;font-weight:700">Открыть сайт</a></main></body></html>`);
    };
    if (!valid) return page(400, "Ссылка недействительна", "Запросите письмо с подтверждением регистрации ещё раз.");
    user.emailVerified = true;
    delete user.emailVerificationToken;
    delete user.emailVerificationExpiresAt;
    await writeUsers(users);
    return page(200, "E-mail подтверждён", "Регистрация завершена. Теперь можно войти в аккаунт.");
  }
  if (req.method === "POST" && pathname === "/api/admin/password/forgot") {
    const admin = readUsers().find((item) => item.role === "admin" && String(item.email || "").toLowerCase() === ADMIN_EMAIL);
    const resets = state.read("adminPasswordResets").filter((item) => Date.parse(item.expiresAt || 0) > Date.now());
    const previous = resets.find((item) => item.userId === admin?.id);
    if (previous && Date.now() - Date.parse(previous.createdAt || 0) < 60000)
      return send(res, 429, { error: "Код уже отправлялся. Повторите запрос через минуту." });
    if (admin) {
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
      const next = resets.filter((item) => item.userId !== admin.id);
      next.push({ userId: admin.id, codeHash: hashToken(admin.id + ":" + code), attempts: 0, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 10 * 60000).toISOString() });
      await state.write("adminPasswordResets", next);
      try { await mail.sendAdminPasswordResetCode(admin, code); }
      catch (error) { console.error("Не удалось отправить код восстановления администратора:", error.message); return send(res, 503, { error: "Не удалось отправить письмо. Проверьте настройки почты на сервере." }); }
    }
    return send(res, 202, { message: "Если адрес администратора настроен, код восстановления отправлен." });
  }
  if (req.method === "POST" && pathname === "/api/admin/password/reset") {
    const body = req.body || {};
    const code = String(body.code || "").trim();
    const password = String(body.password || "");
    if (!/^\d{6}$/.test(code)) return send(res, 400, { error: "Введите шестизначный код из письма." });
    if (password.length < 12 || password.length > 200) return send(res, 400, { error: "Новый пароль должен содержать от 12 до 200 символов." });
    const users = readUsers().slice();
    const admin = users.find((item) => item.role === "admin" && String(item.email || "").toLowerCase() === ADMIN_EMAIL);
    const resets = state.read("adminPasswordResets");
    const reset = resets.find((item) => item.userId === admin?.id && Date.parse(item.expiresAt || 0) > Date.now());
    if (!admin || !reset || reset.attempts >= 5) return send(res, 400, { error: "Код недействителен или устарел. Запросите новый." });
    if (reset.codeHash !== hashToken(admin.id + ":" + code)) {
      reset.attempts += 1;
      await state.write("adminPasswordResets", resets);
      return send(res, 400, { error: "Неверный код." });
    }
    const credentials = await hashPassword(password);
    Object.assign(admin, credentials);
    await writeUsers(users);
    await state.write("adminPasswordResets", resets.filter((item) => item.userId !== admin.id));
    const sessions = Object.fromEntries(Object.entries(readSessions()).filter(([, session]) => session.userId !== admin.id));
    await writeSessions(sessions);
    return send(res, 200, { ok: true, message: "Пароль администратора изменён. Войдите с новым паролем." });
  }
  if (req.method === "POST" && pathname === "/api/password/forgot") {
    const body = req.body || {};
    const address = String(body.email || "").trim().toLowerCase();
    const users = readUsers();
    const user = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)
      ? users.find((item) => String(item.email || "").toLowerCase() === address && customer(item) && !item.banned)
      : null;
    if (user) {
      const resetToken = createToken();
      const resets = state.read("passwordResets").filter((item) => item.userId !== user.id && Date.parse(item.expiresAt || 0) > Date.now());
      resets.push({ id: crypto.randomUUID(), userId: user.id, tokenHash: hashToken(resetToken), createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 30 * 60000).toISOString() });
      await state.write("passwordResets", resets);
      try {
        await mail.sendPasswordReset(user, resetToken);
      } catch (error) {
        console.error("Не удалось отправить письмо для восстановления пароля:", error.message);
      }
    }
    return send(res, 202, { message: "Если аккаунт с таким e-mail существует, письмо отправлено." });
  }
  if (req.method === "POST" && pathname === "/api/password/reset") {
    const body = req.body || {};
    const token = String(body.token || "");
    const password = String(body.password || "");
    if (password.length < 6 || password.length > 200) return send(res, 400, { error: "Пароль должен содержать минимум 6 символов." });
    const resets = state.read("passwordResets");
    const reset = resets.find((item) => item.tokenHash === hashToken(token) && !item.usedAt && Date.parse(item.expiresAt || 0) > Date.now());
    if (!reset) return send(res, 400, { error: "Ссылка для восстановления недействительна или устарела." });
    const users = readUsers().slice();
    const user = users.find((item) => item.id === reset.userId && customer(item) && !item.banned);
    if (!user) return send(res, 400, { error: "Аккаунт недоступен." });
    const credentials = await hashPassword(password);
    Object.assign(user, credentials);
    reset.usedAt = new Date().toISOString();
    await writeUsers(users);
    await state.write("passwordResets", resets);
    const sessions = Object.fromEntries(Object.entries(readSessions()).filter(([, session]) => session.userId !== user.id));
    await writeSessions(sessions);
    return send(res, 200, { ok: true, message: "Пароль изменён. Войдите с новым паролем." });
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
      if (pathname === "/api/register" && rawPhone && !/^7\d{10}$/.test(rawPhone))
        return send(res, 400, { error: "Номер должен содержать ровно 11 цифр и начинаться с 7. Пример: 79996996456." });
      const phone = normalizePhone(rawPhone);
      const legacyEmail = submittedEmail.toLowerCase();
      const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(legacyEmail);
      const birthDate = normalizeBirthDate(body.birthDate);
      const password = String(body.password || "");
      if (rawPhone && (!phone || !/^\+?[\d ()-]+$/.test(rawPhone)))
        return send(res, 400, { error: "Укажите корректный номер телефона." });
      if (pathname === "/api/register" && submittedEmail && !validEmail)
        return send(res, 400, { error: "Проверьте адрес электронной почты." });
      if (pathname === "/api/register" && !phone && !validEmail)
        return send(res, 400, { error: "Укажите номер телефона или электронную почту." });
      if (pathname === "/api/register" && (validEmail || body.birthDate) && !birthDate)
        return send(res, 400, { error: "Укажите корректную дату рождения." });
      if (pathname === "/api/login" && !phone && !validEmail)
        return send(res, 400, { error: "Укажите электронную почту или номер телефона." });
      if (password.length < 6 || password.length > 200) {
        return send(res, 400, { error: "Пароль должен содержать минимум 6 символов." });
      }
      const users = readUsers().slice();

      if (pathname === "/api/register") {
        if (phone && users.some((u) => u.phone && normalizePhone(u.phone) === phone)) {
          return send(res, 409, { error: "Этот номер телефона уже зарегистрирован." });
        }
        if (validEmail && users.some((u) => String(u.email || "").toLowerCase() === legacyEmail)) {
          return send(res, 409, { error: "Этот e-mail уже зарегистрирован." });
        }
        const name = String(body.name || "")
          .trim()
          .slice(0, 100);
        if (!name) {
          return send(res, 400, { error: "Укажите имя." });
        }
        const credentials = await hashPassword(password);
        const verificationToken = validEmail ? createToken() : "";
        const user = {
          id: crypto.randomUUID(),
          name,
          email: validEmail ? legacyEmail : null,
          phone: phone || null,
          birthDate,
          emailVerified: validEmail ? false : null,
          ...(verificationToken ? { emailVerificationToken: hashToken(verificationToken), emailVerificationExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() } : {}),
          salt: credentials.salt,
          passwordHash: credentials.hash,
          points: 0,
          role: "user",
          banned: false,
          createdAt: new Date().toISOString(),
        deliveredAt: null,
        readAt: null,
        };
        users.push(user);
        await writeUsers(users);
        await syncBirthdayBonuses();
        const token = createToken();
        const sessions = { ...readSessions() };
        sessions[token] = { userId: user.id, expires: Date.now() + 30 * 24 * 60 * 60 * 1000 };
        await writeSessions(sessions);
        let emailSent = null;
        if (verificationToken) {
          try {
            await mail.sendRegistrationConfirmation(user, verificationToken);
            emailSent = true;
          } catch (error) {
            emailSent = false;
            console.error("Не удалось отправить письмо подтверждения регистрации:", error.message);
          }
        }
        return send(res, 201, { user: publicUser(readUsers().find(u => u.id === user.id)), token, emailSent });
      }

      // login
      // Phone is the primary login identifier. Existing administrator/legacy accounts can still use email.
      const user = phone
        ? users.find((u) => u.phone && normalizePhone(u.phone) === phone)
        : users.find((u) => String(u.email || "").toLowerCase() === legacyEmail);
      if (!user || !(await verifyPassword(password, user))) {
        return send(res, 401, { error: "Проверьте e-mail или номер телефона и пароль." });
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
      'SELECT id,user_id AS "userId",sender_id AS "senderId",sender_role AS "senderRole",body,created_at AS "createdAt",delivered_at AS "deliveredAt",read_at AS "readAt" FROM makosh_messages WHERE user_id=$1 ORDER BY created_at ASC',
      [targetUserId]
    );
    await db.query("UPDATE makosh_messages SET delivered_at=COALESCE(delivered_at,NOW()) WHERE user_id=$1 AND sender_role<>$2", [targetUserId, operator(sess.user) ? "admin" : "user"]);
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
    const senderRole = operator(sess.user) ? "admin" : "user";
    await db.query(
      "INSERT INTO makosh_messages(id,user_id,sender_id,sender_role,body) VALUES($1,$2,$3,$4,$5)",
      [id, userId, sess.user.id, senderRole, message]
    );
    if (senderRole === "admin") {
      await db.query(
        "INSERT INTO makosh_notifications(id,user_id,news_id,title,body) VALUES($1,$2,$3,$4,$5)",
        [crypto.randomUUID(), userId, "support:" + id, "Новое сообщение от техподдержки", message]
      );
    }
    return send(res, 201, {
      item: {
        id,
        userId,
        senderId: sess.user.id,
        senderRole: sess.user.role,
        body: message,
        createdAt: new Date().toISOString(),
        deliveredAt: null,
        readAt: null,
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
      if ([400, 429, 503].includes(error.status)) return send(res, error.status, { error: error.message });
      return send(res, 503, {
        error:
          ["AbortError", "TimeoutError"].includes(error.name)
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
    const beforePoints = Math.floor(Number(target.points) || 0);
    let operationDelta = 0;
    let operationComment = field(body.comment, 500);
    if (body.points !== undefined) {
      const points = Number(body.points);
      if (!Number.isFinite(points) || points < 0 || points > 1000000000)
        return send(res, 400, { error: "Укажите корректное количество баллов." });
      if (body.expectedPoints !== undefined && body.expectedPoints !== target.points)
        fail(409, "Баланс изменился. Обновите профиль.");
      gifts.setPoints(target, Math.floor(points));
      operationDelta = Math.floor(points) - beforePoints;
      operationComment ||= "Изменение баланса";
    }
    if (body.pointsDelta !== undefined) {
      const delta = Number(body.pointsDelta);
      const next = Math.floor(Number(target.points) || 0) + Math.floor(delta);
      if (!Number.isFinite(delta) || !Number.isInteger(delta) || delta === 0 || next < 0 || next > 1000000000)
        return send(res, 400, { error: "Укажите корректное изменение баллов." });
      gifts.setPoints(target, next);
      operationDelta = Math.floor(delta);
      operationComment ||= operationDelta > 0 ? "Начисление баллов" : "Списание баллов";
    }
    if (operationDelta) {
      (target.pointsHistory ??= []).push({
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        deliveredAt: null,
        readAt: null,
        delta: operationDelta,
        comment: operationComment,
        actorId: auth.sess.user.id,
      });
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
          birthDate: u.birthDate || null,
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
      const settings = control.config();
      if (!canOrder(settings)) fail(409, closedMessage);
      const currentLoyalty = loyaltyForUser(sess.user, readOrders());
      const currentCertificate = currentLoyalty.currentId
        ? currentLoyalty.certificates.find((certificate) => String(certificate.id) === String(currentLoyalty.currentId))
        : null;
      const rates = state.read("rewardRates");
      const { normalized, subtotal, total, deliveryFee, payable, redeemedPoints, discount, cashback:earnedPoints } = catalog.quote(
        body,
        sess.user,
        currentCertificate, rates
      );
      const options = checkoutOptions(body, settings.content);
      const users = readUsers().map((u) => ({ ...u }));
      const owner = users.find((u) => String(u.id) === String(sess.user.id));
      const initialPointsDelta = owner && customer(owner) && redeemedPoints > 0 ? -redeemedPoints : 0;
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
        userName: field(body.name, 100) || sess.user.name,
        phone,
        items: normalized,
        itemsLabel: normalized.map((x) => x.name + " × " + x.qty).join(", "),
        subtotal,
        discount,
        ...rates,
        total,
        deliveryFee,
        redeemedPoints,
        payable,
        ...options,
        pointsEarned: earnedPoints,
        pointsApplied: initialPointsDelta,
        comment: String(body.comment || "")
          .trim()
          .slice(0, 500),
        status: "new",
        createdAt: new Date().toISOString(),
        deliveredAt: null,
        readAt: null,
        updatedAt: new Date().toISOString(),
      };
      const orders = readOrders();
      if (initialPointsDelta) gifts.debit(owner, redeemedPoints, order);
      orders.push(order);
      await writeOrders(orders);
      if (owner && customer(owner) && initialPointsDelta) {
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
          ...orderOptions(order),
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
        ...orderOptions(o),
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
      let pointSync;
      try { pointSync = syncOrderPoints(order, users); }
      catch (e) { if (e.status) return send(res, e.status, { error:e.message }); throw e; }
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

  // Admin: one order for the separate order page
  const adminOrderMatch = pathname.match(/^\/api\/admin\/orders\/([^/]+)$/);
  if (adminOrderMatch && req.method === "GET") {
    const auth = requireStaff();
    if (auth.error) return send(res, auth.error, { error: auth.msg });
    const order = readOrders().find((item) => String(item.id) === String(adminOrderMatch[1]));
    if (!order) return send(res, 404, { error: "Заказ не найден." });
    return send(res, 200, {
      id: order.id,
      userId: order.userId,
      userName: order.userName,
      userEmail: order.userEmail,
      phone: order.phone,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      payable: order.payable,
      total: order.total,
      redeemedPoints: order.redeemedPoints,
      pointsEarned: order.pointsEarned || 0,
      status: normalizeOrderStatus(order.status),
      items: order.itemsLabel || "Состав заказа не указан",
      lines: catalog.orderLines(order),
      ...orderOptions(order),
      comment: order.comment || "",
      internalNote: order.internalNote || "",
    });
  }

  const adminOrderNoteMatch = pathname.match(/^\/api\/admin\/orders\/([^/]+)\/note$/);
  if (req.method === "POST" && adminOrderNoteMatch) {
    const auth = requireStaff();
    if (auth.error) return send(res, auth.error, { error: auth.msg });
    const orderId = adminOrderNoteMatch[1];
    const body = await readBody(req);
    const orders = readOrders();
    const order = orders.find((item) => String(item.id) === String(orderId));
    if (!order) return send(res, 404, { error: "Заказ не найден." });
    order.internalNote = String(body.note || "").trim().slice(0, 1000);
    order.updatedAt = new Date().toISOString();
    await writeOrders(orders);
    return send(res, 200, { ok: true, note: order.internalNote });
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
        orderSound: control.config().orderSound,
      });
    }
    const userId = url.searchParams.get("userId");
    const period = ["all", "day", "week", "month", "halfyear", "year"].includes(url.searchParams.get("period"))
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
        status: normalizeOrderStatus(o.status),
        items: o.itemsLabel,
        ...orderOptions(o),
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
      if (order.deliveryType === "pickup" && status === "delivering")
        return send(res, 400, { error: "Заказ на самовывоз нельзя отправить в доставку." });
      order.status = status;
      order.updatedAt = new Date().toISOString();
      const users = readUsers().map((u) => ({ ...u }));
      let pointSync;
      try { pointSync = syncOrderPoints(order, users); }
      catch (e) { if (e.status) return send(res, e.status, { error:e.message }); throw e; }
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
  if (pathname === "/greetings.js" || pathname === "/greetings.css" || pathname === "/rewards.js") return servePanel(req, res, pathname, site);
  // Static
  const relative = pathname === "/" || pathname === "/index.html" ? "site.html" : pathname.replace(/^\/+/, "");
  if (
    !/^(?:site\.html|(?:assets\/)?[\w/-]+\.(?:jpg|jpeg|png|webp))$/i.test(relative) ||
    (relative.includes("/") && !relative.startsWith("assets/"))
  ) {
    res.writeHead(404);
    return res.end("Not found");
  }
  if (relative.toLowerCase() === "site.html") {
    res.setHeader("Cache-Control", "no-store");
    if (control.config().sitePaused) {
      res.writeHead(200, { "Content-Type": types[".html"] });
      return res.end(await fs.promises.readFile(path.join(root, "maintenance.html")));
    }
  }
  // Поддерживаем прежние ссылки из базы и обе раскладки файлов.
  const legacyAsset = /^(?:assets\/)?(?:hero|story)\.jpg$/.test(relative)
    || /^(?:assets\/menu\/uds_fixed\/)?uds-\d{2}\.webp$/.test(relative);
  const name = path.basename(relative);
  const file = path.resolve(root, legacyAsset ? name : relative);
  const nested = name.endsWith(".webp") ? "assets/menu/uds_fixed" : "assets";
  const source = legacyAsset && !fs.existsSync(file) ? path.join(root, nested, name) : file;
  if (file !== root && !file.startsWith(root + path.sep)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  fs.readFile(source, (err, data) => {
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
    await queueBirthdayBonuses();
    server.listen(port, "0.0.0.0", () =>
      console.log(`«Макошь» запущен на порту ${port}; данные: ${dataDir}; админ: ${ADMIN_EMAIL}`)
    );
    setInterval(() => queueBirthdayBonuses().catch((error) => console.error("Не удалось начислить birthday-бонусы", error)), 60 * 1000);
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
