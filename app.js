"use strict";
const $ = (s) => document.querySelector(s),
  content = $("#content"),
  modal = $("dialog");
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );
const icon = (name) => `<svg aria-hidden="true"><use href="./icons.svg#${name}"/></svg>`;
const rub = (x) => Number(x).toLocaleString("ru-RU") + " ₽";
const date = (x) =>
  x ? new Date(x).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" }) : "—";
const roles = { admin: "Администратор", editor: "Редактор", operator: "Оператор" };
const statuses = {
  new: "Новый",
  in_progress: "В работе",
  delivering: "В доставке",
  completed: "Завершён",
  cancelled: "Отменён",
  returned: "Возврат",
};
const segments = { all: "Все подписчики", buyers: "С заказами", inactive: "Без заказов за 30 дней" };
const states = {
  queued: "В очереди",
  sending: "Отправляется",
  accepted: "Принято провайдером",
  failed: "Ошибка",
  cancelled: "Отменено",
  skipped: "Пропущено",
};
const pages = [
  ["adminDashboard", "Дашборд", "LayoutDashboard", "*", "Обзор"],
  ["adminStatistics", "Статистика", "ChartNoAxesCombined", "operator"],
  ["adminOperations", "Операции", "History"],
  ["adminClients", "Клиенты", "Users", "operator", "Работа с гостями"],
  ["adminCampaigns", "Рассылки", "Mail"],
  ["adminOrders", "Заказы", "ClipboardList", "operator"],
  ["adminFeedback", "Обратная связь", "MessageSquareText", "*"],
  ["support", "Сообщения", "MessagesSquare", "operator"],
  ["adminProducts", "Товары и услуги", "UtensilsCrossed", "editor", "Контент"],
  ["adminNews", "Новости", "Newspaper", "editor"],
  ["adminCertificates", "Сертификаты", "Ticket", "*"],
  ["adminEmployees", "Сотрудники", "UserRoundCog", null, "Управление"],
  ["adminTraffic", "Источники трафика", "MousePointerClick", "*"],
  ["adminSecurity", "Безопасность", "ShieldCheck"],
  ["adminPromotion", "Продвижение", "Megaphone", "*"],
  ["adminAI", "UDS AI", "Sparkles", "*"],
  ["adminExtensions", "Расширения", "Blocks", "*"],
  ["adminSettings", "Настройки", "Settings"],
];
let token = "",
  me,
  page,
  epoch = 0,
  toastTimer,
  tab = "menu",
  filter = "",
  term = "",
  thread = "",
  busy = false;
const admin = () => me?.role === "admin";
const allowed = ([, , , role]) => admin() || role === "*" || role === me?.role;
const api = async (path, body, revision, method = body ? "POST" : "GET") => {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (revision) headers["If-Match"] = '"' + revision + '"';
  if (body) headers["Content-Type"] = "application/json";
  const session = token;
  const response = await fetch(API + "/api/" + path, {
    method,
    headers,
    credentials: "omit",
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(100000),
  }).catch(() => {
    throw Error("Сервер недоступен. Проверьте подключение.");
  });
  const data = await response.json().catch(() => ({}));
  if (session !== token) throw Error("Сессия изменена.");
  if (response.status === 404 && path === "login") {
    throw Error("Адрес API не найден. Проверьте /api/health и запуск основного сервера в Render.");
  }
  if (!response.ok) {
    if (response.status === 401 && token) signOut("Войдите снова.");
    throw Error(data.error || "Ошибка " + response.status);
  }
  return data;
};
const get = (route) => api("admin/" + route);
function toast(text) {
  const box = $("#toast");
  box.hidden = false;
  box.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (box.hidden = true), 4500);
}
function error(e) {
  if (modal.open) modal.querySelector(".error").textContent = e.message;
  else toast(e.message);
}
const btn = (action, title, ico = "", id = "", cls = "") =>
  `<button type="button" class="${cls}" data-action="${action}" data-id="${esc(id)}" title="${esc(title)}" aria-label="${esc(title)}">${ico ? icon(ico) : ""}${cls.includes("plain") ? "" : esc(title)}</button>`;
const edit = (action, id) => btn(action, "Изменить", "Pencil", id, "plain");
const del = (action, id) => btn(action, "Удалить", "Trash2", id, "plain danger");
const empty = (text, ico = "Layers") => `<div class="empty">${icon(ico)}${esc(text)}</div>`;
const card = (body, cls = "") => `<section class="card ${cls}">${body}</section>`;
const row = (body, cls = "") => `<div class="row ${cls}">${body}</div>`;
const line = (body) => row(body, "item");
const info = (title, sub = "") =>
  `<div class="fill"><strong>${esc(title)}</strong><div class="meta">${esc(sub)}</div></div>`;
const pill = (label, on = true) => `<span class="pill ${on ? "" : "off"}">${esc(label)}</span>`;
const input = (name, title, value = "", type = "text", attrs = "") =>
  `<label>${title}<input name="${name}" type="${type}" value="${esc(value)}" ${attrs}></label>`;
const area = (name, title, value = "", max = 4000) =>
  `<label>${title}<textarea name="${name}" maxlength="${max}">${esc(value)}</textarea></label>`;
const checkbox = (name, title, value) =>
  `<label class="check"><input name="${name}" type="checkbox" ${value ? "checked" : ""}>${title}</label>`;
const options = (items, selected) =>
  Object.entries(items)
    .map(([v, t]) => `<option value="${esc(v)}" ${v === selected ? "selected" : ""}>${esc(t)}</option>`)
    .join("");
const select = (name, title, items, selected) =>
  `<label>${title}<select name="${name}" required>${options(items, selected)}</select></label>`;
const grid = (...fields) => `<div class="grid">${fields.join("")}</div>`;
const stack = (...fields) => `<div class="stack">${fields.join("")}</div>`;
const save = (title = "Сохранить") => `<button class="primary">${title}</button>`;
const tabs = (choices) =>
  row(
    Object.entries(choices)
      .map(([key, title]) => btn("tab", title, "", key, tab === key ? "selected" : ""))
      .join(""),
    "tabbar"
  );
const img = (value) => {
  try {
    const u = new URL(value, API);
    return ["https:", "data:"].includes(u.protocol) || u.origin === API ? esc(u.href) : "";
  } catch {
    return "";
  }
};
const thumb = (value) => (value ? `<img loading="lazy" class="thumb" src="${img(value)}" alt="">` : "");
function popup(title, body, submit, label) {
  modal.innerHTML =
    row(`<h2>${esc(title)}</h2>${btn("close", "Закрыть", "X", "", "plain")}`, "title spread") +
    `<div class="inside">${submit ? `<form>${body}<div role="alert" class="error"></div>${save(label)}</form>` : body + '<div role="alert" class="error"></div>'}</div>`;
  if (submit)
    modal.querySelector("form").onsubmit = async (e) => {
      e.preventDefault();
      const form = e.target,
        button = form.querySelector(".primary");
      if (button.disabled) return;
      button.disabled = true;
      try {
        await submit(Object.fromEntries(new FormData(form)), form);
      } catch (e) {
        error(e);
      } finally {
        button.disabled = false;
      }
    };
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
async function mutate(route, data, rev, method) {
  await api("admin/" + route, data, rev, method);
  modal.close();
  toast("Изменения сохранены");
  await load();
}
async function remove(route, rev, label) {
  if (confirm("Удалить «" + label + "»?")) await mutate(route, null, rev, "DELETE");
}
const actions = {
  close: () => modal.close(),
  tab: (id) => {
    tab = id;
    term = "";
    filter = "";
    paint();
  },
};
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-action]");
  if (!b || b.disabled) return;
  b.disabled = true;
  try {
    await actions[b.dataset.action](b.dataset.id, b);
  } catch (e) {
    error(e);
  } finally {
    b.disabled = false;
  }
});
for (const el of document.querySelectorAll(".brand")) el.innerHTML = icon("Wheat") + "Макошь";
$(".photo img").src = API + "/assets/hero.jpg";
$(".site").href = API;
$(".site").innerHTML = icon("Store") + "Открыть сайт" + icon("ExternalLink");
$("#exit").innerHTML = icon("LogOut");
$("#reload").innerHTML = icon("RefreshCw");
$("#hamb").innerHTML = icon("Menu");
$("#hamb").onclick = () => $("#shell").classList.add("open");
$("#veil").onclick = () => $("#shell").classList.remove("open");
$("nav").onclick = $("#veil").onclick;
function signOut(message = "") {
  token = "";
  me = null;
  epoch++;
  state = {};
  thread = "";
  content.innerHTML = "";
  modal.close();
  modal.innerHTML = "";
  $("#shell").hidden = true;
  $("#login").hidden = false;
  $("#authError").textContent = message;
}
$("#exit").onclick = async () => {
  try {
    await api("logout", {});
  } catch (e) {
    toast(e.message);
  } finally {
    signOut();
  }
};
$("#auth").onsubmit = async (e) => {
  e.preventDefault();
  const form = e.target,
    b = form.querySelector("button"),
    { login, password } = Object.fromEntries(new FormData(form));
  b.disabled = true;
  $("#authError").textContent = "";
  try {
    const result = await api("login", {
      [login.includes("@") ? "email" : "phone"]: login,
      password,
      staff: true,
    });
    token = result.token;
    me = result.user;
    form.reset();
    $("#identity").innerHTML =
      `<span class="avatar">${esc(me.name[0])}</span><div>${esc(me.name)}<br><small>${roles[me.role]}</small></div>`;
    $("#shell").hidden = false;
    $("#login").hidden = true;
    route();
  } catch (e) {
    $("#authError").textContent = e.message;
  } finally {
    b.disabled = false;
  }
};
let state = {};
function route() {
  if (!me) return;
  modal.close();
  term = "";
  filter = "";
  thread = "";
  tab = "menu";
  const current = pages.find((p) => p[0] === location.hash.slice(1) && allowed(p)) || pages[0];
  page = current[0];
  document.title = current[1] + " · Макошь";
  $(".heading h1").textContent = current[1];
  $("nav").innerHTML = pages
    .map(
      (p) =>
        (p[4] ? `<small>${p[4]}</small>` : "") +
        (allowed(p)
          ? `<a href="#${p[0]}" class="${page === p[0] ? "active" : ""}">${icon(p[2])}${p[1]}${p[0] === "adminCampaigns" ? "<b>New</b>" : ""}</a>`
          : "")
    )
    .join("");
  window.scrollTo(0, 0);
  load();
}
const endpoints = {
  adminOrders: "orders",
  adminStatistics: "orders",
  adminProducts: "menu",
  adminNews: "news",
  adminClients: "users",
  adminSettings: "settings",
  adminCampaigns: "mail",
  adminEmployees: "staff",
  adminSecurity: "staff",
  adminOperations: "audit",
  support: "conversations",
};
async function load(silent = false) {
  const serial = ++epoch;
  busy = true;
  if (!silent) {
    $("#sync").textContent = "";
    content.innerHTML = empty("Загрузка…", "RefreshCw");
  }
  try {
    let next = {};
    if (page === "adminDashboard") {
      const keys = admin()
        ? ["orders", "menu", "users", "news"]
        : me.role === "editor"
          ? ["menu", "news"]
          : ["orders", "users"];
      next = Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await get(k)])));
    } else if (endpoints[page]) next = await get(endpoints[page]);
    if (serial !== epoch || (silent && (modal.open || content.contains(document.activeElement)))) return;
    const changed = JSON.stringify(next) !== JSON.stringify(state);
    state = next;
    if (changed || !silent) paint();
    $("#sync").textContent = "Обновлено в " + new Date().toLocaleTimeString("ru-RU");
  } catch (e) {
    if (serial !== epoch) return;
    if (silent) $("#sync").textContent = "Нет обновлений";
    else content.innerHTML = card(empty(e.message, "CircleAlert") + btn("reload", "Повторить", "RefreshCw"));
  } finally {
    if (serial === epoch) busy = false;
  }
}
actions.reload = $("#reload").onclick = () => load();
window.onhashchange = route;
setInterval(() => {
  if (!token || document.hidden || busy) return;
  if (modal.open) {
    if (thread) readThread().catch(error);
    else api("me").catch(error);
    return;
  }
  if (
    ["adminSettings", "adminSecurity", "adminEmployees"].includes(page) ||
    content.contains(document.activeElement)
  )
    api("me").catch(error);
  else load(true);
}, 10000);
function paint() {
  const renderer = {
    adminDashboard: dashboard,
    adminStatistics: statistics,
    adminOrders: orders,
    adminProducts: products,
    adminNews: news,
    adminClients: clients,
    adminCampaigns: campaigns,
    support: messages,
    adminOperations: audit,
    adminSettings: settings,
    adminEmployees: employees,
    adminSecurity: employees,
  }[page];
  content.innerHTML = renderer
    ? renderer()
    : card(
        empty(
          page === "adminFeedback"
            ? "На сайте опубликованы статические отзывы. Приём обращений здесь не подключён."
            : "Раздел пока не подключён.",
          "Blocks"
        )
      );
  if ($("#search"))
    $("#search").oninput = (e) => {
      term = e.target.value;
      filterList();
    };
  if ($("#filter"))
    $("#filter").onchange = (e) => {
      filter = e.target.value;
      filterList();
    };
  filterList();
}
function filters(placeholder, choices) {
  return row(
    `<input type="search" class="search" id="search" value="${esc(term)}" placeholder="${placeholder}" aria-label="${placeholder}">${choices ? `<select aria-label="Фильтр" id="filter">${options(choices, filter)}</select>` : ""}`
  );
}
function filterList() {
  const list = content.querySelectorAll("[data-filter]");
  let count = 0;
  for (const el of list) {
    el.hidden = Boolean(
      (filter && el.dataset.filter !== filter) ||
      !el.textContent.toLowerCase().includes(term.trim().toLowerCase())
    );
    if (!el.hidden) count++;
  }
  if ($("#noMatch")) $("#noMatch").hidden = !!count;
}
const filtered = (data, body) => `<div data-filter="${esc(data)}" class="item">${body}</div>`;
const noMatch = '<div id="noMatch" class="empty" hidden>Ничего не найдено</div>';
const stats = (list) =>
  `<div class="stats">${list.map(([name, value, ico]) => card(row(`<span class="tile">${icon(ico)}</span>${name}`) + `<div class="metric">${esc(value)}</div>`)).join("")}</div>`;
function dashboard() {
  const { orders: o, menu: m, users: u, news: n } = state;
  const values = [];
  if (o)
    values.push(["Новые заказы", o.counts.new, "ShoppingBag"], ["Оборот", rub(o.site.turnover), "Banknote"]);
  if (u) values.push(["Клиенты", u.users.filter((x) => x.role === "user").length, "Users"]);
  if (m)
    values.push([
      "Блюда в меню",
      m.items.filter(
        (x) => x.available !== false && m.categories.some((c) => c.name === x.cat && c.available !== false)
      ).length,
      "UtensilsCrossed",
    ]);
  if (!o)
    values.push(
      ["Категории", m.categories.length, "Layers"],
      ["Публикации", n.items.filter((x) => x.published !== false).length, "Newspaper"],
      ["Черновики", n.items.filter((x) => x.published === false).length, "Pencil"]
    );
  const links = ["adminProducts", "adminNews", "adminOrders", "adminCampaigns", "support"]
    .map((k) => pages.find((p) => p[0] === k))
    .filter(allowed);
  const quick = card(
    "<h2>Быстрый доступ</h2>" +
      links
        .map(
          ([k, label, i]) =>
            `<a class="item quick" href="#${k}"><span class="tile">${icon(i)}</span>${label}<span class="push"></span>${icon("ChevronRight")}</a>`
        )
        .join("")
  );
  const recent = o
    ? card(
        row(
          '<h2>Последние заказы</h2><a class="btn" href="#adminOrders">Все заказы ' +
            icon("ArrowRight") +
            "</a>",
          "spread title"
        ) +
          (o.orders
            .slice(0, 5)
            .map((x) =>
              line(
                info(x.userName, date(x.createdAt)) +
                  pill(statuses[x.status], x.status !== "cancelled") +
                  "<b>" +
                  rub(x.payable) +
                  "</b>"
              )
            )
            .join("") || empty("Заказов пока нет", "ShoppingBag"))
      )
    : "";
  const menu = m
    ? card(
        row(
          '<h2>Категории меню</h2><a class="btn" href="#adminProducts">К меню ' + icon("ArrowRight") + "</a>",
          "spread title"
        ) +
          m.categories
            .map((c) => {
              const list = m.items.filter((x) => x.cat === c.name);
              return line(
                thumb(list[0]?.img) +
                  info(c.name, c.available === false ? "Скрыта" : "") +
                  pill(list.length + " поз.", c.available !== false)
              );
            })
            .join("")
      )
    : "";
  return stack(stats(values), `<div class="split">${stack(recent, menu)}${quick}</div>`);
}
function statistics() {
  const s = state.site;
  return stack(
    stats([
      ["Все заказы", s.orderCount, "ShoppingBag"],
      ["Оборот", rub(s.turnover), "Banknote"],
      ["Возвраты", s.returns, "History"],
      ["Сумма возвратов", rub(s.returnedSum), "Banknote"],
    ]),
    card(
      "<h2>Заказы по статусам</h2>" +
        Object.entries(state.counts)
          .map(([k, v]) => line(info(statuses[k]) + pill(v)))
          .join("") +
        '<p class="meta">За всё время. В оборот входят все заказы, кроме отменённых и возвращённых.</p>'
    )
  );
}
function products() {
  const menu = tab === "menu",
    list = menu ? state.items : state.categories;
  const toolbar = row(
    tabs({ menu: "Блюда · " + state.items.length, categories: "Категории · " + state.categories.length }) +
      btn(menu ? "dish" : "category", menu ? "Добавить блюдо" : "Создать категорию", "Plus", "", "primary"),
    "spread"
  );
  const choices = Object.fromEntries([
    ["", "Все категории"],
    ...state.categories.map((c) => [c.name, c.name]),
  ]);
  const rows = list
    .map((x) => {
      const hidden = menu && state.categories.find((c) => c.name === x.cat)?.available === false;
      const label = menu
        ? [x.cat, x.tag].filter(Boolean).join(" · ")
        : "Блюд в категории — " + state.items.filter((p) => p.cat === x.name).length;
      return filtered(
        x.cat || "",
        row(
          (menu ? thumb(x.img) : "") +
            info(x.name, label + " · Порядок " + (x.sort || 0)) +
            (menu ? "<b>" + rub(x.price) + "</b>" : "") +
            pill(
              hidden ? "Категория скрыта" : x.available === false ? "Скрыто" : "На сайте",
              !hidden && x.available !== false
            ) +
            edit(menu ? "dish" : "category", x.id) +
            del("deleteProduct", x.id)
        )
      );
    })
    .join("");
  return stack(toolbar, filters("Найти по названию", menu ? choices : null), card(rows + noMatch));
}
const find = (list, id) => list.find((x) => String(x.id) === id);
const position = (x) => input("sort", "Порядок", x.sort ?? 0, "number", 'min="0" required');
actions.category = (id) => {
  const c = find(state.categories, id) || {};
  popup(
    id ? "Изменить категорию" : "Новая категория",
    input("name", "Название", c.name, "text", 'required maxlength="60"') +
      position(c) +
      checkbox("available", "Показывать на сайте", c.available !== false),
    (d) => mutate("categories", { ...d, id, available: !!d.available }, state.revision)
  );
};
actions.deleteProduct = (id) => {
  const isDish = tab === "menu";
  return remove(
    (isDish ? "menu/" : "categories/") + encodeURIComponent(id),
    state.revision,
    find(isDish ? state.items : state.categories, id).name
  );
};
function modifier(m = {}) {
  return row(
    `<div class="fill">${input("mod", "Добавка", m.name, "text", 'required maxlength="60"')}</div><div class="fill">${input("extra", "Цена, ₽", m.price ?? 0, "number", 'min="0" required')}</div>${btn("drop", "Убрать", "X", "", "plain")}`,
    "modifier"
  );
}
actions.drop = (_, b) => b.closest(".modifier").remove();
actions.extra = () => $("#modifiers").insertAdjacentHTML("beforeend", modifier());
function photo(value) {
  return stack(
    row(
      thumb(value) +
        `<div class="fill">${input("url", "Ссылка HTTPS или путь assets/", value?.startsWith("data:") ? "" : value, "text", 'maxlength="2048"')}</div>`
    ),
    '<label>Загрузить фото до 4 МБ<input type="file" name="file" accept="image/png,image/jpeg,image/webp,image/gif"></label>',
    value ? checkbox("remove", "Убрать текущее фото", false) : ""
  );
}
async function picture(d, old) {
  if (d.file.size) {
    if (d.file.size > 4194304) throw Error("Максимальный размер файла — 4 МБ.");
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(Error("Не удалось прочитать изображение."));
      reader.readAsDataURL(d.file);
    });
  }
  return d.remove ? "" : d.url || old || "";
}
actions.dish = (id) => {
  if (!state.categories.length) return toast("Сначала создайте категорию.");
  const x = find(state.items, id) || {};
  popup(
    id ? "Изменить блюдо" : "Новое блюдо",
    input("name", "Название", x.name, "text", 'maxlength="120" required') +
      grid(
        select(
          "cat",
          "Категория",
          Object.fromEntries(state.categories.map((c) => [c.name, c.name])),
          x.cat || filter
        ),
        input("price", "Цена, ₽", x.price, "number", 'min="0" required')
      ) +
      area("desc", "Описание", x.desc, 400) +
      btn("aiDish", "Предложить описание", "Sparkles") +
      '<div id="review" hidden></div>' +
      grid(input("tag", "Метка", x.tag, "text", 'maxlength="40"'), position(x)) +
      photo(x.img) +
      `<div class="stack" id="modifiers">${(x.modifiers || []).map(modifier).join("")}</div>` +
      btn("extra", "Добавить модификатор", "Plus") +
      checkbox("available", "Доступно на сайте", x.available !== false) +
      (!id ? checkbox("announce", "Опубликовать анонс при добавлении в меню", true) : ""),
    async (d, f) => {
      const modifiers = [...f.querySelectorAll(".modifier")].map((el) => ({
        name: el.querySelector("[name=mod]").value,
        price: el.querySelector("[name=extra]").value,
      }));
      await mutate(
        "menu",
        {
          id,
          name: d.name,
          price: d.price,
          cat: d.cat,
          sort: d.sort,
          tag: d.tag,
          desc: d.desc,
          img: await picture(d, x.img),
          modifiers,
          available: !!d.available,
          announce: !!d.announce,
        },
        state.revision
      );
    }
  );
};
function news() {
  return stack(
    row(
      filters("Поиск по новостям", { "": "Все новости", yes: "Опубликованы", no: "Черновики" }) +
        btn("news", "Создать новость", "Plus", "", "primary"),
      "spread"
    ),
    card(
      state.items
        .map((x) =>
          filtered(
            x.published === false ? "no" : "yes",
            row(
              thumb(x.image) +
                info(x.title, date(x.createdAt) + " · " + x.author) +
                pill(x.published === false ? "Черновик" : "Опубликовано", x.published !== false) +
                edit("news", x.id) +
                del("deleteNews", x.id)
            ) + `<p class="text">${esc(x.body)}</p>`
          )
        )
        .join("") + noMatch
    )
  );
}
actions.deleteNews = (id) =>
  remove("news/" + encodeURIComponent(id), state.revision, find(state.items, id).title);
actions.news = (id) => {
  const x = find(state.items, id) || {};
  popup(
    id ? "Изменить новость" : "Новая новость",
    input("title", "Заголовок", x.title, "text", 'required maxlength="160"') +
      area("body", "Текст новости", x.body) +
      btn("aiNews", "Проверить текст с ИИ", "Sparkles") +
      '<div id="review" hidden></div>' +
      photo(x.image) +
      checkbox("published", "Опубликовать на сайте", x.published ?? Boolean(id)),
    async (d) =>
      mutate(
        "news",
        { id, title: d.title, body: d.body, image: await picture(d, x.image), published: !!d.published },
        state.revision
      )
  );
};
async function ai(isNews) {
  const form = modal.querySelector("form"),
    d = Object.fromEntries(new FormData(form)),
    box = $("#review");
  box.className = "hint";
  box.hidden = false;
  box.textContent = "Подготовка ответа…";
  try {
    const { result: r } = await api(
      "admin/ai/" + (isNews ? "news-review" : "menu-description"),
      isNews
        ? { text: d.body }
        : { name: d.name, category: d.cat, description: d.desc, tag: d.tag, price: d.price }
    );
    const text = isNews ? r.corrected : r.description;
    box.innerHTML = stack(
      isNews
        ? `<b>Качество текста · ${esc(r.score)}/100</b><div>${esc(r.summary)}</div><div>${esc(r.issues.join(" · "))}</div>`
        : "",
      `<p class="text">${esc(text)}</p>`,
      '<button type="button">Применить вариант</button>'
    );
    box.querySelector("button").onclick = () => {
      form.elements[isNews ? "body" : "desc"].value = text;
      box.hidden = true;
    };
  } catch (e) {
    box.textContent = e.message;
  }
}
actions.aiDish = () => ai(false);
actions.aiNews = () => ai(true);
function orders() {
  return stack(
    filters("Заказ, клиент или телефон", { "": "Все статусы", ...statuses }),
    card(
      state.orders
        .map((o) =>
          filtered(
            o.status,
            row(
              info(
                "№ " + o.id.slice(0, 8) + " · " + o.userName,
                date(o.createdAt) + " · " + (o.phone || "")
              ) +
                pill(statuses[o.status], !["returned", "cancelled"].includes(o.status)) +
                "<b>" +
                rub(o.payable) +
                "</b>" +
                btn("order", "Открыть", "ChevronRight", o.id)
            ) + `<p>${esc(o.items)}</p>`
          )
        )
        .join("") + noMatch
    ),
    "<small>Показаны последние 200 заказов.</small>"
  );
}
actions.order = (id) => {
  const o = find(state.orders, id);
  popup(
    "Заказ № " + id.slice(0, 8),
    info(o.userName, date(o.createdAt) + " · " + o.phone) +
      `<div class="text">${esc(o.address)}\n${esc(o.comment)}</div><p>${esc(o.items)}</p>` +
      info("К оплате " + rub(o.payable), "Сумма " + rub(o.total) + " · Списано баллов " + o.redeemedPoints) +
      select("status", "Статус", statuses, o.status),
    (d) => mutate("orders/status", { orderId: id, status: d.status, expectedStatus: o.status })
  );
};
function clients() {
  return stack(
    filters("Имя, телефон или email", { "": "Все клиенты", yes: "Активные", no: "Заблокированные" }),
    card(
      state.users
        .filter((u) => u.role === "user")
        .map((u) =>
          filtered(
            u.banned ? "no" : "yes",
            row(
              info(u.name, u.phone || u.email) +
                info(rub(u.stats.turnover), "Заказов " + u.stats.orderCount) +
                (u.banned ? pill("Заблокирован", false) : "") +
                btn("client", "Карточка", "ChevronRight", u.id)
            )
          )
        )
        .join("") + noMatch
    )
  );
}
actions.client = (id) => {
  const u = find(state.users, id);
  popup(
    u.name,
    stack(
      info(u.phone || u.email, "Регистрация " + date(u.createdAt)),
      grid(info("Оборот", rub(u.stats.turnover)), info("Возвраты", rub(u.stats.returnedSum))),
      "<h3>Последние заказы</h3>",
      u.lastOrders
        .map((o) => line(info(o.items, date(o.createdAt) + " · " + statuses[o.status]) + rub(o.payable)))
        .join("") || "Пока нет заказов",
      row(
        btn("thread", "Написать", "Send", id) +
          (admin()
            ? btn("ban", u.banned ? "Разблокировать" : "Заблокировать", "ShieldCheck", id, "danger")
            : "")
      )
    )
  );
};
actions.ban = (id) => {
  const u = find(state.users, id);
  if (confirm((u.banned ? "Разблокировать" : "Заблокировать") + " клиента " + u.name + "?"))
    return mutate("ban", { userId: id, banned: !u.banned });
};
function messages() {
  return card(
    state.items
      .map((x) =>
        line(
          info(x.name, x.lastMessage) +
            `<small>${date(x.lastAt)}</small>` +
            btn("thread", "Открыть", "MessagesSquare", x.userId) +
            (admin() ? del("deleteThread", x.userId) : "")
        )
      )
      .join("") || empty("Диалогов пока нет", "MessagesSquare")
  );
}
actions.deleteThread = async (id) => {
  if (confirm("Удалить все сообщения диалога?"))
    await mutate("conversations?userId=" + encodeURIComponent(id), null, null, "DELETE");
};
actions.deleteMessage = async (id) => {
  if (confirm("Удалить сообщение?")) {
    await api("admin/messages/" + encodeURIComponent(id), null, null, "DELETE");
    await readThread();
  }
};
modal.addEventListener("close", () => {
  thread = "";
});
async function readThread() {
  const id = thread,
    box = $(".chat");
  const { items } = await api("messages?userId=" + encodeURIComponent(id));
  if (!box || id !== thread) return;
  const html =
    items
      .map(
        (m) =>
          `<div class="bubble ${m.senderRole === "admin" ? "mine" : ""}"><div class="text">${esc(m.body)}</div><small>${date(m.createdAt)}</small>${admin() ? del("deleteMessage", m.id) : ""}</div>`
      )
      .join("") || "Диалог пуст";
  if (box.dataset.last !== JSON.stringify(items)) {
    box.dataset.last = JSON.stringify(items);
    box.innerHTML = html;
    box.scrollTop = box.scrollHeight;
  }
}
actions.thread = async (id) => {
  thread = id;
  const target = state.items?.find((x) => x.userId === id) || find(state.users || [], id);
  popup(
    target.name,
    '<div class="chat"></div>' + area("body", "Ваш ответ", "", 3000),
    async (d, f) => {
      await api("messages", { userId: id, body: d.body });
      f.reset();
      await readThread();
    },
    "Отправить"
  );
  await readThread();
};
function campaigns() {
  const blocks = state.campaigns
    .map((c) => {
      const counts = {};
      for (const j of c.logs) counts[j.state] = (counts[j.state] || 0) + 1;
      const badge = Object.keys(counts)
        .map((k) => pill(states[k] + " · " + counts[k], k === "accepted"))
        .join("");
      return `<div class="item stack">${row(info(c.subject, segments[c.segment] + " · " + date(c.createdAt)) + (counts.queued ? btn("cancelCampaign", "Остановить", "X", c.id) : ""))}${row(badge)}
  <details><summary>Журнал отправки</summary><p class="text">${esc(c.body)}</p>${c.logs.map((j) => `<div class="item"><b>${states[j.state]} · ${esc(j.id.slice(0, 8))}</b> ${esc(j.providerId)}${j.events.map((e) => `<div class="meta">${date(e.time)} · ${esc(e.message)}</div>`).join("")}</div>`).join("")}</details></div>`;
    })
    .join("");
  return stack(
    !state.enabled
      ? '<div class="hint">Почта отключена. Для отправки настройте RESEND_API_KEY и MAIL_FROM на сервере. Шаблоны можно редактировать.</div>'
      : "",
    stats(Object.entries(segments).map(([k, v]) => [v, state.segments[k], "Users"])),
    card(
      row("<h2>Шаблоны</h2>" + btn("template", "Создать шаблон", "Plus", "", "primary"), "spread title") +
        (state.templates
          .map((t) =>
            line(
              info(t.subject, t.body.slice(0, 85)) +
                edit("template", t.id) +
                del("deleteTemplate", t.id) +
                (state.enabled ? btn("send", "Запустить", "Send", t.id) : "")
            )
          )
          .join("") || empty("Создайте первый шаблон", "Mail"))
    ),
    card("<h2>Рассылки и журнал</h2>" + (blocks || empty("Рассылок ещё нет", "History")))
  );
}
actions.template = (id) => {
  const t = find(state.templates, id) || {};
  popup(
    id ? "Изменить шаблон" : "Создать шаблон",
    input("subject", "Тема", t.subject, "text", 'required maxlength="150"') +
      area("body", "Текст письма", t.body, 8000) +
      "<small>Ссылка для отписки добавляется автоматически.</small>",
    (d) => mutate("templates", { ...d, id }, state.revision)
  );
};
actions.deleteTemplate = (id) => remove("templates/" + id, state.revision, find(state.templates, id).subject);
actions.cancelCampaign = (id) => {
  if (confirm("Остановить отправку ожидающих писем?")) return mutate("campaigns/" + id + "/cancel", {});
};
actions.send = (id) => {
  const t = find(state.templates, id);
  const options = Object.fromEntries(
    Object.entries(segments).map(([k, v]) => [k, v + " · " + state.segments[k]])
  );
  popup(
    "Запуск рассылки",
    info(t.subject) +
      `<p class="text">${esc(t.body)}</p>` +
      select("segment", "Кому отправить", options, "all") +
      "<small>Количество подписчиков будет пересчитано при запуске.</small>",
    (d) => {
      if (!state.segments[d.segment]) throw Error("Сегмент пуст.");
      if (confirm("Отправить письма группе «" + options[d.segment] + "»?"))
        return mutate("campaigns", { templateId: id, segment: d.segment }, state.revision);
    },
    "Поставить в очередь"
  );
};
function settings() {
  const i = state.integrations;
  return grid(
    card(
      stack(
        "<h2>Основной сайт</h2>",
        area("notice", "Объявление над содержимым сайта", state.notice, 300),
        checkbox("acceptOrders", "Принимать заказы", state.acceptOrders),
        btn("settings", "Сохранить", "Check", "", "primary")
      )
    ),
    card(
      "<h2>Интеграции</h2>" +
        [
          ["PostgreSQL", i.postgres],
          ["ИИ для текстов", i.ai],
          ["Resend", i.mail],
        ]
          .map(([k, v]) => line(info(k) + pill(v ? "Настроено" : "Не настроено", v)))
          .join("") +
        stack(
          info("Сайт", i.site),
          info("Панель", i.panel),
          '<div class="hint">Статус отражает конфигурацию. Ключи меняются на сервере в переменных окружения. После замены перезапустите сервис.</div>',
          '<a class="btn" href="#adminSecurity">Безопасность</a>'
        )
    )
  );
}
actions.settings = () =>
  mutate(
    "settings",
    { notice: $("[name=notice]").value, acceptOrders: $("[name=acceptOrders]").checked },
    state.revision
  );
function employees() {
  const security = page === "adminSecurity";
  return stack(
    security
      ? '<div class="hint">Сессия сотрудника действует до 8 часов. Отзыв завершает все сеансы выбранного сотрудника, включая текущий.</div>'
      : row(btn("staff", "Добавить сотрудника", "Plus", "", "primary")),
    card(
      state.items
        .map((x) =>
          line(
            info(x.name, x.email) +
              pill(x.banned ? "Отключён" : roles[x.role], !x.banned) +
              (security
                ? btn("revoke", "Завершить сеансы", "LockKeyhole", x.id)
                : x.role === "admin"
                  ? ""
                  : edit("staff", x.id))
          )
        )
        .join("")
    )
  );
}
actions.staff = (id) => {
  const x = find(state.items, id) || {};
  popup(
    id ? "Доступ сотрудника" : "Новый сотрудник",
    (id
      ? info(x.name, x.email) + checkbox("banned", "Отключить доступ", x.banned)
      : input("name", "Имя", "", "text", 'required maxlength="100"') +
        input("email", "Email", "", "email", "required")) +
      select(
        "role",
        "Роль",
        { editor: "Редактор · меню и новости", operator: "Оператор · клиенты, заказы и чат" },
        x.role
      ) +
      input(
        "password",
        id ? "Новый пароль, если нужно сменить" : "Пароль от 12 символов",
        "",
        "password",
        'minlength="12" maxlength="200" autocomplete="new-password" ' + (id ? "" : "required")
      ),
    (d) => mutate("staff", { ...d, id, banned: !!d.banned }, state.revision)
  );
};
actions.revoke = async (id) => {
  if (!confirm("Завершить сеансы сотрудника?")) return;
  await api("admin/revoke", { userId: id });
  if (id === me.id) signOut("Сеансы завершены.");
  else toast("Сеансы завершены.");
};
function audit() {
  return card(
    "<h2>Последние 300 событий</h2>" +
      state.items
        .map((x) =>
          line(
            info(
              x.method + " " + x.action,
              date(x.time) +
                " · " +
                (roles[x.role] || "Без авторизации") +
                " · " +
                (x.actor || "") +
                (x.target ? " → " + x.target : "")
            ) + pill("HTTP " + x.status, x.status < 400)
          )
        )
        .join("")
  );
}
