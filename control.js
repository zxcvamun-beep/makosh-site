const { randomUUID } = require("node:crypto");
const { fail, field, check, revision, email, customer } = require("./common");
const operator = (user) => ["admin", "operator"].includes(user.role);
const staff = (user) => ["admin", "operator", "editor"].includes(user.role);
const rates = new Map();
function limit(key, max) {
  const time = Date.now();
  if (rates.size > 5000) for (const [k, v] of rates) if (v.until <= time) rates.delete(k);
  let bucket = rates.get(key);
  if (!bucket || bucket.until <= time) {
    bucket = { count: 0, until: time + 60000 };
    rates.set(key, bucket);
  }
  if (++bucket.count > max) fail(429, "Слишком много запросов. Повторите через минуту.");
}
function cors(req, res, site, panel) {
  const origin = req.headers.origin;
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Vary", "Origin");
  if (origin && origin !== site && origin !== panel) fail(403, "Источник запроса не разрешён.");
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, If-Match");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  }
}
module.exports = { staff, operator, limit, cors, create };
function create({
  state,
  readUsers,
  writeUsers,
  readSessions,
  writeSessions,
  hashPassword,
  publicUser,
  send,
  mail,
  db,
  site,
  panel,
}) {
  const rawConfig = () => state.read("settings");
  const contentDefaults = {
    heroEyebrow: "🔥 ГОТОВИМ С ПЫЛУ С ЖАРУ · ЗЕРНОГРАД",
    heroTitle: "",
    heroEyebrowColor: "#153f30",
    heroTitleColor: "#000000",
    heroDescription: "Пицца, стрит-фуд, WOK и любимые блюда на каждый день.",
    heroImage: "assets/hero.jpg",
    loyaltyTitle: "Условия бонусной программы",
    loyaltyDescription: "Скидка действует на блюда. Кешбэк начисляется баллами после завершения заказа, если вы не списывали баллы. Напитки и доставка не участвуют.",
    loyaltyImage: "assets/story.jpg",
    contactAddress: "г. Зерноград, ул. Карла Маркса, 21",
    contactPhone: "+7 (999) 694-83-88",
    contactHours: "Ежедневно · 10:00–22:00",
    bookingHint: "Для подтверждения позвоните по номеру +7 999 694-83-88.",
  };
  const defaultWorkingHours = () => ({
    alwaysOpen: false,
    days: Array.from({ length: 7 }, () => ({ enabled: true, open: "10:00", close: "22:00" })),
  });
  const normalizeTime = (value, fallback) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || "")) ? String(value) : fallback;
  const normalizeWorkingHours = (value) => {
    const fallback = defaultWorkingHours();
    const raw = value && typeof value === "object" ? value : {};
    const days = Array.from({ length: 7 }, (_, index) => {
      const day = raw.days?.[index] && typeof raw.days[index] === "object" ? raw.days[index] : {};
      return {
        enabled: day.enabled !== false,
        open: normalizeTime(day.open, fallback.days[index].open),
        close: normalizeTime(day.close, fallback.days[index].close),
      };
    });
    return { alwaysOpen: raw.alwaysOpen === true, days };
  };
  const normalizeStatusColors = (value, previous = {}) => {
    const raw = value && typeof value === "object" ? value : {};
    const valid = (candidate, fallback) => /^#[0-9a-f]{6}$/i.test(String(candidate || "")) ? String(candidate) : fallback;
    return {
      in_progress: {
        background: valid(raw.in_progress?.background, previous.in_progress?.background || "#e8def8"),
        color: valid(raw.in_progress?.color, previous.in_progress?.color || "#67459a"),
      },
      delivering: {
        background: valid(raw.delivering?.background, previous.delivering?.background || "#d8edf0"),
        color: valid(raw.delivering?.color, previous.delivering?.color || "#246978"),
      },
    };
  };
  const normalizeOrderSound = (value, fallback = "classic") => ["classic", "chime", "alert"].includes(String(value)) ? String(value) : fallback;
  const contentField = (value, max = 5000) => field(value, max);
  const contentImage = (value) => {
    const image = contentField(value, 5700000);
    if (!image) return "";
    if (/^data:image\/(?:jpeg|png|gif|webp);base64,[A-Za-z0-9+/]+=*$/.test(image)) return image;
    if (
      image.length <= 2048 &&
      ((/^(?:\/?assets\/|\/?uds-)[\w./-]+\.(jpg|jpeg|webp|png|gif)$/i.test(image) && !image.includes("..")) ||
        /^https:\/\/[^<>"'\s]+$/i.test(image))
    )
      return image;
    fail(400, "Изображение должно быть JPEG, PNG, GIF или WebP.");
  };
  const contentColor = (value, fallback) => {
    const color = String(value ?? fallback);
    if (!/^#[0-9a-f]{6}$/i.test(color)) fail(400, "Выберите цвет из палитры.");
    return color;
  };
  function schedule(config) {
    return {
      birthdayBonusEnabled:config.birthdayBonusEnabled, birthdayBonusPoints:config.birthdayBonusPoints,
      birthdayBonusDays:config.birthdayBonusDays, birthdayLeadDays:config.birthdayLeadDays,
      birthdayMailEnabled:config.birthdayMailEnabled
    };
  }
  function normalizeContent(value, previous = {}) {
    const raw = value && typeof value === "object" ? value : {};
    const loyaltyDescription = raw.loyaltyDescription ?? previous.loyaltyDescription;
    return {
      ...contentDefaults,
      ...previous,
      heroEyebrow: contentField(raw.heroEyebrow ?? previous.heroEyebrow, 160),
      heroTitle: contentField(raw.heroTitle ?? previous.heroTitle, 160),
      heroEyebrowColor: contentColor(raw.heroEyebrowColor ?? previous.heroEyebrowColor, "#153f30"),
      heroTitleColor: contentColor(raw.heroTitleColor ?? previous.heroTitleColor, "#000000"),
      heroDescription: contentField(raw.heroDescription ?? previous.heroDescription, 1200),
      heroImage: contentImage(raw.heroImage ?? previous.heroImage),
      loyaltyTitle: contentField(raw.loyaltyTitle ?? previous.loyaltyTitle, 200),
      loyaltyDescription: /^Кешбек начисляется (?:баллами )?по проценту текущего сертификата|1\s*балл\s*=\s*1\s*₽|до\s*30%/i.test(String(loyaltyDescription || ""))
        ? contentDefaults.loyaltyDescription
        : contentField(loyaltyDescription, 1600),
      loyaltyImage: contentImage(raw.loyaltyImage ?? previous.loyaltyImage),
      contactAddress: contentField(raw.contactAddress ?? previous.contactAddress, 300),
      contactPhone: contentField(raw.contactPhone ?? previous.contactPhone, 80),
      contactHours: contentField(raw.contactHours ?? previous.contactHours, 120),
      bookingHint: contentField(raw.bookingHint ?? previous.bookingHint, 300),
    };
  }
  const config = () => {
    const current = rawConfig();
    const points = Number(current.birthdayBonusPoints);
    const content = normalizeContent(current.content, current.content || {});
    // Применяем новые тексты к прежним настройкам до следующего сохранения в панели.
    if (!content.heroTextVersion) {
      content.heroEyebrow = contentDefaults.heroEyebrow;
      content.heroTitle = contentDefaults.heroTitle;
      content.heroTextVersion = 1;
    }
    return {
      ...current,
      sitePaused: current.sitePaused === true,
      orderSound: normalizeOrderSound(current.orderSound),
      statusColors: normalizeStatusColors(current.statusColors),
      workingHours: normalizeWorkingHours(current.workingHours),
      birthdayBonusEnabled: current.birthdayBonusEnabled !== false,
      birthdayMailEnabled: current.birthdayMailEnabled === true,
      birthdayLeadDays: Number.isInteger(current.birthdayLeadDays) && current.birthdayLeadDays >= 0 && current.birthdayLeadDays <= 365 ? current.birthdayLeadDays : 0,
      birthdayBonusDays: Number.isInteger(current.birthdayBonusDays) && current.birthdayBonusDays >= 1 && current.birthdayBonusDays <= 3650 ? current.birthdayBonusDays : 7,
      birthdayBonusPoints: Number.isFinite(points) ? Math.max(0, Math.min(1000000, Math.floor(points))) : 100,
      content,
    };
  };
  function audit(req, res, action) {
    res.once("finish", () => {
      const event = {
        time: new Date().toISOString(),
        actor: req.actor?.id || null,
        role: req.actor?.role || null,
        method: req.method,
        action: action.slice(0, 200),
        target: fieldTarget(req),
        status: res.statusCode,
      };
      state.audit(event);
    });
  }
  function fieldTarget(req) {
    if (req.url.startsWith("/api/login")) return "";
    const b = req.body || {};
    return String(
      b.orderId ||
        b.id ||
        b.userId ||
        b.templateId ||
        new URL(req.url, "http://localhost").searchParams.get("userId") ||
        ""
    ).slice(0, 100);
  }
  async function revoke(userId) {
    const sessions = { ...readSessions() };
    for (const [key, value] of Object.entries(sessions)) if (value.userId === userId) delete sessions[key];
    await writeSessions(sessions);
  }
  async function handle(req, res, route) {
    const b = req.body;
    if (route === "audit" && req.method === "GET") {
      return send(res, 200, { items: await state.history() });
    }
    if (route === "settings") {
      const current = config();
      const rev = revision(current);
      if (req.method === "GET")
        return send(res, 200, {
          ...current,
          revision: rev,
          integrations: {
            mail: mail.enabled,
            ai: !!process.env.AI_SERVICE_TOKEN || (!process.env.AI_SERVICE_URL && !!process.env.AI_API_KEY),
            postgres: !!db,
            site,
            panel,
          },
        });
      if (req.method === "POST") {
        check(req, rev);
        if (b.sitePaused !== undefined && typeof b.sitePaused !== "boolean")
          fail(400, "Проверьте режим работы сайта.");
        if (typeof b.sitePaused === "boolean" && Object.keys(b).length === 1) {
          const next = { ...current, sitePaused: b.sitePaused };
          await state.write("settings", next);
          return send(res, 200, { ok: true, sitePaused: next.sitePaused, revision: revision(config()) });
        }
        if (typeof b.acceptOrders !== "boolean") fail(400, "Укажите режим заказов.");
        const previous = current.content || {};
        const orderSound = normalizeOrderSound(b.orderSound, current.orderSound);
        const statusColors = normalizeStatusColors(b.statusColors, current.statusColors);
        const workingHours = normalizeWorkingHours(b.workingHours ?? current.workingHours);
        await state.write("settings", {
          notice: field(b.notice, 300),
          acceptOrders: b.acceptOrders,
          sitePaused: b.sitePaused ?? current.sitePaused,
          orderSound,
          statusColors,
          workingHours,
          ...schedule(current),
          content: normalizeContent(b.content, previous),
        });
        return send(res, 200, { ok: true });
      }
    }
    if (route === "birthday-settings") {
      const current = config(), options = schedule(current), rev = revision(options);
      if (req.method === "GET") {
        const { upcoming, horizon } = require("./birthdays");
        return send(res, 200, { ...options, birthdays:upcoming(readUsers()), horizon, revision:rev });
      }
      if (req.method === "POST") {
        check(req, rev);
        const lead = b.birthdayLeadDays ?? options.birthdayLeadDays;
        const enabled = b.birthdayMailEnabled ?? options.birthdayMailEnabled;
        if (typeof b.birthdayBonusEnabled !== "boolean" || typeof enabled !== "boolean")
          fail(400, "Проверьте параметры автоматизации.");
        if (!Number.isInteger(lead) || lead < 0 || lead > 365) fail(400, "Срок отправки — от 0 до 365 дней.");
        if (req.actor?.role !== "admin" && (enabled !== options.birthdayMailEnabled || lead !== options.birthdayLeadDays || enabled))
          fail(403, "Рассылкой управляет администратор.");
        const days = Number(b.birthdayBonusDays ?? current.birthdayBonusDays);
        if (!Number.isInteger(days) || days < 1 || days > 3650) fail(400, "Укажите срок от 1 до 3650 дней.");
        const points = Number(b.birthdayBonusPoints);
        if (!Number.isInteger(points) || points < 0 || points > 1000000 || (enabled && !points))
          fail(400, "Укажите количество баллов от 1 до 1 000 000 для подарка с письмом.");
        const next = {
          birthdayBonusEnabled:b.birthdayBonusEnabled, birthdayBonusPoints:points, birthdayBonusDays:days,
          birthdayLeadDays:lead, birthdayMailEnabled:enabled
        };
        await state.write("settings", { ...current, ...next });
        return send(res, 200, { ok:true, ...next, revision:revision(next) });
      }
    }
    if (route === "reward-rates") {
      const current = state.read("rewardRates");
      const rev = revision(current);
      if (req.method === "GET") return send(res, 200, { ...current, revision:rev });
      if (req.method !== "POST") fail(405, "Метод не поддерживается.");
      check(req,rev);
      const next = {};
      for (const key of ["discountPercent","cashbackPercent"]) {
        const rate = b[key];
        if (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0 || rate > 100 ||
            Math.round(rate * 100) / 100 !== rate)
          fail(400, "Введите проценты от 0 до 100 с точностью до сотых.");
        next[key] = rate;
      }
      await state.write("rewardRates",next);
      return send(res,200,{ ...next, revision:revision(next) });
    }
    if (route === "certificates") {
      const current = Array.isArray(state.read("certificates")) ? state.read("certificates") : [];
      const rev = revision(current);
      if (req.method === "GET") return send(res, 200, { items: current, rates:state.read("rewardRates"), revision: rev });
      if (req.method === "POST") {
        check(req, rev);
        if (!Array.isArray(b.items) || b.items.length > 100)
          fail(400, "Передайте список статусов.");
        const items = b.items.map((raw, index) => normalizeCertificate(raw, index));
        await state.write("certificates", items);
        return send(res, 200, { ok: true, items, revision: revision(items) });
      }
    }
    const users = readUsers().slice();
    if (route === "revoke" && req.method === "POST") {
      if (!users.some((u) => u.id === b.userId && staff(u))) fail(404, "Сотрудник не найден.");
      await revoke(b.userId);
      return send(res, 200, { ok: true });
    }
    if (route === "staff") {
      const items = users.filter(staff).map(publicUser),
        rev = revision(items);
      if (req.method === "GET") return send(res, 200, { items, revision: rev });
      if (req.method === "POST") {
        check(req, rev);
        if (!["operator", "editor"].includes(b.role)) fail(400, "Неизвестная роль.");
        let item;
        if (b.id) {
          const idx = users.findIndex((u) => u.id === b.id);
          if (idx < 0) fail(404, "Сотрудник не найден.");
          if (!["operator", "editor"].includes(users[idx].role))
            fail(403, "Нельзя сменить роль этой записи.");
          if (typeof b.banned !== "boolean") fail(400, "Укажите состояние аккаунта.");
          item = users[idx] = { ...users[idx], role: b.role, banned: b.banned };
          if (b.password) Object.assign(item, await credentials(b.password));
          await revoke(item.id);
        } else {
          const address = email(b.email);
          if (users.some((u) => u.email?.toLowerCase() === address)) fail(409, "Этот email занят.");
          item = {
            id: randomUUID(),
            email: address,
            name: field(b.name, 100, true),
            role: b.role,
            createdAt: new Date().toISOString(),
            ...(await credentials(b.password)),
          };
          users.push(item);
        }
        await writeUsers(users);
        return send(res, b.id ? 200 : 201, { item: publicUser(item) });
      }
    }
    fail(404, "Маршрут не найден.");
  }
  function normalizeCertificate(raw, index) {
    const value = raw && typeof raw === "object" ? raw : {};
    const percentage = (input) => {
      const number = Number(input);
      if (!Number.isFinite(number) || number < 0 || number > 100) fail(400, "Проценты должны быть от 0 до 100.");
      return Math.round(number * 100) / 100;
    };
    const amount = (input) => {
      const number = Number(input);
      if (!Number.isFinite(number) || number < 0 || number > 1000000000)
        fail(400, "Порог условия указан неверно.");
      return Math.round(number * 100) / 100;
    };
    const types = ["purchase_sum", "orders_count", "points"];
    const operators = ["gte", "gt", "lte", "lt"];
    const conditions = Array.isArray(value.conditions) ? value.conditions : [];
    return {
      id: field(value.id || randomUUID(), 80, true),
      name: field(value.name, 120, true),
      discountPercent: percentage(value.discountPercent),
      redemptionPercent: percentage(value.redemptionPercent),
      conditions: (conditions.length ? conditions : [{ type: "purchase_sum", operator: "gte", value: 0 }])
        .slice(0, 20)
        .map((condition) => {
          const item = condition && typeof condition === "object" ? condition : {};
          if (!types.includes(item.type) || !operators.includes(item.operator))
            fail(400, "Проверьте тип и оператор условия.");
          return {
            id: field(item.id || randomUUID(), 80, true),
            type: item.type,
            operator: item.operator,
            value: amount(item.value),
          };
        }),
      sort: index,
    };
  }
  async function credentials(password) {
    if (typeof password !== "string" || password.length < 12 || password.length > 200)
      fail(400, "Нужно от 12 до 200 символов в пароле.");
    const { salt, hash } = await hashPassword(password);
    return { salt, passwordHash: hash };
  }
  return { config, audit, handle, revoke };
}
