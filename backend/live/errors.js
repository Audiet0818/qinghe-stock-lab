/** live 层统一错误：带 HTTP 状态与稳定错误码。 */
export class LiveError extends Error {
  constructor(code, message, { status = 500, cause, retryAfterSeconds } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'LiveError';
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }

  toJSON() {
    const payload = { error: { code: this.code, message: this.message } };
    if (Number.isInteger(this.retryAfterSeconds)) {
      payload.error.retryAfterSeconds = this.retryAfterSeconds;
    }
    return payload;
  }
}

export function isLiveError(value) {
  return value instanceof LiveError;
}
