import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useState } from 'react';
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
export { THREE };
