"use strict";

const http = require("node:http");
const https = require("node:https");
const dns = require("node:dns");
const fs = require("node:fs/promises");
const path = require("node:path");
const ipaddr = require("ipaddr.js");
const sharp = require("sharp");
const { fail } = require("./common");

const maxSize = 8 * 1024 * 1024;
const invalid = "Не удалось открыть фото. Укажите прямую ссылку на изображение или загрузите файл.";
const tooLarge = () => fail(413, "Изображение слишком большое. Максимум по ссылке — 8 МБ.");
const blocked = () => fail(400, "Нужна публичная ссылка на изображение по HTTP или HTTPS.");
const isPublic = address => ipaddr.process(address).range() === "unicast";

// Проверяем фактический адрес подключения, включая каждый переход по редиректу.
function lookup(host, options, done) {
  dns.lookup(host, { all: true }, (err, addresses) => {
    if (err) return done(err);
    const safe = addresses.filter(entry => isPublic(entry.address));
    if (!safe.length) return done(Object.assign(Error("Недопустимый адрес изображения."), {status: 400}));
    if (options.all) return done(null, safe);
    done(null, safe[0].address, safe[0].family);
  });
}

async function download(source) {
  const signal = AbortSignal.timeout(12000);
  try {
    let url = new URL(source);
    for (let hop = 0; hop <= 4; hop++) {
      const host = url.hostname.replace(/^\[|\]$/g, "");
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
          (ipaddr.isValid(host) && !isPublic(host)) || url.href.length > 65536) blocked();
      const client = url.protocol === "https:" ? https : http;
      const response = await new Promise((resolve, reject) => {
        client.get(url, {
          lookup, signal, agent: false,
          headers: { Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif", "User-Agent": "MakoshImage/2" },
        }, resolve).on("error", reject);
      });
      try {
        if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
          url = new URL(response.headers.location, url);
          continue;
        }
        if (response.statusCode !== 200) fail(400, invalid);
        if (Number(response.headers["content-length"]) > maxSize) tooLarge();
        const chunks = [];
        let size = 0;
        for await (const chunk of response) {
          size += chunk.length;
          if (size > maxSize) tooLarge();
          chunks.push(chunk);
        }
        return Buffer.concat(chunks);
      } finally {
        response.destroy();
      }
    }
  } catch (error) {
    if (error.status) throw error;
  }
  fail(400, invalid);
}

async function load(value, site) {
  if (/^data:image\/(?:png|jpe?g|gif|webp|avif);base64,/i.test(value)) {
    if (value.length > 5700000) fail(413, "Выберите файл до 4 МБ.");
    return Buffer.from(value.slice(value.indexOf(",") + 1), "base64");
  }
  if (value.length > 65536) fail(400, "Ссылка слишком длинная. Загрузите фото файлом.");
  let target;
  try { target = new URL(value, site); } catch { blocked(); }
  if (target.origin !== site) return download(target.href);
  // Ссылки на собственные статические фото сайта не требуют сетевого запроса.
  const name = target.pathname.slice(1);
  if (!/^(?:assets\/(?:[\w-]+\/)*)?[\w-]+\.(?:png|webp|jpe?g|gif|avif)$/i.test(name)) fail(400, invalid);
  const bytes = await fs.readFile(path.join(__dirname, name)).catch(() => fail(400, invalid));
  if (bytes.length > maxSize) tooLarge();
  return bytes;
}

async function prepare(value, site, kind) {
  const bytes = await load(String(value).trim(), site);
  try {
    const source = sharp(bytes, { limitInputPixels: 40000000 }).autoOrient();
    const meta = await source.metadata();
    if (!["jpeg", "png", "webp", "gif", "heif"].includes(meta.format)) fail(415, invalid);
    const webp = async image => "data:image/webp;base64," +
      (await image.webp({quality: 87}).toBuffer()).toString("base64");
    if (kind === "news") {
      // Сохраняем весь плакат и заполняем свободные края размытой копией.
      const fit = async (width, height) => {
        const foreground = await source.clone().resize(width, height, {fit:"inside"}).png().toBuffer();
        return webp(source.clone().resize(width, height).blur(width / 48)
          .modulate({brightness: 0.75}).composite([{input: foreground, gravity: "centre"}]));
      };
      return {image: await fit(1200, 675), mobileImage: await fit(720, 405)};
    }
    const [width, height] = {menu:[800, 800], heroImage:[1200, 800], loyaltyImage:[1200, 750]}[kind];
    return await webp(source.resize(width, height, {fit: "cover"}));
  } catch (error) {
    if (error.status) throw error;
    fail(415, invalid);
  }
}

// Старые публикации со внешними ссылками используют этот маршрут до пересохранения.
async function legacyImage(url) {
  const bytes = await download(url);
  try {
    const photo = sharp(bytes, {limitInputPixels: 40000000});
    const {format} = await photo.metadata();
    if (!["jpeg", "png", "webp", "gif", "heif"].includes(format)) fail(415, invalid);
    return await photo.autoOrient().resize(1800, 1800, {fit:"inside", withoutEnlargement:true}).webp().toBuffer();
  } catch { fail(415, invalid); }
}

module.exports = { prepare, legacyImage };
