import { conflict } from './errors';
import { RetrySignal, type Uow } from './uow';
import { sha256 } from './crypto';

/**
 * Runs `work` at most once per key. The key row lives in the same transaction as the work: if the work rolls back,
 * the key does too. A concurrent duplicate waits on the primary key, then replays the stored response.
 */
export async function once<T>(db: Uow, scope: string, key: string, request: unknown, work: () => Promise<T>): Promise<{ result: T; replayed: boolean }> {
  const hash = sha256(JSON.stringify(request ?? null));
  const seen = await db.one(`SELECT RequestHash, ResponseJson FROM dbo.IdempotencyKeys WHERE TenantId = @tid AND Scope = @scope AND IdemKey = @key`, { scope, key });
  if (seen) {
    if (seen.requestHash !== hash) throw conflict('This idempotency key was already used for a different request', 'IDEMPOTENCY_MISMATCH');
    return { result: seen.response as T, replayed: true };
  }
  await db.exec(`INSERT dbo.IdempotencyKeys (TenantId, Scope, IdemKey, RequestHash) VALUES (@tid, @scope, @key, @hash)`, { scope, key, hash })
    .catch((e) => { throw e.number === 2627 ? new RetrySignal() : e; });
  const result = await work();
  const stored = JSON.stringify(result ?? null);
  await db.exec(`UPDATE dbo.IdempotencyKeys SET ResponseJson = @r WHERE TenantId = @tid AND Scope = @scope AND IdemKey = @key`, { scope, key, r: stored });
  return { result: JSON.parse(stored), replayed: false };
}
