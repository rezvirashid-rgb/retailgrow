/** A few simple 3D models made in code, so the demo shop can show the product viewer. A real business uploads its own GLB files. */
type V = [number, number, number];
interface Part { pos: number[]; nor: number[]; idx: number[]; colour: string; rough: number; metal?: number }
const unit = ([x, y, z]: V): V => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
function sheet(cols: number, rows: number, at: (u: number, v: number) => { p: V; n: V }, colour: string, rough: number, metal = 0): Part {
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) { const { p, n } = at(i / cols, j / rows); pos.push(...p); nor.push(...unit(n)); }
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { const a = j * (cols + 1) + i, b = a + cols + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  return { pos, nor, idx, colour, rough, metal };
}
/** Spins a side view, given as [radius, height] points, around the upright axis. Every corner of the side view stays crisp. */
const turned = (side: [number, number][], colour: string, rough = 0.6, metal = 0): Part[] => side.slice(1).map(([r1, y1], k) => {
  const [r0, y0] = side[k], nr = y1 - y0, ny = r0 - r1;
  return sheet(48, 1, (u, v) => { const a = u * Math.PI * 2, r = r0 + (r1 - r0) * v; return { p: [r * Math.cos(a), y0 + (y1 - y0) * v, -r * Math.sin(a)], n: [nr * Math.cos(a), ny, -nr * Math.sin(a)] }; }, colour, rough, metal);
});
const ring = (centre: V, big: number, small: number, from: number, to: number, colour: string): Part => sheet(32, 12, (u, v) => {
  const a = from + (to - from) * u, b = v * Math.PI * 2, n: V = [Math.cos(a) * Math.cos(b), Math.sin(a) * Math.cos(b), Math.sin(b)];
  return { p: [centre[0] + big * Math.cos(a) + small * n[0], centre[1] + big * Math.sin(a) + small * n[1], centre[2] + small * n[2]], n };
}, colour, 0.4);
/** A plump square: thick in the middle, pinched at the seams. */
const cushion = (colour: string): Part[] => [1, -1].map((face) => {
  const point = (u: number, v: number): V => { const x = u * 2 - 1, z = (v * 2 - 1) * face; return [x * (1 - 0.06 * (1 - z * z)), face * 0.34 * Math.sqrt(Math.max(0, (1 - x ** 4) * (1 - z ** 4))), z * (1 - 0.06 * (1 - x * x))]; };
  return sheet(32, 32, (u, v) => {
    const c = (a: number) => Math.min(0.999, Math.max(0.001, a)), e = 0.001, p = point(u, v), du = point(c(u) + e, c(v)), dv = point(c(u), c(v) + e), o = point(c(u), c(v)), a = du.map((x, i) => x - o[i]) as V, b = dv.map((x, i) => x - o[i]) as V;
    const n: V = [b[1] * a[2] - b[2] * a[1], b[2] * a[0] - b[0] * a[2], b[0] * a[1] - b[1] * a[0]];
    return { p, n };
  }, colour, 0.95);
});
export const MODELS: Record<string, () => Part[]> = {
  'Terracotta Mug': () => [...turned([[0, 0], [0.62, 0], [0.7, 0.12], [0.72, 1.45], [0.68, 1.5], [0.62, 1.45], [0.6, 0.16], [0, 0.16]], '#b5603f', 0.55), ring([0.7, 0.78, 0], 0.4, 0.09, -Math.PI / 2, Math.PI / 2, '#b5603f')],
  'Clay Table Lamp': () => [...turned([[0, 0], [0.34, 0], [0.62, 0.35], [0.66, 0.6], [0.5, 0.95], [0.14, 1.12], [0.1, 1.45], [0, 1.45]], '#b5603f', 0.7), ...turned([[0.92, 1.35], [0.55, 2.2]], '#eadfc4', 0.9), ...turned([[0.54, 2.19], [0.9, 1.36]], '#f6edd6', 0.9)],
  'Brass Serving Bowl': () => turned([[0, 0], [0.45, 0], [0.5, 0.1], [0.95, 0.45], [1.15, 0.8], [1.08, 0.82], [0.9, 0.52], [0.45, 0.22], [0, 0.18]], '#d9ab45', 0.35, 0.45),
  'Nakshi Cushion Cover': () => cushion('#2f4a78'),
};
const linear = (hex: string) => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
/** Writes the parts as one self-contained GLB (glTF 2.0) file. */
export function glb(parts: Part[]) {
  const views: any[] = [], accessors: any[] = [], materials: any[] = [], chunks: Buffer[] = []; let offset = 0;
  const add = (data: Float32Array | Uint16Array, target: number, extra: object) => { const b = Buffer.from(data.buffer), pad = (4 - (b.length % 4)) % 4; views.push({ buffer: 0, byteOffset: offset, byteLength: b.length, target }); chunks.push(b, Buffer.alloc(pad)); offset += b.length + pad; accessors.push({ bufferView: views.length - 1, ...extra }); return accessors.length - 1; };
  const primitives = parts.map((p) => {
    const corner = (f: (...n: number[]) => number) => [0, 1, 2].map((k) => f(...p.pos.filter((_, i) => i % 3 === k))), name = `${p.colour}-${p.rough}-${p.metal ?? 0}`;
    let material = materials.findIndex((m) => m.name === name);
    if (material < 0) material = materials.push({ name, doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [...linear(p.colour), 1], roughnessFactor: p.rough, metallicFactor: p.metal ?? 0 } }) - 1;
    return { material, attributes: { POSITION: add(new Float32Array(p.pos), 34962, { componentType: 5126, count: p.pos.length / 3, type: 'VEC3', min: corner(Math.min), max: corner(Math.max) }), NORMAL: add(new Float32Array(p.nor), 34962, { componentType: 5126, count: p.nor.length / 3, type: 'VEC3' }) }, indices: add(new Uint16Array(p.idx), 34963, { componentType: 5123, count: p.idx.length, type: 'SCALAR' }) };
  });
  const bin = Buffer.concat(chunks), text = JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives }], materials, accessors, bufferViews: views, buffers: [{ byteLength: bin.length }] });
  const json = Buffer.from(text + ' '.repeat((4 - (Buffer.byteLength(text) % 4)) % 4)), head = (...n: number[]) => { const b = Buffer.alloc(n.length * 4); n.forEach((v, i) => b.writeUInt32LE(v, i * 4)); return b; };
  return Buffer.concat([head(0x46546c67, 2, 28 + json.length + bin.length, json.length, 0x4e4f534a), json, head(bin.length, 0x004e4942), bin]);
}
