export class AppError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) { super(message); }
}
export const badRequest = (m: string, d?: unknown) => new AppError(400, 'INVALID_INPUT', m, d);
export const unauthenticated = (m = 'Please sign in', code = 'UNAUTHENTICATED') => new AppError(401, code, m);
export const forbidden = (m = 'You do not have permission to do this', code = 'FORBIDDEN') => new AppError(403, code, m);
export const notFound = (what = 'Record') => new AppError(404, 'NOT_FOUND', `${what} not found`);
export const conflict = (m: string, code = 'CONFLICT', d?: unknown) => new AppError(409, code, m, d);
export const rule = (code: string, m: string, d?: unknown) => new AppError(422, code, m, d);

/** Turns database errors into stable API errors without leaking SQL text. */
export function translateDbError(e: any): any {
  if (e instanceof AppError || typeof e?.number !== 'number') return e;
  if (e.number === 2627 || e.number === 2601) return conflict('A record with these details already exists', 'DUPLICATE');
  if (e.number === 547) return /DELETE/.test(e.message) ? conflict('This record is in use. Archive it instead.', 'IN_USE') : rule('INVALID_REFERENCE', 'A linked record does not exist or a value is out of range');
  if (e.number === 33504) return forbidden('Cross-tenant write blocked', 'TENANT_VIOLATION');
  return e;
}
