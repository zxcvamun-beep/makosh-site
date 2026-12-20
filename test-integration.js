const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const sleep = require("node:timers/promises").setTimeout;
const random = () => randomBytes(24).toString("hex");
const password = random(),
  email = "test@example.org";
const root = __dirname;
const pg = process.env.TEST_DATABASE_URL;
const address = "http://127.0.0.1:34870",
  origin = "http://127.0.0.1:34871";
async function waitFor(fn) {
  for (let i = 0; i < 100; i++) {
    try {
      const result = await fn();
      if (result) return result;
    } catch {}
    await sleep(80);
  }
  throw Error("Истёк срок ожидания");
}
async function start(t, mode) {
  const dir = fs.mkdtempSync(path.join(root, ".test-"));
  const env = {
    PATH: process.env.PATH,
    PORT: "34870",
    ADMIN_EMAIL: email,
    ADMIN_PASSWORD: password,
    DATA_DIR: dir,
    SITE_ORIGIN: address,
    ADMIN_ORIGIN: origin,
  };
  if (mode === "render") {
    delete env.SITE_ORIGIN;
    delete env.ADMIN_ORIGIN;
    env.RENDER_EXTERNAL_URL = "https://test-makosh.example";
    env.NODE_ENV = "production";
    env.RENDER = "true";
    env.RESEND_API_KEY = random();
    env.MAIL_FROM = email;
  }
  if (mode === "pg" || mode === "render") {
    const { Client } = require("pg");
    const client = new Client({ connectionString: pg });
    await client.connect();
    const schema = "test_" + random();
    await client.query("CREATE SCHEMA " + schema);
    const url = new URL(pg);
    url.searchParams.set("options", "-c search_path=" + schema);
    env.DATABASE_URL = url.href;
    t.after(async () => {
      await client.query("DROP SCHEMA " + schema + " CASCADE");
      await client.end();
    });
  }
  const children = [];
  t.after(async () => {
    for (const proc of children)
      if (proc.exitCode === null && !proc.signalCode) {
        const done = once(proc, "exit");
        proc.kill();
        await done;
      }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  function run(file, config) {
    const child = spawn(process.execPath, ["--require", "./test-mock.cjs", file], {
      env: config,
      cwd: root,
      stdio: ["ignore", "pipe", "inherit"],
    });
    children.push(child);
    return child;
  }
  if (mode === "providers") {
    Object.assign(env, {
      MAIL_FROM: email,
      RESEND_API_KEY: random(),
      AI_SERVICE_TOKEN: random(),
      AI_SERVICE_URL: "http://127.0.0.1:34872",
    });
    run("ai-service.js", {
      ...env,
      AI_BASE_URL: "https://mock.invalid",
      AI_API_KEY: random(),
      PORT: "34872",
    });
  }
  async function startServer() {
    const child = run("server.js", env);
    await Promise.race([
      once(child.stdout, "data"),
      once(child, "exit").then(() => {
        throw Error("Сервер завершился");
      }),
    ]);
    return child;
  }
  const first = await startServer();
  return {
    dir,
    restart: async () => {
      const done = once(first, "exit");
      first.kill();
      await done;
      if (mode === "render" || mode === "pg") {
        fs.rmSync(dir, { recursive: true, force: true });
      }
      await startServer();
    },
  };
}
function client(token, host = origin) {
  return async (route, body, status = 200, rev, method = body ? "POST" : "GET") => {
    const headers = { "Content-Type": "application/json", Origin: host };
    if (token) headers.Authorization = "Bearer " + token;
    if (rev) headers["If-Match"] = '"' + rev + '"';
    const response = await fetch(address + "/api/" + route, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    assert.equal(response.status, status, method + " " + route + " " + JSON.stringify(data).slice(0, 120));
    return data;
  };
}
const guest = client();
const login = async (address = email) =>
  client((await guest("login", { email: address, password, staff: true })).token);
const register = () => guest("register", { name: "Гость", phone: "79000000011", password }, 201);
const rev = async (api, key = "menu") => (await api("admin/" + key)).revision;
test("Защита файлов, CORS, роли, отзыв сессии, аудит", async (t) => {
  await start(t);
  for (const file of [
    "data/users.json",
    ".env",
    "admin/server.js",
    "admin/.env",
    "admin/build.js",
    "server.js",
    "env.example",
    "package.json",
    "data/sessions.json",
  ])
    assert.equal((await fetch(address + "/" + file)).status, 404);
  assert.equal(
    (await fetch(address + "/api/login", { method: "OPTIONS", headers: { Origin: "https://other.invalid" } }))
      .status,
    403
  );
  assert.equal(
    (await fetch(address + "/api/login", { method: "OPTIONS", headers: { Origin: origin } })).headers.get(
      "Access-Control-Allow-Origin"
    ),
    origin
  );
  await guest("admin/menu", null, 401);
  const user = await register();
  await client(user.token)("admin/users", null, 403);
  await guest("login", { phone: user.user.phone, password, staff: true }, 403);
  const a = await login();
  const staff = { name: "Редактор", role: "editor", email: "editor@example.org", password };
  const { item } = await a("admin/staff", staff, 201, await rev(a, "staff"));
  const editor = await login(staff.email);
  await editor("admin/menu");
  await editor("admin/users", null, 403);
  await editor("admin/mail", null, 403);
  await editor("admin/ai/news-review", { text: "Привет" }, 503);
  await a("admin/staff", { id: item.id, role: "operator", banned: false }, 200, await rev(a, "staff"));
  await editor("admin/menu", null, 401);
  const op = await login(staff.email);
  await op("admin/orders");
  await op("admin/menu", null, 403);
  await op("admin/conversations", null, 503);
  await a("admin/revoke", { userId: item.id });
  await op("admin/orders", null, 401);
  await a("admin/ban", { userId: user.user.id, banned: true });
  await client(user.token)("me", null, 401);
  const audit = await a("admin/audit");
  assert(audit.items.some((x) => x.action === "/api/admin/ban"));
  assert(!JSON.stringify(audit).includes(password));
  await a("admin/campaigns", {}, 503, await rev(a, "mail"));
});
async function content(t, mode) {
  const { restart } = await start(t, mode);
  let a = await login();
  const user = await register(),
    u = client(user.token);
  const initial = await a("admin/menu");
  assert.equal(initial.items.length, 60);
  assert.equal(initial.categories.length, 8);
  const { item: c } = await a("admin/categories", { name: "Супы", sort: 4 }, 201, initial.revision);
  const dish = {
    name: "Суп",
    price: 100,
    cat: "Супы",
    available: false,
    modifiers: [{ name: "Лук", price: 10 }],
    announce: false,
  };
  await a("admin/menu", dish, 409, initial.revision);
  const { item } = await a("admin/menu", dish, 201, await rev(a));
  assert(!(await guest("menu")).items.some((p) => p.id === item.id));
  await a("admin/menu", { ...item, available: true }, 200, await rev(a));
  await a("admin/categories", { id: c.id, name: "Первое", sort: 4 }, 200, await rev(a));
  assert.equal((await guest("menu")).items.find((p) => p.id === item.id).cat, "Первое");
  await a("admin/categories/" + c.id, null, 409, await rev(a), "DELETE");
  const order = {
    items: [{ id: item.id, qty: 2, modifiers: ["Лук"], price: 110 }],
    total: 220,
    payable: 220,
    address: "Тестовая, 7",
  };
  await u("orders", { ...order, payable: 1 }, 409);
  const created = await u("orders", order, 201);
  const change = { orderId: created.order.id, expectedStatus: "new", status: "in_progress" };
  await a("admin/orders/status", change);
  await a("admin/orders/status", change, 409);
  assert.equal((await u("orders/me")).orders[0].status, "in_progress");
  await u("orders/cancel", { orderId: change.orderId });
  const { item: n } = await a(
    "admin/news",
    { title: "Меню", body: "Есть суп", published: false },
    201,
    await rev(a, "news")
  );
  assert.equal((await guest("news")).items.length, 0);
  const published = await a("admin/news", { ...n, published: true }, 200, await rev(a, "news"));
  assert.equal(published.broadcastTo, mode === "pg" ? 1 : 0);
  await a("admin/news", { ...published.item, body: "Обновление" }, 200, await rev(a, "news"));
  assert.equal((await guest("news")).items[0].body, "Обновление");
  if (mode === "pg") {
    assert.equal((await u("notifications")).items.length, 1);
    await u("messages", { body: "Вопрос" }, 201);
    const userId = user.user.id;
    assert.equal((await a("admin/conversations")).items[0].userId, userId);
    const reply = await a("messages", { body: "Ответ", userId }, 201);
    assert.equal((await u("messages")).items.at(-1).body, "Ответ");
    await a("admin/messages/" + reply.item.id, null, 200, null, "DELETE");
    await a("admin/conversations?userId=" + userId, null, 200, null, "DELETE");
  }
  await a("admin/settings", { notice: "Перерыв", acceptOrders: false }, 200, await rev(a, "settings"));
  await u("orders", order, 409);
  assert.equal((await guest("site")).notice, "Перерыв");
  await restart();
  await a("admin/orders", null, 401);
  a = await login();
  assert.equal((await guest("site")).notice, "Перерыв");
  assert.equal((await a("admin/orders")).orders[0].status, "cancelled");
  assert((await a("admin/audit")).items.some((x) => x.action === "/api/admin/settings"));
  assert.equal((await guest("news")).items[0].id, n.id);
  assert.equal((await guest("menu")).items.find((x) => x.id === item.id).cat, "Первое");
  await a("admin/menu/" + item.id, null, 200, await rev(a), "DELETE");
  await a("admin/categories/" + c.id, null, 200, await rev(a), "DELETE");
  await a("admin/news/" + n.id, null, 200, await rev(a, "news"), "DELETE");
}
test("Меню, заказ, черновик, настройки и перезапуск на JSON", (t) => content(t, "json"));
test("PostgreSQL, уведомления, чат и перезапуск", { skip: !pg }, (t) => content(t, "pg"));
test("Отдельный ИИ и очередь с локальной заменой внешних API", async (t) => {
  const { dir } = await start(t, "providers");
  const a = await login(),
    u = client((await register()).token);
  assert.equal((await a("admin/ai/news-review", { text: "Готово" })).result.score, 91);
  await u("subscription", { email: "guest@example.org", consent: true }, 202);
  const mail = () => a("admin/mail");
  assert.equal((await mail()).segments.all, 0);
  async function link(i) {
    const line = await waitFor(
      () => fs.readFileSync(path.join(dir, "out.jsonl"), "utf8").trim().split("\n")[i]
    );
    const url = JSON.parse(line).text.match(/http:\S+/)[0];
    assert(url.startsWith(address + "/api/subscription/"));
    assert.equal((await fetch(url)).status, 200);
    return url;
  }
  const confirm = await link(0);
  assert.equal((await mail()).segments.all, 0);
  assert.equal((await fetch(confirm, { method: "POST" })).status, 200);
  assert.equal((await mail()).segments.all, 1);
  const { item } = await a("admin/templates", { subject: "Тема", body: "Текст" }, 201, await rev(a, "mail"));
  const b = { templateId: item.id, segment: "all" };
  await a("admin/campaigns", b, 202, await rev(a, "mail"));
  await a("admin/campaigns", b, 409, await rev(a, "mail"));
  const unsubscribe = await link(1);
  assert.equal((await mail()).campaigns[0].logs[0].state, "accepted");
  await fetch(unsubscribe, { method: "POST" });
  assert.equal((await mail()).segments.all, 0);
  assert.equal((await u("subscription")).status, "off");
});

test("Совместимость встроенной панели и параллельные правки", async (t) => {
  await start(t);
  const old = client((await guest("login", { email, password })).token);
  const a = await login();
  const { item, news } = await old("admin/menu", { name: "Салат", cat: "Салаты", price: 200 }, 201);
  assert.equal(news.title, "Новое блюдо: Салат");
  const list = await a("admin/categories");
  const category = list.items.find((x) => x.name === "Салаты");
  const session = (await guest("login", { email, password, staff: true })).token;
  const results = await Promise.all(
    [10, 20].map((sort) =>
      fetch(address + "/api/admin/categories", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + session,
          "Content-Type": "application/json",
          "If-Match": list.revision,
        },
        body: JSON.stringify({ ...category, sort }),
      })
    )
  );
  assert.deepEqual(results.map((x) => x.status).sort(), [200, 409]);
  await old("admin/menu", { ...item, price: 250 });
  assert.equal((await a("admin/menu")).items.find((p) => p.id === item.id).price, 250);
  await old("admin/menu/" + item.id, null, 200, null, "DELETE");
  await old("admin/news/" + news.id, null, 200, null, "DELETE");
  await old("logout", {});
  await old("admin/orders", null, 401);
});

test(
  "Render Free, автоматический домен и восстановление почты после потери диска",
  { skip: !pg },
  async (t) => {
    const { restart, dir } = await start(t, "render");
    const host = "https://test-makosh.example";
    const call = client(null, host);
    assert.equal((await call("health")).storage, "postgres");
    const page = await fetch(address + "/admin");
    assert.equal(page.url, address + "/admin/");
    assert((await page.text()).includes("./app.js"));
    assert.equal(
      await (await fetch(address + "/admin/config.js")).text(),
      "window.API=" + JSON.stringify(host)
    );
    assert.equal((await fetch(address + "/admin/icons.svg")).status, 200);
    assert.equal((await fetch(address + "/uds-01.webp")).status, 200);
    const credentials = { email, password, staff: true };
    const auth = await call("login", credentials);
    assert.equal(auth.user.panelUrl, host + "/admin/");
    let a = client(auth.token, host);
    const u = client(
      (await call("register", { name: "Тест", phone: "79001234567", password }, 201)).token,
      host
    );
    const template = await a(
      "admin/templates",
      { subject: "Тест", body: "Проверка" },
      201,
      await rev(a, "mail")
    );
    await u("subscription", { email: "customer@example.org", consent: true }, 202);
    const msg = await waitFor(() => JSON.parse(fs.readFileSync(path.join(dir, "out.jsonl"), "utf8").trim()));
    const link = msg.text.match(/https:\S+/)[0];
    assert(link.startsWith(host + "/api/subscription/confirm"));
    assert.equal((await fetch(address + link.slice(host.length), { method: "POST" })).status, 200);
    await a("admin/campaigns", { templateId: template.item.id, segment: "all" }, 202, await rev(a, "mail"));
    await waitFor(async () => (await a("admin/mail")).campaigns[0].logs[0].state === "accepted");
    await restart();
    a = client((await call("login", credentials)).token, host);
    const queue = await a("admin/mail");
    assert.equal(queue.templates[0].id, template.item.id);
    assert.equal(queue.campaigns[0].logs[0].state, "accepted");
    assert.equal(queue.segments.all, 1);
    assert.equal((await u("subscription")).status, "active");
  }
);

test("Фотографии блюд для телефона и ПК, обновление и перезапуск", async (t) => {
  const { restart } = await start(t);
  const admin = await login();
  const source = fs.readFileSync(path.join(root, "hero.jpg"));
  const dish = {
    name: "Новое блюдо",
    cat: "Шаурма",
    price: 250,
    img: "data:image/jpeg;base64," + source.toString("base64"),
  };
  const { item } = await admin("admin/menu", dish, 201, await rev(admin));
  const findDish = async () => (await guest("menu")).items.find((x) => x.id === item.id);
  const publicItem = await findDish();
  assert.match(publicItem.img, /^\/api\/menu-image\//);
  assert.equal((await guest("news")).items[0].image, publicItem.img);
  const bytes = async (url) => {
    const response = await fetch(address + url);
    assert.equal(response.status, 200);
    return Buffer.from(await response.arrayBuffer());
  };
  assert.deepEqual(await bytes(publicItem.img), source);
  const mobile = await bytes(publicItem.mobileImg);
  const photo = await require("sharp")(mobile).metadata();
  assert.equal(photo.width, 480);
  assert.equal(photo.height, Math.round(600 * 480 / 760));
  assert(mobile.length < source.length);
  await restart();
  assert.deepEqual(await bytes(publicItem.mobileImg), mobile);
  const session = await login();
  await session("admin/menu", { ...item, img: "assets/menu/uds_fixed/uds-01.webp" }, 200, await rev(session));
  assert.equal((await findDish()).mobileImg, undefined);
  assert.equal((await fetch(address + publicItem.mobileImg)).status, 404);
  assert.deepEqual(await bytes("/uds-01.webp"), await bytes("/assets/menu/uds_fixed/uds-01.webp"));
});

test("Запуск без папки admin и доступность файлов панели", async (t) => {
  await start(t);
  const adminPage = await fetch(address + "/admin/");
  assert.equal(adminPage.status, 200);
  assert.match(await adminPage.text(), /src="\.\/app\.js"/);
  for (const asset of ["style.css", "icons.svg", "app.js"]) {
    const response = await fetch(address + "/admin/" + asset);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), fs.readFileSync(path.join(root, "admin-" + asset), "utf8"));
  }
  assert.equal(await (await fetch(address + "/admin/config.js")).text(), "window.API=" + JSON.stringify(address));
  for (const { img } of (await guest("menu")).items)
    assert.equal((await fetch(new URL(img, address))).status, 200, img);
});

async function verifyCheckout(t, mode) {
  const {restart} = await start(t, mode);
  const a = await login(), account = await register(), u = client(account.token);
  const settings = await a("admin/settings");
  const point = "Зерноград, ул. Карла Маркса, 21";
  await a("admin/settings", { acceptOrders:true, content:{contactAddress:point}}, 200, settings.revision);
  const item = (await guest("menu")).items[0];
  const base = {items:[{id:item.id,qty:1,price:item.price}], total:item.price, payable:item.price,
    deliveryType:"delivery", paymentMethod:"card", address:"Тестовая, 5",comment:"Без лука"};
  for (const extra of [{address:"  "},{address:undefined},{deliveryType:"unknown"},{paymentMethod:"bank"},
    {deliveryType:null},{paymentMethod:undefined},{paymentMethod:null},{address:"а".repeat(301)}])
    await u("orders",{...base,...extra},400);
  assert.equal((await u("orders/me")).orders.length,0);
  for (const deliveryType of ["pickup","delivery"]) {
    for (const paymentMethod of ["cash","card"]) {
      const expectedAddress = deliveryType === "pickup" ? "" : base.address;
      const order = (await u("orders",{...base, deliveryType, paymentMethod},201)).order;
      assert.equal(order.paymentMethod,paymentMethod);
      assert.equal(order.deliveryType,deliveryType);
      assert.equal(order.address,expectedAddress);
      assert.equal(order.pickupAddress,deliveryType==="pickup"?point:null);
      assert.equal(order.paymentType,paymentMethod==="card"?"Картой при получении":"Наличными при получении");
      const lists = [(await u("orders/me")).orders,(await a("admin/orders")).orders,
        (await a("admin/users/"+account.user.id)).orders,
        (await a("admin/users")).users.find(p=>p.id===account.user.id).lastOrders];
      for(const list of lists) {
        const match = list.find(x=>x.id===order.id);
        for(const k of ["deliveryType","paymentMethod","paymentType","address","pickupAddress"]) assert.equal(match[k],order[k],k);
      }
      await a("admin/orders/status",{orderId:order.id,expectedStatus:"new",status:"delivering"},deliveryType==="pickup"?400:200);
    }
  }
  await restart();
  const after = (await (await login())("admin/orders")).orders;
  assert.equal(after.length,4);
  assert.equal(after.filter(x=>x.deliveryType==="pickup" && x.pickupAddress===point && !x.address).length,2);
  assert.equal(after.filter(x=>x.paymentMethod==="cash").length,2);
}
test("Получение и оплата заказа, проверка и перезапуск на JSON", t=>verifyCheckout(t,"json"));
test("Получение и оплата заказа, проверка и перезапуск на PostgreSQL", {skip:!pg}, t=>verifyCheckout(t,"pg"));
