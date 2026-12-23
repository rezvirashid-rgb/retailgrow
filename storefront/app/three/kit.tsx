import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useState, type MutableRefObject } from 'react';
import type { Card } from '../lib/types';
import { img } from '../lib/format';
import * as THREE from 'three';

/** The shop's own colours, read from the page so the rooms match it. */
export const colour = (name: string, or: string) => (typeof document === 'undefined' ? or : getComputedStyle(document.documentElement).getPropertyValue(name).trim() || or);
export const ease = (a: number, b: number, t: number) => { const x = Math.min(1, Math.max(0, (t - a) / (b - a))); return x * x * (3 - 2 * x); };

/** A picture that appears when it has arrived; until then, or if it cannot load, the plain surface stays. */
export function usePicture(url: string | null | undefined) {
  const [tex, set] = useState<THREE.Texture | null>(null);
  useEffect(() => { if (!url) return; let live = true, made: THREE.Texture | null = null; new THREE.TextureLoader().load(url, (t) => { if (!live) return t.dispose(); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; made = t; set(t); }); return () => { live = false; made?.dispose(); set(null); }; }, [url]);
  return tex;
}
/** Words painted onto a surface, so no 3D font has to be downloaded. */
export function useWords(text: string, { w = 512, h = 128, size = 56, ink = '#ffffff', back = 'transparent' } = {}) {
  const tex = useMemo(() => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d')!;
    if (back !== 'transparent') { g.fillStyle = back; g.fillRect(0, 0, w, h); }
    g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle'; let s = size; do g.font = `700 ${s}px 'Bricolage Grotesque Variable', 'Noto Sans Bengali Variable', sans-serif`; while (g.measureText(text).width > w * 0.9 && --s > 16);
    g.fillText(text, w / 2, h / 2); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
  }, [text, w, h, size, ink, back]);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}
/** Moves the camera towards a place each frame, smoothly, at the same speed on fast and slow devices. */
/** `drop` lowers the picture on the screen, by that share of its height, to leave room for words above. */
export function useCamera(at: (aspect: number) => { eye: THREE.Vector3Tuple; look: THREE.Vector3Tuple; drop?: number }) {
  const eye = useMemo(() => new THREE.Vector3(), []), look = useMemo(() => new THREE.Vector3(), []), now = useMemo(() => ({ look: new THREE.Vector3(), started: false }), []), size = useThree((s) => s.size);
  useFrame(({ camera }, dt) => { const p = at(size.width / size.height); eye.set(...p.eye); look.set(...p.look); const k = now.started ? 1 - Math.exp(-dt * 6) : 1; now.started = true; camera.position.lerp(eye, k); now.look.lerp(look, k); camera.lookAt(now.look);
    const c = camera as THREE.PerspectiveCamera, shift = Math.round(-(p.drop ?? 0) * size.height); if ((c.view?.offsetY ?? 0) !== shift) c.setViewOffset(size.width, size.height, 0, shift, size.width, size.height);
  });
}
/** Things that open a page show it with the pointer. */
export const press = (go: () => void) => ({ onClick: (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); if (e.delta < 8) go(); }, onPointerOver: () => (document.body.style.cursor = 'pointer'), onPointerOut: () => (document.body.style.cursor = '') });
/** An upright shape with a round top, the doorway of every room. */
export function arch(w: number, h: number) {
  const s = new THREE.Shape(), r = w / 2; s.moveTo(-r, 0); s.lineTo(r, 0); s.lineTo(r, h - r); s.absarc(0, h - r, r, 0, Math.PI, false); s.lineTo(-r, 0);
  const g = new THREE.ShapeGeometry(s, 24), p = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / w + 0.5, p.getY(i) / h);
  return g;
}
/** Every room has four places: arriving, a walk past the pieces, a close look, and the way out. */
export const AT = { browse: -18, close: -36, leave: -54, space: 2.1 };
export function useTour(progress: MutableRefObject<number>, count: number) {
  const last = Math.max(0, count - 1) * AT.space;
  useCamera((aspect) => {
    const p = progress.current, narrow = aspect < 0.8, back = narrow ? 1.35 : 1.25, { browse: B, close: C, leave: D } = AT;
    const stops: [number, THREE.Vector3Tuple, THREE.Vector3Tuple][] = [
      [0, [0, 0.2, 7 * back], [0, 0.1, 0]], [0.12, [0, 0.1, 3], [0, 0, -6]], [0.25, [0, 0, B + 5.2 * back], [0, -0.1, B]], [0.65, [last, 0, B + 5.2 * back], [last, -0.1, B]],
      [0.74, [0, 0.1, C + 6 * back], [0, 0, C]], [0.8, [0, 0.1, C + 5 * back], [0, 0, C]], [0.9, [0, 1.2, D + 5.5 * back], [0, -0.6, D]], [1, [0.6, 1.3, D + 5 * back], [0, -0.7, D]],
    ];
    let i = 0; while (i < stops.length - 2 && p > stops[i + 1][0]) i++; const [a, ea, la] = stops[i], [b, eb, lb] = stops[i + 1], t = ease(a, b, p), mix = (x: THREE.Vector3Tuple, y: THREE.Vector3Tuple) => x.map((v, k) => v + (y[k] - v) * t) as THREE.Vector3Tuple;
    const eye = mix(ea, eb), look = mix(la, lb); if (p >= 0.25 && p <= 0.65) eye[0] = look[0] = ease(0.24, 0.66, p) * last; return { eye, look, drop: narrow ? 0.02 : 0.06 };
  });
  return last;
}
/** A product as it stands in a room: its photo on a board. Pressing it opens its page. */
export function Piece({ p, open, w = 1.66, h = 2.06, ...at }: { p: Card; open: (slug: string) => void; w?: number; h?: number; position?: THREE.Vector3Tuple; rotation?: THREE.Vector3Tuple }) {
  const photo = usePicture(p.images[0] && img(p.images[0].url, 640));
  return <group {...at} {...press(() => open(p.slug))}>
    <mesh><boxGeometry args={[w, h, 0.05]} /><meshStandardMaterial color="#ffffff" /></mesh>
    <mesh position={[0, 0, 0.031]}><planeGeometry args={[w - 0.08, h - 0.08]} /><meshBasicMaterial key={photo?.uuid ?? 'none'} map={photo} color={photo ? '#ffffff' : '#e4ecec'} toneMapped={false} /></mesh>
  </group>;
}
/** A box, said in one line. */
export function Box({ size, at, tint, turn, rough = 0.8, metal = 0 }: { size: THREE.Vector3Tuple; at: THREE.Vector3Tuple; tint: string; turn?: THREE.Vector3Tuple; rough?: number; metal?: number }) {
  return <mesh position={at} rotation={turn}><boxGeometry args={size} /><meshStandardMaterial color={tint} roughness={rough} metalness={metal} /></mesh>;
}
/** A round thing: a cylinder that may taper. */
export function Drum({ r, top = r, h, at, tint, turn, rough = 0.6, metal = 0, glow }: { r: number; top?: number; h: number; at: THREE.Vector3Tuple; tint: string; turn?: THREE.Vector3Tuple; rough?: number; metal?: number; glow?: string }) {
  return <mesh position={at} rotation={turn}><cylinderGeometry args={[top, r, h, 32]} /><meshStandardMaterial color={tint} roughness={rough} metalness={metal} emissive={glow ?? '#000000'} /></mesh>;
}
export function Air({ tint, floor }: { tint: string; floor: string }) {
  return <><color attach="background" args={[tint]} /><fog attach="fog" args={[tint, 8, 17]} /><mesh rotation={[-Math.PI / 2, 0, 0]} position={[10, -2.45, -28]}><planeGeometry args={[60, 80]} /><meshStandardMaterial color={floor} /></mesh></>;
}
export { THREE };
