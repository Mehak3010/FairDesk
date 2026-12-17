'use strict';

const { AppError } = require('./errors');

/** CORS is restricted to the CloudFront distribution in production. */
const corsOrigin = () => process.env.CORS_ORIGIN || '*';

function headers() {
  return {
    'content-type': 'application/json',
    'access-control-allow-origin': corsOrigin(),
    'access-control-allow-headers': 'content-type,x-api-key',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'cache-control': 'no-store',
  };
}

/** Builds an API Gateway proxy response with a JSON body. */
function json(statusCode, body) {
  return { statusCode, headers: headers(), body: JSON.stringify(body) };
}

/**
 * Maps any thrown value to the single documented error shape:
 *   { "error": "CODE", "message": "..." }
 * Unexpected errors become a generic 500 and are logged, never leaked to clients.
 */
function toErrorResponse(err) {
  if (err instanceof AppError) {
    return json(err.statusCode, { error: err.code, message: err.message });
  }
  console.error('Unhandled error:', err && err.stack ? err.stack : err);
  return json(500, { error: 'INTERNAL', message: 'Internal server error' });
}

/** Wraps an API handler so any thrown error becomes a consistent JSON response. */
function handle(fn) {
  return async (event, context) => {
    try {
      return await fn(event, context);
    } catch (err) {
      return toErrorResponse(err);
    }
  };
}

module.exports = { json, handle, toErrorResponse, headers };
