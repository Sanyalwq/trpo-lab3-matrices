import { ApiError } from './errors.js';

/** Максимальная сторона матрицы (защита от перегрузки сервера). */
export const MAX_DIMENSION = 50;
/** Максимальное количество элементов в одной матрице. */
export const MAX_CELLS = 2500;

const MAX_REPORTED_CELL_ERRORS = 5;

/**
 * Приводит шум двоичной арифметики к аккуратному числу:
 * 0.30000000000000004 -> 0.3, при этом целые числа остаются целыми.
 */
export function cleanNumber(value) {
  if (!Number.isFinite(value)) return value;
  if (Number.isInteger(value)) return value === 0 ? 0 : value;
  return Number(value.toFixed(10));
}

/**
 * Проверяет, что значение является прямоугольной матрицей чисел,
 * и возвращает её размеры.
 *
 * @param {unknown} value исходное значение из тела запроса
 * @param {string} field имя поля для сообщения об ошибке
 * @returns {{ rows: number, cols: number, values: number[][] }}
 */
export function parseMatrix(value, field) {
  const details = [];

  const fail = (message) => {
    throw ApiError.validation([{ field, message }]);
  };

  if (value === undefined || value === null) {
    fail('Поле обязательно: передайте массив строк с числами');
  }
  if (!Array.isArray(value)) {
    fail('Ожидается массив строк (matrix), получен ' + typeof value);
  }
  if (value.length === 0) {
    fail('Матрица не может быть пустой');
  }
  if (value.length > MAX_DIMENSION) {
    fail(`Количество строк не должно превышать ${MAX_DIMENSION}`);
  }

  const cols = Array.isArray(value[0]) ? value[0].length : -1;
  if (cols <= 0) {
    fail('Каждая строка матрицы должна быть непустым массивом чисел');
  }
  if (cols > MAX_DIMENSION) {
    fail(`Количество столбцов не должно превышать ${MAX_DIMENSION}`);
  }
  if (value.length * cols > MAX_CELLS) {
    fail(`Количество элементов матрицы не должно превышать ${MAX_CELLS}`);
  }

  for (let i = 0; i < value.length; i += 1) {
    const row = value[i];
    if (!Array.isArray(row)) {
      details.push({ field: `${field}[${i}]`, message: 'Строка должна быть массивом чисел' });
      continue;
    }
    if (row.length !== cols) {
      details.push({
        field: `${field}[${i}]`,
        message: `Все строки должны быть одной длины: ожидалось ${cols}, получено ${row.length}`,
      });
      continue;
    }
    for (let j = 0; j < row.length; j += 1) {
      const cell = row[j];
      if (typeof cell !== 'number' || !Number.isFinite(cell)) {
        if (details.length < MAX_REPORTED_CELL_ERRORS) {
          details.push({
            field: `${field}[${i}][${j}]`,
            message: 'Элемент матрицы должен быть конечным числом',
          });
        }
      }
    }
  }

  if (details.length > 0) {
    throw ApiError.validation(details);
  }

  return { rows: value.length, cols, values: value };
}

export function sumMatrices(a, b) {
  const values = a.values.map((row, i) => row.map((cell, j) => cleanNumber(cell + b.values[i][j])));
  return { rows: a.rows, cols: a.cols, values };
}

export function multiplyMatrices(a, b) {
  const values = [];
  for (let i = 0; i < a.rows; i += 1) {
    const row = new Array(b.cols);
    for (let j = 0; j < b.cols; j += 1) {
      let acc = 0;
      for (let k = 0; k < a.cols; k += 1) {
        acc += a.values[i][k] * b.values[k][j];
      }
      row[j] = cleanNumber(acc);
    }
    values.push(row);
  }
  return { rows: a.rows, cols: b.cols, values };
}

/**
 * Считает сумму и произведение двух прямоугольных матриц.
 * Сумма возможна только при одинаковых размерах, произведение — при
 * равенстве числа столбцов первой матрицы числу строк второй.
 *
 * @returns {{ sum: object|null, product: object|null, warnings: object[] }}
 * @throws {ApiError} 422, если невыполнимы обе операции
 */
export function computeMatrices(a, b) {
  const warnings = [];
  let sum = null;
  let product = null;

  if (a.rows === b.rows && a.cols === b.cols) {
    sum = sumMatrices(a, b);
  } else {
    warnings.push({
      code: 'SUM_DIMENSIONS_MISMATCH',
      message: `Сумма не вычислена: размеры матриц различаются (${a.rows}×${a.cols} и ${b.rows}×${b.cols})`,
    });
  }

  if (a.cols === b.rows) {
    product = multiplyMatrices(a, b);
  } else {
    warnings.push({
      code: 'PRODUCT_DIMENSIONS_MISMATCH',
      message: `Произведение не вычислено: число столбцов первой матрицы (${a.cols}) не равно числу строк второй (${b.rows})`,
    });
  }

  if (!sum && !product) {
    throw new ApiError(
      422,
      'MATRIX_DIMENSIONS_MISMATCH',
      'Размеры матриц не позволяют вычислить ни сумму, ни произведение',
      warnings.map((w) => ({ field: 'matrices', message: w.message })),
    );
  }

  return { sum, product, warnings };
}
