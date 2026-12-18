const AI_API_KEY = process.env.AI_API_KEY || "";
const AI_BASE_URL = (process.env.AI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
const AI_MODEL = process.env.AI_MODEL || "gpt-4o-mini";
async function ask(system, user) {
  if (!AI_API_KEY) throw new Error("ИИ не настроен: добавьте AI_API_KEY в переменные окружения.");
  const response = await fetch(AI_BASE_URL + "/chat/completions", {
    method: "POST",
    headers: { Authorization: "Bearer " + AI_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ model: AI_MODEL, temperature: 0.3, response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: JSON.stringify(user) }] }),
    signal: AbortSignal.timeout(28000),
  });
  if (!response.ok) throw new Error("AI provider unavailable");
  const data = await response.json();
  return JSON.parse(data.choices?.[0]?.message?.content || "{}");
}
module.exports = {
  reviewNews: (text) => ask("Верни JSON {corrected:string,score:number,issues:string[],summary:string}. Проверь русский текст новости кафе.", { text }),
  describeDish: (dish) => ask("Верни JSON {description:string,suggestions:string[]}. Напиши короткое описание блюда на русском.", dish),
};
