"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const gifts = require("../gifts");
const day = 86400000;
const now = Date.parse("2026-01-21T21:40:00Z");
test("Подарки расходуются по сроку, обычный остаток сохраняется", () => {
  const u = { points: 90 };
  const long = gifts.grant(u, 60, 7, now);
  const short = gifts.grant(u, 50, 2, now);
  gifts.debit(u, 65, {}, now + day);
  assert.equal(short.left, 0);
  assert.equal(long.left, 45);
  assert.equal(gifts.expire(u, now + 7 * day - 1), 0);
  assert.equal(gifts.expire(u, now + 7 * day), 45);
  assert.equal(gifts.expire(u, now + 8 * day), 0);
  assert.equal(u.points, 90);
});
test("При отмене каждая часть возвращается со своим первоначальным сроком", () => {
  const u = { points: 90 }, order = {};
  gifts.grant(u, 40, 1, now);
  const long = gifts.grant(u, 10, 5, now);
  gifts.debit(u, 65, order, now);
  gifts.refund(u, 65, order, now + day);
  assert.equal(u.points, 100);
  assert.equal(long.left, 10);
  gifts.expire(u, now + 5 * day);
  assert.equal(u.points, 90);
});
test("Сгоревший остаток нельзя потратить даже до фоновой проверки", () => {
  const u = { points: 1 };
  gifts.grant(u, 99, 1, now);
  assert.throws(() => gifts.debit(u, 2, {}, now + day), {status:409});
  assert.equal(u.points, 1);
});
test("Автоподарок по Москве один раз, сгорает и при выключенном автоначислении", async () => {
  const users = [{ id:"a", points:15, birthDate:"2000-01-22" }, { id:"b", points:99, birthDate:"1990-01-22" }];
  const settings = { birthdayBonusEnabled:true, birthdayBonusPoints:25, birthdayBonusDays:3 };
  const service = gifts.create({
    settings: () => settings, writeUsers: async () => {}, mail: {enabled:false},
    state: {read:() => [{ year:2026, userId:"b", points:99 }]}
  });
  await service.sweep(users,now);
  await service.sweep(users,now+1);
  assert.deepEqual(users.map(u=>u.points),[40,99]);
  settings.birthdayBonusEnabled = false;
  await service.sweep(users,now+3*day);
  assert.deepEqual(users.map(u=>u.points),[15,99]);
});

test("Ближайшие дни рождения по Москве включают сегодня и 30 дней вперёд", () => {
  const { upcoming } = require("../birthdays");
  const users = ["12-21","01-21","11-20","01-20","12-22"].map((md,id) => ({id, birthDate:"2000-"+md}));
  const dates = upcoming(users, Date.parse("2026-12-20T21:01:00Z"));
  assert.deepEqual(dates.map(b => b.daysUntil), [0,1,30]);
  assert.equal(dates.at(-1).nextDate, "2027-01-20");
});

test("Январский подарок и письмо за три дня приходят в декабре один раз", async () => {
  const users = [{ id:"a", name:"Анна", email:"test@example.org", birthDate:"2000-01-01", points:0 }];
  const config = {birthdayBonusEnabled:true, birthdayMailEnabled:true, birthdayLeadDays:3,
    birthdayBonusPoints:100, birthdayBonusDays:7};
  const letters = [];
  const service = gifts.create({
    settings:() => config, writeUsers:async () => {},
    mail:{ enabled:true, queueGifts:async batch => letters.push(...batch) },
    state:{ read:key => key === "greetingTemplate" ? { subject:"Привет, {имя}!", body:"Дарим {баллы}" } : [] }
  });
  const start = Date.parse("2026-12-28T21:00:00Z");
  await service.sweep(users,start-1);
  assert.equal(users[0].points,0);
  await service.sweep(users,start);
  assert.equal(users[0].points,100);
  assert.equal(letters.length,1);
  assert.equal(letters[0].subject,"Привет, Анна!");
  assert.equal(letters[0].body,"Дарим 100");
  await service.sweep(users,start+60000);
  config.birthdayLeadDays = 0;
  await service.sweep(users,start+3*day);
  assert.equal(users[0].points,100);
  assert.equal(letters.length,1);
});

test("Скидка и кешбэк считаются последовательно, при списании баллов остаётся скидка", () => {
  const { calculate, defaults } = require("../rewards");
  assert.deepEqual(calculate(1000,defaults), {discount:70,afterDiscount:930,maxRedemption:65,cashback:65});
  const spent = calculate(1000,defaults,10);
  assert.equal(spent.cashback,0);
  assert.equal(spent.afterDiscount,930);
  assert.equal(calculate(1000,{discountPercent:10, cashbackPercent:2.5}).cashback,22);
});
