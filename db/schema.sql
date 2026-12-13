-- Журнал выполненных операций над матрицами.
-- Применяется после создания базы данных:
--   createdb matrix_service
--   psql -d matrix_service -f db/schema.sql

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS matrix_operations (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    matrix_a_rows    smallint NOT NULL CHECK (matrix_a_rows BETWEEN 1 AND 50),
    matrix_a_cols    smallint NOT NULL CHECK (matrix_a_cols BETWEEN 1 AND 50),
    matrix_b_rows    smallint NOT NULL CHECK (matrix_b_rows BETWEEN 1 AND 50),
    matrix_b_cols    smallint NOT NULL CHECK (matrix_b_cols BETWEEN 1 AND 50),
    sum_computed     boolean  NOT NULL,
    product_computed boolean  NOT NULL,
    duration_ms      real     NOT NULL CHECK (duration_ms >= 0),
    created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS matrix_operations_created_at_idx
    ON matrix_operations (created_at DESC);

COMMENT ON TABLE matrix_operations IS 'Журнал запросов к POST /api/v1/matrices/operations';
