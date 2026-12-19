const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");
const ai = require("./ai");

const { fail, customer, email } = require("./common");
const { cors, limit, staff, operator } = require("./control");
const renderUrl = process.env.RENDER_EXTERNAL_URL;
const production = process.env.NODE_ENV === "production" || Boolean(renderUrl);
let servePanel;
const embeddedAdminFiles = {"/index.html":"<!doctype html>\n<html lang=\"ru\">\n  <head>\n    <meta charset=\"utf-8\" />\n    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\n    <title>Макошь · Управление кафе</title>\n    <link rel=\"stylesheet\" href=\"./style.css\" />\n    <link rel=\"icon\" href=\"data:,\" />\n    <script defer src=\"./config.js\"></script>\n    <script defer src=\"./app.js\"></script>\n  </head>\n  <body>\n    <div id=\"login\">\n      <section class=\"signin\">\n        <div class=\"cover\">\n          <div class=\"brand\"></div>\n          <div class=\"motto\">Кафе<br />в Зернограде</div>\n          <div class=\"photo\"><img alt=\"\" /></div>\n        </div>\n        <form id=\"auth\">\n          <small>МАКОШЬ &nbsp; / &nbsp; УПРАВЛЕНИЕ КАФЕ</small>\n          <h1>Вход в панель</h1>\n          <label>Электронная почта или телефон<input name=\"login\" required autocomplete=\"username\" /></label>\n          <label\n            >Пароль<input type=\"password\" name=\"password\" required autocomplete=\"current-password\"\n          /></label>\n          <button type=\"submit\" class=\"primary\">Войти</button>\n          <div role=\"alert\" id=\"authError\"></div>\n        </form>\n      </section>\n    </div>\n    <div id=\"shell\" hidden>\n      <aside>\n        <div class=\"brand\"></div>\n        <nav></nav>\n      </aside>\n      <button id=\"veil\" aria-label=\"Закрыть меню\"></button>\n      <main>\n        <header>\n          <button class=\"plain mobile\" id=\"hamb\" aria-label=\"Меню\"></button\n          ><a class=\"site\" target=\"_blank\" rel=\"noopener\"></a>\n          <div class=\"push\"></div>\n          <div id=\"identity\"></div>\n          <button class=\"plain\" id=\"exit\" title=\"Выйти\" aria-label=\"Выйти\"></button>\n        </header>\n        <section class=\"workspace\">\n          <div class=\"row heading\">\n            <h1></h1>\n            <div class=\"push\"></div>\n            <span id=\"sync\"></span><button id=\"reload\" title=\"Обновить\" aria-label=\"Обновить\"></button>\n          </div>\n          <div id=\"content\"></div>\n        </section>\n      </main>\n    </div>\n    <dialog></dialog>\n    <div id=\"toast\" role=\"status\" hidden></div>\n  </body>\n</html>\n","/app.js":"\"use strict\";\nconst $ = (s) => document.querySelector(s),\n  content = $(\"#content\"),\n  modal = $(\"dialog\");\nconst esc = (v) =>\n  String(v ?? \"\").replace(\n    /[&<>\"']/g,\n    (c) => ({ \"&\": \"&amp;\", \"<\": \"&lt;\", \">\": \"&gt;\", '\"': \"&quot;\", \"'\": \"&#39;\" })[c]\n  );\nconst icon = (name) => `<svg aria-hidden=\"true\"><use href=\"./icons.svg#${name}\"/></svg>`;\nconst rub = (x) => Number(x).toLocaleString(\"ru-RU\") + \" ₽\";\nconst date = (x) =>\n  x ? new Date(x).toLocaleString(\"ru-RU\", { dateStyle: \"short\", timeStyle: \"short\" }) : \"—\";\nconst roles = { admin: \"Администратор\", editor: \"Редактор\", operator: \"Оператор\" };\nconst orderGroups = {\n  active: [[\"new\", \"Новые\", \"Новых заказов нет\"], [\"in_progress\", \"В работе\", \"Нет заказов в работе\"], [\"delivering\", \"В доставке\", \"Нет заказов в доставке\"]],\n  history: [[\"cancelled\", \"Отменённые\", \"Нет отменённых заказов\"], [\"returned\", \"Возвраты\", \"Возвратов нет\"]],\n  completed: [[\"completed\", \"Завершённые\", \"Нет завершённых заказов\"]]\n};\nconst boardTabs = { active: \"Основное\", history: \"Отменена и возврат\", completed: \"Завершённые\" };\nconst boardLabels = { new: \"Новый\", in_progress: \"В работе\", delivering: \"В доставке\", completed: \"Завершён\", cancelled: \"Отменён\", returned: \"Возврат\" };\nconst boardTotal = (counts, key) => orderGroups[key].reduce((n, [status]) => n + counts[status], 0);\nfunction orderBoard(data, view, limit, esc, panel, archive) {\n  const { counts, orders } = data;\n  const tabs = (archive ? [\"active\", \"history\", \"completed\"] : [\"active\", \"history\"]).map(key =>\n    `<button type=\"button\" data-view=\"${key}\" aria-pressed=\"${key === view}\">${boardTabs[key]}<span>${boardTotal(counts, key)}</span></button>`\n  ).join(\"\");\n  const card = (o) => {\n    const number = esc(String(o.id).slice(0, 8));\n    const time = new Date(o.createdAt);\n    const stamp = Number.isNaN(time.getTime()) ? \"—\" : time.toLocaleString(\"ru-RU\", {\n      day: \"2-digit\", month: \"short\", hour: \"2-digit\", minute: \"2-digit\"\n    });\n    const details = panel\n      ? `<button type=\"button\" data-action=\"order\" data-id=\"${esc(o.id)}\" aria-label=\"Открыть заказ № ${number}\">Подробнее</button>`\n      : `<details><summary>Подробнее</summary><div>${esc(o.userEmail)}<br>${esc(o.address || \"Адрес не указан\")}<br>${esc(o.comment)}${o.redeemedPoints ? \"<br>Списано баллов \" + esc(o.redeemedPoints) : \"\"}</div></details>`;\n    return `<article class=\"ob-ticket\" data-order=\"${esc(o.id)}\">\n      <div class=\"ob-line\"><strong>№ ${number}</strong><time>${esc(stamp)}</time></div>\n      <div class=\"ob-guest\">${esc(o.userName || \"Гость\")}</div>\n      ${o.phone ? `<div class=\"ob-phone\">${esc(o.phone)}</div>` : \"\"}\n      <div class=\"ob-items\">${esc(o.items || \"Состав не указан\")}</div>\n      <div class=\"ob-line ob-value\"><strong>${esc(rub(o.payable ?? o.total ?? 0))}</strong>${panel ? details : \"\"}</div>\n      ${panel ? \"\" : details}\n      <label class=\"ob-status\"><span>Статус</span>\n      <select aria-label=\"Статус заказа № ${number}\" data-current=\"${o.status}\">\n        ${Object.entries(boardLabels).map(([key, name]) =>\n          `<option value=\"${key}\"${key === o.status ? \" selected\" : \"\"}>${name}</option>`).join(\"\")}\n      </select></label>\n    </article>`;\n  };\n  const columns = orderGroups[view].map(([key, title, empty]) => {\n    const list = orders.filter(o => o.status === key);\n    const count = counts[key];\n    return `<section class=\"ob-lane\" data-group=\"${key}\" aria-label=\"${title}\">\n      <div class=\"ob-title\"><h2>${title}</h2><b>${count}</b></div>\n      ${list.length ? list.map(card).join(\"\") : `<div class=\"ob-empty\">${empty}</div>`}\n      ${count > list.length ? `<button type=\"button\" data-more=\"${limit + 50}\">Показать ещё · ${count - list.length}</button>` : \"\"}\n    </section>`;\n  }).join(\"\");\n  return `<div class=\"ob\">\n    <div class=\"ob-head\"><div class=\"ob-tabs\" role=\"group\" aria-label=\"Группы заказов\">${tabs}</div>\n    ${archive ? \"\" : '<a href=\"#adminOrders\">Все заказы →</a>'}</div>\n    <div class=\"ob-alert\" role=\"alert\" hidden></div>\n    <div class=\"ob-grid ob-${view}\">${columns}</div>\n  </div>`;\n}\nfunction boardChange(select) {\n  const status = select.value;\n  const expectedStatus = select.dataset.current;\n  const orderId = select.closest(\"[data-order]\").dataset.order;\n  select.value = expectedStatus;\n  select.blur();\n  if (status === expectedStatus) return;\n  if ([\"completed\", \"cancelled\", \"returned\"].includes(status) &&\n      !confirm(`Изменить статус заказа № ${orderId.slice(0,8)} на «${boardLabels[status]}»?`)) return;\n  return { orderId, status, expectedStatus };\n}\n\nconst statuses = boardLabels;\nconst segments = { all: \"Все подписчики\", buyers: \"С заказами\", inactive: \"Без заказов за 30 дней\" };\nconst states = {\n  queued: \"В очереди\",\n  sending: \"Отправляется\",\n  accepted: \"Принято провайдером\",\n  failed: \"Ошибка\",\n  cancelled: \"Отменено\",\n  skipped: \"Пропущено\",\n};\nconst pages = [\n  [\"adminDashboard\", \"Дашборд\", \"LayoutDashboard\", \"*\", \"Обзор\"],\n  [\"adminStatistics\", \"Статистика\", \"ChartNoAxesCombined\", \"operator\"],\n  [\"adminOperations\", \"Операции\", \"History\"],\n  [\"adminClients\", \"Клиенты\", \"Users\", \"operator\", \"Работа с гостями\"],\n  [\"adminCampaigns\", \"Рассылки\", \"Mail\"],\n  [\"adminOrders\", \"Заказы\", \"ClipboardList\", \"operator\"],\n  [\"support\", \"Сообщения\", \"MessagesSquare\", \"operator\"],\n  [\"adminProducts\", \"Товары и услуги\", \"UtensilsCrossed\", \"editor\", \"Контент\"],\n  [\"adminNews\", \"Новости\", \"Newspaper\", \"editor\"],\n  [\"adminCertificates\", \"Сертификаты\", \"Ticket\", \"*\"],\n  [\"adminSecurity\", \"Безопасность\", \"ShieldCheck\"],\n  [\"adminAI\", \"UDS AI\", \"Sparkles\", \"*\"],\n  [\"adminExtensions\", \"Расширения\", \"Blocks\", \"*\"],\n  [\"adminSettings\", \"Настройки\", \"Settings\"],\n];\nlet token = \"\",\n  me,\n  page,\n  epoch = 0,\n  toastTimer,\n  tab = \"menu\",\n  filter = \"\",\n  term = \"\",\n  thread = \"\",\n  busy = false,\n  period = \"month\",\n  profileId = \"\",\n  userTurnoverPeriod = \"month\";\nconst admin = () => me?.role === \"admin\";\nconst allowed = ([, , , role]) => admin() || role === \"*\" || role === me?.role;\nconst api = async (path, body, revision, method = body ? \"POST\" : \"GET\") => {\n  const headers = {};\n  if (token) headers.Authorization = \"Bearer \" + token;\n  if (revision) headers[\"If-Match\"] = '\"' + revision + '\"';\n  if (body) headers[\"Content-Type\"] = \"application/json\";\n  const session = token;\n  const response = await fetch(API + \"/api/\" + path, {\n    method,\n    headers,\n    credentials: \"omit\",\n    body: body ? JSON.stringify(body) : undefined,\n    // Вход не должен оставлять кнопку заблокированной при недоступном API.\n    signal: AbortSignal.timeout(path === \"login\" ? 15000 : 100000),\n  }).catch(() => {\n    throw Error(\"Сервер недоступен. Проверьте подключение.\");\n  });\n  const data = await response.json().catch(() => ({}));\n  if (session !== token) throw Error(\"Сессия изменена.\");\n  if (response.status === 404 && path === \"login\") {\n    throw Error(\"Адрес API не найден. Проверьте /api/health и запуск основного сервера в Render.\");\n  }\n  if (!response.ok) {\n    if (response.status === 401 && token) signOut(\"Войдите снова.\");\n    throw Error(data.error || \"Ошибка \" + response.status);\n  }\n  return data;\n};\nconst get = (route) => api(\"admin/\" + route);\nfunction toast(text) {\n  const box = $(\"#toast\");\n  box.hidden = false;\n  box.textContent = text;\n  clearTimeout(toastTimer);\n  toastTimer = setTimeout(() => (box.hidden = true), 4500);\n}\nfunction error(e) {\n  if (modal.open) modal.querySelector(\".error\").textContent = e.message;\n  else toast(e.message);\n}\nconst btn = (action, title, ico = \"\", id = \"\", cls = \"\") =>\n  `<button type=\"button\" class=\"${cls}\" data-action=\"${action}\" data-id=\"${esc(id)}\" title=\"${esc(title)}\" aria-label=\"${esc(title)}\">${ico ? icon(ico) : \"\"}${cls.includes(\"plain\") ? \"\" : esc(title)}</button>`;\nconst edit = (action, id) => btn(action, \"Изменить\", \"Pencil\", id, \"plain\");\nconst del = (action, id) => btn(action, \"Удалить\", \"Trash2\", id, \"plain danger\");\nconst empty = (text, ico = \"Layers\") => `<div class=\"empty\">${icon(ico)}${esc(text)}</div>`;\nconst card = (body, cls = \"\") => `<section class=\"card ${cls}\">${body}</section>`;\nconst row = (body, cls = \"\") => `<div class=\"row ${cls}\">${body}</div>`;\nconst line = (body) => row(body, \"item\");\nconst info = (title, sub = \"\") =>\n  `<div class=\"fill\"><strong>${esc(title)}</strong><div class=\"meta\">${esc(sub)}</div></div>`;\nconst pill = (label, on = true) => `<span class=\"pill ${on ? \"\" : \"off\"}\">${esc(label)}</span>`;\nconst input = (name, title, value = \"\", type = \"text\", attrs = \"\") =>\n  `<label>${title}<input name=\"${name}\" type=\"${type}\" value=\"${esc(value)}\" ${attrs}></label>`;\nconst area = (name, title, value = \"\", max = 4000) =>\n  `<label>${title}<textarea name=\"${name}\" maxlength=\"${max}\">${esc(value)}</textarea></label>`;\nconst checkbox = (name, title, value) =>\n  `<label class=\"check\"><input name=\"${name}\" type=\"checkbox\" ${value ? \"checked\" : \"\"}>${title}</label>`;\nconst options = (items, selected) =>\n  Object.entries(items)\n    .map(([v, t]) => `<option value=\"${esc(v)}\" ${v === selected ? \"selected\" : \"\"}>${esc(t)}</option>`)\n    .join(\"\");\nconst select = (name, title, items, selected) =>\n  `<label>${title}<select name=\"${name}\" required>${options(items, selected)}</select></label>`;\nconst grid = (...fields) => `<div class=\"grid\">${fields.join(\"\")}</div>`;\nconst stack = (...fields) => `<div class=\"stack\">${fields.join(\"\")}</div>`;\nconst save = (title = \"Сохранить\") => `<button class=\"primary\">${title}</button>`;\nconst tabs = (choices) =>\n  row(\n    Object.entries(choices)\n      .map(([key, title]) => btn(\"tab\", title, \"\", key, tab === key ? \"selected\" : \"\"))\n      .join(\"\"),\n    \"tabbar\"\n  );\nconst img = (value) => {\n  try {\n    const u = new URL(value, API);\n    return [\"https:\", \"data:\"].includes(u.protocol) || u.origin === API ? esc(u.href) : \"\";\n  } catch {\n    return \"\";\n  }\n};\nconst thumb = (value) => (value ? `<img loading=\"lazy\" class=\"thumb\" src=\"${img(value)}\" alt=\"\">` : \"\");\nfunction popup(title, body, submit, label) {\n  modal.innerHTML =\n    row(`<h2>${esc(title)}</h2>${btn(\"close\", \"Закрыть\", \"X\", \"\", \"plain\")}`, \"title spread\") +\n    `<div class=\"inside\">${submit ? `<form>${body}<div role=\"alert\" class=\"error\"></div>${save(label)}</form>` : body + '<div role=\"alert\" class=\"error\"></div>'}</div>`;\n  if (submit)\n    modal.querySelector(\"form\").onsubmit = async (e) => {\n      e.preventDefault();\n      const form = e.target,\n        button = form.querySelector(\".primary\");\n      if (button.disabled) return;\n      button.disabled = true;\n      try {\n        await submit(Object.fromEntries(new FormData(form)), form);\n      } catch (e) {\n        error(e);\n      } finally {\n        button.disabled = false;\n      }\n    };\n  if (!modal.open) modal.showModal();\n  modal.scrollTop = 0;\n}\nasync function mutate(route, data, rev, method) {\n  await api(\"admin/\" + route, data, rev, method);\n  modal.close();\n  toast(\"Изменения сохранены\");\n  if (route === \"settings\") {\n    const stamp = String(Date.now());\n    try { localStorage.setItem(\"makosh:cms-updated\", stamp); } catch {}\n    if (\"BroadcastChannel\" in window) {\n      const channel = new BroadcastChannel(\"makosh-cms\");\n      channel.postMessage({ type: \"updated\", stamp });\n      channel.close();\n    }\n  }\n  await load();\n}\nasync function remove(route, rev, label) {\n  if (confirm(\"Удалить «\" + label + \"»?\")) await mutate(route, null, rev, \"DELETE\");\n}\nconst actions = {\n  close: () => modal.close(),\n  tab: (id) => {\n    tab = id;\n    term = \"\";\n    filter = \"\";\n    paint();\n  },\n};\ndocument.addEventListener(\"click\", async (e) => {\n  const b = e.target.closest(\"[data-action]\");\n  if (!b || b.disabled) return;\n  b.disabled = true;\n  try {\n    await actions[b.dataset.action](b.dataset.id, b);\n  } catch (e) {\n    error(e);\n  } finally {\n    b.disabled = false;\n  }\n});\nfor (const el of document.querySelectorAll(\".brand\")) el.innerHTML = icon(\"Wheat\") + \"Макошь\";\n$(\".photo img\").src = API + \"/assets/hero.jpg\";\n$(\".site\").href = API;\n$(\".site\").innerHTML = icon(\"Store\") + \"Открыть сайт\" + icon(\"ExternalLink\");\n$(\"#exit\").innerHTML = icon(\"LogOut\");\n$(\"#reload\").innerHTML = icon(\"RefreshCw\");\n$(\"#hamb\").innerHTML = icon(\"Menu\");\n$(\"#hamb\").onclick = () => $(\"#shell\").classList.add(\"open\");\n$(\"#veil\").onclick = () => $(\"#shell\").classList.remove(\"open\");\n$(\"nav\").onclick = $(\"#veil\").onclick;\nfunction makeOrderTone(rate) {\n  const pcm = new Float32Array(Math.round(rate * 1.08));\n  // Два коротких импульса и более длинный ответ.\n  for (const [at, hz, duration] of [[0, 987.77, .135], [.205, 987.77, .135], [.425, 1318.51, .28]]) {\n    for (let i = 0; i < (duration + .24) * rate; i++) {\n      const t = i / rate, phase = 2 * Math.PI * hz * t;\n      const envelope = Math.min(1, t / .006) * (.71 + .29 * Math.exp(-t * 35)) *\n        Math.exp(-Math.max(0, t - duration) * 32);\n      pcm[Math.round(at * rate) + i] += envelope * (\n        .55 * Math.sin(phase) + .13 * Math.sin(phase * 2) +\n        .07 * Math.sin(phase * 3) + .08 * Math.sin(phase * .5)\n      );\n    }\n  }\n  return pcm;\n}\n\nfunction normalizeOrderData(raw) {\n  const source = raw && typeof raw === \"object\" && raw.data && typeof raw.data === \"object\" ? raw.data : raw;\n  const payload = Array.isArray(source) ? { orders: source } : source && typeof source === \"object\" ? source : {};\n  const list = Array.isArray(payload.orders) ? payload.orders : Array.isArray(payload.items) ? payload.items : [];\n  const normalizeStatus = (status) => {\n    if (status === \"pending\") return \"new\";\n    if (status === \"confirmed\") return \"in_progress\";\n    return status || \"new\";\n  };\n  const orders = list.map((order) => ({\n    ...order,\n    id: String(order.id || order.orderId || \"\"),\n    status: normalizeStatus(order.status),\n    items: order.items || order.itemsLabel || \"Состав заказа не указан\",\n  }));\n  const counts = { new: 0, in_progress: 0, delivering: 0, completed: 0, cancelled: 0, returned: 0 };\n  let turnover = 0;\n  let returnedSum = 0;\n  for (const order of orders) {\n    if (Object.hasOwn(counts, order.status)) counts[order.status] += 1;\n    const amount = Number(order.payable ?? order.total) || 0;\n    if (order.status === \"returned\") returnedSum += amount;\n    else if (order.status !== \"cancelled\") turnover += amount;\n  }\n  const site = {\n    orderCount: Number(payload.site?.orderCount) || orders.length,\n    turnover: Number(payload.site?.turnover) || turnover,\n    returns: Number(payload.site?.returns) || counts.returned,\n    returnedSum: Number(payload.site?.returnedSum) || returnedSum,\n    ...(payload.site || {}),\n  };\n  return {\n    ...payload,\n    orders,\n    counts: { ...counts, ...(payload.counts || {}) },\n    site,\n    statusSummary: payload.statusSummary || {},\n  };\n}\n\nfunction createOrderBell(read, message, refresh) {\n  const key = \"makosh:order-audio:v1\";\n  let context, buffer, source, muted = false, previous, previousLatest, timer, generation = 0;\n  let active = false, offline = false;\n  const controls = document.createElement(\"div\");\n  controls.className = \"order-bell\";\n  controls.innerHTML = '<button type=\"button\" class=\"bell-switch\"></button><button type=\"button\" class=\"bell-test\">Проверить</button>';\n  const [toggle, test] = controls.querySelectorAll(\"button\");\n  function setting() {\n    try { muted = localStorage.getItem(key) === \"off\"; } catch {}\n  }\n  setting();\n  function draw() {\n    const on = !muted && context?.state === \"running\";\n    toggle.textContent = offline ? \"Нет связи\" : on ? \"Звук вкл.\" : muted ? \"Звук выкл.\" : \"Включить звук\";\n    toggle.setAttribute(\"aria-pressed\", String(on));\n    toggle.title = on ? \"Отключить звук новых заказов\" : \"Включить звук новых заказов\";\n    test.title = \"Прослушать сигнал нового заказа\";\n  }\n  function prepare() {\n    try {\n      if (!context || context.state === \"closed\") {\n        const Audio = window.AudioContext || window.webkitAudioContext;\n        context = new Audio();\n        context.onstatechange = draw;\n        const samples = makeOrderTone(context.sampleRate);\n        buffer = context.createBuffer(1, samples.length, context.sampleRate);\n        buffer.copyToChannel(samples, 0);\n      }\n      if (context.state !== \"running\") context.resume().then(draw, draw);\n    } catch { context = null; }\n    draw();\n  }\n  function play() {\n    if (!context || !buffer || context.state !== \"running\") return false;\n    try {\n      source?.stop();\n      source = context.createBufferSource();\n      source.buffer = buffer;\n      source.connect(context.destination);\n      source.start();\n      return true;\n    } catch { return false; }\n  }\n  function prime() {\n    if (!muted) prepare();\n  }\n  toggle.onclick = () => {\n    muted = !muted && context?.state === \"running\";\n    if (muted) source?.stop();\n    else prepare();\n    try { localStorage.setItem(key, muted ? \"off\" : \"on\"); } catch {}\n    draw();\n  };\n  test.onclick = () => {\n    prepare();\n    setTimeout(() => {\n      if (active && !play()) message(\"Разрешите звук для сайта в браузере.\");\n    }, 100);\n  };\n  function unlock(e) {\n    if (active && !muted && context?.state !== \"running\" && !controls.contains(e.target)) prepare();\n  }\n  window.addEventListener(\"pointerdown\", unlock);\n  window.addEventListener(\"keydown\", unlock);\n  window.addEventListener(\"storage\", (e) => {\n    if (e.key !== key) return;\n    setting();\n    if (muted) source?.stop();\n    draw();\n  });\n  async function check(version) {\n    if (!active || version !== generation) return;\n    try {\n      const { total, latest } = await read();\n      if (!active || version !== generation) return;\n      if (!Number.isSafeInteger(total) || total < 0) throw Error();\n      const delta = previous == null ? 0 : total - previous;\n      const latestChanged = previousLatest != null && latest != null && latest !== previousLatest;\n      previous = total;\n      previousLatest = latest;\n      offline = false;\n      if (delta > 0 || latestChanged) {\n        const label = delta === 1 ? \"Новый заказ № \" + String(latest).slice(0, 8) : \"Новых заказов — \" + delta;\n        const ring = () => {\n          if (!active || version !== generation || muted || context?.state !== \"running\") return;\n          // Не повторяем сигнал во второй вкладке того же браузера.\n          try { if (localStorage.getItem(key + \":last\") === latest) return; } catch {}\n          if (play()) {\n            try { localStorage.setItem(key + \":last\", latest); } catch {}\n          }\n        };\n        if (navigator.locks) navigator.locks.request(key, ring).catch(ring);\n        else ring();\n        message(label + (!muted && context?.state !== \"running\" ? \" · Нажмите «Включить звук»\" : \"\"));\n        refresh();\n      }\n    } catch {\n      if (!active || version !== generation) return;\n      offline = true;\n    }\n    draw();\n    timer = setTimeout(() => check(version), offline ? 8000 : 3000);\n  }\n  function stop() {\n    generation++;\n    active = false;\n    previous = undefined;\n    previousLatest = undefined;\n    clearTimeout(timer);\n    controls.remove();\n    source?.stop();\n    source = null;\n  }\n  function start(container) {\n    container.append(controls);\n    if (active) return;\n    active = true;\n    offline = false;\n    draw();\n    check(++generation);\n  }\n  return { start, stop, prime };\n}\n\nconst orderBell = createOrderBell(\n  async () => {\n    let raw;\n    try {\n      raw = await get(\"orders?watch=1\");\n    } catch {\n      // Older deployments may not have the lightweight watch endpoint yet.\n      raw = await get(\"orders?period=\" + encodeURIComponent(period));\n    }\n    if (Number.isSafeInteger(raw?.total)) return raw;\n    const normalized = normalizeOrderData(raw);\n    return { total: normalized.orders.length, latest: normalized.orders[0]?.id || null };\n  },\n  toast,\n  () => {\n    if (!busy && !modal.open && !pauseRefresh() && [\"adminDashboard\", \"adminOrders\", \"adminOperations\"].includes(page)) load(true);\n  }\n);\nfunction signOut(message = \"\") {\n  orderBell.stop();\n  token = \"\";\n  me = null;\n  epoch++;\n  state = {};\n  thread = \"\";\n  content.innerHTML = \"\";\n  modal.close();\n  modal.innerHTML = \"\";\n  $(\"#shell\").hidden = true;\n  $(\"#login\").hidden = false;\n  $(\"#authError\").textContent = message;\n}\n$(\"#exit\").onclick = async () => {\n  try {\n    await api(\"logout\", {});\n  } catch (e) {\n    toast(e.message);\n  } finally {\n    signOut();\n  }\n};\nlet loginBusy = false;\n$(\"#auth\").onsubmit = async (e) => {\n  e.preventDefault();\n  if (loginBusy) return;\n  const form = e.target,\n    b = form.querySelector(\"button\"),\n    { login, password } = Object.fromEntries(new FormData(form));\n  loginBusy = true;\n  b.disabled = true;\n  b.textContent = \"Вход…\";\n  b.setAttribute(\"aria-busy\", \"true\");\n  $(\"#authError\").textContent = \"\";\n  try {\n    orderBell.prime();\n    const result = await api(\"login\", {\n      [login.includes(\"@\") ? \"email\" : \"phone\"]: login,\n      password,\n      staff: true,\n    });\n    token = result.token;\n    me = result.user;\n    if (admin() || me.role === \"operator\") orderBell.start($(\".heading\"));\n    form.reset();\n    $(\"#identity\").innerHTML =\n      `<span class=\"avatar\">${esc(me.name[0])}</span><div>${esc(me.name)}<br><small>${roles[me.role]}</small></div>`;\n    $(\"#shell\").hidden = false;\n    $(\"#login\").hidden = true;\n    route();\n  } catch (e) {\n    $(\"#authError\").textContent = e.message;\n  } finally {\n    loginBusy = false;\n    b.disabled = false;\n    b.textContent = \"Войти\";\n    b.removeAttribute(\"aria-busy\");\n  }\n};\nlet state = {};\nfunction route() {\n  if (!me) return;\n  modal.close();\n  term = \"\";\n  filter = \"\";\n  thread = \"\";\n  tab = \"menu\";\n  boardView = \"active\";\n  boardLimit = 50;\n  const hash = location.hash.slice(1);\n  profileId = hash.startsWith(\"adminUser/\") ? decodeURIComponent(hash.slice(\"adminUser/\".length)) : \"\";\n  if (!profileId) userTurnoverPeriod = \"month\";\n  const current = profileId\n    ? [\"adminUser\", \"Профиль клиента\", \"UserRound\", \"operator\"]\n    : pages.find((p) => p[0] === hash && allowed(p)) || pages[0];\n  page = current[0];\n  document.title = current[1] + \" · Макошь\";\n  $(\".heading h1\").textContent = current[1];\n  $(\"nav\").innerHTML = pages\n    .map(\n      (p) =>\n        (p[4] ? `<small>${p[4]}</small>` : \"\") +\n        (allowed(p)\n          ? `<a href=\"#${p[0]}\" class=\"${page === p[0] ? \"active\" : \"\"}\">${icon(p[2])}${p[1]}${p[0] === \"adminCampaigns\" ? \"<b>New</b>\" : \"\"}</a>`\n          : \"\")\n    )\n    .join(\"\");\n  window.scrollTo(0, 0);\n  load();\n}\nconst endpoints = {\n  adminOrders: \"orders\",\n  adminStatistics: \"orders\",\n  adminOperations: \"orders\",\n  adminCertificates: \"certificates\",\n  adminProducts: \"menu\",\n  adminNews: \"news\",\n  adminClients: \"users\",\n  adminSettings: \"settings\",\n  adminCampaigns: \"mail\",\n  adminEmployees: \"staff\",\n  adminSecurity: \"staff\",\n  support: \"conversations\",\n};\nfunction pauseRefresh() {\n  const focus = document.activeElement;\n  return content.contains(focus) && (page !== \"adminDashboard\" || focus.matches(\"select\"));\n}\nasync function load(silent = false) {\n  const serial = ++epoch;\n  busy = true;\n  if (!silent) {\n    $(\"#sync\").textContent = \"\";\n    content.innerHTML = empty(\"Загрузка…\", \"RefreshCw\");\n  }\n  try {\n    let next = {};\n    if (page === \"adminDashboard\") {\n      if (me.role === \"editor\") next.news = await get(\"news\");\n      else {\n        const [orders, users] = await Promise.all([\n          get(\"orders?board=\" + boardView + \"&limit=\" + boardLimit + \"&period=\" + encodeURIComponent(period)), get(\"users\")\n        ]);\n        next = { orders: normalizeOrderData(orders), users };\n      }\n    } else if (page === \"adminUser\") next = await get(\"users/\" + encodeURIComponent(profileId));\n    else if (endpoints[page]) {\n      const route = [\"adminOrders\", \"adminStatistics\", \"adminOperations\"].includes(page)\n        ? endpoints[page] + \"?period=\" + encodeURIComponent(period)\n        : endpoints[page];\n      const response = await get(route);\n      next = [\"adminOrders\", \"adminOperations\"].includes(page)\n        ? { orders: normalizeOrderData(response) }\n        : response;\n    }\n    if (serial !== epoch || (silent && (modal.open || pauseRefresh()))) return;\n    const changed = JSON.stringify(next) !== JSON.stringify(state);\n    state = next;\n    if (changed || !silent) paint();\n    const warning = content.querySelector(\".ob-alert\");\n    if (warning) warning.hidden = true;\n    $(\"#sync\").textContent = \"Обновлено в \" + new Date().toLocaleTimeString(\"ru-RU\");\n  } catch (e) {\n    if (serial !== epoch) return;\n    if (silent) {\n      $(\"#sync\").textContent = \"Не удалось обновить\";\n      if (page === \"adminDashboard\") boardError(e.message);\n    }\n    else content.innerHTML = card(empty(e.message, \"CircleAlert\") + btn(\"reload\", \"Повторить\", \"RefreshCw\"));\n  } finally {\n    if (serial === epoch) busy = false;\n  }\n}\nactions.reload = $(\"#reload\").onclick = () => { if (!boardSaving) load(); };\nwindow.onhashchange = route;\nsetInterval(() => {\n  if (!token || document.hidden || busy) return;\n  if (modal.open) {\n    if (thread) readThread().catch(error);\n    else api(\"me\").catch(error);\n    return;\n  }\n  if (\n    [\"adminSettings\", \"adminSecurity\", \"adminEmployees\"].includes(page) ||\n    pauseRefresh()\n  )\n    api(\"me\").catch(error);\n  else load(true);\n}, 10000);\nfunction paint() {\n  const renderer = {\n    adminDashboard: dashboard,\n    adminUser: userProfile,\n    adminStatistics: statistics,\n    adminOrders: orders,\n    adminProducts: products,\n    adminNews: news,\n    adminClients: clients,\n    adminCampaigns: campaigns,\n    support: messages,\n    adminOperations: operations,\n    adminSettings: settings,\n    adminEmployees: employees,\n    adminSecurity: employees,\n    adminCertificates: certificates,\n  }[page];\n  content.innerHTML = renderer\n    ? renderer()\n    : card(\n        empty(\n          page === \"adminFeedback\"\n            ? \"На сайте опубликованы статические отзывы. Приём обращений здесь не подключён.\"\n            : \"Раздел пока не подключён.\",\n          \"Blocks\"\n        )\n      );\n  if ($(\"#search\"))\n    $(\"#search\").oninput = (e) => {\n      term = e.target.value;\n      filterList();\n    };\n  if ($(\"#filter\"))\n    $(\"#filter\").onchange = (e) => {\n      filter = e.target.value;\n      filterList();\n    };\n  filterList();\n  if (page === \"adminCertificates\") wireCertificates();\n}\nfunction filters(placeholder, choices) {\n  return row(\n    `<input type=\"search\" class=\"search\" id=\"search\" value=\"${esc(term)}\" placeholder=\"${placeholder}\" aria-label=\"${placeholder}\">${choices ? `<select aria-label=\"Фильтр\" id=\"filter\">${options(choices, filter)}</select>` : \"\"}`\n  );\n}\nfunction filterList() {\n  const list = content.querySelectorAll(\"[data-filter]\");\n  let count = 0;\n  for (const el of list) {\n    el.hidden = Boolean(\n      (filter && el.dataset.filter !== filter) ||\n      !el.textContent.toLowerCase().includes(term.trim().toLowerCase())\n    );\n    if (!el.hidden) count++;\n  }\n  if ($(\"#noMatch\")) $(\"#noMatch\").hidden = !!count;\n}\nconst filtered = (data, body) => `<div data-filter=\"${esc(data)}\" class=\"item\">${body}</div>`;\nconst noMatch = '<div id=\"noMatch\" class=\"empty\" hidden>Ничего не найдено</div>';\nconst stats = (list) =>\n  `<div class=\"stats\">${list.map(([name, value, ico]) => card(row(`<span class=\"tile\">${icon(ico)}</span>${name}`) + `<div class=\"metric\">${esc(value)}</div>`)).join(\"\")}</div>`;\nlet boardView = \"active\", boardLimit = 50, boardSaving = false;\nfunction dashboard() {\n  const data = state.orders || {};\n  const users = (state.users?.users || []).filter((item) => item.role === \"user\");\n  const turnover = Number(data.site?.turnover) || 0;\n  const ordersCount = Number(data.site?.orderCount) || 0;\n  const returns = Number(data.site?.returns) || 0;\n  const periodLabels = { day: \"День\", week: \"Неделя\", month: \"Месяц\", halfyear: \"Полгода\", year: \"Год\" };\n  const selectedPeriod = periodLabels[period] ? period : \"month\";\n  const periodStart = new Date();\n  if (selectedPeriod === \"day\") periodStart.setHours(0, 0, 0, 0);\n  else if (selectedPeriod === \"week\") {\n    periodStart.setHours(0, 0, 0, 0);\n    const weekday = periodStart.getDay() || 7;\n    periodStart.setDate(periodStart.getDate() - weekday + 1);\n  } else if (selectedPeriod === \"month\") periodStart.setDate(1), periodStart.setHours(0, 0, 0, 0);\n  else if (selectedPeriod === \"halfyear\") {\n    periodStart.setHours(0, 0, 0, 0);\n    periodStart.setDate(1);\n    periodStart.setMonth(periodStart.getMonth() - 5);\n  } else {\n    periodStart.setMonth(0, 1);\n    periodStart.setHours(0, 0, 0, 0);\n  }\n  const newUsers = users.filter((item) => {\n    const created = new Date(item.createdAt || 0);\n    return Number.isFinite(created.getTime()) && created >= periodStart;\n  }).length;\n  const clients = Number(data.site?.clients) || new Set((data.orders || []).map((order) => order.userId || order.userEmail).filter(Boolean)).size;\n  const metric = (label, value) => `<div class=\"home-metric\"><span>${esc(label)}</span><b>${esc(value)}</b></div>`;\n  const statBlock = (iconName, title, body, extra = \"\") =>\n    `<article class=\"home-stat-block\"><div class=\"home-stat-heading\">${icon(iconName)}<span>${esc(title)}</span>${extra}</div>${body}</article>`;\n  const periodTabs = `<div class=\"dashboard-period-tabs\" role=\"tablist\" aria-label=\"Период дашборда\">${Object.entries(periodLabels).map(([key, label]) => `<button type=\"button\" class=\"${key === selectedPeriod ? \"selected\" : \"\"}\" data-action=\"dashboardPeriod\" data-id=\"${key}\" role=\"tab\" aria-selected=\"${key === selectedPeriod}\">${label}</button>`).join(\"\")}</div>`;\n  return `<section class=\"home-dashboard home-dashboard-only\">\n      <div class=\"home-section-heading dashboard-heading\"><h2>Статистика</h2><span>За ${esc(periodLabels[selectedPeriod].toLowerCase())}</span></div>\n      ${periodTabs}\n      <div class=\"home-statistics\">\n        ${statBlock(\"Banknote\", \"Финансы\", metric(\"Оборот\", rub(turnover)) + metric(\"Доход\", rub(turnover)) + metric(\"Скидки\", rub(0) + \" (0%)\"))}\n        ${statBlock(\"Users\", \"Покупатели\", metric(\"Всего за период\", clients) + metric(\"Новые\", newUsers) + metric(\"Всего на сайте\", users.length), '<button class=\"home-chevron\" type=\"button\" aria-label=\"Открыть покупателей\">›</button>')}\n        ${statBlock(\"RefreshCw\", \"Операции\", metric(\"Покупки\", data.site?.purchases || 0) + metric(\"Заказы\", ordersCount) + metric(\"Возвраты\", returns), '<button class=\"home-chevron\" type=\"button\" aria-label=\"Открыть операции\">›</button>')}\n        ${statBlock(\"UserRound\", \"Клиенты\", metric(\"Заказавших\", clients), '<button class=\"home-chevron\" type=\"button\" aria-label=\"Открыть клиентов\">›</button>')}\n      </div>\n      ${orderTable(data, \"Заказы за выбранный период\")}\n  </section>`;\n}\nfunction quickAccess() {\n  const links = [\"adminNews\", \"adminOrders\", \"adminCampaigns\", \"support\"]\n    .map((key) => pages.find((p) => p[0] === key))\n    .filter(allowed);\n  return card(\"<h2>Быстрый доступ</h2>\" + row(links.map(([k, label, i]) =>\n    `<a class=\"btn\" href=\"#${k}\">${icon(i)}${label}</a>`).join(\"\")));\n}\nfunction orderStatusShortcuts(data) {\n  const counts = data?.counts || {};\n  const items = [\n    [\"active\", \"Новые\", Number(counts.new) || 0, \"new\"],\n    [\"active\", \"В работе\", Number(counts.in_progress) || 0, \"in_progress\"],\n    [\"active\", \"В доставке\", Number(counts.delivering) || 0, \"delivering\"],\n    [\"history\", \"Отмененные и возврат\", (Number(counts.cancelled) || 0) + (Number(counts.returned) || 0), \"history\"],\n  ];\n  return `<div class=\"order-status-shortcuts\" aria-label=\"Разделы заказов\">${items.map(([view, title, count, group]) =>\n    `<button type=\"button\" class=\"order-status-shortcut order-status-${group}\" data-view=\"${view}\" data-order-group=\"${group}\"><span>${esc(title)}</span><b>${count}</b></button>`).join(\"\")}</div>`;\n}\nfunction orderTable(data, title = \"Таблица заказов\") {\n  const orders = Array.isArray(data?.orders) ? data.orders : [];\n  const rows = orders.map((o) => {\n    const status = statuses[o.status] || o.status || \"Новый\";\n    return `<tr class=\"item\" data-filter=\"${esc(o.status || \"new\")}\">\n      <td><strong>№ ${esc(String(o.id).slice(0, 8))}</strong><div class=\"meta\">${esc(date(o.createdAt))}</div></td>\n      <td><strong>${esc(o.userName || \"Гость\")}</strong><div class=\"meta\">${esc(o.phone || o.userEmail || \"\")}</div></td>\n      <td class=\"orders-table-items\">${esc(o.items || \"Состав заказа не указан\")}</td>\n      <td><strong>${esc(rub(o.payable ?? o.total ?? 0))}</strong></td>\n      <td>${pill(status, ![\"returned\", \"cancelled\"].includes(o.status))}</td>\n      <td>${o.userId ? btn(\"client\", \"Профиль клиента\", \"UserRound\", o.userId) : \"\"}${btn(\"order\", \"Открыть\", \"ChevronRight\", o.id)}</td>\n    </tr>`;\n  }).join(\"\");\n  return card(`<div class=\"orders-table-heading\"><h2>${esc(title)}</h2><span class=\"meta\">${orders.length} записей</span></div>\n    <div class=\"orders-table-scroll\"><table class=\"orders-table\"><thead><tr><th>Заказ</th><th>Клиент</th><th>Состав</th><th>Сумма</th><th>Статус</th><th></th></tr></thead>\n    <tbody>${rows || `<tr><td colspan=\"6\">${empty(\"Заказов пока нет\", \"ClipboardList\")}</td></tr>`}</tbody></table>${rows ? noMatch : \"\"}</div>`);\n}\nconst certificateTypes = {\n  purchase_sum: \"Сумма покупок\",\n  orders_count: \"Количество заказов\",\n  points: \"Баллы\",\n};\nconst certificateOperators = {\n  gte: \"больше или равно\",\n  gt: \"больше\",\n  lte: \"меньше или равно\",\n  lt: \"меньше\",\n};\nfunction certificateId() {\n  return globalThis.crypto?.randomUUID?.() || \"cert-\" + Date.now() + \"-\" + Math.random().toString(16).slice(2);\n}\nfunction certificateDefault() {\n  return {\n    id: certificateId(),\n    name: \"НОВЫЙ СТАТУС\",\n    discountPercent: 0,\n    redemptionPercent: 0,\n    conditions: [{ id: certificateId(), type: \"purchase_sum\", operator: \"gte\", value: 0 }],\n  };\n}\nfunction certificateCondition(condition, statusId) {\n  const unit = condition.type === \"points\" ? \"баллов\" : condition.type === \"orders_count\" ? \"шт.\" : \"₽\";\n  return `<div class=\"certificate-condition\" data-condition-id=\"${esc(condition.id)}\">\n    <button type=\"button\" class=\"plain danger certificate-remove-condition\" data-cert-action=\"remove-condition\" data-cert-id=\"${esc(statusId)}\" data-condition-id=\"${esc(condition.id)}\" aria-label=\"Удалить условие\">×</button>\n    <span>когда</span>\n    <select data-cert-field=\"condition.type\" aria-label=\"Тип условия\">${options(certificateTypes, condition.type)}</select>\n    <select data-cert-field=\"condition.operator\" aria-label=\"Оператор\">${options(certificateOperators, condition.operator)}</select>\n    <input data-cert-field=\"condition.value\" type=\"number\" min=\"0\" step=\"0.01\" value=\"${esc(condition.value)}\" aria-label=\"Значение условия\">\n    <span class=\"certificate-unit\">${unit}</span>\n    <button type=\"button\" class=\"certificate-or\" data-cert-action=\"add-condition\" data-cert-id=\"${esc(statusId)}\">или...</button>\n  </div>`;\n}\nfunction certificates() {\n  const items = Array.isArray(state.items) ? state.items : [];\n  const rows = items.map((item, index) => `<article class=\"certificate-card\" draggable=\"true\" data-cert-id=\"${esc(item.id)}\">\n    <div class=\"certificate-top\">\n      <div class=\"certificate-field certificate-name\"><label>Название статуса<input data-cert-field=\"name\" value=\"${esc(item.name)}\" maxlength=\"120\"></label></div>\n      <div class=\"certificate-field\"><label>Процент скидки/бонуса<input data-cert-field=\"discountPercent\" type=\"number\" min=\"0\" max=\"100\" step=\"0.01\" value=\"${esc(item.discountPercent)}\"><span class=\"certificate-suffix\">%</span></label></div>\n      <div class=\"certificate-field\"><label>Процент списания<input data-cert-field=\"redemptionPercent\" type=\"number\" min=\"0\" max=\"100\" step=\"0.01\" value=\"${esc(item.redemptionPercent)}\"><span class=\"certificate-suffix\">%</span></label></div>\n      <div class=\"certificate-actions\">\n        <button type=\"button\" class=\"plain certificate-move\" data-cert-action=\"move-up\" data-cert-id=\"${esc(item.id)}\" aria-label=\"Переместить выше\" ${index === 0 ? \"disabled\" : \"\"}>↕</button>\n        <button type=\"button\" class=\"plain danger certificate-delete\" data-cert-action=\"remove-status\" data-cert-id=\"${esc(item.id)}\" aria-label=\"Удалить статус\">${icon(\"Trash2\")}</button>\n        ${index === items.length - 1 ? `<button type=\"button\" class=\"plain certificate-add\" data-cert-action=\"add-status\" aria-label=\"Добавить статус\">${icon(\"Plus\")}</button>` : \"\"}\n      </div>\n    </div>\n    <div class=\"certificate-conditions\">${(item.conditions || []).map((condition) => certificateCondition(condition, item.id)).join(\"\")}</div>\n  </article>`).join(\"\");\n  return `<section class=\"certificate-editor\">\n    <div class=\"certificate-intro\"><div><h2>Статусы лояльности</h2><p class=\"meta\">Настройте условия перехода между статусами и бонусы клиента.</p></div><button type=\"button\" class=\"primary\" data-cert-action=\"add-status\">${icon(\"Plus\")}Добавить статус</button></div>\n    <div class=\"certificate-list\">${rows || empty(\"Добавьте первый статус\", \"Ticket\")}</div>\n    <div class=\"certificate-footer\"><span class=\"meta\">Изменения сохраняются после нажатия кнопки.</span><button type=\"button\" class=\"primary\" data-cert-action=\"save-certificates\">Сохранить изменения</button></div>\n  </section>`;\n}\nfunction wireCertificates() {\n  const editor = content.querySelector(\".certificate-editor\");\n  if (!editor) return;\n  const findStatus = (id) => state.items.find((item) => String(item.id) === String(id));\n  let draggedId = \"\";\n  editor.addEventListener(\"dragstart\", (event) => {\n    const card = event.target.closest(\"[data-cert-id]\");\n    if (!card) return;\n    draggedId = card.dataset.certId;\n    card.classList.add(\"dragging\");\n    event.dataTransfer?.setData(\"text/plain\", draggedId);\n  });\n  editor.addEventListener(\"dragend\", (event) => event.target.closest(\"[data-cert-id]\")?.classList.remove(\"dragging\"));\n  editor.addEventListener(\"dragover\", (event) => event.preventDefault());\n  editor.addEventListener(\"drop\", (event) => {\n    event.preventDefault();\n    const target = event.target.closest(\"[data-cert-id]\");\n    const sourceId = draggedId || event.dataTransfer?.getData(\"text/plain\");\n    if (!target || !sourceId || sourceId === target.dataset.certId) return;\n    const from = state.items.findIndex((item) => String(item.id) === String(sourceId));\n    const to = state.items.findIndex((item) => String(item.id) === String(target.dataset.certId));\n    if (from < 0 || to < 0) return;\n    const [item] = state.items.splice(from, 1);\n    state.items.splice(to, 0, item);\n    draggedId = \"\";\n    paint();\n  });\n  editor.addEventListener(\"input\", (event) => {\n    const field = event.target.closest(\"[data-cert-field]\");\n    const card = event.target.closest(\"[data-cert-id]\");\n    if (!field || !card) return;\n    const item = findStatus(card.dataset.certId);\n    if (!item) return;\n    const key = field.dataset.certField;\n    const condition = event.target.closest(\"[data-condition-id]\");\n    if (condition && key.startsWith(\"condition.\")) {\n      const current = (item.conditions || []).find((x) => String(x.id) === String(condition.dataset.conditionId));\n      if (!current) return;\n      const conditionKey = key.slice(\"condition.\".length);\n      current[conditionKey] = conditionKey === \"value\" ? Number(field.value) : field.value;\n      if (conditionKey === \"type\") {\n        const unit = condition.querySelector(\".certificate-unit\");\n        if (unit) unit.textContent = current.type === \"points\" ? \"баллов\" : current.type === \"orders_count\" ? \"шт.\" : \"₽\";\n      }\n      return;\n    }\n    item[key] = [\"discountPercent\", \"redemptionPercent\"].includes(key) ? Number(field.value) : field.value;\n  });\n  editor.addEventListener(\"change\", (event) => {\n    const field = event.target.closest(\"[data-cert-field]\");\n    const condition = event.target.closest(\"[data-condition-id]\");\n    const card = event.target.closest(\"[data-cert-id]\");\n    if (!field || !condition || !card || !field.dataset.certField.startsWith(\"condition.\")) return;\n    const item = findStatus(card.dataset.certId);\n    const current = item?.conditions?.find((x) => String(x.id) === String(condition.dataset.conditionId));\n    if (current) current[field.dataset.certField.slice(10)] = field.value;\n  });\n  editor.addEventListener(\"click\", async (event) => {\n    const button = event.target.closest(\"[data-cert-action]\");\n    if (!button || button.disabled) return;\n    const action = button.dataset.certAction;\n    const id = button.dataset.certId;\n    const item = findStatus(id);\n    if (action === \"add-status\") state.items.push(certificateDefault());\n    if (action === \"remove-status\") {\n      if (!confirm(\"Удалить этот статус лояльности?\")) return;\n      state.items = state.items.filter((entry) => String(entry.id) !== String(id));\n    }\n    if (action === \"add-condition\" && item) item.conditions.push({ id: certificateId(), type: \"purchase_sum\", operator: \"gte\", value: 0 });\n    if (action === \"remove-condition\" && item && item.conditions.length > 1)\n      item.conditions = item.conditions.filter((entry) => String(entry.id) !== String(button.dataset.conditionId));\n    if (action === \"move-up\" || action === \"move-down\") {\n      const index = state.items.findIndex((entry) => String(entry.id) === String(id));\n      const next = action === \"move-up\" ? index - 1 : index + 1;\n      if (index >= 0 && next >= 0 && next < state.items.length)\n        [state.items[index], state.items[next]] = [state.items[next], state.items[index]];\n    }\n    if (action === \"save-certificates\") {\n      button.disabled = true;\n      try {\n        await api(\"admin/certificates\", { items: state.items }, state.revision);\n        toast(\"Статусы сохранены\");\n        await load();\n      } catch (error) {\n        toast(error.message);\n        button.disabled = false;\n      }\n      return;\n    }\n    paint();\n  });\n}\nfunction boardError(message) {\n  const alert = content.querySelector(\".ob-alert\");\n  if (alert) {\n    alert.hidden = false;\n    alert.textContent = message;\n  } else toast(message);\n}\ncontent.addEventListener(\"input\", (e) => {\n  if (page === \"adminSettings\" && e.target.closest(\".settings-editor-form\")) refreshSettingsPreview();\n});\ncontent.addEventListener(\"change\", (e) => {\n  if (page === \"adminSettings\" && e.target.closest(\".settings-editor-form\")) refreshSettingsPreview();\n});\n\ncontent.addEventListener(\"click\", (e) => {\n  const promo = e.target.closest(\"[data-dashboard-action]\");\n  if (promo) {\n    toast(\"Раздел продвижения будет доступен после подключения интеграции.\");\n    return;\n  }\n  const shortcut = e.target.closest(\".order-status-shortcut\");\n  if (shortcut) {\n    boardView = shortcut.dataset.view || \"active\";\n    boardLimit = 50;\n    return load();\n  }\n  const button = e.target.closest(\".ob [data-view], .ob [data-more]\");\n  if (!button || boardSaving) return;\n  if (button.dataset.view) {\n    if (boardView === button.dataset.view) return;\n    boardView = button.dataset.view;\n    boardLimit = 50;\n  } else boardLimit = Number(button.dataset.more);\n  load();\n});\ncontent.addEventListener(\"change\", async (e) => {\n  const periodSelect = e.target.closest(\"[name=period]\");\n  if (periodSelect) {\n    period = periodSelect.value;\n    return load();\n  }\n  const select = e.target.closest(\".ob select\");\n  if (!select || boardSaving) return;\n  const payload = boardChange(select);\n  if (!payload) return;\n  const session = token;\n  const serial = ++epoch;\n  boardSaving = true;\n  busy = true;\n  content.querySelectorAll(\".ob select, .ob button\").forEach(el => el.disabled = true);\n  try {\n    await api(\"admin/orders/status\", payload);\n    if (session === token) toast(\"Статус изменён · \" + boardLabels[payload.status]);\n  } catch (err) {\n    if (session === token) toast(err.message);\n  } finally {\n    boardSaving = false;\n    if (serial === epoch) await load();\n  }\n});\n\nfunction statistics() {\n  const s = state.site;\n  const periods = { day: \"День\", week: \"Неделя\", month: \"Месяц\", halfyear: \"Полгода\", year: \"Год\" };\n  return stack(\n    row(select(\"period\", \"Период\", periods, period), \"period-picker\"),\n    stats([\n      [\"Все заказы\", s.orderCount, \"ShoppingBag\"],\n      [\"Оборот\", rub(s.turnover), \"Banknote\"],\n      [\"Возвраты\", s.returns, \"History\"],\n      [\"Сумма возвратов\", rub(s.returnedSum), \"Banknote\"],\n    ]),\n    card(\n      \"<h2>Заказы по статусам</h2>\" +\n        Object.entries(state.statusSummary || {})\n          .map(([k, v]) => line(info(statuses[k] || k) + pill(v.count) + \"<b>\" + rub(v.amount) + \"</b>\"))\n          .join(\"\") +\n        '<p class=\"meta\">Количество и сумма заказов за выбранный период.</p>'\n    )\n  );\n}\nfunction products() {\n  const menu = tab === \"menu\",\n    list = menu ? state.items : state.categories;\n  const toolbar = row(\n    tabs({ menu: \"Блюда · \" + state.items.length, categories: \"Категории · \" + state.categories.length }) +\n      btn(menu ? \"dish\" : \"category\", menu ? \"Добавить блюдо\" : \"Создать категорию\", \"Plus\", \"\", \"primary\"),\n    \"spread\"\n  );\n  const choices = Object.fromEntries([\n    [\"\", \"Все категории\"],\n    ...state.categories.map((c) => [c.name, c.name]),\n  ]);\n  const rows = list\n    .map((x) => {\n      const hidden = menu && state.categories.find((c) => c.name === x.cat)?.available === false;\n      const label = menu\n        ? [x.cat, x.tag].filter(Boolean).join(\" · \")\n        : \"Блюд в категории — \" + state.items.filter((p) => p.cat === x.name).length;\n      return filtered(\n        x.cat || \"\",\n        row(\n          (menu ? thumb(x.img) : \"\") +\n            info(x.name, label + \" · Порядок \" + (x.sort || 0)) +\n            (menu ? \"<b>\" + rub(x.price) + \"</b>\" : \"\") +\n            pill(\n              hidden ? \"Категория скрыта\" : x.available === false ? \"Скрыто\" : \"На сайте\",\n              !hidden && x.available !== false\n            ) +\n            edit(menu ? \"dish\" : \"category\", x.id) +\n            del(\"deleteProduct\", x.id)\n        )\n      );\n    })\n    .join(\"\");\n  return stack(toolbar, filters(\"Найти по названию\", menu ? choices : null), card(rows + noMatch));\n}\nconst find = (list, id) => list.find((x) => String(x.id) === id);\nconst position = (x) => input(\"sort\", \"Порядок\", x.sort ?? 0, \"number\", 'min=\"0\" required');\nactions.category = (id) => {\n  const c = find(state.categories, id) || {};\n  popup(\n    id ? \"Изменить категорию\" : \"Новая категория\",\n    input(\"name\", \"Название\", c.name, \"text\", 'required maxlength=\"60\"') +\n      position(c) +\n      checkbox(\"available\", \"Показывать на сайте\", c.available !== false),\n    (d) => mutate(\"categories\", { ...d, id, available: !!d.available }, state.revision)\n  );\n};\nactions.deleteProduct = (id) => {\n  const isDish = tab === \"menu\";\n  return remove(\n    (isDish ? \"menu/\" : \"categories/\") + encodeURIComponent(id),\n    state.revision,\n    find(isDish ? state.items : state.categories, id).name\n  );\n};\nfunction modifier(m = {}) {\n  return row(\n    `<div class=\"fill\">${input(\"mod\", \"Добавка\", m.name, \"text\", 'required maxlength=\"60\"')}</div><div class=\"fill\">${input(\"extra\", \"Цена, ₽\", m.price ?? 0, \"number\", 'min=\"0\" required')}</div>${btn(\"drop\", \"Убрать\", \"X\", \"\", \"plain\")}`,\n    \"modifier\"\n  );\n}\nactions.drop = (_, b) => b.closest(\".modifier\").remove();\nactions.extra = () => $(\"#modifiers\").insertAdjacentHTML(\"beforeend\", modifier());\nfunction photo(value, kind = \"menu\") {\n  const guidance = kind === \"news\"\n    ? \"Рекомендуемый размер 1200×675 px · соотношение 16:9. Изображение заполняет карточку новости.\"\n    : \"Рекомендуемый размер 800×800 px · соотношение 1:1. Блюдо останется целиком в квадратной области карточки.\";\n  return stack(\n    row(\n      thumb(value) +\n        `<div class=\"fill\">${input(\"url\", \"Ссылка HTTPS или путь assets/\", value?.startsWith(\"data:\") ? \"\" : value, \"text\", 'maxlength=\"2048\"')}</div>`\n    ),\n    '<label>Загрузить фото до 4 МБ<input type=\"file\" name=\"file\" accept=\"image/png,image/jpeg,image/webp,image/gif\"></label>',\n    `<small class=\"image-guidance\">${guidance}</small>`,\n    value ? checkbox(\"remove\", \"Убрать текущее фото\", false) : \"\"\n  );\n}\nasync function optimizedImageData(file) {\n  if (!file || !file.size) return \"\";\n  if (!file.type.startsWith(\"image/\")) throw Error(\"Выберите файл изображения.\");\n  if (file.size > 4194304) throw Error(\"Максимальный размер файла — 4 МБ.\");\n  const read = (source) => new Promise((resolve, reject) => {\n    const reader = new FileReader();\n    reader.onload = () => resolve(String(reader.result));\n    reader.onerror = () => reject(Error(\"Не удалось прочитать изображение.\"));\n    reader.readAsDataURL(source);\n  });\n  if (file.type === \"image/gif\" || typeof createImageBitmap !== \"function\") return read(file);\n  try {\n    const bitmap = await createImageBitmap(file);\n    const maxEdge = 1600;\n    if (file.size <= 1200000 && bitmap.width <= maxEdge && bitmap.height <= maxEdge) {\n      bitmap.close?.();\n      return read(file);\n    }\n    const scale = Math.min(1, maxEdge / bitmap.width, maxEdge / bitmap.height);\n    const canvas = document.createElement(\"canvas\");\n    canvas.width = Math.max(1, Math.round(bitmap.width * scale));\n    canvas.height = Math.max(1, Math.round(bitmap.height * scale));\n    canvas.getContext(\"2d\").drawImage(bitmap, 0, 0, canvas.width, canvas.height);\n    bitmap.close?.();\n    const blob = await new Promise((resolve) => canvas.toBlob(resolve, \"image/webp\", .84));\n    if (!blob || blob.size >= file.size) return read(file);\n    return read(blob);\n  } catch (_) {\n    return read(file);\n  }\n}\nasync function picture(d, old) {\n  if (d.file?.size) return optimizedImageData(d.file);\n  return d.remove ? \"\" : d.url || old || \"\";\n}\nactions.dish = (id) => {\n  if (!state.categories.length) return toast(\"Сначала создайте категорию.\");\n  const x = find(state.items, id) || {};\n  popup(\n    id ? \"Изменить блюдо\" : \"Новое блюдо\",\n    input(\"name\", \"Название\", x.name, \"text\", 'maxlength=\"120\" required') +\n      grid(\n        select(\n          \"cat\",\n          \"Категория\",\n          Object.fromEntries(state.categories.map((c) => [c.name, c.name])),\n          x.cat || filter\n        ),\n        input(\"price\", \"Цена, ₽\", x.price, \"number\", 'min=\"0\" required')\n      ) +\n      area(\"desc\", \"Описание\", x.desc, 400) +\n      btn(\"aiDish\", \"Предложить описание\", \"Sparkles\") +\n      '<div id=\"review\" hidden></div>' +\n      grid(input(\"tag\", \"Метка\", x.tag, \"text\", 'maxlength=\"40\"'), position(x)) +\n      photo(x.img) +\n      `<div class=\"stack\" id=\"modifiers\">${(x.modifiers || []).map(modifier).join(\"\")}</div>` +\n      btn(\"extra\", \"Добавить модификатор\", \"Plus\") +\n      checkbox(\"available\", \"Доступно на сайте\", x.available !== false) +\n      (!id ? checkbox(\"announce\", \"Опубликовать анонс при добавлении в меню\", true) : \"\"),\n    async (d, f) => {\n      const modifiers = [...f.querySelectorAll(\".modifier\")].map((el) => ({\n        name: el.querySelector(\"[name=mod]\").value,\n        price: el.querySelector(\"[name=extra]\").value,\n      }));\n      await mutate(\n        \"menu\",\n        {\n          id,\n          name: d.name,\n          price: d.price,\n          cat: d.cat,\n          sort: d.sort,\n          tag: d.tag,\n          desc: d.desc,\n          img: await picture(d, x.img),\n          modifiers,\n          available: !!d.available,\n          announce: !!d.announce,\n        },\n        state.revision\n      );\n    }\n  );\n};\nfunction news() {\n  return stack(\n    row(\n      filters(\"Поиск по новостям\", { \"\": \"Все новости\", yes: \"Опубликованы\", no: \"Черновики\" }) +\n        btn(\"news\", \"Создать новость\", \"Plus\", \"\", \"primary\"),\n      \"spread\"\n    ),\n    card(\n      state.items\n        .map((x) =>\n          filtered(\n            x.published === false ? \"no\" : \"yes\",\n            row(\n              thumb(x.image) +\n                info(x.title, date(x.createdAt) + \" · \" + x.author) +\n                pill(x.published === false ? \"Черновик\" : \"Опубликовано\", x.published !== false) +\n                edit(\"news\", x.id) +\n                del(\"deleteNews\", x.id)\n            ) + `<p class=\"text\">${esc(x.body)}</p>`\n          )\n        )\n        .join(\"\") + noMatch\n    )\n  );\n}\nactions.deleteNews = (id) =>\n  remove(\"news/\" + encodeURIComponent(id), state.revision, find(state.items, id).title);\nactions.news = (id) => {\n  const x = find(state.items, id) || {};\n  popup(\n    id ? \"Изменить новость\" : \"Новая новость\",\n    input(\"title\", \"Заголовок\", x.title, \"text\", 'required maxlength=\"160\"') +\n      area(\"body\", \"Текст новости\", x.body) +\n      btn(\"aiNews\", \"Проверить текст с ИИ\", \"Sparkles\") +\n      '<div id=\"review\" hidden></div>' +\n      photo(x.image, \"news\") +\n      checkbox(\"published\", \"Опубликовать на сайте\", x.published ?? Boolean(id)),\n    async (d) =>\n      mutate(\n        \"news\",\n        { id, title: d.title, body: d.body, image: await picture(d, x.image), published: !!d.published },\n        state.revision\n      )\n  );\n};\nasync function ai(isNews) {\n  const form = modal.querySelector(\"form\"),\n    d = Object.fromEntries(new FormData(form)),\n    box = $(\"#review\");\n  box.className = \"hint\";\n  box.hidden = false;\n  box.textContent = \"Подготовка ответа…\";\n  try {\n    const { result: r } = await api(\n      \"admin/ai/\" + (isNews ? \"news-review\" : \"menu-description\"),\n      isNews\n        ? { text: d.body }\n        : { name: d.name, category: d.cat, description: d.desc, tag: d.tag, price: d.price }\n    );\n    const text = isNews ? r.corrected : r.description;\n    box.innerHTML = stack(\n      isNews\n        ? `<b>Качество текста · ${esc(r.score)}/100</b><div>${esc(r.summary)}</div><div>${esc(r.issues.join(\" · \"))}</div>`\n        : \"\",\n      `<p class=\"text\">${esc(text)}</p>`,\n      '<button type=\"button\">Применить вариант</button>'\n    );\n    box.querySelector(\"button\").onclick = () => {\n      form.elements[isNews ? \"body\" : \"desc\"].value = text;\n      box.hidden = true;\n    };\n  } catch (e) {\n    box.textContent = e.message;\n  }\n}\nactions.aiDish = () => ai(false);\nactions.aiNews = () => ai(true);\nfunction orders() {\n  // The orders endpoint returns the board object with counts and period totals.\n  // Render the same operational view as the dashboard inside the Orders tab.\n  {\n    const data = normalizeOrderData(state.orders);\n    const clients = new Set(data.orders.map((order) => order.userId || order.userEmail).filter(Boolean)).size;\n    const overview = [\n      [\"Активные заказы\", boardTotal(data.counts, \"active\"), \"ShoppingBag\"],\n      [\"Оборот\", rub(data.site?.turnover || 0), \"Banknote\"],\n      [\"Клиенты\", clients, \"Users\"],\n    ];\n    return stack(\n      orderStatusShortcuts(data),\n      '<div class=\"ob-summary\">' + stats(overview) + \"</div>\",\n      orderBoard(data, boardView, boardLimit, esc, true, false),\n      orderTable(data, \"Текущие заказы\"),\n      quickAccess()\n    );\n  }\n}\nfunction operations() {\n  const periods = { day: \"День\", week: \"Неделя\", month: \"Месяц\", halfyear: \"Полгода\", year: \"Год\" };\n  const orders = Array.isArray(state.orders?.orders) ? state.orders.orders : [];\n  return stack(\n    row(filters(\"Заказ, клиент или телефон\", { \"\": \"Все статусы\", ...statuses }) + select(\"period\", \"Период\", periods, period), \"period-picker\"),\n    orderTable({ orders }, \"Все заказы\"),\n    \"<small>Показаны все заказы за выбранный период.</small>\"\n  );\n}\nactions.order = (id) => {\n  const source = page === \"adminDashboard\" || page === \"adminOrders\" || page === \"adminOperations\"\n    ? state.orders.orders\n    : page === \"adminUser\" ? state.orders : state.orders;\n  const o = find(source || [], id);\n  if (!o) return toast(\"Заказ не найден\");\n  const total = Number(o.total) || 0;\n  const payable = Number(o.payable ?? total) || 0;\n  const redeemed = Number(o.redeemedPoints) || 0;\n  const earned = Number(o.pointsEarned) || 0;\n  const benefit = Math.max(0, total - payable);\n  const benefitPercent = total ? (benefit / total * 100).toFixed(2).replace(\".00\", \"\") : \"0\";\n  const itemRows = String(o.items || \"Состав заказа не указан\").split(/,\\s*/).map((item) =>\n    `<div class=\"order-detail-item\"><span>${esc(item)}</span></div>`\n  ).join(\"\");\n  const body = `<div class=\"order-detail\">\n    <div class=\"order-detail-status\"><span>Заказ № ${esc(id.slice(0, 8))}</span><b>${esc(statuses[o.status] || o.status || \"Новый\")}</b></div>\n    <section class=\"order-detail-section\"><h3>Тип оплаты</h3><div class=\"order-detail-total\"><b>${esc(o.paymentType || \"Картой при получении\")}</b><strong>${rub(payable)}</strong></div></section>\n    <section class=\"order-detail-section\"><h3>Детали оплаты</h3>\n      ${itemRows}\n      <div class=\"order-detail-row\"><span>Всего товаров на сумму</span><b>${rub(total)}</b></div>\n      <div class=\"order-detail-row muted\"><span>Выгода клиента${benefit ? ` (${benefitPercent}%)` : \"\"}</span><b>${benefit ? rub(benefit) : \"—\"}</b></div>\n      <div class=\"order-detail-row muted\"><span>Баллы</span><b>${redeemed ? \"−\" + rub(redeemed) : \"—\"}</b></div>\n      <div class=\"order-detail-row strong\"><span>Сумма заказа</span><b>${rub(payable)}</b></div>\n    </section>\n    <section class=\"order-detail-section\"><div class=\"order-detail-row strong\"><span>Итого к оплате</span><b>${rub(payable)}</b></div><div class=\"order-detail-row bonus\"><span>Бонусов клиенту</span><b>✪ ${rub(earned)}</b></div></section>\n    <section class=\"order-detail-section\"><h3>Получатель</h3><p class=\"order-detail-name\">${esc(o.userName || \"Гость\")}</p><p class=\"meta\">${esc(o.phone || o.userEmail || \"Контакты не указаны\")}</p></section>\n    <section class=\"order-detail-section\"><h3>Клиент</h3><div class=\"order-detail-client\"><span class=\"order-detail-avatar\">${esc((o.userName || \"Г\").slice(0, 1).toUpperCase())}</span><div><b>${esc(o.userName || \"Гость\")}</b><p class=\"meta\">${esc(o.phone || o.userEmail || \"Контакты не указаны\")}</p></div></div>${o.userId ? btn(\"client\", \"Открыть профиль клиента\", \"UserRound\", o.userId) : \"\"}</section>\n    <section class=\"order-detail-section\"><h3>Доставка и комментарий</h3><p>${esc(o.address || \"Адрес не указан\")}</p>${o.comment ? `<p class=\"meta\">${esc(o.comment)}</p>` : \"\"}</section>\n  </div>`;\n  popup(\n    \"Открыть заказ № \" + id.slice(0, 8),\n    body + select(\"status\", \"Статус заказа\", statuses, o.status),\n    (d) => mutate(\"orders/status\", { orderId: id, status: d.status, expectedStatus: o.status })\n  );\n};\n\nfunction loyaltyConditionText(condition) {\n  const type = { purchase_sum: \"Сумма покупок\", orders_count: \"Количество заказов\", points: \"Баллы\" }[condition.type] || condition.type;\n  const operator = { gte: \"от\", gt: \"больше\", lte: \"до\", lt: \"меньше\" }[condition.operator] || condition.operator;\n  const unit = condition.type === \"points\" ? \"баллов\" : condition.type === \"orders_count\" ? \"заказов\" : \"₽\";\n  return `${type} ${operator} ${Number(condition.value || 0).toLocaleString(\"ru-RU\")} ${unit}`;\n}\nfunction loyaltyBanners(loyalty) {\n  const items = Array.isArray(loyalty?.certificates) ? loyalty.certificates : [];\n  if (!items.length) return \"\";\n  return `<section class=\"loyalty-profile\"><div class=\"loyalty-profile-heading\"><h2>Сертификаты и статусы</h2><span class=\"meta\">Оборот клиента ${rub(loyalty.metrics?.turnover || 0)}</span></div>\n    <div class=\"loyalty-banner-list\">${items.map((item) => {\n      const progress = Math.round(Math.max(0, Math.min(1, Number(item.progress) || 0)) * 100);\n      const active = item.id === loyalty.currentId;\n      const status = active ? \"Текущий статус\" : item.achieved ? \"Получен\" : \"Следующий уровень\";\n      return `<article class=\"loyalty-banner ${active ? \"active\" : item.achieved ? \"earned\" : \"locked\"}\">\n        <div class=\"loyalty-banner-mark\">${icon(item.achieved ? \"CircleCheck\" : \"Ticket\")}</div>\n        <div class=\"loyalty-banner-body\"><div class=\"loyalty-banner-title\"><strong>${esc(item.name)}</strong><span>${status}</span></div>\n          <div class=\"loyalty-banner-benefits\">Скидка ${esc(item.discountPercent)}% · Списание ${esc(item.redemptionPercent)}%</div>\n          <div class=\"loyalty-banner-condition\">${(item.conditions || []).map(loyaltyConditionText).map(esc).join(\" или \")}</div>\n          <div class=\"loyalty-progress\"><i style=\"width:${progress}%\"></i></div>\n        </div><b class=\"loyalty-progress-value\">${progress}%</b>\n      </article>`;\n    }).join(\"\")}</div></section>`;\n}\nfunction clients() {\n  return stack(\n    filters(\"Имя, телефон или email\", { \"\": \"Все клиенты\", yes: \"Активные\", no: \"Заблокированные\" }),\n    card(\n      state.users\n        .filter((u) => u.role === \"user\")\n        .map((u) =>\n          filtered(\n            u.banned ? \"no\" : \"yes\",\n            row(\n              info(u.name, u.phone || u.email) +\n                info(rub(u.stats.turnover), \"Заказов \" + u.stats.orderCount) +\n                (u.banned ? pill(\"Заблокирован\", false) : \"\") +\n                btn(\"client\", \"Карточка\", \"ChevronRight\", u.id)\n            )\n          )\n        )\n        .join(\"\") + noMatch\n    )\n  );\n}\nfunction userProfile() {\n  const p = state;\n  const u = p.user || {};\n  const turnoverPeriods = { day: \"День\", week: \"Неделя\", month: \"Месяц\", halfyear: \"Полгода\", year: \"Год\" };\n  const selectedPeriod = turnoverPeriods[userTurnoverPeriod] ? userTurnoverPeriod : \"month\";\n  const selectedTurnover = Number(p.turnover?.[selectedPeriod]) || 0;\n  const certificateItems = Array.isArray(p.loyalty?.certificates) ? p.loyalty.certificates : [];\n  const certificateOptions = options(\n    { \"\": \"Автоматически по условиям\", ...Object.fromEntries(certificateItems.map((item) => [item.id, item.name])) },\n    u.certificateId || \"\"\n  );\n  return stack(\n    row(btn(\"backClients\", \"Назад к клиентам\", \"ArrowLeft\"), \"title\"),\n    card(\n      \"<h2>\" + esc(u.name || \"Клиент\") + \"</h2>\" +\n        info(u.phone || u.email || \"Контакты не указаны\", \"Регистрация \" + date(u.createdAt)) +\n        `<div class=\"profile-turnover\"><div class=\"profile-turnover-heading\"><h3>Оборот клиента</h3><strong>${rub(selectedTurnover)}</strong></div><div class=\"profile-turnover-tabs\">${Object.entries(turnoverPeriods).map(([key, label]) => `<button type=\"button\" class=\"${key === selectedPeriod ? \"selected\" : \"\"}\" data-action=\"userTurnover\" data-id=\"${key}\">${label}</button>`).join(\"\")}</div></div>` +\n        `<div class=\"user-loyalty-editor\"><h3>Баллы и сертификат</h3><div class=\"grid\"><label>Баллы на профиле<input id=\"userPointsEditor\" type=\"number\" min=\"0\" step=\"1\" value=\"${esc(u.points || 0)}\"></label><label>Сертификат<select id=\"userCertificateEditor\">${certificateOptions}</select></label></div><button type=\"button\" class=\"primary\" data-action=\"saveUserProfile\" data-id=\"${esc(u.id)}\">Сохранить баллы и сертификат</button><p class=\"meta\">Пустой сертификат включает автоматический расчёт по условиям.</p></div>`\n    ),\n    loyaltyBanners(p.loyalty),\n    card(\n      \"<h2>Все заказы клиента</h2>\" +\n        (p.orders || [])\n          .map((o) =>\n            line(\n              info(\"№ \" + o.id.slice(0, 8), date(o.createdAt) + \" · \" + (statuses[o.status] || o.status)) +\n                \"<b>\" + rub(o.payable) + \"</b>\" +\n                btn(\"order\", \"Открыть\", \"ChevronRight\", o.id)\n            ) + `<p>${esc(o.items || \"\")}</p>`\n          )\n          .join(\"\") || empty(\"Заказов пока нет\", \"ShoppingBag\")\n    )\n  );\n}\n\nactions.backClients = () => {\n  location.hash = \"#adminClients\";\n};\nactions.dashboardPeriod = (id) => {\n  if (![\"day\", \"week\", \"month\", \"halfyear\", \"year\"].includes(id) || period === id) return;\n  period = id;\n  load();\n};\nactions.userTurnover = (id) => {\n  if ([\"day\", \"week\", \"month\", \"halfyear\", \"year\"].includes(id)) {\n    userTurnoverPeriod = id;\n    paint();\n  }\n};\nactions.saveUserProfile = async (id, button) => {\n  const points = Number($(\"#userPointsEditor\")?.value);\n  const certificateId = $(\"#userCertificateEditor\")?.value || \"\";\n  if (!Number.isFinite(points) || points < 0) throw Error(\"Укажите корректное количество баллов.\");\n  button.disabled = true;\n  try {\n    await api(\"admin/users/\" + encodeURIComponent(id), { points: Math.floor(points), certificateId });\n    toast(\"Баллы и сертификат клиента обновлены\");\n    await load();\n  } finally {\n    button.disabled = false;\n  }\n};\nactions.client = (id) => {\n  if (id) location.hash = \"#adminUser/\" + encodeURIComponent(id);\n};\nactions.ban = (id) => {\n  const u = find(state.users, id);\n  if (confirm((u.banned ? \"Разблокировать\" : \"Заблокировать\") + \" клиента \" + u.name + \"?\"))\n    return mutate(\"ban\", { userId: id, banned: !u.banned });\n};\nfunction messages() {\n  return card(\n    state.items\n      .map((x) =>\n        line(\n          info(x.name, x.lastMessage) +\n            `<small>${date(x.lastAt)}</small>` +\n            btn(\"client\", \"Профиль клиента\", \"UserRound\", x.userId) +\n            btn(\"thread\", \"Открыть\", \"MessagesSquare\", x.userId) +\n            (admin() ? del(\"deleteThread\", x.userId) : \"\")\n        )\n      )\n      .join(\"\") || empty(\"Диалогов пока нет\", \"MessagesSquare\")\n  );\n}\nactions.deleteThread = async (id) => {\n  if (confirm(\"Удалить все сообщения диалога?\"))\n    await mutate(\"conversations?userId=\" + encodeURIComponent(id), null, null, \"DELETE\");\n};\nactions.deleteMessage = async (id) => {\n  if (confirm(\"Удалить сообщение?\")) {\n    await api(\"admin/messages/\" + encodeURIComponent(id), null, null, \"DELETE\");\n    await readThread();\n  }\n};\nmodal.addEventListener(\"close\", () => {\n  thread = \"\";\n});\nasync function readThread() {\n  const id = thread,\n    box = $(\".chat\");\n  const { items } = await api(\"messages?userId=\" + encodeURIComponent(id));\n  if (!box || id !== thread) return;\n  const html =\n    items\n      .map(\n        (m) =>\n          `<div class=\"bubble ${m.senderRole === \"admin\" ? \"mine\" : \"\"}\"><div class=\"text\">${esc(m.body)}</div><small>${date(m.createdAt)}</small>${admin() ? del(\"deleteMessage\", m.id) : \"\"}</div>`\n      )\n      .join(\"\") || \"Диалог пуст\";\n  if (box.dataset.last !== JSON.stringify(items)) {\n    box.dataset.last = JSON.stringify(items);\n    box.innerHTML = html;\n    box.scrollTop = box.scrollHeight;\n  }\n}\nactions.thread = async (id) => {\n  thread = id;\n  const target = state.items?.find((x) => x.userId === id) || find(state.users || [], id);\n  popup(\n    target.name,\n    '<div class=\"chat\"></div>' + area(\"body\", \"Ваш ответ\", \"\", 3000),\n    async (d, f) => {\n      await api(\"messages\", { userId: id, body: d.body });\n      f.reset();\n      await readThread();\n    },\n    \"Отправить\"\n  );\n  await readThread();\n};\nfunction campaigns() {\n  const blocks = state.campaigns\n    .map((c) => {\n      const counts = {};\n      for (const j of c.logs) counts[j.state] = (counts[j.state] || 0) + 1;\n      const badge = Object.keys(counts)\n        .map((k) => pill(states[k] + \" · \" + counts[k], k === \"accepted\"))\n        .join(\"\");\n      return `<div class=\"item stack\">${row(info(c.subject, segments[c.segment] + \" · \" + date(c.createdAt)) + (counts.queued ? btn(\"cancelCampaign\", \"Остановить\", \"X\", c.id) : \"\"))}${row(badge)}\n  <details><summary>Журнал отправки</summary><p class=\"text\">${esc(c.body)}</p>${c.logs.map((j) => `<div class=\"item\"><b>${states[j.state]} · ${esc(j.id.slice(0, 8))}</b> ${esc(j.providerId)}${j.events.map((e) => `<div class=\"meta\">${date(e.time)} · ${esc(e.message)}</div>`).join(\"\")}</div>`).join(\"\")}</details></div>`;\n    })\n    .join(\"\");\n  return stack(\n    !state.enabled\n      ? '<div class=\"hint\">Почта отключена. Для отправки настройте RESEND_API_KEY и MAIL_FROM на сервере. Шаблоны можно редактировать.</div>'\n      : \"\",\n    stats(Object.entries(segments).map(([k, v]) => [v, state.segments[k], \"Users\"])),\n    card(\n      row(\"<h2>Шаблоны</h2>\" + btn(\"template\", \"Создать шаблон\", \"Plus\", \"\", \"primary\"), \"spread title\") +\n        (state.templates\n          .map((t) =>\n            line(\n              info(t.subject, t.body.slice(0, 85)) +\n                edit(\"template\", t.id) +\n                del(\"deleteTemplate\", t.id) +\n                (state.enabled ? btn(\"send\", \"Запустить\", \"Send\", t.id) : \"\")\n            )\n          )\n          .join(\"\") || empty(\"Создайте первый шаблон\", \"Mail\"))\n    ),\n    card(\"<h2>Рассылки и журнал</h2>\" + (blocks || empty(\"Рассылок ещё нет\", \"History\")))\n  );\n}\nactions.template = (id) => {\n  const t = find(state.templates, id) || {};\n  popup(\n    id ? \"Изменить шаблон\" : \"Создать шаблон\",\n    input(\"subject\", \"Тема\", t.subject, \"text\", 'required maxlength=\"150\"') +\n      area(\"body\", \"Текст письма\", t.body, 8000) +\n      \"<small>Ссылка для отписки добавляется автоматически.</small>\",\n    (d) => mutate(\"templates\", { ...d, id }, state.revision)\n  );\n};\nactions.deleteTemplate = (id) => remove(\"templates/\" + id, state.revision, find(state.templates, id).subject);\nactions.cancelCampaign = (id) => {\n  if (confirm(\"Остановить отправку ожидающих писем?\")) return mutate(\"campaigns/\" + id + \"/cancel\", {});\n};\nactions.send = (id) => {\n  const t = find(state.templates, id);\n  const options = Object.fromEntries(\n    Object.entries(segments).map(([k, v]) => [k, v + \" · \" + state.segments[k]])\n  );\n  popup(\n    \"Запуск рассылки\",\n    info(t.subject) +\n      `<p class=\"text\">${esc(t.body)}</p>` +\n      select(\"segment\", \"Кому отправить\", options, \"all\") +\n      \"<small>Количество подписчиков будет пересчитано при запуске.</small>\",\n    (d) => {\n      if (!state.segments[d.segment]) throw Error(\"Сегмент пуст.\");\n      if (confirm(\"Отправить письма группе «\" + options[d.segment] + \"»?\"))\n        return mutate(\"campaigns\", { templateId: id, segment: d.segment }, state.revision);\n    },\n    \"Поставить в очередь\"\n  );\n};\nfunction safeHex(value, fallback) { return /^#[0-9a-f]{6}$/i.test(String(value || \"\")) ? String(value) : fallback; }\nfunction settingsPreviewMarkup(c = {}) {\n  const heroImage = c.heroImage || \"assets/hero.jpg\";\n  const loyaltyImage = c.loyaltyImage || \"assets/story.jpg\";\n  const eyebrowColor = safeHex(c.heroEyebrowColor, \"#153f30\");\n  const titleColor = safeHex(c.heroTitleColor, \"#000000\");\n  return `<div class=\"settings-preview-site\">\n    <div class=\"settings-preview-hero\" style=\"background-image:linear-gradient(90deg,#153f30e8 0%,#153f3090 48%,#153f301f 100%),url('${img(heroImage)}')\">\n      <div class=\"settings-preview-hero-copy\"><span style=\"color:${eyebrowColor} !important\">${esc(c.heroEyebrow || \"Подзаголовок первого экрана\")}</span><h3 style=\"color:${titleColor} !important\">${esc(c.heroTitle || \"Макошь\")}</h3><p>${esc(c.heroDescription || \"Описание главной страницы появится здесь.\")}</p><button type=\"button\">Заказать на сайте →</button></div>\n    </div>\n    <div class=\"settings-preview-loyalty\"><img src=\"${img(loyaltyImage)}\" alt=\"\"><div><small>Бонусная программа</small><h3>${esc(c.loyaltyTitle || \"Условия бонусной программы\")}</h3><p>${esc(c.loyaltyDescription || \"Описание бонусной программы появится здесь.\")}</p></div></div>\n    <div class=\"settings-preview-contact\"><b>Контакты</b><span>${esc([c.contactAddress, c.contactHours, c.contactPhone].filter(Boolean).join(\" · \") || \"Адрес, часы работы и телефон\")}</span></div>\n  </div>`;\n}\nfunction refreshSettingsPreview() {\n  const form = content.querySelector(\".settings-editor-form\");\n  const preview = $(\"#settingsPreview\");\n  if (!form || !preview) return;\n  const value = (name) => form.elements[name]?.value || \"\";\n  const next = {\n    heroEyebrow: value(\"heroEyebrow\"), heroTitle: value(\"heroTitle\"), heroDescription: value(\"heroDescription\"),\n    heroEyebrowColor: value(\"heroEyebrowColor\"), heroTitleColor: value(\"heroTitleColor\"),\n    heroImage: value(\"heroImageUrl\") || state.content?.heroImage, loyaltyTitle: value(\"loyaltyTitle\"),\n    loyaltyDescription: value(\"loyaltyDescription\"), loyaltyImage: value(\"loyaltyImageUrl\") || state.content?.loyaltyImage,\n    contactAddress: value(\"contactAddress\"), contactHours: value(\"contactHours\"), contactPhone: value(\"contactPhone\"),\n  };\n  preview.innerHTML = settingsPreviewMarkup(next);\n  const heroFile = form.elements.heroImageFile?.files?.[0];\n  const loyaltyFile = form.elements.loyaltyImageFile?.files?.[0];\n  for (const [file, selector] of [[heroFile, \".settings-preview-hero\"], [loyaltyFile, \".settings-preview-loyalty img\"]]) {\n    if (!file || !file.type.startsWith(\"image/\")) continue;\n    const url = URL.createObjectURL(file);\n    const node = preview.querySelector(selector);\n    if (node) {\n      if (selector.endsWith(\"hero\")) node.style.backgroundImage = `linear-gradient(90deg,#153f30e8 0%,#153f3090 48%,#153f301f 100%),url('${url}')`;\n      else node.src = url;\n    }\n  }\n}\nfunction settings() {\n  const i = state.integrations;\n  const c = state.content || {};\n  const cmsImage = (key, title, value) => {\n    const guidance = key === \"heroImage\"\n      ? \"Рекомендуемый размер 1200×800 px · соотношение 3:2. Изображение заполняет первый экран, края могут слегка обрезаться.\"\n      : \"Рекомендуемый размер 1200×750 px · соотношение 8:5. Изображение заполняет блок бонусной программы, края могут слегка обрезаться.\";\n    return stack(\n      thumb(value) + input(key + \"Url\", title + \" · ссылка\", value, \"text\", 'maxlength=\"2048\"'),\n      `<label>${title} · загрузить до 4 МБ<input type=\"file\" name=\"${key}File\" accept=\"image/png,image/jpeg,image/webp,image/gif\"></label>`,\n      `<small class=\"image-guidance\">${guidance}</small>`\n    );\n  };\n  return grid(\n    card(\n      `<form class=\"settings-editor-form\">` + stack(\n        \"<h2>Главная страница сайта</h2>\",\n        area(\"notice\", \"Объявление над содержимым сайта\", state.notice, 300),\n        checkbox(\"acceptOrders\", \"Принимать заказы\", state.acceptOrders),\n        \"<h2>Контент витрины</h2>\",\n        input(\"heroEyebrow\", \"Подзаголовок первого экрана\", c.heroEyebrow),\n        input(\"heroEyebrowColor\", \"Цвет подзаголовка\", c.heroEyebrowColor || \"#153f30\", \"color\"),\n        input(\"heroTitle\", \"Заголовок первого экрана\", c.heroTitle),\n        input(\"heroTitleColor\", \"Цвет заголовка «Макошь»\", c.heroTitleColor || \"#000000\", \"color\"),\n        area(\"heroDescription\", \"Описание первого экрана\", c.heroDescription, 1200),\n        cmsImage(\"heroImage\", \"Изображение первого экрана\", c.heroImage),\n        input(\"loyaltyTitle\", \"Заголовок бонусной программы\", c.loyaltyTitle),\n        area(\"loyaltyDescription\", \"Описание бонусной программы\", c.loyaltyDescription, 1600),\n        cmsImage(\"loyaltyImage\", \"Изображение бонусной программы\", c.loyaltyImage),\n        input(\"contactAddress\", \"Адрес\", c.contactAddress),\n        input(\"contactPhone\", \"Телефон\", c.contactPhone),\n        input(\"contactHours\", \"Часы работы\", c.contactHours),\n        input(\"bookingHint\", \"Подсказка для бронирования\", c.bookingHint),\n        btn(\"settings\", \"Сохранить изменения\", \"Check\", \"\", \"primary\")\n      ) + `</form>`\n    ),\n    card(\n      `<div class=\"settings-preview-heading\"><div><h2>Предпросмотр главной страницы</h2><p class=\"hint\">Изменения отображаются здесь сразу, но на сайте появятся после сохранения.</p></div><span class=\"settings-preview-badge\">Live preview</span></div><div id=\"settingsPreview\">${settingsPreviewMarkup(c)}</div>`\n    ),\n    card(\n      \"<h2>Интеграции</h2>\" +\n        [\n          [\"PostgreSQL\", i.postgres],\n          [\"ИИ для текстов\", i.ai],\n          [\"Resend\", i.mail],\n        ]\n          .map(([k, v]) => line(info(k) + pill(v ? \"Настроено\" : \"Не настроено\", v)))\n          .join(\"\") +\n        stack(\n          info(\"Сайт\", i.site),\n          info(\"Панель\", i.panel),\n          '<div class=\"hint\">Статус отражает конфигурацию. Ключи меняются на сервере в переменных окружения. После замены перезапустите сервис.</div>',\n          '<a class=\"btn\" href=\"#adminSecurity\">Безопасность</a>'\n        )\n    )\n  );\n}\nasync function readCmsImage(form, key, old) {\n  const file = form.elements[key + \"File\"]?.files?.[0];\n  if (!file) return form.elements[key + \"Url\"]?.value || old || \"\";\n  return optimizedImageData(file);\n}\nactions.settings = async () => {\n  const form = content.querySelector(\".settings-editor-form\");\n  const c = state.content || {};\n  await mutate(\n    \"settings\",\n    {\n      notice: form.querySelector(\"[name=notice]\").value,\n      acceptOrders: form.querySelector(\"[name=acceptOrders]\").checked,\n      content: {\n        heroEyebrow: form.querySelector(\"[name=heroEyebrow]\").value,\n        heroTitle: form.querySelector(\"[name=heroTitle]\").value,\n        heroEyebrowColor: form.querySelector(\"[name=heroEyebrowColor]\").value,\n        heroTitleColor: form.querySelector(\"[name=heroTitleColor]\").value,\n        heroDescription: form.querySelector(\"[name=heroDescription]\").value,\n        heroImage: await readCmsImage(form, \"heroImage\", c.heroImage),\n        loyaltyTitle: form.querySelector(\"[name=loyaltyTitle]\").value,\n        loyaltyDescription: form.querySelector(\"[name=loyaltyDescription]\").value,\n        loyaltyImage: await readCmsImage(form, \"loyaltyImage\", c.loyaltyImage),\n        contactAddress: form.querySelector(\"[name=contactAddress]\").value,\n        contactPhone: form.querySelector(\"[name=contactPhone]\").value,\n        contactHours: form.querySelector(\"[name=contactHours]\").value,\n        bookingHint: form.querySelector(\"[name=bookingHint]\").value,\n      },\n    },\n    state.revision\n  );\n};\nfunction employees() {\n  const security = page === \"adminSecurity\";\n  return stack(\n    security\n      ? '<div class=\"hint\">Сессия сотрудника действует до 8 часов. Отзыв завершает все сеансы выбранного сотрудника, включая текущий.</div>'\n      : row(btn(\"staff\", \"Добавить сотрудника\", \"Plus\", \"\", \"primary\")),\n    card(\n      state.items\n        .map((x) =>\n          line(\n            info(x.name, x.email) +\n              pill(x.banned ? \"Отключён\" : roles[x.role], !x.banned) +\n              (security\n                ? btn(\"revoke\", \"Завершить сеансы\", \"LockKeyhole\", x.id)\n                : x.role === \"admin\"\n                  ? \"\"\n                  : edit(\"staff\", x.id))\n          )\n        )\n        .join(\"\")\n    )\n  );\n}\nactions.staff = (id) => {\n  const x = find(state.items, id) || {};\n  popup(\n    id ? \"Доступ сотрудника\" : \"Новый сотрудник\",\n    (id\n      ? info(x.name, x.email) + checkbox(\"banned\", \"Отключить доступ\", x.banned)\n      : input(\"name\", \"Имя\", \"\", \"text\", 'required maxlength=\"100\"') +\n        input(\"email\", \"Email\", \"\", \"email\", \"required\")) +\n      select(\n        \"role\",\n        \"Роль\",\n        { editor: \"Редактор · меню и новости\", operator: \"Оператор · клиенты, заказы и чат\" },\n        x.role\n      ) +\n      input(\n        \"password\",\n        id ? \"Новый пароль, если нужно сменить\" : \"Пароль от 12 символов\",\n        \"\",\n        \"password\",\n        'minlength=\"12\" maxlength=\"200\" autocomplete=\"new-password\" ' + (id ? \"\" : \"required\")\n      ),\n    (d) => mutate(\"staff\", { ...d, id, banned: !!d.banned }, state.revision)\n  );\n};\nactions.revoke = async (id) => {\n  if (!confirm(\"Завершить сеансы сотрудника?\")) return;\n  await api(\"admin/revoke\", { userId: id });\n  if (id === me.id) signOut(\"Сеансы завершены.\");\n  else toast(\"Сеансы завершены.\");\n};\nfunction audit() {\n  return card(\n    \"<h2>Последние 300 событий</h2>\" +\n      state.items\n        .map((x) =>\n          line(\n            info(\n              x.method + \" \" + x.action,\n              date(x.time) +\n                \" · \" +\n                (roles[x.role] || \"Без авторизации\") +\n                \" · \" +\n                (x.actor || \"\") +\n                (x.target ? \" → \" + x.target : \"\")\n            ) + pill(\"HTTP \" + x.status, x.status < 400)\n          )\n        )\n        .join(\"\")\n  );\n}\n","/style.css":"* {\n  box-sizing: border-box;\n}\n:root {\n  --ink: #202f29;\n  --muted: #69756f;\n  --green: #1c5a45;\n  --line: #e1e6e1;\n  --gold: #e8bc78;\n  --tint: #edf4ee;\n  --bg: #f6f7f3;\n}\nbody {\n  margin: 0;\n  color: var(--ink);\n  background: var(--bg);\n  font:\n    14px/1.5 \"Segoe UI\",\n    Arial,\n    sans-serif;\n}\n[hidden] {\n  display: none !important;\n}\na {\n  color: inherit;\n  text-decoration: none;\n}\nbutton,\ninput,\ntextarea,\nselect {\n  font: inherit;\n  color: inherit;\n}\ninput,\ntextarea,\nselect {\n  padding: 10px 12px;\n  background: white;\n  border-radius: 9px;\n  border: 1px solid #cfd8d1;\n  width: 100%;\n  min-width: 0;\n}\ninput[type=\"checkbox\"] {\n  accent-color: var(--green);\n  width: 17px;\n  height: 17px;\n  flex-shrink: 0;\n}\ntextarea {\n  resize: vertical;\n  min-height: 110px;\n}\nbutton,\n.btn {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  gap: 8px;\n  cursor: pointer;\n  background: white;\n  border: 1px solid #dce3db;\n  padding: 9px 14px;\n  border-radius: 10px;\n  font-size: 13px;\n  font-weight: 600;\n  transition: background 0.15s;\n}\nbutton:hover,\n.btn:hover {\n  background: #e8efe7;\n}\nbutton:disabled {\n  opacity: 0.52;\n  cursor: default;\n}\n.primary {\n  color: white;\n  background: var(--green);\n  border-color: transparent;\n}\n.primary:hover {\n  background: #123d2e;\n}\n.danger,\n#authError,\n.error {\n  color: #aa3e2f;\n}\n.plain {\n  background: none;\n  border-color: transparent;\n  padding: 7px;\n}\nsvg {\n  width: 18px;\n  height: 18px;\n  fill: none;\n  stroke: currentColor;\n  stroke-width: 1.75;\n  stroke-linecap: round;\n  stroke-linejoin: round;\n  flex-shrink: 0;\n}\n:focus-visible {\n  outline: 3px solid #c09552;\n  outline-offset: 2px;\n}\nh1,\nh2,\nh3,\np {\n  margin: 0;\n}\nh1 {\n  font-size: 30px;\n  letter-spacing: -0.9px;\n  line-height: 1.2;\n}\nh2 {\n  font-size: 18px;\n  letter-spacing: -0.3px;\n}\nh3 {\n  font-size: 15px;\n}\nsmall,\n.meta,\n#sync {\n  font-size: 12px;\n  color: var(--muted);\n  font-weight: 400;\n}\nlabel {\n  display: grid;\n  gap: 6px;\n  min-width: 0;\n  font-size: 13px;\n  font-weight: 600;\n}\nlabel > * {\n  font-weight: 400;\n}\nform,\n.stack {\n  display: grid;\n  gap: 16px;\n  min-width: 0;\n}\n#login {\n  min-height: 100dvh;\n  display: grid;\n  place-items: center;\n  padding: 24px;\n  background: radial-gradient(ellipse at top left, #dfe9de, transparent 58%), #f7f5ef;\n}\n.signin {\n  display: grid;\n  grid-template-columns: 1fr 1.05fr;\n  width: min(940px, 100%);\n  background: white;\n  box-shadow: 0 24px 80px #173a2914;\n  border-radius: 23px;\n  overflow: hidden;\n}\n.cover,\naside {\n  background: #132f27;\n  color: #fff;\n}\n.cover {\n  display: flex;\n  flex-direction: column;\n  justify-content: space-between;\n  gap: 50px;\n  padding: 38px 0 0;\n  background: linear-gradient(130deg, #20483a, #0e2d25);\n}\n.cover .brand {\n  padding: 0 40px;\n}\n.motto {\n  font:\n    48px/1.03 Georgia,\n    serif;\n  padding: 0 40px;\n  letter-spacing: -1.6px;\n  color: #f8eedc;\n}\n.photo {\n  aspect-ratio: 2.55;\n  overflow: hidden;\n  position: relative;\n}\n.photo img {\n  position: absolute;\n  width: 125%;\n  top: 50%;\n  left: 50%;\n  transform: translate(-50%, -50%);\n}\n#auth {\n  padding: 60px;\n  align-content: center;\n  gap: 20px;\n}\n#auth small {\n  font-weight: 650;\n  letter-spacing: 1.4px;\n  font-size: 10px;\n}\n#auth button {\n  margin-top: 5px;\n  height: 46px;\n}\n#authError {\n  font-size: 13px;\n}\naside {\n  position: fixed;\n  inset: 0 auto 0 0;\n  width: 241px;\n  z-index: 5;\n  overflow: auto;\n  scrollbar-width: thin;\n  scrollbar-color: #436257 transparent;\n}\n.brand {\n  display: flex;\n  align-items: center;\n  gap: 12px;\n  font:\n    29px Georgia,\n    serif;\n  letter-spacing: -0.8px;\n  padding: 21px 23px 15px;\n  color: #fff5e3;\n}\n.brand svg {\n  height: 36px;\n  width: 36px;\n  border-radius: 50%;\n  border: 1px solid #ccac74;\n  padding: 6px;\n  color: var(--gold);\n  stroke-width: 1.5;\n}\nnav {\n  padding: 0 13px 20px;\n}\nnav a,\n.site,\n#identity,\n.row,\n.check,\nheader {\n  display: flex;\n  align-items: center;\n  gap: 11px;\n}\nnav a {\n  padding: 8px 12px;\n  border-radius: 8px;\n  font-size: 13px;\n  color: #d4e2db;\n  margin: 1px 0;\n}\nnav a:hover {\n  background: #ffffff0d;\n}\nnav a.active {\n  background: #335647;\n  color: #fff8e9;\n  font-weight: 600;\n}\nnav a.active svg {\n  color: var(--gold);\n}\nnav small {\n  display: block;\n  color: #9bb2a7;\n  letter-spacing: 1.6px;\n  text-transform: uppercase;\n  font-size: 9px;\n  font-weight: 600;\n  margin: 18px 12px 7px;\n}\nnav b {\n  border-radius: 5px;\n  background: #edd2a3;\n  color: #4f3514;\n  font-size: 10px;\n  padding: 1px 6px;\n  margin-left: auto;\n}\nmain {\n  margin-left: 241px;\n}\nheader {\n  height: 73px;\n  padding: 0 3.6%;\n  background: white;\n  border-bottom: 1px solid var(--line);\n}\n.site {\n  font-weight: 600;\n  gap: 8px;\n  color: var(--green);\n  font-size: 13px;\n}\n.site svg:last-child {\n  width: 14px;\n}\n#identity {\n  font-weight: 600;\n  font-size: 13px;\n  line-height: 1.3;\n}\n.avatar,\n.tile {\n  display: inline-grid;\n  place-items: center;\n  width: 37px;\n  height: 37px;\n  border-radius: 50%;\n  background: #f5e8d2;\n  color: #815b26;\n  font-size: 15px;\n}\n.push {\n  flex: 1;\n}\n.workspace {\n  max-width: 1530px;\n  margin: auto;\n  padding: 30px 3.6% 60px;\n}\n.heading {\n  margin-bottom: 25px;\n}\n#reload {\n  padding: 8px;\n}\n.row {\n  flex-wrap: wrap;\n  min-width: 0;\n}\n.spread {\n  justify-content: space-between;\n}\n.fill {\n  flex: 1;\n  min-width: 130px;\n}\n.grid,\n.stats,\n.split {\n  display: grid;\n  gap: 18px;\n  grid-template-columns: repeat(2, minmax(0, 1fr));\n}\n.split {\n  grid-template-columns: minmax(0, 1.65fr) minmax(270px, 1fr);\n  align-items: start;\n}\n.stats {\n  grid-template-columns: repeat(auto-fit, minmax(172px, 1fr));\n  gap: 14px;\n}\n.card {\n  background: white;\n  border: 1px solid var(--line);\n  border-radius: 15px;\n  padding: 21px;\n  min-width: 0;\n  box-shadow: 0 2px 3px #1f382704;\n  overflow-wrap: anywhere;\n}\n.card > h2,\n.card > .title {\n  margin-bottom: 14px;\n}\n.tile {\n  border-radius: 11px;\n  background: var(--tint);\n  color: var(--green);\n}\n.stats .card:nth-child(even) .tile {\n  color: #925f27;\n  background: #fcf1df;\n}\n.metric {\n  font-size: 28px;\n  font-weight: 650;\n  letter-spacing: -0.8px;\n  line-height: 1.2;\n  margin-top: 12px;\n}\n.stats .row {\n  gap: 9px;\n  color: #536058;\n  font-size: 13px;\n}\n.item {\n  border-top: 1px solid #ebeeea;\n  padding: 14px 0;\n}\n.item:first-child {\n  border-top: none;\n  padding-top: 0;\n}\n.item:last-child {\n  padding-bottom: 0;\n}\n.quick {\n  display: flex;\n  align-items: center;\n  gap: 12px;\n  font-weight: 600;\n  font-size: 13px;\n}\n.quick:hover {\n  color: var(--green);\n}\n.pill {\n  display: inline-flex;\n  border-radius: 18px;\n  padding: 4px 10px;\n  font-size: 12px;\n  font-weight: 500;\n  white-space: nowrap;\n  color: #206142;\n  background: #e8f4eb;\n}\n.off {\n  background: #f3efe9;\n  color: #795431;\n}\n.empty {\n  padding: 34px 12px;\n  text-align: center;\n  color: var(--muted);\n}\n.empty svg {\n  display: block;\n  margin: 0 auto 10px;\n  width: 27px;\n  height: 27px;\n}\n.thumb {\n  height: 54px;\n  width: 66px;\n  object-fit: contain;\n  background: white;\n  border-radius: 9px;\n  border: 1px solid #ecefe9;\n}\n.search {\n  width: min(310px, 100%);\n}\n.row > select {\n  width: auto;\n  max-width: 100%;\n}\n.tabbar {\n  display: flex;\n  gap: 4px;\n  background: #e9ede7;\n  border-radius: 11px;\n  padding: 4px;\n  width: fit-content;\n}\n.tabbar button {\n  border: 0;\n  background: transparent;\n  padding: 7px 12px;\n  color: var(--muted);\n}\n.tabbar .selected {\n  background: white;\n  color: var(--ink);\n  box-shadow: 0 1px 5px #21372210;\n}\ndialog {\n  border: none;\n  border-radius: 17px;\n  padding: 0;\n  width: min(610px, 94%);\n  color: inherit;\n  max-height: 92dvh;\n  overflow: auto;\n}\ndialog::backdrop {\n  background: #0b211bb0;\n}\ndialog > .title {\n  position: sticky;\n  top: 0;\n  background: #fff;\n  z-index: 1;\n  padding: 17px 24px;\n  border-bottom: 1px solid var(--line);\n}\n.inside {\n  padding: 22px 24px;\n  overflow-wrap: anywhere;\n}\n#toast {\n  position: fixed;\n  z-index: 10;\n  bottom: 22px;\n  right: 24px;\n  padding: 14px 20px;\n  background: #183c30;\n  color: #fff;\n  max-width: min(420px, 90vw);\n  border-radius: 11px;\n  box-shadow: 0 5px 25px #182f2422;\n}\n.error {\n  font-size: 13px;\n}\n.error:empty {\n  display: none;\n}\n.hint {\n  background: var(--tint);\n  padding: 14px;\n  border-radius: 10px;\n  font-size: 13px;\n}\npre,\n.text {\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n  font: inherit;\n}\ndetails {\n  min-width: 0;\n}\nsummary {\n  cursor: pointer;\n  font-weight: 600;\n}\n.chat {\n  max-height: 42vh;\n  overflow: auto;\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n}\n.bubble {\n  padding: 10px 14px;\n  background: #f2f2ef;\n  border-radius: 12px;\n  max-width: 90%;\n  align-self: start;\n}\n.mine {\n  align-self: end;\n  background: var(--tint);\n}\n.mobile,\n#veil {\n  display: none;\n}\n@media (max-width: 1090px) {\n  .split {\n    grid-template-columns: 1fr;\n  }\n  .stats {\n    grid-template-columns: repeat(2, minmax(0, 1fr));\n  }\n}\n@media (max-width: 840px) {\n  aside {\n    transform: translateX(-100%);\n  }\n  .open aside {\n    transform: none;\n  }\n  .open #veil {\n    display: block;\n    position: fixed;\n    inset: 0;\n    background: #0b211b90;\n    z-index: 4;\n    border: none;\n    border-radius: 0;\n  }\n  .mobile {\n    display: inline-flex;\n  }\n  main {\n    margin: 0;\n  }\n  #auth {\n    padding: 32px;\n  }\n  .motto {\n    font-size: 38px;\n  }\n}\n@media (max-width: 620px) {\n  .grid,\n  .signin {\n    grid-template-columns: 1fr;\n  }\n  .motto,\n  .photo,\n  #sync,\n  #identity > div,\n  .site svg:first-child {\n    display: none;\n  }\n  .cover {\n    padding: 20px 0;\n  }\n  .cover .brand {\n    padding: 0 25px;\n  }\n  #login {\n    padding: 13px;\n  }\n  #auth {\n    padding: 28px 22px 16px;\n  }\n  .workspace {\n    padding: 22px 14px;\n  }\n  h1 {\n    font-size: 25px;\n  }\n  .card {\n    padding: 15px;\n  }\n  .stats {\n    gap: 9px;\n  }\n  .stats .row {\n    font-size: 12px;\n    gap: 6px;\n  }\n  .stats .card {\n    padding: 12px;\n  }\n  .metric {\n    font-size: 21px;\n  }\n  .inside {\n    padding: 17px;\n  }\n  .tile {\n    width: 29px;\n    height: 29px;\n  }\n  .row {\n    gap: 8px;\n  }\n  .item .fill {\n    min-width: 120px;\n  }\n  .heading {\n    margin-bottom: 17px;\n  }\n  header {\n    height: 60px;\n  }\n  .thumb {\n    width: 48px;\n    height: 45px;\n  }\n  .search {\n    width: 100%;\n  }\n}\n\n.ob {\n  --ob-green: #1c5a45;\n  --ob-line: #dce4dd;\n  --ob-muted: #5f6e67;\n  min-width: 0;\n  color: #202f29;\n  text-align: left;\n  font: 14px/1.45 \"Segoe UI\", Arial, sans-serif;\n}\n.ob * { box-sizing: border-box }\n.ob .ob-head, .ob-tabs, .ob-line, .ob-title, .ob-status {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n}\n.ob .ob-head { border-bottom: 1px solid var(--ob-line); flex-wrap: wrap; margin-bottom: 18px }\n.ob-tabs { gap: 22px; flex-wrap: wrap; justify-content: flex-start }\n.ob .ob-tabs button, .ob-line button, .ob summary, .ob-head a {\n  display: inline-flex;\n  align-items: center;\n  background: none;\n  border: none;\n  border-radius: 0;\n  color: var(--ob-green);\n  padding: 0;\n  text-decoration: none;\n  cursor: pointer;\n  font: 600 13px/1.5 \"Segoe UI\", Arial, sans-serif;\n}\n.ob .ob-tabs button {\n  color: var(--ob-muted);\n  font-size: 15px;\n  padding: 12px 0;\n  border-bottom: 3px solid transparent;\n  gap: 8px;\n  margin-bottom: -1px;\n}\n.ob .ob-tabs button[aria-pressed=true] { border-color: var(--ob-green); color: var(--ob-green) }\n.ob-tabs span, .ob-title b {\n  border-radius: 9px;\n  padding: 2px 8px;\n  font-size: 12px;\n  color: #536158;\n  background: #e6ebe5;\n  font-variant-numeric: tabular-nums;\n}\n.ob-tabs [aria-pressed=true] span { background: var(--ob-green); color: #fff }\n.ob .ob-head a:hover, .ob summary:hover, .ob-line button:hover { text-decoration: underline }\n.ob-grid { display: grid; gap: 15px; grid-template-columns: repeat(3,minmax(0,1fr)); align-items: stretch }\n.ob-history { grid-template-columns: repeat(2,minmax(0,1fr)) }\n.ob-completed { grid-template-columns: minmax(0,1fr) }\n.ob-lane {\n  --tone: #1c644d;\n  --light: #d4eadd;\n  background: #edf0ea;\n  border-radius: 15px;\n  padding: 0 11px 12px;\n  min-height: 256px;\n  min-width: 0;\n}\n.ob-lane[data-group=new] { --tone: #935909; --light: #f7e6c6 }\n.ob-lane[data-group=delivering] { --tone: #325f9a; --light: #dbe7f8 }\n.ob-lane[data-group=cancelled] { --tone: #a03d33; --light: #f7deda }\n.ob-lane[data-group=returned] { --tone: #755085; --light: #eadeef }\n.ob-title { padding: 16px 5px 14px }\n.ob .ob-title h2 {\n  display: flex;\n  align-items: center;\n  gap: 9px;\n  margin: 0;\n  color: #203229;\n  font: 650 16px/1.4 \"Segoe UI\", Arial, sans-serif;\n  letter-spacing: -.3px;\n  text-transform: none;\n}\n.ob-title h2::before { content: \"\"; background: var(--tone); width: 9px; height: 9px; border-radius: 50% }\n.ob-title b { color: var(--tone); background: var(--light); font-size: 13px }\n.ob-ticket {\n  margin-bottom: 10px;\n  padding: clamp(12px,1.1vw,18px);\n  border: 1px solid var(--ob-line);\n  border-radius: 12px;\n  box-shadow: 0 2px 4px #20322905;\n  background: white;\n  overflow-wrap: anywhere;\n}\n.ob-ticket:last-child { margin-bottom: 0 }\n.ob-line { flex-wrap: wrap }\n.ob-line time, .ob-phone, .ob-status span { font-size: 12px; color: var(--ob-muted) }\n.ob-guest { margin-top: 12px; font-size: 15px; font-weight: 600 }\n.ob-items, .ob details div { margin: 10px 0; color: #47574d; font-size: 13px; white-space: pre-line }\n.ob-value { border-top: 1px solid #e8ede7; padding-top: 10px; font-size: 16px }\n.ob-status { margin-top: 10px }\n.ob .ob-status select {\n  min-width: 0;\n  width: auto;\n  flex: 1;\n  max-width: 170px;\n  margin: 0;\n  border: 1px solid var(--ob-line);\n  border-radius: 8px;\n  padding: 8px;\n  background: #f8faf7;\n  font: 600 13px/1.4 \"Segoe UI\", Arial, sans-serif;\n  color: var(--ob-green);\n  cursor: pointer;\n}\n.ob select:disabled { opacity: .6; cursor: wait }\n.ob-empty { text-align: center; padding: 60px 10px; color: var(--ob-muted); font-size: 13px }\n.ob [data-more] { width: 100%; padding: 10px; border: 1px solid var(--ob-line); border-radius: 10px; background: #fff; cursor: pointer }\n.ob-alert:not([hidden]) { color: #962e23; padding: 10px 12px; background: #fff1ed; border-radius: 10px; margin-bottom: 12px }\n@media (max-width: 1060px) {\n  .ob-grid { gap: 8px }\n  .ob-lane { padding: 0 7px 8px }\n  .ob-status span { display: none }\n  .ob .ob-status select { max-width: none }\n}\n@media (max-width: 740px) {\n  .ob-grid { grid-template-columns: 1fr }\n  .ob-lane { min-height: 0; padding: 0 10px 10px }\n  .ob-empty { padding: 24px 8px }\n  .ob-tabs { gap: 12px }\n  .ob .ob-tabs button { font-size: 13px; gap: 4px }\n  .ob-head a { margin-bottom: 8px }\n  .ob-status span { display: inline }\n  .ob .ob-status select { max-width: 185px; min-height: 42px }\n}\n@media (max-width: 620px) {\n  .ob-summary .stats .tile { display: none }\n  .ob-summary .stats .card { display: flex; flex-direction: column; justify-content: space-between; padding: 11px 9px }\n  .ob-summary .stats .metric { font-size: clamp(16px,4.5vw,20px); margin-top: 6px }\n  .ob .ob-head a { margin-bottom: 0 }\n}\n\n.ob-summary .stats { grid-template-columns: repeat(3,minmax(0,1fr)) }\n\n.order-bell { display:flex; align-items:center; gap:5px; flex-wrap:wrap }\n.order-bell button {\n  border-radius:9px; color:#385849; font:600 13px/1.35 \"Segoe UI\",Arial,sans-serif;\n  background:#fff; border:1px solid #dce3db; padding:8px 11px; cursor:pointer;\n}\n.order-bell .bell-switch[aria-pressed=true] { color:#1c5a45; background:#e6f1e8 }\n.order-bell .bell-switch::before { content:\"\"; display:inline-block; width:7px; height:7px; border-radius:50%; margin-right:6px; background:#98a59d; vertical-align:1px }\n.order-bell .bell-switch[aria-pressed=true]::before { background:#21865e }\n.order-bell button:hover { border-color:#749883 }\n.order-bell .bell-test { background:transparent; border-color:transparent }\n@media (max-width:620px) {\n  .heading .order-bell { flex-basis:100% }\n  .order-bell button { min-height:40px }\n}\n\n/* Сертификаты и статусы лояльности */\n.certificate-editor { display: grid; gap: 18px; }\n.certificate-intro, .certificate-footer { display: flex; align-items: center; justify-content: space-between; gap: 16px; }\n.certificate-intro h2 { margin: 0 0 4px; }\n.certificate-intro .primary, .certificate-footer .primary { white-space: nowrap; }\n.certificate-list { display: grid; gap: 14px; }\n.certificate-card { background: #fff; border: 1px solid var(--line); border-radius: 14px; padding: 18px; box-shadow: 0 3px 14px #20322908; }\n.certificate-card:hover { border-color: #b7c8bb; }\n.certificate-top { display: grid; grid-template-columns: minmax(230px, 1fr) minmax(150px, .42fr) minmax(150px, .42fr) auto; gap: 14px; align-items: end; }\n.certificate-field label { position: relative; color: var(--muted); font-size: 12px; }\n.certificate-field input { padding-right: 28px; }\n.certificate-suffix { position: absolute; right: 12px; bottom: 11px; color: var(--muted); font-size: 14px; }\n.certificate-actions { display: flex; align-items: center; gap: 3px; padding-bottom: 2px; }\n.certificate-actions button { min-width: 35px; min-height: 35px; }\n.certificate-move { font-size: 22px; color: var(--green); }\n.certificate-delete { color: #d72f68; }\n.certificate-add { color: var(--green); }\n.certificate-conditions { display: grid; gap: 8px; margin-top: 16px; padding-top: 14px; border-top: 1px solid #eef1ed; }\n.certificate-condition { display: grid; grid-template-columns: 28px auto minmax(170px, 1.15fr) minmax(150px, .9fr) minmax(110px, .55fr) 55px auto; align-items: center; gap: 9px; color: var(--muted); font-size: 13px; }\n.certificate-condition select, .certificate-condition input { min-height: 38px; padding: 8px 10px; }\n.certificate-remove-condition { color: #89938e; font-size: 20px; }\n.certificate-unit { color: #536158; font-weight: 600; }\n.certificate-or { border: 0; background: transparent; padding: 5px 0; color: var(--green); justify-content: flex-start; }\n.certificate-or:hover { background: transparent; text-decoration: underline; }\n.certificate-footer { padding-top: 4px; }\n@media (max-width: 900px) {\n  .certificate-top { grid-template-columns: 1fr 1fr; }\n  .certificate-name { grid-column: 1 / -1; }\n  .certificate-actions { justify-content: flex-end; }\n  .certificate-condition { grid-template-columns: 28px auto 1fr 1fr; }\n  .certificate-condition input { grid-column: 3; }\n  .certificate-unit, .certificate-or { grid-column: 4; }\n}\n@media (max-width: 620px) {\n  .certificate-intro, .certificate-footer { align-items: stretch; flex-direction: column; }\n  .certificate-intro .primary, .certificate-footer .primary { width: 100%; }\n  .certificate-card { padding: 13px; }\n  .certificate-top { grid-template-columns: 1fr; }\n  .certificate-name { grid-column: auto; }\n  .certificate-actions { justify-content: flex-start; }\n  .certificate-condition { grid-template-columns: 28px 1fr; }\n  .certificate-condition > span:first-of-type { grid-column: 2; }\n  .certificate-condition select, .certificate-condition input, .certificate-unit, .certificate-or { grid-column: 2; width: 100%; }\n}\n.certificate-card.dragging { opacity: .48; border-color: var(--green); }\n.certificate-card[draggable=\"true\"] { cursor: grab; }\n.certificate-card[draggable=\"true\"]:active { cursor: grabbing; }\n\n/* Dashboard inspired by the UDS-style overview screen. The order board itself\n   lives in the Orders tab, while this page focuses on statistics and offers. */\n.home-dashboard { display: grid; gap: 24px; }\n.home-dashboard-top { display: flex; align-items: flex-start; gap: 24px; }\n.home-promo-strip { display: grid; grid-template-columns: repeat(4, minmax(125px, 1fr)); gap: 14px; flex: 1; }\n.home-promo-tile { position: relative; min-height: 116px; padding: 14px; overflow: hidden; border: 0; border-radius: 15px; color: #fff; text-align: left; box-shadow: 0 8px 18px #283a3518; }\n.home-promo-tile span { position: relative; z-index: 1; max-width: 105px; font-size: 15px; line-height: 1.15; font-weight: 750; }\n.home-promo-tile i { position: absolute; right: 12px; bottom: -6px; color: #fff8; font-size: 66px; font-style: normal; line-height: 1; transform: rotate(-12deg); }\n.home-promo-tile-1 { background: linear-gradient(140deg, #5f22c8, #e26b9e); }\n.home-promo-tile-2 { background: linear-gradient(140deg, #0864bc, #e6a026); }\n.home-promo-tile-3 { background: linear-gradient(140deg, #1555d8, #4a2bb5); }\n.home-promo-tile-4 { background: linear-gradient(140deg, #db3d80, #ff9a9d); }\n.home-subscription { display: flex; align-items: flex-start; gap: 9px; min-width: 176px; padding: 8px 5px; }\n.home-subscription b, .home-subscription a { display: block; font-size: 13px; }\n.home-subscription a { color: #4567bd; margin-top: 2px; }\n.home-online-dot { width: 10px; height: 10px; margin-top: 5px; border-radius: 50%; background: #21a35f; box-shadow: 0 0 0 4px #21a35f19; }\n.home-dashboard-grid { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(420px, 1fr); gap: 22px; align-items: start; }\n.home-statistics { display: grid; gap: 12px; }\n.home-section-heading { display: flex; align-items: baseline; justify-content: space-between; padding: 0 2px 3px; }\n.home-section-heading h2 { margin: 0; font-size: 18px; }\n.home-section-heading span { color: var(--muted); font-size: 12px; }\n.home-stat-block { position: relative; padding: 15px 16px; border: 1px solid var(--line); border-radius: 13px; background: #fff; box-shadow: 0 2px 3px #1f382704; }\n.home-stat-heading { display: flex; align-items: center; gap: 8px; color: var(--green); font-size: 13px; font-weight: 650; }\n.home-stat-heading svg { width: 17px; height: 17px; }\n.home-metric { display: inline-flex; flex-direction: column; min-width: 28%; margin: 15px 8% 0 0; gap: 2px; }\n.home-metric span { color: var(--muted); font-size: 12px; }\n.home-metric b { font-size: 15px; }\n.home-chevron { position: absolute; top: 45%; right: 14px; padding: 0; border: 0; background: transparent; color: #819087; font-size: 27px; font-weight: 400; }\n.home-chevron:hover { background: transparent; color: var(--green); }\n.home-recommendations { display: grid; gap: 12px; }\n.home-recommendation { display: flex; align-items: center; justify-content: space-between; min-height: 82px; padding: 14px 18px; overflow: hidden; border-radius: 13px; color: #17352b; }\n.home-recommendation > div { display: grid; gap: 3px; }\n.home-recommendation b { font-size: 13px; }\n.home-recommendation span { font-size: 12px; opacity: .84; }\n.home-recommendation button { justify-self: start; margin-top: 5px; padding: 4px 11px; border-color: #ffffff88; background: #ffffff55; font-size: 11px; }\n.home-recommendation i { min-width: 52px; color: #fff9; font-size: 42px; font-style: normal; text-align: center; }\n.home-recommendation.cyan { background: linear-gradient(110deg, #16b6df, #178bd4); color: #fff; }\n.home-recommendation.violet { background: linear-gradient(110deg, #4133d6, #9b42dc); color: #fff; }\n.home-recommendation.lime { background: linear-gradient(110deg, #b4e79f, #f4e8a4); }\n.home-recommendation.gray { background: linear-gradient(110deg, #eef1ed, #d9e0db); }\n.home-recommendation.blue { background: linear-gradient(110deg, #2672dc, #174cc1); color: #fff; }\n.home-recommendation.deep-blue { background: linear-gradient(110deg, #0961cf, #2421a2); color: #fff; }\n.order-status-shortcuts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 16px; }\n.order-status-shortcut { justify-content: space-between; min-height: 76px; padding: 16px 18px; border: 1px solid var(--line); border-radius: 13px; background: #fff; text-align: left; box-shadow: 0 2px 3px #1f382704; }\n.order-status-shortcut span { color: #3e4e47; font-size: 13px; font-weight: 650; }\n.order-status-shortcut b { display: grid; place-items: center; min-width: 30px; height: 30px; border-radius: 9px; font-size: 14px; }\n.order-status-new b { color: #925909; background: #f7e6c6; }\n.order-status-in_progress b { color: var(--green); background: #dcefe5; }\n.order-status-delivering b { color: #325f9a; background: #dbe7f8; }\n.order-status-history b { color: #755085; background: #eadeef; }\n.order-status-shortcut:hover { border-color: #b7cabe; transform: translateY(-1px); }\n.orders-table-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 12px; }\n.orders-table-heading h2 { margin: 0; font-size: 17px; }\n.orders-table-scroll { overflow-x: auto; }\n.orders-table { width: 100%; min-width: 760px; border-collapse: collapse; }\n.orders-table th { padding: 10px 12px; border-bottom: 1px solid var(--line); color: var(--muted); font-size: 11px; font-weight: 650; text-align: left; text-transform: uppercase; }\n.orders-table td { padding: 13px 12px; border-bottom: 1px solid #edf0ed; vertical-align: middle; font-size: 13px; }\n.orders-table tr:last-child td { border-bottom: 0; }\n.orders-table-items { max-width: 270px; color: #47574d; }\n.orders-table td > button { margin-right: 5px; padding: 7px 9px; }\n.orders-table td > button svg { width: 16px; height: 16px; }\n.orders-table tbody tr.item:hover { background: #f7faf6; }\n.loyalty-profile { padding: 21px; border: 1px solid var(--line); border-radius: 15px; background: #fff; box-shadow: 0 2px 3px #1f382704; }\n.loyalty-profile-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 14px; }\n.loyalty-profile-heading h2 { margin: 0; font-size: 18px; }\n.loyalty-banner-list { display: grid; gap: 10px; }\n.loyalty-banner { display: flex; align-items: center; gap: 12px; padding: 13px 15px; border: 1px solid #e1e6e1; border-radius: 12px; background: #f7f9f6; }\n.loyalty-banner.active { border-color: #9ac9aa; background: linear-gradient(110deg, #edf8ef, #f8fbf6); box-shadow: 0 0 0 2px #1c5a4510; }\n.loyalty-banner.earned { background: #f2f7f1; }\n.loyalty-banner.locked { opacity: .78; }\n.loyalty-banner-mark { display: grid; place-items: center; width: 38px; height: 38px; flex: 0 0 38px; border-radius: 11px; color: #78877e; background: #e5ebe5; }\n.loyalty-banner.active .loyalty-banner-mark { color: #fff; background: var(--green); }\n.loyalty-banner.earned .loyalty-banner-mark { color: #26734c; background: #d7eddd; }\n.loyalty-banner-mark svg { width: 19px; height: 19px; }\n.loyalty-banner-body { min-width: 0; flex: 1; }\n.loyalty-banner-title { display: flex; align-items: center; gap: 10px; }\n.loyalty-banner-title strong { font-size: 14px; }\n.loyalty-banner-title span { padding: 3px 8px; border-radius: 999px; color: #597263; background: #e7eee8; font-size: 11px; }\n.loyalty-banner.active .loyalty-banner-title span { color: #fff; background: var(--green); }\n.loyalty-banner-benefits { margin-top: 3px; color: var(--green); font-size: 12px; font-weight: 650; }\n.loyalty-banner-condition { margin-top: 3px; overflow: hidden; color: var(--muted); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }\n.loyalty-progress { height: 5px; margin-top: 8px; overflow: hidden; border-radius: 999px; background: #dfe7df; }\n.loyalty-progress i { display: block; height: 100%; border-radius: inherit; background: var(--green); }\n.loyalty-progress-value { min-width: 37px; color: var(--green); font-size: 12px; text-align: right; }\n@media (max-width: 1050px) {\n  .home-dashboard-top { display: block; }\n  .home-subscription { margin-top: 12px; }\n  .home-dashboard-grid { grid-template-columns: 1fr; }\n}\n@media (max-width: 700px) {\n  .order-status-shortcuts { grid-template-columns: repeat(2, minmax(0, 1fr)); }\n  .order-status-shortcut { min-height: 64px; padding: 12px; }\n  .home-promo-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }\n  .home-promo-tile { min-height: 92px; }\n  .home-metric { min-width: 40%; margin-right: 4%; }\n  .home-recommendation { min-height: 90px; padding: 12px; }\n  .loyalty-profile { padding: 15px; }\n  .loyalty-profile-heading { display: block; }\n  .loyalty-profile-heading .meta { display: block; margin-top: 4px; }\n  .loyalty-banner { align-items: flex-start; padding: 11px; }\n  .loyalty-banner-title { display: block; }\n  .loyalty-banner-title span { display: inline-block; margin: 4px 0 0; }\n}\n\n.profile-turnover { margin-top: 20px; padding: 16px; border: 1px solid var(--line); border-radius: 13px; background: #f7faf6; }\n.profile-turnover-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 12px; }\n.profile-turnover-heading h3 { margin: 0; }\n.profile-turnover-heading strong { color: var(--green); font-size: 24px; }\n.profile-turnover-tabs { display: flex; flex-wrap: wrap; gap: 7px; }\n.profile-turnover-tabs button { padding: 7px 11px; border-radius: 999px; font-size: 12px; }\n.profile-turnover-tabs button.selected { color: #fff; background: var(--green); border-color: var(--green); }\n.user-loyalty-editor { display: grid; gap: 13px; margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--line); }\n.user-loyalty-editor h3 { margin: 0; }\n.user-loyalty-editor .primary { justify-self: start; }\n.order-detail { display: grid; gap: 0; }\n.order-detail-status { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: -4px 0 14px; color: var(--muted); font-size: 12px; }\n.order-detail-status b { padding: 5px 10px; border-radius: 999px; color: var(--green); background: #e3f0e7; font-size: 12px; }\n.order-detail-section { padding: 16px 0; border-top: 1px solid var(--line); }\n.order-detail-section h3 { margin-bottom: 10px; color: var(--muted); font-size: 13px; font-weight: 600; }\n.order-detail-total, .order-detail-row { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; padding: 6px 0; }\n.order-detail-total { font-size: 16px; }\n.order-detail-total strong { font-size: 18px; }\n.order-detail-item { padding: 5px 0 10px; color: var(--ink); font-size: 14px; }\n.order-detail-row.muted { color: var(--muted); }\n.order-detail-row.strong { margin-top: 5px; padding-top: 11px; border-top: 1px solid #edf0ed; font-size: 15px; }\n.order-detail-row.bonus { color: #5967ab; }\n.order-detail-name { margin-bottom: 3px; font-size: 16px; font-weight: 650; }\n.order-detail-client { display: flex; align-items: center; gap: 11px; margin-bottom: 12px; }\n.order-detail-avatar { display: grid; place-items: center; width: 42px; height: 42px; border-radius: 50%; color: var(--green); background: #dcefe5; font-weight: 700; }\n.order-detail-client p { margin-top: 2px; }\n.order-detail-section > p { white-space: pre-line; }\n@media (max-width: 600px) {\n  .profile-turnover-heading { align-items: flex-start; flex-direction: column; }\n  .profile-turnover-heading strong { font-size: 21px; }\n  .profile-turnover-tabs button { flex: 1 1 30%; }\n  .order-detail-row { align-items: flex-start; }\n}\n\n.dashboard-heading { margin-bottom: 10px; }\n.dashboard-period-tabs { display: flex; flex-wrap: wrap; gap: 7px; margin: 0 0 17px; }\n.dashboard-period-tabs button { padding: 8px 14px; border-radius: 999px; color: var(--muted); background: #fff; }\n.dashboard-period-tabs button.selected { color: #fff; background: var(--green); border-color: var(--green); }\n.dashboard-period-tabs button:hover { border-color: var(--green); }\n.home-dashboard-only > .card { margin-top: 16px; }\n@media (max-width: 700px) {\n  .dashboard-period-tabs button { flex: 1 1 28%; padding: 8px 9px; }\n}\n\n.settings-preview-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; margin-bottom: 15px; }\n.settings-preview-heading h2 { margin-bottom: 4px; }\n.settings-preview-badge { flex: 0 0 auto; padding: 5px 9px; border-radius: 999px; color: #236548; background: #e2f2e7; font-size: 10px; font-weight: 700; letter-spacing: .4px; text-transform: uppercase; }\n.settings-preview-site { overflow: hidden; border: 1px solid #dfe8df; border-radius: 16px; background: #f7faf6; box-shadow: 0 5px 18px #1f38240c; }\n.settings-preview-hero { min-height: 260px; padding: 28px 25px; display: flex; align-items: center; background-position: center; background-size: cover; }\n.settings-preview-hero-copy { max-width: 430px; color: #fff; }\n.settings-preview-hero-copy > span { display: block; margin-bottom: 8px; color: #153f30; font-size: 10px; font-weight: 700; letter-spacing: 1.4px; text-transform: uppercase; }\n.settings-preview-hero-copy h3 { margin: 0 0 9px; color: #000; font: 42px/1 Georgia,serif; letter-spacing: -1px; }\n.settings-preview-hero-copy p { margin: 0 0 17px; color: #eff8f0; font-size: 12px; line-height: 1.55; }\n.settings-preview-hero-copy button { padding: 9px 13px; border: 0; border-radius: 9px; color: #173c2e; background: #fff; font-size: 11px; font-weight: 700; }\n.settings-preview-loyalty { display: grid; grid-template-columns: 105px 1fr; gap: 15px; align-items: center; padding: 17px; background: #fff; }\n.settings-preview-loyalty img { width: 105px; height: 85px; border-radius: 10px; object-fit: cover; background: #e9eee9; }\n.settings-preview-loyalty small { color: #59806a; font-size: 10px; font-weight: 700; letter-spacing: 1px; text-transform: uppercase; }\n.settings-preview-loyalty h3 { margin: 4px 0 5px; font-size: 16px; }\n.settings-preview-loyalty p { display: -webkit-box; overflow: hidden; margin: 0; color: var(--muted); font-size: 11px; line-height: 1.45; -webkit-box-orient: vertical; -webkit-line-clamp: 3; }\n.settings-preview-contact { display: flex; justify-content: space-between; gap: 12px; padding: 12px 17px; border-top: 1px solid #e8eee8; color: var(--muted); background: #f7faf6; font-size: 11px; }\n.settings-preview-contact b { color: var(--green); }\n.settings-preview-contact span { text-align: right; }\n.settings-editor-form > .stack { gap: 16px; }\n@media (max-width: 1050px) { .settings-preview-hero-copy h3 { font-size: 35px; } }\n@media (max-width: 600px) {\n  .settings-preview-heading { display: block; }\n  .settings-preview-badge { display: inline-block; margin-top: 10px; }\n  .settings-preview-hero { min-height: 230px; padding: 20px; }\n  .settings-preview-hero-copy h3 { font-size: 32px; }\n  .settings-preview-loyalty { grid-template-columns: 82px 1fr; gap: 11px; padding: 12px; }\n  .settings-preview-loyalty img { width: 82px; height: 72px; }\n  .settings-preview-contact { display: block; }\n  .settings-preview-contact span { display: block; margin-top: 5px; text-align: left; }\n}\n\n/* Рекомендации и размеры изображений в редакторе контента. */\n.image-guidance {\n  display: block;\n  margin-top: -6px;\n  color: var(--muted);\n  font-size: 11px;\n  line-height: 1.45;\n}\n.settings-preview-hero {\n  aspect-ratio: 3 / 2;\n  min-height: 0;\n}\n.settings-preview-hero-copy > span,\n.settings-preview-hero-copy h3 {\n  transition: color .16s ease;\n}\n.settings-preview-loyalty img {\n  aspect-ratio: 8 / 5;\n  height: auto;\n}\n@media (max-width: 600px) {\n  .settings-preview-hero { aspect-ratio: 4 / 3; }\n  .settings-preview-loyalty img { aspect-ratio: 3 / 2; }\n}\n","/icons.svg":"<svg xmlns=\"http://www.w3.org/2000/svg\">\n<symbol id=\"Wheat\" viewBox=\"0 0 24 24\"><path d=\"M2 22 16 8\"/><path d=\"M3.47 12.53 5 11l1.53 1.53a3.5 3.5 0 0 1 0 4.94L5 19l-1.53-1.53a3.5 3.5 0 0 1 0-4.94\"/><path d=\"M7.47 8.53 9 7l1.53 1.53a3.5 3.5 0 0 1 0 4.94L9 15l-1.53-1.53a3.5 3.5 0 0 1 0-4.94\"/><path d=\"M11.47 4.53 13 3l1.53 1.53a3.5 3.5 0 0 1 0 4.94L13 11l-1.53-1.53a3.5 3.5 0 0 1 0-4.94\"/><path d=\"M20 2h2v2a4 4 0 0 1-4 4h-2V6a4 4 0 0 1 4-4\"/><path d=\"M11.47 17.47 13 19l-1.53 1.53a3.5 3.5 0 0 1-4.94 0L5 19l1.53-1.53a3.5 3.5 0 0 1 4.94 0\"/><path d=\"M15.47 13.47 17 15l-1.53 1.53a3.5 3.5 0 0 1-4.94 0L9 15l1.53-1.53a3.5 3.5 0 0 1 4.94 0\"/><path d=\"M19.47 9.47 21 11l-1.53 1.53a3.5 3.5 0 0 1-4.94 0L13 11l1.53-1.53a3.5 3.5 0 0 1 4.94 0\"/></symbol>\n<symbol id=\"LayoutDashboard\" viewBox=\"0 0 24 24\"><rect width=\"7\" height=\"9\" x=\"3\" y=\"3\" rx=\"1\"/><rect width=\"7\" height=\"5\" x=\"14\" y=\"3\" rx=\"1\"/><rect width=\"7\" height=\"9\" x=\"14\" y=\"12\" rx=\"1\"/><rect width=\"7\" height=\"5\" x=\"3\" y=\"16\" rx=\"1\"/></symbol>\n<symbol id=\"ChartNoAxesCombined\" viewBox=\"0 0 24 24\"><path d=\"M12 16v5\"/><path d=\"M16 14.639V21\"/><path d=\"M20 10.656V21\"/><path d=\"m22 3-8.646 8.646a.5.5 0 0 1-.708 0L9.354 8.354a.5.5 0 0 0-.707 0L2 15\"/><path d=\"M4 18.463V21\"/><path d=\"M8 14.656V21\"/></symbol>\n<symbol id=\"History\" viewBox=\"0 0 24 24\"><path d=\"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8\"/><path d=\"M3 3v5h5\"/><path d=\"M12 7v5l4 2\"/></symbol>\n<symbol id=\"Users\" viewBox=\"0 0 24 24\"><path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\"/><path d=\"M16 3.128a4 4 0 0 1 0 7.744\"/><path d=\"M22 21v-2a4 4 0 0 0-3-3.87\"/><circle cx=\"9\" cy=\"7\" r=\"4\"/></symbol>\n<symbol id=\"Mail\" viewBox=\"0 0 24 24\"><path d=\"m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7\"/><rect x=\"2\" y=\"4\" width=\"20\" height=\"16\" rx=\"2\"/></symbol>\n<symbol id=\"ClipboardList\" viewBox=\"0 0 24 24\"><rect width=\"8\" height=\"4\" x=\"8\" y=\"2\" rx=\"1\" ry=\"1\"/><path d=\"M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2\"/><path d=\"M12 11h4\"/><path d=\"M12 16h4\"/><path d=\"M8 11h.01\"/><path d=\"M8 16h.01\"/></symbol>\n<symbol id=\"MessageSquareText\" viewBox=\"0 0 24 24\"><path d=\"M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z\"/><path d=\"M7 11h10\"/><path d=\"M7 15h6\"/><path d=\"M7 7h8\"/></symbol>\n<symbol id=\"MessagesSquare\" viewBox=\"0 0 24 24\"><path d=\"M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z\"/><path d=\"M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1\"/></symbol>\n<symbol id=\"UtensilsCrossed\" viewBox=\"0 0 24 24\"><path d=\"m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8\"/><path d=\"M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0zm0 0 7 7\"/><path d=\"m2.1 21.8 6.4-6.3\"/><path d=\"m19 5-7 7\"/></symbol>\n<symbol id=\"Newspaper\" viewBox=\"0 0 24 24\"><path d=\"M15 18h-5\"/><path d=\"M18 14h-8\"/><path d=\"M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-4 0v-9a2 2 0 0 1 2-2h2\"/><rect width=\"8\" height=\"4\" x=\"10\" y=\"6\" rx=\"1\"/></symbol>\n<symbol id=\"Ticket\" viewBox=\"0 0 24 24\"><path d=\"M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z\"/><path d=\"M13 5v2\"/><path d=\"M13 17v2\"/><path d=\"M13 11v2\"/></symbol>\n<symbol id=\"UserRoundCog\" viewBox=\"0 0 24 24\"><path d=\"m14.305 19.53.923-.382\"/><path d=\"m15.228 16.852-.923-.383\"/><path d=\"m16.852 15.228-.383-.923\"/><path d=\"m16.852 20.772-.383.924\"/><path d=\"m19.148 15.228.383-.923\"/><path d=\"m19.53 21.696-.382-.924\"/><path d=\"M2 21a8 8 0 0 1 10.434-7.62\"/><path d=\"m20.772 16.852.924-.383\"/><path d=\"m20.772 19.148.924.383\"/><circle cx=\"10\" cy=\"8\" r=\"5\"/><circle cx=\"18\" cy=\"18\" r=\"3\"/></symbol>\n<symbol id=\"MousePointerClick\" viewBox=\"0 0 24 24\"><path d=\"M14 4.1 12 6\"/><path d=\"m5.1 8-2.9-.8\"/><path d=\"m6 12-1.9 2\"/><path d=\"M7.2 2.2 8 5.1\"/><path d=\"M9.037 9.69a.498.498 0 0 1 .653-.653l11 4.5a.5.5 0 0 1-.074.949l-4.349 1.041a1 1 0 0 0-.74.739l-1.04 4.35a.5.5 0 0 1-.95.074z\"/></symbol>\n<symbol id=\"ShieldCheck\" viewBox=\"0 0 24 24\"><path d=\"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z\"/><path d=\"m9 12 2 2 4-4\"/></symbol>\n<symbol id=\"Megaphone\" viewBox=\"0 0 24 24\"><path d=\"M11 6a13 13 0 0 0 8.4-2.8A1 1 0 0 1 21 4v12a1 1 0 0 1-1.6.8A13 13 0 0 0 11 14H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z\"/><path d=\"M6 14a12 12 0 0 0 2.4 7.2 2 2 0 0 0 3.2-2.4A8 8 0 0 1 10 14\"/><path d=\"M8 6v8\"/></symbol>\n<symbol id=\"Sparkles\" viewBox=\"0 0 24 24\"><path d=\"M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z\"/><path d=\"M20 2v4\"/><path d=\"M22 4h-4\"/><circle cx=\"4\" cy=\"20\" r=\"2\"/></symbol>\n<symbol id=\"Blocks\" viewBox=\"0 0 24 24\"><path d=\"M10 22V7a1 1 0 0 0-1-1H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5a1 1 0 0 0-1-1H2\"/><rect x=\"14\" y=\"2\" width=\"8\" height=\"8\" rx=\"1\"/></symbol>\n<symbol id=\"Settings\" viewBox=\"0 0 24 24\"><path d=\"M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/></symbol>\n<symbol id=\"LogOut\" viewBox=\"0 0 24 24\"><path d=\"m16 17 5-5-5-5\"/><path d=\"M21 12H9\"/><path d=\"M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4\"/></symbol>\n<symbol id=\"ExternalLink\" viewBox=\"0 0 24 24\"><path d=\"M15 3h6v6\"/><path d=\"M10 14 21 3\"/><path d=\"M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6\"/></symbol>\n<symbol id=\"ChevronRight\" viewBox=\"0 0 24 24\"><path d=\"m9 18 6-6-6-6\"/></symbol>\n<symbol id=\"RefreshCw\" viewBox=\"0 0 24 24\"><path d=\"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8\"/><path d=\"M21 3v5h-5\"/><path d=\"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16\"/><path d=\"M8 16H3v5\"/></symbol>\n<symbol id=\"Plus\" viewBox=\"0 0 24 24\"><path d=\"M5 12h14\"/><path d=\"M12 5v14\"/></symbol>\n<symbol id=\"Pencil\" viewBox=\"0 0 24 24\"><path d=\"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z\"/><path d=\"m15 5 4 4\"/></symbol>\n<symbol id=\"Trash2\" viewBox=\"0 0 24 24\"><path d=\"M10 11v6\"/><path d=\"M14 11v6\"/><path d=\"M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6\"/><path d=\"M3 6h18\"/><path d=\"M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2\"/></symbol>\n<symbol id=\"Search\" viewBox=\"0 0 24 24\"><path d=\"m21 21-4.34-4.34\"/><circle cx=\"11\" cy=\"11\" r=\"8\"/></symbol>\n<symbol id=\"X\" viewBox=\"0 0 24 24\"><path d=\"M18 6 6 18\"/><path d=\"m6 6 12 12\"/></symbol>\n<symbol id=\"Menu\" viewBox=\"0 0 24 24\"><path d=\"M4 5h16\"/><path d=\"M4 12h16\"/><path d=\"M4 19h16\"/></symbol>\n<symbol id=\"Check\" viewBox=\"0 0 24 24\"><path d=\"M20 6 9 17l-5-5\"/></symbol>\n<symbol id=\"ArrowRight\" viewBox=\"0 0 24 24\"><path d=\"M5 12h14\"/><path d=\"m12 5 7 7-7 7\"/></symbol>\n<symbol id=\"ArrowUpRight\" viewBox=\"0 0 24 24\"><path d=\"M7 7h10v10\"/><path d=\"M7 17 17 7\"/></symbol>\n<symbol id=\"ShoppingBag\" viewBox=\"0 0 24 24\"><path d=\"M16 10a4 4 0 0 1-8 0\"/><path d=\"M3.103 6.034h17.794\"/><path d=\"M3.4 5.467a2 2 0 0 0-.4 1.2V20a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6.667a2 2 0 0 0-.4-1.2l-2-2.667A2 2 0 0 0 17 2H7a2 2 0 0 0-1.6.8z\"/></symbol>\n<symbol id=\"Banknote\" viewBox=\"0 0 24 24\"><rect width=\"20\" height=\"12\" x=\"2\" y=\"6\" rx=\"2\"/><circle cx=\"12\" cy=\"12\" r=\"2\"/><path d=\"M6 12h.01M18 12h.01\"/></symbol>\n<symbol id=\"Clock3\" viewBox=\"0 0 24 24\"><circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 6v6h4\"/></symbol>\n<symbol id=\"CircleAlert\" viewBox=\"0 0 24 24\"><circle cx=\"12\" cy=\"12\" r=\"10\"/><line x1=\"12\" x2=\"12\" y1=\"8\" y2=\"12\"/><line x1=\"12\" x2=\"12.01\" y1=\"16\" y2=\"16\"/></symbol>\n<symbol id=\"Send\" viewBox=\"0 0 24 24\"><path d=\"M10.03 15.76a3 3 0 0 0-1.8-1.8l-5.71-2.08a1 1 0 0 1 .1-1.8l17-7a1 1 0 0 1 1.3 1.3l-7 17a1 1 0 0 1-1.86-.04z\"/><path d=\"M20.7 3.3 9.34 14.66\"/></symbol>\n<symbol id=\"Eye\" viewBox=\"0 0 24 24\"><path d=\"M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/></symbol>\n<symbol id=\"EyeOff\" viewBox=\"0 0 24 24\"><path d=\"M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.8 10.8 0 0 1-1.444 2.49\"/><path d=\"M14.084 14.158a3 3 0 0 1-4.242-4.242\"/><path d=\"M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143\"/><path d=\"m2 2 20 20\"/></symbol>\n<symbol id=\"Store\" viewBox=\"0 0 24 24\"><path d=\"M15 21v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5\"/><path d=\"M17.774 10.31a1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.451 0 1.12 1.12 0 0 0-1.548 0 2.5 2.5 0 0 1-3.452 0 1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.77-3.248l2.889-4.184A2 2 0 0 1 7 2h10a2 2 0 0 1 1.653.873l2.895 4.192a2.5 2.5 0 0 1-3.774 3.244\"/><path d=\"M4 10.95V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.05\"/></symbol>\n<symbol id=\"Image\" viewBox=\"0 0 24 24\"><rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\" ry=\"2\"/><circle cx=\"9\" cy=\"9\" r=\"2\"/><path d=\"m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21\"/></symbol>\n<symbol id=\"ChevronDown\" viewBox=\"0 0 24 24\"><path d=\"m6 9 6 6 6-6\"/></symbol>\n<symbol id=\"CircleCheck\" viewBox=\"0 0 24 24\"><circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"m16 9-5.5 5.5L8 12\"/></symbol>\n<symbol id=\"LockKeyhole\" viewBox=\"0 0 24 24\"><circle cx=\"12\" cy=\"16\" r=\"1\"/><rect x=\"3\" y=\"10\" width=\"18\" height=\"12\" rx=\"2\"/><path d=\"M7 10V7a5 5 0 0 1 10 0v3\"/></symbol>\n<symbol id=\"Package\" viewBox=\"0 0 24 24\"><path d=\"M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z\"/><path d=\"M12 22V12\"/><polyline points=\"3.29 7 12 12 20.71 7\"/><path d=\"m7.5 4.27 9 5.15\"/></symbol>\n<symbol id=\"Settings2\" viewBox=\"0 0 24 24\"><path d=\"M14 17H5\"/><path d=\"M19 7h-9\"/><circle cx=\"17\" cy=\"17\" r=\"3\"/><circle cx=\"7\" cy=\"7\" r=\"3\"/></symbol>\n<symbol id=\"UserRound\" viewBox=\"0 0 24 24\"><circle cx=\"12\" cy=\"8\" r=\"5\"/><path d=\"M20 21a8 8 0 0 0-16 0\"/></symbol>\n<symbol id=\"MoveRight\" viewBox=\"0 0 24 24\"><path d=\"m18 8 4 4-4 4\"/><path d=\"M2 12h20\"/></symbol>\n<symbol id=\"Wifi\" viewBox=\"0 0 24 24\"><path d=\"M12 20h.01\"/><path d=\"M2 8.82a15 15 0 0 1 20 0\"/><path d=\"M5 12.859a10 10 0 0 1 14 0\"/><path d=\"M8.5 16.429a5 5 0 0 1 7 0\"/></symbol>\n<symbol id=\"CalendarDays\" viewBox=\"0 0 24 24\"><path d=\"M8 2v3\"/><path d=\"M16 2v3\"/><rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\"/><path d=\"M3 9h18\"/><path d=\"M8 13h.01\"/><path d=\"M12 13h.01\"/><path d=\"M16 13h.01\"/><path d=\"M8 17h.01\"/><path d=\"M12 17h.01\"/><path d=\"M16 17h.01\"/></symbol>\n<symbol id=\"SlidersHorizontal\" viewBox=\"0 0 24 24\"><path d=\"M10 5H3\"/><path d=\"M12 19H3\"/><path d=\"M14 3v4\"/><path d=\"M16 17v4\"/><path d=\"M21 12h-9\"/><path d=\"M21 19h-5\"/><path d=\"M21 5h-7\"/><path d=\"M8 10v4\"/><path d=\"M8 12H3\"/></symbol>\n<symbol id=\"Layers\" viewBox=\"0 0 24 24\"><path d=\"M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z\"/><path d=\"M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12\"/><path d=\"M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17\"/></symbol>\n</svg>"};
const embeddedAdminTypes = {
  "/index.html": "text/html",
  "/app.js": "text/javascript",
  "/style.css": "text/css",
  "/icons.svg": "image/svg+xml",
  "/config.js": "text/javascript",
};
try {
  servePanel = require("./admin/server");
} catch (error) {
  // Резервный режим позволяет открыть панель даже при неполном архиве.
  console.error("Папка admin не найдена. Используется встроенная копия панели.");
  servePanel = (req, res, url, apiOrigin) => {
    const file = url === "/" ? "/index.html" : url;
    if (req.method !== "GET" || !Object.hasOwn(embeddedAdminTypes, file)) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, {
      "Content-Type": embeddedAdminTypes[file] + "; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'self'; connect-src " + apiOrigin + "; img-src 'self' data: https: " + apiOrigin + "; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'",
    });
    if (file === "/config.js") return res.end("window.API=" + JSON.stringify(apiOrigin));
    return res.end(embeddedAdminFiles[file]);
  };
}
const port = Number(process.env.PORT) || 3000;
function origin(value) {
  const url = new URL(value);
  if (
    url.origin !== value ||
    !["https:", "http:"].includes(url.protocol) ||
    (production && url.protocol !== "https:")
  )
    throw Error("Проверьте SITE_ORIGIN и ADMIN_ORIGIN");
  return value;
}
const site = origin(process.env.SITE_ORIGIN || renderUrl || "http://localhost:" + port);
const panel = origin(process.env.ADMIN_ORIGIN || (production ? site : "http://localhost:3001"));
const panelUrl = panel === site ? site + "/admin/" : panel;
const connectionString = process.env.DATABASE_URL;
if ((renderUrl || process.env.RENDER === "true") && !connectionString)
  throw Error("Render требует DATABASE_URL для постоянного хранения данных.");
if (production && (!process.env.ADMIN_EMAIL || (process.env.ADMIN_PASSWORD || "").length < 12))
  throw Error("Задайте ADMIN_EMAIL и ADMIN_PASSWORD от 12 символов.");
const databaseHost = connectionString ? new URL(connectionString).hostname : "";
// Для удалённой PostgreSQL проверка сертификата включена по умолчанию.
// Для базы с самоподписанным сертификатом задайте PGSSL=allow явно
// или передайте корневой сертификат через PG_CA.
const pgSSL = process.env.PGSSL || "verify";
const db = connectionString
  ? new Pool({
      connectionString,
      max: 5,
      connectionTimeoutMillis: 15000,
      ssl:
        pgSSL === "disable" || ["localhost", "127.0.0.1"].includes(databaseHost)
          ? false
          : {
              rejectUnauthorized: pgSSL === "verify",
              ...(process.env.PG_CA ? { ca: process.env.PG_CA.replaceAll("\\n", "\n") } : {}),
            },
    })
  : null;
db?.on("error", () => console.error("Потеряно подключение к PostgreSQL"));
let dbReady = false;
let persistentMenu = null;
let persistentNews = null;
let persistentUsers = null;
let persistentSessions = null;
async function initMessagingDb() {
  if (!db) return;
  await db.query(
    `CREATE TABLE IF NOT EXISTS makosh_auth_store (store_key TEXT PRIMARY KEY, store_value JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`
  );
  const usersStored = await db.query("SELECT store_value FROM makosh_auth_store WHERE store_key='users'");
  if (usersStored.rows.length)
    persistentUsers = Array.isArray(usersStored.rows[0].store_value) ? usersStored.rows[0].store_value : [];
  else {
    persistentUsers = readJson(usersFile, []);
    if (!Array.isArray(persistentUsers)) persistentUsers = [];
    await db.query(
      "INSERT INTO makosh_auth_store(store_key,store_value) VALUES('users',$1::jsonb) ON CONFLICT(store_key) DO NOTHING",
      [JSON.stringify(persistentUsers)]
    );
  }
  const sessionsStored = await db.query(
    "SELECT store_value FROM makosh_auth_store WHERE store_key='sessions'"
  );
  if (sessionsStored.rows.length) persistentSessions = sessionsStored.rows[0].store_value || {};
  else {
    persistentSessions = readJson(sessionsFile, {});
    if (!persistentSessions || typeof persistentSessions !== "object") persistentSessions = {};
    await db.query(
      "INSERT INTO makosh_auth_store(store_key,store_value) VALUES('sessions',$1::jsonb) ON CONFLICT(store_key) DO NOTHING",
      [JSON.stringify(persistentSessions)]
    );
  }
  await db.query(
    `CREATE TABLE IF NOT EXISTS makosh_notifications (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, news_id TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), read_at TIMESTAMPTZ)`
  );
  await db.query(
    `CREATE INDEX IF NOT EXISTS makosh_notifications_user_idx ON makosh_notifications(user_id, created_at DESC)`
  );
  await db.query(
    `CREATE TABLE IF NOT EXISTS makosh_messages (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, sender_id TEXT NOT NULL, sender_role TEXT NOT NULL, body TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), read_at TIMESTAMPTZ)`
  );
  await db.query(
    `CREATE INDEX IF NOT EXISTS makosh_messages_thread_idx ON makosh_messages(user_id, created_at ASC)`
  );
  await db.query(
    `CREATE TABLE IF NOT EXISTS makosh_site_content (content_key TEXT PRIMARY KEY, content JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`
  );
  const menuResult = await db.query("SELECT content FROM makosh_site_content WHERE content_key='menu'");
  if (menuResult.rows.length)
    persistentMenu = Array.isArray(menuResult.rows[0].content) ? menuResult.rows[0].content : [];
  else {
    persistentMenu = readMenu();
    await db.query(
      "INSERT INTO makosh_site_content(content_key,content) VALUES('menu',$1::jsonb) ON CONFLICT(content_key) DO NOTHING",
      [JSON.stringify(persistentMenu)]
    );
  }
  const newsResult = await db.query("SELECT content FROM makosh_site_content WHERE content_key='news'");
  if (newsResult.rows.length)
    persistentNews = Array.isArray(newsResult.rows[0].content) ? newsResult.rows[0].content : [];
  else {
    persistentNews = readNews();
    await db.query(
      "INSERT INTO makosh_site_content(content_key,content) VALUES('news',$1::jsonb) ON CONFLICT(content_key) DO NOTHING",
      [JSON.stringify(persistentNews)]
    );
  }
  dbReady = true;
}
function requireMessagingDb(res) {
  if (!db || !dbReady) {
    send(res, 503, {
      error:
        "Система сообщений пока не подключена. Администратору нужно добавить PostgreSQL и DATABASE_URL в Render.",
    });
    return false;
  }
  return true;
}

const root = __dirname;
const dataDir = process.env.DATA_DIR || path.join(root, "data");
const usersFile = path.join(dataDir, "users.json");
const menuFile = path.join(dataDir, "menu.json");
const newsFile = path.join(dataDir, "news.json");
const sessionsFile = path.join(dataDir, "sessions.json");

const menuSeedFile = path.join(root, "menu_seed.json");

const ADMIN_EMAIL = email(process.env.ADMIN_EMAIL || "admin@makosh.ru");
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const ADMIN_NAME = process.env.ADMIN_NAME || "Администратор";

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

function ensureDir() {
  fs.mkdirSync(dataDir, { recursive: true });
}

function readJson(file, fallback) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return data;
  } catch (e) {
    if (e.code === "ENOENT") return fallback;
    throw e;
  }
}

function writeJson(file, data) {
  ensureDir();
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function readUsers() {
  if (Array.isArray(persistentUsers)) return persistentUsers;
  const data = readJson(usersFile, []);
  return Array.isArray(data) ? data : [];
}
async function writeUsers(users) {
  if (db)
    await db.query(
      "INSERT INTO makosh_auth_store(store_key,store_value,updated_at) VALUES('users',$1::jsonb,NOW()) ON CONFLICT(store_key) DO UPDATE SET store_value=EXCLUDED.store_value,updated_at=NOW()",
      [JSON.stringify(users)]
    );
  try {
    writeJson(usersFile, users);
  } catch (e) {
    if (!db) throw e;
    console.error("Не записана резервная копия users");
  }
  persistentUsers = users;
}

function readMenu() {
  if (Array.isArray(persistentMenu)) return persistentMenu;
  const data = readJson(menuFile, null);
  if (Array.isArray(data)) return data;
  // seed from menu_seed.json once
  try {
    const seed = JSON.parse(fs.readFileSync(menuSeedFile, "utf8"));
    if (Array.isArray(seed) && seed.length) {
      writeJson(menuFile, seed);
      return seed;
    }
  } catch (_) {}
  writeJson(menuFile, []);
  return [];
}
function readNews() {
  if (Array.isArray(persistentNews)) return persistentNews;
  const data = readJson(newsFile, []);
  return Array.isArray(data) ? data : [];
}
let state;
function readOrders() {
  return state.read("orders");
}
async function writeOrders(orders) {
  await state.write("orders", orders);
}

function pointsEligibleItem(item) {
  return !/напит|drink|вода|сок|лимонад|кофе|чай/i.test(`${item?.cat || ""} ${item?.name || ""}`);
}

function calculateOrderPoints(items) {
  const eligible = Array.isArray(items)
    ? items.reduce((sum, item) => {
        const price = Number(item?.price) || 0;
        const qty = Number(item?.qty) || 0;
        return sum + (pointsEligibleItem(item) ? price * qty : 0);
      }, 0)
    : 0;
  // Баллы начисляются за всю подходящую еду в каждом заказе.
  return Math.max(0, Math.floor(eligible));
}

function findOrderOwner(order, users) {
  return users.find((u) => order.userId && String(u.id) === String(order.userId)) ||
    users.find((u) => order.userEmail && u.email && String(u.email).toLowerCase() === String(order.userEmail).toLowerCase()) ||
    null;
}

function syncOrderPoints(order, users) {
  const owner = findOrderOwner(order, users);
  const current = Math.floor(Number(order.pointsApplied) || 0);
  const earned = Math.max(0, Math.floor(Number(order.pointsEarned) || 0));
  const redeemed = Math.max(0, Math.floor(Number(order.redeemedPoints) || 0));
  const active = !["cancelled", "returned"].includes(normalizeOrderStatus(order.status));
  const desired = owner && customer(owner) && active ? earned - redeemed : 0;
  const delta = desired - current;
  if (owner && delta) owner.points = Math.max(0, Math.floor(Number(owner.points) || 0) + delta);
  order.pointsApplied = desired;
  return { owner, delta };
}

function readSessions() {
  if (persistentSessions && typeof persistentSessions === "object") return persistentSessions;
  const data = readJson(sessionsFile, {});
  return data && typeof data === "object" ? data : {};
}
async function writeSessions(sessions) {
  if (db)
    await db.query(
      "INSERT INTO makosh_auth_store(store_key,store_value,updated_at) VALUES('sessions',$1::jsonb,NOW()) ON CONFLICT(store_key) DO UPDATE SET store_value=EXCLUDED.store_value,updated_at=NOW()",
      [JSON.stringify(sessions)]
    );
  try {
    writeJson(sessionsFile, sessions);
  } catch (e) {
    if (!db) throw e;
    console.error("Не записана резервная копия sessions");
  }
  persistentSessions = sessions;
}

function normalizePhone(value) {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 11 && digits[0] === "8") digits = "7" + digits.slice(1);
  else if (digits.length === 10) digits = "7" + digits;
  if (digits.length < 10 || digits.length > 15) return null;
  return "+" + digits;
}

function send(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

async function readBody(req) {
  if (req.body) return req.body;
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= 7 * 1024 * 1024) chunks.push(chunk);
  }
  if (size > 7 * 1024 * 1024) fail(413, "Тело запроса слишком большое.");
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    fail(400, "Некорректный JSON.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) fail(400, "Ожидается объект JSON.");
  return data;
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  return new Promise((resolve, reject) =>
    crypto.scrypt(password, salt, 64, (err, key) =>
      err ? reject(err) : resolve({ salt, hash: key.toString("hex") })
    )
  );
}

async function verifyPassword(password, user) {
  const result = await hashPassword(password, user.salt);
  return crypto.timingSafeEqual(Buffer.from(result.hash, "hex"), Buffer.from(user.passwordHash, "hex"));
}

function publicUser(u) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone || null,
    points: u.points || 0,
    certificateId: u.certificateId || null,
    role: u.role || "user",
    banned: !!u.banned,
    ...(staff(u) ? { panelUrl } : {}),
  };
}

function createToken() {
  return crypto.randomBytes(32).toString("hex");
}

function getToken(req) {
  const h = req.headers.authorization || "";
  if (h.toLowerCase().startsWith("bearer ")) return h.slice(7).trim();
  return null;
}

function getSessionUser(req) {
  const token = getToken(req);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const sess = readSessions()[token];
  if (!sess) return null;
  if (sess.expires && Date.now() > sess.expires) return null;
  req.panel = !!sess.panel;
  const users = readUsers();
  const user = users.find((u) => u.id === sess.userId);
  if (!user || user.banned) return null;
  return { user, token };
}

function normalizeOrderStatus(st) {
  const s = st || "new";
  if (s === "pending" || s === "confirmed") return s === "confirmed" ? "in_progress" : "new";
  return s;
}

function orderStatsForUser(orders, userId, userEmail) {
  const list = orders.filter((o) => {
    if (userId && o.userId && String(o.userId) === String(userId)) return true;
    if (userEmail && o.userEmail && String(o.userEmail).toLowerCase() === String(userEmail).toLowerCase())
      return true;
    return false;
  });
  list.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  let purchases = 0;
  let returns = 0;
  let turnover = 0;
  let returnedSum = 0;
  for (const o of list) {
    const st = o.status || "new";
    const pay = Number(o.payable) || 0;
    if (st === "returned") {
      returns += 1;
      returnedSum += pay;
    } else if (st !== "cancelled") {
      purchases += 1;
      turnover += pay;
    }
  }
  const last = list[0] || null;
  return {
    orderCount: list.length,
    purchases,
    returns,
    turnover,
    returnedSum,
    netRevenue: turnover,
    lastOrderAt: last ? last.createdAt : null,
    lastOrders: list.slice(0, 5).map((o) => ({
      id: o.id,
      createdAt: o.createdAt,
      payable: o.payable,
      total: o.total,
      status: normalizeOrderStatus(o.status),
      items:
        o.itemsLabel || (Array.isArray(o.items) ? o.items.map((x) => x.name + " × " + x.qty).join(", ") : ""),
      address: o.address || null,
      phone: o.phone || null,
    })),
  };
}

function siteOrderStats(orders) {
  let purchases = 0;
  let returns = 0;
  let turnover = 0;
  let returnedSum = 0;
  for (const o of orders) {
    const st = o.status || "new";
    const pay = Number(o.payable) || 0;
    if (st === "returned") {
      returns += 1;
      returnedSum += pay;
    } else if (st !== "cancelled") {
      purchases += 1;
      turnover += pay;
    }
  }
  return { purchases, returns, turnover, returnedSum, netRevenue: turnover, orderCount: orders.length };
}

// Периоды считаются по календарю UTC. Это делает отчёты стабильными при
// запуске приложения в разных часовых поясах и не меняет исторические суммы.
function periodWindow(period = "month", now = new Date()) {
  const end = new Date(now);
  const start = new Date(end);
  if (period === "day") start.setUTCHours(0, 0, 0, 0);
  else if (period === "week") {
    start.setUTCHours(0, 0, 0, 0);
    const weekday = start.getUTCDay() || 7;
    start.setUTCDate(start.getUTCDate() - weekday + 1);
  } else if (period === "halfyear") {
    start.setUTCHours(0, 0, 0, 0);
    start.setUTCDate(1);
    start.setUTCMonth(start.getUTCMonth() - 5);
  } else if (period === "year") {
    start.setUTCHours(0, 0, 0, 0);
    start.setUTCMonth(0, 1);
  } else {
    start.setUTCHours(0, 0, 0, 0);
    start.setUTCDate(1);
  }
  return { period, from: start, to: end };
}
function periodOrders(orders, period) {
  const window = periodWindow(period);
  const list = orders.filter((o) => {
    const created = new Date(o.createdAt || 0);
    return Number.isFinite(created.getTime()) && created >= window.from && created <= window.to;
  });
  const byStatus = {};
  for (const o of list) {
    const status = normalizeOrderStatus(o.status);
    const bucket = byStatus[status] || { count: 0, amount: 0 };
    bucket.count += 1;
    bucket.amount += Number(o.payable) || 0;
    byStatus[status] = bucket;
  }
  const site = {
    ...siteOrderStats(list),
    clients: new Set(list.map((order) => order.userId || order.userEmail).filter(Boolean)).size,
  };
  return {
    period,
    from: window.from.toISOString(),
    to: window.to.toISOString(),
    orders: list,
    site,
    byStatus,
  };
}
function loyaltyConditionValue(condition, metrics) {
  if (condition.type === "orders_count") return metrics.orders;
  if (condition.type === "points") return metrics.points;
  return metrics.turnover;
}
function loyaltyConditionPassed(condition, metrics) {
  const current = loyaltyConditionValue(condition, metrics);
  const target = Number(condition.value) || 0;
  if (condition.operator === "gt") return current > target;
  if (condition.operator === "lte") return current <= target;
  if (condition.operator === "lt") return current < target;
  return current >= target;
}
function loyaltyConditionProgress(condition, metrics) {
  const current = loyaltyConditionValue(condition, metrics);
  const target = Number(condition.value) || 0;
  if (loyaltyConditionPassed(condition, metrics)) return 1;
  if (target <= 0) return 0;
  if (["lt", "lte"].includes(condition.operator)) return 0;
  return Math.max(0, Math.min(1, current / target));
}
function loyaltyForUser(user, orders) {
  const ownOrders = orders.filter((o) =>
    (o.userId && String(o.userId) === String(user.id)) ||
    (o.userEmail && user.email && String(o.userEmail).toLowerCase() === String(user.email).toLowerCase())
  );
  const validOrders = ownOrders.filter((o) => !["cancelled", "returned"].includes(normalizeOrderStatus(o.status)));
  const metrics = {
    turnover: validOrders.reduce((sum, o) => sum + (Number(o.payable) || 0), 0),
    orders: validOrders.length,
    points: Number(user.points) || 0,
  };
  const configured = Array.isArray(state?.read("certificates")) ? state.read("certificates") : [];
  let currentIndex = -1;
  const certificates = configured.map((certificate, index) => {
    const conditions = Array.isArray(certificate.conditions) ? certificate.conditions : [];
    const progress = conditions.length
      ? Math.max(...conditions.map((condition) => loyaltyConditionProgress(condition, metrics)))
      : 0;
    const achieved = conditions.some((condition) => loyaltyConditionPassed(condition, metrics));
    if (achieved) currentIndex = index;
    return {
      id: certificate.id,
      name: certificate.name,
      discountPercent: Number(certificate.discountPercent) || 0,
      redemptionPercent: Number(certificate.redemptionPercent) || 0,
      conditions,
      achieved,
      progress,
    };
  });
  const manualIndex = user.certificateId
    ? certificates.findIndex((certificate) => String(certificate.id) === String(user.certificateId))
    : -1;
  if (manualIndex >= 0) {
    certificates.forEach((certificate, index) => {
      certificate.achieved = index <= manualIndex;
      if (index <= manualIndex) certificate.progress = 1;
    });
    currentIndex = manualIndex;
  }
  const current = currentIndex >= 0 ? certificates[currentIndex] : null;
  const next = currentIndex + 1 < certificates.length ? certificates[currentIndex + 1] : null;
  return {
    metrics,
    currentId: current?.id || null,
    currentName: current?.name || null,
    nextId: next?.id || null,
    nextName: next?.name || null,
    certificates,
  };
}
function userProfile(user, orders) {
  const all = orders
    .filter((o) => (o.userId && String(o.userId) === String(user.id)) || (o.userEmail && user.email && String(o.userEmail).toLowerCase() === String(user.email).toLowerCase()))
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  const turnover = (period) => periodOrders(all, period).site.turnover;
  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email || null,
      phone: user.phone || null,
      points: user.points || 0,
      certificateId: user.certificateId || null,
      createdAt: user.createdAt || null,
    },
    turnover: {
      day: turnover("day"),
      week: turnover("week"),
      month: turnover("month"),
      halfyear: turnover("halfyear"),
      year: turnover("year"),
    },
    loyalty: loyaltyForUser(user, orders),
    orders: all.map((o) => ({
      id: o.id,
      createdAt: o.createdAt,
      payable: Number(o.payable) || 0,
      total: Number(o.total) || 0,
      redeemedPoints: Number(o.redeemedPoints) || 0,
      pointsEarned: Number(o.pointsEarned) || 0,
      paymentType: o.paymentType || "Картой при получении",
      status: normalizeOrderStatus(o.status),
      items: o.itemsLabel || "",
      phone: o.phone || null,
      address: o.address || null,
    })),
  };
}

let catalog, mail, control;
async function initialize() {
  ensureDir();
  if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12 || ADMIN_PASSWORD.length > 200)
    throw Error("Укажите ADMIN_PASSWORD длиной от 12 до 200 символов");
  const users = readUsers().slice();
  let admin = users.find((u) => u.email?.toLowerCase() === ADMIN_EMAIL);
  if (!admin && users.some((u) => u.role === "admin"))
    throw Error(
      "Укажите ADMIN_EMAIL существующего администратора. Создание второго владельца при старте запрещено."
    );
  if (admin && admin.role !== "admin") throw Error("ADMIN_EMAIL уже принадлежит другой учётной записи");
  if (!admin || !(await verifyPassword(ADMIN_PASSWORD, admin))) {
    const { salt, hash } = await hashPassword(ADMIN_PASSWORD);
    if (!admin) {
      admin = {
        id: crypto.randomUUID(),
        name: ADMIN_NAME,
        email: ADMIN_EMAIL,
        role: "admin",
        points: 0,
        banned: false,
        createdAt: new Date().toISOString(),
      };
      users.push(admin);
    }
    Object.assign(admin, { salt, passwordHash: hash });
    await writeUsers(users);
  }
  const sessions = readSessions();
  const customers = new Set(users.filter(customer).map((u) => u.id));
  const active = Object.fromEntries(
    Object.entries(sessions).filter(([, v]) => v.expires > Date.now() && customers.has(v.userId))
  );
  if (Object.keys(active).length !== Object.keys(sessions).length) await writeSessions(active);
  if (!fs.existsSync(newsFile)) writeJson(newsFile, readNews());
  state = await require("./state")({ db, dataDir, readJson, writeJson });
  const shared = { state, db, dataDir, readJson, writeJson, readUsers, readOrders, send };
  catalog = await require("./catalog")({ ...shared, readMenu, readNews });
  mail = require("./mail")({ ...shared, origin: site });
  control = require("./control").create({
    ...shared,
    readSessions,
    writeSessions,
    writeUsers,
    publicUser,
    hashPassword,
    site,
    panel: panelUrl,
    mail,
  });
}
let pending = Promise.resolve();
const server = http.createServer(async (req, res) => {
  try {
    let url;
    try {
      url = new URL(req.url, "http://localhost");
    } catch {
      fail(400, "Некорректный адрес.");
    }
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      fail(400, "Некорректный путь.");
    }
    if (pathname.startsWith("/api/")) {
      cors(req, res, site, panel);
      if (req.method === "OPTIONS") {
        res.writeHead(204);
        return res.end();
      }
      if (["/api/subscription/confirm", "/api/subscription/unsubscribe"].includes(pathname))
        return await mail.link(req, res, url, pathname.endsWith("/confirm"));
      if (["/api/login", "/api/register"].includes(pathname)) {
        const ip =
          process.env.TRUST_PROXY === "1" ? req.headers["x-forwarded-for"]?.split(",").pop().trim() : null;
        limit("auth:" + (ip || req.socket.remoteAddress), 30);
      }
      if (["POST", "DELETE"].includes(req.method)) {
        req.body = await readBody(req);
        if (!pathname.startsWith("/api/admin/ai/")) {
          const work = pending.then(() => route(req, res, pathname));
          pending = work.catch(() => {});
          return await work;
        }
      }
    }
    await route(req, res, pathname);
  } catch (e) {
    if (!e.status) console.error("Ошибка обработки", e.stack || e.code || e.name);
    if (!res.headersSent)
      send(res, e.status || 500, { error: e.status ? e.message : "Не удалось обработать запрос." });
    else res.end();
  }
});
function publicCmsContent() {
  const content = { ...(control.config().content || {}) };
  for (const [key, name] of [["heroImage", "hero"], ["loyaltyImage", "loyalty"]]) {
    if (/^data:image\/(?:jpeg|png|gif|webp);base64,/.test(content[key] || "")) {
      const digest = crypto.createHash("sha1").update(content[key]).digest("hex").slice(0, 12);
      content[key] = `/api/site-image/${name}?v=${digest}`;
    }
  }
  return content;
}
async function route(req, res, pathname) {
  const method = req.method;
  if (pathname === "/api/site" && method === "GET") {
    const config = control.config();
    const content = publicCmsContent();
    return send(res, 200, {
      ...config,
      content,
      siteContent: content,
      mailEnabled: mail.enabled,
      ...catalog.versions(),
    });
  }
  if (pathname === "/api/site-image/hero" || pathname === "/api/site-image/loyalty") {
    if (method !== "GET") return send(res, 405, { error: "Method not allowed" });
    const key = pathname.endsWith("/hero") ? "heroImage" : "loyaltyImage";
    const value = control.config().content?.[key] || "";
    const match = /^data:(image\/(?:jpeg|png|gif|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(value);
    if (!match) {
      res.writeHead(404, { "Cache-Control": "no-store" });
      return res.end("Not found");
    }
    const data = Buffer.from(match[2], "base64");
    res.writeHead(200, {
      "Content-Type": match[1],
      "Content-Length": data.length,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    });
    return res.end(data);
  }
  if (pathname === "/api/site-content" && method === "GET")
    return send(res, 200, { content: publicCmsContent() });
  if (
    pathname.startsWith("/api/admin/") ||
    pathname === "/api/messages" ||
    pathname === "/api/subscription"
  ) {
    const sess = getSessionUser(req);
    req.actor = sess?.user;
    if (method !== "GET" && req.actor && staff(req.actor)) control.audit(req, res, pathname);
    if (!sess) fail(401, "Требуется вход.");
    if (pathname === "/api/subscription") return mail.subscription(req, res);
    if (pathname.startsWith("/api/admin/")) {
      const route = pathname.slice("/api/admin/".length);
      const content = route.match(/^(menu|news|categories)(?:\/([^/]+))?$/);
      const allowed =
        sess.user.role === "admin" ||
        (sess.user.role === "editor" && (content || route.startsWith("ai/"))) ||
        (sess.user.role === "operator" &&
          (["orders", "orders/status", "users"].includes(route) || /^users\//.test(route) ||
            (route === "conversations" && method === "GET")));
      if (!allowed) fail(403, "Недостаточно прав.");
      if (content) return catalog.handle(req, res, content[1], content[2]);
      if (["staff", "settings", "revoke", "audit", "certificates"].includes(route))
        return control.handle(req, res, route);
      if (/^(mail|templates|campaigns)(\/|$)/.test(route)) return mail.admin(req, res, route);
      if (route.startsWith("ai/")) limit("ai:" + sess.user.id, 15);
    }
  }

  if (req.method === "GET" && pathname === "/api/health") {
    return send(res, 200, { ok: true, service: "makosh-auth", storage: db ? "postgres" : "files" });
  }

  // Public menu
  if (req.method === "GET" && pathname === "/api/menu") {
    return send(res, 200, { items: catalog.publicMenu() });
  }

  // Public news
  if (req.method === "GET" && pathname === "/api/news") {
    const news = catalog.publicNews();
    return send(res, 200, { items: news });
  }

  // Auth: register / login
  if (req.method === "POST" && (pathname === "/api/register" || pathname === "/api/login")) {
    if (pathname === "/api/login" && req.body.staff === true) control.audit(req, res, pathname);
    try {
      const body = await readBody(req);
      // Поддерживаем текущую форму и старые версии админки, которые
      // отправляли единое поле login.
      const submittedLogin = String(body.login || "").trim();
      const submittedEmail = String(body.email || "").trim() ||
        (submittedLogin.includes("@") ? submittedLogin : "");
      const submittedPhone = String(body.phone || "").trim() ||
        (!submittedLogin.includes("@") ? submittedLogin : "");
      const rawPhone = submittedPhone;
      const phone = normalizePhone(rawPhone);
      const legacyEmail = submittedEmail.toLowerCase();
      const password = String(body.password || "");
      if (pathname === "/api/register" && !phone)
        return send(res, 400, { error: "Укажите корректный номер телефона." });
      if (pathname === "/api/login" && !phone && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(legacyEmail))
        return send(res, 400, { error: "Укажите номер телефона." });
      if (password.length < 6 || password.length > 200) {
        return send(res, 400, { error: "Пароль должен содержать минимум 6 символов." });
      }
      const users = readUsers().slice();

      if (pathname === "/api/register") {
        if (users.some((u) => u.phone && normalizePhone(u.phone) === phone)) {
          return send(res, 409, { error: "Этот номер телефона уже зарегистрирован." });
        }
        const name = String(body.name || "")
          .trim()
          .slice(0, 100);
        if (!name) {
          return send(res, 400, { error: "Укажите имя." });
        }
        const credentials = await hashPassword(password);
        const user = {
          id: crypto.randomUUID(),
          name,
          email: null,
          phone,
          salt: credentials.salt,
          passwordHash: credentials.hash,
          points: 0,
          role: "user",
          banned: false,
          createdAt: new Date().toISOString(),
        };
        users.push(user);
        await writeUsers(users);
        const token = createToken();
        const sessions = { ...readSessions() };
        sessions[token] = { userId: user.id, expires: Date.now() + 30 * 24 * 60 * 60 * 1000 };
        await writeSessions(sessions);
        return send(res, 201, { user: publicUser(user), token });
      }

      // login
      // Phone is the primary login identifier. Existing administrator/legacy accounts can still use email.
      const user = phone
        ? users.find((u) => u.phone && normalizePhone(u.phone) === phone)
        : users.find((u) => String(u.email || "").toLowerCase() === legacyEmail);
      if (!user || !(await verifyPassword(password, user))) {
        return send(res, 401, { error: "Проверьте номер телефона и пароль." });
      }
      if (body.staff === true && !staff(user))
        return send(res, 403, { error: "Доступ только для сотрудников." });
      if (staff(user)) {
        req.actor = user;
        if (body.staff !== true) control.audit(req, res, pathname);
      }
      if (user.banned) {
        return send(res, 403, { error: "Аккаунт заблокирован. Обратитесь в кафе." });
      }
      const token = createToken();
      const sessions = { ...readSessions() };
      sessions[token] = {
        userId: user.id,
        panel: body.staff === true,
        expires: Date.now() + (staff(user) ? 8 : 720) * 3600000,
      };
      await writeSessions(sessions);
      return send(res, 200, { user: publicUser(user), token });
    } catch (error) {
      console.error("Auth API error:", error);
      return send(res, 500, { error: "Не удалось обработать запрос. Попробуйте ещё раз." });
    }
  }

  // Logout
  if (req.method === "POST" && pathname === "/api/logout") {
    const token = getToken(req);
    if (token) {
      const sess = getSessionUser(req);
      if (sess && staff(sess.user)) {
        req.actor = sess.user;
        control.audit(req, res, pathname);
      }
      const sessions = { ...readSessions() };
      if (!Object.hasOwn(sessions, token)) return send(res, 200, { ok: true });
      delete sessions[token];
      await writeSessions(sessions);
    }
    return send(res, 200, { ok: true });
  }

  // Me (refresh profile)
  if (req.method === "GET" && pathname === "/api/me") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    return send(res, 200, { user: publicUser(sess.user) });
  }

  // Broadcast notifications for the current customer.
  if (req.method === "GET" && pathname === "/api/notifications") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (!requireMessagingDb(res)) return;
    const result = await db.query(
      'SELECT id,news_id AS "newsId",title,body,created_at AS "createdAt",read_at AS "readAt" FROM makosh_notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100',
      [sess.user.id]
    );
    return send(res, 200, { items: result.rows });
  }

  if (req.method === "POST" && pathname === "/api/notifications/read") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (!requireMessagingDb(res)) return;
    const body = await readBody(req);
    await db.query("UPDATE makosh_notifications SET read_at=NOW() WHERE id=$1 AND user_id=$2", [
      String(body.id || ""),
      sess.user.id,
    ]);
    return send(res, 200, { ok: true });
  }

  // Private support chat: a customer talks only to admins; admins choose a customer thread.
  if (req.method === "GET" && pathname === "/api/messages") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (!requireMessagingDb(res)) return;
    const url = new URL(req.url, "http://localhost");
    const targetUserId = operator(sess.user) ? String(url.searchParams.get("userId") || "") : sess.user.id;
    if (!targetUserId) return send(res, 400, { error: "Выберите диалог." });
    if (!operator(sess.user) && targetUserId !== sess.user.id)
      return send(res, 403, { error: "Нет доступа к этому диалогу." });
    const target = readUsers().find((u) => u.id === targetUserId);
    if (!target || !customer(target)) return send(res, 404, { error: "Покупатель не найден." });
    const result = await db.query(
      'SELECT id,user_id AS "userId",sender_id AS "senderId",sender_role AS "senderRole",body,created_at AS "createdAt" FROM (SELECT * FROM makosh_messages WHERE user_id=$1 ORDER BY created_at DESC LIMIT 500) recent ORDER BY created_at ASC',
      [targetUserId]
    );
    await db.query(
      "UPDATE makosh_messages SET read_at=NOW() WHERE user_id=$1 AND sender_role<>$2 AND read_at IS NULL",
      [targetUserId, operator(sess.user) ? "admin" : "user"]
    );
    return send(res, 200, {
      user: { id: target.id, name: target.name, email: target.email },
      items: result.rows,
    });
  }

  if (req.method === "GET" && pathname === "/api/admin/conversations") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (!operator(sess.user)) return send(res, 403, { error: "Недостаточно прав." });
    if (!requireMessagingDb(res)) return;
    const result = await db.query(`SELECT user_id AS "userId", MAX(created_at) AS "lastAt",
      (SELECT body FROM makosh_messages mm WHERE mm.user_id=makosh_messages.user_id ORDER BY mm.created_at DESC LIMIT 1) AS "lastMessage"
      FROM makosh_messages GROUP BY user_id ORDER BY MAX(created_at) DESC`);
    const users = readUsers();
    const items = result.rows
      .map((row) => {
        const u = users.find((x) => x.id === row.userId);
        return u ? { ...row, name: u.name, email: u.email } : null;
      })
      .filter(Boolean);
    return send(res, 200, { items });
  }

  if (req.method === "POST" && pathname === "/api/messages") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (!requireMessagingDb(res)) return;
    const body = await readBody(req);
    const userId = operator(sess.user) ? String(body.userId || "") : sess.user.id;
    const message = String(body.body || "")
      .trim()
      .slice(0, 3000);
    const target = readUsers().find((u) => u.id === userId);
    if (!target || !customer(target)) return send(res, 404, { error: "Покупатель не найден." });
    if (!message) return send(res, 400, { error: "Введите сообщение." });
    const id = crypto.randomUUID();
    await db.query(
      "INSERT INTO makosh_messages(id,user_id,sender_id,sender_role,body) VALUES($1,$2,$3,$4,$5)",
      [id, userId, sess.user.id, operator(sess.user) ? "admin" : "user", message]
    );
    return send(res, 201, {
      item: {
        id,
        userId,
        senderId: sess.user.id,
        senderRole: sess.user.role,
        body: message,
        createdAt: new Date().toISOString(),
      },
    });
  }

  // Admin deletes a support chat (entire thread with a customer)
  if (req.method === "DELETE" && pathname === "/api/admin/conversations") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (!operator(sess.user)) return send(res, 403, { error: "Недостаточно прав." });
    if (!requireMessagingDb(res)) return;
    const url = new URL(req.url, "http://localhost");
    let userId = String(url.searchParams.get("userId") || "");
    if (!userId) {
      try {
        const body = await readBody(req);
        userId = String(body.userId || "");
      } catch (_) {}
    }
    if (!userId) return send(res, 400, { error: "Укажите пользователя." });
    const target = readUsers().find((u) => u.id === userId);
    if (!target || !customer(target)) return send(res, 404, { error: "Покупатель не найден." });
    const result = await db.query("DELETE FROM makosh_messages WHERE user_id=$1", [userId]);
    return send(res, 200, { ok: true, deleted: result.rowCount || 0, userId });
  }

  // Admin deletes a single support message
  if (req.method === "DELETE" && pathname.startsWith("/api/admin/messages/")) {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    if (!operator(sess.user)) return send(res, 403, { error: "Недостаточно прав." });
    if (!requireMessagingDb(res)) return;
    const messageId = pathname.slice("/api/admin/messages/".length);
    if (!messageId) return send(res, 400, { error: "Не указано сообщение." });
    const result = await db.query('DELETE FROM makosh_messages WHERE id=$1 RETURNING user_id AS "userId"', [
      messageId,
    ]);
    if (!result.rowCount) return send(res, 404, { error: "Сообщение не найдено." });
    return send(res, 200, { ok: true, userId: result.rows[0].userId });
  }

  // Разрешения на конкретные операции проверены в начале route.
  const requireStaff = () => {
    const sess = getSessionUser(req);
    if (!sess) return { error: 401, msg: "Требуется вход." };
    if (!staff(sess.user)) return { error: 403, msg: "Недостаточно прав." };
    return { sess };
  };

  // AI helpers: optional service, isolated errors never affect core site features.
  if (
    req.method === "POST" &&
    (pathname === "/api/admin/ai/news-review" || pathname === "/api/admin/ai/menu-description")
  ) {
    const auth = requireStaff();
    if (auth.error) return send(res, auth.error, { error: auth.msg });
    try {
      const body = await readBody(req);
      const result = pathname.endsWith("news-review")
        ? await ai.reviewNews(body.text)
        : await ai.describeDish(body);
      return send(res, 200, { result });
    } catch (error) {
      return send(res, 503, {
        error:
          error.name === "AbortError"
            ? "ИИ не ответил вовремя. Попробуйте позже."
            : "ИИ временно недоступен. Проверьте подключение и ключ.",
      });
    }
  }

  // Update a customer's points and manually selected certificate.
  if (req.method === "POST" && pathname.startsWith("/api/admin/users/")) {
    const auth = requireStaff();
    if (auth.error) return send(res, auth.error, { error: auth.msg });
    const userId = pathname.slice("/api/admin/users/".length);
    const users = readUsers().map((u) => ({ ...u }));
    const target = users.find((u) => String(u.id) === String(userId) && customer(u));
    if (!target) return send(res, 404, { error: "Клиент не найден." });
    const body = await readBody(req);
    if (body.points !== undefined) {
      const points = Number(body.points);
      if (!Number.isFinite(points) || points < 0 || points > 1000000000)
        return send(res, 400, { error: "Укажите корректное количество баллов." });
      target.points = Math.floor(points);
    }
    if (Object.hasOwn(body, "certificateId")) {
      const certificateId = String(body.certificateId || "").trim();
      const certificates = Array.isArray(state.read("certificates")) ? state.read("certificates") : [];
      if (certificateId && !certificates.some((certificate) => String(certificate.id) === certificateId))
        return send(res, 400, { error: "Такой сертификат не найден." });
      target.certificateId = certificateId || null;
    }
    await writeUsers(users);
    return send(res, 200, {
      user: publicUser(target),
      loyalty: loyaltyForUser(target, readOrders()),
    });
  }

  // List users with order stats
  if (req.method === "GET" && pathname.startsWith("/api/admin/users/")) {
    const auth = requireStaff();
    if (auth.error) return send(res, auth.error, { error: auth.msg });
    const userId = pathname.slice("/api/admin/users/".length);
    const target = readUsers().find((u) => String(u.id) === String(userId) && customer(u));
    if (!target) return send(res, 404, { error: "Клиент не найден." });
    return send(res, 200, userProfile(target, readOrders()));
  }
  if (req.method === "GET" && pathname === "/api/admin/users") {
    const auth = requireStaff();
    if (auth.error) return send(res, auth.error, { error: auth.msg });
    const orders = readOrders();
    const users = readUsers()
      .filter((u) => customer(u) || (u.role === "admin" && auth.sess.user.role === "admin"))
      .map((u) => {
        const st = orderStatsForUser(orders, u.id, u.email);
        return {
          id: u.id,
          name: u.name,
          email: u.email,
          phone: u.phone || null,
          role: u.role || "user",
          banned: !!u.banned,
          points: u.points || 0,
          certificateId: u.certificateId || null,
          createdAt: u.createdAt || null,
          stats: {
            purchases: st.purchases,
            returns: st.returns,
            turnover: st.turnover,
            returnedSum: st.returnedSum,
            netRevenue: st.netRevenue,
            orderCount: st.orderCount,
            lastOrderAt: st.lastOrderAt,
          },
          lastOrders: st.lastOrders,
        };
      });
    return send(res, 200, { users, site: siteOrderStats(orders) });
  }

  // Ban / unban
  if (req.method === "POST" && pathname === "/api/admin/ban") {
    try {
      const auth = requireStaff();
      if (auth.error) return send(res, auth.error, { error: auth.msg });
      const body = await readBody(req);
      const userId = String(body.userId || "");
      if (typeof body.banned !== "boolean") return send(res, 400, { error: "Проверьте статус блокировки." });
      const banned = body.banned;
      if (!userId) return send(res, 400, { error: "Не указан пользователь." });
      const users = readUsers().map((u) => ({ ...u }));
      const target = users.find((u) => u.id === userId);
      if (!target) return send(res, 404, { error: "Пользователь не найден." });
      if (!customer(target)) return send(res, 403, { error: "Нельзя заблокировать администратора." });
      target.banned = banned;
      await writeUsers(users);
      // kill sessions of banned user
      if (banned) {
        const sessions = { ...readSessions() };
        for (const [t, s] of Object.entries(sessions)) {
          if (s.userId === userId) delete sessions[t];
        }
        await writeSessions(sessions);
      }
      return send(res, 200, { user: { id: target.id, banned: target.banned } });
    } catch (e) {
      console.error(e);
      return send(res, 500, { error: "Ошибка сервера." });
    }
  }

  // Create order
  if (req.method === "POST" && pathname === "/api/orders") {
    try {
      const body = await readBody(req);
      const sess = getSessionUser(req);
      if (!sess)
        return send(res, 401, { error: "Для оформления заказа зарегистрируйтесь или войдите в аккаунт." });
      if (!control.config().acceptOrders) fail(409, "Приём заказов временно приостановлен.");
      const { normalized, total, payable, redeemedPoints } = catalog.quote(body, sess.user);
      const earnedPoints = calculateOrderPoints(normalized);
      const pointsDelta = earnedPoints - redeemedPoints;
      const users = readUsers().map((u) => ({ ...u }));
      const owner = users.find((u) => String(u.id) === String(sess.user.id));
      const phone = body.phone
        ? normalizePhone(body.phone) || String(body.phone).trim().slice(0, 30)
        : (sess && sess.user.phone) || null;
      const order = {
        id: crypto.randomUUID(),
        userId: sess ? sess.user.id : null,
        userEmail: sess
          ? sess.user.email
          : String(body.email || "")
              .trim()
              .toLowerCase() || null,
        userName: sess
          ? sess.user.name
          : String(body.name || "")
              .trim()
              .slice(0, 100),
        phone,
        items: normalized,
        itemsLabel: normalized.map((x) => x.name + " × " + x.qty).join(", "),
        total,
        redeemedPoints,
        payable,
        paymentType: String(body.paymentType || "Картой при получении").slice(0, 80),
        pointsEarned: earnedPoints,
        pointsApplied: owner && customer(owner) ? pointsDelta : 0,
        address: String(body.address || "")
          .trim()
          .slice(0, 300),
        comment: String(body.comment || "")
          .trim()
          .slice(0, 500),
        status: "new",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const orders = readOrders();
      orders.push(order);
      await writeOrders(orders);
      if (owner && customer(owner)) {
        owner.points = Math.max(0, Math.floor(Number(owner.points) || 0) + pointsDelta);
        await writeUsers(users);
      }
      return send(res, 201, {
        user: owner ? publicUser(owner) : publicUser(sess.user),
        pointsEarned: earnedPoints,
        order: {
          id: order.id,
          createdAt: order.createdAt,
          payable: order.payable,
          total: order.total,
          status: order.status,
          itemsLabel: order.itemsLabel,
        },
      });
    } catch (e) {
      if (e.status) throw e;
      console.error(e);
      return send(res, 500, { error: "Не удалось сохранить заказ." });
    }
  }

  // My orders
  if (req.method === "GET" && pathname === "/api/orders/me") {
    const sess = getSessionUser(req);
    if (!sess) return send(res, 401, { error: "Требуется вход." });
    const allOrders = readOrders();
    const orders = allOrders
      .filter((o) => o.userId === sess.user.id || (o.userEmail && o.userEmail === sess.user.email))
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
      .slice(0, 50)
      .map((o) => ({
        id: o.id,
        date: o.createdAt,
        items: o.itemsLabel,
        total: o.total,
        redeemedPoints: o.redeemedPoints,
        payable: o.payable,
        address: o.address,
        status: normalizeOrderStatus(o.status),
      }));
    return send(res, 200, { user: publicUser(sess.user), orders, loyalty: loyaltyForUser(sess.user, allOrders) });
  }

  // User cancels own order
  if (req.method === "POST" && pathname === "/api/orders/cancel") {
    try {
      const sess = getSessionUser(req);
      if (!sess) return send(res, 401, { error: "Требуется вход." });
      const body = await readBody(req);
      const orderId = String(body.orderId || "");
      if (!orderId) return send(res, 400, { error: "Не указан заказ." });
      const orders = readOrders();
      const order = orders.find((o) => o.id === orderId);
      if (!order) return send(res, 404, { error: "Заказ не найден." });
      const owns =
        (order.userId && order.userId === sess.user.id) ||
        (order.userEmail && order.userEmail === sess.user.email);
      if (!owns) return send(res, 403, { error: "Это не ваш заказ." });
      const st = normalizeOrderStatus(order.status);
      if (!["new", "pending", "in_progress", "confirmed"].includes(st)) {
        return send(res, 400, {
          error: "Заказ уже в доставке или завершён — отменить можно только через кафе.",
        });
      }
      order.status = "cancelled";
      order.updatedAt = new Date().toISOString();
      order.cancelledBy = "user";
      const users = readUsers().map((u) => ({ ...u }));
      const pointSync = syncOrderPoints(order, users);
      await writeOrders(orders);
      if (pointSync.owner && pointSync.delta) await writeUsers(users);
      return send(res, 200, {
        user: pointSync.owner ? publicUser(pointSync.owner) : publicUser(sess.user),
        order: {
          id: order.id,
          status: "cancelled",
          payable: order.payable,
        },
      });
    } catch (e) {
      console.error(e);
      return send(res, 500, { error: "Не удалось отменить заказ." });
    }
  }

  // Admin: all orders or by user
  if (req.method === "GET" && pathname === "/api/admin/orders") {
    const auth = requireStaff();
    if (auth.error) return send(res, auth.error, { error: auth.msg });
    const url = new URL(req.url, "http://localhost");
    if (url.searchParams.get("watch") === "1") {
      const watchedOrders = readOrders()
        .slice()
        .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
      return send(res, 200, {
        total: watchedOrders.length,
        latest: watchedOrders[0]?.id || null,
      });
    }
    const userId = url.searchParams.get("userId");
    const period = ["day", "week", "month", "halfyear", "year"].includes(url.searchParams.get("period"))
      ? url.searchParams.get("period")
      : "month";
    let orders = readOrders();
    if (userId) orders = orders.filter((o) => String(o.userId) === String(userId));
    const allForPeriod = periodOrders(orders, period);
    orders = allForPeriod.orders
      .slice()
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
      .map((o) => ({
        id: o.id,
        userId: o.userId,
        userName: o.userName,
        userEmail: o.userEmail,
        phone: o.phone,
        createdAt: o.createdAt,
        payable: o.payable,
        total: o.total,
        redeemedPoints: o.redeemedPoints,
        pointsEarned: o.pointsEarned || 0,
        paymentType: o.paymentType || "Картой при получении",
        status: normalizeOrderStatus(o.status),
        items: o.itemsLabel,
        address: o.address,
        comment: o.comment,
      }));
    const all = allForPeriod.orders.map((o) => ({ ...o, status: normalizeOrderStatus(o.status) }));
    const { orders: _periodOrders, ...periodMeta } = allForPeriod;
    const counts = {
      new: all.filter((o) => o.status === "new").length,
      in_progress: all.filter((o) => o.status === "in_progress").length,
      delivering: all.filter((o) => o.status === "delivering").length,
      completed: all.filter((o) => o.status === "completed").length,
      returned: all.filter((o) => o.status === "returned").length,
      cancelled: all.filter((o) => o.status === "cancelled").length,
    };
    return send(res, 200, {
      orders,
      counts,
      site: allForPeriod.site,
      period: periodMeta,
      statusSummary: allForPeriod.byStatus,
    });
  }

  // Admin: change order status
  if (req.method === "POST" && pathname === "/api/admin/orders/status") {
    try {
      const auth = requireStaff();
      if (auth.error) return send(res, auth.error, { error: auth.msg });
      const body = await readBody(req);
      const orderId = String(body.orderId || "");
      const status = String(body.status || "").trim();
      const allowed = [
        "new",
        "pending",
        "in_progress",
        "delivering",
        "confirmed",
        "completed",
        "returned",
        "cancelled",
      ];
      if (!orderId || !allowed.includes(status)) {
        return send(res, 400, { error: "Укажите orderId и статус: " + allowed.join(", ") });
      }
      const orders = readOrders();
      const order = orders.find((o) => o.id === orderId);
      if (!order) return send(res, 404, { error: "Заказ не найден." });
      if (
        (req.panel || body.expectedStatus !== undefined) &&
        body.expectedStatus !== normalizeOrderStatus(order.status)
      )
        return send(res, 409, { error: "Заказ уже изменён. Обновите список." });
      order.status = status;
      order.updatedAt = new Date().toISOString();
      const users = readUsers().map((u) => ({ ...u }));
      const pointSync = syncOrderPoints(order, users);
      await writeOrders(orders);
      if (pointSync.owner && pointSync.delta) await writeUsers(users);
      return send(res, 200, {
        user: pointSync.owner ? publicUser(pointSync.owner) : null,
        order: { id: order.id, status: order.status, payable: order.payable, userId: order.userId },
      });
    } catch (e) {
      console.error(e);
      return send(res, 500, { error: "Ошибка сервера." });
    }
  }

  if (pathname.startsWith("/api/")) return send(res, 404, { error: "API endpoint not found" });

  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    if (pathname === "/admin") {
      res.writeHead(308, { Location: "/admin/" });
      return res.end();
    }
    return servePanel(req, res, pathname.slice(6), site);
  }
  // Static
  // Главная хранится отдельно от админского index.html.
  // Это защищает сайт от старых архивов, где index.html ошибочно заменяли
  // страницей входа в панель.
  const relative = pathname === "/" ? "site.html" : pathname.replace(/^\/+/, "");
  if (
    !/^(?:index\.html|site\.html|(?:assets\/)?[\w/-]+\.(?:jpg|jpeg|png|webp))$/i.test(relative) ||
    (relative.includes("/") && !relative.startsWith("assets/"))
  ) {
    res.writeHead(404);
    return res.end("Not found");
  }
  const file = path.resolve(
    root,
    /^uds-\d{2}\.webp$/.test(relative) ? "assets/menu/uds_fixed/" + relative : relative
  );
  if (file !== root && !file.startsWith(root + path.sep)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Not found");
    }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
}

initMessagingDb()
  .then(() => initialize())
  .then(async () => {
    server.listen(port, "0.0.0.0", () =>
      console.log(`«Макошь» запущен на порту ${port}; данные: ${dataDir}; админ: ${ADMIN_EMAIL}`)
    );
  })
  .catch((err) => {
    console.error(
      "Ошибка запуска:",
      err.code === "DEPTH_ZERO_SELF_SIGNED_CERT"
        ? "PostgreSQL использует самоподписанный сертификат. Задайте PG_CA или явно PGSSL=allow."
        : err.code ||
          (err.message.includes("ADMIN_") ? err.message : "Проверьте подключение к PostgreSQL и настройки.")
    );
    process.exit(1);
  });
