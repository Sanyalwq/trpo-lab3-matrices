import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_DIMENSION,
  cleanNumber,
  computeMatrices,
  multiplyMatrices,
  parseMatrix,
  sumMatrices,
} from '../src/matrix.js';
import { ApiError } from '../src/errors.js';

const matrix = (rows) => parseMatrix(rows, 'a');

test('parseMatrix принимает прямоугольную матрицу и возвращает размеры', () => {
  const parsed = matrix([[1, 2, 3], [4, 5, 6]]);
  assert.equal(parsed.rows, 2);
  assert.equal(parsed.cols, 3);
});

test('parseMatrix отклоняет не-массив', () => {
  assert.throws(() => matrix('1,2,3'), (err) => err instanceof ApiError
    && err.status === 400
    && err.details[0].field === 'a');
});

test('parseMatrix отклоняет пустую матрицу', () => {
  assert.throws(() => matrix([]), (err) => /не может быть пустой/.test(err.details[0].message));
});

test('parseMatrix отклоняет рваную матрицу', () => {
  assert.throws(() => matrix([[1, 2], [3]]), (err) => {
    assert.equal(err.status, 400);
    assert.equal(err.details[0].field, 'a[1]');
    return true;
  });
});

test('parseMatrix отклоняет нечисловые элементы', () => {
  assert.throws(() => matrix([[1, '2']]), (err) => {
    assert.equal(err.details[0].field, 'a[0][1]');
    return true;
  });
});

test('parseMatrix отклоняет NaN и Infinity', () => {
  assert.throws(() => matrix([[1, Number.NaN]]), (err) => /конечным числом/.test(err.details[0].message));
  assert.throws(() => matrix([[1, Number.POSITIVE_INFINITY]]), (err) => /конечным числом/.test(err.details[0].message));
});

test('parseMatrix отклоняет матрицу больше 50×50', () => {
  const tooManyRows = Array.from({ length: MAX_DIMENSION + 1 }, () => [1]);
  assert.throws(() => matrix(tooManyRows), (err) => /не должно превышать 50/.test(err.details[0].message));
});

test('cleanNumber убирает шум двоичной арифметики', () => {
  assert.equal(cleanNumber(0.1 + 0.2), 0.3);
  assert.equal(cleanNumber(-0), 0);
  assert.equal(cleanNumber(5), 5);
});

test('sumMatrices складывает матрицы поэлементно', () => {
  const result = sumMatrices(matrix([[1, 2], [3, 4]]), matrix([[5, 6], [7, 8]]));
  assert.deepEqual(result.values, [[6, 8], [10, 12]]);
});

test('multiplyMatrices перемножает матрицы 2×3 и 3×2', () => {
  const result = multiplyMatrices(
    matrix([[1, 2, 3], [4, 5, 6]]),
    matrix([[7, 8], [9, 10], [11, 12]]),
  );
  assert.deepEqual(result.values, [[58, 64], [139, 154]]);
});

test('computeMatrices для квадратных матриц возвращает сумму и произведение', () => {
  const { sum, product, warnings } = computeMatrices(
    matrix([[1, 2], [3, 4]]),
    matrix([[5, 6], [7, 8]]),
  );
  assert.deepEqual(sum.values, [[6, 8], [10, 12]]);
  assert.deepEqual(product.values, [[19, 22], [43, 50]]);
  assert.deepEqual(warnings, []);
});

test('computeMatrices возвращает null для невыполнимой суммы', () => {
  const { sum, product, warnings } = computeMatrices(
    matrix([[1, 2, 3], [4, 5, 6]]),
    matrix([[7, 8], [9, 10], [11, 12]]),
  );
  assert.equal(sum, null);
  assert.deepEqual(product.values, [[58, 64], [139, 154]]);
  assert.equal(warnings[0].code, 'SUM_DIMENSIONS_MISMATCH');
});

test('computeMatrices возвращает null для невыполнимого произведения', () => {
  const { sum, product, warnings } = computeMatrices(
    matrix([[1, 2, 3]]),
    matrix([[4, 5, 6]]),
  );
  assert.deepEqual(sum.values, [[5, 7, 9]]);
  assert.equal(product, null);
  assert.equal(warnings[0].code, 'PRODUCT_DIMENSIONS_MISMATCH');
});

test('computeMatrices бросает 422, если невыполнимы обе операции', () => {
  assert.throws(
    () => computeMatrices(matrix([[1, 2, 3]]), matrix([[1, 2], [3, 4], [5, 6], [7, 8]])),
    (err) => {
      assert.equal(err.status, 422);
      assert.equal(err.code, 'MATRIX_DIMENSIONS_MISMATCH');
      assert.equal(err.details.length, 2);
      return true;
    },
  );
});
