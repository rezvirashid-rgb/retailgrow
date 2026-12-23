import type { NextFunction, Request, Response } from 'express';
import { SignJWT, jwtVerify } from 'jose';
import type { Ctx } from '../shared/context';
import { forbidden, unauthenticated } from '../shared/errors';
import { loadPrincipal } from '../modules/auth/auth.service';
import { keyContext } from '../modules/developer/keys.service';
import { env } from '../config/env';

const KEY = new TextEncoder().encode(env.JWT_SECRET);
export const ACCESS_TTL_SECONDS = 15 * 60;
export const signAccess = (claims: { sub: string; tid?: number; sid: string }, audience: 'app' | 'platform') =>
  new SignJWT(claims as any).setProtectedHeader({ alg: 'HS256' }).setIssuer('rf').setAudience(audience).setIssuedAt().setExpirationTime(`${ACCESS_TTL_SECONDS}s`).sign(KEY);

async function claims(req: Request, audience: string) {
  const h = req.get('authorization');
  if (!h?.startsWith('Bearer ')) throw unauthenticated();
  try { return (await jwtVerify(h.slice(7), KEY, { issuer: 'rf', audience, algorithms: ['HS256'] })).payload; } catch { throw unauthenticated('Your session has expired', 'TOKEN_EXPIRED'); }
}
export async function requireUser(req: Request, _res: Response, next: NextFunction) {
  const c = await claims(req, 'app');
  const p = await loadPrincipal(Number(c.tid), Number(c.sub), String(c.sid));
  if (p.mustChangePassword && !req.originalUrl.startsWith('/api/v1/auth/')) throw forbidden('Choose a new password to continue', 'PASSWORD_CHANGE_REQUIRED');
  // The store header only selects among stores the user already has; it never grants access.
  const wanted = Number(req.get('x-store-id')) || null;
  if (wanted && !p.storeIds.includes(wanted)) throw forbidden('You do not have access to this store');
  (req as any).principal = p;
  (req as any).ctx = { tenantId: p.tenantId, actorType: 'USER', userId: p.userId, userName: p.name, perms: p.perms, features: p.features, storeId: wanted, correlationId: (req as any).correlationId, ip: req.ip ?? null } satisfies Ctx;
  next();
}
export async function requireKey(req: Request, _res: Response, next: NextFunction) {
  const raw = /^Bearer (rfk_[\w-]{20,80})$/.exec(req.get('authorization') ?? '')?.[1]; if (!raw) throw unauthenticated('Send your API key as a Bearer token', 'BAD_API_KEY');
  (req as any).ctx = await keyContext(raw, (req as any).correlationId, req.ip ?? null);
  next();
}
export async function requirePlatform(req: Request, _res: Response, next: NextFunction) {
  const c = await claims(req, 'platform');
  (req as any).ctx = platformCtx(Number(c.sub), (c as any).name ?? 'Platform admin', (req as any).correlationId, req.ip ?? null);
  next();
}
export const platformCtx = (userId: number | null, userName: string, correlationId: string, ip: string | null, tenantId = 0): Ctx =>
  ({ tenantId, actorType: 'PLATFORM', userId, userName, perms: new Map(), storeId: null, features: [], correlationId, ip });
export function requireFeature(ctx: Ctx, feature: string) {
  if (!ctx.features.includes(feature)) throw forbidden('Your plan does not include this feature', 'PLAN_LIMIT');
}
