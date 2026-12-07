import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Asset } from 'expo-asset';

/**
 * Optional photoreal head with ARKit blendshapes (52 morph targets such as
 * jawOpen, eyeBlinkLeft, mouthSmileLeft ...). Drop a GLB at
 * assets/head/anima-head.glb and it is picked up automatically; without the
 * file this loader returns null and the scanned head stays as the fallback.
 * Make sure you are allowed to use the model you drop in.
 */

let MODEL: number | null = null;
let IS_SCAN = false;
const USE_SCAN = false; // the scan has no face rig and bakes dark; kept for later
try {
  // The user's own textured 3D scan (no blendshapes); preferred when present.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  if (!USE_SCAN) throw new Error('scan disabled');
  MODEL = require('../../assets/head/serkan-lite.glb');
  IS_SCAN = true;
} catch {
  MODEL = null;
}
if (MODEL === null) try {
  // Optional: a VRoid avatar exported as .vrm. Metro skips it when the file does not exist.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MODEL = require('../../assets/head/anima-avatar.vrm');
} catch {
  MODEL = null;
}
if (MODEL === null) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    MODEL = require('../../assets/head/anima-head.glb');
  } catch {
    MODEL = null;
  }
}

export interface FaceInput {
  t: number;
  mouth: number; // 0..1 speech energy
  blink: number; // 1 = open, 0 = closed
  smile: number; // -1..1
  lookX: number; // -1..1
  lookY: number; // -1..1
  thinking: boolean;
  emotion?: string;
}

export interface ArkitHead {
  group: THREE.Group;
  /** A point at the middle of the face; the scene keeps it in the upper third of the screen. */
  anchor: THREE.Object3D;
  morphCount: number;
  update(input: FaceInput): void;
}

export function hasArkitModel(): boolean {
  return MODEL !== null;
}

export async function loadArkitHead(): Promise<ArkitHead | null> {
  console.log('[anima] head: model', MODEL);
  if (MODEL === null) return null;
  try {
    if (typeof navigator !== 'undefined' && !(navigator as any).userAgent) {
      (navigator as any).userAgent = 'ReactNative';
    }
    const asset = Asset.fromModule(MODEL);
    await asset.downloadAsync();
    console.log('[anima] head: asset', asset.localUri ?? asset.uri);
    const buf = await (await fetch(asset.localUri ?? asset.uri)).arrayBuffer();
    console.log('[anima] head: bytes', buf.byteLength);
    const gltf: any = await new Promise((resolve, reject) =>
      new GLTFLoader().parse(buf, '', resolve, reject)
    );
    console.log('[anima] head: parsed');
    const meshes: THREE.Mesh[] = [];
    gltf.scene.traverse((o: THREE.Object3D) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.morphTargetDictionary && m.morphTargetInfluences) meshes.push(m);
    });
    if (IS_SCAN) {
      // Static textured scan: frame head and shoulders and animate the whole head gently.
      gltf.scene.updateMatrixWorld(true);
      const bb = new THREE.Box3().setFromObject(gltf.scene);
      const bs = bb.getSize(new THREE.Vector3());
      const bc = bb.getCenter(new THREE.Vector3());
      const scanAnchor = new THREE.Object3D();
      gltf.scene.add(scanAnchor);
      scanAnchor.position.set(bc.x, bb.max.y - 0.07 * bs.y, bc.z);
      const pivot = new THREE.Group();
      gltf.scene.position.set(-bc.x, -(bb.max.y - 0.1 * bs.y), -bc.z);
      pivot.add(gltf.scene);
      const holder0 = new THREE.Group();
      holder0.add(pivot);
      holder0.scale.setScalar(2.4 / Math.max(0.34 * bs.y, 0.0001));
      const group0 = new THREE.Group();
      group0.add(holder0);
      gltf.scene.traverse((o: THREE.Object3D) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.material = new THREE.MeshBasicMaterial({ vertexColors: true });
      });
      return {
        group: group0,
        anchor: scanAnchor,
        morphCount: 0,
        update: (f: FaceInput) => {
          pivot.rotation.y = -Math.PI / 2 + f.lookX * 0.18 + Math.sin(f.t * 0.45) * 0.05;
          pivot.rotation.x = f.lookY * -0.08 + f.mouth * 0.05 * Math.sin(f.t * 9) + (f.thinking ? -0.06 : 0);
          pivot.rotation.z = Math.sin(f.t * 0.3) * 0.02;
          pivot.position.y = Math.sin(f.t * 1.1) * 0.004 * bs.y;
        },
      };
    }
    if (!meshes.length) return null;

    const anchor = new THREE.Object3D();
    gltf.scene.add(anchor);
    const isVrm = meshes.some((m) =>
      Object.keys(m.morphTargetDictionary as Record<string, number>).some((k) => /fcl_/i.test(k))
    );

    // Eyes: paint a blue-brown iris and a pupil with vertex colours (no textures needed).
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o: THREE.Object3D) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const n = (m.name || '').toLowerCase();
      if (isVrm || !n.startsWith('eye')) return;
      const pos = m.geometry.attributes.position;
      const c = new THREE.Box3().setFromObject(m).getCenter(new THREE.Vector3());
      const colors = new Float32Array(pos.count * 3);
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).sub(c).normalize();
        const d = v.z; // the face looks along +Z
        let r = 0.96, g = 0.95, b = 0.94;
        if (d > 0.80) { r = 0.28; g = 0.36; b = 0.40; }
        if (d > 0.87) { r = 0.20; g = 0.42; b = 0.58; }
        if (d > 0.955) { r = 0.02; g = 0.02; b = 0.03; }
        colors[i * 3] = r; colors[i * 3 + 1] = g; colors[i * 3 + 2] = b;
      }
      m.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      m.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.15 });
    });

    // Short hair cap over the crown, sized from the skull region only (not the shoulders).
    let headMesh: THREE.Mesh | null = null;
    gltf.scene.traverse((o: THREE.Object3D) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && (m.name || '').toLowerCase().startsWith('head')) headMesh = m;
    });
    if (headMesh && !isVrm) {
      const hm: THREE.Mesh = headMesh;
      const full = new THREE.Box3().setFromObject(hm);
      const fh = full.max.y - full.min.y;
      const pos = hm.geometry.attributes.position;
      const skull = new THREE.Box3();
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(hm.matrixWorld);
        if (v.y > full.max.y - fh * 0.42) skull.expandByPoint(v);
      }
      const sz = skull.getSize(new THREE.Vector3());
      const ct = skull.getCenter(new THREE.Vector3());
      anchor.position.copy(ct);
      const W = sz.x;
      const H = W * 1.35;
      const ry = H * 0.333;
      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(1, 40, 24, 0, Math.PI * 2, 0, 1.35),
        new THREE.MeshStandardMaterial({ color: 0x2a1c16, roughness: 0.85 })
      );
      cap.name = 'hair';
      cap.scale.set(W * 0.53, ry * 1.1, sz.z * 0.58);
      cap.position.set(ct.x, full.max.y + 0.02 * H - ry - 0.13 * H, ct.z - sz.z * 0.06);
      // gltf.scene.add(cap); // floating cap looked like a hat; a real hair mesh is needed
    }

    // case-insensitive lookup: name -> [mesh, index]
    const lookup = new Map<string, Array<[THREE.Mesh, number]>>();
    let morphCount = 0;
    for (const m of meshes) {
      for (const [name, idx] of Object.entries(m.morphTargetDictionary as Record<string, number>)) {
        const k = name.toLowerCase();
        if (!lookup.has(k)) lookup.set(k, []);
        lookup.get(k)?.push([m, idx]);
        const short = k.match(/fcl_[a-z]+_[a-z]+/)?.[0];
        if (short && short !== k) {
          if (!lookup.has(short)) lookup.set(short, []);
          lookup.get(short)?.push([m, idx]);
        }
        morphCount++;
      }
    }
    if (!isVrm && !lookup.has('jawopen') && !lookup.has('eyeblinkleft')) return null; // not a blendshape rig

    const box = new THREE.Box3().setFromObject(gltf.scene);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const holder = new THREE.Group();
    if (isVrm) {
      // Full-body avatar: frame head and shoulders. VRM 0.x models face -Z.
      const v0 = gltf.parser?.json?.extensions?.VRM;
      if (v0) gltf.scene.rotation.y = Math.PI;
      gltf.scene.updateMatrixWorld(true);
      const b2 = new THREE.Box3().setFromObject(gltf.scene);
      const sz2 = b2.getSize(new THREE.Vector3());
      const c2 = b2.getCenter(new THREE.Vector3());
      anchor.position.copy(gltf.scene.worldToLocal(new THREE.Vector3(c2.x, b2.max.y - 0.065 * sz2.y, c2.z)));
      gltf.scene.position.set(-c2.x, -(b2.max.y - 0.105 * sz2.y), -c2.z);
      holder.add(gltf.scene);
      holder.scale.setScalar(2.4 / Math.max(0.28 * sz2.y, 0.0001));
    } else {
      gltf.scene.position.sub(center);
      holder.add(gltf.scene);
      holder.scale.setScalar(2.4 / Math.max(size.y, 0.0001));
    }
    const group = new THREE.Group();
    group.add(holder);

    const current = new Map<string, number>();
    const set = (name: string, target: number) => {
      const key = name.toLowerCase();
      const targets = lookup.get(key);
      if (!targets) return;
      const v = (current.get(key) ?? 0) + (Math.max(0, Math.min(1, target)) - (current.get(key) ?? 0)) * 0.45;
      current.set(key, v);
      for (const [m, i] of targets) (m.morphTargetInfluences as number[])[i] = v;
    };

    const updateVrm = (f: FaceInput) => {
      const closed = 1 - f.blink;
      set('fcl_eye_close', closed);
      const talk = f.mouth;
      set('fcl_mth_a', talk * 0.85);
      set('fcl_mth_o', talk * 0.35 * Math.max(0, Math.sin(f.t * 7)));
      set('fcl_mth_i', talk * 0.25 * Math.max(0, Math.sin(f.t * 5 + 2)));
      set('fcl_mth_u', talk * 0.2 * Math.max(0, Math.sin(f.t * 6 + 1)));
      const smile = Math.max(0, f.smile);
      const frown = Math.max(0, -f.smile);
      set('fcl_all_joy', smile * 0.6);
      set('fcl_all_sorrow', frown * 0.6);
      set('fcl_brw_surprised', f.thinking ? 0.35 : 0.05 + 0.04 * Math.sin(f.t * 0.7));
    };

    const update = (f: FaceInput) => {
      if (isVrm) {
        updateVrm(f);
        return;
      }
      const closed = 1 - f.blink;
      set('eyeBlinkLeft', closed);
      set('eyeBlinkRight', closed);

      set('jawOpen', f.mouth * 0.7);
      set('mouthFunnel', f.mouth * 0.25 * Math.max(0, Math.sin(f.t * 9)));
      set('mouthPucker', f.mouth * 0.15 * Math.max(0, Math.sin(f.t * 6 + 1)));
      set('mouthClose', f.mouth < 0.05 ? 0.05 : 0);

      const smile = Math.max(0, f.smile);
      const frown = Math.max(0, -f.smile);
      set('mouthSmileLeft', smile * 0.7);
      set('mouthSmileRight', smile * 0.7);
      set('cheekSquintLeft', smile * 0.35);
      set('cheekSquintRight', smile * 0.35);
      set('mouthFrownLeft', frown * 0.5);
      set('mouthFrownRight', frown * 0.5);
      set('browInnerUp', (f.thinking ? 0.5 : 0.1) + frown * 0.5 + 0.05 * Math.sin(f.t * 0.7));

      // Emotions: crying/sad, angry, curious, joyful.
      const e = f.emotion ?? '';
      const sad = e === 'sad' || e === 'missing' || e === 'worried' ? 1 : 0;
      const angry = e === 'angry' || e === 'frustrated' ? 1 : 0;
      const curious = e === 'curious' || e === 'thinking' ? 1 : 0;
      const joy = e === 'happy' || e === 'excited' || e === 'joyful' || e === 'affectionate' ? 1 : 0;
      set('browDownLeft', angry * 0.85);
      set('browDownRight', angry * 0.85);
      set('noseSneerLeft', angry * 0.4);
      set('noseSneerRight', angry * 0.4);
      set('mouthPressLeft', angry * 0.5);
      set('mouthPressRight', angry * 0.5);
      set('browInnerUp', 0.1 + sad * 0.9 + curious * 0.6);
      set('browOuterUpLeft', curious * 0.7);
      set('mouthFrownLeft', sad * 0.8);
      set('mouthFrownRight', sad * 0.8);
      set('mouthLowerDownLeft', sad * 0.2);
      set('eyeSquintLeft', joy * 0.3 + sad * 0.35);
      set('eyeSquintRight', joy * 0.3 + sad * 0.35);
      set('mouthSmileLeft', Math.max(smile, joy) * 0.8);
      set('mouthSmileRight', Math.max(smile, joy) * 0.8);
      set('mouthDimpleLeft', joy * 0.4);
      set('mouthDimpleRight', joy * 0.4);
      set('cheekPuff', sad * 0.05);

      const lx = Math.max(0, f.lookX);
      const rx = Math.max(0, -f.lookX);
      set('eyeLookOutRight', lx);
      set('eyeLookInLeft', lx);
      set('eyeLookOutLeft', rx);
      set('eyeLookInRight', rx);
      const up = Math.max(0, f.lookY);
      const down = Math.max(0, -f.lookY);
      set('eyeLookUpLeft', up);
      set('eyeLookUpRight', up);
      set('eyeLookDownLeft', down);
      set('eyeLookDownRight', down);
    };

    return { group, anchor, morphCount, update };
  } catch (e) {
    console.warn('[anima] head load failed', e);
    return null;
  }
}
