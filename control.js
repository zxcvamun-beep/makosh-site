const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { fail, field, check, revision, email } = require("./common");
const operator = (user) => ["admin", "operator"].includes(user.role);
const staff = (user) => ["admin", "operator", "editor"].includes(user.role);
const rates = new Map();
function limit(key, max) {
  const time = Date.now();
  if (rates.size > 5000) for (const [k, v] of rates) if (v.until <= time) rates.delete(k);
  let bucket = rates.get(key);
  if (!bucket || bucket.until <= time) {
    bucket = { count: 0, until: time + 60000 };
    rates.set(key, bucket);
  }
  if (++bucket.count > max) fail(429, "Слишком много запросов. Повторите через минуту.");
}
function cors(req, res, site, panel) {
  const origin = req.headers.origin;
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Vary", "Origin");
  if (origin && origin !== site && origin !== panel) fail(403, "Источник запроса не разрешён.");
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, If-Match");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  }
}
module.exports = { staff, operator, limit, cors, create };
function create({
  dataDir,
  readJson,
  writeJson,
  readUsers,
  writeUsers,
  readSessions,
  writeSessions,
  hashPassword,
  publicUser,
  send,
  mail,
  db,
  site,
  panel,
}) {
  const settings = path.join(dataDir, "settings.json"),
    auditFile = path.join(dataDir, "audit.jsonl");
  const config = () => readJson(settings, { notice: "", acceptOrders: true });
  function audit(req, res, action) {
    res.once("finish", () => {
      const event = {
        time: new Date().toISOString(),
        actor: req.actor?.id || null,
        role: req.actor?.role || null,
        method: req.method,
        action: action.slice(0, 200),
        target: fieldTarget(req),
        status: res.statusCode,
      };
      try {
        fs.appendFileSync(auditFile, JSON.stringify(event) + "\n", { mode: 0o600 });
      } catch {
        console.error("Не удалось записать аудит");
      }
    });
  }
  function fieldTarget(req) {
    if (req.url.startsWith("/api/login")) return "";
    const b = req.body || {};
    return String(
      b.orderId ||
        b.id ||
        b.userId ||
        b.templateId ||
        new URL(req.url, "http://localhost").searchParams.get("userId") ||
        ""
    ).slice(0, 100);
  }
  async function revoke(userId) {
    const sessions = { ...readSessions() };
    for (const [key, value] of Object.entries(sessions)) if (value.userId === userId) delete sessions[key];
    await writeSessions(sessions);
  }
  async function handle(req, res, route) {
    const b = req.body;
    if (route === "audit" && req.method === "GET") {
      const lines = fs.existsSync(auditFile)
        ? fs.readFileSync(auditFile, "utf8").trim().split("\n").filter(Boolean)
        : [];
      return send(res, 200, {
        items: lines
          .slice(-300)
          .reverse()
          .map((line) => JSON.parse(line)),
      });
    }
    if (route === "settings") {
      const current = config(),
        rev = revision(current);
      if (req.method === "GET")
        return send(res, 200, {
          ...current,
          revision: rev,
          integrations: {
            mail: mail.enabled,
            ai: process.env.AI_SERVICE_URL ? !!process.env.AI_SERVICE_TOKEN : !!process.env.AI_API_KEY,
            postgres: !!db,
            site,
            panel,
          },
        });
      if (req.method === "POST") {
        check(req, rev);
        if (typeof b.acceptOrders !== "boolean") fail(400, "Укажите режим заказов.");
        writeJson(settings, { notice: field(b.notice, 300), acceptOrders: b.acceptOrders });
        return send(res, 200, { ok: true });
      }
    }
    const users = readUsers().slice();
    if (route === "revoke" && req.method === "POST") {
      if (!users.some((u) => u.id === b.userId && staff(u))) fail(404, "Сотрудник не найден.");
      await revoke(b.userId);
      return send(res, 200, { ok: true });
    }
    if (route === "staff") {
      const items = users.filter(staff).map(publicUser),
        rev = revision(items);
      if (req.method === "GET") return send(res, 200, { items, revision: rev });
      if (req.method === "POST") {
        check(req, rev);
        if (!["operator", "editor"].includes(b.role)) fail(400, "Неизвестная роль.");
        let item;
        if (b.id) {
          const idx = users.findIndex((u) => u.id === b.id);
          if (idx < 0) fail(404, "Сотрудник не найден.");
          if (!["operator", "editor"].includes(users[idx].role))
            fail(403, "Нельзя сменить роль этой записи.");
          if (typeof b.banned !== "boolean") fail(400, "Укажите состояние аккаунта.");
          item = users[idx] = { ...users[idx], role: b.role, banned: b.banned };
          if (b.password) Object.assign(item, await credentials(b.password));
          await revoke(item.id);
        } else {
          const address = email(b.email);
          if (users.some((u) => u.email?.toLowerCase() === address)) fail(409, "Этот email занят.");
          item = {
            id: randomUUID(),
            email: address,
            name: field(b.name, 100, true),
            role: b.role,
            createdAt: new Date().toISOString(),
            ...(await credentials(b.password)),
          };
          users.push(item);
        }
        await writeUsers(users);
        return send(res, b.id ? 200 : 201, { item: publicUser(item) });
      }
    }
    fail(404, "Маршрут не найден.");
  }
  async function credentials(password) {
    if (typeof password !== "string" || password.length < 12 || password.length > 200)
      fail(400, "Нужно от 12 до 200 символов в пароле.");
    const { salt, hash } = await hashPassword(password);
    return { salt, passwordHash: hash };
  }
  return { config, audit, handle, revoke };
}
