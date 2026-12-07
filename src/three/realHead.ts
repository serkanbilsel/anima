import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Asset } from 'expo-asset';
import { Platform } from 'react-native';

/**
 * Loads the scanned human head ("Infinite" 3D head scan by Lee Perry-Smith,
 * CC BY 3.0, www.triplegangers.com). Returns null if anything fails so the
 * procedural face stays as a fallback.
 */

/* eslint-disable @typescript-eslint/no-require-imports */
const GLB = require('../../assets/head/LeePerrySmith.glb');
const TEX_COLOR = require('../../assets/head/Map-COL.jpg');
const TEX_SPEC = require('../../assets/head/Map-SPEC.jpg');
const TEX_NORMAL = require('../../assets/head/Infinite-Level_02_Tangent_SmoothUV.jpg');
/* eslint-enable @typescript-eslint/no-require-imports */

export interface RealHead {
  group: THREE.Group;
  material: THREE.MeshPhongMaterial;
  uniforms: { uMouth: { value: number }; uJawY: { value: number }; uJawRange: { value: number } };
  height: number;
}

async function localUri(mod: number): Promise<{ uri: string; asset: Asset }> {
  const asset = Asset.fromModule(mod);
  await asset.downloadAsync();
  return { uri: asset.localUri ?? asset.uri, asset };
}

async function loadTexture(mod: number, srgb: boolean): Promise<THREE.Texture> {
  const { uri, asset } = await localUri(mod);
  if (Platform.OS === 'web') {
    const tex = await new THREE.TextureLoader().loadAsync(uri);
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  // expo-gl uploads asset objects directly (same approach as expo-three)
  const tex = new THREE.Texture();
  (tex as any).isDataTexture = true;
  (tex as any).image = { data: asset, width: asset.width ?? 1024, height: asset.height ?? 1024 };
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export async function loadRealHead(): Promise<RealHead | null> {
  try {
    if (typeof navigator !== 'undefined' && !(navigator as any).userAgent) {
      (navigator as any).userAgent = 'ReactNative';
    }
    const { uri } = await localUri(GLB);
    const buf = await (await fetch(uri)).arrayBuffer();
    const gltf: any = await new Promise((resolve, reject) =>
      new GLTFLoader().parse(buf, '', resolve, reject)
    );

    let mesh: THREE.Mesh | null = null;
    gltf.scene.traverse((o: THREE.Object3D) => {
      if ((o as THREE.Mesh).isMesh && !mesh) mesh = o as THREE.Mesh;
    });
    if (!mesh) return null;
    const head = mesh as THREE.Mesh;

    const [map, spec, normal] = await Promise.all([
      loadTexture(TEX_COLOR, true),
      loadTexture(TEX_SPEC, false),
      loadTexture(TEX_NORMAL, false),
    ]);

    const geo = head.geometry;
    geo.computeBoundingBox();
    const box = geo.boundingBox as THREE.Box3;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const k = 2.4 / size.y; // normalise head height
    const uniforms = {
      uMouth: { value: 0 },
      uJawY: { value: (box.min.y + size.y * 0.3) },
      uJawRange: { value: size.y * 0.16 },
    };

    const material = new THREE.MeshPhongMaterial({
      color: 0xffffff,
      map,
      specularMap: spec,
      normalMap: normal,
      normalScale: new THREE.Vector2(0.9, 0.9),
      specular: 0x222222,
      shininess: 25,
    });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uMouth = uniforms.uMouth;
      shader.uniforms.uJawY = uniforms.uJawY;
      shader.uniforms.uJawRange = uniforms.uJawRange;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uMouth;\nuniform float uJawY;\nuniform float uJawRange;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          // jaw drop: everything below the mouth line follows the jaw smoothly
          float jaw = smoothstep(uJawY + uJawRange, uJawY - uJawRange, position.y);
          transformed.y -= jaw * uMouth * uJawRange * 0.55;
          transformed.z -= jaw * uMouth * uJawRange * 0.15;`
        );
    };
    head.material = material;

    const group = new THREE.Group();
    head.position.set(-center.x, -center.y, -center.z);
    const holder = new THREE.Group();
    holder.add(head);
    holder.scale.setScalar(k);
    group.add(holder);
    return { group, material, uniforms: { uMouth: uniforms.uMouth, uJawY: uniforms.uJawY, uJawRange: uniforms.uJawRange }, height: 2.4 };
  } catch {
    return null;
  }
}
