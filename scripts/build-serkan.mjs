// Decodes the Draco-compressed scan (Serkan.glb), thins it by vertex clustering and
// writes a plain GLB (positions, normals, uv, original JPEG texture) that phones can parse.
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const [src, dst, targetArg] = process.argv.slice(2);
const TARGET = Number(targetArg || 45000);
const d = fs.readFileSync(src);
const jl = d.readUInt32LE(12);
const json = JSON.parse(d.slice(20, 20 + jl).toString());
const binStart = 20 + jl + 8;
const bin = d.slice(binStart);
const bv = json.bufferViews;
const prim = json.meshes[0].primitives[0];
const ext = prim.extensions.KHR_draco_mesh_compression;

const decSrc = fs.readFileSync(new URL('../node_modules/three/examples/jsm/libs/draco/draco_decoder.js', import.meta.url), 'utf8');
const vm = await import('node:vm');
globalThis.require = require; globalThis.__dirname = '.';
const DracoDecoderModule = vm.runInThisContext(decSrc + ';DracoDecoderModule;');
const draco = await DracoDecoderModule();
const dv = bv[ext.bufferView];
const bytes = new Int8Array(bin.buffer, bin.byteOffset + dv.byteOffset, dv.byteLength);
const decoder = new draco.Decoder();
const db = new draco.DecoderBuffer();
db.Init(bytes, bytes.length);
const mesh = new draco.Mesh();
const st = decoder.DecodeBufferToMesh(db, mesh);
if (!st.ok()) throw new Error(st.error_msg());
const nV = mesh.num_points();
const nF = mesh.num_faces();
const getAttr = (id, comps) => {
  const a = decoder.GetAttributeByUniqueId(mesh, id);
  const arr = new draco.DracoFloat32Array();
  decoder.GetAttributeFloatForAllPoints(mesh, a, arr);
  const out = new Float32Array(nV * comps);
  for (let i = 0; i < out.length; i++) out[i] = arr.GetValue(i);
  draco.destroy(arr);
  return out;
};
const pos = getAttr(ext.attributes.POSITION, 3);
const uv = getAttr(ext.attributes.TEXCOORD_0, 2);
const idxArr = new Uint32Array(nF * 3);
const ia = new draco.DracoInt32Array();
for (let f = 0; f < nF; f++) {
  decoder.GetFaceFromMesh(mesh, f, ia);
  idxArr[f * 3] = ia.GetValue(0);
  idxArr[f * 3 + 1] = ia.GetValue(1);
  idxArr[f * 3 + 2] = ia.GetValue(2);
}
console.log('decoded', nV, 'verts', nF, 'faces');

function cluster(cell, ucell) {
  const map = new Int32Array(nV);
  const keys = new Map();
  for (let i = 0; i < nV; i++) {
    const k = `${Math.floor(pos[i * 3] / cell)},${Math.floor(pos[i * 3 + 1] / cell)},${Math.floor(pos[i * 3 + 2] / cell)},${Math.floor(uv[i * 2] / ucell)},${Math.floor(uv[i * 2 + 1] / ucell)}`;
    let id = keys.get(k);
    if (id === undefined) { id = keys.size; keys.set(k, id); }
    map[i] = id;
  }
  return { map, count: keys.size };
}
let lo = 0.0003, hi = 0.05, cell = hi;
for (let i = 0; i < 20; i++) {
  cell = (lo + hi) / 2;
  const { count } = cluster(cell, cell * 2);
  if (count > TARGET) lo = cell; else hi = cell;
}
const { map, count } = cluster(cell, cell * 2);
const P = new Float32Array(count * 3), U = new Float32Array(count * 2), C = new Float32Array(count);
for (let i = 0; i < nV; i++) {
  const c = map[i]; C[c]++;
  for (let j = 0; j < 3; j++) P[c * 3 + j] += pos[i * 3 + j];
  for (let j = 0; j < 2; j++) U[c * 2 + j] += uv[i * 2 + j];
}
for (let c = 0; c < count; c++) { for (let j = 0; j < 3; j++) P[c * 3 + j] /= C[c]; for (let j = 0; j < 2; j++) U[c * 2 + j] /= C[c]; }
const I = [];
for (let f = 0; f < nF; f++) {
  const a = map[idxArr[f * 3]], b = map[idxArr[f * 3 + 1]], c = map[idxArr[f * 3 + 2]];
  if (a !== b && b !== c && a !== c) I.push(a, b, c);
}
const N = new Float32Array(count * 3);
for (let t = 0; t < I.length; t += 3) {
  const [a, b, c] = [I[t], I[t + 1], I[t + 2]];
  const e1 = [0, 1, 2].map((j) => P[b * 3 + j] - P[a * 3 + j]);
  const e2 = [0, 1, 2].map((j) => P[c * 3 + j] - P[a * 3 + j]);
  const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  for (const v of [a, b, c]) for (let j = 0; j < 3; j++) N[v * 3 + j] += n[j];
}
for (let v = 0; v < count; v++) {
  const l = Math.hypot(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]) || 1;
  for (let j = 0; j < 3; j++) N[v * 3 + j] /= l;
}
const Jimp = require('jimp-compact');
const imgBuf = bin.slice(bv[0].byteOffset, bv[0].byteOffset + bv[0].byteLength);
const tex = await Jimp.read(imgBuf);
const { width: TW, height: TH, data: TD } = tex.bitmap;
const COL = new Float32Array(count * 3);
for (let i = 0; i < nV; i++) {
  const x = Math.min(TW - 1, Math.max(0, Math.round(uv[i * 2] * (TW - 1))));
  const y = Math.min(TH - 1, Math.max(0, Math.round((1 - uv[i * 2 + 1]) * (TH - 1))));
  const o = (y * TW + x) * 4;
  const c = map[i];
  for (let j = 0; j < 3; j++) COL[c * 3 + j] += Math.pow(TD[o + j] / 255, 2.2);
}
for (let c = 0; c < count; c++) for (let j = 0; j < 3; j++) COL[c * 3 + j] /= C[c];
console.log('reduced to', count, 'verts', I.length / 3, 'faces');

const img = bin.slice(bv[0].byteOffset, bv[0].byteOffset + bv[0].byteLength);
const pad = (b) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
const parts = [pad(Buffer.alloc(4)), Buffer.from(P.buffer), Buffer.from(N.buffer), Buffer.from(COL.buffer), Buffer.from(new Uint32Array(I).buffer)].map(pad);
const offs = []; let o = 0;
for (const p of parts) { offs.push(o); o += p.length; }
let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
for (let i = 0; i < count; i++) for (let j = 0; j < 3; j++) { mn[j] = Math.min(mn[j], P[i * 3 + j]); mx[j] = Math.max(mx[j], P[i * 3 + j]); }
const out = {
  asset: { version: '2.0' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0, name: 'serkan' }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, material: 0 }] }],
  materials: [{ pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.85 } }],
  accessors: [
    { bufferView: 1, componentType: 5126, count, type: 'VEC3', min: mn, max: mx },
    { bufferView: 2, componentType: 5126, count, type: 'VEC3' },
    { bufferView: 3, componentType: 5126, count, type: 'VEC3' },
    { bufferView: 4, componentType: 5125, count: I.length, type: 'SCALAR' },
  ],
  bufferViews: [
    { buffer: 0, byteOffset: offs[0], byteLength: 4 },
    { buffer: 0, byteOffset: offs[1], byteLength: P.byteLength, target: 34962 },
    { buffer: 0, byteOffset: offs[2], byteLength: N.byteLength, target: 34962 },
    { buffer: 0, byteOffset: offs[3], byteLength: COL.byteLength, target: 34962 },
    { buffer: 0, byteOffset: offs[4], byteLength: I.length * 4, target: 34963 },
  ],
  buffers: [{ byteLength: o }],
};
let js = Buffer.from(JSON.stringify(out));
js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
const body = Buffer.concat(parts);
const head = Buffer.alloc(12); head.write('glTF'); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + body.length, 8);
const jh = Buffer.alloc(8); jh.writeUInt32LE(js.length, 0); jh.write('JSON', 4);
const bh = Buffer.alloc(8); bh.writeUInt32LE(body.length, 0); bh.write('BIN\0', 4);
fs.writeFileSync(dst, Buffer.concat([head, jh, js, bh, body]));
console.log('wrote', dst);
