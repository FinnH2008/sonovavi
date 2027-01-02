/** Basis aller erwarteten Fehler. `status` ist der HTTP-Status dazu. */
export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 500,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = new.target.name;
  }
}

export class ConfigError extends AppError {
  constructor(message: string, options?: ErrorOptions) {
    super('config', message, 500, options);
  }
}
export class ValidationError extends AppError {
  constructor(message: string) {
    super('validation', message, 400);
  }
}
export class AuthError extends AppError {
  constructor(message = 'Bitte melde dich an.') {
    super('auth', message, 401);
  }
}
/** Name und Geheimnis stimmen, es fehlt der Code des zweiten Faktors. */
export class TotpRequiredError extends AppError {
  constructor(message = 'Gib den Code aus deiner Authenticator-App ein.') {
    super('totp_required', message, 401);
  }
}
export class ForbiddenError extends AppError {
  constructor(message = 'Dafür fehlt dir das Recht.') {
    super('forbidden', message, 403);
  }
}
export class NotFoundError extends AppError {
  constructor(message = 'Das gibt es hier nicht.') {
    super('not_found', message, 404);
  }
}
export class ConflictError extends AppError {
  constructor(message: string) {
    super('conflict', message, 409);
  }
}
export class RateLimitError extends AppError {
  constructor(message = 'Zu viele Versuche. Warte einen Moment.') {
    super('rate_limit', message, 429);
  }
}
export class MediaError extends AppError {
  constructor(message: string, options?: ErrorOptions) {
    super('media', message, 500, options);
  }
}
export class UpstreamError extends AppError {
  constructor(message: string, options?: ErrorOptions) {
    super('upstream', message, 502, options);
  }
}
