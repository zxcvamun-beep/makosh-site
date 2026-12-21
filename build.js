const fs = require("node:fs");
const path = require("node:path");
const api = new URL(process.env.API_ORIGIN);
if (
  api.protocol !== "https:" ||
  api.username ||
  api.password ||
  api.pathname !== "/" ||
  api.search ||
  api.hash
)
  throw Error("API_ORIGIN должен быть полным HTTPS-адресом витрины без пути");
const out = path.join(__dirname, "dist");
fs.mkdirSync(out, { recursive: true });
for (const file of ["index.html", "style.css", "greetings.css", "greetings.js", "rewards.js", "app.js", "icons.svg", "LUCIDE-LICENSE.txt"]) {
  fs.copyFileSync(path.join(__dirname, file), path.join(out, file));
}
fs.writeFileSync(path.join(out, "config.js"), "window.API=" + JSON.stringify(api.origin) + ";");
