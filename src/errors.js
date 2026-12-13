/**
 * Единый формат ошибок API.
 *
 * {
 *   "error": {
 *     "code": "VALIDATION_ERROR",
 *     "message": "Переданные данные не прошли проверку",
 *     "details": [{ "field": "a", "message": "..." }]
 *   }
 * }
 */
export class ApiError extends Error {
  constructor(status, code, message, details = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  static validation(details, message = 'Переданные данные не прошли проверку') {
    return new ApiError(400, 'VALIDATION_ERROR', message, details);
  }
}
