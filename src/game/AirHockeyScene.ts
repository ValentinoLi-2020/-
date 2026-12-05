import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  CORNER_RADIUS,
  GOAL_DEPTH,
  GOAL_HALF_WIDTH,
  GOAL_POST_RADIUS,
  type GlowQuality,
  HALF_L,
  HALF_W,
  MALLET_BASE_HEIGHT,
  MALLET_KNOB_HEIGHT,
  MALLET_RADIUS,
  PALETTE,
  PUCK_HEIGHT,
  PUCK_RADIUS,
  TABLE_LENGTH,
  TABLE_WIDTH,
  type Vec2,
  WALL_HEIGHT,
  WALL_THICKNESS,
} from './constants';

interface SparkParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  colorHex: number;
}

const MAX_SPARKS = 110;
const TRAIL_COUNT = 8;

// Module-scoped scratch helpers (zero GC in render loop)
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

function detectSoftwareGl(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const hasCoarse =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const maxTouch = typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0;
  return hasCoarse || maxTouch > 1;
}

/**
 * Full 3D Physical Tabletop Air Hockey Three.js scene engineered for buttery-smooth
 * 60/120fps on iPadOS Safari: lightweight lighting (zero per-frame shadow-map passes,
 * zero per-pixel bump derivatives, adaptive Retina pixel-ratio capping), baked table
 * rail depth shading, shared radial contact shadows, pooled sparks/trails, and exact
 * top-down low-FOV camera framing.
 */
export class AirHockeyScene {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly isSoftwareGl: boolean;
  private readonly isTouchDevice: boolean;

  private readonly container: HTMLElement;
  private glowQuality: GlowQuality = 'high';
  private readonly handleContextLost = (e: Event): void => {
    e.preventDefault();
  };

  // Shared contact shadow texture (created once, reused by P1, P2, puck)
  private readonly sharedShadowTex: THREE.CanvasTexture;

  // Hero actors (composite THREE.Group)
  private readonly puckGroup: THREE.Group;
  private readonly puckCoreMat: THREE.MeshStandardMaterial;
  private readonly puckGlowMat: THREE.MeshBasicMaterial;

  private readonly p1MalletGroup: THREE.Group;
  private readonly p1NeonMat: THREE.MeshStandardMaterial;
  private readonly p2MalletGroup: THREE.Group;
  private readonly p2NeonMat: THREE.MeshStandardMaterial;

  // Goal pocket neon strips for goal flash effects
  private readonly northGoalMat: THREE.MeshStandardMaterial;
  private readonly southGoalMat: THREE.MeshStandardMaterial;

  // Pooled puck trail ghosts
  private readonly trailMeshes: THREE.Mesh[] = [];
  private readonly trailHistory: Vec2[] = [];
  private trailTimer = 0;

  // Pooled impact sparks (InstancedMesh)
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparks: SparkParticle[] = [];
  private sparkCursor = 0;
  private activeSparkCount = 0;

  // Debug 3D raycast target overlays
  private readonly debugGroup: THREE.Group;
  private readonly debugP1Ring: THREE.Mesh;
  private readonly debugP2Ring: THREE.Mesh;
  private readonly debugP1Line: THREE.Line;
  private readonly debugP2Line: THREE.Line;

  // Camera framing & juice state
  private baseCameraHeight = 38;
  private cameraDirty = true;
  private shakeTrauma = 0;
  private p1Flash = 0;
  private p2Flash = 0;
  private puckFlash = 0;
  private northGoalFlash = 0;
  private southGoalFlash = 0;
  private titleShowcaseBlend = 1; // 1 = subtle tilted title view, 0 = exact 1:1 top-down gameplay
  private showcaseClock = 0;

  // Disposable resource tracking
  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor(container: HTMLElement) {
    this.container = container;
    this.isSoftwareGl = detectSoftwareGl();
    this.isTouchDevice = detectTouchDevice();

    // 1. Direct hardware-MSAA WebGLRenderer with ACESFilmic tone mapping.
    // Real-time shadow maps are disabled in favor of crisp radial contact shadow discs +
    // baked inner-rail tabletop shading, eliminating a full extra render pass & 9-tap PCF
    // shader per pixel on iPadOS Safari.
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.setPixelRatio(this.computeTargetPixelRatio('high'));
    this.renderer.shadowMap.enabled = false;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.setAttribute('data-testid', 'air-hockey-canvas');
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost, false);

    container.appendChild(this.renderer.domElement);

    // 2. Scene & lightweight RoomEnvironment (sampled only by rails/posts/mallets/puck, NOT tabletop/surround)
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(PALETTE.bgHex);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = envTex;
    this.scene.environmentIntensity = 0.45;
    this.disposables.push(envTex);
    pmrem.dispose();

    // Shared soft radial shadow disc texture
    this.sharedShadowTex = this.createRadialShadowTexture();
    this.disposables.push(this.sharedShadowTex);

    // 3. Top-down low-FOV PerspectiveCamera (32 deg)
    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    this.camera = new THREE.PerspectiveCamera(32, width / height, 0.5, 160);
    this.camera.up.set(0, 0, -1); // -Z (North / P2) at top, +Z (South / P1) at bottom

    // 4. Streamlined 2-light rig (1 Hemisphere + 1 Directional key — zero dynamic PointLight overhead)
    this.setupLighting();

    // 5. Build studio floor, white perforated tabletop, beveled rounded walls, goal pockets & posts
    const { northGoalMat, southGoalMat } = this.buildArena();
    this.northGoalMat = northGoalMat;
    this.southGoalMat = southGoalMat;

    // 6. Build composite multi-part mallets & puck
    const p1 = this.buildMallet(PALETTE.p1CyanHex, PALETTE.p1CyanDark);
    this.p1MalletGroup = p1.group;
    this.p1NeonMat = p1.neonMat;
    this.scene.add(this.p1MalletGroup);

    const p2 = this.buildMallet(PALETTE.p2MagentaHex, PALETTE.p2MagentaDark);
    this.p2MalletGroup = p2.group;
    this.p2NeonMat = p2.neonMat;
    this.scene.add(this.p2MalletGroup);

    const puckBuilt = this.buildPuck();
    this.puckGroup = puckBuilt.group;
    this.puckCoreMat = puckBuilt.coreMat;
    this.puckGlowMat = puckBuilt.glowMat;
    this.scene.add(this.puckGroup);

    // 7. Pooled puck motion trail
    this.initTrail();

    // 8. Pooled InstancedMesh spark particles
    this.sparkMesh = this.initSparks();
    this.scene.add(this.sparkMesh);

    // 9. 3D Debug raycast target rings
    const debug = this.buildDebugOverlays();
    this.debugGroup = debug.group;
    this.debugP1Ring = debug.p1Ring;
    this.debugP2Ring = debug.p2Ring;
    this.debugP1Line = debug.p1Line;
    this.debugP2Line = debug.p2Line;
    this.debugGroup.visible = false;
    this.scene.add(this.debugGroup);

    this.resize(width, height);

    // Pre-warm shaders on GPU
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
  }

  private computeTargetPixelRatio(quality: GlowQuality): number {
    if (this.isSoftwareGl) return 1;
    const dpr = window.devicePixelRatio || 1;
    if (this.isTouchDevice) {
      // Cap iPad Retina DPR to 1.35 (high) or 1.0 (performance) to cut fragment fill-rate by >50%
      return quality === 'high' ? Math.min(dpr, 1.35) : 1;
    }
    return quality === 'high' ? Math.min(dpr, 2) : Math.min(dpr, 1.25);
  }

  public setGlowQuality(quality: GlowQuality): void {
    if (this.glowQuality === quality) return;
    this.glowQuality = quality;
    if (this.isSoftwareGl) return;

    this.renderer.setPixelRatio(this.computeTargetPixelRatio(quality));
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    this.renderer.setSize(w, h, false);
  }

  public setDebugVisible(visible: boolean): void {
    this.debugGroup.visible = visible;
  }

  public setTitleShowcase(isTitle: boolean): void {
    if (!isTitle) {
      // Snap immediately to exact 1:1 top-down perspective when entering gameplay
      // so initial touch raycasting has zero parallax offset.
      this.titleShowcaseBlend = 0;
      this.cameraDirty = true;
      this.applyCameraTransform();
    } else {
      this.titleShowcaseBlend = 1;
      this.cameraDirty = true;
    }
  }

  public resize(width: number, height: number): void {
    const w = Math.max(width, 1);
    const h = Math.max(height, 1);
    const aspect = w / h;

    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();

    // Compute exact height so full table + beveled outer chassis + comfortable iPad finger margins fit cleanly
    const vFovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const halfTan = Math.tan(vFovRad * 0.5);

    const isPortrait = h >= w;
    // Extra side margin in portrait for edge score digits; comfortable top/bottom margin in landscape
    const framedWidth = TABLE_WIDTH + WALL_THICKNESS * 2 + (isPortrait ? 2.4 : 3.2);
    const framedLength = TABLE_LENGTH + WALL_THICKNESS * 2 + GOAL_DEPTH * 2 + (isPortrait ? 1.8 : 1.4);

    const hForLength = (framedLength * 0.5) / halfTan;
    const hForWidth = (framedWidth * 0.5) / (halfTan * aspect);

    this.baseCameraHeight = Math.max(hForLength, hForWidth);

    this.renderer.setSize(w, h, false);
    this.cameraDirty = true;
    this.applyCameraTransform();
  }

  private applyCameraTransform(): void {
    // Decaying trauma^2 camera shake
    const shakeAmt = this.shakeTrauma * this.shakeTrauma * 0.42;
    const shakeX = shakeAmt > 0.001 ? (Math.sin(this.showcaseClock * 63.7) * 0.7 + Math.cos(this.showcaseClock * 97.1) * 0.3) * shakeAmt : 0;
    const shakeZ = shakeAmt > 0.001 ? (Math.cos(this.showcaseClock * 71.3) * 0.7 + Math.sin(this.showcaseClock * 89.9) * 0.3) * shakeAmt : 0;

    if (this.titleShowcaseBlend > 0.001) {
      // Gentle cinematic tilt on title screen to highlight 3D bevels and mallet depth
      const driftX = Math.sin(this.showcaseClock * 0.45) * 1.4 * this.titleShowcaseBlend;
      const tiltZ = 4.6 * this.titleShowcaseBlend;
      const height = this.baseCameraHeight * (1 - 0.05 * this.titleShowcaseBlend);
      this.camera.up.set(0, 0, -1);
      this.camera.position.set(driftX + shakeX, height, tiltZ + shakeZ);
      this.camera.lookAt(0, 0, 0);
    } else {
      // Exact top-down low-FOV tabletop camera (virtually 1:1 finger-to-mallet alignment)
      this.camera.up.set(0, 0, -1);
      this.camera.position.set(shakeX, this.baseCameraHeight, shakeZ);
      this.camera.lookAt(shakeX * 0.25, 0, shakeZ * 0.25);
    }
    this.camera.updateMatrixWorld();
    this.cameraDirty = false;
  }

  public addCameraShake(amount: number): void {
    this.shakeTrauma = Math.min(1, this.shakeTrauma + amount);
    this.cameraDirty = true;
  }

  public triggerMalletFlash(player: 1 | 2, intensity: number): void {
    if (player === 1) {
      this.p1Flash = Math.min(1, Math.max(this.p1Flash, 0.45 + intensity * 0.55));
    } else {
      this.p2Flash = Math.min(1, Math.max(this.p2Flash, 0.45 + intensity * 0.55));
    }
    this.puckFlash = Math.min(1, Math.max(this.puckFlash, 0.4 + intensity * 0.6));
  }

  public triggerGoalEffect(scoringPlayer: 1 | 2, goalX: number, goalZ: number): void {
    const color = scoringPlayer === 1 ? PALETTE.p1CyanHex : PALETTE.p2MagentaHex;
    // Flash the scored goal pocket
    if (scoringPlayer === 1) {
      this.northGoalFlash = 1.0;
    } else {
      this.southGoalFlash = 1.0;
    }
    this.addCameraShake(0.75);
    // Celebratory directional spark fountain out of the goal mouth
    const inwardNz = scoringPlayer === 1 ? 1 : -1;
    this.spawnSparks(goalX, goalZ, 0, inwardNz, 38, color, 1.0);
    this.spawnSparks(goalX, goalZ, 0, inwardNz, 16, PALETTE.puckCoreHex, 0.85);
  }

  public spawnSparks(
    x: number,
    z: number,
    nx: number,
    nz: number,
    count: number,
    colorHex: number,
    intensity: number,
  ): void {
    const baseAngle = Math.atan2(nz, nx);
    for (let i = 0; i < count; i++) {
      const p = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;

      const spread = (Math.random() - 0.5) * Math.PI * 1.15;
      const angle = baseAngle + spread;
      const speed = (4.5 + Math.random() * 11.5) * (0.55 + intensity * 0.75);

      if (!p.active) {
        this.activeSparkCount += 1;
      }
      p.active = true;
      p.x = x;
      p.y = 0.22 + Math.random() * 0.1;
      p.z = z;
      p.vx = Math.cos(angle) * speed;
      p.vy = 1.8 + Math.random() * 3.6;
      p.vz = Math.sin(angle) * speed;
      p.life = 0;
      p.maxLife = 0.2 + Math.random() * 0.28;
      p.size = 0.042 + Math.random() * 0.048;
      p.colorHex = colorHex;
    }
  }

  public resetTrail(x: number, z: number): void {
    for (let i = 0; i < TRAIL_COUNT; i++) {
      this.trailHistory[i].x = x;
      this.trailHistory[i].z = z;
      this.trailMeshes[i].visible = false;
    }
  }

  /**
   * Synchronizes all 3D meshes, trails, lights, sparks, flashes, and debug gizmos
   * with the physics simulation state, then renders a frame.
   */
  public syncAndRender(
    dt: number,
    puck: Vec2,
    puckSpeed: number,
    p1: Vec2,
    p2: Vec2,
    p1RawHit: Vec2 | null,
    p2RawHit: Vec2 | null,
    puckVisible = true,
  ): void {
    this.showcaseClock += dt;

    // Position hero 3D actors
    this.p1MalletGroup.position.set(p1.x, 0, p1.z);
    this.p2MalletGroup.position.set(p2.x, 0, p2.z);

    this.puckGroup.visible = puckVisible;
    this.puckGroup.position.set(puck.x, 0, puck.z);

    // Lightweight speed/impact glow ring under the blue puck (zero PointLight cost)
    const speedNorm = Math.min(1, puckSpeed / 32);
    this.puckGlowMat.opacity = puckVisible ? 0.14 + speedNorm * 0.24 + this.puckFlash * 0.34 : 0;

    // Decay hit flashes & goal flashes
    const decayFast = Math.exp(-12 * dt);
    const decayGoal = Math.exp(-3.2 * dt);
    this.p1Flash *= decayFast;
    this.p2Flash *= decayFast;
    this.puckFlash *= decayFast;
    this.northGoalFlash *= decayGoal;
    this.southGoalFlash *= decayGoal;

    const hadShake = this.shakeTrauma > 0.001;
    if (hadShake) {
      this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 2.2);
      this.cameraDirty = true;
    }

    // Subtle physical specular/emissive impact feedback on bright tabletop
    this.p1NeonMat.emissiveIntensity = 0.18 + this.p1Flash * 1.1;
    this.p2NeonMat.emissiveIntensity = 0.18 + this.p2Flash * 1.1;
    this.puckCoreMat.emissiveIntensity = 0.22 + speedNorm * 0.28 + this.puckFlash * 1.2;

    this.northGoalMat.emissiveIntensity = 0.45 + this.northGoalFlash * 2.4;
    this.southGoalMat.emissiveIntensity = 0.45 + this.southGoalFlash * 2.4;

    // Update pooled puck trail
    this.updateTrail(dt, puck, puckSpeed, puckVisible);

    // Update pooled spark particles (O(1) early-out when idle)
    if (this.activeSparkCount > 0) {
      this.updateSparks(dt);
    }

    // Update 3D debug raycast rings if active
    if (this.debugGroup.visible) {
      this.updateDebugOverlays(p1, p2, p1RawHit, p2RawHit);
    }

    // Only recompute camera matrix when title drift, shake, or resize changed it
    if (this.titleShowcaseBlend > 0.001 || this.cameraDirty) {
      this.applyCameraTransform();
    }

    // Direct ACESFilmic MSAA render (identical crisp output on GPU and software WebGL)
    this.renderer.render(this.scene, this.camera);
  }

  private updateTrail(dt: number, puck: Vec2, puckSpeed: number, puckVisible: boolean): void {
    this.trailTimer += dt;
    if (this.trailTimer >= 0.014) {
      this.trailTimer = 0;
      for (let i = TRAIL_COUNT - 1; i > 0; i--) {
        this.trailHistory[i].x = this.trailHistory[i - 1].x;
        this.trailHistory[i].z = this.trailHistory[i - 1].z;
      }
      this.trailHistory[0].x = puck.x;
      this.trailHistory[0].z = puck.z;
    }

    const showTrail = puckVisible && puckSpeed > 6.5;
    const speedFactor = Math.min(1, (puckSpeed - 6.5) / 24);

    for (let i = 0; i < TRAIL_COUNT; i++) {
      const mesh = this.trailMeshes[i];
      if (!showTrail) {
        mesh.visible = false;
        continue;
      }
      const frac = 1 - (i + 1) / (TRAIL_COUNT + 1);
      mesh.visible = true;
      mesh.position.set(this.trailHistory[i].x, 0.035, this.trailHistory[i].z);
      const scale = 0.45 + frac * 0.52;
      mesh.scale.set(scale, 1, scale);
      (mesh.material as THREE.MeshBasicMaterial).opacity = frac * frac * 0.36 * speedFactor;
    }
  }

  private updateSparks(dt: number): void {
    let anyChanged = false;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const p = this.sparks[i];
      if (!p.active) continue;
      anyChanged = true;

      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.activeSparkCount = Math.max(0, this.activeSparkCount - 1);
        _dummy.position.set(0, -100, 0);
        _dummy.scale.set(0.0001, 0.0001, 0.0001);
        _dummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy -= 14.0 * dt;
      if (p.y < 0.06) {
        p.y = 0.06;
        p.vy = Math.abs(p.vy) * 0.42;
      }
      p.vx *= Math.exp(-3.4 * dt);
      p.vz *= Math.exp(-3.4 * dt);

      const t = 1 - p.life / p.maxLife;
      const scale = p.size * (0.35 + t * 0.95);
      const heading = Math.atan2(p.vx, p.vz);
      _dummy.position.set(p.x, p.y, p.z);
      _dummy.rotation.set(0, heading, 0);
      _dummy.scale.set(scale * 0.52, scale * 0.52, scale * 2.8);
      _dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, _dummy.matrix);
      _color.setHex(p.colorHex);
      this.sparkMesh.setColorAt(i, _color);
    }

    if (anyChanged) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkMesh.instanceColor) {
        this.sparkMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  private updateDebugOverlays(
    p1: Vec2,
    p2: Vec2,
    p1RawHit: Vec2 | null,
    p2RawHit: Vec2 | null,
  ): void {
    if (p1RawHit) {
      this.debugP1Ring.visible = true;
      this.debugP1Ring.position.set(p1RawHit.x, 0.05, p1RawHit.z);
      this.debugP1Line.visible = true;
      const pos = this.debugP1Line.geometry.attributes.position as THREE.BufferAttribute;
      pos.setXYZ(0, p1.x, 0.06, p1.z);
      pos.setXYZ(1, p1RawHit.x, 0.06, p1RawHit.z);
      pos.needsUpdate = true;
    } else {
      this.debugP1Ring.visible = false;
      this.debugP1Line.visible = false;
    }

    if (p2RawHit) {
      this.debugP2Ring.visible = true;
      this.debugP2Ring.position.set(p2RawHit.x, 0.05, p2RawHit.z);
      this.debugP2Line.visible = true;
      const pos = this.debugP2Line.geometry.attributes.position as THREE.BufferAttribute;
      pos.setXYZ(0, p2.x, 0.06, p2.z);
      pos.setXYZ(1, p2RawHit.x, 0.06, p2RawHit.z);
      pos.needsUpdate = true;
    } else {
      this.debugP2Ring.visible = false;
      this.debugP2Line.visible = false;
    }
  }

  private setupLighting(): void {
    // Streamlined 2-light studio rig (zero PointLights, zero shadow-map passes)
    // for maximum frame-rate stability on iPadOS Safari.
    const hemi = new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 0.88);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfffaf0, 0.86);
    key.position.set(8.5, 24, 7.5);
    this.scene.add(key);
  }

  private buildArena(): {
    northGoalMat: THREE.MeshStandardMaterial;
    southGoalMat: THREE.MeshStandardMaterial;
  } {
    const arenaGroup = new THREE.Group();

    // 1. Flat cool-slate studio surround (MeshBasicMaterial = zero lighting/IBL fragment math on outer screen!)
    const surroundGeo = new THREE.PlaneGeometry(90, 90);
    const surroundMat = new THREE.MeshBasicMaterial({
      color: 0xd0dbe8,
    });
    const surround = new THREE.Mesh(surroundGeo, surroundMat);
    surround.rotation.x = -Math.PI / 2;
    surround.position.y = -0.52;
    arenaGroup.add(surround);
    this.disposables.push(surroundGeo, surroundMat);

    // 2. Procedural white air-hockey tabletop surface (MeshLambertMaterial: matte Formica finish,
    // zero GGX PBR / bump derivative overhead across millions of pixels, zero white specular glare!)
    const tableTex = this.createTabletopTexture();
    const surfaceGeo = new THREE.PlaneGeometry(TABLE_WIDTH + 0.16, TABLE_LENGTH + 0.16);
    const surfaceMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      map: tableTex,
    });
    const surfaceMesh = new THREE.Mesh(surfaceGeo, surfaceMat);
    surfaceMesh.rotation.x = -Math.PI / 2;
    surfaceMesh.position.y = 0;
    arenaGroup.add(surfaceMesh);
    this.disposables.push(tableTex, surfaceGeo, surfaceMat);

    // 3. Under-chassis cabinet plinth strictly BELOW y = 0
    const plinthShape = this.createRoundedRectShape(
      HALF_W + WALL_THICKNESS + 0.28,
      HALF_L + WALL_THICKNESS + GOAL_DEPTH + 0.15,
      CORNER_RADIUS + WALL_THICKNESS + 0.2,
    );
    const plinthGeo = new THREE.ExtrudeGeometry(plinthShape, {
      depth: 0.42,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.06,
      bevelSegments: 2,
      curveSegments: 16,
    });
    plinthGeo.rotateX(Math.PI / 2);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.55,
      metalness: 0.35,
    });
    const plinthMesh = new THREE.Mesh(plinthGeo, plinthMat);
    plinthMesh.position.y = -0.11;
    arenaGroup.add(plinthMesh);
    this.disposables.push(plinthGeo, plinthMat);

    // 4. Raised 3D brushed-aluminum outer rails with colored half-court trim strips
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.34,
      metalness: 0.58,
    });
    const cyanRailMat = new THREE.MeshStandardMaterial({
      color: PALETTE.p1CyanHex,
      emissive: PALETTE.p1CyanHex,
      emissiveIntensity: 0.25,
      roughness: 0.28,
      metalness: 0.18,
    });
    const magentaRailMat = new THREE.MeshStandardMaterial({
      color: PALETTE.p2MagentaHex,
      emissive: PALETTE.p2MagentaHex,
      emissiveIntensity: 0.25,
      roughness: 0.28,
      metalness: 0.18,
    });
    this.disposables.push(wallMat, cyanRailMat, magentaRailMat);

    // Build Left (-X) and Right (+X) beveled chassis rails using exact rounded-corner 2D shapes
    for (const side of [-1, 1] as const) {
      const railShape = this.createSideWallShape(side);
      const railGeo = new THREE.ExtrudeGeometry(railShape, {
        depth: WALL_HEIGHT,
        bevelEnabled: true,
        bevelThickness: 0.07,
        bevelSize: 0.06,
        bevelSegments: 2,
        curveSegments: 16,
      });
      // ExtrudeGeometry builds in XY plane; rotate so Shape X -> World X, Shape Y -> World -Z, Extrude Z -> World +Y
      railGeo.rotateX(-Math.PI / 2);
      const railMesh = new THREE.Mesh(railGeo, wallMat);
      railMesh.position.y = 0.0;
      arenaGroup.add(railMesh);
      this.disposables.push(railGeo);

      // Inner colored bumper rails along South (+Z, red) and North (-Z, emerald) halves
      const southCurve = this.createInnerNeonCurve(side, 1);
      const northCurve = this.createInnerNeonCurve(side, -1);

      const southTubeGeo = new THREE.TubeGeometry(southCurve, 22, 0.055, 6, false);
      const southTube = new THREE.Mesh(southTubeGeo, cyanRailMat);
      arenaGroup.add(southTube);

      const northTubeGeo = new THREE.TubeGeometry(northCurve, 22, 0.055, 6, false);
      const northTube = new THREE.Mesh(northTubeGeo, magentaRailMat);
      arenaGroup.add(northTube);

      // Top trim accent strips along outer wall crown
      const southCrownGeo = new THREE.TubeGeometry(
        this.createTopCrownCurve(side, 1),
        20,
        0.032,
        6,
        false,
      );
      const southCrown = new THREE.Mesh(southCrownGeo, cyanRailMat);
      arenaGroup.add(southCrown);

      const northCrownGeo = new THREE.TubeGeometry(
        this.createTopCrownCurve(side, -1),
        20,
        0.032,
        6,
        false,
      );
      const northCrown = new THREE.Mesh(northCrownGeo, magentaRailMat);
      arenaGroup.add(northCrown);

      this.disposables.push(southTubeGeo, northTubeGeo, southCrownGeo, northCrownGeo);
    }

    // 5. Recessed Goal Pockets (North = -Z defended by P2; South = +Z defended by P1)
    const northGoalMat = new THREE.MeshStandardMaterial({
      color: PALETTE.p2MagentaHex,
      emissive: PALETTE.p2MagentaHex,
      emissiveIntensity: 0.45,
      roughness: 0.2,
      metalness: 0.2,
    });
    const southGoalMat = new THREE.MeshStandardMaterial({
      color: PALETTE.p1CyanHex,
      emissive: PALETTE.p1CyanHex,
      emissiveIntensity: 0.45,
      roughness: 0.2,
      metalness: 0.2,
    });
    this.disposables.push(northGoalMat, southGoalMat);

    this.buildGoalPocket(arenaGroup, -1, wallMat, northGoalMat);
    this.buildGoalPocket(arenaGroup, 1, wallMat, southGoalMat);

    // 6. Four physical metallic Goal Posts at (±GOAL_HALF_WIDTH, ±HALF_L)
    const postMetalMat = new THREE.MeshStandardMaterial({
      color: 0xcbd8ef,
      roughness: 0.2,
      metalness: 0.92,
    });
    const postGeo = new THREE.CylinderGeometry(
      GOAL_POST_RADIUS,
      GOAL_POST_RADIUS * 1.08,
      WALL_HEIGHT + 0.14,
      16,
    );
    const postRingGeo = new THREE.TorusGeometry(GOAL_POST_RADIUS * 1.02, 0.032, 6, 16);
    postRingGeo.rotateX(Math.PI / 2);
    const postCapGeo = new THREE.SphereGeometry(GOAL_POST_RADIUS * 0.92, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    this.disposables.push(postMetalMat, postGeo, postRingGeo, postCapGeo);

    const posts: Array<{ x: number; z: number; mat: THREE.MeshStandardMaterial }> = [
      { x: -GOAL_HALF_WIDTH, z: -HALF_L, mat: magentaRailMat },
      { x: GOAL_HALF_WIDTH, z: -HALF_L, mat: magentaRailMat },
      { x: -GOAL_HALF_WIDTH, z: HALF_L, mat: cyanRailMat },
      { x: GOAL_HALF_WIDTH, z: HALF_L, mat: cyanRailMat },
    ];
    for (const p of posts) {
      const postGroup = new THREE.Group();
      const shaft = new THREE.Mesh(postGeo, postMetalMat);
      shaft.position.y = (WALL_HEIGHT + 0.14) * 0.5;
      postGroup.add(shaft);

      const cap = new THREE.Mesh(postCapGeo, postMetalMat);
      cap.position.y = WALL_HEIGHT + 0.14;
      postGroup.add(cap);

      const collar = new THREE.Mesh(postRingGeo, p.mat);
      collar.position.y = WALL_HEIGHT + 0.05;
      postGroup.add(collar);

      postGroup.position.set(p.x, 0, p.z);
      arenaGroup.add(postGroup);
    }

    this.scene.add(arenaGroup);
    return { northGoalMat, southGoalMat };
  }

  private buildGoalPocket(
    parent: THREE.Group,
    endSign: -1 | 1,
    wallMat: THREE.MeshStandardMaterial,
    neonMat: THREE.MeshStandardMaterial,
  ): void {
    const pocketGroup = new THREE.Group();
    const zBase = endSign * HALF_L;
    const zBack = endSign * (HALF_L + GOAL_DEPTH);
    const w = GOAL_HALF_WIDTH * 2;

    // Dark recessed pocket floor (MeshBasicMaterial = zero lighting overhead)
    const floorGeo = new THREE.PlaneGeometry(w + 0.2, GOAL_DEPTH + 0.1);
    const floorMat = new THREE.MeshBasicMaterial({
      color: 0x1e293b,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, -0.05, zBase + endSign * (GOAL_DEPTH * 0.5));
    pocketGroup.add(floor);

    // Back hood & side cheeks framing the goal pocket
    const backGeo = new THREE.BoxGeometry(w + WALL_THICKNESS * 2, WALL_HEIGHT + 0.06, WALL_THICKNESS * 0.85);
    const backWall = new THREE.Mesh(backGeo, wallMat);
    backWall.position.set(0, (WALL_HEIGHT + 0.06) * 0.5, zBack + endSign * (WALL_THICKNESS * 0.32));
    pocketGroup.add(backWall);

    const cheekGeo = new THREE.BoxGeometry(WALL_THICKNESS * 0.8, WALL_HEIGHT + 0.04, GOAL_DEPTH + 0.25);
    for (const sx of [-1, 1] as const) {
      const cheek = new THREE.Mesh(cheekGeo, wallMat);
      cheek.position.set(
        sx * (GOAL_HALF_WIDTH + WALL_THICKNESS * 0.36),
        (WALL_HEIGHT + 0.04) * 0.5,
        zBase + endSign * (GOAL_DEPTH * 0.52),
      );
      pocketGroup.add(cheek);
    }

    // Glowing goal back-bar & recessed threshold strip
    const barGeo = new THREE.BoxGeometry(w - 0.12, 0.14, 0.1);
    const backBar = new THREE.Mesh(barGeo, neonMat);
    backBar.position.set(0, 0.24, zBack - endSign * 0.06);
    pocketGroup.add(backBar);

    const thresholdGeo = new THREE.BoxGeometry(w - 0.16, 0.025, 0.08);
    const threshold = new THREE.Mesh(thresholdGeo, neonMat);
    threshold.position.set(0, 0.015, zBase);
    pocketGroup.add(threshold);

    // Overhead translucent goal bridge arch (recessed behind goal line so puck visibility is 100% clear)
    const archGeo = new THREE.BoxGeometry(w + 0.2, 0.06, 0.22);
    const arch = new THREE.Mesh(archGeo, neonMat);
    arch.position.set(0, WALL_HEIGHT + 0.06, zBack + endSign * 0.05);
    pocketGroup.add(arch);

    this.disposables.push(floorGeo, floorMat, backGeo, cheekGeo, barGeo, thresholdGeo, archGeo);
    parent.add(pocketGroup);
  }

  /**
   * Creates one side's continuous C-shaped beveled wall profile (in XY where Y maps to -Z).
   */
  private createSideWallShape(side: -1 | 1): THREE.Shape {
    const W = HALF_W;
    const L = HALF_L;
    const R = CORNER_RADIUS;
    const T = WALL_THICKNESS;
    const Ro = R + T;
    const GW = GOAL_HALF_WIDTH;

    const cx = W - R;
    const cz = L - R;

    const shape = new THREE.Shape();

    if (side === 1) {
      // Right wall (+X): trace outer perimeter from top-goal-post (+GW, +L) clockwise around +X to (+GW, -L)
      shape.moveTo(GW, L + T);
      shape.lineTo(cx, L + T);
      shape.absarc(cx, cz, Ro, Math.PI / 2, 0, true);
      shape.lineTo(W + T, -cz);
      shape.absarc(cx, -cz, Ro, 0, -Math.PI / 2, true);
      shape.lineTo(GW, -(L + T));
      shape.lineTo(GW, -L);
      shape.lineTo(cx, -L);
      shape.absarc(cx, -cz, R, -Math.PI / 2, 0, false);
      shape.lineTo(W, cz);
      shape.absarc(cx, cz, R, 0, Math.PI / 2, false);
      shape.lineTo(GW, L);
      shape.closePath();
    } else {
      // Left wall (-X): mirror across X
      shape.moveTo(-GW, -(L + T));
      shape.lineTo(-cx, -(L + T));
      shape.absarc(-cx, -cz, Ro, -Math.PI / 2, -Math.PI, true);
      shape.lineTo(-(W + T), cz);
      shape.absarc(-cx, cz, Ro, Math.PI, Math.PI / 2, true);
      shape.lineTo(-GW, L + T);
      shape.lineTo(-GW, L);
      shape.lineTo(-cx, L);
      shape.absarc(-cx, cz, R, Math.PI / 2, Math.PI, false);
      shape.lineTo(-W, -cz);
      shape.absarc(-cx, -cz, R, -Math.PI, -Math.PI / 2, false);
      shape.lineTo(-GW, -L);
      shape.closePath();
    }

    return shape;
  }

  private createRoundedRectShape(hw: number, hl: number, r: number): THREE.Shape {
    const s = new THREE.Shape();
    s.moveTo(-hw + r, -hl);
    s.lineTo(hw - r, -hl);
    s.absarc(hw - r, -hl + r, r, -Math.PI / 2, 0, false);
    s.lineTo(hw, hl - r);
    s.absarc(hw - r, hl - r, r, 0, Math.PI / 2, false);
    s.lineTo(-hw + r, hl);
    s.absarc(-hw + r, hl - r, r, Math.PI / 2, Math.PI, false);
    s.lineTo(-hw, -hl + r);
    s.absarc(-hw + r, -hl + r, r, Math.PI, Math.PI * 1.5, false);
    s.closePath();
    return s;
  }

  /**
   * Creates a smooth 3D Catmull-Rom / polyline path following the inner rink wall & corner arc
   * for each half-court's glowing neon rail tube.
   */
  private createInnerNeonCurve(side: -1 | 1, halfZSign: -1 | 1): THREE.CurvePath<THREE.Vector3> {
    const W = HALF_W + 0.02;
    const L = HALF_L + 0.02;
    const R = CORNER_RADIUS;
    const cx = HALF_W - R;
    const cz = HALF_L - R;
    const y = WALL_HEIGHT * 0.56;
    const pts: THREE.Vector3[] = [];

    // Start just off the center line
    pts.push(new THREE.Vector3(side * W, y, halfZSign * 0.08));
    pts.push(new THREE.Vector3(side * W, y, halfZSign * cz));

    // Rounded quarter-circle corner samples
    const segments = 12;
    for (let i = 1; i <= segments; i++) {
      const t = i / segments;
      const angle = t * (Math.PI / 2);
      const px = side * (cx + Math.cos(angle) * R);
      const pz = halfZSign * (cz + Math.sin(angle) * R);
      pts.push(new THREE.Vector3(px, y, pz));
    }

    // End beside goal post
    pts.push(new THREE.Vector3(side * (GOAL_HALF_WIDTH + GOAL_POST_RADIUS + 0.06), y, halfZSign * L));

    const path = new THREE.CurvePath<THREE.Vector3>();
    for (let i = 0; i < pts.length - 1; i++) {
      path.add(new THREE.LineCurve3(pts[i], pts[i + 1]));
    }
    return path;
  }

  private createTopCrownCurve(side: -1 | 1, halfZSign: -1 | 1): THREE.CurvePath<THREE.Vector3> {
    const W = HALF_W + WALL_THICKNESS * 0.52;
    const L = HALF_L + WALL_THICKNESS * 0.52;
    const R = CORNER_RADIUS + WALL_THICKNESS * 0.52;
    const cx = HALF_W - CORNER_RADIUS;
    const cz = HALF_L - CORNER_RADIUS;
    const y = WALL_HEIGHT + 0.085;
    const pts: THREE.Vector3[] = [];

    pts.push(new THREE.Vector3(side * W, y, halfZSign * 0.14));
    pts.push(new THREE.Vector3(side * W, y, halfZSign * cz));

    const segments = 10;
    for (let i = 1; i <= segments; i++) {
      const angle = (i / segments) * (Math.PI / 2);
      pts.push(
        new THREE.Vector3(
          side * (cx + Math.cos(angle) * R),
          y,
          halfZSign * (cz + Math.sin(angle) * R),
        ),
      );
    }

    pts.push(new THREE.Vector3(side * (GOAL_HALF_WIDTH + 0.25), y, halfZSign * L));

    const path = new THREE.CurvePath<THREE.Vector3>();
    for (let i = 0; i < pts.length - 1; i++) {
      path.add(new THREE.LineCurve3(pts[i], pts[i + 1]));
    }
    return path;
  }

  /**
   * Composite 6-part realistic physical 3D Mallet (grounded contact shadow + outer bumper +
   * crisp white trim ring + colored deck + ergonomic grip knob + bright center cap).
   */
  private buildMallet(
    primaryHex: number,
    darkAccentHex: number,
  ): { group: THREE.Group; neonMat: THREE.MeshStandardMaterial } {
    const group = new THREE.Group();

    // 1. Soft radial contact shadow disc for crisp grounding on white tabletop (reuses shared texture)
    const shadowGeo = new THREE.CircleGeometry(MALLET_RADIUS * 1.24, 24);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      map: this.sharedShadowTex,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    const shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.position.y = 0.012;
    group.add(shadow);

    // 2. Outer glossy molded ABS striker skirt
    const bumperPts = [
      new THREE.Vector2(MALLET_RADIUS * 0.94, 0.01),
      new THREE.Vector2(MALLET_RADIUS, 0.045),
      new THREE.Vector2(MALLET_RADIUS, MALLET_BASE_HEIGHT - 0.045),
      new THREE.Vector2(MALLET_RADIUS * 0.93, MALLET_BASE_HEIGHT),
      new THREE.Vector2(MALLET_RADIUS * 0.78, MALLET_BASE_HEIGHT),
    ];
    const bumperGeo = new THREE.LatheGeometry(bumperPts, 28);
    const bumperMat = new THREE.MeshStandardMaterial({
      color: darkAccentHex,
      roughness: 0.34,
      metalness: 0.12,
    });
    const bumper = new THREE.Mesh(bumperGeo, bumperMat);
    group.add(bumper);

    // 3. Vibrant primary striker body ring
    const neonMat = new THREE.MeshStandardMaterial({
      color: primaryHex,
      emissive: primaryHex,
      emissiveIntensity: 0.18,
      roughness: 0.24,
      metalness: 0.08,
    });
    const ringGeo = new THREE.TorusGeometry(MALLET_RADIUS * 0.86, 0.055, 10, 28);
    ringGeo.rotateX(Math.PI / 2);
    const ring = new THREE.Mesh(ringGeo, neonMat);
    ring.position.y = MALLET_BASE_HEIGHT + 0.01;
    group.add(ring);

    // 4. Clean white recessed striker deck for classic arcade look
    const deckGeo = new THREE.CylinderGeometry(
      MALLET_RADIUS * 0.8,
      MALLET_RADIUS * 0.82,
      0.06,
      26,
    );
    const deckMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.3,
      metalness: 0.06,
    });
    const deck = new THREE.Mesh(deckGeo, deckMat);
    deck.position.y = MALLET_BASE_HEIGHT - 0.01;
    group.add(deck);

    // 5. Ergonomic LatheGeometry center grip knob in primary striker color
    const knobPts = [
      new THREE.Vector2(0.0, MALLET_BASE_HEIGHT),
      new THREE.Vector2(MALLET_RADIUS * 0.44, MALLET_BASE_HEIGHT),
      new THREE.Vector2(MALLET_RADIUS * 0.34, MALLET_BASE_HEIGHT + 0.12),
      new THREE.Vector2(MALLET_RADIUS * 0.31, MALLET_BASE_HEIGHT + 0.24),
      new THREE.Vector2(MALLET_RADIUS * 0.41, MALLET_KNOB_HEIGHT - 0.05),
      new THREE.Vector2(MALLET_RADIUS * 0.37, MALLET_KNOB_HEIGHT),
      new THREE.Vector2(0.0, MALLET_KNOB_HEIGHT),
    ];
    const knobGeo = new THREE.LatheGeometry(knobPts, 24);
    const knobMat = new THREE.MeshStandardMaterial({
      color: primaryHex,
      roughness: 0.26,
      metalness: 0.1,
    });
    const knob = new THREE.Mesh(knobGeo, knobMat);
    group.add(knob);

    // 6. Crisp white center cap on top of grip knob
    const crownGeo = new THREE.CylinderGeometry(
      MALLET_RADIUS * 0.2,
      MALLET_RADIUS * 0.2,
      0.025,
      20,
    );
    const crown = new THREE.Mesh(crownGeo, deckMat);
    crown.position.y = MALLET_KNOB_HEIGHT + 0.01;
    group.add(crown);

    this.disposables.push(
      shadowGeo,
      shadowMat,
      bumperGeo,
      bumperMat,
      neonMat,
      ringGeo,
      deckGeo,
      deckMat,
      knobGeo,
      knobMat,
      crownGeo,
    );

    return { group, neonMat };
  }

  /**
   * Composite 5-part realistic Royal Blue 3D Puck (contact shadow + subtle blue speed halo +
   * beveled navy rim + sky-blue accent bevel + vivid royal blue core disc).
   */
  private buildPuck(): {
    group: THREE.Group;
    coreMat: THREE.MeshStandardMaterial;
    glowMat: THREE.MeshBasicMaterial;
  } {
    const group = new THREE.Group();

    // 1. Contact shadow (reuses shared texture)
    const shadowGeo = new THREE.CircleGeometry(PUCK_RADIUS * 1.28, 22);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      map: this.sharedShadowTex,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    const shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.position.y = 0.014;
    group.add(shadow);

    // 1b. Zero-lighting-cost soft blue aura disc that brightens on high-speed shots
    const glowGeo = new THREE.CircleGeometry(PUCK_RADIUS * 1.65, 22);
    glowGeo.rotateX(-Math.PI / 2);
    const glowMat = new THREE.MeshBasicMaterial({
      color: PALETTE.puckCoreHex,
      map: this.sharedShadowTex,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    });
    const glow = new THREE.Mesh(glowGeo, glowMat);
    glow.position.y = 0.018;
    group.add(glow);

    // 2. Beveled outer polycarbonate blue sliding rim
    const rimPts = [
      new THREE.Vector2(PUCK_RADIUS * 0.9, 0.01),
      new THREE.Vector2(PUCK_RADIUS, 0.04),
      new THREE.Vector2(PUCK_RADIUS, PUCK_HEIGHT - 0.035),
      new THREE.Vector2(PUCK_RADIUS * 0.91, PUCK_HEIGHT),
      new THREE.Vector2(PUCK_RADIUS * 0.72, PUCK_HEIGHT),
    ];
    const rimGeo = new THREE.LatheGeometry(rimPts, 26);
    const rimMat = new THREE.MeshStandardMaterial({
      color: 0x1e40af,
      roughness: 0.24,
      metalness: 0.12,
    });
    const rim = new THREE.Mesh(rimGeo, rimMat);
    group.add(rim);

    // 3. Crisp light-blue machined upper bevel ring
    const haloGeo = new THREE.TorusGeometry(PUCK_RADIUS * 0.84, 0.036, 8, 26);
    haloGeo.rotateX(Math.PI / 2);
    const haloMat = new THREE.MeshStandardMaterial({
      color: 0x60a5fa,
      emissive: 0x2563eb,
      emissiveIntensity: 0.25,
      roughness: 0.2,
      metalness: 0.1,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.y = PUCK_HEIGHT * 0.92;
    group.add(halo);

    // 4. Vivid Royal Blue puck disc top face
    const coreGeo = new THREE.CylinderGeometry(
      PUCK_RADIUS * 0.74,
      PUCK_RADIUS * 0.78,
      PUCK_HEIGHT * 0.96,
      24,
    );
    const coreMat = new THREE.MeshStandardMaterial({
      color: PALETTE.puckCoreHex,
      emissive: 0x1d4ed8,
      emissiveIntensity: 0.22,
      roughness: 0.2,
      metalness: 0.08,
    });
    const core = new THREE.Mesh(coreGeo, coreMat);
    core.position.y = PUCK_HEIGHT * 0.56;
    group.add(core);

    this.disposables.push(
      shadowGeo,
      shadowMat,
      glowGeo,
      glowMat,
      rimGeo,
      rimMat,
      haloGeo,
      haloMat,
      coreGeo,
      coreMat,
    );

    return { group, coreMat, glowMat };
  }

  private initTrail(): void {
    const trailGeo = new THREE.CircleGeometry(PUCK_RADIUS * 0.82, 20);
    trailGeo.rotateX(-Math.PI / 2);
    this.disposables.push(trailGeo);

    for (let i = 0; i < TRAIL_COUNT; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: PALETTE.puckCoreHex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.NormalBlending,
      });
      const mesh = new THREE.Mesh(trailGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.trailMeshes.push(mesh);
      this.trailHistory.push({ x: 0, z: 0 });
      this.disposables.push(mat);
    }
  }

  private initSparks(): THREE.InstancedMesh {
    const sparkGeo = new THREE.OctahedronGeometry(1, 0);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.NormalBlending,
      depthWrite: false,
    });

    const instanced = new THREE.InstancedMesh(sparkGeo, sparkMat, MAX_SPARKS);
    instanced.frustumCulled = false;

    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparks.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 1,
        maxLife: 1,
        size: 0.1,
        colorHex: PALETTE.puckCoreHex,
      });
      _dummy.position.set(0, -100, 0);
      _dummy.scale.set(0.0001, 0.0001, 0.0001);
      _dummy.updateMatrix();
      instanced.setMatrixAt(i, _dummy.matrix);
      _color.setHex(PALETTE.puckCoreHex);
      instanced.setColorAt(i, _color);
    }
    instanced.instanceMatrix.needsUpdate = true;
    if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;

    this.disposables.push(sparkGeo, sparkMat);
    return instanced;
  }

  private buildDebugOverlays(): {
    group: THREE.Group;
    p1Ring: THREE.Mesh;
    p2Ring: THREE.Mesh;
    p1Line: THREE.Line;
    p2Line: THREE.Line;
  } {
    const group = new THREE.Group();

    const ringGeo = new THREE.RingGeometry(MALLET_RADIUS * 0.92, MALLET_RADIUS * 1.12, 28);
    ringGeo.rotateX(-Math.PI / 2);

    const p1Mat = new THREE.MeshBasicMaterial({
      color: PALETTE.p1CyanHex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const p2Mat = new THREE.MeshBasicMaterial({
      color: PALETTE.p2MagentaHex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });

    const p1Ring = new THREE.Mesh(ringGeo, p1Mat);
    const p2Ring = new THREE.Mesh(ringGeo, p2Mat);
    p1Ring.visible = false;
    p2Ring.visible = false;

    const p1LineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(),
    ]);
    const p2LineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(),
    ]);
    const p1LineMat = new THREE.LineBasicMaterial({ color: PALETTE.p1CyanHex });
    const p2LineMat = new THREE.LineBasicMaterial({ color: PALETTE.p2MagentaHex });
    const p1Line = new THREE.Line(p1LineGeo, p1LineMat);
    const p2Line = new THREE.Line(p2LineGeo, p2LineMat);
    p1Line.visible = false;
    p2Line.visible = false;

    group.add(p1Ring, p2Ring, p1Line, p2Line);
    this.disposables.push(ringGeo, p1Mat, p2Mat, p1LineGeo, p2LineGeo, p1LineMat, p2LineMat);

    return { group, p1Ring, p2Ring, p1Line, p2Line };
  }

  /**
   * Generates a classic real-world white air-hockey tabletop surface via offscreen HTML5 Canvas:
   * bright satin white deck, crisp black micro-perforation air-jet holes, classic arcade red center
   * line & face-off circles, and cobalt blue creases & zone lines. Zero external URLs.
   */
  private createTabletopTexture(): THREE.CanvasTexture {
    const w = 1024;
    const h = 1792;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    // 1. Clean satin white acrylic surface with very subtle overhead studio lighting sheen
    const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.5, 90, w * 0.5, h * 0.5, h * 0.68);
    bgGrad.addColorStop(0, '#ffffff');
    bgGrad.addColorStop(0.65, '#f5f8fc');
    bgGrad.addColorStop(1, '#e8eef6');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    const pxPerUnitX = w / (TABLE_WIDTH + 0.16);
    const pxPerUnitZ = h / (TABLE_LENGTH + 0.16);
    const midY = h * 0.5;

    // 2. Classic goal crease light-blue shaded zones (printed under the air holes)
    const creaseR = (GOAL_HALF_WIDTH + 0.42) * pxPerUnitX;
    ctx.save();
    ctx.fillStyle = 'rgba(37, 99, 235, 0.08)';
    ctx.beginPath();
    ctx.arc(w * 0.5, 6, creaseR, 0, Math.PI);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(w * 0.5, h - 6, creaseR, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 3. Classic physical hockey rink lines (printed directly on the white table)
    const strokePrinted = (drawFn: () => void, color: string, lineWidth: number) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'round';
      ctx.beginPath();
      drawFn();
      ctx.stroke();
      ctx.restore();
    };

    // Subtle inner rink border
    const insetX = 32;
    const insetY = 32;
    const cornerPx = CORNER_RADIUS * pxPerUnitX - 24;
    ctx.save();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.12)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(insetX, insetY, w - insetX * 2, h - insetY * 2, cornerPx);
    ctx.stroke();
    ctx.restore();

    // Attacking blue lines (classic physical air hockey table markings)
    const blueLineOffset = 2.75 * pxPerUnitZ;
    strokePrinted(
      () => {
        ctx.moveTo(28, midY - blueLineOffset);
        ctx.lineTo(w - 28, midY - blueLineOffset);
      },
      'rgba(37, 99, 235, 0.42)',
      7,
    );
    strokePrinted(
      () => {
        ctx.moveTo(28, midY + blueLineOffset);
        ctx.lineTo(w - 28, midY + blueLineOffset);
      },
      'rgba(37, 99, 235, 0.42)',
      7,
    );

    // Bold Classic Arcade Red center dividing line
    strokePrinted(
      () => {
        ctx.moveTo(24, midY);
        ctx.lineTo(w - 24, midY);
      },
      '#dc2626',
      9,
    );

    // Center face-off circle (Arcade Red outer + crisp inner circle + red center dot)
    const centerR = 1.85 * pxPerUnitX;
    strokePrinted(
      () => {
        ctx.arc(w * 0.5, midY, centerR, 0, Math.PI * 2);
      },
      '#dc2626',
      7,
    );
    strokePrinted(
      () => {
        ctx.arc(w * 0.5, midY, centerR * 0.44, 0, Math.PI * 2);
      },
      'rgba(37, 99, 235, 0.35)',
      3,
    );

    ctx.save();
    ctx.fillStyle = '#dc2626';
    ctx.beginPath();
    ctx.arc(w * 0.5, midY, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Goal crease semi-circle arcs (North & South)
    strokePrinted(
      () => {
        ctx.arc(w * 0.5, 6, creaseR, 0.06 * Math.PI, 0.94 * Math.PI);
      },
      '#2563eb',
      7,
    );
    strokePrinted(
      () => {
        ctx.arc(w * 0.5, h - 6, creaseR, 1.06 * Math.PI, 1.94 * Math.PI);
      },
      '#2563eb',
      7,
    );

    // Four zone face-off circles & dots
    const foXOffset = 2.45 * pxPerUnitX;
    const foZOffset = 4.75 * pxPerUnitZ;
    const foR = 0.92 * pxPerUnitX;
    const faceOffZones = [
      { x: w * 0.5 - foXOffset, y: midY - foZOffset },
      { x: w * 0.5 + foXOffset, y: midY - foZOffset },
      { x: w * 0.5 - foXOffset, y: midY + foZOffset },
      { x: w * 0.5 + foXOffset, y: midY + foZOffset },
    ];
    for (const z of faceOffZones) {
      strokePrinted(
        () => {
          ctx.arc(z.x, z.y, foR, 0, Math.PI * 2);
        },
        'rgba(220, 38, 38, 0.65)',
        5,
      );
      ctx.save();
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.arc(z.x, z.y, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 4. Crisp black air-jet micro-perforation dots drilled OVER the entire white surface & markings!
    const holeStep = 28;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    for (let y = holeStep; y < h; y += holeStep) {
      for (let x = holeStep; x < w; x += holeStep) {
        ctx.beginPath();
        ctx.arc(x, y, 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 5. Subtle baked inner rail drop-shadow along table perimeter (replaces expensive real-time shadow map!)
    ctx.save();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.14)';
    ctx.lineWidth = 24;
    ctx.beginPath();
    ctx.roundRect(10, 10, w - 20, h - 20, CORNER_RADIUS * pxPerUnitX);
    ctx.stroke();
    ctx.restore();

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    texture.needsUpdate = true;
    return texture;
  }

  private createRadialShadowTexture(): THREE.CanvasTexture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(size / 2, size / 2, 6, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.9)');
    grad.addColorStop(0.65, 'rgba(255, 255, 255, 0.36)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  public dispose(): void {
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost, false);
    for (const item of this.disposables) {
      item.dispose();
    }
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
