"use strict";
const { customer } = require("./common");
const day = 86400000;
const moscow = new Intl.DateTimeFormat("sv-SE", { timeZone:"Europe/Moscow" });
const moscowDay = (now = Date.now()) => moscow.format(now);
const iso = ms => new Date(ms).toISOString().slice(0, 10);

// Дни считаем по календарю Москвы. Для 29 февраля в обычном году используем 1 марта.
function nextBirthday(birthDate, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate || "")) return null;
  const [birthYear, month, date] = birthDate.split("-").map(Number);
  if (iso(Date.UTC(birthYear,month-1,date)) !== birthDate) return null;
  const start = Date.parse(today);
  let year = Number(today.slice(0,4));
  let next = Date.UTC(year, month - 1, date);
  if (next < start) next = Date.UTC(++year, month - 1, date);
  return { year, age:year-birthYear, nextDate:iso(next), daysUntil:(next-start)/day };
}

const horizon = 30;
function upcoming(users, now = Date.now()) {
  const today = moscowDay(now);
  return users.flatMap(u => {
    if (!customer(u) || u.banned) return [];
    const b = nextBirthday(u.birthDate, today);
    if (!b || b.daysUntil > horizon) return [];
    return [{ userId:u.id, name:u.name, email:u.email || null, birthDate:u.birthDate,
      nextDate:b.nextDate, daysUntil:b.daysUntil, age:b.age, points:Number(u.points) || 0 }];
  }).sort((a,b) => a.daysUntil - b.daysUntil);
}
module.exports = { horizon, moscowDay, nextBirthday, upcoming };
