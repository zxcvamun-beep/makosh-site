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
