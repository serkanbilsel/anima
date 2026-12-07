import * as THREE from 'three';
THREE.TextureLoader.prototype.load = () => new THREE.Texture();
import fs from 'node:fs';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';

const file = process.argv[2];
const buf = fs.readFileSync(file);
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const obj = new FBXLoader().parse(ab, '');
obj.traverse((o) => {
  if (o.isMesh) {
    const names = o.morphTargetDictionary ? Object.keys(o.morphTargetDictionary) : [];
    console.log(o.name, 'verts', o.geometry.attributes.position.count, 'morphs', names.length);
    if (names.length) console.log(names.join(','));
  }
});
