"use strict";
window.mountGreetings = async function mountGreetings(root, call, automation, canSend = true) {
  if (!root) return;
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  })[c]);
  const date = value => value ? new Date(value).toLocaleString("ru-RU", {
    timeZone:"Europe/Moscow", day:"2-digit", month:"2-digit", year:"numeric", hour:"2-digit", minute:"2-digit"
  }) + " МСК" : "без ограничения срока";
  const labels = {
    accepted:"Принято Resend", queued:"В очереди", pending:"Ожидает очереди", sending:"Отправляется",
    skipped:"Отправка пропущена", cancelled:"Отменено", failed:"Ошибка отправки", missing:"Нет e-mail",
    disabled:"Почта отключена", auto:"Автоначисление без письма"
  };
  root.className = "mg";
  root.innerHTML = '<div role="status">Загружаем настройки…</div>';
  const get = selector => root.querySelector(selector);
  try {
    let [auto, data] = await Promise.all([automation || call("birthday-settings"), canSend ? call("greetings") : null]);
    root.innerHTML = `
      <div class="mg-tabs" aria-label="Разделы поздравлений">
        ${canSend ? '<button type="button" data-view="calendar">Дни рождения</button>' : ""}
        ${canSend ? '<button type="button" data-view="editor">Поздравления</button>' : ""}
        <button type="button" data-view="auto">Автоначисление</button>
        ${canSend ? '<button type="button" data-view="history">История</button>' : ""}
      </div>
      <section data-panel="calendar" hidden></section>
      <section data-panel="auto" hidden>
        <form class="mg-card mg-auto">
          <h2>Поздравления по расписанию</h2>
          <p>Сервер проверяет даты каждую минуту по московскому времени. На каждый день рождения выдаётся один подарок.</p>
          <label class="mg-check"><input type="checkbox" name="enabled" ${auto.birthdayBonusEnabled?"checked":""}>Начислять баллы автоматически</label>
          ${canSend ? `<label class="mg-check"><input type="checkbox" name="sendMail" ${auto.birthdayMailEnabled?"checked":""}>Отправлять письмо вместе с подарком</label>
          <p>Используется сохранённый шаблон из вкладки «Поздравления». ${data.mail?"Клиенты без e-mail получат только баллы.":"Resend не настроен. Пока начисляются только баллы."}</p>
          <div class="mg-pair">
            <label>Когда поздравлять<select name="timing">
              <option value="birthday">В день рождения</option>
              <option value="early" ${auto.birthdayLeadDays?"selected":""}>Заранее</option>
            </select></label>
            <label class="mg-lead" ${auto.birthdayLeadDays?"":"hidden"}>За сколько дней<input name="lead" type="number" min="1" max="365" required value="${auto.birthdayLeadDays||3}" ${auto.birthdayLeadDays?"":"disabled"}></label>
          </div>` : ""} 
          <div class="mg-pair">
            <label>Баллы<input name="points" type="number" min="0" max="1000000" required value="${auto.birthdayBonusPoints}"></label>
            <label>Срок в днях<input name="days" type="number" min="1" max="3650" required value="${auto.birthdayBonusDays}"></label>
          </div>
          <p>Срок начинается в момент начисления. Неизрасходованные баллы сгорят по его окончании.</p>
          <p class="mg-warning" hidden>При таком сроке баллы могут сгореть до конца дня рождения.</p>
          <button class="mg-main">Сохранить настройки</button><output role="status"></output>
        </form>
        <div class="mg-card"><h2>Ближайшие дни рождения</h2>
          <p>Сегодня и следующие ${auto.horizon} дн. по Москве</p>
          <div class="mg-list">${auto.birthdays.map(u => `<div class="mg-person"><span>${esc(u.name)}<small>${esc(u.email || "Без e-mail")}</small></span><b>${u.daysUntil ? u.nextDate.split("-").reverse().join(".") + " · через " + u.daysUntil + " дн." : "Сегодня"}</b></div>`).join("") || "В этом периоде нет дней рождения"}</div>
        </div>
      </section>
      <section data-panel="editor" hidden></section>
      <section data-panel="history" hidden><div class="mg-card"><div class="mg-line"><h2>Последние подарки</h2><button type="button" class="mg-refresh">Обновить</button></div><div class="mg-logs"></div></div></section>`;
    function calendar() {
      const host = get('[data-panel="calendar"]');
      const day = 86400000;
      const today = Date.parse(data.date);
      const short = new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"long",timeZone:"UTC"});
      const monthName = new Intl.DateTimeFormat("ru-RU",{month:"long",timeZone:"UTC"});
      const title = value => value[0].toUpperCase()+value.slice(1);
      const byDate = new Map();
      for (const person of data.recipients) {
        if (!person.birthDate) continue;
        const key = person.birthDate.slice(5);
        if (!byDate.has(key)) byDate.set(key,[]);
        byDate.get(key).push(person);
      }
      function people(stamp) {
        const d = new Date(stamp);
        const key = d.toISOString().slice(5,10);
        const list = byDate.get(key) || [];
        if (key === "03-01" && new Date(stamp-day).getUTCDate() === 28)
          return list.concat(byDate.get("02-29") || []);
        return list;
      }
      function countFrom(start, days) {
        let n=0;
        for(let i=0;i<days;i++) n+=people(start+i*day).length;
        return n;
      }
      function word(n) {
        if (n%100>=11 && n%100<=14) return "именинников";
        return n%10===1?"именинник":[2,3,4].includes(n%10)?"именинника":"именинников";
      }
      function move(stamp, delta) {
        const d=new Date(stamp);
        return Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+delta,1);
      }
      let month=move(today,0), selected=today;
      function render() {
        const next=move(month,1), first=month-((new Date(month).getUTCDay()+6)%7)*day;
        const days=(next-month)/day;
        const count=countFrom(month,days);
        const rows=Array.from({length:42},(_,i)=>{
          const stamp=first+i*day, n=people(stamp).length;
          const tone=n===0?0:n<=2?1:n<=4?2:n<=7?3:4;
          const fullDate=short.format(stamp);
          return `<button type="button" data-stamp="${stamp}" class="mg-day mg-tone-${tone}${stamp<month||stamp>=next?" mg-out":""}" aria-pressed="${selected===stamp}" ${stamp===today?'aria-current="date"':""} aria-label="${fullDate}, ${n} ${word(n)}">
            <span>${new Date(stamp).getUTCDate()}</span>
            <strong>${n || "–"}</strong><small>${n ? word(n) : ""}</small>
          </button>`;
        }).join("");
        const list=people(selected);
        const schedule= !auto.birthdayBonusEnabled || !auto.birthdayBonusPoints ? "Выключено" :
          (auto.birthdayMailEnabled && data.mail?"Письмо и баллы":"Только баллы") +
          (auto.birthdayLeadDays?" за "+auto.birthdayLeadDays+" дн.":" в день рождения");
        host.innerHTML=`
          <div class="mg-card mg-calendar">
            <h2>Дни рождения</h2>
            <div class="mg-line">
              <div class="mg-month"><button type="button" data-move="-1" aria-label="Предыдущий месяц">‹</button>
                <strong aria-live="polite">${title(monthName.format(month))} ${new Date(month).getUTCFullYear()}</strong>
                <button type="button" data-move="1" aria-label="Следующий месяц">›</button>
                <button type="button" class="mg-back-today">Сегодня</button></div>
              <div class="mg-density">Именинников
                <span class="mg-tone-1">1–2</span><span class="mg-tone-2">3–4</span><span class="mg-tone-3">5–7</span><span class="mg-tone-4">8+</span>
              </div>
            </div>
            <div class="mg-facts">
              <div>Сегодня, ${short.format(today)}<b>${people(today).length}</b></div>
              <div>Ближайшие 7 дней<b>${countFrom(today,7)}</b></div>
              <div>Всего за месяц<b>${count}</b></div>
              <button type="button" class="mg-status"><i class="${auto.birthdayBonusEnabled && auto.birthdayBonusPoints?"mg-on":""}"></i><span>Автопоздравление<small>${schedule}</small></span></button>
            </div>
            <div class="mg-grid-week">
              ${["Пн","Вт","Ср","Чт","Пт","Сб","Вс"].map((x,i)=>`<div><span>${["Понедельник","Вторник","Среда","Четверг","Пятница","Суббота","Воскресенье"][i]}</span><b>${x}</b></div>`).join("")}
              ${rows}
            </div>
          </div>
          <div class="mg-card">
            <h2>${short.format(selected)} · ${list.length} ${word(list.length)}</h2>
            <div class="mg-list">${list.map(u=>`<div class="mg-person"><span>${esc(u.name)}<small>${esc(u.email || u.phone || "Без контактов")}</small></span>${selected===today ? esc(u.sent?"Уже поздравили":u.gift?"Подарок начислен":""):""}</div>`).join("") || "<p>В этот день именинников нет.</p>"}</div>
            ${selected===today && list.some(u=>!u.sent)?'<div><button type="button" class="mg-choose-today">Выбрать сегодняшних именинников</button></div>':""}
          </div>
          <div class="mg-card"><h2>Ближайшие дни рождения</h2>
            <p>Сегодня и следующие 30 дней по Москве</p>
            <div class="mg-list">${auto.birthdays.map(u=>`<div class="mg-person"><span>${esc(u.name)}<small>${esc(u.email || "Без e-mail")}</small></span><b>${u.daysUntil ? short.format(Date.parse(u.nextDate))+" · через "+u.daysUntil+" дн." : "Сегодня"}</b></div>`).join("") || "<p>В этом периоде нет дней рождения.</p>"}</div>
          </div>`;
      }
      host.onclick=e=>{
        const target=e.target.closest("button");
        if (!target) return;
        if (target.matches(".mg-status")) return show("auto");
        if (target.matches(".mg-choose-today")) { show("editor"); get(".mg-today").click(); return; }
        if (target.dataset.move) {
          month=move(month, Number(target.dataset.move));
          selected=month===move(today,0) ? today : month;
        } else if (target.dataset.stamp) {
          selected=Number(target.dataset.stamp);
        } else if (target.matches(".mg-back-today")) {
          month=move(today,0);selected=today;
        } else return;
        render();
        if (target.dataset.stamp) host.querySelector('[aria-pressed="true"]').focus({preventScroll:true});
      };
      return render;
    }
    const drawCalendar=canSend ? calendar() : null;
    function show(name) {
      if (name === "calendar") drawCalendar();
      root.querySelectorAll("[data-panel]").forEach(el => el.hidden = el.dataset.panel !== name);
      root.querySelectorAll("[data-view]").forEach(el => el.setAttribute("aria-pressed", String(el.dataset.view === name)));
      if (name === "history") get(".mg-refresh").click();
    }
    root.querySelectorAll("[data-view]").forEach(el => el.onclick = () => show(el.dataset.view));
    show(canSend ? "calendar" : "auto");
    if (canSend) {
      const autoForm = get(".mg-auto");
      const syncTiming = () => {
        const f = autoForm.elements;
        const early = f.timing.value === "early";
        get(".mg-lead").hidden = !early;
        f.lead.disabled = !early;
        f.sendMail.disabled = !f.enabled.checked;
        get(".mg-warning").hidden = !early || +f.days.value > +f.lead.value;
      };
      autoForm.oninput = syncTiming;
      autoForm.onchange = syncTiming;
      syncTiming();
    }
    get(".mg-auto").onsubmit = async e => {
      e.preventDefault();
      const f = e.target, button = f.querySelector("button"), note = f.querySelector("output");
      button.disabled = true;
      try {
        const updated = await call("birthday-settings", {
          birthdayBonusEnabled:f.elements.enabled.checked, birthdayBonusPoints:+f.elements.points.value,
          birthdayBonusDays:+f.elements.days.value,
          ...(canSend ? {
            birthdayLeadDays:f.elements.timing.value==="early" ? +f.elements.lead.value : 0,
            birthdayMailEnabled:f.elements.enabled.checked && f.elements.sendMail.checked
          } : {})
        }, auto.revision);
        Object.assign(auto, updated);
        note.textContent = updated.birthdayBonusEnabled ?
          "Сохранено. " + (updated.birthdayMailEnabled && data?.mail ? "Письмо и баллы" : "Только баллы") +
          (updated.birthdayLeadDays ? " за " + updated.birthdayLeadDays + " дн. до дня рождения." : " в день рождения.") :
          "Автоматические поздравления выключены.";
      } catch (err) { note.textContent = err.message; }
      finally { button.disabled = false; }
    };
    if (!canSend) return;
    function log(history) {
      get(".mg-logs").innerHTML = history.map(g => `<article class="mg-person">
        <span><strong>${esc(g.name)}</strong> · ${esc(g.subject)}
        <small>${esc(date(g.awardedAt))} · ${esc(labels[g.status] || "Нет статуса")}</small></span>
        <span><b>+${g.points} баллов</b><small>${g.expired ? "Сгорело " + g.expired : "Осталось " + g.left} · ${esc(date(g.expires))}</small></span>
        </article>`).join("") || "<p>Здесь появятся начисления и статусы писем.</p>";
    }
    log(data.history);
    get(".mg-refresh").onclick = async e => {
      const button = e.currentTarget;
      button.disabled = true;
      try { log((await call("greetings")).history); }
      catch (err) { get(".mg-logs").textContent = err.message; }
      finally { button.disabled = false; }
    };
    const t = data.template;
    get('[data-panel="editor"]').innerHTML = `
      <form class="mg-compose">
        <div class="mg-column">
          <div class="mg-card">
            <div class="mg-line"><h2>Получатели</h2><strong class="mg-count"></strong></div>
            <div class="mg-line"><button type="button" class="mg-today"></button><button type="button" class="mg-clear">Снять выбор</button></div>
            <input name="search" type="search" placeholder="Имя, почта или телефон" aria-label="Поиск клиентов">
            <div class="mg-list mg-people"></div>
            <p class="mg-notice"></p>
          </div>
          <div class="mg-card">
            <h2>Письмо и подарок</h2>
            <label>Тема письма<input name="subject" maxlength="150" required value="${esc(t.subject)}"></label>
            <label>Текст письма<textarea name="body" rows="6" maxlength="8000" required>${esc(t.body)}</textarea></label>
            <p>Вставьте {имя}, {баллы} и {срок} в тему или текст. Для каждого клиента подставим его данные.</p>
            <div class="mg-pair">
              <label>Баллы на человека<input name="points" type="number" required min="1" max="1000000" value="${t.points}"></label>
              <label>Срок в днях<input name="days" type="number" required min="1" max="3650" value="${t.days}"></label>
            </div>
            <p>Сутки — 24 часа с момента начисления. Для уже выданного подарка сохраняется его сумма и срок.</p>
            <div><button type="button" class="mg-save">Сохранить шаблон</button></div>
            <output class="mg-saved" role="status"></output>
          </div>
        </div>
        <div class="mg-column">
          <div class="mg-card mg-preview">
            <div class="mg-brand">Макошь <small>КАФЕ · ЗЕРНОГРАД</small></div>
            <div class="mg-letter"><small class="mg-to"></small><h2></h2><div class="mg-text"></div></div>
          </div>
          <div class="mg-card">
            <h2>Перед отправкой</h2><div class="mg-summary"></div>
            <p>${data.mail ? "Письма отправляются через Resend. Клиенты без e-mail получат только баллы." : "Resend не настроен. Начислятся только баллы, письма не отправятся."} Отправка на телефон отключена.</p>
            <button type="button" class="mg-main mg-send" disabled>Отправить поздравления и начислить баллы</button>
            <output role="status" class="mg-result"></output>
          </div>
        </div>
      </form>`;
    const form = get(".mg-compose"), fields = form.elements, button = get(".mg-send"), result = get(".mg-result");
    form.onsubmit = e => e.preventDefault();
    let selected = new Set(), sending = false, requestId, sentOnlyToday = false;
    const values = () => ({subject:fields.subject.value.trim(),body:fields.body.value.trim(),
      days:Number(fields.days.value),points:Number(fields.points.value)});
    const recipients = () => data.recipients.filter(u => selected.has(u.id) && !u.sent);
    function summary() {
      const list = recipients(), spec = values(), u = list[0];
      const count = list.length, emails = list.filter(x => data.mail && x.email).length;
      const reused = list.filter(x => x.gift).length;
      const vars = { имя:u?.name || "Гость", баллы:u?.gift?.points ?? spec.points,
        срок:date(u?.gift ? u.gift.expires : Date.now() + Math.min(Math.max(spec.days,1),3650)*86400000) };
      const render = value => value.replace(/\{(имя|баллы|срок)\}/g, (_, key) => vars[key]);
      get(".mg-count").textContent = "Выбрано " + count;
      get(".mg-to").textContent = u ? "Пример для " + u.name : "Предпросмотр письма";
      get(".mg-letter h2").textContent = render(spec.subject);
      get(".mg-text").textContent = render(spec.body);
      get(".mg-summary").textContent = "Клиентов " + count + " · Писем " + emails + " · Новых баллов " +
        ((count - reused) * spec.points).toLocaleString("ru-RU") +
        (reused ? "\nУже получили подарок сегодня — " + reused + ". Повторного начисления не будет." : "");
      button.textContent = count && !emails ? "Начислить баллы без письма" :
        count && count === reused ? "Отправить поздравления" : "Отправить поздравления и начислить баллы";
      button.disabled = sending || !count || (count === reused && !emails);
    }
    function listClients() {
      const query = fields.search.value.toLowerCase().trim();
      const list = data.recipients.filter(u => [u.name,u.phone,u.email].some(x => x?.toLowerCase().includes(query)));
      const todays = data.recipients.filter(u => u.today && !u.sent);
      get(".mg-today").textContent = "Все именинники сегодня (" + todays.length + ")";
      get(".mg-today").disabled = !todays.length || sending;
      get(".mg-people").innerHTML = list.map(u => `<label class="mg-person mg-choice">
        <input type="checkbox" value="${esc(u.id)}" ${selected.has(u.id)?"checked":""} ${u.sent?"disabled":""}>
        <span>${esc(u.name)}${u.today ? " · Сегодня день рождения" : ""}
          <small>${esc(u.email || u.phone || "Без e-mail")}${!u.email && u.phone ? " · Без e-mail" : ""}</small>
          ${u.sent ? "<small>Уже поздравили</small>" : u.gift ? "<small>Начислено " + u.gift.points + " · " + esc(date(u.gift.expires)) + "</small>" : ""}
        </span></label>`).join("") || "<p>Клиентов не найдено</p>";
      get(".mg-notice").textContent = "Список на " + data.date.split("-").reverse().join(".") + " по Москве. Поиск сохраняет выбор.";
      summary();
    }
    get(".mg-today").onclick = () => {
      selected = new Set(data.recipients.filter(u => u.today && !u.sent).map(u => u.id));
      fields.search.value = "";
      sentOnlyToday = true;
      listClients();
    };
    get(".mg-clear").onclick = () => { selected.clear(); sentOnlyToday = false; listClients(); };
    fields.search.oninput = listClients;
    get(".mg-people").onchange = e => {
      if (e.target.checked) selected.add(e.target.value);
      else selected.delete(e.target.value);
      sentOnlyToday = false;
      summary();
    };
    form.oninput = () => { get(".mg-saved").textContent = ""; summary(); };
    listClients();
    get(".mg-save").onclick = async e => {
      if (!form.reportValidity()) return;
      const save = e.currentTarget, note = get(".mg-saved");
      save.disabled = true;
      try {
        const saved = await call("greetings/template", values(), data.revision);
        data.revision = saved.revision;
        note.textContent = "Шаблон сохранён.";
      } catch (err) { note.textContent = err.message; }
      finally { save.disabled = false; }
    };
    button.onclick = async () => {
      if (sending || !form.reportValidity() || !recipients().length) return;
      const body = { ...values(), ids:recipients().map(u => u.id), today:sentOnlyToday, date:data.date };
      requestId ??= typeof crypto.randomUUID === "function" ? crypto.randomUUID() :
        Array.from(crypto.getRandomValues(new Uint8Array(18)), byte => byte.toString(16).padStart(2, "0")).join("");
      sending = true;
      const inputs = [...form.elements].filter(el => !el.disabled && el.tagName !== "OUTPUT");
      inputs.forEach(el => el.disabled = true);
      result.textContent = "Начисляем подарки…";
      try {
        const r = await call("greetings/send", { ...body, requestId });
        result.textContent = "Начислено " + r.total + " баллов для " + r.credited + " чел. " +
          (r.reused ? "Уже получили подарок — " + r.reused + ". " : "") +
          (r.pending ? "Письма ожидают передачи в очередь. " : "Писем в очереди — " + r.letters + ". ") +
          (r.noMail ? "Без письма — " + r.noMail + ". " : "") + (r.skipped ? "Повторов пропущено — " + r.skipped + "." : "");
        requestId = undefined;
        selected.clear();
        try { data = await call("greetings"); log(data.history); }
        catch { result.textContent += " Обновите список получателей."; }
      } catch (err) { result.textContent = err.message; }
      finally { sending = false; inputs.forEach(el => el.disabled = false); listClients(); }
    };
  } catch (err) { root.textContent = err.message; }
};
