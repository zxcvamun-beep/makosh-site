const crypto = require("node:crypto");
const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};
const revision = (data) => crypto.createHash("sha256").update(JSON.stringify(data)).digest("hex");
function check(req, current) {
  const expected = req.headers["if-match"]?.replace(/^"|"$/g, "");
  if ((req.panel || expected !== undefined) && expected !== current)
    fail(409, "Данные уже изменились. Обновите список и повторите правку.");
}
function field(value, max, required = false) {
  const text = String(value ?? "").trim();
  if (text.length > max || (required && !text)) fail(400, "Проверьте длину и заполнение полей.");
  return text;
}
function integer(value, max = 1000000) {
  if (value == null || value === "" || !Number.isSafeInteger(+value) || +value < 0 || +value > max)
    fail(400, "Введите целое число от 0 до " + max + ".");
  return +value;
}
function email(value) {
  const address = field(value, 254, true).toLowerCase();
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,63}$/.test(address))
    fail(400, "Проверьте адрес электронной почты.");
  return address;
}
const customer = (u) => (u.role || "user") === "user";
module.exports = { fail, revision, check, field, integer, email, customer };
