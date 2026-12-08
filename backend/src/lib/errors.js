'use strict';
class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
const make = (status, code) => (message, details) => new HttpError(status, code, message, details);
module.exports = {
  HttpError,
  badRequest: make(400, 'BAD_REQUEST'),
  validation: (details) => new HttpError(400, 'VALIDATION_FAILED', 'Request validation failed', details),
  unauthorized: make(401, 'UNAUTHORIZED'),
  forbidden: make(403, 'FORBIDDEN'),
  notFound: make(404, 'NOT_FOUND'),
  methodNotAllowed: make(405, 'METHOD_NOT_ALLOWED'),
  conflict: make(409, 'CONFLICT'),
  tooLarge: make(413, 'PAYLOAD_TOO_LARGE'),
  unsupported: make(415, 'UNSUPPORTED_MEDIA_TYPE'),
  unprocessable: make(422, 'UNPROCESSABLE'),
  tooMany: make(429, 'RATE_LIMITED'),
  unavailable: make(503, 'UNAVAILABLE'),
};
