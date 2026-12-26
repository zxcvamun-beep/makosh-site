"use strict";

const http = require("node:http");
const https = require("node:https");
const dns = require("node:dns");
const fs = require("node:fs/promises");
const path = require("node:path");
const ipaddr = require("ipaddr.js");
const { Parser } = require("htmlparser2");
const zlib = require("node:zlib");
const sharp = require("sharp");
const { fail } = require("./common");

const maxSize = 8 * 1024 * 1024;
const noPhoto = "Не удалось получить фото со страницы. Проверьте, что публикация открыта, или загрузите фото файлом.";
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

// Из разметки берём только адреса картинок. Скрипты страницы не исполняются.
function pageImages(html, page) {
  let base = page, refresh, json, pinState, count = 0;
  const pinId = /(^|\.)pinterest\.[a-z.]+$/i.test(page.hostname)
    && /^\/pin\/(?:[^/]*--)?(\d+)\/?$/i.exec(page.pathname)?.[1];
  const candidates = [];
  function add(value, priority) {
    if (typeof value !== "string" || !value.trim() || value.length > 65536) return;
    if (/^\s*(?:data:|blob:|javascript:|#)/i.test(value)) return;
    if (/(?:^|[/.?_-])(?:logo|avatar|favicon|sprite|tracking|pixel|placeholder)(?:[/.?_-]|$)/i.test(value.split("?")[0])) return;
    if (candidates.length < (priority >= 80 ? 256 : 200)) candidates.push({value: value.trim(), priority});
  }
  function structured(data, depth = 0) {
    if (!data || depth > 5 || ++count > 300) return;
    if (Array.isArray(data)) {
      for (const item of data.slice(0, 20)) structured(item, depth + 1);
      return;
    }
    for (const field of [data.image, data.primaryImageOfPage, data.thumbnailUrl]) {
      for (const img of [field].flat().slice(0, 5)) add(img?.contentUrl || img?.url || img, 85);
    }
    if (data["@type"] === "ImageObject") add(data.contentUrl || data.url, 85);
    structured(data.mainEntity, depth + 1);
    structured(data["@graph"], depth + 1);
  }
  const parser = new Parser({
    onopentag(tag, a) {
      if (tag === "base" && a.href && base === page) {
        try { base = new URL(a.href, page); } catch {}
      } else if (tag === "meta") {
        const key = (a.property || a.name || a.itemprop || "").trim().toLowerCase();
        if (/^og:image(?::(?:url|secure_url))?$/.test(key)) add(a.content, 100);
        else if (/^twitter:image(?::src)?$/.test(key)) add(a.content, 95);
        else if (key === "image" || key === "thumbnailurl") add(a.content, 80);
        if (a["http-equiv"]?.toLowerCase() === "refresh" && !refresh)
          refresh = /^\s*\d+\s*;\s*url\s*=\s*(.+)$/i.exec(a.content || "")?.[1].trim().replace(/^['"]|['"]$/g, "");
      } else if (tag === "link") {
        if (a.rel?.toLowerCase() === "image_src" || a.itemprop === "image") add(a.href, 90);
        else if (a.rel === "preload" && a.as === "image") add(a.href, 50);
      } else if (tag === "script") {
        pinState = pinId && a.id === "__PWS_DATA__";
        if (pinState || a.type?.toLowerCase().startsWith("application/ld+json")) json = "";
      } else if (tag === "img" || (tag === "source" && a.srcset)) {
        const w = parseInt(a.width), h = parseInt(a.height);
        if (w < 80 || h < 80 || /(?:logo|avatar|favicon|sprite|icon|tracking|pixel)/i.test(
          [a.class, a.id].join(" "))) return;
        const priority = a["data-pin-media"] || a.itemprop === "image" ? 75 :
          a.fetchpriority === "high" ? 65 : w && h ? Math.min(60, 30 + w * h / 20000) : 25;
        add(a["data-pin-media"], priority);
        const set = a["data-srcset"] || a.srcset;
        if (set && set.length <= 65536) {
          const best = set.split(",").map(entry => entry.trim().split(/\s+/))
            .sort((a, b) => (parseFloat(b[1]) || 1) - (parseFloat(a[1]) || 1))[0];
          add(best[0], priority);
        }
        add(a["data-original"] || a["data-src"] || a["data-lazy-src"], priority);
        add(a.src, priority);
      }
    },
    ontext(text) { if (json !== undefined) json += text; },
    onclosetag(tag) {
      if (tag !== "script" || json === undefined) return;
      try {
        const data = JSON.parse(json);
        if (pinState) {
          // В подборке может быть много пинов. Используем только запрошенный.
          const images = data?.props?.initialReduxState?.pins?.[pinId]?.images;
          add(images?.orig?.url, 110);
          add(images?.["736x"]?.url, 98);
        } else structured(data);
      } catch {}
      json = undefined;
    }
  });
  parser.end(html);
  function resolve(value) {
    if (!value) return;
    try {
      const url = new URL(value, base);
      url.hash = "";
      if (["http:", "https:"].includes(url.protocol) && url.href !== page.href) return url.href;
    } catch {}
  }
  const links = new Set();
  for (const item of candidates.sort((a, b) => b.priority - a.priority)) {
    const link = resolve(item.value);
    if (link) links.add(link);
    if (links.size === 4) break;
  }
  return { links, refresh: resolve(refresh) };
}

async function fetchResource(source, signal, allowPage) {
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
          headers: {
            Accept: (allowPage ? "text/html,application/xhtml+xml," : "") + "image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5",
            "Accept-Encoding": "identity", "User-Agent": "MakoshImage/3",
          },
        }, resolve).on("error", reject);
      });
      try {
        if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
          url = new URL(response.headers.location, url);
          continue;
        }
        if (response.statusCode !== 200) fail(400, allowPage ? noPhoto : invalid);
        const isHtml = /^(?:text\/html|application\/xhtml\+xml)\b/i.test(response.headers["content-type"] || "");
        if (isHtml && !allowPage) fail(400, invalid);
        // Для больших страниц достаточно начала с метаданными и основным фото.
        const limit = isHtml ? 2 * 1024 * 1024 : maxSize;
        if (!isHtml && Number(response.headers["content-length"]) > limit) tooLarge();
        const encoding = response.headers["content-encoding"];
        const decoder = encoding === "gzip" ? zlib.createGunzip() :
          encoding === "br" ? zlib.createBrotliDecompress() : encoding === "deflate" ? zlib.createInflate() : null;
        if (decoder) response.on("error", err => decoder.destroy(err)).pipe(decoder);
        const chunks = [];
        let size = 0;
        for await (const chunk of decoder || response) {
          if (size + chunk.length > limit) {
            if (!isHtml) tooLarge();
            chunks.push(chunk.subarray(0, limit - size));
            break;
          }
          size += chunk.length;
          chunks.push(chunk);
        }
        const bytes = Buffer.concat(chunks);
        const html = isHtml || (allowPage && /^\s*<(?:!doctype\s+html|html|head|meta|img|body)\b/i.test(bytes.toString("utf8", 0, 512)));
        return { bytes, url, html };
      } finally {
        response.destroy();
      }
    }
  } catch (error) {
    if (error.status) throw error;
  }
  fail(400, allowPage ? noPhoto : invalid);
}

const supported = new Set(["jpeg", "png", "webp", "gif", "heif"]);
async function download(source, allowPage = false) {
  const signal = AbortSignal.timeout(allowPage ? 22000 : 12000);
  let result = await fetchResource(source, signal, allowPage);
  if (!result.html) return result.bytes;
  for (let step = 0; step < 3; step++) {
    const { links, refresh } = pageImages(result.bytes.toString("utf8"), result.url);
    if (!links.size && refresh && step < 2) {
      result = await fetchResource(refresh, signal, true);
      if (!result.html) return result.bytes;
      continue;
    }
    let tooBig = false;
    for (const link of links) {
      if (signal.aborted) break;
      try {
        // Каждый адрес, включая картинки из HTML, проходит те же проверки DNS и редиректов.
        const { bytes } = await fetchResource(link, AbortSignal.any([signal, AbortSignal.timeout(8000)]), false);
        const meta = await sharp(bytes, {limitInputPixels: 40000000}).metadata();
        if (supported.has(meta.format) && meta.width > 1 && meta.height > 1) return bytes;
      } catch (error) {
        if (error.status === 413) tooBig = true;
      }
    }
    if (tooBig) tooLarge();
    break;
  }
  fail(400, noPhoto);
}

async function load(value, site, allowPage) {
  if (/^data:image\/(?:png|jpe?g|gif|webp|avif);base64,/i.test(value)) {
    if (value.length > 5700000) fail(413, "Выберите файл до 4 МБ.");
    return Buffer.from(value.slice(value.indexOf(",") + 1), "base64");
  }
  if (value.length > 65536) fail(400, "Ссылка слишком длинная. Загрузите фото файлом.");
  if (allowPage) {
    // Кнопка «Поделиться» может добавлять подпись перед ссылкой.
    const shared = value.match(/https?:\/\/[^\s<>"«»]+/i);
    if (shared && !/^https?:\/\/\S+$/i.test(value)) value = shared[0];
    else if (/^(?:[\w-]+\.)+[a-z]{2,}(?:\/|$)/i.test(value) && !/\.(?:png|webp|jpe?g|gif|avif)$/i.test(value.split("/")[0]))
      value = "https://" + value;
  }
  let target;
  try { target = new URL(value, site); } catch { blocked(); }
  if (allowPage && ["http:", "https:"].includes(target.protocol)) {
    // Ссылки «Поделиться» из поиска картинок и формы создания пина.
    const embedded = target.searchParams.get("imgurl") || target.searchParams.get("img_url") ||
      target.searchParams.get("mediaurl") ||
      (target.pathname.startsWith("/pin/create/") && target.searchParams.get("media"));
    if (/^https?:\/\//i.test(embedded)) {
      try { target = new URL(embedded); } catch {}
    }
  }
  if (target.origin !== site) return download(target.href, allowPage);
  // Ссылки на собственные статические фото сайта не требуют сетевого запроса.
  const name = target.pathname.slice(1);
  if (!/^(?:assets\/(?:[\w-]+\/)*)?[\w-]+\.(?:png|webp|jpe?g|gif|avif)$/i.test(name)) fail(400, invalid);
  const bytes = await fs.readFile(path.join(__dirname, name)).catch(() => fail(400, invalid));
  if (bytes.length > maxSize) tooLarge();
  return bytes;
}

async function prepare(value, site, kind) {
  const bytes = await load(String(value).trim(), site, kind === "news");
  try {
    const source = sharp(bytes, { limitInputPixels: 40000000 }).autoOrient();
    const meta = await source.metadata();
    if (!supported.has(meta.format)) fail(415, invalid);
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
    if (!supported.has(format)) fail(415, invalid);
    return await photo.autoOrient().resize(1800, 1800, {fit:"inside", withoutEnlargement:true}).webp().toBuffer();
  } catch { fail(415, invalid); }
}

module.exports = { prepare, legacyImage };
