/**
 * Просмотр состояния базы данных PokéArena (удобно для демонстрации взаимодействия ПО с БД).
 * Запуск: npm run db:inspect (DATABASE_URL берётся из .env или окружения).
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

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('Не задана переменная окружения DATABASE_URL');
  process.exit(1);
}

const needsSsl = process.env.DATABASE_SSL === 'true' || /sslmode=require/i.test(connectionString);
const client = new pg.Client({
  connectionString,
  ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
});

try {
  await client.connect();

  const counts = await client.query(`
    SELECT
      (SELECT count(*) FROM types)::int AS types,
      (SELECT count(*) FROM type_effectiveness)::int AS effectiveness,
      (SELECT count(*) FROM species)::int AS species,
      (SELECT count(*) FROM accounts)::int AS accounts,
      (SELECT count(*) FROM pokemon)::int AS pokemon,
      (SELECT count(*) FROM trainings)::int AS trainings,
      (SELECT count(*) FROM audit_log)::int AS audit_log
  `);
  console.log('=== Сводка по таблицам ===');
  console.log(JSON.stringify(counts.rows[0], null, 2));

  const accounts = await client.query(`
    SELECT id, email, display_name, role, email_confirmed, is_logged_in, is_blocked, region
      FROM accounts ORDER BY created_at, id
  `);
  console.log('\n=== Учётные записи (accounts) ===');
  console.table(accounts.rows);

  const pokemon = await client.query(`
    SELECT p.id, p.nickname, p.species_code, p.level, p.experience, p.health, p.stress,
           p.status_code, p.is_public, a.email AS owner
      FROM pokemon p JOIN accounts a ON a.id = p.account_id
     ORDER BY p.id
  `);
  console.log('\n=== Покемоны (pokemon) ===');
  console.table(pokemon.rows);

  const trainings = await client.query(`
    SELECT t.id, t.pokemon_id, t.intensity_code, t.experience_gained, t.stress_gained,
           t.health_lost, t.level_after, t.created_at
      FROM trainings t ORDER BY t.created_at DESC LIMIT 10
  `);
  console.log('\n=== Журнал тренировок (trainings, последние 10) ===');
  console.table(trainings.rows);

  const audit = await client.query(`
    SELECT id, action, entity, entity_id, details, created_at
      FROM audit_log ORDER BY created_at DESC LIMIT 10
  `);
  console.log('\n=== Журнал действий Оператора/Администратора (audit_log, последние 10) ===');
  console.table(audit.rows);
} catch (error) {
  console.error('Ошибка:', error.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
