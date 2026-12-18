const fs = require("node:fs");
const path = require("node:path");
const types = {
  "/index.html": "text/html",
  "/app.js": "text/javascript",
  "/style.css": "text/css",
  "/icons.svg": "image/svg+xml",
  "/config.js": "text/javascript",
};
const root = __dirname;
module.exports = function servePanel(req, res, url, apiOrigin) {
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
      "default-src 'self'; connect-src " + apiOrigin + "; img-src 'self' data: https: " + apiOrigin + "; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'",
  });
  if (file === "/config.js") return res.end("window.API=" + JSON.stringify(apiOrigin));
  try {
    return res.end(fs.readFileSync(path.join(root, file.slice(1))));
  } catch {
    res.writeHead(404);
    return res.end();
  }
};
