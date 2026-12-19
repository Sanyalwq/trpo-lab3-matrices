/**
 * Пересоздаёт пустую базу данных приложения (DROP + CREATE).
 * Удобно для локального запуска и демонстрации: npm run db:create
 * После этого примените схему и данные: npm run db:deploy
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

try {
  process.loadEnvFile(path.join(root, '.env'));
} catch {
  // .env необязателен
}

if (!process.env.DATABASE_URL) {
  console.error('[db:create] Не задана переменная окружения DATABASE_URL');
  process.exit(1);
}

const url = new URL(process.env.DATABASE_URL);
const dbName = decodeURIComponent(url.pathname.replace(/^\//, ''));
if (!/^[A-Za-z0-9_]+$/.test(dbName)) {
  console.error('[db:create] Некорректное имя базы данных в DATABASE_URL: ' + dbName);
  process.exit(1);
}

const maintenanceUrl = new URL(process.env.DATABASE_URL);
maintenanceUrl.pathname = '/postgres';

const needsSsl = process.env.DATABASE_SSL === 'true' || /sslmode=require/i.test(process.env.DATABASE_URL);
const client = new pg.Client({
  connectionString: maintenanceUrl.toString(),
  ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
});

try {
  await client.connect();
  await client.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await client.query(`CREATE DATABASE "${dbName}"`);
  console.log(`[db:create] База данных ${dbName} пересоздана (пустая).`);
  console.log('[db:create] Теперь примените SQL-скрипты: npm run db:deploy');
} catch (error) {
  console.error('[db:create] Ошибка:', error.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
