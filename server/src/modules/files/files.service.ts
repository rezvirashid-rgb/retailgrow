import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { env } from '../../config/env';
import { hmacHex, safeEqual } from '../../shared/crypto';
import { badRequest, notFound } from '../../shared/errors';
import { systemCtx } from '../../shared/context';
import { withTenant, type Uow } from '../../shared/uow';

const starts = (b: Buffer, ...sig: number[]) => sig.every((v, i) => b[i] === v);
/** Type comes from the content, never from the name or the browser's claim. */
export function sniff(b: Buffer): { mime: string; ext: string } | null {
  if (starts(b, 0x89, 0x50, 0x4e, 0x47)) return { mime: 'image/png', ext: 'png' };
  if (starts(b, 0xff, 0xd8, 0xff)) return { mime: 'image/jpeg', ext: 'jpg' };
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  if (b.subarray(0, 4).toString() === 'glTF') return { mime: 'model/gltf-binary', ext: 'glb' };
  if (b.subarray(0, 5).toString() === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' };
  return null;
}
const pathOf = (key: string) => resolve(env.STORAGE_DIR, key);
export async function saveFile(db: Uow, f: { name: string; data: Buffer; entityType: string; entityId?: number | null; imagesOnly?: boolean; models?: boolean }) {
  const t = sniff(f.data);
  if (!t || (f.imagesOnly && t.mime === 'application/pdf') || (!f.models && t.ext === 'glb')) throw badRequest(f.imagesOnly ? 'Upload a PNG, JPEG or WebP image' : 'Upload a PNG, JPEG, WebP or PDF file');
  const key = `${db.ctx.tenantId}/${randomUUID()}.${t.ext}`;
  await mkdir(dirname(pathOf(key)), { recursive: true });
  await writeFile(pathOf(key), f.data);
  const id = await db.insert('Files', { EntityType: f.entityType, EntityId: f.entityId ?? null, Name: f.name.replace(/[^\w. -]/g, '_').slice(0, 200), Mime: t.mime, SizeBytes: f.data.length, StorageKey: key, UploadedBy: db.ctx.userId });
  return { id, url: fileUrl(db.ctx.tenantId, id) };
}
const sign = (tid: number, id: number) => hmacHex(env.JWT_SECRET, `file:${tid}:${id}`).slice(0, 32);
/** An unguessable link, so <img> tags work without a session. */
export const fileUrl = (tid: number, id: number | null | undefined) => (id ? `/api/v1/files/${tid}-${id}-${sign(tid, id)}` : null);
export async function openFile(token: string) {
  const m = /^(\d+)-(\d+)-([0-9a-f]{32})$/.exec(token);
  if (!m || !safeEqual(sign(Number(m[1]), Number(m[2])), m[3])) throw notFound('File');
  const f = await withTenant(systemCtx(Number(m[1])), (db) => db.get('Files', Number(m[2]), 'File'));
  return { mime: f.mime as string, name: f.name as string, data: await readFile(pathOf(f.storageKey)).catch(() => { throw notFound('File'); }) };
}
