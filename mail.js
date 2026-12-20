const { randomUUID: id, randomBytes } = require("node:crypto");

const { fail, field, check, revision, customer, email } = require("./common");
const token = () => randomBytes(32).toString("hex");
const now = () => new Date().toISOString();
const day = 86400000;
module.exports = function mail({ state, readUsers, readOrders, send, origin }) {
  const enabled = Boolean(process.env.RESEND_API_KEY && process.env.MAIL_FROM && origin);
  const load = () => state.read("mail");
  const save = (data) => state.write("mail", data);
  const ready = () => {
    if (!enabled) fail(503, "Почта не настроена. Проверьте переменные окружения сервера.");
  };
  function audience(data) {
    const users = new Set(
      readUsers()
        .filter((u) => customer(u) && !u.banned)
        .map((u) => u.id)
    );
    const last = new Map();
    for (const order of readOrders())
      if (!["returned", "cancelled"].includes(order.status))
        last.set(order.userId, Math.max(Date.parse(order.createdAt), last.get(order.userId) || 0));
    const all = data.subscriptions.filter((s) => s.status === "active" && users.has(s.userId));
    return {
      all,
      buyers: all.filter((s) => last.has(s.userId)),
      inactive: all.filter((s) => (last.get(s.userId) || 0) < Date.now() - 30 * day),
    };
  }
  function birthdays() {
    const today = new Date();
    const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    return readUsers()
      .filter((u) => customer(u) && !u.banned && /^\d{4}-\d{2}-\d{2}$/.test(String(u.birthDate || "")))
      .map((u) => {
        const [year, month, dayOfMonth] = u.birthDate.split("-").map(Number);
        let nextYear = today.getUTCFullYear();
        let next = Date.UTC(nextYear, month - 1, dayOfMonth);
        if (next < start) {
          nextYear++;
          next = Date.UTC(nextYear, month - 1, dayOfMonth);
        }
        const age = nextYear - year;
        return {
          userId: u.id,
          name: u.name,
          email: u.email || null,
          birthDate: u.birthDate,
          nextDate: new Date(next).toISOString().slice(0, 10),
          daysUntil: Math.round((next - start) / day),
          age,
          points: Number(u.points) || 0,
        };
      })
      .sort((a, b) => a.daysUntil - b.daysUntil);
  }
  function enqueue(data, sub, campaign) {
    data.jobs.push({
      id: id(),
      subId: sub.id,
      campaignId: campaign?.id || null,
      state: "queued",
      tries: 0,
      due: Date.now(),
      updatedAt: now(),
      events: [],
    });
  }
  async function link(req, res, url, confirm) {
    const data = load(),
      key = url.searchParams.get("token");
    const s = data.subscriptions.find((s) => key && (confirm ? s.confirm : s.unsubscribe) === key);
    if (!s || (confirm && (s.status !== "pending" || Date.now() - s.requested > day)))
      fail(400, "Ссылка недействительна или устарела.");
    const action = confirm ? "Подтвердить подписку" : "Отписаться";
    const html = (text) => {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; form-action 'self'; frame-ancestors 'none'",
        "Referrer-Policy": "no-referrer",
      });
      res.end(
        `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Макошь</title><h1>Кафе «Макошь»</h1>${text}</html>`
      );
    };
    if (req.method === "GET") return html(`<form method="post"><button>${action}</button></form>`);
    if (req.method !== "POST") fail(404, "Метод не поддерживается.");
    if (confirm) {
      for (const other of data.subscriptions)
        if (other !== s && other.email === s.email && other.status === "active") other.status = "off";
      s.status = "active";
      s.confirmedAt = now();
      delete s.confirm;
    } else {
      s.status = "off";
      s.revokedAt = now();
    }
    await save(data);
    html(confirm ? "Подписка подтверждена." : "Вы отписались от рассылки.");
  }
  async function subscription(req, res) {
    if (!customer(req.actor)) fail(403, "Подписка доступна покупателям.");
    const data = load(),
      userId = req.actor.id;
    const old = data.subscriptions.find((s) => s.userId === userId && s.status !== "off");
    if (req.method === "GET")
      return send(res, 200, { status: old?.status || "off", email: old?.email || "" });
    if (req.method !== "POST") fail(404, "Метод не поддерживается.");
    if (req.body.consent === false) {
      if (old) {
        old.status = "off";
        old.revokedAt = now();
        await save(data);
      }
      return send(res, 200, { status: "off" });
    }
    ready();
    if (req.body.consent !== true) fail(400, "Подтвердите согласие.");
    const address = email(req.body.email);
    if (old?.status === "active") fail(409, "Сначала отмените текущую подписку.");
    const recent = data.subscriptions.filter(
      (s) => Date.now() - s.requested < day && (s.userId === userId || s.email === address)
    );
    if (recent.length >= 3 || recent.some((s) => Date.now() - s.requested < 60000))
      fail(429, "Повторите позже. Не более трёх писем в сутки.");
    if (old) old.status = "off";
    const s = {
      id: id(),
      userId,
      email: address,
      status: "pending",
      requested: Date.now(),
      confirm: token(),
      unsubscribe: token(),
    };
    data.subscriptions.push(s);
    enqueue(data, s);
    await save(data);
    send(res, 202, { status: "pending" });
  }
  async function admin(req, res, route) {
    const data = load(),
      b = req.body,
      rev = revision(data.templates);
    if (req.method === "GET" && route === "mail") {
      const segments = Object.fromEntries(Object.entries(audience(data)).map(([k, v]) => [k, v.length]));
      const campaigns = data.campaigns.map((c) => {
        const logs = data.jobs
          .filter((j) => j.campaignId === c.id)
          .map(({ id, state, tries, events, providerId, updatedAt }) => ({
            id,
            state,
            tries,
            events,
            providerId,
            updatedAt,
          }));
        return { ...c, logs };
      });
      return send(res, 200, { templates: data.templates, segments, campaigns, birthdays: birthdays(), enabled, revision: rev });
    }
    const cancel = route.match(/^campaigns\/([^/]+)\/cancel$/);
    if (req.method === "POST" && cancel) {
      if (!data.campaigns.some((c) => c.id === cancel[1])) fail(404, "Рассылка не найдена.");
      for (const j of data.jobs)
        if (j.campaignId === cancel[1] && j.state === "queued")
          record(j, "cancelled", "Отменено сотрудником");
      await save(data);
      return send(res, 200, { ok: true });
    }
    check(req, rev);
    if (req.method === "POST" && route === "templates") {
      const item = {
        id: b.id || id(),
        subject: field(b.subject, 150, true),
        body: field(b.body, 8000, true),
      };
      if (/[\r\n]/.test(item.subject)) fail(400, "Тема должна быть одной строкой.");
      const index = data.templates.findIndex((t) => t.id === b.id);
      if (b.id && index < 0) fail(404, "Нет шаблона.");
      if (index < 0) data.templates.unshift(item);
      else data.templates[index] = item;
      await save(data);
      return send(res, b.id ? 200 : 201, { item });
    }
    if (req.method === "DELETE" && /^templates\/[^/]+$/.test(route)) {
      const index = data.templates.findIndex((t) => t.id === route.split("/")[1]);
      if (index < 0) fail(404, "Нет шаблона.");
      data.templates.splice(index, 1);
      await save(data);
      return send(res, 200, { ok: true });
    }
    if (req.method === "POST" && route === "campaigns") {
      ready();
      const t = data.templates.find((t) => t.id === b.templateId);
      if (!t) fail(404, "Нет шаблона.");
      const list = audience(data)[b.segment];
      if (!Array.isArray(list) || !list.length) fail(409, "В сегменте нет подписчиков.");
      if (
        data.campaigns.some(
          (c) =>
            c.templateId === t.id && c.segment === b.segment && Date.now() - Date.parse(c.createdAt) < 60000
        )
      )
        fail(409, "Повторный запуск в течение минуты запрещён.");
      const campaign = {
        id: id(),
        templateId: t.id,
        subject: t.subject,
        body: t.body,
        segment: b.segment,
        createdAt: now(),
        count: list.length,
      };
      data.campaigns.unshift(campaign);
      for (const s of list) enqueue(data, s, campaign);
      await save(data);
      return send(res, 202, { id: campaign.id, count: list.length });
    }
    if (req.method === "POST" && route === "birthday-mail") {
      ready();
      const user = readUsers().find((item) => String(item.id) === String(b.userId) && customer(item) && !item.banned);
      if (!user) fail(404, "Пользователь не найден.");
      if (!user.email) fail(409, "У пользователя не указан e-mail Gmail.");
      const subject = field(b.subject || "С днём рождения от кафе «Макошь»", 150, true);
      const body = field(b.body, 8000, true);
      if (/[\r\n]/.test(subject)) fail(400, "Тема должна быть одной строкой.");
      const campaign = {
        id: id(),
        templateId: null,
        subject,
        body,
        segment: "birthday",
        userId: user.id,
        createdAt: now(),
        count: 1,
      };
      data.campaigns.unshift(campaign);
      data.jobs.push({
        id: id(),
        subId: null,
        userId: user.id,
        recipientEmail: user.email,
        campaignId: campaign.id,
        direct: true,
        state: "queued",
        tries: 0,
        due: Date.now(),
        updatedAt: now(),
        events: [],
      });
      await save(data);
      return send(res, 202, { id: campaign.id, count: 1 });
    }
    fail(404, "Маршрут не найден.");
  }
  function record(job, state, message) {
    job.state = state;
    job.updatedAt = now();
    job.events.push({ time: job.updatedAt, message });
  }
  // Изменения подписки и статуса отправки пишутся по очереди. Сетевой вызов не держит очередь.
  let pending = Promise.resolve();
  function serial(fn) {
    const work = pending.then(fn);
    pending = work.catch(() => {});
    return work;
  }
  const serialized =
    (fn) =>
    (...args) =>
      serial(() => fn(...args));
  let busy = false;
  async function tick() {
    if (!enabled || busy) return;
    busy = true;
    try {
      const delivery = await serial(async () => {
        const data = load();
        const job = data.jobs.find(
          (j) => j.state === "sending" || (j.state === "queued" && j.due <= Date.now())
        );
        if (!job) return;
        const sub = data.subscriptions.find((s) => s.id === job.subId);
        const user = readUsers().find((u) => u.id === (job.userId || sub?.userId));
        const campaign = data.campaigns.find((c) => c.id === job.campaignId);
        if (
          !user ||
          user.banned ||
          !customer(user) ||
          (!job.direct && !sub) ||
          (!job.direct && (campaign ? sub.status !== "active" : sub.status !== "pending" || Date.now() - sub.requested > day))
        ) {
          record(job, "skipped", "Получатель недоступен или нет согласия");
          return await save(data);
        }
        if (job.tries >= 4 || (job.first && Date.now() - job.first >= 23 * 3600000)) {
          record(job, "failed", "Лимит повторов. Проверьте статус у провайдера.");
          return await save(data);
        }
        const url = sub
          ? origin +
            "/api/subscription/" +
            (campaign ? "unsubscribe?token=" + sub.unsubscribe : "confirm?token=" + sub.confirm)
          : "";
        const payload = {
          from: process.env.MAIL_FROM,
          to: [job.recipientEmail || sub.email],
          subject: campaign?.subject || "Макошь · подтверждение подписки",
          text: campaign
            ? campaign.body + (url ? "\n\nОтписаться от рассылки: " + url : "")
            : "Подтвердите подписку на новости кафе «Макошь» в течение суток:\n" +
              url +
              "\nЕсли вы не запрашивали подписку, проигнорируйте письмо.",
        };
        job.tries++;
        job.first ??= Date.now();
        record(job, "sending", "Попытка " + job.tries);
        await save(data);
        return { job, payload };
      });
      if (!delivery) return;
      const { job, payload } = delivery;
      let status = 0,
        providerId;
      try {
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          redirect: "error",
          headers: {
            Authorization: "Bearer " + process.env.RESEND_API_KEY,
            "Content-Type": "application/json",
            "Idempotency-Key": job.id,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(15000),
        });
        status = response.status;
        if (response.ok) providerId = (await response.json()).id;
      } catch {}
      // Перечитать изменения подписок и отмен, сделанные во время сетевого запроса.
      await serial(async () => {
        const data = load();
        const current = data.jobs.find((j) => j.id === job.id);
        if (providerId) {
          current.providerId = providerId;
          record(current, "accepted", "Принято провайдером");
        } else {
          const retry =
            (!status || [408, 429].includes(status) || status >= 500 || status < 300) && current.tries < 4;
          current.due = retry ? Date.now() + [0, 10000, 60000, 300000][current.tries] : 0;
          record(current, retry ? "queued" : "failed", status ? "HTTP " + status : "Сетевая ошибка");
        }
        await save(data);
      });
    } finally {
      busy = false;
    }
  }
  if (enabled)
    setInterval(
      () => tick().catch(() => console.error("Не удалось обработать почтовую очередь")),
      1000
    ).unref();
  return {
    admin: serialized(admin),
    subscription: serialized(subscription),
    link: serialized(link),
    enabled,
  };
};
