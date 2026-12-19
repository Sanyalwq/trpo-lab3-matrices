import express from 'express';
import bcrypt from 'bcryptjs';

import { ApiError } from '../errors.js';
import {
  applyRest,
  applyTraining,
  battleRating,
  canTrain,
  coverageForTypes,
  deriveStatus,
  isTired,
  trainerSummary,
} from './logic.js';
import {
  authenticate,
  isUuid,
  rateLimit,
  rejectIfAuthenticated,
  requireAuth,
  requireRole,
} from './middleware.js';

const POKEMON_SELECT = `
  SELECT p.id, p.account_id, p.species_code, p.nickname, p.level, p.experience,
         p.health, p.stress, p.status_code, p.is_public, p.last_rest_at,
         p.created_at, p.updated_at,
         s.title AS species_title, s.type1_code, s.type2_code,
         a.display_name, a.region
    FROM pokemon p
    JOIN species s  ON s.code = p.species_code
    JOIN accounts a ON a.id = p.account_id
`;

function fail(field, message) {
  throw ApiError.validation([{ field, message }]);
}

function bodyOf(req) {
  const body = req.body;
  if (body === undefined || body === null) return {};
  if (typeof body !== 'object' || Array.isArray(body)) {
    fail('body', 'Тело запроса должно быть JSON-объектом');
  }
  return body;
}

function isValidEmail(value) {
  return typeof value === 'string'
    && value.trim().length > 0
    && value.trim().length <= 320
    && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());
}

function isStrongPassword(value) {
  return typeof value === 'string'
    && value.length >= 8
    && value.length <= 128
    && /[A-Za-z]/.test(value)
    && /\d/.test(value);
}

function validateDisplayName(value, field = 'displayName') {
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > 100) {
    fail(field, 'Ник должен быть строкой от 1 до 100 символов');
  }
  return value.trim();
}

function validateNickname(value) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > 100) {
    fail('nickname', 'Имя покемона должно быть строкой от 1 до 100 символов');
  }
  return value.trim();
}

function validateIntInRange(value, field, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    fail(field, `Ожидается целое число от ${min} до ${max}`);
  }
  return value;
}

function parsePagination(query, defaultLimit = 20) {
  const parse = (raw, field, def, min, max) => {
    if (raw === undefined || raw === '') return def;
    const number = Number(raw);
    if (!Number.isInteger(number) || number < min || number > max) {
      fail(field, `Ожидается целое число от ${min} до ${max}`);
    }
    return number;
  };
  const page = parse(query.page, 'page', 1, 1, 1000000);
  const limit = parse(query.limit, 'limit', defaultLimit, 1, 100);
  return { page, limit, offset: (page - 1) * limit };
}

async function getTypesData(q) {
  const typesRes = await q('SELECT code, title, sort_order FROM types ORDER BY sort_order');
  const effRes = await q('SELECT attacker_code, defender_code, multiplier FROM type_effectiveness');
  const types = typesRes.rows.map((r) => ({
    code: r.code,
    title: r.title,
    sortOrder: Number(r.sort_order),
  }));
  const effectiveness = new Map(
    effRes.rows.map((r) => [`${r.attacker_code}|${r.defender_code}`, Number(r.multiplier)]),
  );
  return { types, effectiveness };
}

function toPokemonRow(row) {
  return {
    id: row.id,
    accountId: row.account_id,
    species: row.species_code,
    speciesTitle: row.species_title,
    nickname: row.nickname,
    level: Number(row.level),
    experience: Number(row.experience),
    health: Number(row.health),
    stress: Number(row.stress),
    status: row.status_code,
    isPublic: row.is_public,
    type1: row.type1_code,
    type2: row.type2_code,
    region: row.region,
    displayName: row.display_name,
  };
}

async function findAccountById(q, id) {
  if (!isUuid(id)) return null;
  const res = await q(
    `SELECT id, email, password_hash, display_name, role, email_confirmed, is_logged_in,
            is_blocked, region, created_at
       FROM accounts WHERE id = $1`,
    [id],
  );
  return res.rows[0] || null;
}

async function findAccountByEmail(q, email) {
  const res = await q(
    `SELECT id, email, password_hash, display_name, role, email_confirmed, is_logged_in,
            is_blocked, region, created_at
       FROM accounts WHERE email = $1`,
    [email],
  );
  return res.rows[0] || null;
}

async function findPokemonRow(q, id) {
  if (!isUuid(id)) return null;
  const res = await q(`${POKEMON_SELECT} WHERE p.id = $1`, [id]);
  return res.rows[0] ? toPokemonRow(res.rows[0]) : null;
}

async function listAccountPokemon(q, accountId) {
  const res = await q(`${POKEMON_SELECT} WHERE p.account_id = $1 ORDER BY p.id`, [accountId]);
  return res.rows.map(toPokemonRow);
}

async function listAllPokemon(q) {
  const res = await q(`${POKEMON_SELECT} ORDER BY p.id`);
  return res.rows.map(toPokemonRow);
}

/** Считает рейтинг всех тренеров, у которых есть покемоны, и возвращает рейтинг с позициями. */
async function computeLeaderboard(q) {
  const [{ types, effectiveness }, pokemon] = await Promise.all([
    getTypesData(q),
    listAllPokemon(q),
  ]);

  const byTrainer = new Map();
  for (const pk of pokemon) {
    if (!byTrainer.has(pk.accountId)) {
      byTrainer.set(pk.accountId, {
        trainerId: pk.accountId,
        displayName: pk.displayName,
        region: pk.region,
        pokemon: [],
      });
    }
    byTrainer.get(pk.accountId).pokemon.push(pk);
  }

  const ranked = [];
  for (const trainer of byTrainer.values()) {
    const summary = trainerSummary(trainer.pokemon, types, effectiveness);
    if (summary.activeCount > 0 && summary.teamRating > 0) {
      ranked.push({
        trainerId: trainer.trainerId,
        displayName: trainer.displayName,
        region: trainer.region,
        rating: summary.teamRating,
        summary,
        teamTypes: new Set(
          trainer.pokemon
            .filter((p) => !isTired(p.stress))
            .flatMap((p) => [p.type1, p.type2].filter(Boolean)),
        ),
      });
    }
  }

  ranked.sort((a, b) => b.rating - a.rating
    || a.displayName.localeCompare(b.displayName, 'ru')
    || a.trainerId.localeCompare(b.trainerId));

  ranked.forEach((entry, index) => { entry.position = index + 1; });
  return { ranking: ranked, types, effectiveness };
}

function audit(q, actorId, action, entity, entityId, details = {}) {
  return q(
    `INSERT INTO audit_log (actor_id, action, entity, entity_id, details)
     VALUES ($1, $2, $3, $4, $5)`,
    [actorId, action, entity, entityId, JSON.stringify(details)],
  );
}

export function createPokeArenaRouter({ db }) {
  const router = express.Router();

  // 429 TOO MANY REQUESTS — ручной middleware, применяется ко всем методам /api/v1 PokéArena
  router.use(rateLimit());
  router.use(authenticate(db));

  const q = (text, params) => db.query(text, params);

  /* ============================ AUTH ============================ */

  // 2. Регистрация
  router.post('/auth/register', rejectIfAuthenticated, async (req, res) => {
    const body = bodyOf(req);
    if (!isValidEmail(body.email)) fail('email', 'Некорректный формат email');
    if (!isStrongPassword(body.password)) {
      fail('password', 'Пароль должен быть от 8 до 128 символов и содержать букву и цифру');
    }
    const displayName = validateDisplayName(body.displayName);
    const email = body.email.trim().toLowerCase();

    const created = await db.tx(async (tq) => {
      const existing = await findAccountByEmail(tq, email);
      if (existing) {
        throw new ApiError(409, 'EMAIL_ALREADY_EXISTS', 'Email уже зарегистрирован в системе', [
          { field: 'email', message: 'Указанный email уже занят' },
        ]);
      }
      const hash = await bcrypt.hash(body.password, 10);
      const result = await tq(
        `INSERT INTO accounts (email, password_hash, display_name, role, email_confirmed, is_logged_in, is_blocked)
         VALUES ($1, $2, $3, 'USER', false, false, false)
         RETURNING id`,
        [email, hash, displayName],
      );
      return result.rows[0];
    });

    res.status(201).json({
      data: { accountId: created.id, email },
    });
  });

  // 3. Подтверждение email
  router.post('/auth/confirm-email', rejectIfAuthenticated, async (req, res) => {
    const body = bodyOf(req);
    if (!isValidEmail(body.email)) fail('email', 'Некорректный формат email');
    const email = body.email.trim().toLowerCase();

    await db.tx(async (tq) => {
      const account = await findAccountByEmail(tq, email);
      if (!account) {
        throw new ApiError(404, 'ACCOUNT_NOT_FOUND', 'Учётная запись с таким email не найдена', [
          { field: 'email', message: 'Учётной записи с таким email нет' },
        ]);
      }
      if (account.email_confirmed) {
        throw new ApiError(409, 'EMAIL_ALREADY_CONFIRMED', 'Email уже был подтверждён ранее', [
          { field: 'email', message: 'Email уже подтверждён' },
        ]);
      }
      await tq('UPDATE accounts SET email_confirmed = true, updated_at = now() WHERE id = $1', [account.id]);
    });

    res.json({ data: { emailConfirmed: true } });
  });

  // 1. Авторизация
  router.post('/auth/login', rejectIfAuthenticated, async (req, res) => {
    const body = bodyOf(req);
    if (!isValidEmail(body.email)) fail('email', 'Некорректный формат email');
    if (typeof body.password !== 'string' || body.password.length === 0) {
      fail('password', 'Пароль обязателен');
    }
    const email = body.email.trim().toLowerCase();

    const account = await findAccountByEmail(q, email);
    const valid = account ? await bcrypt.compare(body.password, account.password_hash) : false;
    if (!account || !valid) {
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'Неверный email или пароль', [
        { field: 'email', message: 'Пара email и пароль не подошла' },
      ]);
    }
    if (!account.email_confirmed) {
      throw new ApiError(403, 'EMAIL_NOT_CONFIRMED', 'Email ещё не подтверждён', [
        { field: 'email', message: 'Сначала подтвердите email' },
      ]);
    }
    if (account.is_blocked) {
      throw new ApiError(403, 'ACCOUNT_BLOCKED', 'Учётная запись заблокирована', [
        { field: 'email', message: 'Учётная запись заблокирована администратором' },
      ]);
    }

    await q('UPDATE accounts SET is_logged_in = true, updated_at = now() WHERE id = $1', [account.id]);

    res.json({
      data: {
        id: account.id,
        email: account.email,
        displayName: account.display_name,
        role: account.role,
      },
    });
  });

  // 4. Восстановление пароля
  router.post('/auth/password-reset', rejectIfAuthenticated, async (req, res) => {
    const body = bodyOf(req);
    if (!isValidEmail(body.email)) fail('email', 'Некорректный формат email');
    if (!isStrongPassword(body.newPassword)) {
      fail('newPassword', 'Пароль должен быть от 8 до 128 символов и содержать букву и цифру');
    }
    const email = body.email.trim().toLowerCase();

    const account = await findAccountByEmail(q, email);
    if (!account) {
      throw new ApiError(404, 'ACCOUNT_NOT_FOUND', 'Учётная запись с таким email не найдена', [
        { field: 'email', message: 'Учётной записи с таким email нет' },
      ]);
    }
    if (!account.email_confirmed) {
      throw new ApiError(403, 'EMAIL_NOT_CONFIRMED', 'Email учётной записи не подтверждён', [
        { field: 'email', message: 'Email не подтверждён' },
      ]);
    }
    const hash = await bcrypt.hash(body.newPassword, 10);
    await q(
      'UPDATE accounts SET password_hash = $1, is_logged_in = false, updated_at = now() WHERE id = $2',
      [hash, account.id],
    );
    res.json({ data: { passwordChanged: true } });
  });

  // 6. Выход
  router.post('/auth/logout', requireAuth, async (req, res) => {
    await q('UPDATE accounts SET is_logged_in = false, updated_at = now() WHERE id = $1', [req.auth.id]);
    res.json({ data: { loggedOut: true } });
  });

  // 5. Своя учётная запись
  router.get('/account', requireAuth, async (req, res) => {
    res.json({
      data: {
        id: req.auth.id,
        email: req.auth.email,
        displayName: req.auth.display_name,
        role: req.auth.role,
        emailConfirmed: req.auth.email_confirmed,
        region: req.auth.region,
      },
    });
  });

  // 23. Личная статистика тренера
  router.get('/account/stats', requireAuth, async (req, res) => {
    const { ranking, types, effectiveness } = await computeLeaderboard(q);
    const pokemon = await listAccountPokemon(q, req.auth.id);
    const summary = trainerSummary(pokemon, types, effectiveness);
    const entry = ranking.find((r) => r.trainerId === req.auth.id);

    res.json({
      data: {
        pokemonCount: summary.pokemonCount,
        totalRating: summary.totalRating,
        coverageBonus: summary.bonus,
        position: entry ? entry.position : null,
      },
    });
  });

  /* ============================ СПРАВОЧНИКИ ============================ */

  // 7. Справочник стихий и таблица эффективности
  router.get('/types', async (req, res) => {
    const types = (await q('SELECT code, title, sort_order FROM types ORDER BY sort_order')).rows;
    const effectiveness = (await q(
      'SELECT attacker_code, defender_code, multiplier FROM type_effectiveness ORDER BY attacker_code, defender_code',
    )).rows;

    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      data: {
        types: types.map((t) => ({ code: t.code, title: t.title, sortOrder: Number(t.sort_order) })),
        effectiveness: effectiveness.map((e) => ({
          attackerCode: e.attacker_code,
          defenderCode: e.defender_code,
          multiplier: Number(e.multiplier),
        })),
        generation: 6,
      },
    });
  });

  /* ============================ ПУБЛИЧНЫЙ КАТАЛОГ ============================ */

  // 8. Список покемонов
  router.get('/pokemon', async (req, res) => {
    const { page, limit, offset } = parsePagination(req.query);
    const { types } = await getTypesData(q);

    const query = req.query;
    let typeFilter = null;
    if (query.type !== undefined && query.type !== '') {
      typeFilter = String(query.type);
      if (!types.some((t) => t.code === typeFilter)) {
        fail('type', `Неизвестная стихия: ${typeFilter}`);
      }
    }

    const minRaw = query.minLevel ?? query.levelFrom;
    const maxRaw = query.maxLevel ?? query.levelTo;
    let minLevel = null;
    let maxLevel = null;
    if (minRaw !== undefined && minRaw !== '') {
      minLevel = Number(minRaw);
      if (!Number.isInteger(minLevel) || minLevel < 1 || minLevel > 100) {
        fail('minLevel', 'Ожидается целое число от 1 до 100');
      }
    }
    if (maxRaw !== undefined && maxRaw !== '') {
      maxLevel = Number(maxRaw);
      if (!Number.isInteger(maxLevel) || maxLevel < 1 || maxLevel > 100) {
        fail('maxLevel', 'Ожидается целое число от 1 до 100');
      }
    }
    if (minLevel !== null && maxLevel !== null && minLevel > maxLevel) {
      fail('minLevel', 'Нижняя граница уровня не может быть больше верхней');
    }

    const regionFilter = query.region !== undefined && query.region !== ''
      ? String(query.region).toLowerCase()
      : null;
    const searchFilter = query.search !== undefined && query.search !== ''
      ? String(query.search).toLowerCase()
      : null;

    const all = (await q(`${POKEMON_SELECT} WHERE p.is_public = true ORDER BY p.id`))
      .rows.map(toPokemonRow);

    const filtered = all.filter((p) => {
      const pTypes = [p.type1, p.type2].filter(Boolean);
      if (typeFilter && !pTypes.includes(typeFilter)) return false;
      if (minLevel !== null && p.level < minLevel) return false;
      if (maxLevel !== null && p.level > maxLevel) return false;
      if (regionFilter && (p.region || '').toLowerCase() !== regionFilter) return false;
      if (searchFilter) {
        const haystack = [p.nickname || '', p.speciesTitle || '', p.species].join(' ').toLowerCase();
        if (!haystack.includes(searchFilter)) return false;
      }
      return true;
    });

    const pageItems = filtered.slice(offset, offset + limit).map((p) => ({
      id: p.id,
      nickname: p.nickname,
      species: p.species,
      level: p.level,
      status: p.status,
      rating: battleRating(p.level, p.health, p.stress),
    }));

    res.json({
      data: { items: pageItems, total: filtered.length, page },
    });
  });

  // 15. Список своих покемонов (объявлен до /pokemon/:id)
  router.get('/pokemon/my', requireAuth, async (req, res) => {
    const pokemon = await listAccountPokemon(q, req.auth.id);
    res.json({
      data: {
        items: pokemon.map((p) => ({
          id: p.id,
          nickname: p.nickname,
          species: p.species,
          level: p.level,
          health: p.health,
          stress: p.stress,
          status: p.status,
          rating: battleRating(p.level, p.health, p.stress),
        })),
        total: pokemon.length,
      },
    });
  });

  // 9. Один покемон (карточка)
  router.get('/pokemon/:id', async (req, res) => {
    const row = await findPokemonRow(q, req.params.id);
    if (!row || !row.isPublic) {
      throw new ApiError(404, 'POKEMON_NOT_FOUND', 'Карточка покемона не найдена', [
        { field: 'id', message: 'Карточки с таким id нет или она снята с публикации' },
      ]);
    }
    res.json({
      data: {
        id: row.id,
        nickname: row.nickname,
        species: row.species,
        types: [row.type1, row.type2].filter(Boolean),
        level: row.level,
        health: row.health,
        stress: row.stress,
        status: row.status,
        rating: battleRating(row.level, row.health, row.stress),
      },
    });
  });

  // 10. Боевой рейтинг покемона
  router.get('/pokemon/:id/rating', async (req, res) => {
    const row = await findPokemonRow(q, req.params.id);
    if (!row || !row.isPublic) {
      throw new ApiError(404, 'POKEMON_NOT_FOUND', 'Карточка покемона не найдена', [
        { field: 'id', message: 'Карточки с таким id нет' },
      ]);
    }
    res.json({
      data: {
        id: row.id,
        rating: battleRating(row.level, row.health, row.stress),
        tired: isTired(row.stress),
        factors: { level: row.level, health: row.health, stress: row.stress },
      },
    });
  });

  // 21. Статус покемона
  router.get('/pokemon/:id/status', requireAuth, async (req, res) => {
    const row = await findPokemonRow(q, req.params.id);
    if (!row) {
      throw new ApiError(404, 'POKEMON_NOT_FOUND', 'Карточка покемона не найдена', [
        { field: 'id', message: 'Карточки с таким id нет' },
      ]);
    }
    const statusTitle = await q('SELECT title FROM pokemon_statuses WHERE code = $1', [row.status]);
    res.json({
      data: {
        id: row.id,
        status: row.status,
        label: statusTitle.rows[0]?.title || row.status,
        canTrain: canTrain(row.health, row.stress),
      },
    });
  });

  // 11. Публичный профиль тренера
  router.get('/trainers/:id', async (req, res) => {
    const account = await findAccountById(q, req.params.id);
    if (!account) {
      throw new ApiError(404, 'ACCOUNT_NOT_FOUND', 'Тренер с таким id не найден', [
        { field: 'id', message: 'Учётной записи с таким id нет' },
      ]);
    }
    const { types, effectiveness } = await getTypesData(q);
    const pokemon = await listAccountPokemon(q, account.id);
    const summary = trainerSummary(pokemon, types, effectiveness);

    res.json({
      data: {
        id: account.id,
        displayName: account.display_name,
        region: account.region,
        pokemonCount: summary.pokemonCount,
        teamRating: summary.teamRating,
        contacts: req.auth ? { email: account.email } : null,
      },
    });
  });

  // 14. Покрытие стихий команды
  router.get('/trainers/:id/coverage', async (req, res) => {
    const account = await findAccountById(q, req.params.id);
    if (!account) {
      throw new ApiError(404, 'ACCOUNT_NOT_FOUND', 'Тренер с таким id не найден', [
        { field: 'id', message: 'Учётной записи с таким id нет' },
      ]);
    }
    const { types, effectiveness } = await getTypesData(q);
    const pokemon = await listAccountPokemon(q, account.id);
    const active = pokemon.filter((p) => !isTired(p.stress));
    const typeCodes = [...new Set(active.flatMap((p) => [p.type1, p.type2].filter(Boolean)))];
    const { covered, vulnerable, bonus } = coverageForTypes(typeCodes, types, effectiveness);

    res.json({ data: { covered, vulnerable, bonus } });
  });

  // 12. Лидерборд тренеров
  router.get('/leaderboard', async (req, res) => {
    const { page, limit, offset } = parsePagination(req.query);
    const { ranking, types } = await computeLeaderboard(q);

    const query = req.query;
    let typeFilter = null;
    if (query.type !== undefined && query.type !== '') {
      typeFilter = String(query.type);
      if (!types.some((t) => t.code === typeFilter)) {
        fail('type', `Неизвестная стихия: ${typeFilter}`);
      }
    }
    const regionFilter = query.region !== undefined && query.region !== ''
      ? String(query.region).toLowerCase()
      : null;

    const filtered = ranking.filter((r) => {
      if (regionFilter && (r.region || '').toLowerCase() !== regionFilter) return false;
      if (typeFilter && !r.teamTypes.has(typeFilter)) return false;
      return true;
    });

    const items = filtered.slice(offset, offset + limit).map((r) => ({
      position: r.position,
      trainerId: r.trainerId,
      displayName: r.displayName,
      rating: r.rating,
    }));

    res.json({ data: { items, total: filtered.length } });
  });

  // 22. Своя позиция в лидерборде
  router.get('/leaderboard/me', requireAuth, async (req, res) => {
    const { ranking, types, effectiveness } = await computeLeaderboard(q);
    const pokemon = await listAccountPokemon(q, req.auth.id);
    const summary = trainerSummary(pokemon, types, effectiveness);
    const entry = ranking.find((r) => r.trainerId === req.auth.id);

    res.json({
      data: {
        position: entry ? entry.position : null,
        rating: entry ? entry.rating : summary.teamRating,
        total: ranking.length,
      },
    });
  });

  // 13. Позиция тренера в лидерборде
  router.get('/leaderboard/:trainerId', async (req, res) => {
    const { ranking } = await computeLeaderboard(q);
    const entry = ranking.find((r) => r.trainerId === req.params.trainerId);
    if (!entry) {
      throw new ApiError(404, 'ACCOUNT_NOT_FOUND', 'Тренер вне рейтинга или не существует', [
        { field: 'trainerId', message: 'Тренер с таким id не найден в лидерборде' },
      ]);
    }
    res.json({
      data: {
        position: entry.position,
        trainerId: entry.trainerId,
        rating: entry.rating,
        total: ranking.length,
      },
    });
  });

  /* ============================ ПОКЕМОНЫ ПОЛЬЗОВАТЕЛЯ ============================ */

  // 16. Создание карточки покемона
  router.post('/pokemon', requireAuth, async (req, res) => {
    const body = bodyOf(req);
    if (typeof body.speciesCode !== 'string' || body.speciesCode.trim().length === 0) {
      fail('speciesCode', 'Укажите код вида из справочника species');
    }
    const speciesCode = body.speciesCode.trim();
    const level = validateIntInRange(body.level, 'level', 1, 100);
    let nickname = null;
    if (body.nickname !== undefined && body.nickname !== null) {
      nickname = validateNickname(body.nickname);
    }

    const created = await db.tx(async (tq) => {
      const species = await tq('SELECT code, title FROM species WHERE code = $1', [speciesCode]);
      if (species.rowCount === 0) {
        throw new ApiError(404, 'SPECIES_NOT_FOUND', 'Вид покемона не найден', [
          { field: 'speciesCode', message: `Вида с кодом ${speciesCode} нет в справочнике` },
        ]);
      }
      const result = await tq(
        `INSERT INTO pokemon (account_id, species_code, nickname, level, experience, health, stress, status_code, is_public)
         VALUES ($1, $2, $3, $4, 0, 100, 0, 'OK', true)
         RETURNING id, level, status_code`,
        [req.auth.id, speciesCode, nickname, level],
      );
      return result.rows[0];
    });

    res.status(201).json({
      data: { id: created.id, level: Number(created.level), status: created.status_code },
    });
  });

  // 17. Редактирование своей карточки
  router.patch('/pokemon/:id', requireAuth, async (req, res) => {
    const body = bodyOf(req);
    await db.tx(async (tq) => {
      const row = await findPokemonRow(tq, req.params.id);
      if (!row) {
        throw new ApiError(404, 'POKEMON_NOT_FOUND', 'Карточка покемона не найдена', [
          { field: 'id', message: 'Карточки с таким id нет' },
        ]);
      }
      if (row.accountId !== req.auth.id) {
        throw new ApiError(403, 'FORBIDDEN', 'Карточка принадлежит другому тренеру', [
          { field: 'id', message: 'Нельзя менять чужую карточку' },
        ]);
      }
      const nickname = validateNickname(body.nickname);
      await tq('UPDATE pokemon SET nickname = $1, updated_at = now() WHERE id = $2', [nickname, row.id]);
      res.json({ data: { id: row.id, nickname } });
    });
  });

  // 18. Удаление своей карточки
  router.delete('/pokemon/:id', requireAuth, async (req, res) => {
    await db.tx(async (tq) => {
      const row = await findPokemonRow(tq, req.params.id);
      if (!row) {
        throw new ApiError(404, 'POKEMON_NOT_FOUND', 'Карточка покемона не найдена', [
          { field: 'id', message: 'Карточки с таким id нет' },
        ]);
      }
      if (row.accountId !== req.auth.id) {
        throw new ApiError(403, 'FORBIDDEN', 'Карточка принадлежит другому тренеру', [
          { field: 'id', message: 'Нельзя удалить чужую карточку' },
        ]);
      }
      const today = await tq(
        `SELECT 1 FROM trainings
          WHERE pokemon_id = $1 AND created_at::date = CURRENT_DATE
          LIMIT 1`,
        [row.id],
      );
      if (today.rowCount > 0) {
        throw new ApiError(409, 'POKEMON_HAS_TRAINING_TODAY',
          'Карточку нельзя удалить: тренировка за текущие сутки уже была', [
            { field: 'id', message: 'У покемона есть тренировка за сегодня' },
          ]);
      }
      await tq('DELETE FROM pokemon WHERE id = $1', [row.id]);
      res.json({ data: { deleted: true } });
    });
  });

  // 19. Тренировка
  router.post('/pokemon/:id/train', requireAuth, async (req, res) => {
    const body = bodyOf(req);
    if (typeof body.intensity !== 'string' || body.intensity.trim().length === 0) {
      fail('intensity', 'Укажите интенсивность: LIGHT, MEDIUM или HARD');
    }
    const intensity = body.intensity.trim();

    const payload = await db.tx(async (tq) => {
      const presetRes = await tq(
        'SELECT code, experience, stress, health FROM training_intensities WHERE code = $1',
        [intensity],
      );
      if (presetRes.rowCount === 0) {
        fail('intensity', 'Неизвестная интенсивность: ожидается LIGHT, MEDIUM или HARD');
      }
      const preset = {
        experience: Number(presetRes.rows[0].experience),
        stress: Number(presetRes.rows[0].stress),
        health: Number(presetRes.rows[0].health),
      };

      const row = await findPokemonRow(tq, req.params.id);
      if (!row) {
        throw new ApiError(404, 'POKEMON_NOT_FOUND', 'Карточка покемона не найдена', [
          { field: 'id', message: 'Карточки с таким id нет' },
        ]);
      }
      if (row.accountId !== req.auth.id) {
        throw new ApiError(403, 'FORBIDDEN', 'Покемон принадлежит другому тренеру', [
          { field: 'id', message: 'Тренировать можно только своих покемонов' },
        ]);
      }
      if (!canTrain(row.health, row.stress)) {
        throw new ApiError(409, 'POKEMON_EXHAUSTED',
          'Покемон не может тренироваться: здоровье не выше 20 или стресс 80 и выше', [
            { field: 'health', message: `Здоровье: ${row.health} (нужно > 20)` },
            { field: 'stress', message: `Стресс: ${row.stress} (нужно < 80)` },
          ]);
      }

      const next = applyTraining(row, preset);

      await tq(
        `UPDATE pokemon
            SET level = $1, experience = $2, health = $3, stress = $4,
                status_code = $5, updated_at = now()
          WHERE id = $6`,
        [next.level, next.experience, next.health, next.stress, next.status, row.id],
      );
      await tq(
        `INSERT INTO trainings
           (pokemon_id, intensity_code, experience_gained, stress_gained, health_lost, level_after)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [row.id, intensity, preset.experience, preset.stress, preset.health, next.level],
      );

      return {
        id: row.id,
        level: next.level,
        experience: next.experience,
        health: next.health,
        stress: next.stress,
        status: next.status,
        rating: battleRating(next.level, next.health, next.stress),
      };
    });

    res.json({ data: payload });
  });

  // 20. Отдых покемона
  router.post('/pokemon/:id/rest', requireAuth, async (req, res) => {
    const payload = await db.tx(async (tq) => {
      const row = await findPokemonRow(tq, req.params.id);
      if (!row) {
        throw new ApiError(404, 'POKEMON_NOT_FOUND', 'Карточка покемона не найдена', [
          { field: 'id', message: 'Карточки с таким id нет' },
        ]);
      }
      if (row.accountId !== req.auth.id) {
        throw new ApiError(403, 'FORBIDDEN', 'Карточка принадлежит другому тренеру', [
          { field: 'id', message: 'Отдых доступен только владельцу покемона' },
        ]);
      }
      const cooling = await tq(
        `SELECT (last_rest_at IS NOT NULL AND last_rest_at > now() - interval '2 hours') AS cooling
           FROM pokemon WHERE id = $1`,
        [row.id],
      );
      if (cooling.rows[0].cooling) {
        throw new ApiError(409, 'REST_COOLDOWN', 'Отдых был менее двух часов назад', [
          { field: 'id', message: 'Повторный отдых доступен не чаще одного раза в два часа' },
        ]);
      }

      const next = applyRest(row);
      await tq(
        `UPDATE pokemon
            SET health = $1, stress = $2, status_code = $3,
                last_rest_at = now(), updated_at = now()
          WHERE id = $4`,
        [next.health, next.stress, next.status, row.id],
      );
      return { id: row.id, health: next.health, stress: next.stress, status: next.status };
    });

    res.json({ data: payload });
  });

  /* ============================ ОПЕРАТОР ============================ */

  // 24. Редактирование чужой карточки
  router.patch('/operator/pokemon/:id', requireAuth, requireRole('OPERATOR', 'ADMIN'), async (req, res) => {
    const body = bodyOf(req);
    const sets = [];
    const params = [];
    let idx = 1;

    const add = (field, value) => {
      sets.push(`${field} = $${idx}`);
      params.push(value);
      idx += 1;
    };

    if (body.level !== undefined) add('level', validateIntInRange(body.level, 'level', 1, 100));
    if (body.health !== undefined) add('health', validateIntInRange(body.health, 'health', 0, 100));
    if (body.stress !== undefined) add('stress', validateIntInRange(body.stress, 'stress', 0, 100));

    if (sets.length === 0) {
      fail('body', 'Передайте хотя бы одно поле: level, health или stress');
    }

    const result = await db.tx(async (tq) => {
      const row = await findPokemonRow(tq, req.params.id);
      if (!row) {
        throw new ApiError(404, 'POKEMON_NOT_FOUND', 'Карточка покемона не найдена', [
          { field: 'id', message: 'Карточки с таким id нет' },
        ]);
      }
      const nextLevel = body.level !== undefined ? body.level : row.level;
      const nextHealth = body.health !== undefined ? body.health : row.health;
      const nextStress = body.stress !== undefined ? body.stress : row.stress;
      const status = deriveStatus(nextHealth, nextStress);
      sets.push(`status_code = $${idx}`);
      params.push(status);
      idx += 1;
      sets.push('updated_at = now()');
      params.push(row.id);

      const updated = await tq(
        `UPDATE pokemon SET ${sets.join(', ')} WHERE id = $${idx} RETURNING id, level`,
        params,
      );
      await audit(tq, req.auth.id, 'POKEMON_EDIT', 'pokemon', row.id, {
        level: nextLevel, health: nextHealth, stress: nextStress, status,
      });
      return updated.rows[0];
    });

    res.json({ data: { id: result.id, level: Number(result.level) } });
  });

  // 25. Снятие карточки с публикации
  router.post('/operator/pokemon/:id/unpublish', requireAuth, requireRole('OPERATOR', 'ADMIN'), async (req, res) => {
    const row = await db.tx(async (tq) => {
      const pokemon = await findPokemonRow(tq, req.params.id);
      if (!pokemon) {
        throw new ApiError(404, 'POKEMON_NOT_FOUND', 'Карточка покемона не найдена', [
          { field: 'id', message: 'Карточки с таким id нет' },
        ]);
      }
      await tq('UPDATE pokemon SET is_public = false, updated_at = now() WHERE id = $1', [pokemon.id]);
      await audit(tq, req.auth.id, 'POKEMON_UNPUBLISH', 'pokemon', pokemon.id, {});
      return pokemon;
    });
    res.json({ data: { id: row.id, isPublic: false } });
  });

  // 26. Редактирование публичных данных тренера
  router.patch('/operator/trainers/:id', requireAuth, requireRole('OPERATOR', 'ADMIN'), async (req, res) => {
    const body = bodyOf(req);
    const fields = [];
    const params = [];
    let idx = 1;

    if (body.displayName !== undefined) {
      fields.push(`display_name = $${idx}`);
      params.push(validateDisplayName(body.displayName));
      idx += 1;
    }
    if (body.region !== undefined) {
      if (typeof body.region !== 'string' || body.region.trim().length === 0 || body.region.trim().length > 100) {
        fail('region', 'Регион должен быть строкой от 1 до 100 символов');
      }
      fields.push(`region = $${idx}`);
      params.push(body.region.trim());
      idx += 1;
    }
    if (fields.length === 0) fail('body', 'Передайте хотя бы одно поле: displayName или region');

    const updated = await db.tx(async (tq) => {
      const account = await findAccountById(tq, req.params.id);
      if (!account) {
        throw new ApiError(404, 'ACCOUNT_NOT_FOUND', 'Тренер с таким id не найден', [
          { field: 'id', message: 'Учётной записи с таким id нет' },
        ]);
      }
      fields.push('updated_at = now()');
      params.push(account.id);
      const result = await tq(
        `UPDATE accounts SET ${fields.join(', ')} WHERE id = $${idx}
         RETURNING id, display_name, region`,
        params,
      );
      await audit(tq, req.auth.id, 'TRAINER_EDIT', 'account', account.id, body);
      return result.rows[0];
    });

    res.json({
      data: { id: updated.id, displayName: updated.display_name, region: updated.region },
    });
  });

  /* ============================ АДМИНИСТРАТОР ============================ */

  // 27. Список всех тренеров с контактами
  router.get('/admin/trainers', requireAuth, requireRole('ADMIN'), async (req, res) => {
    const { limit, offset } = parsePagination(req.query);
    const total = await q('SELECT count(*)::int AS total FROM accounts');
    const rows = await q(
      `SELECT id, email, display_name, role, region
         FROM accounts
        ORDER BY created_at, id
        LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    res.json({
      data: {
        items: rows.rows.map((a) => ({
          id: a.id,
          email: a.email,
          displayName: a.display_name,
          role: a.role,
          region: a.region,
        })),
        total: total.rows[0].total,
      },
    });
  });

  // 28. Создание учётной записи Оператора
  router.post('/admin/operators', requireAuth, requireRole('ADMIN'), async (req, res) => {
    const body = bodyOf(req);
    if (!isValidEmail(body.email)) fail('email', 'Некорректный формат email');
    if (!isStrongPassword(body.password)) {
      fail('password', 'Пароль должен быть от 8 до 128 символов и содержать букву и цифру');
    }
    const displayName = validateDisplayName(body.displayName);
    const email = body.email.trim().toLowerCase();

    const created = await db.tx(async (tq) => {
      const existing = await findAccountByEmail(tq, email);
      if (existing) {
        throw new ApiError(409, 'EMAIL_ALREADY_EXISTS', 'Email уже зарегистрирован в системе', [
          { field: 'email', message: 'Указанный email уже занят' },
        ]);
      }
      const hash = await bcrypt.hash(body.password, 10);
      const result = await tq(
        `INSERT INTO accounts (email, password_hash, display_name, role, email_confirmed, is_logged_in, is_blocked)
         VALUES ($1, $2, $3, 'OPERATOR', false, false, false)
         RETURNING id, email, role`,
        [email, hash, displayName],
      );
      await audit(tq, req.auth.id, 'OPERATOR_CREATE', 'account', result.rows[0].id, { email });
      return result.rows[0];
    });

    res.status(201).json({ data: { id: created.id, email: created.email, role: created.role } });
  });

  // 29. Редактирование учётной записи Оператора
  router.patch('/admin/operators/:id', requireAuth, requireRole('ADMIN'), async (req, res) => {
    const body = bodyOf(req);
    const fields = [];
    const params = [];
    let idx = 1;

    if (body.displayName !== undefined) {
      fields.push(`display_name = $${idx}`);
      params.push(validateDisplayName(body.displayName));
      idx += 1;
    }
    if (body.role !== undefined) {
      if (body.role !== 'OPERATOR' && body.role !== 'ADMIN') {
        fail('role', 'Роль должна быть OPERATOR или ADMIN');
      }
      fields.push(`role = $${idx}`);
      params.push(body.role);
      idx += 1;
    }
    if (body.isBlocked !== undefined) {
      if (typeof body.isBlocked !== 'boolean') fail('isBlocked', 'Поле isBlocked должно быть boolean');
      fields.push(`is_blocked = $${idx}`);
      params.push(body.isBlocked);
      idx += 1;
      if (body.isBlocked) fields.push('is_logged_in = false');
    }
    if (fields.length === 0) fail('body', 'Передайте хотя бы одно поле: displayName, role или isBlocked');

    const updated = await db.tx(async (tq) => {
      const account = await findAccountById(tq, req.params.id);
      if (!account || !['OPERATOR', 'ADMIN'].includes(account.role)) {
        throw new ApiError(404, 'ACCOUNT_NOT_FOUND', 'Оператор с таким id не найден', [
          { field: 'id', message: 'Учётной записи Оператора с таким id нет' },
        ]);
      }
      fields.push('updated_at = now()');
      params.push(account.id);
      const result = await tq(
        `UPDATE accounts SET ${fields.join(', ')} WHERE id = $${idx}
         RETURNING id, role, is_blocked`,
        params,
      );
      await audit(tq, req.auth.id, 'OPERATOR_EDIT', 'account', account.id, body);
      return result.rows[0];
    });

    res.json({
      data: { id: updated.id, role: updated.role, isBlocked: updated.is_blocked },
    });
  });

  // 30. Блокировка учётной записи
  router.post('/admin/accounts/:id/block', requireAuth, requireRole('ADMIN'), async (req, res) => {
    const body = bodyOf(req);
    if (typeof body.blocked !== 'boolean') fail('blocked', 'Поле blocked обязательно и должно быть boolean');

    const updated = await db.tx(async (tq) => {
      const account = await findAccountById(tq, req.params.id);
      if (!account) {
        throw new ApiError(404, 'ACCOUNT_NOT_FOUND', 'Учётная запись не найдена', [
          { field: 'id', message: 'Учётки с таким id нет' },
        ]);
      }
      const result = await tq(
        `UPDATE accounts
            SET is_blocked = $1,
                is_logged_in = CASE WHEN $1 THEN false ELSE is_logged_in END,
                updated_at = now()
          WHERE id = $2
          RETURNING id, is_blocked`,
        [body.blocked, account.id],
      );
      await audit(tq, req.auth.id, body.blocked ? 'ACCOUNT_BLOCK' : 'ACCOUNT_UNBLOCK', 'account', account.id, {});
      return result.rows[0];
    });

    res.json({ data: { id: updated.id, isBlocked: updated.is_blocked } });
  });

  // 31. Удаление покемона или тренера
  router.delete('/admin/:entity/:id', requireAuth, requireRole('ADMIN'), async (req, res) => {
    const { entity, id } = req.params;
    if (entity !== 'pokemon' && entity !== 'trainer') {
      fail('entity', 'Допустимые значения entity: pokemon или trainer');
    }

    await db.tx(async (tq) => {
      if (entity === 'pokemon') {
        const row = await findPokemonRow(tq, id);
        if (!row) {
          throw new ApiError(404, 'POKEMON_NOT_FOUND', 'Покемон с таким id не найден', [
            { field: 'id', message: 'Карточки с таким id нет' },
          ]);
        }
        await tq('DELETE FROM pokemon WHERE id = $1', [row.id]);
        await audit(tq, req.auth.id, 'ADMIN_DELETE_POKEMON', 'pokemon', row.id, {});
      } else {
        const account = await findAccountById(tq, id);
        if (!account) {
          throw new ApiError(404, 'ACCOUNT_NOT_FOUND', 'Тренер с таким id не найден', [
            { field: 'id', message: 'Учётной записи с таким id нет' },
          ]);
        }
        await tq('DELETE FROM accounts WHERE id = $1', [account.id]);
        await audit(tq, req.auth.id, 'ADMIN_DELETE_TRAINER', 'account', account.id, {});
      }
    });

    res.json({ data: { deleted: true, entity } });
  });

  return router;
}
