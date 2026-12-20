const http = require("node:http");
const provider = require("./provider");
const token = process.env.AI_SERVICE_TOKEN;
if (!token || token.length < 32) throw Error("Задайте AI_SERVICE_TOKEN от 32 символов");
http
  .createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    const error = (status) => {
      res.writeHead(status);
      res.end('{"error":"AI unavailable"}');
    };
    if (req.headers.authorization !== "Bearer " + token) return error(403);
    if (req.method !== "POST" || !["/describeDish", "/reviewNews"].includes(req.url)) return error(404);
    try {
      let body = "";
      req.setEncoding("utf8");
      for await (const part of req) {
        body += part;
        if (body.length > 32000) return error(413);
      }
      const result = await provider[req.url.slice(1)](JSON.parse(body).data);
      res.end(JSON.stringify(result));
    } catch {
      error(503);
    }
  })
  .listen(Number(process.env.PORT) || 3002, process.env.HOST || "127.0.0.1");
