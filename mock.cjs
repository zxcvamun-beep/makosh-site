// Загружается только в тестовом дочернем процессе.
const fs = require("node:fs");
const path = require("node:path");
const original = global.fetch;
global.fetch = async (url, options) => {
  if (String(url).startsWith("http://127.0.0.1:")) return original(url, options);
  const payload = JSON.parse(options.body);
  if (String(url) === "https://api.resend.com/emails") {
    const key = options.headers["Idempotency-Key"];
    fs.appendFileSync(
      path.join(process.env.DATA_DIR, "out.jsonl"),
      JSON.stringify({ key, ...payload }) + "\n"
    );
    return Response.json({ id: key });
  }
  if (String(url) === "https://mock.invalid/chat/completions") {
    const content = JSON.stringify({
      score: 91,
      corrected: "Готово.",
      issues: ["Точка"],
      summary: "Хорошо",
      description: "Суп",
      suggestions: [],
    });
    return Response.json({ choices: [{ message: { content } }] });
  }
  throw Error("Внешняя сеть отключена для теста");
};
