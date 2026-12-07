// Shrinks the MetaHuman FBX (144k verts, 52 blendshapes) into a light GLB for phones.
// Vertex clustering is computed once on the base mesh and applied to every morph target.
import * as THREE from 'three';
import fs from 'node:fs';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

THREE.TextureLoader.prototype.load = () => new THREE.Texture();
globalThis.FileReader = class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((r) => { this.result = r; this.onloadend?.(); });
  }
  readAsDataURL(blob) {
    blob.arrayBuffer().then((r) => {
      this.result = 'data:application/octet-stream;base64,' + Buffer.from(r).toString('base64');
      this.onloadend?.();
    });
  }
};

const [src, dst, targetArg] = process.argv.slice(2);
const TARGET = Number(targetArg || 20000);
const buf = fs.readFileSync(src);
const root = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
root.updateMatrixWorld(true);

function cluster(geo, cell) {
  const pos = geo.attributes.position;
  const map = new Int32Array(pos.count);
  const keys = new Map();
  const sums = [];
  for (let i = 0; i < pos.count; i++) {
    const k = Math.floor(pos.getX(i) / cell) + ',' + Math.floor(pos.getY(i) / cell) + ',' + Math.floor(pos.getZ(i) / cell);
    let id = keys.get(k);
    if (id === undefined) { id = keys.size; keys.set(k, id); sums.push([0, 0, 0, 0]); }
    map[i] = id;
    const s = sums[id];
    s[0] += pos.getX(i); s[1] += pos.getY(i); s[2] += pos.getZ(i); s[3]++;
  }
  return { map, count: keys.size };
}

function reduce(mesh, target) {
  const g = mesh.geometry;
  const n = g.attributes.position.count;
  if (n <= target) return mesh;
  g.computeBoundingBox();
  const size = g.boundingBox.getSize(new THREE.Vector3());
  let lo = size.length() / 2000, hi = size.length() / 5, cell = hi;
  for (let i = 0; i < 24; i++) {
    cell = (lo + hi) / 2;
    const { count } = cluster(g, cell);
    if (count > target) lo = cell; else hi = cell;
  }
  const { map, count } = cluster(g, cell);

  const avg = (attr, itemSize) => {
    const out = new Float32Array(count * itemSize);
    const cnt = new Float32Array(count);
    for (let i = 0; i < attr.count; i++) {
      const c = map[i];
      cnt[c]++;
      for (let j = 0; j < itemSize; j++) out[c * itemSize + j] += attr.array[i * itemSize + j];
    }
    for (let c = 0; c < count; c++) for (let j = 0; j < itemSize; j++) out[c * itemSize + j] /= cnt[c] || 1;
    return new THREE.BufferAttribute(out, itemSize);
  };

  const ng = new THREE.BufferGeometry();
  ng.setAttribute('position', avg(g.attributes.position, 3));
  const idx = [];
  const old = g.index ? g.index.array : [...Array(n).keys()];
  for (let i = 0; i < old.length; i += 3) {
    const a = map[old[i]], b = map[old[i + 1]], c = map[old[i + 2]];
    if (a !== b && b !== c && a !== c) idx.push(a, b, c);
  }
  ng.setIndex(idx);
  ng.computeVertexNormals();
  if (g.morphAttributes.position) {
    ng.morphAttributes.position = g.morphAttributes.position.map((m) => avg(m, 3));
    ng.morphTargetsRelative = g.morphTargetsRelative;
  }
  const out = new THREE.Mesh(ng, new THREE.MeshStandardMaterial({ color: 0xe9bfa8, roughness: 0.6 }));
  out.name = mesh.name.replace('_ORIGINAL', '');
  out.morphTargetDictionary = mesh.morphTargetDictionary;
  out.morphTargetInfluences = new Array(mesh.morphTargetInfluences?.length || 0).fill(0);
  console.log(out.name, n, '->', count, 'verts', idx.length / 3, 'tris');
  return out;
}

const scene = new THREE.Scene();
const names = [];
root.traverse((o) => {
  if (!o.isMesh) return;
  const isHead = o.name.startsWith('head');
  const r = reduce(o, isHead ? TARGET : o.name.startsWith('teeth') ? 6000 : 6000);
  if (r === o) {
    const m = new THREE.Mesh(o.geometry, new THREE.MeshStandardMaterial({ color: o.name.toLowerCase().includes('eye') ? 0xf2f2f2 : 0xf4f1ea }));
    m.name = o.name.replace('_ORIGINAL', '');
    m.morphTargetDictionary = o.morphTargetDictionary;
    m.morphTargetInfluences = o.morphTargetInfluences;
    m.applyMatrix4(o.matrixWorld);
    scene.add(m);
  } else {
    r.applyMatrix4(o.matrixWorld);
    scene.add(r);
  }
  names.push(o.name);
});

const glb = await new GLTFExporter().parseAsync(scene, { binary: true });
fs.writeFileSync(dst, Buffer.from(glb));
console.log('wrote', dst, Math.round(fs.statSync(dst).size / 1024), 'KB');
