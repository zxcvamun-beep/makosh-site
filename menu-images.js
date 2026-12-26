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
    function publishPhoto(value) {
      if (!value) return value;
      if (images.has(value)) return images.get(value);
      const match = /^data:(image\/(?:jpeg|png|gif|webp));base64,/.exec(value);
      if (!match) return value;
      const key = createHash("sha256").update(value).digest("hex");
      const path = "/api/menu-image/" + key;
      next.set(path, photos.get(path) || { url: value, type: match[1] });
      images.set(value, path);
      return path;
    }
    const items = menu.map((item) => {
      const img = publishPhoto(item.img);
      return img === item.img ? item : { ...item, img, mobileImg: img + "/mobile" };
    });
    // Браузер загружает только нужный размер, а JSON ленты не дублирует фото.
    const feed = news.map((entry) => {
      const image = publishPhoto(entry.image);
      const mobileImage = publishPhoto(entry.mobileImage) ||
        (image !== entry.image ? image + "/mobile" : null);
      return { ...entry, image, mobileImage };
    });
    photos = next;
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
