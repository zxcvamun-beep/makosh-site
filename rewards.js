"use strict";
// Одна формула для сервера, корзины и примера в настройках.
(function () {
  const defaults = { discountPercent:7, cashbackPercent:7 };
  function percent(amount, rate) {
    return Math.floor(amount * Math.round(rate * 100) / 10000);
  }
  function calculate(eligible, rates, redeemed = 0, redemptionPercent = 7) {
    const discount = percent(eligible, rates.discountPercent);
    const afterDiscount = eligible - discount;
    const maxRedemption = percent(afterDiscount, redemptionPercent);
    const cashback = redeemed > 0 ? 0 : percent(afterDiscount, rates.cashbackPercent);
    return { discount, afterDiscount, maxRedemption, cashback };
  }
  const rewards = { defaults, calculate };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = rewards;
    return;
  }
  window.MakoshRewards = rewards;
  rewards.mount = async function (root, call, initial) {
    root.className = "mg";
    root.textContent = "Загружаем настройки…";
    try {
      let settings = initial || await call();
      root.innerHTML = `
        <div class="mg-compose">
          <form class="mg-card">
            <h2>Условия для всех клиентов</h2>
            <div class="mg-pair">
              <label>Скидка, %<input type="number" step="0.01" min="0" max="100" required name="discountPercent"></label>
              <label>Кешбэк баллами, %<input type="number" step="0.01" min="0" max="100" required name="cashbackPercent"></label>
            </div>
            <p>Скидка сразу уменьшает цену блюд. Кешбэк начисляется после завершения заказа с суммы после скидки. Суммы округляются вниз до целых рублей и баллов.</p>
            <p>Напитки и доставка не участвуют. Если клиент списал баллы, кешбэк за заказ не начисляется. Лимиты списания задаются во вкладке «Сертификаты».</p>
            <button type="submit" class="mg-main">Сохранить изменения</button>
            <output role="status"></output>
          </form>
          <div class="mg-card mg-preview">
            <div class="mg-brand">Пример заказа<small>БЛЮДА · БЕЗ СПИСАНИЯ БАЛЛОВ</small></div>
            <div class="mg-letter">
              <label>Стоимость блюд, ₽<input name="example" type="number" min="0" max="1000000" step="1" value="1000"></label>
              <div class="mg-line">Скидка<strong data-discount></strong></div>
              <div class="mg-line">К оплате<h2 data-total></h2></div>
              <div class="mg-line">Кешбэк<strong class="mg-count" data-earned></strong></div>
            </div>
          </div>
        </div>`;
      const get = selector => root.querySelector(selector);
      const form = get("form"), output = get("output"), example = get("[name=example]");
      for (const key of Object.keys(defaults)) form.elements[key].value = settings[key];
      const values = () => ({ discountPercent:form.elements.discountPercent.valueAsNumber,
        cashbackPercent:form.elements.cashbackPercent.valueAsNumber });
      function preview() {
        const valid = form.checkValidity() && example.checkValidity() && example.value !== "";
        const r = calculate(example.valueAsNumber,values());
        get("[data-discount]").textContent = valid ? "−" + r.discount.toLocaleString("ru-RU") + " ₽" : "—";
        get("[data-total]").textContent = valid ? r.afterDiscount.toLocaleString("ru-RU") + " ₽" : "—";
        get("[data-earned]").textContent = valid ? r.cashback.toLocaleString("ru-RU") + " баллов" : "—";
      }
      example.oninput = preview;
      form.oninput = () => { output.textContent = ""; preview(); };
      preview();
      form.onsubmit = async event => {
        event.preventDefault();
        const button = get("button");
        if (button.disabled || !form.reportValidity()) return;
        const submitted = values();
        button.disabled = true;
        try {
          settings = await call(submitted, settings.revision);
          output.textContent = "Сохранено. Скидка " + settings.discountPercent + "%, кешбэк " + settings.cashbackPercent + "%.";
        } catch (error) { output.textContent = error.message; }
        finally { button.disabled = false; }
      };
    } catch (error) { root.textContent = error.message; }
  };
})();
