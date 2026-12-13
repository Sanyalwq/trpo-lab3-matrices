import { createApp } from './app.js';
import { createDatabase } from './db.js';

// Node.js 20.12+ умеет читать .env без сторонних библиотек.
try {
  process.loadEnvFile();
} catch {
  // файла .env может не быть — тогда используются переменные окружения
}

const port = Number(process.env.PORT ?? 3000);
const db = createDatabase({
  connectionString: process.env.DATABASE_URL,
});

const app = createApp({ db });

const server = app.listen(port, async () => {
  console.log(`Матричный сервис запущен: http://localhost:${port}`);
  console.log(`Swagger UI:            http://localhost:${port}/docs`);
  if (!db.enabled) {
    console.log('База данных:           не сконфигурирована (DATABASE_URL не задан)');
  } else {
    const alive = await db.ping();
    console.log(`База данных:           ${alive ? 'подключение установлено' : 'НЕДОСТУПНА'}`);
  }
});

async function shutdown(signal) {
  console.log(`\nПолучен ${signal}, завершение работы…`);
  server.close(async () => {
    await db.close();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
