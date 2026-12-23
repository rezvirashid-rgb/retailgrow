import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { env } from '../../config/env';
import { systemCtx } from '../../shared/context';
import { hmacHex, safeEqual } from '../../shared/crypto';
import { badRequest, notFound } from '../../shared/errors';
import { withTenant } from '../../shared/uow';
import * as repo from './shop.repo';

sharp.cache({ memory: 64, files: 0 }); sharp.concurrency(1);
export const WIDTHS = [160, 320, 640, 960, 1400];
const sign = (key: string) => hmacHex(env.JWT_SECRET, `shop-media:${key}`).slice(0, 16);
/** Published pictures have lasting links, so browsers and content networks can keep them. `{w}` is replaced by a width. */
export const pictureUrl = (tid: number, id: number | null | undefined) => (id ? `/shop/media/${tid}-${id}-${sign(`${tid}-${id}`)}/{w}.webp` : null);
export const modelUrl = (tid: number, id: number | null | undefined) => (id ? `/shop/media/${tid}-${id}-${sign(`${tid}-${id}`)}/model.glb` : null);
let running = 0; const waiting: (() => void)[] = [];
/** Resizing is heavy, so only a few run at once. */
async function turn<T>(f: () => Promise<T>): Promise<T> { if (running >= 3) await new Promise<void>((r) => waiting.push(r)); running++; try { return await f(); } finally { running--; waiting.shift()?.(); } }

export async function openMedia(token: string, name: string): Promise<{ mime: string; data: Buffer }> {
  const m = /^(\d+)-(\d+)-([0-9a-f]{16})$/.exec(token), w = Number(/^(\d+)\.webp$/.exec(name)?.[1]); if (!m || !safeEqual(sign(`${m[1]}-${m[2]}`), m[3]) || !(name === 'model.glb' || WIDTHS.includes(w))) throw notFound('Picture');
  const f = await withTenant(systemCtx(Number(m[1]), 'shop-media'), async (db) => (await repo.isPublic(db, Number(m[2])) ? db.get('Files', Number(m[2]), 'Picture') : null)), glb = f?.mime === 'model/gltf-binary'; if (!f || glb !== (name === 'model.glb') || f.mime === 'application/pdf') throw notFound('Picture');
  const path = resolve(env.STORAGE_DIR, f.storageKey), gone = () => { throw notFound('Picture'); }; if (glb) return { mime: f.mime, data: await readFile(path).catch(gone) };
  const small = resolve(env.STORAGE_DIR, 'web', `${f.storageKey}.${w}.webp`), ready = await readFile(small).catch(() => null); if (ready) return { mime: 'image/webp', data: ready };
  const source = await readFile(path).catch(gone) as Buffer;
  // Rotates by the camera's note, then drops every note, so a photo never tells where it was taken.
  const data = await turn(() => sharp(source, { limitInputPixels: 50e6, failOn: 'error' }).rotate().resize({ width: w, withoutEnlargement: true }).webp({ quality: 80, alphaQuality: 90 }).toBuffer()).catch(gone) as Buffer;
  await mkdir(dirname(small), { recursive: true }); const part = `${small}.${randomUUID().slice(0, 8)}`; await writeFile(part, data); await rename(part, small);
  return { mime: 'image/webp', data };
}
/** Accepts only a self-contained model: whole, a sensible size, and without links to other places. */
export function checkModel(b: Buffer): void {
  const bad = (m: string): never => { throw badRequest(m); };
  if (b.length < 20 || b.readUInt32LE(0) !== 0x46546c67 || b.readUInt32LE(4) !== 2 || b.readUInt32LE(8) !== b.length || b.readUInt32LE(16) !== 0x4e4f534a) bad('Upload a 3D model in GLB format (glTF 2.0)');
  if (b.length > 3 * 1024 * 1024) bad('Keep the 3D model under 3 MB, so it opens quickly on phones');
  const n = b.readUInt32LE(12); let j: any; if (20 + n > b.length) bad('This 3D model is damaged'); try { j = JSON.parse(b.toString('utf8', 20, 20 + n)); } catch { bad('This 3D model is damaged'); }
  if ([...(j.buffers ?? []), ...(j.images ?? [])].some((x: any) => x?.uri !== undefined)) bad('Export the model as one file, with its textures inside');
  if (!j.meshes?.length) bad('This file holds no 3D shape');
  const corners = j.meshes.flatMap((m: any) => m.primitives ?? []).reduce((s: number, p: any) => s + (j.accessors?.[p.indices ?? p.attributes?.POSITION]?.count ?? 0), 0); if (corners > 600_000) bad('This 3D model is too detailed. Keep it under 200,000 triangles');
}
