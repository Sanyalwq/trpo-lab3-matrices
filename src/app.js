import fs from 'node:fs';
import express from 'express';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yaml';

import { ApiError } from './errors.js';
import { computeMatrices, parseMatrix } from './matrix.js';
import { listOperations, logOperation } from './db.js';
import { createPokeArenaRouter } from './pokearena/routes.js';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const openapiPath = new URL('../openapi.yaml', import.meta.url);
const openapiDocument = YAML.parse(fs.readFileSync(openapiPath, 'utf8'));

function parseLimit(raw) {
  if (raw === undefined) return DEFAULT_LIMIT;
  const limit = Number(raw);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw ApiError.validation([
      { field: 'limit', message: `Ожидается целое число от 1 до ${MAX_LIMIT}` },
    ]);
  }
  return limit;
}

function requireJson(req, res, next) {
  if (req.is('application/json')) return next();
  next(
    new ApiError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Ожидается заголовок Content-Type: application/json',
      [{ field: 'Content-Type', message: `Получено: ${req.headers['content-type'] ?? 'заголовок отсутствует'}` }],
    ),
  );
}

/**
 * Создаёт экземпляр Express-приложения.
 * Включает:
 *  - PokéArena API (лабораторные работы №4–5, 31 endpoint);
 *  - сервис из ЛР3 (вариант 6: сумма и произведение матриц) — сохранён в том же проекте;
 *  - Swagger UI по openapi.yaml.
 */
export function createApp({ db, logger = console }) {
  const app = express();
  const startedAt = Date.now();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapiDocument, {
    customSiteTitle: 'PokéArena API — ЛР4',
    swaggerOptions: { displayRequestDuration: true },
  }));
  app.get('/openapi.json', (req, res) => res.json(openapiDocument));
  app.get('/openapi.yaml', (req, res) => {
    res.type('application/yaml').send(fs.readFileSync(openapiPath, 'utf8'));
  });
  app.get('/', (req, res) => res.redirect('/docs'));

  app.get('/api/v1/health', async (req, res, next) => {
    try {
      let database = 'disabled';
      if (db.enabled) {
        database = (await db.ping()) ? 'up' : 'down';
      }
      res.json({
        data: {
          status: 'ok',
          uptimeSeconds: Number(((Date.now() - startedAt) / 1000).toFixed(1)),
          database,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  /* ---------- ЛР3: сервис суммы и произведения матриц (сохранён) ---------- */

  app.post('/api/v1/matrices/operations', requireJson, async (req, res, next) => {
    try {
      const started = performance.now();
      const body = req.body ?? {};
      const a = parseMatrix(body.a, 'a');
      const b = parseMatrix(body.b, 'b');
      const { sum, product, warnings } = computeMatrices(a, b);
      const durationMs = Number((performance.now() - started).toFixed(3));

      const operationId = await logOperation(db, { a, b, sum, product, durationMs }, logger);

      logger.log(
        `[matrix] A ${a.rows}×${a.cols}, B ${b.rows}×${b.cols}; ` +
        `сумма: ${sum ? 'вычислена' : 'нет'}, произведение: ${product ? 'вычислено' : 'нет'}; ` +
        `${durationMs} мс`,
      );

      res.json({
        data: {
          dimensions: {
            a: { rows: a.rows, cols: a.cols },
            b: { rows: b.rows, cols: b.cols },
          },
          sum,
          product,
          warnings,
          operationId,
          durationMs,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/v1/matrices/operations', async (req, res, next) => {
    try {
      if (!db.enabled) {
        throw new ApiError(
          503,
          'DATABASE_UNAVAILABLE',
          'Журнал операций недоступен: база данных не сконфигурирована',
        );
      }
      const limit = parseLimit(req.query.limit);
      const rows = await listOperations(db, limit);
      res.json({ data: rows });
    } catch (err) {
      next(err);
    }
  });

  /* ---------- PokéArena API (ЛР4–ЛР5) ---------- */

  app.use('/api/v1', createPokeArenaRouter({ db }));

  app.use((req, res, next) => {
    next(new ApiError(404, 'NOT_FOUND', `Маршрут ${req.method} ${req.path} не найден`));
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (res.headersSent) return;

    if (err instanceof ApiError) {
      res.status(err.status).json({
        error: { code: err.code, message: err.message, details: err.details },
      });
      return;
    }

    if (err.type === 'entity.parse.failed') {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Тело запроса не является корректным JSON',
          details: [],
        },
      });
      return;
    }

    if (err.type === 'entity.too.large') {
      res.status(413).json({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Размер тела запроса превышает 1 МБ',
          details: [],
        },
      });
      return;
    }

    logger.error('[api] необработанная ошибка:', err);
    res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Внутренняя ошибка сервера',
        details: [],
      },
    });
  });

  return app;
}
