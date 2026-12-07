// Re-packs three.js's facecap.glb (meshopt + KTX2, ARKit blendshapes) into a plain GLB
// that React Native can parse: decodes meshopt in Node, drops the KTX2 skin texture.
import * as THREE from 'three';
import fs from 'node:fs';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

globalThis.FileReader = class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then((r) => { this.result = r; this.onloadend?.(); }); }
  readAsDataURL(blob) {
    blob.arrayBuffer().then((r) => {
      this.result = 'data:application/octet-stream;base64,' + Buffer.from(r).toString('base64');
      this.onloadend?.();
    });
  }
};

const [src, dst] = process.argv.slice(2);
let buf = fs.readFileSync(src);
{
  // strip textures (KTX2 cannot be decoded here) before parsing
  const jl = buf.readUInt32LE(12);
  const j = JSON.parse(buf.slice(20, 20 + jl).toString());
  delete j.textures; delete j.images; delete j.samplers;
  for (const m of j.materials ?? []) {
    delete m.normalTexture; delete m.occlusionTexture; delete m.emissiveTexture;
    if (m.pbrMetallicRoughness) { delete m.pbrMetallicRoughness.baseColorTexture; delete m.pbrMetallicRoughness.metallicRoughnessTexture; }
    if (m.extensions) delete m.extensions;
  }
  j.extensionsUsed = (j.extensionsUsed ?? []).filter((e) => !/texture/i.test(e));
  j.extensionsRequired = (j.extensionsRequired ?? []).filter((e) => !/texture/i.test(e));
  let js = Buffer.from(JSON.stringify(j));
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const rest = buf.slice(20 + jl);
  const head = Buffer.from(buf.slice(0, 20));
  head.writeUInt32LE(js.length, 12);
  buf = Buffer.concat([head, js, rest]);
  buf.writeUInt32LE(buf.length, 8);
}
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
loader.setKTX2Loader({ detectSupport() { return this; }, loadAsync: async () => new THREE.Texture(), load(u, a) { a(new THREE.Texture()); }, dispose() {} });
const gltf = await new Promise((res, rej) => loader.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', res, rej));
gltf.scene.traverse((o) => {
  if (!o.isMesh) return;
  const n = o.name;
  const dict = o.morphTargetDictionary ? Object.keys(o.morphTargetDictionary).length : 0;
  console.log('mesh', n, o.geometry.attributes.position.count, 'morphs', dict);
  const names = { mesh_0: 'eyeL', mesh_1: 'eyeR', mesh_2: 'head', mesh_3: 'teeth' };
  o.name = names[n] ?? n;
  const color = o.name === 'head' ? 0xe3b49c : o.name === 'teeth' ? 0xf4f1ea : 0xffffff;
  o.material = new THREE.MeshStandardMaterial({ color, roughness: o.name === 'head' ? 0.55 : 0.3 });
});
const out = await new Promise((res, rej) => new GLTFExporter().parse(gltf.scene, res, rej, { binary: true }));
fs.writeFileSync(dst, Buffer.from(out));
console.log('wrote', dst, fs.statSync(dst).size);
