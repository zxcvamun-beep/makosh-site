"use strict";
// Совместимая точка входа для старых настроек Render.
// Ошибки загрузки печатаются полностью, чтобы Render не показывал
// только общее сообщение «Application exited early».
function printStartupError(label, reason) {
  const error = reason instanceof Error ? reason : Error(String(reason));
  console.error(`Критическая ошибка запуска (${label}): ${error.message}`);
  if (error.stack) console.error(error.stack);
  if (error.message.includes("DATABASE_URL")) {
    console.error("Добавьте в Render Environment переменную DATABASE_URL для PostgreSQL.");
  } else if (error.message.includes("ADMIN_EMAIL") || error.message.includes("ADMIN_PASSWORD")) {
    console.error("Добавьте ADMIN_EMAIL и ADMIN_PASSWORD. Пароль должен содержать минимум 12 символов.");
  } else if (error.code === "DEPTH_ZERO_SELF_SIGNED_CERT") {
    console.error("Для самоподписанного сертификата добавьте PGSSL=allow или PG_CA.");
  }
  process.exitCode = 1;
}

process.on("uncaughtException", (error) => printStartupError("uncaughtException", error));
process.on("unhandledRejection", (reason) => printStartupError("unhandledRejection", reason));

try {
  require("./server");
} catch (error) {
  printStartupError("require", error);
}
