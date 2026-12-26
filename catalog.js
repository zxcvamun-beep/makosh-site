const images = require("./site-images");
const rewards = require("./rewards");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID: id } = require("node:crypto");
const { fail, revision, check, field, integer, customer } = require("./common");
const now = () => new Date().toISOString();
const bySort = (a, b) => (a.sort || 0) - (b.sort || 0);
function photo(raw) {
  const value = field(raw, 5700000);
  if (!value) return null;
  if (/^data:image\/(?:jpeg|png|gif|webp);base64,[A-Za-z0-9+/]+=*$/.test(value)) return value;
  if (
    value.length <= 2048 &&
    ((/^(?:\/?assets\/|\/?uds-)[\w./-]+\.(jpg|jpeg|webp|png)$/i.test(value) && !value.includes("..")) ||
      /^https?:\/\/[^<>"'\s]+$/i.test(value))
  )
    return value;
  fail(400, "Используйте изображение JPEG, PNG, GIF, WebP или прямую ссылку на фото.");
}
function extras(list) {
  if (!Array.isArray(list) || list.length > 30) fail(400, "Допустимо до 30 добавок.");
  const result = list.map((x) => ({ name: field(x?.name, 60, true), price: integer(x?.price) }));
  if (new Set(result.map((x) => x.name.toLowerCase())).size !== result.length)
    fail(400, "Названия добавок повторяются.");
  return result;
}
function required(list, key) {
  const item = list.find((x) => String(x.id) === String(key));
  if (!item) fail(404, "Запись не найдена.");
  return item;
}
module.exports = async function catalog({
  db,
  dataDir,
  readJson,
  writeJson,
  readUsers,
  readMenu,
  readNews,
  reviewsFile,
  send,
}) {
  const publishedImages = require("./menu-images")();
  const file = (key) => path.join(dataDir, key + ".json");
  const journal = file("content-pending");
  function saveLocal(data) {
    for (const [key, value] of Object.entries(data)) writeJson(file(key), value);
  }
  if (!db && fs.existsSync(journal)) {
    saveLocal(readJson(journal, {}));
    fs.unlinkSync(journal);
  }
  const stored = db
    ? (await db.query("SELECT content FROM makosh_site_content WHERE content_key='categories'")).rows[0]
        ?.content
    : readJson(file("categories"), null);
  let menu = readMenu().map((p) => ({
    ...p,
    cat: p.cat || "Другое",
    img:
      /^assets\/menu\/(shawarma|burger|gyro-wrap|wings)\.jpg$/.test(p.img) && /^\d+$/.test(p.id)
        ? `assets/menu/uds_fixed/uds-${String(p.id).padStart(2, "0")}.webp`
        : p.img,
  }));
  let categories = stored?.slice() || [],
    news = readNews(),
    reviews = db
      ? ((await db.query("SELECT content FROM makosh_site_content WHERE content_key='reviews'")).rows[0]?.content || readJson(reviewsFile, []))
      : readJson(reviewsFile, []),
    view,
    feed,
    menuRev,
    newsRev,
    reviewsRev;
  function refresh() {
    categories = categories.slice().sort(bySort);
    const rank = new Map(categories.map((c, i) => [c.name, i]));
    menu = menu.slice().sort((a, b) => rank.get(a.cat) - rank.get(b.cat) || bySort(a, b));
    view = menu.filter((p) => p.available !== false && categories[rank.get(p.cat)]?.available !== false);
    news = news.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const published = publishedImages.publish(view, news.filter((n) => n.published !== false));
    view = published.items;
    feed = published.feed;
    menuRev = revision([menu, categories]);
    newsRev = revision(news);
    reviews = Array.isArray(reviews) ? reviews.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))) : [];
    reviewsRev = revision(reviews);
  }
  async function commit(changes, notice) {
    const recipients =
      notice && db
        ? readUsers()
            .filter((u) => customer(u) && !u.banned)
            .map((u) => u.id)
        : [];
    if (db) {
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        for (const [key, value] of Object.entries(changes))
          await client.query(
            "INSERT INTO makosh_site_content(content_key,content) VALUES($1,$2::jsonb) ON CONFLICT(content_key) DO UPDATE SET content=EXCLUDED.content,updated_at=NOW()",
            [key, JSON.stringify(value)]
          );
        if (recipients.length)
          await client.query(
            "INSERT INTO makosh_notifications(id,user_id,news_id,title,body) SELECT id,uid,$3,$4,$5 FROM unnest($1::text[],$2::text[]) AS t(id,uid)",
            [recipients.map(() => id()), recipients, notice.id, notice.title, notice.body]
          );
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
      try {
        saveLocal(changes);
      } catch {
        console.error("Не удалось обновить локальную копию контента");
      }
    } else {
      writeJson(journal, changes);
      saveLocal(changes);
      fs.unlinkSync(journal);
    }
    menu = changes.menu || menu;
    categories = changes.categories || categories;
    news = changes.news || news;
    refresh();
    return recipients.length;
  }
  for (const cat of new Set(menu.map((x) => x.cat)))
    if (!categories.some((c) => c.name === cat))
      categories.push({ id: id(), name: cat, sort: categories.length * 10, available: true });
  if (!stored || revision(categories) !== revision(stored)) await commit({ categories });
  else refresh();
  async function preparePicture(body, kind, site) {
    if (kind === "news") {
      const old = body.id ? required(news, body.id) : null;
      if (body.image === undefined || (old?.image?.startsWith("data:") && old.mobileImage && body.image === old.image)) {
        delete body.image;
        delete body.mobileImage;
      } else if (!String(body.image || "").trim()) {
        body.image = body.mobileImage = null;
      } else {
        Object.assign(body, await images.prepare(body.image, site, "news"));
      }
    } else if (body.img && body.img !== (body.id && required(menu, body.id).img)) {
      body.img = await images.prepare(body.img, site, "menu");
    }
  }
  async function handle(req, res, kind, key) {
    const isNews = kind === "news",
      rev = isNews ? newsRev : menuRev;
    if (req.method === "GET" && !key && kind === "categories")
      return send(res, 200, { items: categories, revision: rev });
    if (req.method === "GET" && !key)
      return send(
        res,
        200,
        isNews ? { items: news, revision: rev } : { items: menu, categories, revision: rev }
      );
    if (kind === "categories" && key === "reorder" && req.method === "POST") {
      check(req, rev);
      const ids = req.body?.ids;
      if (!Array.isArray(ids) || ids.length !== categories.length ||
          new Set(ids.map(String)).size !== categories.length ||
          ids.some((value) => !categories.some((item) => String(item.id) === String(value))))
        fail(400, "Не удалось изменить порядок категорий. Обновите список.");
      const byId = new Map(categories.map((item) => [String(item.id), item]));
      const reordered = ids.map((value, index) => ({ ...byId.get(String(value)), sort: (index + 1) * 10 }));
      await commit({ categories: reordered });
      return send(res, 200, { ok: true, items: categories });
    }
    check(req, rev);
    if (req.method === "DELETE" && key) {
      const list = { menu, news, categories }[kind];
      const old = required(list, key);
      if (kind === "categories" && menu.some((p) => p.cat === old.name))
        fail(409, "Сначала перенесите блюда в другую категорию.");
      await commit({ [kind]: list.filter((x) => x !== old) });
      return send(res, 200, { ok: true });
    }
    if (req.method !== "POST" || key) fail(404, "Нет такого метода.");
    const b = req.body,
      old = b.id ? required({ menu, news, categories }[kind], b.id) : null;
    const base = { ...old, id: old?.id ?? id() };
    const status = old ? 200 : 201;
    const replace = (list, item) => (old ? list.map((x) => (x === old ? item : x)) : [...list, item]);
    if (isNews) {
      const published = b.published ?? old?.published ?? true;
      if (typeof published !== "boolean") fail(400, "Проверьте статус.");
      const first = published && (!old || (old.published === false && !old.publishedAt));
      const item = {
        ...base,
        title: field(b.title, 160, true),
        body: field(b.body, 4000, true),
        image: b.image === undefined ? old?.image || null : photo(b.image),
        mobileImage: b.mobileImage === undefined ? old?.mobileImage || null : (b.mobileImage ? photo(b.mobileImage) : null),
        published,
        author: old?.author || req.actor.name,
        createdAt: first ? now() : old?.createdAt || now(),
        updatedAt: now(),
        publishedAt: first
          ? now()
          : old?.publishedAt || (old && old.published !== false ? old.createdAt : null),
      };
      const broadcastTo = await commit({ news: replace(news, item) }, first ? item : null);
      return send(res, status, { item, broadcastTo });
    }
    const available = b.available ?? old?.available ?? true;
    if (typeof available !== "boolean") fail(400, "Проверьте доступность.");
    const sort = integer(b.sort ?? old?.sort ?? 0);
    if (kind === "categories") {
      const name = field(b.name, 60, true);
      if (
        name.toLowerCase() === "все" ||
        categories.some((c) => c !== old && c.name.toLowerCase() === name.toLowerCase())
      )
        fail(409, "Это имя категории занято.");
      const item = { ...base, name, sort, available };
      const changes = { categories: replace(categories, item) };
      if (old && old.name !== name)
        changes.menu = menu.map((p) => (p.cat === old.name ? { ...p, cat: name } : p));
      await commit(changes);
      return send(res, status, { item });
    }
    const cat = field(b.cat || "Другое", 60, true);
    const item = {
      ...base,
      name: field(b.name, 120, true),
      cat,
      desc: field(b.desc, 400),
      price: integer(b.price),
      img: photo(b.img) || "assets/menu/uds_fixed/uds-01.webp",
      tag: field(b.tag, 40),
      available,
      sort,
      modifiers: extras(b.modifiers ?? old?.modifiers ?? []),
    };
    const changes = { menu: replace(menu, item) };
    const category = categories.find((c) => c.name === cat);
    if (!category) {
      if (req.panel || cat.toLowerCase() === "все") fail(409, "Проверьте категорию.");
      changes.categories = [
        ...categories,
        { id: id(), name: cat, sort: categories.length * 10, available: true },
      ];
    }
    let announcement;
    if (!old && available && category?.available !== false && b.announce !== false) {
      announcement = {
        id: id(),
        title: "Новое блюдо: " + item.name,
        body: item.desc || "Новинка в меню кафе «Макошь». Цена: " + item.price + " ₽.",
        image: item.img,
        createdAt: now(),
        author: req.actor.name,
        published: true,
      };
      changes.news = [announcement, ...news];
    }
    await commit(changes);
    send(res, status, { item, news: announcement });
  }
  function quote(b, user, certificate = null, rates = rewards.defaults) {
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > 50)
      fail(400, "Нужно от 1 до 50 позиций.");
    const changed = () => fail(409, "Меню изменилось. Соберите корзину заново.");
    const normalized = b.items.map((x) => {
      const p = view.find((p) => (x?.id != null ? String(p.id) === String(x.id) : p.name === x?.name));
      const mods = x?.modifiers ?? [];
      if (!p || !Array.isArray(mods) || new Set(mods).size !== mods.length || mods.length > 30) changed();
      const price = mods.reduce((sum, name) => {
        const mod = p.modifiers?.find((m) => m.name === name);
        if (!mod) changed();
        return sum + mod.price;
      }, Number(p.price));
      if (price !== Number(x.price) || !Number.isInteger(x.qty) || x.qty < 1 || x.qty > 100000) changed();
      return {
        id: p.id,
        name: p.name + (mods.length ? " + " + mods.join(", ") : ""),
        cat: p.cat,
        qty: x.qty,
        price,
        modifiers: mods,
      };
    });
    const subtotal = normalized.reduce((s, x) => s + x.qty * x.price, 0);
    const eligible = normalized.reduce(
      (s, x) =>
        s + (/напит|drink|вода|сок|лимонад|кофе|чай/i.test(x.cat + " " + x.name) ? 0 : x.price * x.qty),
      0
    );
    // Доставка бесплатна от 800 ₽ по блюдам. Для меньшей суммы добавляется 100 ₽.
    // Расчёт выполняется на сервере, чтобы итог нельзя было подменить в браузере.
    const deliveryType = b.deliveryType === undefined ? "delivery" : b.deliveryType;
    const deliveryFee = deliveryType === "delivery" && subtotal < 800 ? 100 : 0;
    const total = subtotal + deliveryFee;
    const redeemedPoints = integer(b.redeemedPoints ?? 0);
    const redemptionPercent = Number(certificate?.redemptionPercent ?? 7);
    const { discount, maxRedemption, cashback } = rewards.calculate(eligible, rates, redeemedPoints, redemptionPercent);
    const payable = total - discount - redeemedPoints;
    if (
      redeemedPoints > Math.min(user.points || 0, maxRedemption) ||
      total !== Number(b.total) ||
      payable !== Number(b.payable) ||
      (b.cashback !== undefined && cashback !== b.cashback)
    )
      fail(409, "Изменились условия заказа. Проверьте сумму в корзине и повторите оформление.");
    return { normalized, subtotal, total, eligible, deliveryFee, payable, redeemedPoints, redemptionPercent,
      discount, cashback };
  }
  // Только для карточки заказа. В сам заказ не копируем файлы фотографий.
  function orderLines(order) {
    const lines = Array.isArray(order.items) && order.items.length ? order.items :
      String(order.itemsLabel || "").split(/(?<=×\s*\d+),\s*/).filter(Boolean);
    return lines.map(item => {
      const label = typeof item === "string" ? item : item.name + " × " + item.qty;
      const name = label.replace(/\s*×\s*\d+\s*$/, "").trim();
      let dish;
      if (item.id != null) {
        dish = menu.find(p => String(p.id) === String(item.id));
      } else {
        // У старых записей мог сохраниться только текст, включая добавки.
        const exact = menu.filter(p => p.name === name);
        const matches = exact.length ? exact : menu.filter(p => name.startsWith(p.name + " + "));
        if (matches.length === 1) dish = matches[0];
      }
      const published = dish && view.find(p => p.id === dish.id);
      return {
        label,
        image: (typeof item === "object" && (item.image || item.imageUrl || item.img || item.photo)) ||
          published?.mobileImg || published?.img || dish?.mobileImg || dish?.img || dish?.image || null,
        amount: Number.isFinite(item.price) && Number.isInteger(item.qty) ? item.price * item.qty : null,
      };
    });
  }
  function publicReviews() {
    return reviews.filter((item) => item.published !== false).map(({ id, name, rating, body, image, createdAt }) => ({ id, name, rating, body, image: image || null, createdAt }));
  }
  async function submitReview(body) {
    const name = field(body?.name, 80, true);
    const text = field(body?.body, 1200, true);
    const rating = integer(body?.rating ?? 5);
    if (rating < 1 || rating > 5) fail(400, "Оценка должна быть от 1 до 5.");
    const image = photo(body?.image);
    const item = { id: id(), name, rating, body: text, image, createdAt: now(), published: true };
    reviews = [item, ...reviews].slice(0, 500);
    if (db) await db.query("INSERT INTO makosh_site_content(content_key,content) VALUES('reviews',$1::jsonb) ON CONFLICT(content_key) DO UPDATE SET content=EXCLUDED.content,updated_at=NOW()", [JSON.stringify(reviews)]);
    writeJson(reviewsFile, reviews);
    reviewsRev = revision(reviews);
    return item;
  }
  async function deleteReview(key) {
    const old = required(reviews, key);
    reviews = reviews.filter((item) => item !== old);
    if (db) await db.query(
      "INSERT INTO makosh_site_content(content_key,content) VALUES('reviews',$1::jsonb) ON CONFLICT(content_key) DO UPDATE SET content=EXCLUDED.content,updated_at=NOW()",
      [JSON.stringify(reviews)]
    );
    writeJson(reviewsFile, reviews);
    reviewsRev = revision(reviews);
    return { ok: true };
  }
  return {
    handle,
    preparePicture,
    quote,
    orderLines,
    serveImage: publishedImages.serve,
    publicMenu: () => view,
    publicNews: () => feed,
    publicReviews,
    submitReview,
    deleteReview,
    versions: () => ({ menuRev, newsRev, reviewsRev }),
  };
};
