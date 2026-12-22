import { z } from 'zod';
import { env } from '../config/env';
import { registry } from './http';
let doc: unknown;
/** Built from the same schemas that validate requests, so the document cannot drift from the API. */
export function openapi() {
  if (doc) return doc;
  const paths: Record<string, any> = {};
  const js = (s: any) => { const { $schema, ...r } = z.toJSONSchema(s, { io: 'input', unrepresentable: 'any' }) as any; return r; };
  for (const r of registry) {
    const path = r.full.replace(/:(\w+)/g, '{$1}');
    const props = { ...(r.list ? { page: { type: 'integer' }, limit: { type: 'integer', maximum: 200 }, sort: { type: 'string' }, dir: { enum: ['asc', 'desc'] }, search: { type: 'string' }, format: { enum: ['json', 'csv'] } } : {}), ...(r.query ? js(r.query).properties ?? {} : {}) };
    (paths[path] ??= {})[r.method] = {
      tags: [r.tag], summary: r.summary, 'x-permissions': r.perm ? [r.perm].flat() : undefined, security: r.auth === 'public' ? [] : [{ bearer: [] }],
      parameters: [...[...r.full.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: /id$/i.test(m[1]) ? 'integer' : 'string' } })), ...Object.entries(props).map(([name, schema]) => ({ name, in: 'query', schema })),
        ...(r.method !== 'get' && r.auth !== 'public' ? [{ name: 'Idempotency-Key', in: 'header', required: r.idempotency === 'required', schema: { type: 'string' } }] : [])],
      ...(r.body ? { requestBody: { required: true, content: { 'application/json': { schema: js(r.body) } } } } : {}),
      responses: { [r.status ?? 200]: { description: 'Success', content: { 'application/json': { schema: { $ref: '#/components/schemas/Envelope' } } } }, default: { description: 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Envelope' } } } } },
    };
  }
  return (doc = { openapi: '3.1.0', info: { title: `${env.APP_NAME} API`, version: '1.0.0' }, paths, components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
    schemas: { Envelope: { type: 'object', required: ['success', 'data', 'message', 'meta', 'error', 'correlationId'], properties: { success: { type: 'boolean' }, data: {}, message: { type: ['string', 'null'] }, meta: { type: ['object', 'null'] }, error: { type: ['object', 'null'], properties: { code: { type: 'string' }, details: {} } }, correlationId: { type: 'string' } } } } } });
}
