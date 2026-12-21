"use strict";
const { Resend } = require("resend");

const to = process.argv[2] || process.env.RESEND_TEST_TO;
if (!process.env.RESEND_API_KEY || !process.env.MAIL_FROM || !to) {
  console.error("Нужны RESEND_API_KEY, MAIL_FROM и адрес получателя: npm run test:resend -- you@example.com");
  process.exitCode = 1;
} else {
  const resend = new Resend(process.env.RESEND_API_KEY);
  resend.emails
    .send({
      from: process.env.MAIL_FROM,
      to: [to],
      subject: "Макошь · тест Resend",
      html: '<div style="font-family:Arial,sans-serif"><h1 style="color:#173d2e">Макошь</h1><p>Тестовое письмо успешно отправлено через официальный SDK Resend.</p></div>',
      text: "Тестовое письмо кафе «Макошь» через Resend.",
    })
    .then(({ data, error }) => {
      if (error) throw Error(error.message || "Resend вернул ошибку.");
      console.log(`Письмо отправлено. Resend ID: ${data.id}`);
    })
    .catch((error) => {
      console.error("Тест Resend не пройден:", error.message);
      process.exitCode = 1;
    });
}
