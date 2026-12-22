import { z } from 'zod';
import { countryPackSchema } from '@rf/shared';
import { limiter } from '../../middleware/common';
import { notFound } from '../../shared/errors';
import { amount, day, defineRoutes, optText, text } from '../../shared/http';
import { withPlatform } from '../../shared/uow';
import { password } from '../auth/auth.routes';
import * as countries from '../countries/countries.repo';
import * as repo from './platform.repo';
import * as svc from './platform.service';

export const { router, route } = defineRoutes('/platform');
router.use('/login', limiter('platform', 10, 900));
const email = z.string().trim().toLowerCase().email().max(200);
route({ method: 'post', path: '/login', tag: 'Platform', summary: 'Super-admin sign in', auth: 'public', body: z.object({ email, password: z.string().max(200) }), handler: ({ body, req }) => svc.login(body.email, body.password, req.ip ?? null, (req as any).correlationId) });
route({ method: 'get', path: '/overview', tag: 'Platform', summary: 'Platform health', auth: 'platform', handler: ({ ctx }) => withPlatform(ctx, repo.overview) });
route({ method: 'get', path: '/tenants', tag: 'Platform', summary: 'Businesses', auth: 'platform', list: true, query: z.object({ status: z.string().max(12).optional() }), handler: ({ ctx, query }) => withPlatform(ctx, (db) => repo.tenants(db, query)) });
route({ method: 'post', path: '/tenants', tag: 'Platform', summary: 'Create a business', auth: 'platform', status: 201, body: z.object({
  code: z.string().regex(/^[a-z0-9-]{3,30}$/, 'Use lower-case letters, digits and hyphens'), name: text(160), planCode: text(30), trialDays: z.number().int().min(0).max(365).optional(), admin: z.object({ name: text(120), email, password }),
  entity: z.object({ code: z.string().regex(/^[A-Z0-9]{2,10}$/), name: text(160), countryCode: z.string().length(2), taxRegNo: optText(40), taxRegion: optText(60), address: optText(400) }),
  store: z.object({ code: z.string().regex(/^[A-Z0-9]{1,4}$/), name: text(160), timezone: z.string().optional(), address: optText(400), taxRegion: optText(60), jurisdictions: z.array(z.string().max(60)).optional() }) }), handler: ({ ctx, body }) => svc.provision(ctx, { ...body, admin: { ...body.admin, mustChange: true } }) });
route({ method: 'post', path: '/tenants/:id/status', tag: 'Platform', summary: 'Suspend or restore a business', auth: 'platform', body: z.object({ status: z.enum(['ACTIVE', 'SUSPENDED', 'CLOSED']) }), handler: ({ ctx, params, body }) => svc.setTenantStatus(ctx, params.id, body.status) });
route({ method: 'put', path: '/tenants/:id/subscription', tag: 'Platform', summary: 'Change plan or billing status', auth: 'platform', body: z.object({ planCode: text(30), status: z.enum(['TRIAL', 'ACTIVE', 'PAST_DUE', 'CANCELLED']), endsAt: day.nullish() }), handler: ({ ctx, params, body }) => svc.setSubscription(ctx, params.id, body) });
route({ method: 'get', path: '/plans', tag: 'Platform', summary: 'Plans', auth: 'platform', handler: ({ ctx }) => withPlatform(ctx, repo.plans) });
const cap = z.coerce.number().int().min(1).nullish().transform((v) => v ?? null);
route({ method: 'put', path: '/plans', tag: 'Platform', summary: 'Add or edit a plan', auth: 'platform', body: z.object({ code: z.string().regex(/^[A-Z0-9_]{2,30}$/), name: text(80), price: amount, currency: z.string().length(3).default('USD'), maxStores: cap, maxUsers: cap, maxProducts: cap, features: z.array(z.enum(['marketing', 'loyalty', 'multi_store', 'advanced_analytics', 'api', 'webhooks'])), status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE') }), handler: ({ ctx, body }) => withPlatform(ctx, async (db) => { await repo.savePlan(db, body); }) });
route({ method: 'get', path: '/countries', tag: 'Platform', summary: 'Country packs', auth: 'platform', handler: ({ ctx }) => withPlatform(ctx, countries.list) });
route({ method: 'get', path: '/countries/:code/versions', tag: 'Platform', summary: 'Country pack history', auth: 'platform', handler: ({ ctx, raw }) => withPlatform(ctx, async (db) => { const v = await countries.versions(db, raw.code.slice(0, 2)); if (!v.length) throw notFound('Country'); return v; }) });
route({ method: 'put', path: '/countries', tag: 'Platform', summary: 'Add a country or publish a new version of its rules', auth: 'platform', body: z.object({ pack: countryPackSchema, status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE') }), handler: ({ ctx, body }) => svc.saveCountry(ctx, body.pack, body.status) });
route({ method: 'post', path: '/countries/:code/status', tag: 'Platform', summary: 'Offer or withdraw a country', auth: 'platform', body: z.object({ status: z.enum(['ACTIVE', 'INACTIVE']) }), handler: ({ ctx, raw, body }) => withPlatform(ctx, async (db) => { if (!await countries.setStatus(db, raw.code.slice(0, 2), body.status)) throw notFound('Country'); }) });
