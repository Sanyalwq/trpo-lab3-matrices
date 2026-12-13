import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';

import { createApp } from '../src/app.js';

const silentLogger = { log() {}, warn() {}, error() {} };

const disabledDb = {
  enabled: false,
  async ping() { return false; },
  async query() { throw new Error('БД отключена'); },
  async close() {},
};

const workingDb = {
  enabled: true,
  async ping() { return true; },
  async query(text) {
    if (text.includes('INSERT INTO matrix_operations')) {
      return { rows: [{ id: '0f4b1a2c-9d3e-4c5a-8b6f-1e2d3c4b5a60', created_at: new Date('2026-12-13T10:00:00Z') }] };
    }
    if (text.includes('FROM matrix_operations')) {
      return {
        rows: [{
          id: '0f4b1a2c-9d3e-4c5a-8b6f-1e2d3c4b5a60',
          aRows: 2,
          aCols: 2,
          bRows: 2,
          bCols: 2,
          sumComputed: true,
          productComputed: true,
          durationMs: 1,
          createdAt: '2026-12-13T10:00:00.000Z',
        }],
      };
    }
    throw new Error('Неожиданный запрос: ' + text);
  },
  async close() {},
};

async function startApp(db = disabledDb) {
  const app = createApp({ db, logger: silentLogger });
  const server = app.listen(0);
  await once(server, 'listening');
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}` };
}

async function postOperations(base, body, headers = {}) {
  return fetch(`${base}/api/v1/matrices/operations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

test('POST считает сумму и произведение квадратных матриц', async (t) => {
  const { server, base } = await startApp();
  t.after(() => server.close());

  const response = await postOperations(base, {
    a: [[1, 2], [3, 4]],
    b: [[5, 6], [7, 8]],
  });
  assert.equal(response.status, 200);

  const body = await response.json();
  assert.deepEqual(body.data.dimensions, { a: { rows: 2, cols: 2 }, b: { rows: 2, cols: 2 } });
  assert.deepEqual(body.data.sum.values, [[6, 8], [10, 12]]);
  assert.deepEqual(body.data.product.values, [[19, 22], [43, 50]]);
  assert.deepEqual(body.data.warnings, []);
  assert.equal(body.data.operationId, null);
});

test('POST возвращает null для суммы, если размеры различаются', async (t) => {
  const { server, base } = await startApp();
  t.after(() => server.close());

  const response = await postOperations(base, {
    a: [[1, 2, 3], [4, 5, 6]],
    b: [[7, 8], [9, 10], [11, 12]],
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.data.sum, null);
  assert.deepEqual(body.data.product.values, [[58, 64], [139, 154]]);
  assert.equal(body.data.warnings[0].code, 'SUM_DIMENSIONS_MISMATCH');
});

test('POST возвращает 422, если невыполнимы обе операции', async (t) => {
  const { server, base } = await startApp();
  t.after(() => server.close());

  const response = await postOperations(base, {
    a: [[1, 2, 3]],
    b: [[1, 2], [3, 4], [5, 6], [7, 8]],
  });
  const body = await response.json();

  assert.equal(response.status, 422);
  assert.equal(body.error.code, 'MATRIX_DIMENSIONS_MISMATCH');
});

test('POST без поля a возвращает 400', async (t) => {
  const { server, base } = await startApp();
  t.after(() => server.close());

  const response = await postOperations(base, { b: [[1]] });
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.equal(body.error.code, 'VALIDATION_ERROR');
  assert.equal(body.error.details[0].field, 'a');
});

test('POST с рваной матрицей возвращает 400 и указывает строку', async (t) => {
  const { server, base } = await startApp();
  t.after(() => server.close());

  const response = await postOperations(base, { a: [[1, 2], [3]], b: [[1, 2], [3, 4]] });
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.equal(body.error.details[0].field, 'a[1]');
});

test('POST с нечисловым элементом возвращает 400', async (t) => {
  const { server, base } = await startApp();
  t.after(() => server.close());

  const response = await postOperations(base, { a: [[1, '2']], b: [[1, 2]] });
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.equal(body.error.details[0].field, 'a[0][1]');
});

test('POST с битым JSON возвращает 400', async (t) => {
  const { server, base } = await startApp();
  t.after(() => server.close());

  const response = await postOperations(base, '{"a": [[1,');
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.equal(body.error.code, 'VALIDATION_ERROR');
});

test('POST без application/json возвращает 415', async (t) => {
  const { server, base } = await startApp();
  t.after(() => server.close());

  const response = await fetch(`${base}/api/v1/matrices/operations`, {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: '{"a": [[1]], "b": [[1]]}',
  });
  const body = await response.json();

  assert.equal(response.status, 415);
  assert.equal(body.error.code, 'UNSUPPORTED_MEDIA_TYPE');
});

test('POST сохраняет операцию в журнал, если БД доступна', async (t) => {
  const { server, base } = await startApp(workingDb);
  t.after(() => server.close());

  const response = await postOperations(base, { a: [[1]], b: [[2]] });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.data.operationId, '0f4b1a2c-9d3e-4c5a-8b6f-1e2d3c4b5a60');
  assert.deepEqual(body.data.sum.values, [[3]]);
});

test('GET журнала возвращает 503 без БД', async (t) => {
  const { server, base } = await startApp();
  t.after(() => server.close());

  const response = await fetch(`${base}/api/v1/matrices/operations`);
  const body = await response.json();

  assert.equal(response.status, 503);
  assert.equal(body.error.code, 'DATABASE_UNAVAILABLE');
});

test('GET журнала возвращает записи и проверяет limit', async (t) => {
  const { server, base } = await startApp(workingDb);
  t.after(() => server.close());

  const ok = await fetch(`${base}/api/v1/matrices/operations?limit=5`);
  const okBody = await ok.json();
  assert.equal(ok.status, 200);
  assert.equal(okBody.data.length, 1);
  assert.equal(okBody.data[0].sumComputed, true);

  const bad = await fetch(`${base}/api/v1/matrices/operations?limit=0`);
  const badBody = await bad.json();
  assert.equal(bad.status, 400);
  assert.equal(badBody.error.details[0].field, 'limit');
});

test('GET /api/v1/health сообщает состояние сервиса и БД', async (t) => {
  const { server, base } = await startApp(workingDb);
  t.after(() => server.close());

  const response = await fetch(`${base}/api/v1/health`);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.data.status, 'ok');
  assert.equal(body.data.database, 'up');
});

test('неизвестный маршрут возвращает 404', async (t) => {
  const { server, base } = await startApp();
  t.after(() => server.close());

  const response = await fetch(`${base}/api/v1/unknown`);
  const body = await response.json();

  assert.equal(response.status, 404);
  assert.equal(body.error.code, 'NOT_FOUND');
});
