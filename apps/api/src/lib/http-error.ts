/** Errors that map to an HTTP response. Anything else becomes a generic 500 with no details leaked. */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** 404 is used for both "doesn't exist" and "belongs to someone else" so IDs can't be probed. */
export const notFound = (what = 'Resource') => new HttpError(404, 'not_found', `${what} not found`);
