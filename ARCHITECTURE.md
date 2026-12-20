# Макошь · архитектура и контракт API

## 1. Что есть в архиве

Node.js ≥18, http без фреймворка, pg, scrypt, сессии по Bearer. server.js разбирает путь и метод. index.html содержит CSS, JavaScript и страницы с hash-маршрутами. Публичные экраны — #home, #reviews, #booking, #delivery, #cart, #profile, #news, #support. Отзывы представляют собой статические обобщения. У бронирования нет серверного API. Новые клиенты регистрируются по телефону, их email пуст. ai.js уже обращается к совместимому с Chat Completions API.

DATA_DIR содержит users.json и sessions.json, menu.json из menu_seed.json (60 блюд, 8 значений cat), news.json и orders.json. При DATABASE_URL PostgreSQL хранит makosh_auth_store(store_key,store_value JSONB,updated_at) для users/sessions, makosh_site_content(content_key,content JSONB,updated_at) для menu/news. В makosh_messages есть id, user_id, sender_id, sender_role, body, created_at, read_at. В makosh_notifications есть id, user_id, news_id, title, body, created_at, read_at. Чат и уведомления требуют БД. Заказы всегда на диске. Раньше редактор мог создать или удалить новость, изменение блюда поддерживалось, отдельного справочника категорий и почтового провайдера не было.

## 2. Схема

В версии Render Free основной сервер также раздаёт приложение admin/ по пути /admin/. Для независимого статического деплоя используется admin/build.js. PostgreSQL хранит дополнительное состояние в makosh_state(key,payload,version) и makosh_audit(seq,event). Тесты с PG имитируют очистку временного каталога перед повторным запуском.

Отдельный admin/ раздаёт интерфейс и публичный адрес API. Источник данных — один процесс основного сайта с PostgreSQL на Render или с постоянным DATA_DIR при автономной файловой установке. Все проверки прав, изменения, очередь и аудит на основном сайте. У панели нет доступа к PG, диску данных или ключам. Совместимые маршруты старого профиля сохраняются. Новая панель открывает по одному экрану на раздел. Вход отдельный, токен только в памяти вкладки. Публичная витрина при открытии и по таймеру проверяет изменения. Правки активной формы автоматически не затираются.

## 3. Соответствие

|В архиве|Новая панель|Назначение|
|---|---|---|
|#adminDashboard|#adminDashboard · Дашборд|Сводка и быстрые действия по роли|
|#adminStatistics, сводка клиентов|#adminStatistics · Статистика|Счётчики и оборот сайта|
|#adminOperations|#adminOperations · Операции|Аудит запросов сотрудников|
|#profile, #adminClients, #adminUser/id|#adminClients · Клиенты|Карточки, заказы, блокировка|
|#adminAI|#adminAI · Макошь AI|Редактирование текстов, дни рождения, шаблоны и журнал рассылок|
|#adminOrders|#adminOrders · Заказы|Список, состав, статусы|
|#adminFeedback, #reviews|#adminFeedback · Обратная связь|Заглушка, входящих отзывов нет|
|#support|#support · Сообщения|Диалог, ответ и удаление|
|#profile, #adminProducts|#adminProducts · Товары и услуги|Категории, блюда, фото, добавки, ИИ|
|#profile, #adminNews|#adminNews · Новости|Черновики, публикации, проверка текста|
|#adminCertificates|#adminCertificates · Сертификаты|Заглушка|
|#adminEmployees|#adminEmployees · Сотрудники|Создание, роли, отключение|
|#adminTraffic|#adminTraffic · Источники трафика|Заглушка|
|#adminSecurity|#adminSecurity · Безопасность|Отзыв сессий сотрудников|
|#adminPromotion|#adminPromotion · Продвижение|Заглушка|
|#adminAI|#adminAI · Макошь AI|Пустой раздел для будущих инструментов Макошь AI|
|#adminExtensions|#adminExtensions · Расширения|Заглушка|
|#adminSettings|#adminSettings · Настройки|Объявление, приём заказов, состояние интеграций|

## 4. HTTP API

Все пути относительно /api. JSON, кроме подтверждения по ссылке. Г — гость, У — любой авторизованный, К — покупатель, А — администратор, Р — редактор (editor), О — оператор (operator). А имеет все права Р и О. Для У, К, А, Р, О передаётся Authorization с Bearer token. Ключи и пароли не возвращаются. Успех 200, создание 201, постановка в очередь 202. Общие ошибки для всей таблицы — 400 невалидный запрос, 401 сессия отсутствует или истекла, 403 роль, блокировка или Origin, 404 объект не найден, 409 конфликт данных, 413 размер тела, 429 лимит, 500 сбой хранения, 503 отключённая интеграция. Формат {error:string}. Для разрешённого Origin OPTIONS → 204. Звезда отмечает новый путь.

|Метод|Путь|Кто|Вход → выход и назначение|Особые ошибки|
|---|---|---|---|---|
|GET|/health|Г|— → ok,service,storage|500|
|POST|/register|Г|name,phone,password → user,token|409 телефон|
|POST|/login|Г|phone или email,password,staff? → user,token. Панель передаёт staff=true|401,403,429|
|GET|/me|У|— → user|401|
|POST|/logout|Г|токен → ok|400|
|GET|/menu|Г|— → items доступных блюд по порядку|500|
|GET|/news|Г|— → items опубликованных новостей|500|
|GET|/site *|Г|— → notice,acceptOrders,mailEnabled и версии контента|500|
|POST|/orders|У|items[{id,qty,price,modifiers:[имя]}],total,payable,redeemedPoints,phone,address,comment → order. Цена проверяется по меню|409 корзина изменилась или приём закрыт|
|GET|/orders/me|У|— → orders|401|
|POST|/orders/cancel|У|orderId → order|403 владелец,400 статус|
|GET|/notifications|У|— → items|503 PG|
|POST|/notifications/read|У|id → ok|503 PG|
|GET, POST|/messages|К,О|GET ?userId для сотрудника → user,items. POST body,userId? → item|503 PG|
|GET, DELETE|/admin/conversations|О, удаление А|GET → items. DELETE ?userId → deleted,userId,ok|503 PG|
|DELETE|/admin/messages/:id|А|— → ok,userId|404,503 PG|
|GET|/admin/users|О|— → users со stats,lastOrders и site|403|
|POST|/admin/ban|А|userId,banned → user, блокировка отзывает сессии|403 сотрудник|
|GET|/admin/orders|О|?userId → orders,counts,site|403|
|POST|/admin/orders/status|О|orderId,status,expectedStatus? → order|409 статус изменился|
|GET|/admin/menu *|Р|— → items,categories,revision, включая скрытые|403|
|POST|/admin/menu|Р|id?,name,desc,cat,price,tag,img,available,sort,modifiers[{name,price}],announce? → item,news?|409 версия или категория|
|DELETE|/admin/menu/:id|Р|— → ok|409 версия|
|GET|/admin/categories *|Р|— → items,revision, справочник категорий|403|
|POST|/admin/categories *|Р|id?,name,sort,available → item. Переименование переносит блюда|409 дубликат|
|DELETE|/admin/categories/:id *|Р|— → ok|409 непустая|
|GET|/admin/news *|Р|— → items,revision, включая черновики|403|
|POST|/admin/news|Р|id?,title,body,image?,published? → item,broadcastTo. Первая публикация с PG создаёт уведомления|409 версия|
|DELETE|/admin/news/:id|Р|— → ok|409 версия|
|POST|/admin/ai/news-review|Р|text → result{corrected,score,issues,summary}|503 ИИ|
|POST|/admin/ai/menu-description|Р|name,category,description → result{description,suggestions}|503 ИИ|
|GET|/admin/staff *|А|— → items,revision|403|
|POST|/admin/staff *|А|name,email,password,role для создания или id,role,banned,password? для изменения → item|409 email,403 защита администратора|
|POST|/admin/revoke *|А|userId → ok, отозвать сессии сотрудника|404|
|GET|/admin/audit *|А|— → items последних событий|403|
|GET|/admin/settings *|А|— → notice,acceptOrders,revision,integrations|403|
|POST|/admin/settings *|А|notice,acceptOrders → ok|409 версия|
|GET|/admin/mail *|А|— → templates,segments,campaigns с логами,enabled,revision|403|
|POST|/admin/templates *|А|id?,subject,body → item|409 версия|
|DELETE|/admin/templates/:id *|А|— → ok|404|
|POST|/admin/campaigns *|А|templateId,segment (all,buyers,inactive) → id,count|409 пусто или версия,503 почта|
|POST|/admin/campaigns/:id/cancel *|А|— → ok, отменить ожидающие задания|404|
|GET, POST|/subscription *|К|GET → status,email. POST email,consent=true → status=pending или consent=false → status=off|429,503 почта|
|GET, POST|/subscription/confirm, /subscription/unsubscribe *|Г|?token из письма. GET → HTML-форма. POST → результат в HTML|400 ссылка|

Версия revision из GET передаётся в If-Match при изменении меню и категорий, новостей, сотрудников, настроек, шаблонов и запуске рассылок. Панель передаёт expectedStatus для заказа. При конфликте обновите данные и сравните изменения. Старый клиент поддерживается без обязательной версии. Состояние очереди и счётчики не меняют версию шаблонов.

## 5. Реализация и проверка

|Файл или папка|Что изменено|
|---|---|
|server.js|Запуск, CORS, проверка ролей, обработка запросов, сохранение сессий, привязка заказа к каталогу и ограничение раздачи файлов|
|state.js|Хранение заказов, настроек, очереди и аудита в PostgreSQL, локальный режим JSON|
|common.js, control.js|Проверка полей, версии, сотрудники, настройки, журнал|
|catalog.js|Категории, блюда, добавки, публикации, уведомления и расчёт заказа|
|mail.js|Подписка, подтверждение, очередь, отправка и статусы|
|ai.js, ai-service/|Адаптер, валидация результата и самостоятельный HTTP-сервис|
|index.html|Синхронизация витрины, выбор добавок, подписка, переход в панель|
|admin/|Веб-приложение с собственным package.json и ограниченной раздачей файлов. Пиктограммы Lucide с лицензией в этой папке|
|test/|Интеграционные сценарии и локальные ответы поставщиков|
|package.json, package-lock.json, render.yaml, .env.example, env.example, .gitignore|Запуск, версии зависимостей, параметры раздельного размещения|
|README.md, ARCHITECTURE.md, AI_AND_ADMIN_README.md|Эксплуатация, контракты и работа редактора|

Внутренний сервис ИИ использует POST /reviewNews с {data:string} и POST /describeDish с {data:object}. Авторизация через отдельный Bearer AI_SERVICE_TOKEN. Ответ — объект результата, ошибки 403, 404, 413 или 503. В панели запросы всегда идут через основной API. Служебный GET /config.js отдельного приложения выдаёт только публичный адрес API.

### Что проверено на локальной установке

- Node.js 24, файловый режим и отдельная тестовая PostgreSQL. Шесть сценариев node:test включают права, CORS, отзыв сессии, гонку версий, обратную совместимость, изменения каталога и заказов, публикацию, чат, перезапуск, подписку и отписку.
- Chromium с разными портами приложений. Проверены вход, 18 разделов и мобильный вид каталога. После создания блюда в панели на витрине стало 61 блюдо. Изменение цены до 120 ₽ отразилось на открытой витрине. Заказ с добавкой 30 ₽ поступил в панель на сумму 150 ₽. Статус обновился в профиле. Проверка текста без ключа дала 503 и позволила опубликовать новость.
- Тестовый процесс ИИ получает локальный ответ вместо обращения к провайдеру. Запрос отправки письма также перехвачен тестом. Живые ключи, почтовый домен, внешние шрифты, карты, DNS, публичный HTTPS и развёртывание у хостера не проверялись.
