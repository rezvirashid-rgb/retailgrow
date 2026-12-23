import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { Card, Picture } from '../lib/types';
import { img } from '../lib/format';
import { Air, arch, AT, Box, colour, Drum, ease, Piece, THREE, usePicture, useTour, useWords } from './kit';
import type { SceneProps } from './stage';

export type RoomProps = SceneProps & { items: Card[]; open: (slug: string) => void };
const shades = () => ({ brand: colour('--brand', '#005f60'), accent: colour('--accent', '#c56001') });
/** The pieces to walk past, and the one to stop and look at. */
function useRoom({ progress, items }: RoomProps) {
  const row = items.slice(0, 10), last = useTour(progress, row.length);
  return { row, last, star: items.find((i) => i.images.length) ?? items[0], ...shades() };
}
function Lights({ sun = '#ffffff', sky = '#ffffff', ground = '#c8bcae', strength = 1.6 }) {
  return <><hemisphereLight args={[sky, ground, strength]} /><directionalLight position={[4, 6, 5]} intensity={1.2} color={sun} /></>;
}
/** A picture in an arched frame, for the close look. */
function Framed({ picture, frame, at }: { picture: Picture | undefined; frame: string; at: THREE.Vector3Tuple }) {
  const photo = usePicture(picture && img(picture.url, 960)), outer = useMemo(() => arch(2.5, 3.4), []), inner = useMemo(() => arch(2.3, 3.28), []);
  useEffect(() => () => { outer.dispose(); inner.dispose(); }, [outer, inner]);
  return <group position={at}><mesh geometry={outer}><meshStandardMaterial color={frame} /></mesh><mesh geometry={inner} position={[0, 0.06, 0.02]}><meshBasicMaterial key={photo?.uuid ?? 'none'} map={photo} color={photo ? '#ffffff' : '#e4ecec'} toneMapped={false} /></mesh></group>;
}
/** Something that settles into place as the shopper scrolls from one point of the walk to another. */
function Arrive({ progress, from, to, drop = 1.6, at, children }: SceneProps & { from: number; to: number; drop?: number; at: THREE.Vector3Tuple; children: ReactNode }) {
  const g = useRef<THREE.Group>(null);
  useFrame(() => { if (!g.current) return; const t = ease(from, to, progress.current); g.current.position.set(at[0], at[1] + (1 - t) * drop, at[2]); g.current.visible = t > 0.001; });
  return <group ref={g}>{children}</group>;
}
function Carrier({ tint, ribbon }: { tint: string; ribbon: string }) {
  const handle = useMemo(() => new THREE.TorusGeometry(0.42, 0.04, 8, 32, Math.PI), []);
  useEffect(() => () => handle.dispose(), [handle]);
  return <group><Box size={[2, 1.9, 1.2]} at={[0, -0.85, 0]} tint={tint} />{[0.62, -0.62].map((z) => <mesh key={z} geometry={handle} position={[0, 0.08, z]}><meshStandardMaterial color={ribbon} /></mesh>)}</group>;
}

/* Living home: morning light, a sofa and a bed being dressed, evening light. */
const MORNING = new THREE.Color('#f7f1e6'), EVENING = new THREE.Color('#c9b7b4');
function Daylight({ progress }: SceneProps) {
  useFrame(({ scene }) => { const t = ease(0.76, 0.98, progress.current); (scene.background as THREE.Color).lerpColors(MORNING, EVENING, t); scene.fog!.color.copy(scene.background as THREE.Color); });
  return null;
}
function Window() {
  const frame = useMemo(() => arch(3, 4.4), []), sky = useMemo(() => arch(2.76, 4.26), []), rays = useRef<THREE.Group>(null);
  useEffect(() => () => { frame.dispose(); sky.dispose(); }, [frame, sky]);
  useFrame(({ clock }) => { rays.current?.children.forEach((r, i) => { ((r as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.16 + Math.sin(clock.elapsedTime * 0.8 + i * 2) * 0.07; }); });
  return <group position={[0, -2.1, -1]}>
    <mesh geometry={frame}><meshStandardMaterial color="#ffffff" /></mesh><mesh geometry={sky} position={[0, 0.07, 0.02]}><meshBasicMaterial color="#cfe6ee" toneMapped={false} /></mesh>
    <mesh position={[0.5, 3.2, 0.04]}><circleGeometry args={[0.42, 32]} /><meshBasicMaterial color="#ffe3a3" toneMapped={false} /></mesh>
    <Box size={[0.07, 4.2, 0.04]} at={[0, 2.1, 0.06]} tint="#ffffff" /><Box size={[2.8, 0.07, 0.04]} at={[0, 2, 0.06]} tint="#ffffff" />
    <group ref={rays}>{[-0.8, 0.1, 0.9].map((x) => <mesh key={x} position={[x + 0.7, 1.6, 1]} rotation={[0, 0, 0.5]}><planeGeometry args={[0.35, 4.6]} /><meshBasicMaterial color="#fff2c9" transparent depthWrite={false} /></mesh>)}</group>
  </group>;
}
function Home(props: RoomProps) {
  const { row, last, star, brand, accent } = useRoom(props), { progress, open } = props;
  return <>
    <Air tint="#f7f1e6" floor="#cdbb9f" /><Daylight progress={progress} /><Lights sun="#ffe9c4" />
    <Window />
    <group position={[0, 0, AT.browse]}>
      <Box size={[last + 3, 0.6, 1.3]} at={[last / 2, -1.9, -0.2]} tint={brand} /><Box size={[last + 3, 1.4, 0.35]} at={[last / 2, -1.2, -0.85]} tint={brand} />
      {[-1.6, last + 1.6].map((x) => <Box key={x} size={[0.45, 1, 1.4]} at={[x, -1.65, -0.2]} tint={brand} />)}
      {row.map((p, n) => <Piece key={p.id} p={p} open={open} w={1.5} h={1.86} position={[n * AT.space, -0.65, -0.2]} rotation={[-0.1, 0, 0]} />)}
    </group>
    <group position={[0, 0, AT.close]}>
      <Framed picture={star?.images[0]} frame="#b8915a" at={[0, -0.9, -1.4]} />
      <Box size={[4, 0.55, 2]} at={[0, -2, 0]} tint="#f7f3ea" /><Box size={[4.2, 1.5, 0.2]} at={[0, -1.6, -1.1]} tint="#8a6a42" />
      {[-1, 1].map((s, i) => <Arrive key={s} progress={progress} from={0.66 + i * 0.03} to={0.75 + i * 0.03} at={[s * 0.95, -1.5, -0.6]}><Box size={[1.2, 0.42, 0.55]} at={[0, 0, 0]} tint={i ? accent : brand} turn={[0.2, 0, 0]} /></Arrive>)}
      <Arrive progress={progress} from={0.7} to={0.8} at={[0, -1.66, 0.5]}><Box size={[4.06, 0.2, 1.1]} at={[0, 0, 0]} tint={accent} />{[-0.3, 0, 0.3].map((z) => <Box key={z} size={[4.08, 0.21, 0.07]} at={[0, 0, z]} tint="#f4efe4" />)}</Arrive>
    </group>
    <group position={[0, 0, AT.leave]}>
      <Box size={[2.6, 0.14, 1.2]} at={[0, -1.3, 0]} tint="#8a6a42" />{[-1.15, 1.15].map((x) => <Box key={x} size={[0.12, 1.1, 1]} at={[x, -1.9, 0]} tint="#8a6a42" />)}
      <Drum r={0.34} top={0.2} h={0.7} at={[0, -0.88, 0]} tint="#b5603f" /><Drum r={0.75} top={0.45} h={0.7} at={[0, -0.18, 0]} tint="#f6e3bb" glow="#8a6a2a" />
      <pointLight position={[0, -0.1, 0.4]} intensity={6} distance={6} color="#ffc773" />
    </group>
  </>;
}

/* Kitchen table: an empty table, places being laid, a finished dinner. */
function Place({ x, z, brand }: { x: number; z: number; brand: string }) {
  return <group position={[x, 0, z]}>
    <Drum r={0.42} top={0.46} h={0.06} at={[0, 0, 0]} tint="#ffffff" rough={0.3} /><Drum r={0.29} h={0.02} at={[0, 0.04, 0]} tint={brand} rough={0.3} />
    <Drum r={0.12} top={0.16} h={0.34} at={[0.62, 0.15, -0.15]} tint="#b5603f" />
    <Box size={[0.05, 0.02, 0.7]} at={[-0.6, 0, 0]} tint="#b9c0c2" metal={0.8} rough={0.3} />
  </group>;
}
function Table({ length, at }: { length: number; at: number }) {
  return <group position={[at, 0, 0]}><Box size={[length, 0.16, 2.4]} at={[0, -1.45, 0]} tint="#a67c52" />{[-1, 1].flatMap((x) => [-1, 1].map((z) => <Box key={`${x}${z}`} size={[0.14, 1, 0.14]} at={[x * (length / 2 - 0.2), -2, z * 1]} tint="#8a6a42" />))}</group>;
}
function Candle({ x }: { x: number }) {
  const flame = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => flame.current?.scale.setScalar(1 + Math.sin(clock.elapsedTime * 9 + x) * 0.12));
  return <group position={[x, -1.37, -0.3]}><Drum r={0.07} h={0.7} at={[0, 0.35, 0]} tint="#f4efe4" /><mesh ref={flame} position={[0, 0.82, 0]}><sphereGeometry args={[0.08, 12, 12]} /><meshBasicMaterial color="#ffb347" toneMapped={false} /></mesh></group>;
}
function Kitchen(props: RoomProps) {
  const { row, last, star, brand, accent } = useRoom(props), { progress, open } = props;
  return <>
    <Air tint="#eef0e9" floor="#cfc3ad" /><Lights sun="#fff0d8" />
    <group position={[0, 0.1, -0.5]}><Table length={5} at={0} />{[-1.5, 0, 1.5].map((x, i) => <Drum key={x} r={0.5} top={0.55} h={0.08} at={[x, -1.33 + i * 0.001, 0.2]} tint="#ffffff" rough={0.3} />)}<Drum r={0.2} top={0.34} h={1} at={[0, -0.87, -0.6]} tint={brand} rough={0.3} /></group>
    <group position={[0, 0, AT.browse]}>
      <Table length={last + 4} at={last / 2} />
      {row.map((p, n) => <group key={p.id}><Piece p={p} open={open} w={1.45} h={1.8} position={[n * AT.space, -0.45, -0.5]} /><group position={[0, -1.34, 0]}><Place x={n * AT.space} z={0.75} brand={brand} /></group></group>)}
    </group>
    <group position={[0, 0, AT.close]}>
      <Framed picture={star?.images[0]} frame={brand} at={[0, -1, -1.5]} /><Table length={4.6} at={0} />
      {[-1.4, 0, 1.4].map((x, i) => <Arrive key={x} progress={progress} from={0.66 + i * 0.035} to={0.74 + i * 0.035} at={[0, -1.34, 0]}><Place x={x} z={0.55} brand={brand} /></Arrive>)}
    </group>
    <group position={[0, 0, AT.leave]}>
      <Table length={5} at={0} />{[-1.6, 1.6].map((x) => <group key={x} position={[0, -1.34, 0]}><Place x={x} z={0.6} brand={brand} /></group>)}
      <Drum r={0.55} top={0.95} h={0.42} at={[0, -1.14, 0.1]} tint={accent} rough={0.35} />
      {[[-0.3, 0.1, '#e8c468'], [0.25, -0.05, '#6c8f4e'], [0, 0.35, '#b5603f'], [0.45, 0.3, '#e8c468']].map(([x, z, c]) => <mesh key={`${x}${z}`} position={[x as number, -0.95, z as number]}><sphereGeometry args={[0.26, 20, 20]} /><meshStandardMaterial color={c as string} /></mesh>)}
      <Candle x={-0.95} /><Candle x={0.95} />
    </group>
  </>;
}

/* Gallery: a dark room, a light that finds each piece, then a lamp that turns on. */
function Spot({ progress, last }: SceneProps & { last: number }) {
  const g = useRef<THREE.Group>(null);
  useFrame(() => { if (g.current) g.current.position.x = ease(0.24, 0.66, progress.current) * last; });
  return <group ref={g} position={[0, 0, AT.browse]}>
    <mesh position={[0, 1.1, 0.1]}><coneGeometry args={[1.35, 4.4, 40, 1, true]} /><meshBasicMaterial color="#fff1cf" transparent opacity={0.09} depthWrite={false} side={THREE.DoubleSide} /></mesh>
    <pointLight position={[0, 1.6, 1.4]} intensity={14} distance={6} color="#ffe2b0" />
  </group>;
}
function Lamp({ progress }: SceneProps) {
  const shade = useRef<THREE.MeshStandardMaterial>(null), light = useRef<THREE.PointLight>(null), glow = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(() => { const t = ease(0.9, 0.97, progress.current); if (shade.current) shade.current.emissiveIntensity = t; if (light.current) light.current.intensity = t * 22; if (glow.current) glow.current.opacity = t * 0.13; });
  return <group position={[0, -0.3, AT.leave]}>
    <Drum r={0.9} h={1.1} at={[0, -1.6, 0]} tint="#3a4446" /><Drum r={0.42} top={0.24} h={0.9} at={[0, -0.6, 0]} tint="#b5603f" />
    <mesh position={[0, 0.3, 0]}><cylinderGeometry args={[0.45, 0.85, 0.85, 32]} /><meshStandardMaterial ref={shade} color="#d8cdb2" emissive="#ffcf7a" emissiveIntensity={0} /></mesh>
    <mesh position={[0, -0.02, -0.9]}><circleGeometry args={[2.2, 48]} /><meshBasicMaterial ref={glow} color="#ffcf7a" transparent opacity={0} depthWrite={false} /></mesh>
    <pointLight ref={light} position={[0, 0.2, 0.9]} intensity={0} distance={8} color="#ffc773" />
  </group>;
}
function Gallery(props: RoomProps) {
  const { row, last, star, brand } = useRoom(props), { progress, open } = props;
  return <>
    <Air tint="#141c1d" floor="#222c2e" /><Lights strength={0.55} ground="#1a2224" />
    {[-1.7, 0, 1.7].map((x, i) => <group key={x} position={[x, 0, -i % 2]}><Box size={[1, 1.6 + (i % 2) * 0.7, 1]} at={[0, -1.6 + (i % 2) * 0.35, 0]} tint="#2b3638" /><mesh position={[0, -0.45 + (i % 2) * 0.7, 0]}><icosahedronGeometry args={[0.35, 0]} /><meshStandardMaterial color={i === 1 ? '#d9ab45' : brand} metalness={0.5} roughness={0.3} /></mesh><pointLight position={[0, 1.2, 0.8]} intensity={5} distance={3.5} color="#ffe2b0" /></group>)}
    <group position={[0, 0, AT.browse]}>{row.map((p, n) => <group key={p.id} position={[n * AT.space, 0, 0]}><Box size={[1.3, 0.9, 0.7]} at={[0, -2, 0]} tint="#2b3638" /><Piece p={p} open={open} w={1.5} h={1.86} position={[0, -0.55, 0]} /></group>)}</group>
    <Spot progress={progress} last={last} />
    <group position={[0, 0, AT.close]}><Framed picture={star?.images[0]} frame="#d9ab45" at={[0, -1.7, 0]} /><pointLight position={[0, 1.8, 2]} intensity={12} distance={7} color="#ffe2b0" /></group>
    <Lamp progress={progress} />
  </>;
}

/* Gift desk: paper and ribbon, choosing, wrapping, and a tag for your message. */
function Ribbon({ at, tint, seed }: { at: THREE.Vector3Tuple; tint: string; seed: number }) {
  const geo = useMemo(() => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 9 }, (_, i) => new THREE.Vector3(Math.sin(i * 1.4 + seed) * 0.45, i * 0.5 - 2, Math.cos(i * 1.4 + seed) * 0.45))), 100, 0.05, 8), [seed]), m = useRef<THREE.Mesh>(null);
  useEffect(() => () => geo.dispose(), [geo]);
  useFrame(({ clock }) => { if (m.current) { m.current.rotation.y = clock.elapsedTime * 0.5 + seed; m.current.position.y = at[1] + Math.sin(clock.elapsedTime * 0.8 + seed) * 0.2; } });
  return <mesh ref={m} geometry={geo} position={at}><meshStandardMaterial color={tint} roughness={0.4} /></mesh>;
}
function Wrap({ progress, brand, accent }: SceneProps & { brand: string; accent: string }) {
  const sides = useRef<(THREE.Group | null)[]>([]);
  useFrame(() => { const t = ease(0.66, 0.77, progress.current); sides.current.forEach((g, i) => { if (!g) return; const a = (1 - t) * Math.PI / 2; g.rotation.set(i < 2 ? (i ? -a : a) : 0, 0, i < 2 ? 0 : i === 2 ? a : -a); }); });
  return <group position={[0, -1.6, AT.close]}>
    <Box size={[2, 0.08, 2]} at={[0, -0.5, 0]} tint={brand} />
    {[[0, 0, 1, 2, 0.06], [0, 0, -1, 2, 0.06], [-1, 0, 0, 0.06, 2], [1, 0, 0, 0.06, 2]].map(([x, , z, w, d], i) => <group key={i} ref={(g) => { sides.current[i] = g; }} position={[x, -0.5, z]}><Box size={[w, 1.4, d]} at={[0, 0.7, 0]} tint={brand} /></group>)}
    <Arrive progress={progress} from={0.75} to={0.8} at={[0, 0.98, 0]}><Box size={[2.14, 0.16, 2.14]} at={[0, 0, 0]} tint={brand} /><Box size={[2.18, 0.18, 0.3]} at={[0, 0, 0]} tint={accent} /><Box size={[0.3, 0.19, 2.18]} at={[0, 0, 0]} tint={accent} />
      {[-1, 1].map((s) => <mesh key={s} position={[s * 0.28, 0.24, 0]} rotation={[0, 0, s * 0.5]}><torusGeometry args={[0.24, 0.07, 10, 28]} /><meshStandardMaterial color={accent} /></mesh>)}</Arrive>
  </group>;
}
function Tag({ accent }: { accent: string }) {
  const words = useWords('Your message goes here', { w: 768, h: 192, size: 52, ink: '#131e1f', back: '#fffaf0' }), g = useRef<THREE.Group>(null);
  useFrame(({ clock }) => { if (g.current) g.current.rotation.z = Math.sin(clock.elapsedTime * 1.2) * 0.05; });
  return <group ref={g} position={[0, 0.95, 0.7]}><Box size={[0.03, 0.55, 0.03]} at={[0, 0.56, 0]} tint={accent} /><mesh><planeGeometry args={[2.2, 0.55]} /><meshBasicMaterial map={words} toneMapped={false} /></mesh></group>;
}
function Gifts(props: RoomProps) {
  const { row, last, brand, accent } = useRoom(props), { progress, open } = props;
  return <>
    <Air tint="#f6ecea" floor="#d6c4bd" /><Lights />
    <Ribbon at={[-1.4, 0.2, 0]} tint={accent} seed={0} /><Ribbon at={[1.5, -0.2, -1]} tint={brand} seed={2} />
    {[[-0.5, brand], [0.35, accent], [1.1, '#f4efe4']].map(([x, c], i) => <Drum key={i} r={0.22} h={2.6 - i * 0.3} at={[x as number, -2.15 + i * 0.02, 0.4 - i * 0.5]} turn={[0, 0, Math.PI / 2]} tint={c as string} />)}
    <group position={[0, 0, AT.browse]}>
      <Box size={[last + 3.4, 0.16, 1.6]} at={[last / 2, -1.65, 0]} tint="#a67c52" />
      {row.map((p, n) => <group key={p.id} position={[n * AT.space, 0, 0]}><Piece p={p} open={open} w={1.5} h={1.86} position={[0, -0.63, -0.2]} /><Box size={[0.4, 0.34, 0.4]} at={[0.6, -1.4, 0.45]} turn={[0, n, 0]} tint={n % 2 ? accent : brand} /></group>)}
    </group>
    <Wrap progress={progress} brand={brand} accent={accent} />
    <group position={[0, -0.6, AT.leave]}><Carrier tint={brand} ribbon="#f4efe4" /><Box size={[1.2, 0.5, 0.8]} at={[0, 0.1, 0]} tint={accent} /><Tag accent={accent} /></group>
  </>;
}

/* Showroom: plain turntables, for anything a business sells. */
function Turntable({ children, r = 0.9, speed = 0.35 }: { children: ReactNode; r?: number; speed?: number }) {
  const g = useRef<THREE.Group>(null);
  useFrame(({ clock }) => { if (g.current) g.current.rotation.y = Math.sin(clock.elapsedTime * speed) * 0.45; });
  return <><Drum r={r} h={0.3} at={[0, -1.95, 0]} tint="#ffffff" rough={0.3} /><Drum r={r + 0.05} h={0.06} at={[0, -2.12, 0]} tint="#8d9a9b" metal={0.7} rough={0.3} /><group ref={g}>{children}</group></>;
}
function Showroom(props: RoomProps) {
  const { row, star, brand, accent } = useRoom(props), { open } = props;
  return <>
    <Air tint="#eef2f3" floor="#d3dbdc" /><Lights ground="#b9c6c6" />
    {[-1.6, 0, 1.6].map((x, i) => <group key={x} position={[x, 0, -i % 2]}><Turntable r={0.65} speed={0.5 + i * 0.1}><mesh position={[0, -0.9, 0]} rotation={[0.3, 0.5, 0]}>{i === 0 ? <boxGeometry args={[0.9, 0.9, 0.9]} /> : i === 1 ? <sphereGeometry args={[0.6, 32, 32]} /> : <torusGeometry args={[0.45, 0.18, 16, 40]} />}<meshStandardMaterial color={[brand, accent, '#8d9a9b'][i]} roughness={0.35} metalness={0.2} /></mesh></Turntable></group>)}
    <group position={[0, 0, AT.browse]}>{row.map((p, n) => <group key={p.id} position={[n * AT.space, 0, 0]}><Turntable><Piece p={p} open={open} w={1.5} h={1.86} position={[0, -0.85, 0]} /></Turntable></group>)}</group>
    <group position={[0, 0, AT.close]}><Turntable r={1.8} speed={0.6}><Framed picture={star?.images[0]} frame={brand} at={[0, -1.8, 0]} /></Turntable></group>
    <group position={[0, -0.6, AT.leave]}><Carrier tint={brand} ribbon="#f4efe4" /><Box size={[1.2, 0.4, 0.8]} at={[0, 0.1, 0]} tint={accent} /></group>
  </>;
}
const ROOMS = { HOME: Home, KITCHEN: Kitchen, GALLERY: Gallery, GIFTS: Gifts, SHOWROOM: Showroom };
export default function Room({ scene, ...props }: RoomProps & { scene: string }) {
  const Scene = ROOMS[scene as keyof typeof ROOMS] ?? Showroom;
  return <Scene {...props} />;
}
