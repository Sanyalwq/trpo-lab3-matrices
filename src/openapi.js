/**
 * OpenAPI-описание сервиса. Используется Swagger UI (/docs) и файлом /openapi.json.
 */
export const openapi = {
  openapi: '3.0.3',
  info: {
    title: 'Матричный сервис — ЛР3, вариант 6',
    version: '1.0.0',
    description:
      'Принимает две прямоугольные матрицы и возвращает их сумму (если размеры совпадают) ' +
      'и произведение (если число столбцов первой матрицы равно числу строк второй).',
  },
  servers: [{ url: '/' }],
  tags: [
    { name: 'Матрицы', description: 'Операции над двумя матрицами' },
    { name: 'Служебные', description: 'Проверка состояния сервиса' },
  ],
  paths: {
    '/api/v1/matrices/operations': {
      post: {
        tags: ['Матрицы'],
        summary: 'Сумма и произведение двух матриц',
        description:
          'Сумма вычисляется при одинаковых размерах матриц, произведение — при равенстве ' +
          'числа столбцов матрицы A числу строк матрицы B. Если операция невыполнима, ' +
          'соответствующее поле ответа равно null, а причина указана в warnings.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/MatrixPairRequest' },
              example: {
                a: [
                  [1, 2, 3],
                  [4, 5, 6],
                ],
                b: [
                  [7, 8],
                  [9, 10],
                  [11, 12],
                ],
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Расчёт выполнен',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/OperationResult' },
              },
            },
          },
          400: { $ref: '#/components/responses/ValidationError' },
          415: { $ref: '#/components/responses/UnsupportedMediaType' },
          422: {
            description: 'Размеры матриц не позволяют вычислить ни сумму, ни произведение',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/Error' } },
            },
          },
          500: { $ref: '#/components/responses/InternalError' },
        },
      },
      get: {
        tags: ['Матрицы'],
        summary: 'Журнал последних операций',
        parameters: [
          {
            name: 'limit',
            in: 'query',
            required: false,
            schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
            description: 'Сколько последних записей вернуть',
          },
        ],
        responses: {
          200: {
            description: 'Список операций',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    data: {
                      type: 'array',
                      items: { $ref: '#/components/schemas/OperationLogEntry' },
                    },
                  },
                },
              },
            },
          },
          400: { $ref: '#/components/responses/ValidationError' },
          503: {
            description: 'База данных недоступна',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/Error' } },
            },
          },
        },
      },
    },
    '/api/v1/health': {
      get: {
        tags: ['Служебные'],
        summary: 'Состояние сервиса',
        responses: {
          200: {
            description: 'Сервис работает',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    data: {
                      type: 'object',
                      properties: {
                        status: { type: 'string', example: 'ok' },
                        uptimeSeconds: { type: 'number', example: 42.5 },
                        database: {
                          type: 'string',
                          enum: ['up', 'down', 'disabled'],
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      MatrixPairRequest: {
        type: 'object',
        required: ['a', 'b'],
        properties: {
          a: { $ref: '#/components/schemas/Matrix' },
          b: { $ref: '#/components/schemas/Matrix' },
        },
      },
      Matrix: {
        type: 'array',
        description: 'Прямоугольная матрица: массив строк одинаковой длины (1…50 × 1…50)',
        minItems: 1,
        maxItems: 50,
        items: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          items: { type: 'number' },
        },
        example: [
          [1, 2, 3],
          [4, 5, 6],
        ],
      },
      MatrixResult: {
        type: 'object',
        properties: {
          rows: { type: 'integer', example: 2 },
          cols: { type: 'integer', example: 2 },
          values: {
            type: 'array',
            items: { type: 'array', items: { type: 'number' } },
          },
        },
      },
      OperationResult: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              dimensions: {
                type: 'object',
                properties: {
                  a: {
                    type: 'object',
                    properties: { rows: { type: 'integer' }, cols: { type: 'integer' } },
                  },
                  b: {
                    type: 'object',
                    properties: { rows: { type: 'integer' }, cols: { type: 'integer' } },
                  },
                },
              },
              sum: {
                allOf: [{ $ref: '#/components/schemas/MatrixResult' }],
                nullable: true,
                description: 'null, если размеры матриц различаются',
              },
              product: {
                allOf: [{ $ref: '#/components/schemas/MatrixResult' }],
                nullable: true,
                description: 'null, если A.cols ≠ B.rows',
              },
              warnings: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    code: { type: 'string', example: 'SUM_DIMENSIONS_MISMATCH' },
                    message: { type: 'string' },
                  },
                },
              },
              operationId: {
                type: 'string',
                format: 'uuid',
                nullable: true,
                description: 'Идентификатор записи журнала (null, если БД отключена)',
              },
              durationMs: { type: 'number', example: 0.42 },
            },
          },
        },
      },
      OperationLogEntry: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          aRows: { type: 'integer' },
          aCols: { type: 'integer' },
          bRows: { type: 'integer' },
          bCols: { type: 'integer' },
          sumComputed: { type: 'boolean' },
          productComputed: { type: 'boolean' },
          durationMs: { type: 'integer' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      Error: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string', example: 'VALIDATION_ERROR' },
              message: { type: 'string' },
              details: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    field: { type: 'string' },
                    message: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
    },
    responses: {
      ValidationError: {
        description: 'Ошибка валидации входных данных',
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/Error' } },
        },
      },
      UnsupportedMediaType: {
        description: 'Content-Type отличается от application/json',
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/Error' } },
        },
      },
      InternalError: {
        description: 'Внутренняя ошибка сервера',
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/Error' } },
        },
      },
    },
  },
};
