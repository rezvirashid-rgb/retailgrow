import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { env } from '../config/env';

const ARGON = { memoryCost: env.NODE_ENV === 'test' ? 1024 : 19456, timeCost: 2, parallelism: 1 };
export const hashPassword = (p: string) => hash(p, ARGON);
export const verifyPassword = (h: string, p: string) => verify(h, p).catch(() => false);
let dummy: Promise<string> | undefined;
/** Spends the same time as a real check, so response time does not reveal which emails exist. */
export const burnPasswordTime = async (p: string) => { await verifyPassword(await (dummy ??= hashPassword('x'.repeat(20))), p); };

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
export const hmacHex = (secret: string, body: string | Buffer, algo = 'sha256') => createHmac(algo, secret).update(body).digest('hex');
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(sha256(a)), y = Buffer.from(sha256(b));
  return timingSafeEqual(x, y);
}

const KEY = Buffer.from(env.ENCRYPTION_KEY, 'base64');
/** AES-256-GCM. `aad` ties the ciphertext to its owner, so a value copied to another tenant will not decrypt. */
export function encrypt(plain: string, aad: string): string {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', KEY, iv).setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1.${Buffer.concat([iv, c.getAuthTag(), body]).toString('base64')}`;
}
export function decrypt(sealed: string, aad: string): string {
  const b = Buffer.from(sealed.slice(3), 'base64');
  const d = createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12)).setAAD(Buffer.from(aad)).setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const newTotpSecret = () => [...randomBytes(32)].map((b) => B32[b & 31]).join('');
export function totp(secret: string, step: number): string {
  let bits = ''; for (const ch of secret) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', key).update(msg).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
export const totpStep = (at = Date.now()) => Math.floor(at / 30000);
/** Returns the matched step (so it can be stored to block replay) or null. */
export function verifyTotp(secret: string, code: string, lastStep = 0): number | null {
  for (const s of [totpStep(), totpStep() - 1, totpStep() + 1]) if (s > lastStep && safeEqual(totp(secret, s), code)) return s;
  return null;
}
