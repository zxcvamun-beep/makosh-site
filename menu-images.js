const { createHash } = require("node:crypto");
const sharp = require("sharp");

// База хранит только исходник. После перезапуска миниатюры создаются по запросу.
function original(photo) {
  return Buffer.from(photo.url.slice(photo.url.indexOf(",") + 1), "base64");
}

async function thumbnail(photo) {
  const data = original(photo);
  try {
    const image = sharp(data, { limitInputPixels: 40000000 });
    const { width, height, pages, format } = await image.metadata();
    if (!["jpeg", "png", "webp", "gif"].includes(format) || pages > 1 || Math.max(width, height) <= 480)
      return null;
    const small = await image.rotate().resize(480, 480, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 84 }).toBuffer();
    return small.length < data.length ? small : null;
  } catch {
    // Если файл нельзя уменьшить, браузер получит исходное фото.
    return null;
  }
}

module.exports = function menuImages() {
  let photos = new Map();
  function publish(menu, news) {
    const next = new Map();
    const images = new Map();
    const items = menu.map((item) => {
      const match = /^data:(image\/(?:jpeg|png|gif|webp));base64,/.exec(item.img);
      if (!match) return item;
      const key = createHash("sha256").update(item.img).digest("hex");
      const path = "/api/menu-image/" + key;
      next.set(path, photos.get(path) || { url: item.img, type: match[1] });
      images.set(item.img, path);
      return { ...item, img: path, mobileImg: path + "/mobile" };
    });
    photos = next;
    // Анонс блюда не должен повторно загружать исходник через список новостей.
    const feed = news.map((entry) => {
      const path = images.get(entry.image);
      return path ? { ...entry, image: path, mobileImage: path + "/mobile" } : entry;
    });
    return { items, feed };
  }

  function prepare(url) {
    for (const photo of photos.values())
      if (photo.url === url) return photo.small ??= thumbnail(photo);
  }

  async function serve(res, path) {
    const mobile = path.endsWith("/mobile");
    const photo = photos.get(mobile ? path.slice(0, -7) : path);
    if (!photo) {
      res.writeHead(404, { "Cache-Control": "no-store" });
      return res.end();
    }
    const small = mobile && await (photo.small ??= thumbnail(photo));
    const data = small || original(photo);
    res.writeHead(200, {
      "Content-Type": small ? "image/webp" : photo.type,
      "Content-Length": data.length,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(data);
  }
  return { publish, prepare, serve };
};
