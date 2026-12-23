import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useRef, type ReactNode } from 'react';

/** Lowers the sharpness before it lets the movement stutter. */
function Pace({ onReady }: { onReady: () => void }) {
  const set = useThree((s) => s.setDpr), t = useRef({ frames: 0, time: 0, slow: false, told: false });
  useFrame((_, dt) => { const s = t.current; if (!s.told) { s.told = true; onReady(); } s.frames++; s.time += dt; if (s.frames < 45) return; if (!s.slow && s.time / s.frames > 1 / 40) { s.slow = true; set(1); } s.frames = 0; s.time = 0; });
  return null;
}
export default function Canvas3D({ children, running, onReady }: { children: ReactNode; running: boolean; onReady: () => void }) {
  return <Canvas frameloop={running ? 'always' : 'never'} dpr={[1, 1.6]} gl={{ antialias: true, powerPreference: 'high-performance' }} camera={{ fov: 50, near: 0.1, far: 60, position: [0, 0, 8] }} style={{ touchAction: 'pan-y' }} eventSource={typeof document === 'undefined' ? undefined : (document.body as HTMLElement)} eventPrefix="client">
    <Pace onReady={onReady} />{children}
  </Canvas>;
}
