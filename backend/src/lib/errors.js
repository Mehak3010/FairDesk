'use strict';

/** Domain error carrying one of the documented API error codes and an HTTP status. */
class AppError extends Error {
  constructor(code, statusCode, message) {
    super(message || code);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

const badRequest = (message = 'Invalid request') => new AppError('INVALID_INPUT', 400, message);
const notFound = (message = 'Resource not found') => new AppError('NOT_FOUND', 404, message);
const conflict = (code, message) => new AppError(code, 409, message);
const throttled = (message = 'Too many requests') => new AppError('THROTTLED', 429, message);

module.exports = { AppError, badRequest, notFound, conflict, throttled };
