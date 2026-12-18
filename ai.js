const local = require("./ai-service/provider");
async function ask(method, data) {
  const url = process.env.AI_SERVICE_URL;
  let result;
  if (!url) result = await local[method](data);
  else {
    if (!process.env.AI_SERVICE_TOKEN) throw Error("Missing service credential");
    const response = await fetch(new URL("/" + method, url), {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + process.env.AI_SERVICE_TOKEN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ data }),
      signal: AbortSignal.timeout(28000),
    });
    if (!response.ok) throw Error("Service unavailable");
    result = await response.json();
  }
  if (method === "reviewNews") {
    if (
      typeof result?.corrected !== "string" ||
      !Number.isInteger(result.score) ||
      result.score < 0 ||
      result.score > 100 ||
      !Array.isArray(result.issues) ||
      typeof result.summary !== "string"
    )
      throw Error("Invalid review");
  } else if (typeof result?.description !== "string") throw Error("Invalid description");
  return result;
}
module.exports = {
  reviewNews: (text) => ask("reviewNews", text),
  describeDish: (dish) =>
    ask("describeDish", {
      name: dish.name,
      category: dish.category,
      description: dish.description || dish.desc || dish.currentDescription,
      ingredients: dish.ingredients,
      price: dish.price,
      tag: dish.tag,
    }),
};
