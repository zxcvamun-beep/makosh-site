const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const root = __dirname;
const dataDir = process.env.DATA_DIR || path.join(root, "data");
const usersFile = path.join(dataDir, "users.json");
const menuFile = path.join(dataDir, "menu.json");
const newsFile = path.join(dataDir, "news.json");
const sessionsFile = path.join(dataDir, "sessions.json");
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
  const data = readJson(usersFile, []);
  return Array.isArray(data) ? data : [];
}
function writeUsers(users) {
  writeJson(usersFile, users);
}

function readMenu() {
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
  writeJson(menuFile, menu);
}

function readNews() {
  const data = readJson(newsFile, []);
  return Array.isArray(data) ? data : [];
}
function writeNews(news) {
  writeJson(newsFile, news);
}

function readSessions() {
  const data = readJson(sessionsFile, {});
  return data && typeof data === "object" ? data : {};
}
function writeSessions(sessions) {
  writeJson(sessionsFile, sessions);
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
      if (body.length > 65536) {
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
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return send(res, 400, { error: "Укажите корректный e-mail." });
      }
      if (password.length < 6 || password.length > 200) {
        return send(res, 400, { error: "Пароль должен содержать минимум 6 символов." });
      }
      const users = readUsers();

      if (pathname === "/api/register") {
        if (email === ADMIN_EMAIL) {
          return send(res, 403, { error: "Этот e-mail зарезервирован." });
        }
        const phone = normalizePhone(body.phone);
        if (!phone) {
          return send(res, 400, { error: "Укажите корректный номер телефона с кодом страны." });
        }
        if (users.some((u) => u.email === email)) {
          return send(res, 409, { error: "Этот e-mail уже зарегистрирован." });
        }
        if (users.some((u) => u.phone === phone)) {
          return send(res, 409, {
            error: "Этот номер телефона уже зарегистрирован. Используйте другой номер или войдите в существующий аккаунт."
          });
        }
        const credentials = await hashPassword(password);
        const user = {
          id: crypto.randomUUID(),
          name: String(body.name || "").trim().slice(0, 100),
          email,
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
      const user = users.find((u) => u.email === email);
      if (!user || !(await verifyPassword(password, user))) {
        return send(res, 401, { error: "Проверьте e-mail и пароль." });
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

  // ---- Admin only ----
  const requireAdmin = () => {
    const sess = getSessionUser(req);
    if (!sess) return { error: 401, msg: "Требуется вход." };
    if (sess.user.role !== "admin") return { error: 403, msg: "Недостаточно прав." };
    return { sess };
  };

  // List users
  if (req.method === "GET" && pathname === "/api/admin/users") {
    const auth = requireAdmin();
    if (auth.error) return send(res, auth.error, { error: auth.msg });
    const users = readUsers().map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      phone: u.phone || null,
      role: u.role || "user",
      banned: !!u.banned,
      points: u.points || 0,
      createdAt: u.createdAt || null
    }));
    return send(res, 200, { users });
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
      return send(res, 201, { item });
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
      const image = String(body.image || "").trim().slice(0, 300);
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
      return send(res, 201, { item });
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
    return send(res, 200, { ok: true });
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

ensureAdmin()
  .then(() => {
    const port = Number(process.env.PORT) || 3000;
    server.listen(port, "0.0.0.0", () =>
      console.log(`«Макошь» запущен на порту ${port}; данные: ${dataDir}; админ: ${ADMIN_EMAIL}`)
    );
  })
  .catch((err) => {
    console.error("Не удалось инициализировать админа:", err);
    process.exit(1);
  });
