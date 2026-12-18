"use strict";

const fs = require("node:fs");
const path = require("node:path");
const app = require("./package.json");
if (app.name !== "makosh-restaurant-site") {
  throw Error("Выбрана неверная папка. В Render укажите Root Directory = cafe-live.");
}
for (const name of ["server.js", "state.js", "menu_seed.json", "catalog.js", "admin/server.js", "admin/app.js", "admin/index.html", "index.html"]) {
  if (!fs.existsSync(path.join(__dirname, name))) throw Error("В проекте отсутствует " + name + ". Проверьте загрузку папки cafe-live.");
}
const site = fs.readFileSync(path.join(__dirname, "index.html"),"utf8");
const api = fs.readFileSync(path.join(__dirname, "server.js"),"utf8");
if (!site.includes('id="home"') || !api.includes('"/api/login"') || !api.includes('"/api/health"')) {
  throw Error("Перемешаны файлы витрины и панели. Загрузите папку cafe-live целиком.");
}
console.log("Makosh Cafe | / = витрина | /admin/ = панель | /api/health = диагностика");
require("./server");
