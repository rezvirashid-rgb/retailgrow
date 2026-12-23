import type { Request, Response } from 'express';
import { z } from 'zod';
import { isProd } from '../../config/env';
import { ACCESS_TTL_SECONDS } from '../../middleware/auth';
import { limiter } from '../../middleware/common';
import { forbidden, unauthenticated } from '../../shared/errors';
import { defineRoutes, id } from '../../shared/http';
import * as svc from './auth.service';

export const { router, route } = defineRoutes('/auth');
export const COOKIE = 'rf_rt';
export const password = z.string().min(10, 'Use at least 10 characters').max(200);
const email = z.string().trim().toLowerCase().email('Enter a valid email').max(200);
const meta = (req: Request) => ({ ip: req.ip ?? null, ua: req.get('user-agent') ?? null, cid: (req as any).correlationId as string });
const cookieOpts = { httpOnly: true, sameSite: 'strict' as const, secure: isProd, path: '/api/v1/auth' };
const respond = (res: Response, t: { refresh: string; access: string }) => {
  res.cookie(COOKIE, t.refresh, { ...cookieOpts, maxAge: svc.REFRESH_DAYS * 864e5 });
  return { accessToken: t.access, expiresIn: ACCESS_TTL_SECONDS };
};
/** Cookie-authenticated calls need a header that a cross-site form cannot send. */
const csrf = (req: Request) => { if (req.get('x-requested-with') !== 'retailflow') throw forbidden('Missing request header', 'CSRF'); };

router.use(['/login', '/reset-password'], limiter('login', 20, 900, 'ip', true)); router.use('/forgot-password', limiter('forgot', 20, 900));
route({ method: 'post', path: '/login', tag: 'Auth', summary: 'Sign in', auth: 'public', body: z.object({ email, password: z.string().min(1, 'Required').max(200), code: z.string().regex(/^\d{6}$/).nullish() }),
  handler: async ({ body, req, res }) => respond(res, await svc.login(body, meta(req))) });
route({ method: 'post', path: '/refresh', tag: 'Auth', summary: 'Rotate the refresh cookie', auth: 'public', handler: async ({ req, res }) => {
  csrf(req); const t = req.cookies?.[COOKIE]; if (!t) throw unauthenticated();
  try { return respond(res, await svc.refresh(t, meta(req))); } catch (e) { res.clearCookie(COOKIE, cookieOpts); throw e; } } });
route({ method: 'post', path: '/logout', tag: 'Auth', summary: 'End this session', auth: 'public', handler: async ({ req, res }) => { csrf(req); await svc.logout(req.cookies?.[COOKIE], (req as any).correlationId); res.clearCookie(COOKIE, cookieOpts); return null; } });
route({ method: 'post', path: '/forgot-password', tag: 'Auth', summary: 'Email a reset link', auth: 'public', body: z.object({ email }), handler: async ({ body, req }) => { await svc.forgotPassword(body.email, (req as any).correlationId); return { sent: true }; } });
route({ method: 'post', path: '/reset-password', tag: 'Auth', summary: 'Set a new password from a reset link', auth: 'public', body: z.object({ token: z.string().min(20).max(100), password }), handler: async ({ body, req }) => { await svc.resetPassword(body.token, body.password, (req as any).correlationId); return { reset: true }; } });
route({ method: 'get', path: '/me', tag: 'Auth', summary: 'Current user, permissions and stores', auth: 'self', handler: ({ db, req }) => svc.me(db, (req as any).principal) });
route({ method: 'post', path: '/change-password', tag: 'Auth', summary: 'Change own password', auth: 'self', body: z.object({ current: z.string().max(200), password }), handler: async ({ db, body, req, res }) => respond(res, await svc.changePassword(db, body.current, body.password, meta(req))) });
route({ method: 'post', path: '/mfa/start', tag: 'Auth', summary: 'Begin two-step sign-in setup', auth: 'self', handler: ({ db }) => svc.startMfa(db) });
route({ method: 'post', path: '/mfa/confirm', tag: 'Auth', summary: 'Turn two-step sign-in on or off', auth: 'self', body: z.object({ code: z.string().regex(/^\d{6}$/), enable: z.boolean() }), handler: ({ db, body }) => svc.confirmMfa(db, body.code, body.enable) });
route({ method: 'post', path: '/pin', tag: 'Auth', summary: 'Set the approval PIN', auth: 'self', body: z.object({ pin: z.string().regex(/^\d{4,8}$/, 'Use 4 to 8 digits'), password: z.string().max(200) }), handler: ({ db, body }) => svc.setPin(db, body.pin, body.password) });
route({ method: 'get', path: '/approvers', tag: 'Auth', summary: 'People who can approve with a PIN', auth: 'self', query: z.object({ perm: z.enum(['pos.approve', 'returns.approve']) }), handler: ({ db, query }) => svc.approvers(db, query.perm) });
export const approval = z.object({ userId: id, pin: z.string().regex(/^\d{4,8}$/) }).nullish();
