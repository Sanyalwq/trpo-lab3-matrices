/**
 * Быстрое развёртывание БД PokéArena: применяет db/schema.sql и db/seed.sql.
 * Запуск: npm run db:deploy (требуется DATABASE_URL в окружении или .env).
 * Скрипты идемпотентны, поэтому команду можно выполнять при каждом деплое.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

try {
  process.loadEnvFile(path.join(root, '.env'));
} catch {
  // .env необязателен — используются переменные окружения
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('[db:deploy] Не задана переменная окружения DATABASE_URL');
  process.exit(1);
}

const needsSsl = process.env.DATABASE_SSL === 'true' || /sslmode=require/i.test(connectionString);
const client = new pg.Client({
  connectionString,
  ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
});

const schemaSql = fs.readFileSync(path.join(root, 'db', 'schema.sql'), 'utf8');
const seedSql = fs.readFileSync(path.join(root, 'db', 'seed.sql'), 'utf8');

try {
  await client.connect();
  await client.query(schemaSql);
  await client.query(seedSql);
  const counts = await client.query(`
    SELECT
      (SELECT count(*) FROM types)::int AS types,
      (SELECT count(*) FROM type_effectiveness)::int AS effectiveness,
      (SELECT count(*) FROM accounts)::int AS accounts,
      (SELECT count(*) FROM pokemon)::int AS pokemon
  `);
  const c = counts.rows[0];
  console.log(
    `[db:deploy] Готово: типов — ${c.types}, пар эффективности — ${c.effectiveness}, ` +
    `учётных записей — ${c.accounts}, покемонов — ${c.pokemon}`,
  );
} catch (error) {
  console.error('[db:deploy] Ошибка:', error.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
