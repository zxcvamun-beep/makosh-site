const path = require("node:path");
const fs = require("node:fs");
const { fail } = require("./common");

// В режиме PG временный диск может быть пустым после каждого запуска.
module.exports = async function createState({ db, dataDir, readJson, writeJson }) {
  const defaults = {
    orders: [],
    bookings: [],
    passwordResets: [],
    birthdayRewards: [],
    rewardRates: { ...require("./rewards").defaults },
    greetingTemplate: {
      subject: "С днём рождения, {имя}!",
      body: "{имя}, поздравляем с днём рождения!\n\nДарим вам баллы в кафе «Макошь». Ваш подарок — {баллы} баллов. Срок действия — {срок}.\n\nЖдём вас в гости!",
      points: 100, days: 7,
    },
    certificates: [
      {
        id: "bronze",
        name: "БРОНЗОВЫЙ",
        discountPercent: 7,
        redemptionPercent: 7,
        conditions: [{ id: "bronze-purchase", type: "purchase_sum", operator: "gte", value: 10000 }],
      },
      {
        id: "silver",
        name: "СЕРЕБРЯНЫЙ",
        discountPercent: 10,
        redemptionPercent: 10,
        conditions: [{ id: "silver-purchase", type: "purchase_sum", operator: "gte", value: 20000 }],
      },
      {
        id: "gold",
        name: "ЗОЛОТОЙ",
        discountPercent: 15,
        redemptionPercent: 15,
        conditions: [{ id: "gold-purchase", type: "purchase_sum", operator: "gte", value: 50000 }],
      },
      {
        id: "platinum",
        name: "ПЛАТИНОВЫЙ",
        discountPercent: 20,
        redemptionPercent: 20,
        conditions: [{ id: "platinum-purchase", type: "purchase_sum", operator: "gte", value: 100000 }],
      },
    ],
    settings: {
      notice: "",
      acceptOrders: true,
      orderSound: "classic",
      statusColors: {
        in_progress: { background: "#e8def8", color: "#67459a" },
        delivering: { background: "#d8edf0", color: "#246978" },
      },
      workingHours: {
        alwaysOpen: false,
        days: Array.from({ length: 7 }, () => ({ enabled: true, open: "10:00", close: "22:00" })),
      },
      birthdayBonusEnabled: true,
      birthdayBonusPoints: 100,
      birthdayBonusDays: 7,
      birthdayLeadDays: 0,
      birthdayMailEnabled: false,
      // Контент витрины хранится как часть настроек, поэтому одинаково
      // работает с PostgreSQL и с файловым хранилищем DATA_DIR.
      content: {
        heroTextVersion: 1,
        heroEyebrow: "🔥 ГОТОВИМ С ПЫЛУ С ЖАРУ · ЗЕРНОГРАД",
        heroTitle: "",
        heroEyebrowColor: "#153f30",
        heroTitleColor: "#000000",
        heroDescription:
          "Пицца, стрит-фуд, WOK и любимые блюда на каждый день. Заходите к нам или заказывайте с доставкой — вкусный повод собраться вместе всегда найдётся.",
        heroImage: "assets/hero.jpg",
        loyaltyTitle: "Условия бонусной программы",
        loyaltyDescription:
          "Скидка действует на блюда. Кешбэк начисляется баллами после завершения заказа, если вы не списывали баллы. Напитки и доставка не участвуют.",
        loyaltyImage: "assets/story.jpg",
        contactAddress: "г. Зерноград, ул. Карла Маркса, 21",
        contactPhone: "+7 (999) 694-83-88",
        contactHours: "Ежедневно · 10:00–22:00",
        bookingHint: "Для подтверждения позвоните по номеру +7 999 694-83-88.",
      },
    },
    mail: { templates: [], subscriptions: [], campaigns: [], jobs: [] },
  };
  const file = (key) => path.join(dataDir, key + ".json");
  const journal = path.join(dataDir, "audit.jsonl");
  const cache = new Map();
  const versions = new WeakMap();
  const legacyAudit = () =>
    fs.existsSync(journal)
      ? fs
          .readFileSync(journal, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : [];
  if (db) {
    await db.query(
      "CREATE TABLE IF NOT EXISTS makosh_state (key TEXT PRIMARY KEY, payload JSONB NOT NULL, version BIGINT NOT NULL DEFAULT 0)"
    );
    await db.query(
      "CREATE TABLE IF NOT EXISTS makosh_audit (seq BIGSERIAL PRIMARY KEY, event JSONB NOT NULL)"
    );
    for (const [key, fallback] of Object.entries(defaults)) {
      const current = await db.query("SELECT payload,version FROM makosh_state WHERE key=$1", [key]);
      if (current.rowCount) cache.set(key, current.rows[0]);
      else {
        const seed = readJson(file(key), fallback);
        await db.query("INSERT INTO makosh_state(key,payload) VALUES ($1,$2::jsonb) ON CONFLICT DO NOTHING", [
          key,
          JSON.stringify(seed),
        ]);
        await refresh(key);
      }
    }
    if (fs.existsSync(journal)) {
      await db.query(
        "INSERT INTO makosh_audit(event) SELECT value FROM jsonb_array_elements($1::jsonb) WHERE NOT EXISTS (SELECT 1 FROM makosh_audit)",
        [JSON.stringify(legacyAudit())]
      );
    }
  }
  async function refresh(key) {
    const row = (await db.query("SELECT payload,version FROM makosh_state WHERE key=$1", [key])).rows[0];
    if (!row) throw Error("Отсутствует запись " + key);
    cache.set(key, row);
  }
  function read(key) {
    if (!db) return readJson(file(key), structuredClone(defaults[key]));
    const row = cache.get(key);
    const copy = structuredClone(row.payload);
    versions.set(copy, row.version);
    return copy;
  }
  async function write(key, data) {
    if (!db) return writeJson(file(key), data);
    const version = versions.get(data) ?? cache.get(key).version;
    const updated = await db.query(
      "UPDATE makosh_state SET payload=$1::jsonb,version=version+1 WHERE key=$2 AND version=$3 RETURNING version",
      [JSON.stringify(data), key, version]
    );
    if (!updated.rowCount) {
      await refresh(key);
      fail(409, "Данные уже изменены. Повторите действие.");
    }
    cache.set(key, { payload: structuredClone(data), version: updated.rows[0].version });
    versions.set(data, updated.rows[0].version);
  }
  let pending = Promise.resolve();
  function audit(event) {
    pending = pending
      .then(async () => {
        if (db) await db.query("INSERT INTO makosh_audit(event) VALUES ($1::jsonb)", [JSON.stringify(event)]);
        else fs.appendFileSync(journal, JSON.stringify(event) + "\n", { mode: 0o600 });
      })
      .catch(() => console.error("Не удалось записать аудит"));
  }
  async function history() {
    await pending;
    if (!db) return legacyAudit().slice(-300).reverse();
    return (await db.query("SELECT event FROM makosh_audit ORDER BY seq DESC LIMIT 300")).rows.map(
      (row) => row.event
    );
  }
  return { read, write, audit, history };
};
