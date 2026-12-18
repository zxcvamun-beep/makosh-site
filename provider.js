const AI_API_KEY = process.env.AI_API_KEY || "";
const AI_BASE_URL = (process.env.AI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
const AI_MODEL = process.env.AI_MODEL || "gpt-4o-mini";

async function askAI(system, user) {
  if (!AI_API_KEY) throw new Error("ИИ не настроен: добавьте AI_API_KEY в переменные окружения.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(`${AI_BASE_URL}/chat/completions`, {
      method: "POST",
      redirect: "error",
      signal: controller.signal,
      headers: { Authorization: `Bearer ${AI_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: AI_MODEL,
        temperature: 0.4,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error("Сбой провайдера");
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error("ИИ вернул пустой ответ.");
    return JSON.parse(content);
  } finally {
    clearTimeout(timeout);
  }
}

async function reviewNews(text) {
  return askAI(
    "Ты редактор русскоязычных новостей кафе. Проверь орфографию, пунктуацию, грамматику, ясность и стиль. Верни JSON: corrected (исправленный текст), score (целое 0..100), issues (массив кратких замечаний), summary (краткая оценка качества). Сохрани факты и смысл, не выдумывай детали.",
    String(text || "").slice(0, 4000)
  );
}

async function describeDish(dish) {
  return askAI(
    "Ты копирайтер меню кафе. Верни JSON: description (аппетитное описание на русском до 350 символов), suggestions (массив из 2-3 идей подачи/акцентов). Не выдумывай ингредиенты, которых нет во входных данных; если состав неизвестен, пиши нейтрально.",
    JSON.stringify(dish || {}).slice(0, 2000)
  );
}

module.exports = { reviewNews, describeDish };
