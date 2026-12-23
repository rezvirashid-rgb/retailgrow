import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef, useState, type KeyboardEvent, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

function Turn({ control }: { control: MutableRefObject<OrbitControls | null> }) {
  const camera = useThree((s) => s.camera), dom = useThree((s) => s.gl.domElement), still = useRef(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const c = new OrbitControls(camera, dom); c.enablePan = false; c.enableDamping = true; c.minDistance = 2.6; c.maxDistance = 7; c.maxPolarAngle = Math.PI * 0.62; c.autoRotate = !still.current; c.autoRotateSpeed = 1.4;
    c.addEventListener('start', () => (c.autoRotate = false)); control.current = c;
    return () => { control.current = null; c.dispose(); };
  }, [camera, dom, control]);
  useFrame(() => control.current?.update());
  return null;
}
/** The model is centred and sized to fit, whatever units it was made in. */
function Model({ url, done, failed }: { url: string; done: () => void; failed: () => void }) {
  const [object, set] = useState<THREE.Group | null>(null);
  useEffect(() => {
    let live = true;
    new GLTFLoader().load(url, (gltf) => {
      if (!live) return; const box = new THREE.Box3().setFromObject(gltf.scene), size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3()), k = 1.9 / Math.max(size.x, size.y, size.z, 1e-6), group = new THREE.Group();
      gltf.scene.position.sub(centre); group.add(gltf.scene); group.scale.setScalar(k); set(group); done();
    }, undefined, () => live && failed());
    return () => { live = false; };
  }, [url]);
  useEffect(() => () => object?.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); for (const x of [m.material].flat()) x?.dispose(); }), [object]);
  return object && <primitive object={object} />;
}
export default function Viewer({ url, title }: { url: string; title: string }) {
  const control = useRef<OrbitControls | null>(null), [state, set] = useState<'loading' | 'ready' | 'failed'>('loading');
  const keys = (e: KeyboardEvent) => {
    const c = control.current; if (!c) return; const s = new THREE.Spherical().setFromVector3(c.object.position.clone().sub(c.target));
    if (e.key === 'ArrowLeft') s.theta -= 0.25; else if (e.key === 'ArrowRight') s.theta += 0.25; else if (e.key === 'ArrowUp') s.phi -= 0.18; else if (e.key === 'ArrowDown') s.phi += 0.18; else if (e.key === '+' || e.key === '=') s.radius -= 0.5; else if (e.key === '-') s.radius += 0.5; else return;
    e.preventDefault(); c.autoRotate = false; s.phi = Math.min(Math.PI * 0.62, Math.max(0.15, s.phi)); s.radius = Math.min(7, Math.max(2.6, s.radius)); c.object.position.setFromSpherical(s).add(c.target);
  };
  return <div className="relative size-full cursor-grab active:cursor-grabbing" tabIndex={0} role="application" aria-label={`${title} in 3D. Arrow keys turn it, plus and minus zoom.`} onKeyDown={keys}>
    <Canvas dpr={[1, 2]} camera={{ fov: 40, position: [2.4, 1.4, 3.8] }} style={{ touchAction: 'none' }}>
      <hemisphereLight args={['#ffffff', '#9aa8a8', 1.8]} /><directionalLight position={[3, 5, 4]} intensity={1.6} /><directionalLight position={[-4, 2, -3]} intensity={0.6} />
      <Model url={url} done={() => set('ready')} failed={() => set('failed')} /><Turn control={control} />
    </Canvas>
    <p role="status" className="pointer-events-none absolute inset-x-0 bottom-3 text-center text-sm text-soft">{state === 'loading' ? 'Opening the 3D model…' : state === 'failed' ? 'The 3D model could not be opened. The photos still show this piece.' : 'Drag to turn, pinch or scroll to zoom'}</p>
  </div>;
}
