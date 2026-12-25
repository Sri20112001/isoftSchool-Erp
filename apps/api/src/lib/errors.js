export class AppError extends Error {
  /**
   * @param {number} status HTTP status
   * @param {string} code ERROR_CODE value
   * @param {string} message Safe to show to the client
   * @param {{details?: unknown}} [extra] Optional structured details, e.g. per-row import errors
   */
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = extra.details;
  }
}
