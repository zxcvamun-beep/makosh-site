"use strict";
const { randomUUID } = require("node:crypto");
const { fail, customer, integer, field, revision, check } = require("./common");
const day = 86400000;
const { moscowDay, nextBirthday } = require("./birthdays");
const deadline = (time) => new Date(time).toLocaleString("ru-RU", {
  timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", year: "numeric",
  hour: "2-digit", minute: "2-digit"
}) + " МСК";
function active(user, now = Date.now()) {
  return (user.gifts || []).filter(g => g.left > 0 && g.expires > now).sort((a,b) => a.expires - b.expires);
}
function expire(user, now = Date.now()) {
  let total = 0;
  for (const gift of user.gifts || []) {
    if (gift.expires <= now && gift.left > 0) {
      total += gift.left;
      gift.expired = gift.left;
      gift.left = 0;
    }
  }
  if (total) user.points = Math.max(0, user.points - total);
  return total;
}
function grant(user, points, days, now, year) {
  const gift = { id: randomUUID(), points, left: points, awardedAt: now, expires: now + days * day, year };
  (user.gifts ??= []).push(gift);
  user.points = (Number(user.points) || 0) + points;
  return gift;
}
// Расходуем сначала подарки с ближайшей датой окончания. Для отмены сохраняем разбивку.
function debit(user, amount, order, now = Date.now()) {
  expire(user, now);
  if (amount > (user.points || 0)) fail(409, "Недостаточно баллов. Обновите баланс.");
  const parts = [];
  let rest = amount;
  for (const gift of active(user, now)) {
    if (!rest) break;
    const points = Math.min(gift.left, rest);
    gift.left -= points;
    parts.push({ id: gift.id, points });
    rest -= points;
  }
  if (order) order.giftDebits = parts;
  user.points -= amount;
}
function refund(user, amount, order, now = Date.now()) {
  expire(user, now);
  let credited = amount;
  for (const part of order.giftDebits || []) {
    const gift = user.gifts?.find(g => g.id === part.id);
    if (gift && gift.expires > now) gift.left += part.points;
    else credited -= part.points;
  }
  user.points += Math.max(0, credited);
  order.giftDebits = [];
}
function adjust(user, amount, order) {
  if (!amount) return;
  if (amount < 0 && order?.redeemedPoints) return debit(user, -amount, order);
  if (amount > 0 && order?.redeemedPoints) return refund(user, amount, order);
  // Сторнирование кешбэка затрагивает сначала обычный баланс.
  if (amount < 0) {
    const points = Math.max(0, user.points + amount);
    const excess = active(user).reduce((sum,g) => sum + g.left, 0) - points;
    if (excess > 0) debit(user, excess);
    user.points = points;
  } else user.points = (Number(user.points) || 0) + amount;
}
function setPoints(user, points) {
  if (points < user.points) debit(user, user.points - points);
  else user.points = points;
}
function validateTemplate(b) {
  const points = integer(b.points, 1000000), days = integer(b.days, 3650);
  const subject = field(b.subject, 150, true), body = field(b.body, 8000, true);
  if (!points || !days) fail(400, "Укажите хотя бы 1 балл и срок от 1 до 3650 дней.");
  if (/[\r\n]/.test(subject)) fail(400, "Тема должна быть одной строкой.");
  return { subject, body, days, points };
}
function create({ state, readUsers, writeUsers, mail, send, settings }) {
  const eligible = u => customer(u) && !u.banned;
  const legacy = () => new Map(state.read("birthdayRewards")
    .map(r => [r.year + ":" + r.userId, r]));
  const birthday = (u, date) => nextBirthday(u.birthDate, date)?.daysUntil === 0;
  const existing = (u, year, old) => u.gifts?.find(g => g.year === year) || old.get(year + ":" + u.id);
  function compose(u, gift, spec, requestId) {
    const vars = { имя:String(u.name || "гость").replace(/[\r\n]/g," "), баллы:gift.points,
      срок:gift.expires ? deadline(gift.expires) : "без ограничения срока" };
    const render = value => value.replace(/\{(имя|баллы|срок)\}/g, (_, key) => vars[key]);
    gift.greetingId = requestId;
    gift.subject = render(spec.subject);
    if (mail.enabled && u.email) {
      gift.letter = { email:u.email, subject:gift.subject, body:render(spec.body) };
    } else gift.noMail = u.email ? "disabled" : "missing";
  }
  const pending = users => users.flatMap(u => (u.gifts || []).filter(g => g.letter)
    .map(g => ({ userId:u.id, giftId:g.id, expires:g.expires, ...g.letter })));
  async function flush(users) {
    const letters = pending(users);
    if (!letters.length || !mail.enabled) return;
    await mail.queueGifts(letters);
    for (const u of users) for (const g of u.gifts || []) delete g.letter;
    await writeUsers(users);
  }
  async function sweep(users, now = Date.now()) {
    const date = moscowDay(now), old = legacy(), cfg = settings();
    const lead = cfg.birthdayLeadDays ?? 0;
    const target = new Date(Date.parse(date) + lead * day).toISOString().slice(0, 10);
    const template = cfg.birthdayMailEnabled && state.read("greetingTemplate");
    let changed = false;
    for (const user of users) {
      if (expire(user, now)) changed = true;
      if (!cfg.birthdayBonusEnabled || !cfg.birthdayBonusPoints || !eligible(user)) continue;
      const next = nextBirthday(user.birthDate, target);
      if (!next || next.daysUntil !== 0) continue;
      // Ключом служит год дня рождения, даже когда поздравляем в декабре за январь.
      let gift = existing(user, next.year, old);
      if (!gift) {
        gift = grant(user, cfg.birthdayBonusPoints, cfg.birthdayBonusDays, now, next.year);
        changed = true;
      }
      if (template && gift.id && !gift.greetingId && gift.expires > now && !user.legacyGreetings?.[next.year]) {
        compose(user, gift, template, "birthday-" + next.year + "-" + user.id);
        changed = true;
      }
    }
    if (changed) await writeUsers(users);
    try { await flush(users); }
    catch (e) { console.error("Очередь поздравлений временно недоступна",e.name); }
  }
  async function handle(req, res, route) {
    const template = state.read("greetingTemplate");
    const rev = revision(template);
    const b = req.body;
    if (route === "greetings/template" && req.method === "POST") {
      check(req,rev);
      const next = validateTemplate(b);
      await state.write("greetingTemplate", next);
      return send(res,200,{revision:revision(next)});
    }
    const now = Date.now(), date = moscowDay(now), year = Number(date.slice(0,4)), old = legacy();
    const users = readUsers();
    const clients = users.filter(eligible);
    if (route === "greetings" && req.method === "GET") {
      const logs = mail.giftStatus();
      const history = [];
      const recipients = clients.map(u => {
        const today = birthday(u, date);
        const gift = today && existing(u, year, old);
        for (const g of u.gifts || []) history.push({
          name: u.name, points:g.points, left:g.left, expired:g.expired||0, awardedAt:g.awardedAt,
          expires:g.expires, subject:g.subject || "Автоматический подарок", status:logs.get(g.id) ||
            (g.letter ? "pending" : g.noMail || "auto")
        });
        return { id:u.id, name:u.name, phone:u.phone, email:u.email, today, points:u.points || 0,
          birthDate:u.birthDate, sent:!!gift?.greetingId || (today && !!u.legacyGreetings?.[year]),
          gift:gift ? { points:gift.points, expires:gift.expires || null } : null };
      });
      return send(res,200,{template,revision:rev,recipients,mail:mail.enabled,date,
        history:history.sort((a,b)=>b.awardedAt-a.awardedAt).slice(0,200)});
    }
    if (route !== "greetings/send" || req.method !== "POST") fail(404, "Нет такого метода.");
    const spec = validateTemplate(b);
    if (typeof b.requestId !== "string" || !/^[\da-f-]{36}$/i.test(b.requestId) || !Array.isArray(b.ids) || !b.ids.length)
      fail(400, "Выберите получателей.");
    if (b.date !== date) fail(409, "Наступил новый день. Обновите список получателей.");
    const ids = new Set(b.ids);
    const targets = clients.filter(u => ids.has(u.id));
    if (ids.size !== targets.length || (b.today && targets.some(u => !birthday(u,date))))
      fail(409, "Список клиентов изменился. Обновите страницу.");
    const stats = { credited:0, total:0, reused:0, skipped:0, letters:0, noMail:0 };
    for (const u of targets) {
      const isBirthday = birthday(u, date);
      let gift = isBirthday && existing(u, year, old);
      if (u.gifts?.some(g => g.greetingId === b.requestId) || gift?.greetingId ||
          (isBirthday && u.legacyGreetings?.[year])) { stats.skipped++; continue; }
      if (!gift) {
        gift = grant(u,spec.points,spec.days,now,isBirthday ? year : undefined);
        stats.credited++;
        stats.total += spec.points;
      } else {
        stats.reused++;
        if (gift === old.get(year + ":" + u.id)) {
          // Старые подарки уже вошли в баланс, срок задним числом им не назначаем.
          (u.legacyGreetings ??= {})[year] = b.requestId;
          gift = { id:randomUUID(), points:gift.points, left:0, awardedAt:now, expires:null, legacy:true };
          (u.gifts ??= []).push(gift);
        }
      }
      compose(u, gift, spec, b.requestId);
      if (gift.letter) stats.letters++;
      else stats.noMail++;
    }
    // Баланс и ещё не переданные почтовой очереди письма записываются вместе.
    if (stats.credited || stats.reused) await writeUsers(users);
    try { await flush(users); }
    catch (e) { stats.pending = true; console.error("Не удалось передать поздравления в очередь", e.name); }
    return send(res,200,stats);
  }
  return { sweep, handle };
}
module.exports = { create, active, grant, expire, debit, refund, adjust, setPoints, moscowDay };
