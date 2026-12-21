"use strict";
const { timingSafeEqual, randomUUID } = require("node:crypto");
const { fail } = require("./common");

// Один экземпляр сайта и один подключённый компьютер. Задания существуют только в памяти.
const enabled = () => Boolean(process.env.AI_SERVICE_TOKEN && !process.env.AI_SERVICE_URL);
let waiting, current;

function dispatch() {
  if (!waiting || !current || current.sent) return;
  const { id, method, data } = current;
  current.sent = true;
  clearTimeout(current.connectTimer);
  waiting.finish({ id, method, data });
}

function request(method, data) {
  if (current) fail(429, "ИИ уже проверяет текст. Дождитесь ответа.");
  return new Promise((resolve, reject) => {
    const job = current = {
      id: randomUUID(), method, data, sent: false,
      finish(result, message) {
        clearTimeout(job.connectTimer);
        clearTimeout(job.timer);
        current = undefined;
        if (message) reject(Object.assign(new Error(message), { status: 503 }));
        else resolve(result);
      }
    };
    job.connectTimer = setTimeout(() => job.finish(null, "Запустите локальный ИИ на компьютере и проверьте адрес сайта и ключ."), 4000);
    job.timer = setTimeout(() => job.finish(null, "ИИ не успел ответить. Попробуйте проверить более короткий текст."), 93000);
    dispatch();
  });
}

async function handle(req, res, path, send, readBody) {
  if (!enabled()) fail(404, "Подключение локального ИИ не настроено.");
  const secret = Buffer.from("Bearer " + process.env.AI_SERVICE_TOKEN);
  const given = Buffer.from(req.headers.authorization || "");
  if (secret.length !== given.length || !timingSafeEqual(secret, given)) fail(401, "Неверный ключ.");
  if (path === "/api/local-ai/connect" && req.method === "GET") return send(res, 200, { ok: true });
  if (path === "/api/local-ai/next" && req.method === "GET") {
    if (waiting || current?.sent) fail(409, "Компьютер уже подключён или выполняет задание.");
    if (res.destroyed) return;
    const poll = waiting = {
      finish(payload) {
        if (waiting !== poll) return;
        clearTimeout(poll.timer);
        waiting = undefined;
        if (!res.destroyed) send(res, 200, payload);
      }
    };
    poll.timer = setTimeout(() => poll.finish({ idle: true }), 20000);
    res.once("close", () => poll.finish({ idle: true }));
    dispatch();
    return;
  }
  if (path === "/api/local-ai/result" && req.method === "POST") {
    const body = await readBody(req, 65536);
    if (!current?.sent || current.id !== body.id) fail(409, "Задание уже закрыто.");
    const errors = {
      timeout: "Проверка заняла слишком много времени. Сократите текст.",
      facts: "В варианте ИИ изменились числа или ссылки. Исходный текст сохранён без правок.",
      model: "Проверьте Ollama и установленную модель на компьютере.",
      invalid: "Не удалось получить корректный вариант текста. Попробуйте ещё раз."
    };
    current.finish(body.result, body.error ? (Object.hasOwn(errors, body.error) ? errors[body.error] : errors.invalid) : null);
    return send(res, 200, { ok: true });
  }
  fail(404, "Нет такого метода.");
}
module.exports = { enabled, request, handle };
