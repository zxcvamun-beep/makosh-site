const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const api = new URL(process.env.API_ORIGIN || "http://localhost:3000");
if (
  !["http:", "https:"].includes(api.protocol) ||
  (process.env.NODE_ENV === "production" && api.protocol !== "https:")
)
  throw Error("Проверьте API_ORIGIN");
const types = {
  "/index.html": "text/html",
  "/app.js": "text/javascript",
  "/style.css": "text/css",
  "/icons.svg": "image/svg+xml",
  "/config.js": "text/javascript",
};
http
  .createServer((req, res) => {
    const url = req.url.split("?")[0];
    const file = url === "/" ? "/index.html" : url;
    if (req.method !== "GET" || !Object.hasOwn(types, file)) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, {
      "Content-Type": types[file] + "; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'self'; connect-src " +
        api.origin +
        "; img-src 'self' data: https: " +
        api.origin +
        "; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'",
    });
    if (file === "/config.js") return res.end("window.API=" + JSON.stringify(api.origin));
    fs.createReadStream(path.join(__dirname, file))
      .on("error", () => res.destroy())
      .pipe(res);
  })
  .listen(Number(process.env.PORT) || 3001, "0.0.0.0");
