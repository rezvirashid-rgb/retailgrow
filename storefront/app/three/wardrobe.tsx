import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import type { Card } from '../lib/types';
import { img } from '../lib/format';
import { arch, colour, ease, press, THREE, useCamera, usePicture } from './kit';
import type { SceneProps } from './stage';

const RAIL = -18, MIRROR = -36, BAG = -54, SPACE = 2.1;
/** A length of cloth hanging in a light breeze. */
function Cloth({ tint, x, z, turn }: { tint: string; x: number; z: number; turn: number }) {
  const geo = useMemo(() => new THREE.PlaneGeometry(2.6, 6, 28, 48), []), rest = useMemo(() => Float32Array.from(geo.attributes.position.array), [geo]), n = useRef(0);
  useEffect(() => () => geo.dispose(), [geo]);
  useFrame(({ clock, camera }) => {
    if (camera.position.z < RAIL + 10) return; const t = clock.elapsedTime, p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) { const u = rest[i * 3], v = rest[i * 3 + 1], loose = (3 - v) / 6; p.setZ(i, (Math.sin(u * 2.4 + t * 1.6 + x) * 0.28 + Math.sin(v * 1.5 - t * 1.1 + z) * 0.22) * (0.25 + loose)); p.setX(i, u + Math.sin(t * 0.7 + v + x) * 0.18 * loose); }
    p.needsUpdate = true; if (n.current++ % 2 === 0) geo.computeVertexNormals();
  });
  return <mesh geometry={geo} position={[x, 0.2, z]} rotation={[0, turn, 0]}><meshStandardMaterial color={tint} side={THREE.DoubleSide} roughness={0.85} /></mesh>;
}
function Hanger({ tint }: { tint: string }) {
  const line = useMemo(() => new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[-0.55, -0.28], [0, 0], [0.55, -0.28], [-0.55, -0.28]].map(([x, y]) => new THREE.Vector3(x, y, 0)), false, 'catmullrom', 0.05), 48, 0.022, 8), []);
  useEffect(() => () => line.dispose(), [line]);
  return <><mesh geometry={line}><meshStandardMaterial color={tint} metalness={0.5} roughness={0.35} /></mesh><mesh position={[0, 0.17, 0]}><torusGeometry args={[0.13, 0.022, 8, 24, Math.PI * 1.4]} /><meshStandardMaterial color={tint} metalness={0.5} roughness={0.35} /></mesh></>;
}
function Hung({ p, x, n, open }: { p: Card; x: number; n: number; open: (slug: string) => void }) {
  const photo = usePicture(p.images[0] && img(p.images[0].url, 640)), swing = useRef<THREE.Group>(null);
  useFrame(({ clock }) => { if (swing.current) { swing.current.rotation.z = Math.sin(clock.elapsedTime * 1.1 + n * 1.7) * 0.025; swing.current.rotation.y = Math.sin(clock.elapsedTime * 0.7 + n) * 0.12; } });
  return <group position={[x, 1.55, 0]}><group ref={swing}>
    <group position={[0, -0.28, 0]}><Hanger tint="#8a6a42" /></group>
    <group position={[0, -1.78, 0]} {...press(() => open(p.slug))}>
      <mesh><boxGeometry args={[1.66, 2.06, 0.05]} /><meshStandardMaterial color="#ffffff" /></mesh>
      <mesh position={[0, 0, 0.031]}><planeGeometry args={[1.58, 1.98]} /><meshBasicMaterial key={photo?.uuid ?? 'none'} map={photo} color={photo ? '#ffffff' : '#e4ecec'} toneMapped={false} /></mesh>
    </group>
  </group></group>;
}
function Mirror({ p, brand }: { p: Card | undefined; brand: string }) {
  const photo = usePicture(p?.images[0] && img(p.images[0].url, 960)), frame = useMemo(() => arch(3, 4.6), []), glass = useMemo(() => arch(2.7, 4.42), []), shine = useRef<THREE.Mesh>(null);
  useEffect(() => () => { frame.dispose(); glass.dispose(); }, [frame, glass]);
  useFrame(({ clock }) => { if (shine.current) shine.current.position.x = ((clock.elapsedTime * 0.35) % 2.4) - 1.2; });
  return <group position={[0, -2.2, MIRROR]}>
    <mesh geometry={frame}><meshStandardMaterial color="#b8915a" metalness={0.65} roughness={0.3} /></mesh>
    <mesh geometry={glass} position={[0, 0.09, 0.02]}><meshBasicMaterial key={photo?.uuid ?? 'none'} map={photo} color={photo ? '#dbeaec' : '#cfe0e2'} toneMapped={false} /></mesh>
    <mesh ref={shine} position={[0, 2.3, 0.05]} rotation={[0, 0, -0.35]}><planeGeometry args={[0.16, 3.4]} /><meshBasicMaterial color="#ffffff" transparent opacity={0.22} depthWrite={false} /></mesh>
    <mesh position={[0, -0.03, 0.5]}><boxGeometry args={[3.6, 0.08, 1.4]} /><meshStandardMaterial color={brand} /></mesh>
  </group>;
}
/** The cloth folds itself and drops into a carrier bag. */
function Parcel({ progress, brand, accent }: SceneProps & { brand: string; accent: string }) {
  const folded = useRef<THREE.Group>(null), handle = useMemo(() => new THREE.TorusGeometry(0.42, 0.04, 8, 32, Math.PI), []);
  useEffect(() => () => handle.dispose(), [handle]);
  useFrame(({ clock }) => { if (!folded.current) return; const t = ease(0.8, 0.98, progress.current); folded.current.position.y = 2.1 - t * 2.5 + Math.sin(clock.elapsedTime * 1.6) * 0.05 * (1 - t); folded.current.rotation.y = (1 - t) * 0.9; });
  return <group position={[0, -0.6, BAG]}>
    <group ref={folded}>{[accent, '#f4efe4', accent].map((c, i) => <mesh key={i} position={[0, i * 0.13, 0]}><boxGeometry args={[1.5 - i * 0.06, 0.11, 1]} /><meshStandardMaterial color={c} roughness={0.9} /></mesh>)}</group>
    {[[0, -0.85, 0.62, 2, 1.9, 0.04], [0, -0.85, -0.62, 2, 1.9, 0.04], [-1, -0.85, 0, 0.04, 1.9, 1.24], [1, -0.85, 0, 0.04, 1.9, 1.24], [0, -1.8, 0, 2, 0.04, 1.24]].map(([x, y, z, w, h, d], i) => <mesh key={i} position={[x, y, z]}><boxGeometry args={[w, h, d]} /><meshStandardMaterial color={brand} /></mesh>)}
    {[0.64, -0.64].map((z) => <mesh key={z} geometry={handle} position={[0, 0.08, z]}><meshStandardMaterial color="#f4efe4" /></mesh>)}
  </group>;
}
export default function Wardrobe({ progress, items, open }: SceneProps & { items: Card[]; open: (slug: string) => void }) {
  const brand = colour('--brand', '#005f60'), accent = colour('--accent', '#c56001'), hung = items.slice(0, 10), last = Math.max(0, hung.length - 1) * SPACE, showcase = items.find((i) => i.images.length);
  useCamera((aspect) => {
    const p = progress.current, narrow = aspect < 0.8, back = narrow ? 1.35 : 1.25;
    const along = ease(0.24, 0.66, p) * last;
    const stops: [number, THREE.Vector3Tuple, THREE.Vector3Tuple][] = [
      [0, [0, 0.2, 7 * back], [0, 0.1, 0]], [0.12, [0, 0.1, 3], [0, 0, -6]], [0.25, [0, 0, RAIL + 5.2 * back], [0, -0.1, RAIL]], [0.65, [last, 0, RAIL + 5.2 * back], [last, -0.1, RAIL]],
      [0.74, [0, 0.1, MIRROR + 6 * back], [0, 0, MIRROR]], [0.8, [0, 0.1, MIRROR + 5 * back], [0, 0, MIRROR]], [0.9, [0, 1.2, BAG + 5.5 * back], [0, -0.6, BAG]], [1, [0.6, 1.3, BAG + 5 * back], [0, -0.7, BAG]],
    ];
    let i = 0; while (i < stops.length - 2 && p > stops[i + 1][0]) i++; const [a, ea, la] = stops[i], [b, eb, lb] = stops[i + 1], t = ease(a, b, p), mix = (x: THREE.Vector3Tuple, y: THREE.Vector3Tuple) => x.map((v, k) => v + (y[k] - v) * t) as THREE.Vector3Tuple;
    const eye = mix(ea, eb), look = mix(la, lb); if (p >= 0.25 && p <= 0.65) { eye[0] = along; look[0] = along; } return { eye, look, drop: narrow ? 0.02 : 0.09 };
  });
  return <>
    <color attach="background" args={['#f3efe9']} /><fog attach="fog" args={['#f3efe9', 8, 17]} />
    <hemisphereLight args={['#ffffff', '#c8bcae', 1.6]} /><directionalLight position={[4, 6, 5]} intensity={1.3} />
    <Cloth tint={brand} x={-1.55} z={0} turn={0.3} /><Cloth tint={accent} x={1.6} z={-1.4} turn={-0.35} /><Cloth tint="#f7f2e8" x={0.15} z={-3} turn={0.05} />
    <group position={[0, 0, RAIL]}>
      <mesh position={[last / 2, 1.55, -0.02]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.035, 0.035, last + 3.4, 16]} /><meshStandardMaterial color="#8d9a9b" metalness={0.8} roughness={0.25} /></mesh>
      {[-1.6, last + 1.6].map((x) => <mesh key={x} position={[x, -0.45, -0.02]}><cylinderGeometry args={[0.035, 0.035, 4, 12]} /><meshStandardMaterial color="#8d9a9b" metalness={0.8} roughness={0.25} /></mesh>)}
      {hung.map((p, n) => <Hung key={p.id} p={p} x={n * SPACE} n={n} open={open} />)}
    </group>
    <Mirror p={showcase} brand={brand} />
    <Parcel progress={progress} brand={brand} accent={accent} />
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[10, -2.45, -28]}><planeGeometry args={[60, 80]} /><meshStandardMaterial color="#e3d9cc" /></mesh>
  </>;
}
