"use strict";
const $ = (s) => document.querySelector(s),
  content = $("#content"),
  modal = $("dialog");
const categoryDragStyle = document.createElement("style");
categoryDragStyle.textContent = `
.category-draggable {
  position: relative;
  display: block;
  margin: 10px 0;
  padding: 9px 12px;
  border: 1px solid rgba(115, 99, 80, .13);
  border-radius: 14px;
  background: #fff;
  cursor: grab;
  transition: background .18s ease, border-color .18s ease, box-shadow .18s ease, opacity .18s ease, transform .18s ease;
}
.category-draggable:hover {
  background: #fffdfa;
  border-color: rgba(155,128,96,.34);
  box-shadow: 0 4px 15px rgba(49,38,25,.07);
}
.category-draggable:active { cursor: grabbing; }
.category-draggable button, .category-draggable a, .category-draggable input,
.category-draggable select, .category-draggable [role="button"] { cursor: pointer; }
.category-draggable.category-dragging {
  opacity: .28;
  border: 1px dashed rgba(155,128,96,.55);
  background: rgba(155,128,96,.06);
  box-shadow: none;
}
.category-draggable.category-drop-target {
  background: rgba(155,128,96,.07);
  border-color: rgba(155,128,96,.42);
  box-shadow: inset 0 0 0 1px rgba(155,128,96,.12);
}
.category-draggable.category-drop-before::before,
.category-draggable.category-drop-after::after {
  content: "";
  position: absolute;
  left: 10px;
  right: 10px;
  height: 4px;
  border-radius: 5px;
  background: #9b8060;
  box-shadow: 0 0 0 4px rgba(155,128,96,.13);
  pointer-events: none;
  z-index: 4;
}
.category-draggable.category-drop-before::before { top: -7px; }
.category-draggable.category-drop-after::after { bottom: -7px; }
.category-drag-preview {
  box-sizing: border-box !important;
  padding: 12px 16px !important;
  border: 1px solid rgba(155,128,96,.42) !important;
  border-radius: 15px !important;
  background: #fff !important;
  box-shadow: 0 16px 38px rgba(35,28,20,.2) !important;
  opacity: 1 !important;
  transform: rotate(1deg) scale(1.015) !important;
  cursor: grabbing !important;
}
.category-drag-preview * { pointer-events: none !important; }
`;
document.head.appendChild(categoryDragStyle);
let draggedCategoryId = null;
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
const orderGroups = {
  active: [["new", "Новые", "Новых заказов нет"], ["in_progress", "В работе", "Нет заказов в работе"], ["delivering", "В доставке", "Нет заказов в доставке"]],
  history: [["cancelled", "Отменённые", "Нет отменённых заказов"], ["returned", "Возвраты", "Возвратов нет"]],
  completed: [["completed", "Завершённые", "Нет завершённых заказов"]]
};
const boardTabs = { active: "Основное", history: "Отменена и возврат", completed: "Завершённые" };
const boardLabels = { new: "Новый", in_progress: "В работе", delivering: "В доставке", completed: "Завершён", cancelled: "Отменён", returned: "Возврат" };
const boardTotal = (counts, key) => orderGroups[key].reduce((n, [status]) => n + counts[status], 0);
function orderSummary(order) {
  const receive = order.deliveryType === "pickup" ? "Самовывоз" : "Доставка";
  const payment = order.paymentMethod === "cash" ? "Наличными" :
    order.paymentMethod === "card" ? "Картой" : order.paymentType;
  return [receive, payment].filter(Boolean).join(" · ");
}
function orderStatuses(order) {
  if (order.deliveryType !== "pickup") return boardLabels;
  const { delivering, ...pickupStatuses } = boardLabels;
  return pickupStatuses;
}
function orderBoard(data, view, limit, esc, panel, archive) {
  const { counts, orders } = data;
  const tabs = (archive ? ["active", "history", "completed"] : ["active", "history"]).map(key =>
    `<button type="button" data-view="${key}" aria-pressed="${key === view}">${boardTabs[key]}<span>${boardTotal(counts, key)}</span></button>`
  ).join("");
  const card = (o) => {
    const number = esc(String(o.id).slice(0, 8));
    const time = new Date(o.createdAt);
    const stamp = Number.isNaN(time.getTime()) ? "—" : time.toLocaleString("ru-RU", {
      day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit"
    });
    const details = panel
      ? `<button type="button" data-action="order" data-id="${esc(o.id)}" aria-label="Открыть заказ № ${number}">Подробнее</button>`
      : `<details><summary>Подробнее</summary><div>${esc(o.userEmail)}<br>${esc(o.pickupAddress || o.address || "Адрес не указан")}<br>${esc(o.comment)}${o.redeemedPoints ? "<br>Списано баллов " + esc(o.redeemedPoints) : ""}</div></details>`;
    return `<article class="ob-ticket" data-order="${esc(o.id)}">
      <div class="ob-line"><strong>№ ${number}</strong><time>${esc(stamp)}</time></div>
      <div class="ob-guest">${esc(o.userName || "Гость")}</div>
      ${o.phone ? `<div class="ob-phone">${esc(o.phone)}</div>` : ""}
      <div><strong>${esc(orderSummary(o))}</strong></div>
      <div class="ob-items">${esc(o.items || "Состав не указан")}</div>
      <div class="ob-line ob-value"><strong>${esc(rub(o.payable ?? o.total ?? 0))}</strong>${panel ? details : ""}</div>
      ${panel ? "" : details}
      <label class="ob-status"><span>Статус</span>
      <select aria-label="Статус заказа № ${number}" data-current="${o.status}">
        ${Object.entries(orderStatuses(o)).map(([key, name]) =>
          `<option value="${key}"${key === o.status ? " selected" : ""}>${name}</option>`).join("")}
      </select></label>
    </article>`;
  };
  const columns = orderGroups[view].map(([key, title, empty]) => {
    const list = orders.filter(o => o.status === key);
    const count = counts[key];
    return `<section class="ob-lane" data-group="${key}" aria-label="${title}">
      <div class="ob-title"><h2>${title}</h2><b>${count}</b></div>
      ${list.length ? list.map(card).join("") : `<div class="ob-empty">${empty}</div>`}
      ${count > list.length ? `<button type="button" data-more="${limit + 50}">Показать ещё · ${count - list.length}</button>` : ""}
    </section>`;
  }).join("");
  return `<div class="ob">
    <div class="ob-head"><div class="ob-tabs" role="group" aria-label="Группы заказов">${tabs}</div>
    ${archive ? "" : '<a href="#adminOperations">Все заказы →</a>'}</div>
    <div class="ob-alert" role="alert" hidden></div>
    <div class="ob-grid ob-${view}">${columns}</div>
  </div>`;
}
function boardChange(select) {
  const status = select.value;
  const expectedStatus = select.dataset.current;
  const orderId = select.closest("[data-order]").dataset.order;
  select.value = expectedStatus;
  select.blur();
  if (status === expectedStatus) return;
  if (["completed", "cancelled", "returned"].includes(status) &&
      !confirm(`Изменить статус заказа № ${orderId.slice(0,8)} на «${boardLabels[status]}»?`)) return;
  return { orderId, status, expectedStatus };
}

const statuses = boardLabels;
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
  ["adminOrders", "Заказы", "ClipboardList", "operator"],
  ["adminBookings", "Бронирование", "CalendarDays", "admin", "Работа с гостями"],
  ["support", "Сообщения", "MessagesSquare", "operator"],
  ["adminProducts", "Товары и услуги", "UtensilsCrossed", "editor", "Контент"],
  ["adminNews", "Новости", "Newspaper", "editor"],
  ["adminCertificates", "Сертификаты", "Ticket", "*"],
  ["adminRewards", "Баллы и кешбек", "Banknote", "admin"],
  ["adminAI", "Макошь ИИ", "Sparkles", "editor"],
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
  busy = false,
  period = "month",
  profileId = "",
  orderId = "",
  userTurnoverPeriod = "month",
  ordersTab = "work",
  newsTab = "published",
  clientTab = "info",
  clientAction = "",
  clientMessages = [],
  clientMessagesUserId = "";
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
    // Вход не должен оставлять кнопку заблокированной при недоступном API.
    signal: AbortSignal.timeout(path === "login" ? 15000 : 100000),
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
  if (!value) return "";
  try {
    const u = new URL(value, API);
    if (u.protocol === "data:" || u.origin === API) return esc(u.href);
    if (["http:", "https:"].includes(u.protocol)) return esc(API + "/api/news-image?url=" + encodeURIComponent(u.href));
    return "";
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
  if (route === "settings") {
    const stamp = String(Date.now());
    try { localStorage.setItem("makosh:cms-updated", stamp); } catch {}
    if ("BroadcastChannel" in window) {
      const channel = new BroadcastChannel("makosh-cms");
      channel.postMessage({ type: "updated", stamp });
      channel.close();
    }
  }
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
  orderTab: (id) => {
    ordersTab = id === "archive" ? "archive" : "work";
    paint();
  },
  newsTab: (id) => {
    newsTab = id === "drafts" ? "drafts" : "published";
    term = "";
    filter = "";
    paint();
  },
  orderSettings: async () => {
    const config = await get("settings");
    const hours = config.workingHours || { alwaysOpen: true, days: Array.from({ length: 7 }, () => ({ enabled: true, open: "10:00", close: "22:00" })) };
    const colors = config.statusColors || {};
    const days = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"];
    const dayRows = days.map((name, index) => {
      const day = hours.days?.[index] || { enabled: true, open: "10:00", close: "22:00" };
      return `<div class="working-day-row"><label class="check"><input type="checkbox" name="day-${index}-enabled" ${day.enabled !== false ? "checked" : ""}>${name}</label><input type="time" name="day-${index}-open" value="${esc(day.open)}" aria-label="${name}: открытие"><span>—</span><input type="time" name="day-${index}-close" value="${esc(day.close)}" aria-label="${name}: закрытие"></div>`;
    }).join("");
    const body = `<div class="order-settings-tabs"><button type="button" class="selected" data-order-settings-tab="main">Основные</button><button type="button" data-order-settings-tab="hours">Время работы</button></div><section class="order-settings-form" data-order-settings-panel="main"><h3>Основные</h3>${checkbox("acceptOrders", "Принимать заказы", config.acceptOrders)}<p class="hint">Звук новых заказов меняется по кнопке «Звук вкл.» в верхней панели.</p><div class="settings-status-list"><h4>Статусы заказов</h4><p class="hint">Статусы видны клиенту в личном кабинете.</p><div class="settings-status-row"><span>В работе</span><input type="color" name="inProgressBackground" value="${esc(colors.in_progress?.background || "#e8def8")}"><input type="color" name="inProgressColor" value="${esc(colors.in_progress?.color || "#67459a")}"></div><div class="settings-status-row"><span>В доставке</span><input type="color" name="deliveringBackground" value="${esc(colors.delivering?.background || "#d8edf0")}"><input type="color" name="deliveringColor" value="${esc(colors.delivering?.color || "#246978")}"></div></div></section><section data-order-settings-panel="hours" hidden><h3>Время работы</h3>${checkbox("alwaysOpen", "Круглосуточно", hours.alwaysOpen)}<div class="working-days">${dayRows}</div><p class="hint">В нерабочее время оформление заказа будет закрыто. Модуль заказов останется включённым.</p></section>`;
    popup("Настройки заказов", body, async (data, form) => {
      const nextHours = { alwaysOpen: form.elements.alwaysOpen.checked, days: days.map((_, index) => ({ enabled: form.elements[`day-${index}-enabled`].checked, open: form.elements[`day-${index}-open`].value, close: form.elements[`day-${index}-close`].value })) };
      await mutate("settings", { notice: config.notice || "", acceptOrders: form.elements.acceptOrders.checked, orderSound: config.orderSound || "classic", statusColors: { in_progress: { background: form.elements.inProgressBackground.value, color: form.elements.inProgressColor.value }, delivering: { background: form.elements.deliveringBackground.value, color: form.elements.deliveringColor.value } }, workingHours: nextHours, content: config.content || {} }, config.revision);
    }, "Сохранить");
    modal.querySelectorAll("[data-order-settings-tab]").forEach((button) => button.onclick = () => {
      modal.querySelectorAll("[data-order-settings-tab]").forEach((item) => item.classList.toggle("selected", item === button));
      modal.querySelectorAll("[data-order-settings-panel]").forEach((panel) => panel.hidden = panel.dataset.orderSettingsPanel !== button.dataset.orderSettingsTab);
    });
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
function makeOrderTone(rate, style = "classic") {
  const patterns = { classic: [[0, 987.77, .135], [.205, 987.77, .135], [.425, 1318.51, .28]], chime: [[0, 659.25, .22], [.26, 987.77, .34], [.64, 1318.51, .48]], alert: [[0, 740, .18], [.22, 740, .18], [.44, 740, .18], [.66, 1046.5, .28]] };
  const notes = patterns[style] || patterns.classic;
  const length = Math.max(1.08, ...notes.map(([at, , duration]) => at + duration + .24));
  const pcm = new Float32Array(Math.round(rate * length));
  for (const [at, hz, duration] of notes) for (let i = 0; i < (duration + .24) * rate; i++) { const index = Math.round(at * rate) + i; if (index >= pcm.length) break; const t = i / rate, phase = 2 * Math.PI * hz * t; const envelope = Math.min(1, t / .006) * (.71 + .29 * Math.exp(-t * 35)) * Math.exp(-Math.max(0, t - duration) * 32); pcm[index] += envelope * (.55 * Math.sin(phase) + .13 * Math.sin(phase * 2) + .07 * Math.sin(phase * 3) + .08 * Math.sin(phase * .5)); }
  return pcm;
}

function normalizeOrderData(raw) {
  const source = raw && typeof raw === "object" && raw.data && typeof raw.data === "object" ? raw.data : raw;
  const payload = Array.isArray(source) ? { orders: source } : source && typeof source === "object" ? source : {};
  const list = Array.isArray(payload.orders) ? payload.orders : Array.isArray(payload.items) ? payload.items : [];
  const normalizeStatus = (status) => {
    if (status === "pending") return "new";
    if (status === "confirmed") return "in_progress";
    return status || "new";
  };
  const orders = list.map((order) => ({
    ...order,
    id: String(order.id || order.orderId || ""),
    status: normalizeStatus(order.status),
    items: order.items || order.itemsLabel || "Состав заказа не указан",
  }));
  const counts = { new: 0, in_progress: 0, delivering: 0, completed: 0, cancelled: 0, returned: 0 };
  let turnover = 0;
  let returnedSum = 0;
  for (const order of orders) {
    if (Object.hasOwn(counts, order.status)) counts[order.status] += 1;
    const amount = Number(order.payable ?? order.total) || 0;
    if (order.status === "returned") returnedSum += amount;
    else if (order.status !== "cancelled") turnover += amount;
  }
  const site = {
    orderCount: Number(payload.site?.orderCount) || orders.length,
    turnover: Number(payload.site?.turnover) || turnover,
    returns: Number(payload.site?.returns) || counts.returned,
    returnedSum: Number(payload.site?.returnedSum) || returnedSum,
    ...(payload.site || {}),
  };
  return {
    ...payload,
    orders,
    counts: { ...counts, ...(payload.counts || {}) },
    site,
    statusSummary: payload.statusSummary || {},
  };
}

function createOrderBell(read, message, refresh) {
  const key = "makosh:order-audio:v1";
  const soundKey = "makosh:order-sound:v1";
  const customKey = "makosh:order-custom-audio:v1";
  const customNameKey = "makosh:order-custom-audio-name:v1";
  // Новый файл хранится в IndexedDB. Ранее загруженные data: читаем из localStorage.
  const versionKey = "makosh:order-custom-version";
  const presets = ["classic", "chime", "alert"];
  let context, source, customBuffer, customName = "", selected = "", muted = false;
  let previous, previousLatest, timer, ringTimer, generation = 0, loading = 0;
  let active = false, offline = false, ringingId = null, defaultSound = "classic";
  const toneBuffers = new Map();
  const controls = document.createElement("div");
  controls.className = "order-bell";
  controls.innerHTML = `<button type="button" class="bell-switch" aria-haspopup="dialog"></button><button type="button" class="bell-test">Проверить</button><div class="order-sound-popover" hidden role="dialog" aria-label="Настройка звука"><div class="order-sound-popover-head"><strong>Звук новых заказов</strong><button type="button" class="order-sound-close" aria-label="Закрыть">×</button></div><label class="order-sound-enabled"><input type="checkbox" class="order-sound-enabled-input">Звук включён</label><label>Сигнал<select class="order-sound-select"><option value="classic">Классический</option><option value="chime">Колокольчик</option><option value="alert">Тревожный сигнал</option><option value="custom">Мой звук</option></select></label><label class="order-sound-file-label">Добавить свой звук<input type="file" class="order-sound-file" accept="audio/*"><small class="order-sound-file-name"></small></label><div class="order-sound-popover-actions"><button type="button" class="order-sound-preview">Прослушать</button><button type="button" class="order-sound-remove" hidden>Удалить мой звук</button></div></div>`;
  const toggle = controls.querySelector(".bell-switch");
  const test = controls.querySelector(".bell-test");
  const popover = controls.querySelector(".order-sound-popover");
  const closeButton = controls.querySelector(".order-sound-close");
  const enabledInput = controls.querySelector(".order-sound-enabled-input");
  const soundSelect = controls.querySelector(".order-sound-select");
  const fileInput = controls.querySelector(".order-sound-file");
  const fileName = controls.querySelector(".order-sound-file-name");
  const previewButton = controls.querySelector(".order-sound-preview");
  const removeButton = controls.querySelector(".order-sound-remove");
  function get(key) {
    try { return localStorage.getItem(key) || ""; } catch { return ""; }
  }
  function put(key, value) {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      return true;
    } catch { return false; }
  }
  function audioStore(file) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open("makosh-order-sound", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("sounds");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        try {
          const transaction = db.transaction("sounds", file === undefined ? "readonly" : "readwrite");
          const store = transaction.objectStore("sounds");
          const request = file === undefined ? store.get("custom")
            : file === null ? store.delete("custom") : store.put(file, "custom");
          transaction.oncomplete = () => resolve(request.result);
          transaction.onabort = () => reject(transaction.error);
        } catch (error) { reject(error); }
        finally { db.close(); }
      };
    });
  }
  function current() {
    if (selected === "custom" && customBuffer) return "custom";
    return presets.includes(selected) ? selected : defaultSound;
  }
  function draw() {
    const ready = context?.state === "running";
    toggle.textContent = offline ? "Нет связи" : muted ? "Звук выкл." : ready ? "Звук вкл." : "Включить звук";
    toggle.setAttribute("aria-pressed", String(!muted && ready));
    toggle.title = "Открыть настройку звука новых заказов";
    test.title = "Прослушать сигнал нового заказа";
    soundSelect.value = current();
    enabledInput.checked = !muted;
    fileName.textContent = customName;
    removeButton.hidden = !customName;
  }
  function prepare() {
    try {
      if (!context || context.state === "closed") {
        const Audio = window.AudioContext || window.webkitAudioContext;
        context = new Audio();
        context.onstatechange = draw;
        toneBuffers.clear();
      }
      if (context.state !== "running") context.resume().then(draw, draw);
    } catch { context = null; }
    draw();
    return context;
  }
  function stopSource() {
    if (!source) return;
    source.stop();
    source.disconnect();
    source = null;
  }
  function play(preview = false) {
    if (!context || context.state !== "running") return false;
    try {
      const sound = current();
      if (sound === "custom" && source && !preview) return true;
      if (sound !== "custom" && !toneBuffers.has(sound)) {
        const samples = makeOrderTone(context.sampleRate, sound);
        const tone = context.createBuffer(1, samples.length, context.sampleRate);
        tone.copyToChannel(samples, 0);
        toneBuffers.set(sound, tone);
      }
      stopSource();
      const node = context.createBufferSource();
      node.buffer = sound === "custom" ? customBuffer : toneBuffers.get(sound);
      node.connect(context.destination);
      node.onended = () => {
        node.disconnect();
        if (source === node) source = null;
      };
      node.start();
      source = node;
      return true;
    } catch { return false; }
  }
  function stopRinging() {
    ringingId = null;
    clearInterval(ringTimer);
    ringTimer = null;
    stopSource();
  }
  function startRinging(id) {
    if (!id || muted || !active) return;
    ringingId = String(id);
    clearInterval(ringTimer);
    const ring = () => {
      if (active && !muted && ringingId) play();
    };
    ring();
    ringTimer = setInterval(ring, 1600);
  }
  function selectSound(value) {
    selected = value;
    stopSource();
    if (!put(soundKey, selected)) message("Выбранный звук будет действовать до закрытия страницы.");
    draw();
  }
  function readPreferences() {
    muted = get(key) === "off";
    selected = get(soundKey);
    if (muted) stopRinging();
    else stopSource();
    draw();
  }
  async function restore() {
    const version = ++loading;
    if (!context) return;
    try {
      const file = await audioStore().catch(() => null);
      const old = !file && get(customKey);
      if (!file && !old) {
        if (loading === version) {
          customBuffer = null;
          customName = "";
          draw();
        }
        return;
      }
      const bytes = file ? await file.arrayBuffer()
        : Uint8Array.from(atob(old.slice(old.indexOf(",") + 1)), char => char.charCodeAt(0)).buffer;
      const decoded = await context.decodeAudioData(bytes);
      if (version !== loading) return;
      customBuffer = decoded;
      customName = file?.name || get(customNameKey) || "Мой звук";
      if (!selected) selected = "custom";
      draw();
    } catch {
      if (version !== loading) return;
      customName = "";
      customBuffer = null;
      draw();
      message("Не удалось открыть сохранённый звук. Выберите аудиофайл заново.");
    }
  }
  function prime() {
    readPreferences();
    prepare();
    restore();
  }
  async function preview() {
    const ctx = prepare();
    if (ctx && ctx.state !== "running") {
      // Не оставляем интерфейс в ожидании, если браузер запретил автозапуск.
      await Promise.race([ctx.resume().catch(() => {}), new Promise(done => setTimeout(done, 800))]);
    }
    if (active && !play(true)) message("Разрешите звук для сайта и нажмите «Прослушать».");
  }
  function openMenu() { popover.hidden = false; draw(); }
  function closeMenu() { popover.hidden = true; }
  toggle.onclick = (event) => {
    event.stopPropagation();
    prepare();
    popover.hidden ? openMenu() : closeMenu();
  };
  closeButton.onclick = closeMenu;
  enabledInput.onchange = () => {
    muted = !enabledInput.checked;
    put(key, muted ? "off" : "on");
    if (muted) stopRinging();
    else prepare();
    draw();
  };
  soundSelect.onchange = () => {
    if (soundSelect.value === "custom" && !customBuffer) {
      draw();
      message("Сначала добавьте свой аудиофайл.");
      return;
    }
    selectSound(soundSelect.value);
  };
  function busy(value) {
    fileInput.disabled = removeButton.disabled = soundSelect.disabled = value;
    previewButton.disabled = test.disabled = value;
  }
  fileInput.onchange = async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    const ctx = prepare();
    if (!ctx) return message("Браузер не поддерживает воспроизведение звука.");
    const version = ++loading;
    busy(true);
    fileName.textContent = "Проверяем аудиофайл…";
    try {
      const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
      if (version !== loading || !active) return;
      if (!decoded.length) throw Error();
      const saved = await audioStore(file).then(() => true, () => false);
      if (version !== loading || !active) return;
      customBuffer = decoded;
      customName = file.name;
      if (saved) {
        put(customKey, null);
        put(customNameKey, null);
        selectSound("custom");
        put(versionKey, String(Date.now()));
      } else {
        selected = "custom";
        stopSource();
      }
      if (!saved) message("Файл не сохранился в браузере. Звук доступен до перезагрузки.");
      else message(muted ? "Свой звук добавлен. Уведомления выключены." : "Свой звук добавлен");
      await preview();
    } catch {
      message("Не удалось прочитать звук. Попробуйте файл MP3 или WAV.");
    } finally {
      busy(false);
      draw();
    }
  };
  previewButton.onclick = test.onclick = preview;
  removeButton.onclick = async () => {
    ++loading;
    stopSource();
    busy(true);
    try {
      await audioStore(null);
      put(customKey, null);
      put(customNameKey, null);
      customBuffer = null;
      customName = "";
      selectSound("classic");
      put(versionKey, String(Date.now()));
      message("Свой звук удалён");
    } catch { message("Не удалось удалить файл из хранилища браузера."); }
    finally { busy(false); draw(); }
  };
  function unlock(e) {
    if (active && !muted && context?.state !== "running") prepare();
    if (!controls.contains(e.target) || e.key === "Escape") closeMenu();
  }
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
  window.addEventListener("storage", (e) => {
    if (!active) return;
    if ([key, soundKey].includes(e.key)) readPreferences();
    if ([customKey, versionKey].includes(e.key)) restore();
  });
  function acknowledge(id) { if (!id || !ringingId || String(id) === String(ringingId)) stopRinging(); }
  async function check(version) {
    if (!active || version !== generation) return;
    try {
      const { total, latest, orderSound } = await read();
      if (presets.includes(orderSound)) defaultSound = orderSound;
      if (!active || version !== generation) return;
      if (!Number.isSafeInteger(total) || total < 0) throw Error();
      const delta = previous == null ? 0 : total - previous;
      const latestChanged = previousLatest != null && latest != null && latest !== previousLatest;
      previous = total; previousLatest = latest; offline = false;
      if (delta > 0 || latestChanged) {
        const label = delta === 1 ? "Новый заказ № " + String(latest).slice(0, 8) : "Новых заказов — " + delta;
        if (latest != null) startRinging(latest);
        message(label + (!muted && context?.state !== "running" ? " · Нажмите «Звук вкл.»" : ""));
        refresh();
      }
    } catch { if (!active || version !== generation) return; offline = true; }
    draw();
    timer = setTimeout(() => check(version), offline ? 8000 : 3000);
  }
  function stop() { generation++; loading++; active = false; previous = undefined; previousLatest = undefined; clearTimeout(timer); stopRinging(); closeMenu(); controls.remove(); }
  function start(container) { container.append(controls); if (active) return; active = true; offline = false; draw(); check(++generation); }
  return { start, stop, prime, acknowledge };
}


const orderBell = createOrderBell(
  async () => {
    let raw;
    try {
      raw = await get("orders?watch=1");
    } catch {
      // Older deployments may not have the lightweight watch endpoint yet.
      raw = await get("orders?period=" + encodeURIComponent(period));
    }
    if (Number.isSafeInteger(raw?.total)) return raw;
    const normalized = normalizeOrderData(raw);
    return { total: normalized.orders.length, latest: normalized.orders[0]?.id || null, orderSound: raw?.orderSound };
  },
  toast,
  () => {
    if (!busy && !modal.open && !pauseRefresh() && ["adminDashboard", "adminOrders", "adminOperations"].includes(page)) load(true);
  }
);
function signOut(message = "") {
  orderBell.stop();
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
let loginBusy = false;
$("#auth").onsubmit = async (e) => {
  e.preventDefault();
  if (loginBusy) return;
  const form = e.target,
    b = form.querySelector("button"),
    { login, password } = Object.fromEntries(new FormData(form));
  loginBusy = true;
  b.disabled = true;
  b.textContent = "Вход…";
  b.setAttribute("aria-busy", "true");
  $("#authError").textContent = "";
  try {
    orderBell.prime();
    const result = await api("login", {
      [login.includes("@") ? "email" : "phone"]: login,
      password,
      staff: true,
    });
    token = result.token;
    me = result.user;
    if (admin() || me.role === "operator") orderBell.start($(".heading"));
    form.reset();
    $("#identity").innerHTML =
      `<span class="avatar">${esc(me.name[0])}</span><div>${esc(me.name)}<br><small>${roles[me.role]}</small></div>`;
    $("#shell").hidden = false;
    $("#login").hidden = true;
    route();
  } catch (e) {
    $("#authError").textContent = e.message;
  } finally {
    loginBusy = false;
    b.disabled = false;
    b.textContent = "Войти";
    b.removeAttribute("aria-busy");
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
  boardView = "active";
  boardLimit = 50;
  ordersTab = "work";
  clientTab = "info";
  clientAction = "";
  const hash = location.hash.slice(1);
  profileId = hash.startsWith("adminUser/") ? decodeURIComponent(hash.slice("adminUser/".length)) : "";
  orderId = hash.startsWith("adminOrder/") ? decodeURIComponent(hash.slice("adminOrder/".length)) : "";
  if (!profileId) userTurnoverPeriod = "month";
  const current = orderId
    ? ["adminOrder", "Заказ", "ClipboardList", "operator"]
    : profileId
      ? ["adminUser", "Профиль клиента", "UserRound", "operator"]
      : pages.find((p) => p[0] === hash && allowed(p)) || pages[0];
  page = current[0];
  document.title = current[1] + " · Макошь";
  $(".heading h1").textContent = current[1];
  $("nav").innerHTML = pages
    .map(
      (p) =>
        (p[4] ? `<small>${p[4]}</small>` : "") +
        (allowed(p)
          ? `<a href="#${p[0]}" class="${page === p[0] ? "active" : ""}">${icon(p[2])}${p[1]}</a>`
          : "")
    )
    .join("");
  window.scrollTo(0, 0);
  load();
}
const endpoints = {
  adminOrders: "orders",
  adminBookings: "bookings",
  adminStatistics: "orders",
  adminOperations: "orders",
  adminCertificates: "certificates",
  adminRewards: "reward-rates",
  adminAI: "birthday-settings",
  adminProducts: "menu",
  adminNews: "news",
  adminClients: "users",
  adminSettings: "settings",
  adminEmployees: "staff",
  adminSecurity: "staff",
  support: "conversations",
};
function pauseRefresh() {
  const focus = document.activeElement;
  return content.contains(focus) && (page !== "adminDashboard" || focus.matches("select"));
}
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
      if (me.role === "editor") next.news = await get("news");
      else {
        const [orders, users] = await Promise.all([
          get("orders?board=" + boardView + "&limit=" + boardLimit + "&period=" + encodeURIComponent(period)), get("users")
        ]);
        next = { orders: normalizeOrderData(orders), users };
      }
    } else if (page === "adminUser") next = await get("users/" + encodeURIComponent(profileId));
    else if (page === "adminOrder") next = { order: await get("orders/" + encodeURIComponent(orderId)) };
    else if (endpoints[page]) {
      const route = page === "adminOrders"
        ? endpoints[page] + "?board=" + encodeURIComponent(boardView) + "&limit=" + boardLimit + "&period=all"
        : page === "adminOperations"
          ? endpoints[page] + "?period=all"
          : page === "adminStatistics"
            ? endpoints[page] + "?period=" + encodeURIComponent(period)
            : endpoints[page];
      const response = await get(route);
      next = ["adminOrders", "adminOperations"].includes(page)
        ? { orders: normalizeOrderData(response) }
        : response;
    }
    if (serial !== epoch || (silent && (modal.open || pauseRefresh()))) return;
    const changed = JSON.stringify(next) !== JSON.stringify(state);
    state = next;
    if (changed || !silent) paint();
    const warning = content.querySelector(".ob-alert");
    if (warning) warning.hidden = true;
    $("#sync").textContent = "Обновлено в " + new Date().toLocaleTimeString("ru-RU");
  } catch (e) {
    if (serial !== epoch) return;
    if (silent) {
      $("#sync").textContent = "Не удалось обновить";
      if (page === "adminDashboard") boardError(e.message);
    }
    else content.innerHTML = card(empty(e.message, "CircleAlert") + btn("reload", "Повторить", "RefreshCw"));
  } finally {
    if (serial === epoch) busy = false;
  }
}
actions.reload = $("#reload").onclick = () => { if (!boardSaving) load(); };
window.onhashchange = route;
setInterval(() => {
  if (!token || document.hidden || busy) return;
  if (thread && modal.open) { readThread().catch(error); return; }
  if (clientTab === "messages" && page.startsWith("admin")) { loadClientMessages().catch(error); return; }
  if (modal.open) {
    if (thread) readThread().catch(error);
    else api("me").catch(error);
    return;
  }
  if (
    ["adminSettings", "adminSecurity", "adminEmployees", "adminAI", "adminRewards"].includes(page) ||
    pauseRefresh()
  )
    api("me").catch(error);
  else load(true);
}, 10000);
function paint() {
  const renderer = {
    adminDashboard: dashboard,
    adminUser: userProfile,
    adminOrder: adminOrderPage,
    adminStatistics: statistics,
    adminOrders: orders,
    adminBookings: bookings,
    adminProducts: products,
    adminNews: news,
    adminClients: clients,
    adminAI: makoshAI,
    support: messages,
    adminOperations: operations,
    adminSettings: settings,
    adminEmployees: employees,
    adminSecurity: employees,
    adminCertificates: certificates,
    adminRewards: () => '<div id="rewardSettings"></div>',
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
  if (page === "adminCertificates") wireCertificates();
  if (page === "adminRewards") mountAdminFeature("rewards.js", "MakoshRewards", "#rewardSettings", (module, root) =>
    module.mount(root, (body, rev) => api("admin/reward-rates", body, rev), state));
  if (page === "adminAI") mountAdminFeature("greetings.js", "mountGreetings", "#greetingStudio", (module, root) =>
    module(root, (path, body, rev) => api("admin/" + path, body, rev), state, admin()));
}

// Дополнительные модули админки загружаются отдельно. Не вызываем их API,
// пока скрипт действительно не загрузился и не создал ожидаемый глобальный объект.
const adminFeatureLoads = new Map();
function mountAdminFeature(file, globalName, selector, mount) {
  const root = $(selector);
  if (!root) return;
  const ready = () => {
    const feature = window[globalName];
    if (!feature || (globalName === "MakoshRewards" && typeof feature.mount !== "function") ||
        (globalName === "mountGreetings" && typeof feature !== "function")) {
      throw new Error("Модуль " + file + " загружен, но не предоставил " + globalName + ".");
    }
    // Пользователь мог успеть перейти в другой раздел, пока загружался скрипт.
    if (!root.isConnected) return;
    mount(feature, root);
  };
  if (window[globalName]) {
    try { ready(); } catch (error) { showAdminFeatureError(root, error); }
    return;
  }
  let task = adminFeatureLoads.get(file);
  if (!task) {
    task = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/" + file;
      script.async = true;
      script.onload = resolve;
      script.onerror = () => reject(new Error("Не удалось загрузить /" + file + ". Проверьте, что файл есть в сборке админ-панели."));
      document.head.appendChild(script);
    });
    adminFeatureLoads.set(file, task);
  }
  task.then(ready).catch(error => showAdminFeatureError(root, error));
}
function showAdminFeatureError(root, error) {
  if (!root || !root.isConnected) return;
  root.innerHTML = `<div class="card" role="alert"><strong>Не удалось открыть раздел</strong><p>${esc(error?.message || "Неизвестная ошибка загрузки модуля.")}</p><button type="button" class="btn" onclick="location.reload()">Повторить</button></div>`;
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
let boardView = "active", boardLimit = 50, boardSaving = false;
function dashboard() {
  const data = state.orders || {};
  const users = (state.users?.users || []).filter((item) => item.role === "user");
  const turnover = Number(data.site?.turnover) || 0;
  const ordersCount = Number(data.site?.orderCount) || 0;
  const returns = Number(data.site?.returns) || 0;
  const periodLabels = { day: "День", week: "Неделя", month: "Месяц", halfyear: "Полгода", year: "Год" };
  const selectedPeriod = periodLabels[period] ? period : "month";
  const periodStart = new Date();
  if (selectedPeriod === "day") periodStart.setHours(0, 0, 0, 0);
  else if (selectedPeriod === "week") {
    periodStart.setHours(0, 0, 0, 0);
    const weekday = periodStart.getDay() || 7;
    periodStart.setDate(periodStart.getDate() - weekday + 1);
  } else if (selectedPeriod === "month") periodStart.setDate(1), periodStart.setHours(0, 0, 0, 0);
  else if (selectedPeriod === "halfyear") {
    periodStart.setHours(0, 0, 0, 0);
    periodStart.setDate(1);
    periodStart.setMonth(periodStart.getMonth() - 5);
  } else {
    periodStart.setMonth(0, 1);
    periodStart.setHours(0, 0, 0, 0);
  }
  const newUsers = users.filter((item) => {
    const created = new Date(item.createdAt || 0);
    return Number.isFinite(created.getTime()) && created >= periodStart;
  }).length;
  const clients = Number(data.site?.clients) || new Set((data.orders || []).map((order) => order.userId || order.userEmail).filter(Boolean)).size;
  const metric = (label, value) => `<div class="home-metric"><span>${esc(label)}</span><b>${esc(value)}</b></div>`;
  const statBlock = (iconName, title, body, extra = "") =>
    `<article class="home-stat-block"><div class="home-stat-heading">${icon(iconName)}<span>${esc(title)}</span>${extra}</div>${body}</article>`;
  const periodTabs = `<div class="dashboard-period-tabs" role="tablist" aria-label="Период дашборда">${Object.entries(periodLabels).map(([key, label]) => `<button type="button" class="${key === selectedPeriod ? "selected" : ""}" data-action="dashboardPeriod" data-id="${key}" role="tab" aria-selected="${key === selectedPeriod}">${label}</button>`).join("")}</div>`;
  return `<section class="home-dashboard home-dashboard-only">
      <div class="home-section-heading dashboard-heading"><h2>Статистика</h2><span>За ${esc(periodLabels[selectedPeriod].toLowerCase())}</span></div>
      ${periodTabs}
      <div class="home-statistics">
        ${statBlock("Banknote", "Финансы", metric("Оборот", rub(turnover)) + metric("Доход", rub(turnover)) + metric("Скидки", rub(0) + " (0%)"))}
        ${statBlock("Users", "Покупатели", metric("Всего за период", clients) + metric("Новые", newUsers) + metric("Всего на сайте", users.length), '<button class="home-chevron" type="button" aria-label="Открыть покупателей">›</button>')}
        ${statBlock("RefreshCw", "Операции", metric("Покупки", data.site?.purchases || 0) + metric("Заказы", ordersCount) + metric("Возвраты", returns), '<button class="home-chevron" type="button" aria-label="Открыть операции">›</button>')}
        ${statBlock("UserRound", "Клиенты", metric("Заказавших", clients), '<button class="home-chevron" type="button" aria-label="Открыть клиентов">›</button>')}
      </div>
      ${orderTable(data, "Заказы за выбранный период")}
  </section>`;
}
function quickAccess() {
  const links = ["adminNews", "adminOrders", "support"]
    .map((key) => pages.find((p) => p[0] === key))
    .filter(allowed);
  return card("<h2>Быстрый доступ</h2>" + row(links.map(([k, label, i]) =>
    `<a class="btn" href="#${k}">${icon(i)}${label}</a>`).join("")));
}
function orderStatusShortcuts(data) {
  const counts = data?.counts || {};
  const items = [
    ["active", "Новые", Number(counts.new) || 0, "new"],
    ["active", "В работе", Number(counts.in_progress) || 0, "in_progress"],
    ["active", "В доставке", Number(counts.delivering) || 0, "delivering"],
    ["history", "Отмененные и возврат", (Number(counts.cancelled) || 0) + (Number(counts.returned) || 0), "history"],
  ];
  return `<div class="order-status-shortcuts" aria-label="Разделы заказов">${items.map(([view, title, count, group]) =>
    `<button type="button" class="order-status-shortcut order-status-${group}" data-view="${view}" data-order-group="${group}"><span>${esc(title)}</span><b>${count}</b></button>`).join("")}</div>`;
}
function orderTable(data, title = "Таблица заказов") {
  const orders = Array.isArray(data?.orders) ? data.orders : [];
  const rows = orders.map((o) => {
    const status = statuses[o.status] || o.status || "Новый";
    return `<tr class="item" data-filter="${esc(o.status || "new")}">
      <td><strong>№ ${esc(String(o.id).slice(0, 8))}</strong><div class="meta">${esc(date(o.createdAt))}</div></td>
      <td><strong>${esc(o.userName || "Гость")}</strong><div class="meta">${esc(o.phone || o.userEmail || "")}</div></td>
      <td class="orders-table-items">${esc(o.items || "Состав заказа не указан")}<div class="meta">${esc(orderSummary(o))}</div></td>
      <td><strong>${esc(rub(o.payable ?? o.total ?? 0))}</strong></td>
      <td>${pill(status, !["returned", "cancelled"].includes(o.status))}</td>
      <td>${o.userId ? btn("client", "Профиль клиента", "UserRound", o.userId) : ""}${btn("order", "Открыть", "ChevronRight", o.id)}</td>
    </tr>`;
  }).join("");
  return card(`<div class="orders-table-heading"><h2>${esc(title)}</h2><span class="meta">${orders.length} записей</span></div>
    <div class="orders-table-scroll"><table class="orders-table"><thead><tr><th>Заказ</th><th>Клиент</th><th>Состав</th><th>Сумма</th><th>Статус</th><th></th></tr></thead>
    <tbody>${rows || `<tr><td colspan="6">${empty("Заказов пока нет", "ClipboardList")}</td></tr>`}</tbody></table>${rows ? noMatch : ""}</div>`);
}
const certificateTypes = {
  purchase_sum: "Сумма покупок",
  orders_count: "Количество заказов",
  points: "Баллы",
};
const certificateOperators = {
  gte: "больше или равно",
  gt: "больше",
  lte: "меньше или равно",
  lt: "меньше",
};
function certificateId() {
  return globalThis.crypto?.randomUUID?.() || "cert-" + Date.now() + "-" + Math.random().toString(16).slice(2);
}
function certificateDefault() {
  return {
    id: certificateId(),
    name: "НОВЫЙ СТАТУС",
    discountPercent: 0,
    redemptionPercent: 0,
    conditions: [{ id: certificateId(), type: "purchase_sum", operator: "gte", value: 0 }],
  };
}
function certificateCondition(condition, statusId) {
  const unit = condition.type === "points" ? "баллов" : condition.type === "orders_count" ? "шт." : "₽";
  return `<div class="certificate-condition" data-condition-id="${esc(condition.id)}">
    <button type="button" class="plain danger certificate-remove-condition" data-cert-action="remove-condition" data-cert-id="${esc(statusId)}" data-condition-id="${esc(condition.id)}" aria-label="Удалить условие">×</button>
    <span>когда</span>
    <select data-cert-field="condition.type" aria-label="Тип условия">${options(certificateTypes, condition.type)}</select>
    <select data-cert-field="condition.operator" aria-label="Оператор">${options(certificateOperators, condition.operator)}</select>
    <input data-cert-field="condition.value" type="number" min="0" step="0.01" value="${esc(condition.value)}" aria-label="Значение условия">
    <span class="certificate-unit">${unit}</span>
    <button type="button" class="certificate-or" data-cert-action="add-condition" data-cert-id="${esc(statusId)}">или...</button>
  </div>`;
}
function certificates() {
  const items = Array.isArray(state.items) ? state.items : [];
  const rows = items.map((item, index) => `<article class="certificate-card" draggable="true" data-cert-id="${esc(item.id)}">
    <div class="certificate-top">
      <div class="certificate-field certificate-name"><label>Название статуса<input data-cert-field="name" value="${esc(item.name)}" maxlength="120"></label></div>
      <div class="certificate-field"><label>Общий кешбэк<input readonly type="number" value="${esc(state.rates?.cashbackPercent ?? 7)}"><span class="certificate-suffix">%</span></label></div>
      <div class="certificate-field"><label>Процент списания<input data-cert-field="redemptionPercent" type="number" min="0" max="100" step="0.01" value="${esc(item.redemptionPercent)}"><span class="certificate-suffix">%</span></label></div>
      <div class="certificate-actions">
        <button type="button" class="plain certificate-move" data-cert-action="move-up" data-cert-id="${esc(item.id)}" aria-label="Переместить выше" ${index === 0 ? "disabled" : ""}>↕</button>
        <button type="button" class="plain danger certificate-delete" data-cert-action="remove-status" data-cert-id="${esc(item.id)}" aria-label="Удалить статус">${icon("Trash2")}</button>
        ${index === items.length - 1 ? `<button type="button" class="plain certificate-add" data-cert-action="add-status" aria-label="Добавить статус">${icon("Plus")}</button>` : ""}
      </div>
    </div>
    <div class="certificate-conditions">${(item.conditions || []).map((condition) => certificateCondition(condition, item.id)).join("")}</div>
  </article>`).join("");
  return `<section class="certificate-editor">
    <div class="certificate-intro"><div><h2>Статусы лояльности</h2><p class="meta">Здесь задаются статусы и лимиты списания. Скидка и кешбэк для всех клиентов настраиваются во вкладке «Баллы и кешбек».</p></div><button type="button" class="primary" data-cert-action="add-status">${icon("Plus")}Добавить статус</button></div>
    <div class="certificate-list">${rows || empty("Добавьте первый статус", "Ticket")}</div>
    <div class="certificate-footer"><span class="meta">Изменения сохраняются после нажатия кнопки.</span><button type="button" class="primary" data-cert-action="save-certificates">Сохранить изменения</button></div>
  </section>`;
}
function wireCertificates() {
  const editor = content.querySelector(".certificate-editor");
  if (!editor) return;
  const findStatus = (id) => state.items.find((item) => String(item.id) === String(id));
  let draggedId = "";
  editor.addEventListener("dragstart", (event) => {
    const card = event.target.closest("[data-cert-id]");
    if (!card) return;
    draggedId = card.dataset.certId;
    card.classList.add("dragging");
    event.dataTransfer?.setData("text/plain", draggedId);
  });
  editor.addEventListener("dragend", (event) => event.target.closest("[data-cert-id]")?.classList.remove("dragging"));
  editor.addEventListener("dragover", (event) => event.preventDefault());
  editor.addEventListener("drop", (event) => {
    event.preventDefault();
    const target = event.target.closest("[data-cert-id]");
    const sourceId = draggedId || event.dataTransfer?.getData("text/plain");
    if (!target || !sourceId || sourceId === target.dataset.certId) return;
    const from = state.items.findIndex((item) => String(item.id) === String(sourceId));
    const to = state.items.findIndex((item) => String(item.id) === String(target.dataset.certId));
    if (from < 0 || to < 0) return;
    const [item] = state.items.splice(from, 1);
    state.items.splice(to, 0, item);
    draggedId = "";
    paint();
  });
  editor.addEventListener("input", (event) => {
    const field = event.target.closest("[data-cert-field]");
    const card = event.target.closest("[data-cert-id]");
    if (!field || !card) return;
    const item = findStatus(card.dataset.certId);
    if (!item) return;
    const key = field.dataset.certField;
    const condition = event.target.closest("[data-condition-id]");
    if (condition && key.startsWith("condition.")) {
      const current = (item.conditions || []).find((x) => String(x.id) === String(condition.dataset.conditionId));
      if (!current) return;
      const conditionKey = key.slice("condition.".length);
      current[conditionKey] = conditionKey === "value" ? Number(field.value) : field.value;
      if (conditionKey === "type") {
        const unit = condition.querySelector(".certificate-unit");
        if (unit) unit.textContent = current.type === "points" ? "баллов" : current.type === "orders_count" ? "шт." : "₽";
      }
      return;
    }
    item[key] = ["discountPercent", "redemptionPercent"].includes(key) ? Number(field.value) : field.value;
  });
  editor.addEventListener("change", (event) => {
    const field = event.target.closest("[data-cert-field]");
    const condition = event.target.closest("[data-condition-id]");
    const card = event.target.closest("[data-cert-id]");
    if (!field || !condition || !card || !field.dataset.certField.startsWith("condition.")) return;
    const item = findStatus(card.dataset.certId);
    const current = item?.conditions?.find((x) => String(x.id) === String(condition.dataset.conditionId));
    if (current) current[field.dataset.certField.slice(10)] = field.value;
  });
  editor.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-cert-action]");
    if (!button || button.disabled) return;
    const action = button.dataset.certAction;
    const id = button.dataset.certId;
    const item = findStatus(id);
    if (action === "add-status") state.items.push(certificateDefault());
    if (action === "remove-status") {
      if (!confirm("Удалить этот статус лояльности?")) return;
      state.items = state.items.filter((entry) => String(entry.id) !== String(id));
    }
    if (action === "add-condition" && item) item.conditions.push({ id: certificateId(), type: "purchase_sum", operator: "gte", value: 0 });
    if (action === "remove-condition" && item && item.conditions.length > 1)
      item.conditions = item.conditions.filter((entry) => String(entry.id) !== String(button.dataset.conditionId));
    if (action === "move-up" || action === "move-down") {
      const index = state.items.findIndex((entry) => String(entry.id) === String(id));
      const next = action === "move-up" ? index - 1 : index + 1;
      if (index >= 0 && next >= 0 && next < state.items.length)
        [state.items[index], state.items[next]] = [state.items[next], state.items[index]];
    }
    if (action === "save-certificates") {
      button.disabled = true;
      try {
        await api("admin/certificates", { items: state.items }, state.revision);
        toast("Статусы сохранены");
        await load();
      } catch (error) {
        toast(error.message);
        button.disabled = false;
      }
      return;
    }
    paint();
  });
}
function boardError(message) {
  const alert = content.querySelector(".ob-alert");
  if (alert) {
    alert.hidden = false;
    alert.textContent = message;
  } else toast(message);
}
content.addEventListener("input", (e) => {
  if (page === "adminSettings" && e.target.closest(".settings-editor-form")) refreshSettingsPreview();
});
content.addEventListener("change", (e) => {
  if (page === "adminSettings" && e.target.closest(".settings-editor-form")) refreshSettingsPreview();
});

let categoryDragPreview = null;
content.addEventListener("dragstart", (e) => {
  const item = e.target.closest(".category-draggable");
  const interactive = e.target.closest("button, a, input, select, textarea, [role='button']");
  if (!item || interactive) { e.preventDefault(); return; }
  draggedCategoryId = item.dataset.categoryId;
  item.classList.add("category-dragging");
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", draggedCategoryId);

  // Native drag preview mirrors the complete category card, including its title,
  // description, status and action icons.
  categoryDragPreview = item.cloneNode(true);
  categoryDragPreview.classList.remove("category-dragging", "category-drop-target");
  categoryDragPreview.classList.add("category-drag-preview");
  const bounds = item.getBoundingClientRect();
  categoryDragPreview.style.width = `${bounds.width}px`;
  categoryDragPreview.style.position = "fixed";
  categoryDragPreview.style.left = "-10000px";
  categoryDragPreview.style.top = "0";
  categoryDragPreview.style.margin = "0";
  categoryDragPreview.style.pointerEvents = "none";
  document.body.appendChild(categoryDragPreview);
  e.dataTransfer.setDragImage(categoryDragPreview, Math.min(42, bounds.width / 2), Math.min(28, bounds.height / 2));
  requestAnimationFrame(() => {
    categoryDragPreview?.remove();
    categoryDragPreview = null;
  });
});
content.addEventListener("dragover", (e) => {
  const target = e.target.closest(".category-draggable");
  if (!target || !draggedCategoryId || target.dataset.categoryId === draggedCategoryId) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  content.querySelectorAll(".category-drop-target, .category-drop-before, .category-drop-after").forEach((el) =>
    el.classList.remove("category-drop-target", "category-drop-before", "category-drop-after")
  );
  const rect = target.getBoundingClientRect();
  const after = e.clientY > rect.top + rect.height / 2;
  target.classList.add("category-drop-target", after ? "category-drop-after" : "category-drop-before");
});
content.addEventListener("drop", async (e) => {
  const target = e.target.closest(".category-draggable");
  if (!target || !draggedCategoryId || target.dataset.categoryId === draggedCategoryId) return;
  e.preventDefault();
  const ordered = state.categories.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0));
  const from = ordered.findIndex((item) => String(item.id) === String(draggedCategoryId));
  const to = ordered.findIndex((item) => String(item.id) === String(target.dataset.categoryId));
  if (from < 0 || to < 0) return;
  const rect = target.getBoundingClientRect();
  const insertAfter = e.clientY > rect.top + rect.height / 2;
  const [moved] = ordered.splice(from, 1);
  const targetIndex = ordered.findIndex((item) => String(item.id) === String(target.dataset.categoryId));
  ordered.splice(targetIndex + (insertAfter ? 1 : 0), 0, moved);
  try {
    await api("admin/categories/reorder", { ids: ordered.map((item) => item.id) }, state.revision);
    toast("Порядок категорий сохранён");
    await load();
  } catch (err) { error(err); }
});
content.addEventListener("dragend", () => {
  categoryDragPreview?.remove();
  categoryDragPreview = null;
  draggedCategoryId = null;
  content.querySelectorAll(".category-dragging, .category-drop-target, .category-drop-before, .category-drop-after").forEach((el) =>
    el.classList.remove("category-dragging", "category-drop-target", "category-drop-before", "category-drop-after")
  );
});

content.addEventListener("click", (e) => {
  const ticket = e.target.closest(".ob-ticket[data-order]");
  if (ticket && !e.target.closest("button, select, summary, details")) { actions.order(ticket.dataset.order); return; }
  const promo = e.target.closest("[data-dashboard-action]");
  if (promo) {
    toast("Раздел продвижения будет доступен после подключения интеграции.");
    return;
  }
  const shortcut = e.target.closest(".order-status-shortcut");
  if (shortcut) {
    boardView = shortcut.dataset.view || "active";
    boardLimit = 50;
    return load();
  }
  const button = e.target.closest(".ob [data-view], .ob [data-more]");
  if (!button || boardSaving) return;
  if (button.dataset.view) {
    if (boardView === button.dataset.view) return;
    boardView = button.dataset.view;
    boardLimit = 50;
  } else boardLimit = Number(button.dataset.more);
  load();
});
content.addEventListener("change", async (e) => {
  const periodSelect = e.target.closest("[name=period]");
  if (periodSelect) {
    period = periodSelect.value;
    return load();
  }
  const select = e.target.closest(".ob select");
  if (!select || boardSaving) return;
  orderBell.acknowledge(select.closest("[data-order]")?.dataset.order);
  const payload = boardChange(select);
  if (!payload) return;
  const session = token;
  const serial = ++epoch;
  boardSaving = true;
  busy = true;
  content.querySelectorAll(".ob select, .ob button").forEach(el => el.disabled = true);
  try {
    await api("admin/orders/status", payload);
    if (session === token) toast("Статус изменён · " + boardLabels[payload.status]);
  } catch (err) {
    if (session === token) toast(err.message);
  } finally {
    boardSaving = false;
    if (serial === epoch) await load();
  }
});

function statistics() {
  const s = state.site;
  const periods = { day: "День", week: "Неделя", month: "Месяц", halfyear: "Полгода", year: "Год" };
  return stack(
    row(select("period", "Период", periods, period), "period-picker"),
    stats([
      ["Все заказы", s.orderCount, "ShoppingBag"],
      ["Оборот", rub(s.turnover), "Banknote"],
      ["Возвраты", s.returns, "History"],
      ["Сумма возвратов", rub(s.returnedSum), "Banknote"],
    ]),
    card(
      "<h2>Заказы по статусам</h2>" +
        Object.entries(state.statusSummary || {})
          .map(([k, v]) => line(info(statuses[k] || k) + pill(v.count) + "<b>" + rub(v.amount) + "</b>"))
          .join("") +
        '<p class="meta">Количество и сумма заказов за выбранный период.</p>'
    )
  );
}
const bookingStatuses = { new: "Новая", confirmed: "Подтверждена", cancelled: "Отменена", completed: "Завершена" };
function bookings() {
  const items = Array.isArray(state.items) ? state.items : [];
  return stack(
    row(filters("Имя, телефон или дата", { "": "Все заявки", new: "Новые", confirmed: "Подтверждённые", cancelled: "Отменённые", completed: "Завершённые" }), "spread"),
    card(items.length ? items.map((item) => filtered(item.status || "new", row(info(item.name, `${item.date} · ${item.time} · гостей: ${item.guests}`) + info(item.phone, item.occasion || "Обычный визит") + pill(bookingStatuses[item.status] || item.status, item.status !== "cancelled") + btn("booking", "Открыть заявку", "CalendarDays", item.id)))).join("") + noMatch : empty("Заявок на бронирование пока нет", "CalendarDays"))
  );
}
function products() {
  const menu = tab === "menu",
    list = menu
      ? state.items
      : state.categories.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0));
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
    .map((x, index) => {
      const hidden = menu && state.categories.find((c) => c.name === x.cat)?.available === false;
      const label = menu
        ? [x.cat, x.tag].filter(Boolean).join(" · ")
        : "Блюд в категории — " + state.items.filter((p) => p.cat === x.name).length;
      const categoryControls = "";
      const body = row(
        (menu ? thumb(x.img) : "") +
          info(x.name, label) +
          (menu ? "<b>" + rub(x.price) + "</b>" : "") +
          pill(
            hidden ? "Категория скрыта" : x.available === false ? "Стоп-категория" : "На сайте",
            !hidden && x.available !== false
          ) +
          categoryControls +
          edit(menu ? "dish" : "category", x.id) +
          del("deleteProduct", x.id)
      );
      return menu
        ? filtered(x.cat || "", body)
        : `<div data-filter="${esc(x.name)}" class="item category-draggable" draggable="true" data-category-id="${esc(x.id)}" title="Зажмите карточку категории и перетащите её на нужное место">${body}</div>`;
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
      checkbox("available", "Показывать на сайте (снимите галочку, чтобы включить стоп-категорию)", c.available !== false),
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
function photo(value, kind = "menu") {
  const guidance = kind === "news"
    ? "Вставьте ссылку на фото или открытую страницу, например пин Pinterest. При сохранении загрузится только изображение. Фото целиком поместится в кадр 1200×675 для компьютера и 720×405 для телефона. Свободные края заполнятся размытым фоном."
    : "Фото автоматически подгоняется под размер 800×800. Края могут обрезаться.";
  return stack(
    row(
      thumb(value) +
        `<div class="fill">${input("url", kind === "news" ? "Ссылка на фото или страницу" : "Ссылка на фото", value?.startsWith("data:") ? "" : value, "text", 'placeholder="https://…"')}</div>`
    ),
    '<label>Загрузить фото до 4 МБ<input type="file" name="file" accept="image/png,image/jpeg,image/webp,image/gif"></label>',
    `<small class="image-guidance">${guidance}</small>`,
    value ? checkbox("remove", "Убрать текущее фото", false) : ""
  );
}
async function imageData(file) {
  if (!file.type.startsWith("image/")) throw Error("Выберите файл изображения.");
  if (file.size > 4194304) throw Error("Максимальный размер файла — 4 МБ.");
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(Error("Не удалось прочитать изображение."));
    reader.readAsDataURL(file);
  });
}
async function picture(d, old) {
  if (d.file?.size) return imageData(d.file);
  return d.remove ? "" : d.url.trim() || old || "";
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
      btn("aiCheck", "Проверить правописание", "Sparkles", "desc") +
      btn("aiDish", "Предложить описание", "Sparkles") +
      '<div id="review" class="hint" aria-live="polite" hidden></div>' +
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
  const items = Array.isArray(state.items) ? state.items : [];
  const published = items.filter((item) => item.published !== false);
  const drafts = items.filter((item) => item.published === false);
  const groups = { published, drafts };
  const current = newsTab === "drafts" ? "drafts" : "published";
  const visible = groups[current];
  const tabsMarkup = `<div class="orders-page-tabs news-page-tabs" role="tablist" aria-label="Группы новостей"><button type="button" data-action="newsTab" data-id="published" class="${current === "published" ? "selected" : ""}">Опубликованные <span>${published.length}</span></button><button type="button" data-action="newsTab" data-id="drafts" class="${current === "drafts" ? "selected" : ""}">Черновики <span>${drafts.length}</span></button></div>`;
  const rows = visible.map((x) => {
    const source = img(x.image);
    const media = source
      ? `<div class="news-admin-media"><img src="${source}" alt="" loading="lazy"></div>`
      : `<div class="news-admin-media news-admin-media-empty">Фото не добавлено</div>`;
    return filtered(
      current,
      `<article class="news-admin-card">${media}<div class="news-admin-card-content"><div class="news-admin-card-head"><div><h3>${esc(x.title)}</h3><div class="meta">${esc(date(x.createdAt))} · ${esc(x.author || "")}</div></div>${pill(x.published === false ? "Черновик" : "Опубликовано", x.published !== false)}</div><p class="text">${esc(x.body)}</p><div class="news-admin-card-actions">${edit("news", x.id)}${del("deleteNews", x.id)}</div></div></article>`
    );
  }).join("");
  return stack(
    tabsMarkup,
    row(filters("Поиск по новостям") + btn("news", "Создать новость", "Plus", "", "primary"), "spread"),
    card((rows || empty(current === "drafts" ? "Черновиков пока нет" : "Опубликованных новостей пока нет", "Newspaper")) + (rows ? noMatch : ""), "news-admin-list")
  );
}
actions.deleteNews = (id) =>
  remove("news/" + encodeURIComponent(id), state.revision, find(state.items, id).title);
actions.news = (id) => {
  const x = find(state.items, id) || {};
  popup(
    id ? "Изменить новость" : "Новая новость",
    input("title", "Заголовок", x.title, "text", 'required maxlength="160"') +
      btn("aiCheck", "Проверить заголовок", "Sparkles", "title") +
      area("body", "Текст новости", x.body) +
      btn("aiNews", "Проверить текст с ИИ", "Sparkles") +
      '<div id="review" class="hint" aria-live="polite" hidden></div>' +
      photo(x.image, "news") +
      checkbox("published", "Опубликовать на сайте", x.published ?? Boolean(id)),
    async (d) => {
      const image = await picture(d, x.image);
      return mutate(
        "news",
        { id, title: d.title, body: d.body, image, published: !!d.published },
        state.revision
      );
    }
  );
};
async function suggestText(field, box, generate, sendAI) {
  if (box.getAttribute("aria-busy") === "true") return;
  const before = field.value;
  const form = field.form;
  const dish = () => {
    const read = (name, id) => (form.elements.namedItem(name) || form.elements.namedItem(id))?.value || "";
    return { name: read("name","menuName"), category: read("cat","menuCat"), description: field.value,
      tag: read("tag","menuTag"), price: read("price","menuPrice") };
  };
  const payload = generate ? dish() : { text: before };
  box.hidden = false;
  if (!(generate ? payload.name : before).trim()) {
    box.textContent = generate ? "Сначала укажите название блюда." : "Сначала введите текст для проверки.";
    return;
  }
  box.setAttribute("aria-busy", "true");
  box.textContent = "ИИ готовит вариант… Это может занять до полутора минут.";
  try {
    const { result } = await sendAI(generate ? "menu-description" : "news-review", payload);
    const variant = generate ? result.description : result.corrected;
    const maxLength = field.maxLength > 0 ? field.maxLength : 4000;
    if (variant.length > maxLength || (field.tagName === "INPUT" && /[\r\n]/.test(variant))) {
      box.textContent = "Предложенный вариант не помещается в поле. Попробуйте сократить исходный текст.";
      return;
    }
    const note = document.createElement("div");
    note.textContent = generate ? "Проверьте состав и описание перед сохранением." :
      ["Оценка ИИ " + result.score + "/100", result.summary, ...result.issues].filter(Boolean).join(" · ");
    box.replaceChildren(note);
    if (variant === before) {
      box.append("Изменений нет.");
      return;
    }
    const preview = document.createElement("p");
    preview.style.whiteSpace = "pre-wrap";
    preview.style.overflowWrap = "anywhere";
    preview.textContent = variant;
    const apply = document.createElement("button");
    apply.type = "button";
    apply.className = "btn";
    apply.textContent = "Применить вариант";
    apply.onclick = () => {
      if (field.value !== before || (generate && JSON.stringify(payload) !== JSON.stringify(dish()))) {
        box.textContent = "Поля изменились. Запустите проверку снова.";
        return;
      }
      field.value = variant;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      box.textContent = "Вариант применён. Для публикации сохраните изменения.";
    };
    box.append(preview, apply);
  } catch (e) {
    box.textContent = e.message;
  } finally {
    box.removeAttribute("aria-busy");
  }
}

function checkField(name, button, generate = false) {
  const form = button.form;
  const box = form.querySelector("#review") || button.nextElementSibling;
  return suggestText(form.elements.namedItem(name), box, generate,
    (method, body) => api("admin/ai/" + method, body));
}
actions.aiDish = (_, button) => checkField("desc", button, true);
actions.aiNews = (_, button) => checkField("body", button);
actions.aiCheck = (name, button) => checkField(name, button);
function checkButton(name) {
  return btn("aiCheck", "Проверить правописание", "Sparkles", name) +
    '<div class="hint" aria-live="polite" hidden></div>';
}
function orders() {
  const data = normalizeOrderData(state.orders);
  const clients = new Set(data.orders.map((order) => order.userId || order.userEmail).filter(Boolean)).size;
  const overview = [[ordersTab === "work" ? "Заказы для работы" : "История заказов", ordersTab === "work" ? boardTotal(data.counts, "active") : data.orders.filter((order) => !["new", "in_progress", "delivering"].includes(order.status)).length, "ShoppingBag"], ["Оборот", rub(data.site?.turnover || 0), "Banknote"], ["Клиенты", clients, "Users"]];
  const tabsMarkup = `<div class="orders-page-tabs" role="tablist"><button type="button" data-action="orderTab" data-id="work" class="${ordersTab === "work" ? "selected" : ""}">Для работы <span>${boardTotal(data.counts, "active")}</span></button><button type="button" data-action="orderTab" data-id="archive" class="${ordersTab === "archive" ? "selected" : ""}">Заказы <span>${data.orders.filter((order) => !["new", "in_progress", "delivering"].includes(order.status)).length}</span></button><button type="button" data-action="orderSettings" class="order-settings-button">Настройки</button></div>`;
  if (ordersTab === "work") return stack(tabsMarkup, '<div class="ob-summary">' + stats(overview) + "</div>", orderBoard(data, boardView, boardLimit, esc, true, false));
  const historyOrders = data.orders.filter((order) => !["new", "in_progress", "delivering"].includes(order.status));
  return stack(tabsMarkup, '<div class="ob-summary">' + stats(overview) + "</div>", orderTable({ orders: historyOrders }, "История заказов"));
}

function operations() {
  const periods = { day: "День", week: "Неделя", month: "Месяц", halfyear: "Полгода", year: "Год" };
  const orders = Array.isArray(state.orders?.orders) ? state.orders.orders : [];
  return stack(
    row(filters("Заказ, клиент или телефон", { "": "Все статусы", ...statuses }) + select("period", "Период", periods, period), "period-picker"),
    orderTable({ orders }, "Все заказы"),
    "<small>Показаны все заказы за выбранный период.</small>"
  );
}
actions.booking = (id) => {
  const item = find(Array.isArray(state.items) ? state.items : [], id);
  if (!item) return toast("Заявка на бронирование не найдена");
  const profile = item.profile;
  const profileBody = profile
    ? `<section class="order-detail-section"><h3>Карточка клиента</h3><div class="order-detail-client"><span class="order-detail-avatar">${esc((profile.name || item.name || "Г").slice(0, 1).toUpperCase())}</span><div><b>${esc(profile.name || item.name)}</b><p class="meta">${esc(profile.phone || profile.email || item.phone || "Контакты не указаны")}</p><p class="meta">Баллы: ${esc(profile.points ?? 0)}</p></div></div>${btn("client", "Открыть профиль клиента", "UserRound", profile.id)}</section>`
    : `<section class="order-detail-section"><h3>Карточка гостя</h3><p class="order-detail-name">${esc(item.name)}</p><p class="meta">${esc(item.phone)}${item.email ? " · " + esc(item.email) : ""}</p></section>`;
  const body = `<div class="order-detail"><div class="order-detail-status"><span>Заявка № ${esc(String(item.id).slice(0, 8))}</span><b>${esc(bookingStatuses[item.status] || item.status)}</b></div><section class="order-detail-section"><h3>Бронирование</h3><div class="order-detail-row"><span>Дата и время</span><b>${esc(item.date)} · ${esc(item.time)}</b></div><div class="order-detail-row"><span>Количество гостей</span><b>${esc(item.guests)}</b></div><div class="order-detail-row"><span>Повод</span><b>${esc(item.occasion || "Обычный визит")}</b></div>${item.comment ? `<p class="meta">${esc(item.comment)}</p>` : ""}</section>${profileBody}<section class="order-detail-section"><p class="meta">Создано ${esc(date(item.createdAt))}</p></section></div>`;
  popup("Заявка на бронирование", body + select("status", "Статус заявки", bookingStatuses, item.status), async (d) => {
    await api("admin/bookings/status", { id: item.id, status: d.status, expectedStatus: item.status });
    modal.close();
    toast("Статус заявки обновлён");
    await load();
  });
};

actions.order = (id) => {
  orderBell.acknowledge(id);
  location.hash = "#adminOrder/" + encodeURIComponent(id);
};

function loyaltyConditionText(condition) {
  const type = { purchase_sum: "Сумма покупок", orders_count: "Количество заказов", points: "Баллы" }[condition.type] || condition.type;
  const operator = { gte: "от", gt: "больше", lte: "до", lt: "меньше" }[condition.operator] || condition.operator;
  const unit = condition.type === "points" ? "баллов" : condition.type === "orders_count" ? "заказов" : "₽";
  return `${type} ${operator} ${Number(condition.value || 0).toLocaleString("ru-RU")} ${unit}`;
}
function loyaltyBanners(loyalty) {
  const items = Array.isArray(loyalty?.certificates) ? loyalty.certificates : [];
  if (!items.length) return "";
  return `<section class="loyalty-profile"><div class="loyalty-profile-heading"><h2>Сертификаты и статусы</h2><span class="meta">Оборот клиента ${rub(loyalty.metrics?.turnover || 0)}</span></div>
    <div class="loyalty-banner-list">${items.map((item) => {
      const progress = Math.round(Math.max(0, Math.min(1, Number(item.progress) || 0)) * 100);
      const active = item.id === loyalty.currentId;
      const status = active ? "Текущий статус" : item.achieved ? "Получен" : "Следующий уровень";
      return `<article class="loyalty-banner ${active ? "active" : item.achieved ? "earned" : "locked"}">
        <div class="loyalty-banner-mark">${icon(item.achieved ? "CircleCheck" : "Ticket")}</div>
        <div class="loyalty-banner-body"><div class="loyalty-banner-title"><strong>${esc(item.name)}</strong><span>${status}</span></div>
          <div class="loyalty-banner-benefits">Скидка ${esc(item.discountPercent)}% · Кешбэк ${esc(item.cashbackPercent)}% · Списание ${esc(item.redemptionPercent)}%</div>
          <div class="loyalty-banner-condition">${(item.conditions || []).map(loyaltyConditionText).map(esc).join(" или ")}</div>
          <div class="loyalty-progress"><i style="width:${progress}%"></i></div>
        </div><b class="loyalty-progress-value">${progress}%</b>
      </article>`;
    }).join("")}</div></section>`;
}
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
              info(u.name, (u.phone || u.email || "Контакты не указаны") + (u.birthDate ? " · Дата рождения: " + birthdayDate(u.birthDate) : "")) +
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
function clientOrderRows(orders) {
  return (orders || []).map((o) => `<article class="client-order-row"><div><strong>№ ${esc(String(o.id).slice(0, 8))}</strong><span class="meta">${esc(date(o.createdAt))}</span><p>${esc(o.items || "Состав заказа не указан")}</p><span class="meta">${esc(orderSummary(o))} · ${esc(statuses[o.status] || o.status || "Новый")}</span></div><b>${esc(rub(o.payable ?? o.total ?? 0))}</b>${btn("order", "Открыть", "ChevronRight", o.id, "plain")}</article>`).join("") || empty("Заказов пока нет", "ShoppingBag");
}
function clientProfileTabs() {
  return `<div class="client-profile-tabs" role="tablist" aria-label="Разделы клиента">${[["info", "Информация"], ["operations", "Операции"], ["points", "Баллы"], ["recommendations", "Рекомендации"], ["certificates", "Сертификаты"], ["orders", "Заказы"], ["messages", "Сообщения"]].map(([key, label]) => `<button type="button" data-action="clientTab" data-id="${key}" class="${clientTab === key ? "selected" : ""}" role="tab" aria-selected="${clientTab === key}">${label}</button>`).join("")}</div>`;
}
function userProfile() {
  const p = state;
  const u = p.user || {};
  const statsData = p.stats || {};
  const periods = { day: "День", week: "Неделя", month: "Месяц", halfyear: "Полгода", year: "Год" };
  const selectedPeriod = periods[userTurnoverPeriod] ? userTurnoverPeriod : "month";
  const turnover = Number(p.turnover?.[selectedPeriod] ?? statsData.turnover) || 0;
  const certificateItems = Array.isArray(p.loyalty?.certificates) ? p.loyalty.certificates : [];
  const certificateOptions = options({ "": "Автоматически по условиям", ...Object.fromEntries(certificateItems.map((item) => [item.id, item.name])) }, u.certificateId || "");
  const pointsHistory = Array.isArray(p.pointsHistory) ? p.pointsHistory : [];
  const top = `<div class="client-profile-top"><div class="client-profile-back">${btn("backClients", "Назад к клиентам", "ArrowLeft", "", "plain")}<strong>${esc(u.name || "Клиент")}</strong>${u.banned ? pill("Заблокирован", false) : ""}</div><div class="client-profile-actions">${btn("clientPoints", "Действия с баллами", "Coins", u.id, "client-action-button" + (clientAction === "points" ? " client-action-selected" : ""))}${btn("clientStatus", "Изменить статус", "BadgeCheck", u.id, "client-action-button" + (clientAction === "status" ? " client-action-selected" : ""))}<details class="client-more"><summary>Еще</summary><div>${u.banned ? '<span class="client-more-disabled">Клиент заблокирован</span>' : btn("blockClient", "Заблокировать", "Ban", u.id)}</div></details></div></div>`;
  const infoTab = `<div class="client-profile-grid"><div class="client-profile-sidebar"><section class="client-info-card"><h3>Информация</h3><div class="client-avatar">${esc((u.name || "К").slice(0, 1).toUpperCase())}</div><strong>${esc(u.name || "Клиент")}</strong><p class="meta">${u.birthDate ? esc(birthdayDate(u.birthDate)) + " · " : ""}${esc(u.email || "Телефон не указан")}</p><p class="meta">Дата вступления в бонусную программу ${esc(date(u.createdAt))}</p><p class="meta">Источник · Web</p></section><section class="client-info-card"><h3>Каналы коммуникации</h3><p>${esc(u.phone || "Телефон не указан")}</p><p>${esc(u.email || "Email не указан")}</p></section></div><div class="client-profile-main"><div class="client-metrics-grid"><div class="client-metric"><span>Оборот</span><strong>${esc(rub(turnover))}</strong><small>За ${esc(periods[selectedPeriod].toLowerCase())}</small></div><div class="client-metric"><span>Доход</span><strong>${esc(rub(statsData.turnover || 0))}</strong><small>Сумма покупок</small></div><div class="client-metric"><span>Средний чек</span><strong>${esc(rub(statsData.averageCheck || 0))}</strong><small>Заказов ${esc(statsData.purchases || 0)}</small></div><div class="client-metric"><span>Количество покупок</span><strong>${esc(statsData.purchases || 0)}</strong><small>Последняя ${esc(date(statsData.lastOrderAt))}</small></div><div class="client-metric"><span>Скидка</span><strong>${esc(rub((p.orders || []).reduce((sum, o) => sum + (Number(o.discount) || 0), 0)))}</strong><small>По заказам</small></div><div class="client-metric"><span>Сертификаты</span><strong>${esc(certificateItems.filter((item) => item.achieved).length)}</strong><small>Получено</small></div><div class="client-metric"><span>Остаток баллов</span><strong>${esc(Number(u.points || 0).toLocaleString("ru-RU"))}</strong><small>Доступно клиенту</small></div><div class="client-metric"><span>Возвраты</span><strong>${esc(statsData.returns || 0)}</strong><small>${esc(rub(statsData.returnedSum || 0))}</small></div></div><section class="client-profile-period"><span>Период оборота</span>${Object.entries(periods).map(([key, label]) => `<button type="button" class="${key === selectedPeriod ? "selected" : ""}" data-action="userTurnover" data-id="${key}">${label}</button>`).join("")}</section></div></div>`;
  const operationsTab = `<section class="client-section"><div class="client-section-heading"><h2>Операции</h2><span class="meta">Все заказы клиента</span></div><div class="client-orders-list">${clientOrderRows(p.orders)}</div></section>`;
  const pointsTab = `<div class="client-points-layout"><section class="client-points-balance"><span>Остаток баллов</span><strong>${esc(Number(u.points || 0).toLocaleString("ru-RU"))}</strong><p class="meta">Изменения сохраняются в истории клиента.</p></section><section class="client-points-card"><h2>Начислить баллы</h2><label>Количество<input type="number" min="1" step="1" name="creditAmount" data-points-input="credit" placeholder="Например, 100"></label><label>Комментарий<textarea name="creditComment" data-points-comment="credit" maxlength="500" placeholder="Причина начисления"></textarea></label><button type="button" class="primary" data-action="applyPoints" data-id="${esc(u.id)}" data-kind="credit">Начислить</button></section><section class="client-points-card"><h2>Списать баллы</h2><label>Количество<input type="number" min="1" step="1" name="debitAmount" data-points-input="debit" placeholder="Например, 50"></label><label>Комментарий<textarea name="debitComment" data-points-comment="debit" maxlength="500" placeholder="Причина списания"></textarea></label><button type="button" class="primary" data-action="applyPoints" data-id="${esc(u.id)}" data-kind="debit">Списать</button></section><section class="client-section client-points-history"><h2>История баллов</h2>${pointsHistory.map((item) => `<div class="client-points-history-row"><span>${esc(date(item.createdAt))}<small>${esc(item.comment || "Без комментария")}</small></span><strong class="${Number(item.delta) < 0 ? "negative" : "positive"}">${Number(item.delta) > 0 ? "+" : ""}${esc(item.delta)}</strong></div>`).join("") || '<p class="empty">История баллов пока пуста</p>'}</section></div>`;
  const recommendationsTab = `<section class="client-section"><h2>Рекомендации</h2><p class="empty">Рекомендаций пока нет.</p></section>`;
  const certificatesTab = `<section class="client-section"><h2>Сертификаты</h2>${loyaltyBanners(p.loyalty) || '<p class="empty">Сертификатов пока нет</p>'}</section>`;
  const ordersTabMarkup = `<section class="client-section"><div class="client-section-heading"><h2>Заказы</h2><span class="meta">${(p.orders || []).length} заказов</span></div><div class="client-orders-list">${clientOrderRows(p.orders)}</div></section>`;
  const messageRows = clientMessagesUserId === u.id ? clientMessages.map((m) => `<div class="bubble ${m.senderRole === "admin" ? "mine" : ""}"><div class="text">${esc(m.body)}</div><small>${esc(date(m.createdAt))}${m.senderRole === "admin" ? (m.readAt ? " · Прочитано" : m.deliveredAt ? " · Доставлено" : " · Отправлено") : ""}</small></div>`).join("") : "";
  const messagesTab = `<section class="client-section client-message-panel"><div class="client-section-heading"><h2>Сообщения клиенту</h2><span class="meta">История переписки</span></div><p class="hint">Сообщения сохраняются в истории поддержки и будут доступны клиенту после следующего входа на сайт.</p><div class="chat client-profile-chat">${messageRows || (clientMessagesUserId === u.id ? '<p class="empty">Сообщений пока нет</p>' : '<p class="empty">Загрузка переписки…</p>')}</div><label class="client-message-compose">Новое сообщение<textarea id="clientProfileMessage" maxlength="3000" rows="3" placeholder="Напишите сообщение клиенту"></textarea></label><button type="button" class="primary" data-action="sendClientMessage" data-id="${esc(u.id)}">Отправить сообщение</button></section>`;
  const content = clientTab === "operations" ? operationsTab : clientTab === "points" ? pointsTab : clientTab === "recommendations" ? recommendationsTab : clientTab === "certificates" ? certificatesTab : clientTab === "orders" ? ordersTabMarkup : clientTab === "messages" ? messagesTab : infoTab;
  return stack(top, clientProfileTabs(), content);
}


content.addEventListener("error", event => {
  if (event.target.matches?.(".admin-order-item-photo img")) event.target.remove();
}, true);

function adminOrderPage() {
  const o = state.order || {};
  const id = String(o.id || orderId);
  const amount = Number(o.payable ?? o.total) || 0;
  const total = Number(o.total) || 0;
  const redeemed = Number(o.redeemedPoints) || 0;
  const earned = Number(o.pointsEarned) || 0;
  const items = o.lines || [{ label: o.items || "Состав заказа не указан" }];
  const itemRows = items.map(item => {
    const source = img(item.image);
    const photo = source ? '<img src="' + source + '" alt="" width="56" height="56">' : "";
    const price = item.amount ?? (items.length === 1 ? total || amount : null);
    return `<div class="admin-order-item-row">
      <span class="admin-order-item-photo" aria-hidden="true">${icon("UtensilsCrossed")}${photo}</span>
      <span>${esc(item.label)}</span><b>${price == null ? "" : esc(rub(price))}</b>
    </div>`;
  }).join("");
  const status = statuses[o.status] || o.status || "Новый";
  const canCancel = !["completed", "cancelled", "returned"].includes(o.status);
  const acceptLabel = o.status === "new" ? "Принять заказ" : o.status === "in_progress" ? "Передать в доставку" : o.status === "delivering" ? "Завершить заказ" : "Заказ завершён";
  const nextStatus = o.status === "new" ? "in_progress" : o.status === "in_progress" ? "delivering" : o.status === "delivering" ? "completed" : "";
  const body = `<div class="admin-order-page"><div class="admin-order-page-top"><button type="button" class="plain" data-action="backOrders">${icon("ArrowLeft")}Заказы</button><div class="admin-order-page-actions">${canCancel ? `<button type="button" class="danger" data-action="cancelAdminOrder" data-id="${esc(id)}">${icon("CircleX")}Отменить заказ</button>` : ""}</div></div><div class="admin-order-page-head"><div><span class="meta">Заказ № ${esc(id.slice(0, 8))}</span><h2>${esc(date(o.createdAt))}</h2></div><span class="admin-order-status ${esc(o.status || "new")}">${esc(status)}</span></div><div class="admin-order-layout"><main><section class="admin-order-card"><div class="admin-order-card-heading"><h3>Товары</h3></div>${itemRows || '<p class="empty">Состав заказа не указан</p>'}</section><section class="admin-order-card admin-order-payment"><span class="meta">${esc(o.paymentType || "Способ оплаты не указан")}</span><div class="admin-order-total-row"><span>Всего товаров на сумму</span><b>${esc(rub(total))}</b></div><div class="admin-order-total-row"><strong>Сумма заказа</strong><strong>${esc(rub(total))}</strong></div>${redeemed ? `<div class="admin-order-total-row muted"><span>Баллы</span><b>−${esc(rub(redeemed))}</b></div>` : ""}<div class="admin-order-total-row final"><strong>Итого к оплате</strong><strong>${esc(rub(amount))}</strong></div><div class="admin-order-bonus">◉ ${esc(earned)} баллов клиенту</div></section></main><aside><section class="admin-order-side-card"><h3>Комментарий клиента</h3><p>${esc(o.comment || "Нет комментариев от клиента")}</p></section><section class="admin-order-side-card admin-order-customer"><h3>Клиент</h3><div class="admin-order-customer-name"><strong>${esc(o.userName || "Гость")}</strong>${o.userId ? btn("client", "Открыть профиль клиента", "UserRound", o.userId, "plain") : ""}</div><p class="meta">${esc(o.phone || o.userEmail || "Контакты не указаны")}</p></section><section class="admin-order-side-card"><h3>Адрес</h3><p>${esc(o.pickupAddress || o.address || "Адрес не указан")}</p></section><section class="admin-order-side-card"><h3>Получатель</h3><p>${esc(o.userName || "Гость")}${o.phone ? `<br>${esc(o.phone)}` : ""}</p></section><section class="admin-order-side-card"><h3>Заметки о заказе</h3><textarea id="adminOrderNote" maxlength="1000" placeholder="Только для вас, клиент этого не увидит">${esc(o.internalNote || "")}</textarea><div class="admin-order-note-footer"><span class="meta">0/1000</span><button type="button" class="plain" data-action="saveOrderNote" data-id="${esc(id)}">Сохранить</button></div></section></aside></div><div class="admin-order-bottom">${nextStatus ? `<button type="button" class="primary" data-action="advanceAdminOrder" data-id="${esc(id)}" data-status="${nextStatus}">${esc(acceptLabel)}</button>` : `<span class="meta">${esc(acceptLabel)}</span>`}</div></div>`;
  return body;
}

actions.backOrders = () => { location.hash = "#adminOrders"; };
actions.printOrder = () => { window.print(); };
actions.cancelAdminOrder = async (id) => {
  const o = state.order || {};
  if (!confirm("Отменить заказ № " + String(id).slice(0, 8) + "?")) return;
  await api("admin/orders/status", { orderId: id, status: "cancelled", expectedStatus: o.status });
  toast("Заказ отменён");
  await load();
};
actions.advanceAdminOrder = async (id, button) => {
  const status = button.dataset.status;
  if (!status) return;
  await api("admin/orders/status", { orderId: id, status, expectedStatus: (state.order || {}).status });
  toast("Статус заказа изменён");
  await load();
};
actions.saveOrderNote = async (id, button) => {
  const note = content.querySelector("#adminOrderNote")?.value || "";
  await api("admin/orders/" + encodeURIComponent(id) + "/note", { note });
  toast("Заметка сохранена");
};
actions.backClients = () => {
  location.hash = "#adminClients";
};
actions.dashboardPeriod = (id) => {
  if (!["day", "week", "month", "halfyear", "year"].includes(id) || period === id) return;
  period = id;
  load();
};
actions.userTurnover = (id) => {
  if (["day", "week", "month", "halfyear", "year"].includes(id)) { userTurnoverPeriod = id; paint(); }
};
async function loadClientMessages(userId = state.user?.id) {
  if (!userId) return;
  const { items = [] } = await api("messages?userId=" + encodeURIComponent(userId));
  if (state.user?.id !== userId || clientTab !== "messages") return;
  clientMessages = items;
  clientMessagesUserId = userId;
  paint();
}
actions.clientTab = async (id) => {
  if (["info", "operations", "points", "recommendations", "certificates", "orders", "messages"].includes(id)) {
    clientTab = id;
    paint();
    if (id === "messages") await loadClientMessages();
  }
};
actions.sendClientMessage = async (id, button) => {
  const field = content.querySelector("#clientProfileMessage");
  const body = field?.value.trim() || "";
  if (!body) throw Error("Введите текст сообщения.");
  button.disabled = true;
  try {
    await api("messages", { userId: id, body });
    clientMessagesUserId = id;
    const result = await api("messages?userId=" + encodeURIComponent(id));
    clientMessages = result.items || [];
    toast("Сообщение сохранено в истории поддержки");
    paint();
  } finally {
    button.disabled = false;
  }
};
actions.clientPoints = () => { clientAction = "points"; clientTab = "points"; paint(); };
actions.clientStatus = (id) => {
  clientAction = "status";
  paint();
  const u = state.user || {};
  const certificateItems = Array.isArray(state.loyalty?.certificates) ? state.loyalty.certificates : [];
  popup("Изменить статус", select("certificateId", "Статус клиента", { "": "Автоматически по условиям", ...Object.fromEntries(certificateItems.map((item) => [item.id, item.name])) }, u.certificateId || ""), async (data) => {
    await api("admin/users/" + encodeURIComponent(id), { certificateId: data.certificateId || "", points: Number(u.points || 0), expectedPoints: u.points });
    modal.close(); toast("Статус клиента обновлён"); await load();
  }, "Сохранить");
};
actions.blockClient = async (id) => {
  const u = state.user || {};
  if (u.banned || !confirm("Заблокировать клиента «" + (u.name || "") + "»?")) return;
  await api("admin/ban", { userId: id, banned: true });
  toast("Клиент заблокирован");
  await load();
};
actions.applyPoints = async (id, button) => {
  const kind = button.dataset.kind === "debit" ? "debit" : "credit";
  const amount = Number(content.querySelector(`[data-points-input="${kind}"]`)?.value);
  const comment = content.querySelector(`[data-points-comment="${kind}"]`)?.value.trim() || "";
  if (!Number.isSafeInteger(amount) || amount <= 0) throw Error("Укажите целое количество баллов.");
  button.disabled = true;
  try {
    await api("admin/users/" + encodeURIComponent(id), { pointsDelta: kind === "debit" ? -amount : amount, comment, expectedPoints: state.user.points });
    toast(kind === "debit" ? "Баллы списаны" : "Баллы начислены");
    await load();
  } finally { button.disabled = false; }
};
actions.saveUserProfile = async (id, button) => {
  const points = Number($("#userPointsEditor")?.value);
  const certificateId = $("#userCertificateEditor")?.value || "";
  if (!Number.isFinite(points) || points < 0) throw Error("Укажите корректное количество баллов.");
  button.disabled = true;
  try {
    await api("admin/users/" + encodeURIComponent(id), { points: Math.floor(points), expectedPoints: state.user.points, certificateId });
    toast("Баллы и сертификат клиента обновлены");
    await load();
  } finally {
    button.disabled = false;
  }
};
actions.client = (id) => {
  if (id) location.hash = "#adminUser/" + encodeURIComponent(id);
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
            btn("client", "Профиль клиента", "UserRound", x.userId) +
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
          `<div class="bubble ${m.senderRole === "admin" ? "mine" : ""}"><div class="text">${esc(m.body)}</div><small>${date(m.createdAt)}${m.senderRole === "admin" ? (m.readAt ? " · Прочитано" : m.deliveredAt ? " · Доставлено" : " · Отправлено") : ""}</small>${admin() ? del("deleteMessage", m.id) : ""}</div>`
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
      return `<div class="item stack">${row(info(c.subject, (segments[c.segment] || "Персональная рассылка") + " · " + date(c.createdAt)) + (counts.queued ? btn("cancelCampaign", "Остановить", "X", c.id) : ""))}${row(badge)}
  <details><summary>Журнал отправки</summary><p class="text">${esc(c.body)}</p>${c.logs.map((j) => `<div class="item"><b>${states[j.state]} · ${esc(j.id.slice(0, 8))}</b> ${esc(j.providerId)}${j.events.map((e) => `<div class="meta">${date(e.time)} · ${esc(e.message)}</div>`).join("")}</div>`).join("")}</details></div>`;
    })
    .join("");
  return stack(
    !state.enabled
      ? '<div class="hint">Почта отключена. Настройте серверный почтовый отправитель с подтверждённым доменом. Шаблоны можно редактировать.</div>'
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
function birthdayDate(value) {
  if (!value) return "—";
  return new Date(value + "T00:00:00").toLocaleDateString("ru-RU");
}
function makoshAI() {
  return '<div id="greetingStudio"></div>';
}
function safeHex(value, fallback) { return /^#[0-9a-f]{6}$/i.test(String(value || "")) ? String(value) : fallback; }
function settingsPreviewMarkup(c = {}) {
  const heroImage = c.heroImage || "assets/hero.jpg";
  const loyaltyImage = c.loyaltyImage || "assets/story.jpg";
  const eyebrowColor = safeHex(c.heroEyebrowColor, "#153f30");
  const titleColor = safeHex(c.heroTitleColor, "#000000");
  return `<div class="settings-preview-site">
    <div class="settings-preview-hero" style="background-image:linear-gradient(90deg,#153f30e8 0%,#153f3090 48%,#153f301f 100%),url('${img(heroImage)}')">
      <div class="settings-preview-hero-copy"><span style="color:${eyebrowColor} !important">${esc(c.heroEyebrow || "Подзаголовок первого экрана")}</span>${c.heroTitle ? `<h3 style="color:${titleColor} !important">${esc(c.heroTitle)}</h3>` : ""}<p>${esc(c.heroDescription || "Описание главной страницы появится здесь.")}</p><button type="button">Перейти в меню →</button></div>
    </div>
    <div class="settings-preview-loyalty"><img src="${img(loyaltyImage)}" alt=""><div><small>Бонусная программа</small><h3>${esc(c.loyaltyTitle || "Условия бонусной программы")}</h3><p>${esc(c.loyaltyDescription || "Описание бонусной программы появится здесь.")}</p></div></div>
    <div class="settings-preview-contact"><b>Контакты</b><span>${esc([c.contactAddress, c.contactHours, c.contactPhone].filter(Boolean).join(" · ") || "Адрес, часы работы и телефон")}</span></div>
  </div>`;
}
function refreshSettingsPreview() {
  const form = content.querySelector(".settings-editor-form");
  const preview = $("#settingsPreview");
  if (!form || !preview) return;
  const value = (name) => form.elements[name]?.value || "";
  const next = {
    heroEyebrow: value("heroEyebrow"), heroTitle: value("heroTitle"), heroDescription: value("heroDescription"),
    heroEyebrowColor: value("heroEyebrowColor"), heroTitleColor: value("heroTitleColor"),
    heroImage: value("heroImageUrl") || state.content?.heroImage, loyaltyTitle: value("loyaltyTitle"),
    loyaltyDescription: value("loyaltyDescription"), loyaltyImage: value("loyaltyImageUrl") || state.content?.loyaltyImage,
    contactAddress: value("contactAddress"), contactHours: value("contactHours"), contactPhone: value("contactPhone"),
  };
  preview.innerHTML = settingsPreviewMarkup(next);
  const heroFile = form.elements.heroImageFile?.files?.[0];
  const loyaltyFile = form.elements.loyaltyImageFile?.files?.[0];
  for (const [file, selector] of [[heroFile, ".settings-preview-hero"], [loyaltyFile, ".settings-preview-loyalty img"]]) {
    if (!file || !file.type.startsWith("image/")) continue;
    const url = URL.createObjectURL(file);
    const node = preview.querySelector(selector);
    if (node) {
      if (selector.endsWith("hero")) node.style.backgroundImage = `linear-gradient(90deg,#153f30e8 0%,#153f3090 48%,#153f301f 100%),url('${url}')`;
      else node.src = url;
    }
  }
}
function modeButton(paused) {
  const title = paused ? "Возобновить работу сайта" : "Приостановить работу сайта";
  const hint = paused ? "Посетители видят сообщение о разработке и кнопку заказа через UDS."
    : "При паузе посетители смогут заказать через UDS. Админка останется доступна.";
  return stack(btn("toggleSite", title, "", "", paused ? "primary" : "danger"), '<small>' + hint + '</small>');
}
actions.toggleSite = async () => {
  const paused = !state.sitePaused;
  if (!confirm(paused ? "Приостановить работу сайта? Заказы и бронирования на сайте станут недоступны."
    : "Открыть сайт для посетителей?")) return;
  const current = state;
  const result = await api("admin/settings", { sitePaused: paused }, current.revision);
  if (current !== state) return;
  state.sitePaused = result.sitePaused;
  state.revision = result.revision;
  $("#siteMode").innerHTML = modeButton(state.sitePaused);
  toast(paused ? "Работа сайта приостановлена" : "Сайт открыт");
};
function settings() {
  const i = state.integrations;
  const c = state.content || {};
  const cmsImage = (key, title, value) => {
    const guidance = key === "heroImage"
      ? "Рекомендуемый размер 1200×800 px · соотношение 3:2. Изображение заполняет первый экран, края могут слегка обрезаться."
      : "Рекомендуемый размер 1200×750 px · соотношение 8:5. Изображение заполняет блок бонусной программы, края могут слегка обрезаться.";
    return stack(
      thumb(value) + input(key + "Url", title + " · ссылка", value?.startsWith("data:") ? "" : value, "text", 'placeholder="https://…"'),
      `<label>${title} · загрузить до 4 МБ<input type="file" name="${key}File" accept="image/png,image/jpeg,image/webp,image/gif"></label>`,
      `<small class="image-guidance">${guidance}</small>`
    );
  };
  return grid(
    card(
      `<form class="settings-editor-form">` + stack(
        "<h2>Главная страница сайта</h2>",
        '<div id="siteMode">' + modeButton(state.sitePaused) + '</div>',
        area("notice", "Объявление над содержимым сайта", state.notice, 300),
        checkButton("notice"),
        checkbox("acceptOrders", "Принимать заказы", state.acceptOrders),
        "<h2>Контент витрины</h2>",
        input("heroEyebrow", "Подзаголовок первого экрана", c.heroEyebrow, "text", 'maxlength="160"'),
        checkButton("heroEyebrow"),
        input("heroEyebrowColor", "Цвет подзаголовка", c.heroEyebrowColor || "#153f30", "color"),
        area("heroDescription", "Описание", c.heroDescription, 1200),
        checkButton("heroDescription"),
        cmsImage("heroImage", "Изображение первого экрана", c.heroImage),
        input("loyaltyTitle", "Заголовок бонусной программы", c.loyaltyTitle, "text", 'maxlength="200"'),
        checkButton("loyaltyTitle"),
        area("loyaltyDescription", "Описание бонусной программы", c.loyaltyDescription, 1600),
        checkButton("loyaltyDescription"),
        cmsImage("loyaltyImage", "Изображение бонусной программы", c.loyaltyImage),
        input("contactAddress", "Адрес", c.contactAddress),
        input("contactPhone", "Телефон", c.contactPhone),
        input("contactHours", "Часы работы", c.contactHours),
        input("bookingHint", "Подсказка для бронирования", c.bookingHint, "text", 'maxlength="300"'),
        checkButton("bookingHint"),
        btn("settings", "Сохранить изменения", "Check", "", "primary")
      ) + `</form>`
    ),
    card(
      `<div class="settings-preview-heading"><div><h2>Предпросмотр главной страницы</h2><p class="hint">Изменения отображаются здесь сразу, но на сайте появятся после сохранения.</p></div><span class="settings-preview-badge">Live preview</span></div><div id="settingsPreview">${settingsPreviewMarkup(c)}</div>`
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
        )
    )
  );
}
async function readCmsImage(form, key, old) {
  const file = form.elements[key + "File"]?.files?.[0];
  if (!file) return form.elements[key + "Url"]?.value || old || "";
  return imageData(file);
}
actions.settings = async () => {
  const form = content.querySelector(".settings-editor-form");
  const c = state.content || {};
  const orderSound = form.querySelector("[name=orderSound]")?.value || state.orderSound || "classic";
  await mutate(
    "settings",
    {
      notice: form.querySelector("[name=notice]").value,
      acceptOrders: form.querySelector("[name=acceptOrders]").checked,
      orderSound,
      content: {
        heroEyebrow: form.querySelector("[name=heroEyebrow]").value,
        heroTitle: c.heroTitle || "",
        heroEyebrowColor: form.querySelector("[name=heroEyebrowColor]").value,
        heroTitleColor: c.heroTitleColor || "#000000",
        heroDescription: form.querySelector("[name=heroDescription]").value,
        heroImage: await readCmsImage(form, "heroImage", c.heroImage),
        loyaltyTitle: form.querySelector("[name=loyaltyTitle]").value,
        loyaltyDescription: form.querySelector("[name=loyaltyDescription]").value,
        loyaltyImage: await readCmsImage(form, "loyaltyImage", c.loyaltyImage),
        contactAddress: form.querySelector("[name=contactAddress]").value,
        contactPhone: form.querySelector("[name=contactPhone]").value,
        contactHours: form.querySelector("[name=contactHours]").value,
        bookingHint: form.querySelector("[name=bookingHint]").value,
      },
    },
    state.revision
  );
};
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
