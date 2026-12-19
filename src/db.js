import pg from 'pg';

const { Pool } = pg;

/**
 * Подключение к PostgreSQL.
 *
 * Если строка подключения не задана, сервер работает в режиме без БД:
 * старый сервис ЛР3 (матрицы) продолжает считать, а PokéArena отвечает 503.
 */
export function createDatabase({ connectionString, logger = console } = {}) {
  if (!connectionString) {
    const err = new Error('База данных не сконфигурирована');
    err.code = 'DATABASE_UNAVAILABLE';

    return {
      enabled: false,
      async ping() {
        return false;
      },
      async query() {
        throw err;
      },
      async tx() {
        throw err;
      },
      async close() {},
    };
  }

  const needsSsl = process.env.DATABASE_SSL === 'true' || /sslmode=require/i.test(connectionString);

  const pool = new Pool({
    connectionString,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    max: 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
  });

  pool.on('error', (err) => {
    logger.error('[db] ошибка пула соединений:', err.message);
  });

  return {
    enabled: true,
    async ping() {
      try {
        await pool.query('SELECT 1');
        return true;
      } catch {
        return false;
      }
    },
    query(text, params) {
      return pool.query(text, params);
    },
    /**
     * Транзакция на одном соединении: fn получает функцию query(text, params).
     */
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn((text, params) => client.query(text, params));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // соединение уже сломано — исходная ошибка важнее
        }
        throw error;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}

/**
 * Журнал операций старого сервиса ЛР3 (матрицы).
 * Ошибка БД не должна ломать расчёт, поэтому она только логируется.
 */
export async function logOperation(db, operation, logger = console) {
  if (!db.enabled) return null;

  try {
    const result = await db.query(
      `INSERT INTO matrix_operations
         (matrix_a_rows, matrix_a_cols, matrix_b_rows, matrix_b_cols,
          sum_computed, product_computed, duration_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, created_at`,
      [
        operation.a.rows,
        operation.a.cols,
        operation.b.rows,
        operation.b.cols,
        operation.sum !== null,
        operation.product !== null,
        operation.durationMs,
      ],
    );
    return result.rows[0].id;
  } catch (err) {
    logger.warn('[db] не удалось записать операцию в журнал:', err.message);
    return null;
  }
}

export async function listOperations(db, limit) {
  const result = await db.query(
    `SELECT id,
            matrix_a_rows  AS "aRows",
            matrix_a_cols  AS "aCols",
            matrix_b_rows  AS "bRows",
            matrix_b_cols  AS "bCols",
            sum_computed   AS "sumComputed",
            product_computed AS "productComputed",
            duration_ms    AS "durationMs",
            created_at     AS "createdAt"
       FROM matrix_operations
      ORDER BY created_at DESC
      LIMIT $1`,
    [limit],
  );
  return result.rows;
}
