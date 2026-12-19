import { ApiError } from '../errors.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

/**
 * Загружает сессию из заголовка X-User-Id.
 * Активной считается только учётная запись с is_logged_in = true и is_blocked = false.
 */
export function authenticate(db) {
  return async (req, res, next) => {
    req.auth = null;
    const raw = req.header('x-user-id');
    if (!raw) return next();

    const id = String(raw).trim();
    if (!isUuid(id) || !db.enabled) return next();

    try {
      const result = await db.query(
        `SELECT id, email, display_name, role, email_confirmed, is_blocked, is_logged_in, region
           FROM accounts
          WHERE id = $1`,
        [id],
      );
      const account = result.rows[0];
      if (account && account.is_logged_in && !account.is_blocked) {
        req.auth = account;
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

/** 401 UNAUTHORIZED: защищённый метод вызван без активной сессии. */
export function requireAuth(req, res, next) {
  if (req.auth) return next();
  return next(
    new ApiError(401, 'UNAUTHORIZED', 'Нет заголовка X-User-Id или вход не выполнен', [
      { field: 'X-User-Id', message: 'Требуется идентификатор учётной записи с is_logged_in = true' },
    ]),
  );
}

/** 403 ALREADY_AUTHENTICATED: auth-метод вызван с заголовком уже вошедшей учётки. */
export function rejectIfAuthenticated(req, res, next) {
  if (!req.auth) return next();
  return next(
    new ApiError(403, 'ALREADY_AUTHENTICATED', 'Заголовок X-User-Id уже содержит вошедшую учётную запись', [
      { field: 'X-User-Id', message: 'Сначала выполните выход из текущей учётной записи' },
    ]),
  );
}

/**
 * Middleware №1 из требования ЛР4 — 403 FORBIDDEN.
 * Пропускает только роли из списка; для остальных возвращает 403 FORBIDDEN.
 * Всегда используется после requireAuth.
 */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.auth) {
      return next(
        new ApiError(401, 'UNAUTHORIZED', 'Нет заголовка X-User-Id или вход не выполнен', []),
      );
    }
    if (!roles.includes(req.auth.role)) {
      return next(
        new ApiError(403, 'FORBIDDEN', 'Недостаточно прав доступа', [
          {
            field: 'role',
            message: `Операция доступна ролям: ${roles.join(', ')}; текущая роль — ${req.auth.role}`,
          },
        ]),
      );
    }
    return next();
  };
}

/**
 * Middleware №2 из требования ЛР4 — 429 TOO MANY REQUESTS.
 * Ручная реализация rate limiting: скользящее окно в памяти по IP клиента.
 * Настройки: RATE_LIMIT_WINDOW_MS (по умолчанию 60000), RATE_LIMIT_MAX (по умолчанию 100).
 */
export function rateLimit(options = {}) {
  const windowMs = Number(options.windowMs ?? process.env.RATE_LIMIT_WINDOW_MS ?? 60000);
  const max = Number(options.max ?? process.env.RATE_LIMIT_MAX ?? 100);
  const hits = new Map();
  let lastCleanup = Date.now();

  return (req, res, next) => {
    const now = Date.now();
    if (now - lastCleanup > windowMs) {
      for (const [key, timestamps] of hits) {
        const fresh = timestamps.filter((t) => now - t < windowMs);
        if (fresh.length === 0) hits.delete(key);
        else hits.set(key, fresh);
      }
      lastCleanup = now;
    }

    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    const timestamps = (hits.get(key) || []).filter((t) => now - t < windowMs);
    timestamps.push(now);
    hits.set(key, timestamps);

    const remaining = Math.max(0, max - timestamps.length);
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (timestamps.length > max) {
      const oldest = timestamps[0];
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return next(
        new ApiError(429, 'TOO_MANY_REQUESTS', 'Превышен лимит частоты запросов', [
          {
            field: 'limit',
            message: `Не более ${max} запросов за ${windowMs} мс; повторите через ${retryAfterSec} с`,
          },
        ]),
      );
    }
    return next();
  };
}
