import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import type { Category } from '../lib/types';
import { img } from '../lib/format';
import { arch, colour, ease, press, THREE, useCamera, usePicture, useWords } from './kit';
import type { SceneProps } from './stage';

const GAP = 3.6, DOOR = { w: 2.4, h: 3.9 };
function Doorway({ c, n, brand, on, open }: { c: Category; n: number; brand: string; on: string; open: (slug: string) => void }) {
  const narrow = useThree((s) => s.size.width < s.size.height * 0.8), left = n % 2 === 0, x = narrow ? 2.2 : 3, z = -4 - n * GAP, frame = useMemo(() => arch(DOOR.w + 0.3, DOOR.h + 0.15), []), hole = useMemo(() => arch(DOOR.w, DOOR.h), []);
  const photo = usePicture(c.covers[0] && img(c.covers[0].url, 640)), name = useWords(c.name, { ink: on, back: brand });
  useEffect(() => () => { frame.dispose(); hole.dispose(); }, [frame, hole]);
  return <group position={[left ? -x : x, -2, z]} rotation={[0, left ? Math.PI / 3.2 : -Math.PI / 3.2, 0]} {...press(() => open(c.slug))}>
    <mesh geometry={frame}><meshStandardMaterial color={brand} /></mesh>
    <mesh geometry={hole} position={[0, 0, 0.03]}><meshBasicMaterial key={photo?.uuid ?? 'none'} map={photo} color={photo ? '#ffffff' : '#dfe8e8'} toneMapped={false} /></mesh>
    <mesh position={[0, 0.45, 0.06]}><planeGeometry args={[DOOR.w, 0.6]} /><meshBasicMaterial map={name} toneMapped={false} /></mesh>
    <pointLight position={[0, 3, 1]} intensity={3} distance={4} color="#fff2dd" />
  </group>;
}
/** Outside the shop, through the doors, and down the hall past one doorway for each room. */
export default function Street({ progress, name, rooms, open }: SceneProps & { name: string; rooms: Category[]; open: (slug: string) => void }) {
  const brand = colour('--brand', '#005f60'), on = colour('--on-brand', '#ffffff'), accent = colour('--accent', '#c56001');
  const sign = useWords(name, { w: 1024, h: 192, size: 120, ink: on, back: brand }), leaves = useRef<(THREE.Group | null)[]>([]), end = -4 - (rooms.length - 1) * GAP;
  const hall = Math.max(8, 8 - end);
  useFrame(() => { const t = ease(0.04, 0.24, progress.current) * 1.9; if (leaves.current[0]) leaves.current[0].rotation.y = t; if (leaves.current[1]) leaves.current[1].rotation.y = -t; });
  useCamera((aspect) => {
    const p = progress.current, narrow = aspect < 0.8, outside = narrow ? 11.5 : 11;
    if (p < 0.28) { const z = outside - (outside - 1) * ease(0.06, 0.28, p); return { eye: [0, 0, z], look: [0, 0, z - 6] }; }
    // The camera looks at the doorway a little way ahead, so it is whole on the screen when it is looked at.
    const ahead = narrow ? 5.2 : 3.6, walk = (p - 0.28) / 0.72, z = 1 + (end + ahead - 1) * walk, k = Math.max(0, Math.min(rooms.length - 1, (-z - 4 + ahead) / GAP)), side = Math.sin(k * Math.PI + Math.PI / 2) * -1;
    return { eye: [-side * 0.3, 0, z], look: [side * (narrow ? 1.4 : 1.2) * ease(0.28, 0.4, p), -0.25, z - 4] };
  });
  return <>
    <color attach="background" args={['#eef3f3']} /><fog attach="fog" args={['#eef3f3', 9, 24]} />
    <hemisphereLight args={['#ffffff', '#b9c6c6', 1.7]} /><directionalLight position={[3, 6, 6]} intensity={1.1} />
    {/* The shop front */}
    <group position={[0, 0, 2.2]}>
      {[-1, 1].map((s) => <mesh key={s} position={[s * 4.1, 0.5, 0]}><boxGeometry args={[5, 6, 0.3]} /><meshStandardMaterial color="#f7faf9" /></mesh>)}
      <mesh position={[0, 2.45, 0]}><boxGeometry args={[3.2, 2.1, 0.3]} /><meshStandardMaterial color="#f7faf9" /></mesh>
      <mesh position={[0, 2, 0.18]}><planeGeometry args={[3.2, 0.6]} /><meshBasicMaterial map={sign} toneMapped={false} /></mesh>
      {[-1, 1].map((s, i) => <group key={s} ref={(g) => { leaves.current[i] = g; }} position={[s * 1.6, -0.6, 0]}>
        <mesh position={[-s * 0.8, 0, 0]}><boxGeometry args={[1.56, 2.8, 0.1]} /><meshStandardMaterial color={brand} /></mesh>
        <mesh position={[-s * 0.8, 0.25, 0.06]}><planeGeometry args={[1.1, 1.9]} /><meshStandardMaterial color="#cfe6e6" metalness={0.3} roughness={0.15} /></mesh>
        <mesh position={[-s * 1.42, -0.15, 0.12]}><sphereGeometry args={[0.07, 16, 16]} /><meshStandardMaterial color={accent} metalness={0.6} roughness={0.3} /></mesh>
      </group>)}
    </group>
    {/* The floor runs from the pavement to the end of the hall */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -2.02, 6 - hall / 2 - 6]}><planeGeometry args={[14, hall + 16]} /><meshStandardMaterial color="#d9e2e1" /></mesh>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -2, -hall / 2 + 1]}><planeGeometry args={[1.5, hall]} /><meshStandardMaterial color={accent} roughness={0.9} /></mesh>
    {rooms.map((c, n) => <Doorway key={c.id} c={c} n={n} brand={brand} on={on} open={open} />)}
  </>;
}
