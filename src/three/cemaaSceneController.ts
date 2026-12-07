import * as THREE from 'three';
import { EmotionState, getLifeStage } from '../types/cemaa';
import { voiceLevel } from '../voice/voiceLevel';
import type { RealHead } from './realHead';
import type { ArkitHead } from './arkitHead';

export interface SceneUpdateProps {
  xp: number;
  emotion: EmotionState;
  isSpeaking: boolean;
  isThinking: boolean;
  isBorn: boolean;
  isListening?: boolean;
}

interface EmotionPalette {
  primary: THREE.Color;
  secondary: THREE.Color;
  accent: THREE.Color;
  smile: number;
}

const EMOTION_PALETTES: Record<EmotionState, EmotionPalette> = {
  calm: { primary: new THREE.Color('#00E5FF'), secondary: new THREE.Color('#06205E'), accent: new THREE.Color('#9FFBFF'), smile: 0.2 },
  curious: { primary: new THREE.Color('#FFB800'), secondary: new THREE.Color('#5A1A00'), accent: new THREE.Color('#FFF099'), smile: 0.1 },
  affectionate: { primary: new THREE.Color('#FF4785'), secondary: new THREE.Color('#4A0A2C'), accent: new THREE.Color('#FFB3CB'), smile: 0.85 },
  thinking: { primary: new THREE.Color('#A855F7'), secondary: new THREE.Color('#1E0A4A'), accent: new THREE.Color('#E9D5FF'), smile: 0.0 },
  excited: { primary: new THREE.Color('#10F5B0'), secondary: new THREE.Color('#033F3A'), accent: new THREE.Color('#B8FFE6'), smile: 1.0 },
  missing: { primary: new THREE.Color('#FF7849'), secondary: new THREE.Color('#4A0F22'), accent: new THREE.Color('#FFD9B8'), smile: -0.45 },
};

/* ------------------------------ Cyber face -------------------------------- */
// The head is a unit sphere deformed in the vertex shader into a face
// (brow ridge, eye sockets, nose, cheekbones, lips, chin, ears). Normals are
// rebuilt by finite differences, so lighting follows the sculpted features.
// Eyes and mouth are drawn procedurally in the fragment shader (blink, gaze,
// lip-sync, smile) so the whole face is ONE draw call: cheap on mobile.

const FACE_VERTEX = `
  uniform float uTime;
  uniform float uMouth;
  uniform float uSmile;
  uniform float uPulse;
  uniform float uGlitch;

  varying vec3 vP;
  varying vec3 vN;
  varying vec3 vView;

  float g2(float x, float w, float y, float h) {
    return exp(-(pow(x / w, 2.0) + pow(y / h, 2.0)));
  }

  vec3 deform(vec3 p) {
    float front = smoothstep(-0.1, 0.55, p.z);
    float jaw = smoothstep(-0.15, -1.0, p.y);
    vec3 q = p;
    q.x *= 0.80 - 0.30 * jaw;
    q.y *= 1.10;
    q.z *= 0.90 - 0.08 * jaw;

    float ax = abs(p.x);
    float mouthY = -0.47 + uSmile * 0.30 * p.x * p.x;

    float d = 0.0;
    d += 0.17 * g2(p.x, 0.10, p.y + 0.10, 0.27) * front;            // nose
    d += 0.05 * g2(ax - 0.13, 0.07, p.y + 0.30, 0.06) * front;       // nostrils
    d += 0.07 * g2(p.x, 0.60, p.y - 0.34, 0.07) * front;             // brow ridge
    d -= 0.07 * g2(ax - 0.40, 0.15, p.y - 0.20, 0.10) * front;       // eye sockets
    d += 0.05 * g2(ax - 0.52, 0.16, p.y + 0.12, 0.12) * front;       // cheekbones
    d += 0.05 * g2(p.x, 0.28, p.y - mouthY, 0.08) * front;           // lips
    d -= (0.02 + uMouth * 0.10) * g2(p.x, 0.24, p.y - mouthY, 0.018 + uMouth * 0.05) * front; // mouth
    d += 0.06 * g2(p.x, 0.20, p.y + 0.80, 0.12) * front;             // chin
    d += 0.10 * g2(ax - 0.98, 0.12, p.y, 0.20) * exp(-p.z * p.z * 9.0); // ears

    q.y -= uMouth * 0.06 * jaw * front;                              // jaw drop
    return q + p * d;
  }

  void main() {
    vec3 p = position;
    vec3 t1 = normalize(cross(p, vec3(0.0, 1.0, 0.0001)));
    vec3 t2 = normalize(cross(p, t1));
    float e = 0.02;
    vec3 a = deform(p);
    vec3 b = deform(normalize(p + t1 * e));
    vec3 c = deform(normalize(p + t2 * e));
    vec3 n = normalize(cross(b - a, c - a));
    if (dot(n, a) < 0.0) n = -n;

    float slice = step(0.965, fract(sin(floor(p.y * 26.0 + uTime * 14.0)) * 43758.5453));
    a.x += uGlitch * slice * 0.06;
    a *= 1.0 + sin(uTime * 1.6) * 0.008 + uPulse * 0.012;

    vP = p;
    vN = normalize(normalMatrix * n);
    vec4 mv = modelViewMatrix * vec4(a, 1.0);
    vView = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`;

const FACE_FRAGMENT = `
  uniform vec3 uPrimary;
  uniform vec3 uSecondary;
  uniform vec3 uAccent;
  uniform float uTime;
  uniform float uBlink;
  uniform float uPulse;
  uniform float uBorn;
  uniform float uMouth;
  uniform float uSmile;
  uniform float uListen;
  uniform float uAge;
  uniform vec2 uLook;

  varying vec3 vP;
  varying vec3 vN;
  varying vec3 vView;

  void main() {
    vec3 V = normalize(vView);
    vec3 N = normalize(vN);
    float diff = max(dot(N, normalize(vec3(0.35, 0.6, 1.0))), 0.0);
    float soft = smoothstep(0.0, 1.0, diff);
    float fres = pow(1.0 - max(dot(V, N), 0.0), 2.6);

    vec3 skin = vec3(0.97, 0.80, 0.70);
    skin = mix(skin, uPrimary, 0.10);
    vec3 shade = vec3(0.78, 0.55, 0.50);
    vec3 col = mix(shade, skin, 0.35 + 0.65 * soft);
    col += uPrimary * fres * 0.45;

    float front = smoothstep(0.12, 0.38, vP.z);

    float hairLine = 0.58 - 0.10 * abs(vP.x) + 0.05 * sin(vP.x * 9.0);
    float hair = max(smoothstep(hairLine - 0.02, hairLine + 0.02, vP.y),
                     smoothstep(0.05, -0.2, vP.z) * step(-0.55, vP.y));
    vec3 hairCol = mix(vec3(0.16, 0.10, 0.09), vec3(0.72, 0.72, 0.75), uAge);
    hairCol *= 0.55 + 0.7 * soft;
    hairCol += vec3(0.1) * pow(soft, 6.0);
    col = mix(col, hairCol, hair);

    float bl = exp(-(pow((abs(vP.x) - 0.46) / 0.14, 2.0) + pow((vP.y + 0.12) / 0.09, 2.0)));
    col = mix(col, vec3(1.0, 0.45, 0.50), bl * front * 0.35 * (1.0 - hair));

    float bx = (abs(vP.x) - 0.40) / 0.17;
    float by = (vP.y - 0.36 - 0.02 * bx - 0.03 * uListen) / 0.022;
    float brow = 1.0 - smoothstep(0.6, 1.0, bx * bx * 0.6 + by * by);
    col = mix(col, vec3(0.20, 0.12, 0.10), brow * front * 0.85);

    float side = vP.x >= 0.0 ? 1.0 : -1.0;
    float ex = (abs(vP.x) - 0.40) / 0.19;
    float ey = (vP.y - 0.20) / (0.125 * max(uBlink, 0.06));
    float eye = 1.0 - smoothstep(0.78, 1.0, ex * ex + ey * ey);
    vec2 ec = vec2(side * (0.40 + uLook.x * 0.05), 0.20 + uLook.y * 0.035);
    float dd = length(vP.xy - ec);
    float iris = 1.0 - smoothstep(0.07, 0.085, dd);
    float pupil = 1.0 - smoothstep(0.034, 0.045, dd);
    float glint = 1.0 - smoothstep(0.012, 0.02, length(vP.xy - ec - vec2(0.025, 0.03)));
    vec3 irisCol = mix(uPrimary * 0.8, vec3(0.05, 0.08, 0.15), smoothstep(0.02, 0.085, dd) * 0.6);
    vec3 eyeCol = mix(vec3(0.98), irisCol, iris);
    eyeCol = mix(eyeCol, vec3(0.02), pupil);
    eyeCol = mix(eyeCol, vec3(1.0), glint);
    col = mix(col, eyeCol, eye * front);
    float r2 = ex * ex + ey * ey;
    float lid = smoothstep(0.82, 1.0, r2) * (1.0 - smoothstep(1.0, 1.25, r2));
    col = mix(col, vec3(0.25, 0.14, 0.12), lid * front * 0.7);
    col += uPrimary * eye * front * uListen * 0.25 * (0.5 + 0.5 * sin(uTime * 8.0)) * iris;

    float mx = vP.x / 0.24;
    float my = (vP.y - (-0.47 + uSmile * 0.30 * vP.x * vP.x)) / (0.014 + uMouth * 0.06);
    float mouth = 1.0 - smoothstep(0.7, 1.0, mx * mx + my * my);
    vec3 lip = vec3(0.86, 0.36, 0.42);
    col = mix(col, mix(lip, vec3(0.30, 0.06, 0.10), clamp(uMouth * 1.6, 0.0, 1.0)), mouth * front);

    float alpha = mix(0.6, 1.0, uBorn);
    gl_FragColor = vec4(col * (1.0 + uPulse * 0.06), alpha);
  }
`;

const BACKDROP_VERTEX = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Falling code columns in three depth layers (far = small and faint).
const BACKDROP_FRAGMENT = `
  uniform float uTime;
  uniform vec3 uColor;
  uniform float uAspect;
  varying vec2 vUv;

  float rnd(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

  float layer(vec2 uv, float cols, float speed, float seed) {
    vec2 g = vec2(uv.x * cols * uAspect, uv.y * cols * 1.7);
    float col = floor(g.x);
    float h = rnd(vec2(col, seed));
    float head = fract(h + uTime * speed * (0.35 + h * 0.6));
    float d = mod(uv.y - head + 1.0, 1.0);
    float trail = exp(-d * (5.0 + h * 6.0));
    vec2 cell = fract(g);
    float glyphOn = step(0.4, rnd(vec2(col, floor(g.y) + floor(uTime * (1.5 + h * 3.0)))));
    float shape = step(abs(cell.x - 0.5), 0.28) * step(abs(cell.y - 0.5), 0.36);
    float tipGlow = exp(-d * 60.0);
    return (trail * 0.55 + tipGlow) * glyphOn * shape;
  }

  void main() {
    vec2 uv = vUv;
    float a = layer(uv, 10.0, 0.16, 1.0) * 0.9
            + layer(uv, 20.0, 0.11, 7.0) * 0.55
            + layer(uv, 38.0, 0.07, 13.0) * 0.30;
    float vig = smoothstep(0.12, 0.62, length((uv - 0.5) * vec2(1.0, 0.9)));
    gl_FragColor = vec4(uColor, clamp(a * vig * 0.55, 0.0, 0.7));
  }
`;

const HALO_VERTEX = `
  varying vec3 vNormal;
  varying vec3 vPosition;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vPosition = mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const HALO_FRAGMENT = `
  uniform vec3 uColorPrimary;
  uniform float uIntensity;
  varying vec3 vNormal;
  varying vec3 vPosition;
  void main() {
    vec3 viewDir = normalize(-vPosition);
    float rim = pow(max(0.72 - dot(vNormal, viewDir), 0.0), 2.8);
    gl_FragColor = vec4(uColorPrimary, clamp(rim * uIntensity, 0.0, 0.7));
  }
`;

const PARTICLE_VERTEX = `
  attribute float aScale;
  attribute float aPhase;
  attribute float aOrbitSpeed;
  attribute float aTier;

  uniform float uTime;
  uniform float uActiveCountRatio;
  uniform float uPulse;
  uniform float uPixelRatio;

  varying float vVisible;
  varying float vGlow;

  void main() {
    vVisible = step(aTier, uActiveCountRatio);
    float angle = uTime * aOrbitSpeed + aPhase;
    vec3 p = position;
    float cosA = cos(angle * 0.3);
    float sinA = sin(angle * 0.3);
    vec3 r = vec3(
      p.x * cosA - p.z * sinA,
      p.y + sin(uTime * 1.2 + aPhase) * 0.12,
      p.x * sinA + p.z * cosA
    );
    r *= 1.0 + sin(uTime * 2.0 + aPhase) * 0.05 + uPulse * 0.12;
    vec4 mv = modelViewMatrix * vec4(r, 1.0);
    gl_Position = projectionMatrix * mv;
    vGlow = 0.55 + 0.45 * sin(uTime * 3.0 + aPhase * 2.0);
    gl_PointSize = vVisible * aScale * (14.0 + uPulse * 10.0) * uPixelRatio * (3.0 / max(-mv.z, 0.5));
  }
`;

const PARTICLE_FRAGMENT = `
  uniform vec3 uColorPrimary;
  uniform vec3 uColorAccent;
  varying float vVisible;
  varying float vGlow;
  void main() {
    if (vVisible < 0.5) discard;
    float dist = length(gl_PointCoord - vec2(0.5));
    if (dist > 0.5) discard;
    float strength = pow(1.0 - dist * 2.0, 1.8);
    gl_FragColor = vec4(mix(uColorPrimary, uColorAccent, vGlow), strength * 0.85);
  }
`;

export class CemaaSceneController {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private rootGroup: THREE.Group;

  private faceMesh: THREE.Mesh;
  private faceMaterial: THREE.ShaderMaterial;
  private haloMesh: THREE.Mesh;
  private haloMaterial: THREE.ShaderMaterial;
  private particleMaterial: THREE.ShaderMaterial;
  private backdropMaterial: THREE.ShaderMaterial;
  private rings: THREE.Mesh[] = [];
  private points: THREE.Points;
  private realHead: RealHead | null = null;
  private arkit: ArkitHead | null = null;
  private arkitY = 0;
  private emotionName: string = 'calm';
  private tmpV = new THREE.Vector3();
  private rimLight: THREE.DirectionalLight;
  private ageIndex = 0;
  private disposables: Array<{ dispose(): void }> = [];

  private readonly maxParticles = 1200;
  private startTime = Date.now();

  private targetPrimary = new THREE.Color('#00E5FF');
  private targetSecondary = new THREE.Color('#06205E');
  private targetAccent = new THREE.Color('#9FFBFF');
  private currentPrimary = new THREE.Color('#00E5FF');
  private currentSecondary = new THREE.Color('#06205E');
  private currentAccent = new THREE.Color('#9FFBFF');

  private targetScale = 0.8;
  private currentScale = 0.5;
  private targetParticleRatio = 0.2;
  private currentParticleRatio = 0.2;
  private activeRingCount = 1;
  private targetSmile = 0.2;
  private currentSmile = 0.2;

  private isSpeaking = false;
  private isThinking = false;
  private isListening = false;
  private isBorn = false;
  private speechPulse = 0;
  private mouth = 0;
  private touchImpulse = 0;
  private targetRotX = 0;
  private targetRotY = 0;
  private lookX = 0;
  private lookY = 0;
  private blink = 1;
  private nextBlinkAt = 2;
  private blinkStart = -1;
  private glitch = 0;
  private lastSecond = 0;

  constructor(renderer: THREE.WebGLRenderer, width: number, height: number) {
    this.renderer = renderer;
    this.renderer.setSize(width, height, false);
    this.renderer.setClearColor(0xf3f5fa, 1);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(46, width / Math.max(height, 1), 0.1, 100);
    this.camera.position.set(0, 0, 4.6);

    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    // Lights (used by the real head; the procedural face is self-lit)
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.5));
    const key = new THREE.DirectionalLight(0xfff0e0, 2.3);
    key.position.set(2.5, 3, 4);
    this.scene.add(key);
    this.rimLight = new THREE.DirectionalLight(0x00e5ff, 1.8);
    this.rimLight.position.set(-3, 1, -2.5);
    this.scene.add(this.rimLight);

    // 1. Cyber face
    const faceGeo = new THREE.SphereGeometry(1, 80, 80);
    this.faceMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uMouth: { value: 0 },
        uSmile: { value: 0.2 },
        uPulse: { value: 0 },
        uGlitch: { value: 0 },
        uBlink: { value: 1 },
        uBorn: { value: 0.3 },
        uListen: { value: 0 },
        uAge: { value: 0 },
        uLook: { value: new THREE.Vector2(0, 0) },
        uPrimary: { value: this.currentPrimary },
        uSecondary: { value: this.currentSecondary },
        uAccent: { value: this.currentAccent },
      },
      vertexShader: FACE_VERTEX,
      fragmentShader: FACE_FRAGMENT,
      transparent: true,
    });
    this.faceMesh = new THREE.Mesh(faceGeo, this.faceMaterial);
    this.rootGroup.add(this.faceMesh);

    // 2. Aura
    const haloGeo = new THREE.SphereGeometry(1.5, 24, 24);
    this.haloMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uColorPrimary: { value: this.currentPrimary },
        uIntensity: { value: 0.5 },
      },
      vertexShader: HALO_VERTEX,
      fragmentShader: HALO_FRAGMENT,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    this.haloMesh = new THREE.Mesh(haloGeo, this.haloMaterial);
    this.haloMesh.scale.set(0.95, 1.2, 1);
    this.rootGroup.add(this.haloMesh);

    // 3. Data-stream particles (grow with life stage)
    const n = this.maxParticles;
    const positions = new Float32Array(n * 3);
    const scales = new Float32Array(n);
    const phases = new Float32Array(n);
    const speeds = new Float32Array(n);
    const tiers = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const radius = 1.6 + Math.pow(Math.random(), 0.8) * 1.9;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = radius * Math.sin(phi) * Math.sin(theta) * 1.15;
      positions[i * 3 + 2] = radius * Math.cos(phi);
      scales[i] = 0.5 + Math.random() * 1.0;
      phases[i] = Math.random() * Math.PI * 2;
      speeds[i] = (0.35 + Math.random() * 0.9) * (Math.random() > 0.5 ? 1 : -1);
      tiers[i] = i / n;
    }
    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    particleGeo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    particleGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    particleGeo.setAttribute('aOrbitSpeed', new THREE.BufferAttribute(speeds, 1));
    particleGeo.setAttribute('aTier', new THREE.BufferAttribute(tiers, 1));
    this.particleMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uActiveCountRatio: { value: 0.2 },
        uPulse: { value: 0 },
        uPixelRatio: { value: 1.5 },
        uColorPrimary: { value: this.currentPrimary },
        uColorAccent: { value: this.currentAccent },
      },
      vertexShader: PARTICLE_VERTEX,
      fragmentShader: PARTICLE_FRAGMENT,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    const points = new THREE.Points(particleGeo, this.particleMaterial);
    points.frustumCulled = false;
    this.points = points;
    this.rootGroup.add(points);

    // 4. Orbiting rings
    for (let r = 0; r < 3; r++) {
      const ringGeo = new THREE.TorusGeometry(1.55 + r * 0.24, 0.008, 6, 90);
      const ringMat = new THREE.MeshBasicMaterial({
        color: this.currentAccent,
        transparent: true,
        opacity: r === 0 ? 0.3 : 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = (Math.PI / 2.4) * (r + 1);
      ring.rotation.y = (Math.PI / 4) * r;
      this.rings.push(ring);
      this.rootGroup.add(ring);
      this.disposables.push(ringGeo, ringMat);
    }

    const bdGeo = new THREE.PlaneGeometry(16, 16);
    this.backdropMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color('#00a6c0') },
        uAspect: { value: 1 },
      },
      vertexShader: BACKDROP_VERTEX,
      fragmentShader: BACKDROP_FRAGMENT,
      transparent: true,
      depthWrite: false,
    });
    const backdrop = new THREE.Mesh(bdGeo, this.backdropMaterial);
    backdrop.position.z = -3.2;
    backdrop.renderOrder = -1;
    this.scene.add(backdrop);
    this.haloMesh.visible = false;
    this.points.visible = false;
    this.rings.forEach((r) => (r.visible = false));
    this.disposables.push(bdGeo, this.backdropMaterial);

    this.disposables.push(faceGeo, this.faceMaterial, haloGeo, this.haloMaterial, particleGeo, this.particleMaterial);
  }

  /** Photoreal blendshape head (preferred over the scan when its model file exists). */
  public attachArkitHead(h: ArkitHead): void {
    this.arkit = h;
    this.rootGroup.add(h.group);
    if (this.realHead) this.realHead.group.visible = false;
    this.faceMesh.visible = false;
    this.haloMesh.visible = false;
    this.points.visible = false;
    this.rings.forEach((r) => (r.visible = false));
  }

  /** Swaps the procedural face for the scanned human head. */
  public attachRealHead(h: RealHead): void {
    this.realHead = h;
    this.rootGroup.add(h.group);
    if (this.arkit) h.group.visible = false;
    this.faceMesh.visible = false;
    this.haloMesh.visible = false;
    this.points.visible = false;
    this.rings.forEach((r) => (r.visible = false));
  }

  public setPixelRatio(pr: number): void {
    this.particleMaterial.uniforms.uPixelRatio.value = pr;
  }

  public updateState(props: SceneUpdateProps): void {
    const stage = getLifeStage(props.xp);
    const palette = EMOTION_PALETTES[props.emotion] || EMOTION_PALETTES.calm;
    this.targetPrimary.copy(palette.primary);
    this.targetSecondary.copy(palette.secondary);
    this.targetAccent.copy(palette.accent);
    this.targetSmile = palette.smile;

    this.emotionName = props.emotion;
    this.isBorn = props.isBorn;
    this.isSpeaking = props.isSpeaking;
    this.isThinking = props.isThinking;
    this.isListening = Boolean(props.isListening);

    this.ageIndex = stage.index;
    this.targetScale = props.isBorn ? 0.95 + stage.index * 0.07 : 0.9;
    this.targetParticleRatio = props.isBorn ? 0.25 + (stage.index / 3) * 0.75 : 0.1;
    this.activeRingCount = props.isBorn ? Math.min(3, stage.ringCount) : 1;
  }

  /** True while something is animating fast; the canvas throttles to ~30fps otherwise. */
  public needsFullRate(): boolean {
    return this.isSpeaking || this.isThinking || this.isListening || this.touchImpulse > 0.05;
  }

  public triggerTouch(normX: number, normY: number): void {
    this.touchImpulse = 1.0;
    this.targetRotY = normX * 0.5;
    this.targetRotX = normY * 0.35;
    this.lookX = normX;
    this.lookY = -normY;
    this.glitch = 1;
  }

  public resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  public renderFrame(): void {
    const t = (Date.now() - this.startTime) * 0.001;
    const u = this.faceMaterial.uniforms;

    this.currentPrimary.lerp(this.targetPrimary, 0.05);
    this.currentSecondary.lerp(this.targetSecondary, 0.05);
    this.currentAccent.lerp(this.targetAccent, 0.05);
    this.currentScale += (this.targetScale - this.currentScale) * 0.05;
    this.currentParticleRatio += (this.targetParticleRatio - this.currentParticleRatio) * 0.03;
    this.currentSmile += (this.targetSmile - this.currentSmile) * 0.06;

    // speech / thinking energy
    const targetPulse = this.isSpeaking
      ? 0.5 + Math.abs(Math.sin(t * 11)) * 0.5
      : this.isThinking
      ? 0.3 + Math.sin(t * 5.5) * 0.15
      : 0.05;
    this.speechPulse += (targetPulse - this.speechPulse) * 0.15;
    this.touchImpulse *= 0.93;

    // lip-sync: mouth opens in syllable-like bursts while speaking
    const targetMouth = voiceLevel.active
      ? voiceLevel.value
      : this.isSpeaking
      ? Math.max(0, Math.sin(t * 13) * 0.5 + Math.sin(t * 7.3) * 0.35 + 0.35)
      : 0;
    this.mouth += (targetMouth - this.mouth) * 0.35;

    // blink
    if (t > this.nextBlinkAt && this.blinkStart < 0) this.blinkStart = t;
    if (this.blinkStart >= 0) {
      const k = (t - this.blinkStart) / 0.16;
      this.blink = k >= 1 ? 1 : Math.abs(1 - 2 * k) ;
      if (k >= 1) {
        this.blinkStart = -1;
        this.nextBlinkAt = t + 1.8 + Math.random() * 3.5;
        this.blink = 1;
      }
    }

    // gaze: drifts lazily, looks up when thinking, follows touch
    if (Math.floor(t * 0.5) !== this.lastSecond) {
      this.lastSecond = Math.floor(t * 0.5);
      if (this.touchImpulse < 0.1) {
        this.lookX = (Math.random() - 0.5) * 0.9;
        this.lookY = this.isThinking ? 0.7 : (Math.random() - 0.5) * 0.5;
      }
    }
    const look = u.uLook.value as THREE.Vector2;
    look.x += (this.lookX - look.x) * 0.08;
    look.y += (this.lookY - look.y) * 0.08;

    this.glitch *= 0.9;

    u.uTime.value = t;
    u.uMouth.value = this.mouth;
    u.uSmile.value = this.currentSmile;
    u.uPulse.value = this.speechPulse;
    u.uGlitch.value = this.glitch * 0.8 + (this.isThinking ? 0.15 : 0);
    u.uBlink.value = this.blink;
    u.uListen.value += ((this.isListening ? 1 : 0) - u.uListen.value) * 0.15;
    u.uBorn.value += ((this.isBorn ? 1 : 0.35) - u.uBorn.value) * 0.05;

    this.backdropMaterial.uniforms.uTime.value = t;
    this.backdropMaterial.uniforms.uColor.value.copy(this.currentPrimary).multiplyScalar(0.75);
    this.backdropMaterial.uniforms.uAspect.value = this.camera.aspect;
    u.uAge.value = this.ageIndex / 3;
    this.haloMaterial.uniforms.uIntensity.value = 0.45 + this.speechPulse * 0.4 + this.touchImpulse * 0.3;

    const pu = this.particleMaterial.uniforms;
    pu.uTime.value = t;
    pu.uActiveCountRatio.value = this.currentParticleRatio;
    pu.uPulse.value = this.speechPulse;

    if (this.arkit) {
      const sc = Math.max(0.6, this.currentScale) * 0.95;
      this.arkit.group.scale.setScalar(sc);
      // Keep the face in the upper third: measure where it lands on screen and nudge.
      this.arkit.anchor.getWorldPosition(this.tmpV);
      this.tmpV.project(this.camera);
      const err = this.tmpV.y - 0.38;
      this.arkitY -= err * 0.6;
      this.arkitY = Math.max(-60, Math.min(60, this.arkitY));
      this.arkit.group.position.y = this.arkitY;
      const look = u.uLook.value as THREE.Vector2;
      this.arkit.update({
        t,
        mouth: this.mouth,
        blink: this.blink,
        smile: this.currentSmile,
        lookX: look.x,
        lookY: look.y,
        thinking: this.isThinking,
        emotion: this.emotionName,
      });
      this.rimLight.color.set(0xfff4ea);
      this.rimLight.intensity = 0.9;
    } else if (this.realHead) {
      const h = this.realHead;
      h.uniforms.uMouth.value = Math.min(1, this.mouth * 1.1);
      const sc = Math.max(0.6, this.currentScale) * 1.55;
      h.group.scale.setScalar(sc);
      h.group.position.y = -0.32 * sc;
      // ageing: skin loses colour and gains relief with life stage
      const age = this.ageIndex / 3;
      h.material.normalScale.setScalar(0.7 + age * 0.9);
      const g = 1 - age * 0.12;
      h.material.color.setRGB(g, g * (1 - age * 0.02), g * (1 - age * 0.05));
      this.rimLight.color.copy(this.currentPrimary);
    }
    this.faceMesh.scale.setScalar(this.currentScale * 1.15);
    this.haloMesh.scale.set(
      0.95 * this.currentScale,
      1.2 * this.currentScale * (1 + this.speechPulse * 0.08),
      this.currentScale
    );

    for (let i = 0; i < this.rings.length && !this.realHead; i++) {
      const ring = this.rings[i];
      const mat = ring.material as THREE.MeshBasicMaterial;
      mat.color.copy(this.currentAccent);
      const target = 0;
      mat.opacity += (target - mat.opacity) * 0.05;
      ring.visible = mat.opacity > 0.01;
      ring.scale.setScalar(this.currentScale);
      ring.rotation.z += 0.004 * (i % 2 === 0 ? 1 : -1) * (1 + i * 0.35);
      ring.rotation.x += 0.001 * (i + 1);
    }

    // float + gentle head sway following touch
    this.rootGroup.position.y = Math.sin(t * 1.1) * 0.07;
    this.rootGroup.rotation.y +=
      (this.targetRotY + Math.sin(t * 0.4) * 0.14 - this.rootGroup.rotation.y) * 0.06;
    this.rootGroup.rotation.x += (this.targetRotX + Math.sin(t * 0.3) * 0.04 - this.rootGroup.rotation.x) * 0.06;
    this.targetRotX *= 0.97;
    this.targetRotY *= 0.97;

    this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
    this.renderer.dispose();
  }
}
