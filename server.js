const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const root = __dirname;
const dataDir = process.env.DATA_DIR || path.join(root, "data");
const dbFile = path.join(dataDir, "users.json");
const types = {".html":"text/html; charset=utf-8", ".css":"text/css; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".mjs":"text/javascript; charset=utf-8", ".json":"application/json; charset=utf-8", ".svg":"image/svg+xml", ".ico":"image/x-icon", ".jpg":"image/jpeg", ".jpeg":"image/jpeg", ".png":"image/png", ".webp":"image/webp", ".woff2":"font/woff2"};

function readUsers() {
  try { const data = JSON.parse(fs.readFileSync(dbFile, "utf8")); return Array.isArray(data) ? data : []; }
  catch (e) { if (e.code === "ENOENT") return []; throw e; }
}
function writeUsers(users) {
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const tmp = dbFile + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(users, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, dbFile);
}
function normalizePhone(value) {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 11 && digits[0] === "8") digits = "7" + digits.slice(1);
  else if (digits.length === 10) digits = "7" + digits;
  if (digits.length < 10 || digits.length > 15) return null;
  return "+" + digits;
}
function send(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(payload));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 16384) { reject(new Error("too_large")); req.destroy(); } });
    req.on("end", () => { try { resolve(JSON.parse(body || "{}")); } catch (_) { reject(new Error("bad_json")); } });
    req.on("error", reject);
  });
}
function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  return new Promise((resolve, reject) => crypto.scrypt(password, salt, 64, (err, key) => err ? reject(err) : resolve({ salt, hash: key.toString("hex") })));
}
async function verifyPassword(password, user) {
  const result = await hashPassword(password, user.salt);
  return crypto.timingSafeEqual(Buffer.from(result.hash, "hex"), Buffer.from(user.passwordHash, "hex"));
}

const server = http.createServer(async (req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  if (req.method === "GET" && pathname === "/api/health") return send(res, 200, { ok: true, service: "makosh-auth" });
  if (req.method === "POST" && (pathname === "/api/register" || pathname === "/api/login")) {
    try {
      const body = await readBody(req);
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(res, 400, { error: "Укажите корректный e-mail." });
      if (password.length < 6 || password.length > 200) return send(res, 400, { error: "Пароль должен содержать минимум 6 символов." });
      const users = readUsers();
      if (pathname === "/api/register") {
        const phone = normalizePhone(body.phone);
        if (!phone) return send(res, 400, { error: "Укажите корректный номер телефона с кодом страны." });
        if (users.some(u => u.email === email)) return send(res, 409, { error: "Этот e-mail уже зарегистрирован." });
        if (users.some(u => u.phone === phone)) return send(res, 409, { error: "Этот номер телефона уже зарегистрирован. Используйте другой номер или войдите в существующий аккаунт." });
        const credentials = await hashPassword(password);
        const user = { id: crypto.randomUUID(), name: String(body.name || "").trim().slice(0, 100), email, phone, salt: credentials.salt, passwordHash: credentials.hash, points: 0, createdAt: new Date().toISOString() };
        users.push(user);
        writeUsers(users);
        return send(res, 201, { user: { id: user.id, name: user.name, email: user.email, phone: user.phone, points: user.points } });
      }
      const user = users.find(u => u.email === email);
      if (!user || !(await verifyPassword(password, user))) return send(res, 401, { error: "Проверьте e-mail и пароль." });
      return send(res, 200, { user: { id: user.id, name: user.name, email: user.email, phone: user.phone, points: user.points } });
    } catch (error) {
      console.error("Auth API error:", error);
      return send(res, 500, { error: "Не удалось обработать запрос. Попробуйте ещё раз." });
    }
  }
  if (pathname.startsWith("/api/")) return send(res, 404, { error: "API endpoint not found" });
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const file = path.resolve(root, relative);
  if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403); return res.end("Forbidden"); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("Not found"); }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
});
const port = Number(process.env.PORT) || 3000;
server.listen(port, "0.0.0.0", () => console.log(`«Макошь» запущен на порту ${port}; база пользователей: ${dbFile}`));
