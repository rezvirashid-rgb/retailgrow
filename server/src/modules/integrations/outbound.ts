import { lookup } from 'node:dns';
import https from 'node:https';
import http from 'node:http';
import { BlockList, isIP } from 'node:net';
import { env } from '../../config/env';

/** Addresses inside our own network. Letting users aim requests at them would expose internal services. */
const blocked = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001:db8::', 32], ['2002::', 16]] as const) blocked.addSubnet(net, bits, 'ipv6');
export function isPublicAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1]; if (mapped) return isPublicAddress(mapped); if (/^::ffff:/i.test(ip)) return false;
  const v = isIP(ip); return v !== 0 && !blocked.check(ip, v === 6 ? 'ipv6' : 'ipv4');
}
export class OutboundError extends Error { constructor(message: string, readonly retry = true, readonly status: number | null = null) { super(message); } }
export interface Reply { status: number; body: string }
export const outbound = {
  /** Development and tests only. */
  allowPrivate: env.NODE_ENV !== 'production' && process.env.OUTBOUND_ALLOW_PRIVATE === 'true',
  /** Fixed provider addresses. Tests replace this. */
  fetch: (url: string, init: RequestInit): Promise<Response> => fetch(url, init),
};
export function checkUrl(raw: string): URL {
  let u: URL; try { u = new URL(raw); } catch { throw new OutboundError('Enter a full web address', false); }
  if (u.protocol !== 'https:' && !(outbound.allowPrivate && u.protocol === 'http:')) throw new OutboundError('The address must start with https://', false);
  if (u.username || u.password) throw new OutboundError('Do not put a password in the address', false);
  const host = u.hostname.replace(/^\[|\]$/g, ''); if (!outbound.allowPrivate && (isIP(host) ? !isPublicAddress(host) : /^localhost$|\.(localhost|local|internal|lan)$/i.test(host) || !host.includes('.'))) throw new OutboundError('This address is not allowed', false);
  return u;
}
/** Calls an address a user typed in. The IP is checked at connection time, so changing DNS after the check does not help. Redirects are not followed. */
export function send(method: string, raw: string, headers: Record<string, string>, body: string | null, timeoutMs = 10_000): Promise<Reply> {
  const u = checkUrl(raw), mod = u.protocol === 'http:' ? http : https;
  return new Promise((ok, no) => {
    const req = mod.request(u, { method, headers: { 'user-agent': 'RetailFlow/1', ...headers, ...(body !== null ? { 'content-length': String(Buffer.byteLength(body)) } : {}) }, timeout: timeoutMs, signal: AbortSignal.timeout(timeoutMs * 1.5),
      lookup: (host, o, cb: any) => lookup(host, { ...o, all: true }, (e, list) => { if (e) return cb(e); const all = list as { address: string; family: number }[]; if (!outbound.allowPrivate && all.some((a) => !isPublicAddress(a.address))) return cb(new OutboundError('This address is not allowed', false)); return (o as any).all ? cb(null, all) : cb(null, all[0].address, all[0].family); }) }, (res) => {
      let size = 0; const parts: Buffer[] = []; res.on('data', (c: Buffer) => { size += c.length; if (size <= 65_536) parts.push(c); else res.destroy(); }); const done = () => ok({ status: res.statusCode ?? 0, body: Buffer.concat(parts).toString('utf8') }); res.on('end', done); res.on('close', done); res.on('error', done);
    });
    req.on('timeout', () => req.destroy(new OutboundError('No answer in time'))); req.on('error', (e) => no(e instanceof OutboundError ? e : new OutboundError(`Could not connect: ${(e as any).code ?? e.message}`))); if (body !== null) req.write(body); req.end();
  });
}
/** Calls a known provider and reads its JSON answer. */
export async function call(url: string, init: RequestInit): Promise<any> {
  let r: Response; try { r = await outbound.fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15_000) }); } catch (e: any) { throw new OutboundError(`Could not reach the provider: ${e?.cause?.code ?? e?.name ?? 'network error'}`); }
  const text = await r.text(); let j: any = null; try { j = JSON.parse(text); } catch { /* not JSON */ }
  if (!r.ok) throw new OutboundError(String(j?.error?.message ?? j?.message ?? j?.detail ?? `The provider answered ${r.status}`).slice(0, 300), r.status >= 500 || r.status === 429, r.status);
  if (j === null) throw new OutboundError('The provider sent an answer that could not be read'); return j;
}
