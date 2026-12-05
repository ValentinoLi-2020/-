import * as THREE from 'three';
import {
  type GameMode,
  KEYBOARD_MALLET_SPEED,
  type Vec2,
} from './constants';
import { clampMalletPosition } from './PhysicsEngine';

export interface InputSnapshot {
  p1Target: Vec2 | null;
  p2Target: Vec2 | null;
  p1PointerId: number | null;
  p2PointerId: number | null;
  p1RawHit: Vec2 | null;
  p2RawHit: Vec2 | null;
}

/**
 * Multi-touch PointerEvent manager engineered for 2-player iPadOS Safari tabletop play
 * with zero-parallax analytical raycasting onto the y = 0 mathematical plane,
 * strict half-court slot binding, and desktop mouse + WASD/Arrow fallback.
 */
export class InputManager {
  private readonly canvas: HTMLCanvasElement;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly onFirstGesture: () => void;

  private mode: GameMode = '2p';
  private active = false;

  // Independent multi-touch pointer slots
  private p1PointerId: number | null = null;
  private p2PointerId: number | null = null;

  private p1Target: Vec2 | null = null;
  private p2Target: Vec2 | null = null;
  private p1RawHit: Vec2 | null = null;
  private p2RawHit: Vec2 | null = null;

  // Keyboard fallback state
  private readonly heldKeys = new Set<string>();

  // Pre-allocated raycasting math objects (zero GC per event)
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly tablePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly hitPoint = new THREE.Vector3();
  private readonly p1RawBuf: Vec2 = { x: 0, z: 0 };
  private readonly p2RawBuf: Vec2 = { x: 0, z: 0 };
  private readonly p1TargetBuf: Vec2 = { x: 0, z: 0 };
  private readonly p2TargetBuf: Vec2 = { x: 0, z: 0 };

  private cachedRect: DOMRect | null = null;
  private resizeObserver: ResizeObserver | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    camera: THREE.PerspectiveCamera,
    onFirstGesture: () => void,
  ) {
    this.canvas = canvas;
    this.camera = camera;
    this.onFirstGesture = onFirstGesture;

    this.updateCanvasRect();
    this.bindEvents();
  }

  public setMode(mode: GameMode): void {
    this.mode = mode;
    if (mode === '1p') {
      this.p2PointerId = null;
      this.p2Target = null;
      this.p2RawHit = null;
    }
  }

  public setActive(active: boolean): void {
    this.active = active;
    if (!active) {
      this.clearAllInputs();
    }
  }

  public clearAllInputs(): void {
    this.p1PointerId = null;
    this.p2PointerId = null;
    this.p1Target = null;
    this.p2Target = null;
    this.p1RawHit = null;
    this.p2RawHit = null;
    this.heldKeys.clear();
  }

  public updateCanvasRect(): void {
    this.cachedRect = this.canvas.getBoundingClientRect();
  }

  /**
   * Computes final mallet targets for the current frame, blending active touch/mouse
   * slots with desktop WASD/Arrow keyboard fallback when no pointer owns that slot.
   */
  public getFrameTargets(dt: number, currentP1: Vec2, currentP2: Vec2): InputSnapshot {
    let finalP1 = this.p1Target;
    let finalP2 = this.p2Target;

    if (this.active) {
      // Player 1 keyboard fallback (WASD always; Arrows also control P1 in 1P mode)
      if (this.p1PointerId === null) {
        let kx = 0;
        let kz = 0;
        if (this.heldKeys.has('KeyA') || (this.mode === '1p' && this.heldKeys.has('ArrowLeft'))) kx -= 1;
        if (this.heldKeys.has('KeyD') || (this.mode === '1p' && this.heldKeys.has('ArrowRight'))) kx += 1;
        if (this.heldKeys.has('KeyW') || (this.mode === '1p' && this.heldKeys.has('ArrowUp'))) kz -= 1;
        if (this.heldKeys.has('KeyS') || (this.mode === '1p' && this.heldKeys.has('ArrowDown'))) kz += 1;

        if (kx !== 0 || kz !== 0) {
          const len = Math.hypot(kx, kz);
          const step = KEYBOARD_MALLET_SPEED * dt;
          const clamped = clampMalletPosition(
            1,
            currentP1.x + (kx / len) * step,
            currentP1.z + (kz / len) * step,
          );
          this.p1TargetBuf.x = clamped.x;
          this.p1TargetBuf.z = clamped.z;
          finalP1 = this.p1TargetBuf;
          this.p1RawHit = this.p1TargetBuf;
        }
      }

      // Player 2 keyboard fallback (Arrow keys in 2P mode for desktop testing)
      if (this.mode === '2p' && this.p2PointerId === null) {
        let kx = 0;
        let kz = 0;
        if (this.heldKeys.has('ArrowLeft')) kx -= 1;
        if (this.heldKeys.has('ArrowRight')) kx += 1;
        if (this.heldKeys.has('ArrowUp')) kz -= 1;
        if (this.heldKeys.has('ArrowDown')) kz += 1;

        if (kx !== 0 || kz !== 0) {
          const len = Math.hypot(kx, kz);
          const step = KEYBOARD_MALLET_SPEED * dt;
          const clamped = clampMalletPosition(
            2,
            currentP2.x + (kx / len) * step,
            currentP2.z + (kz / len) * step,
          );
          this.p2TargetBuf.x = clamped.x;
          this.p2TargetBuf.z = clamped.z;
          finalP2 = this.p2TargetBuf;
          this.p2RawHit = this.p2TargetBuf;
        }
      }
    }

    return {
      p1Target: finalP1,
      p2Target: finalP2,
      p1PointerId: this.p1PointerId,
      p2PointerId: this.p2PointerId,
      p1RawHit: this.p1RawHit,
      p2RawHit: this.p2RawHit,
    };
  }

  /**
   * Analytical raycast from client coordinates onto the infinite mathematical plane y = 0.
   * Writes directly into outVec (zero allocations per pointermove).
   */
  private raycastTablePlaneInto(clientX: number, clientY: number, outVec: Vec2): boolean {
    const rect = this.cachedRect && this.cachedRect.width > 0
      ? this.cachedRect
      : (this.cachedRect = this.canvas.getBoundingClientRect());
    if (rect.width <= 0 || rect.height <= 0) return false;

    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.tablePlane, this.hitPoint);
    if (!hit) return false;

    outVec.x = hit.x;
    outVec.z = hit.z;
    return true;
  }

  private readonly handlePointerDown = (e: PointerEvent): void => {
    this.onFirstGesture();
    if (!this.active) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    if (!this.cachedRect || this.cachedRect.width <= 0) {
      this.updateCanvasRect();
    }
    const tempHit: Vec2 = { x: 0, z: 0 };
    if (!this.raycastTablePlaneInto(e.clientX, e.clientY, tempHit)) return;

    // Strict half-court binding:
    // South half (z >= 0) binds Player 1; North half (z < 0) binds Player 2 (in 2P mode).
    // In 1P mode with desktop mouse, also allow grabbing P1 anywhere so clicking near midline works smoothly.
    const isSouthHalf = tempHit.z >= 0;

    if (isSouthHalf) {
      if (this.p1PointerId === null) {
        this.p1PointerId = e.pointerId;
        this.p1RawBuf.x = tempHit.x;
        this.p1RawBuf.z = tempHit.z;
        this.p1RawHit = this.p1RawBuf;
        const clamped = clampMalletPosition(1, tempHit.x, tempHit.z);
        this.p1TargetBuf.x = clamped.x;
        this.p1TargetBuf.z = clamped.z;
        this.p1Target = this.p1TargetBuf;
        this.capturePointerSafe(e.pointerId);
      }
    } else if (this.mode === '2p') {
      if (this.p2PointerId === null) {
        this.p2PointerId = e.pointerId;
        this.p2RawBuf.x = tempHit.x;
        this.p2RawBuf.z = tempHit.z;
        this.p2RawHit = this.p2RawBuf;
        const clamped = clampMalletPosition(2, tempHit.x, tempHit.z);
        this.p2TargetBuf.x = clamped.x;
        this.p2TargetBuf.z = clamped.z;
        this.p2Target = this.p2TargetBuf;
        this.capturePointerSafe(e.pointerId);
      }
    } else if (e.pointerType === 'mouse' && this.p1PointerId === null) {
      // 1P desktop convenience: dragging from slightly above center line still moves P1 clamped to South half
      this.p1PointerId = e.pointerId;
      this.p1RawBuf.x = tempHit.x;
      this.p1RawBuf.z = tempHit.z;
      this.p1RawHit = this.p1RawBuf;
      const clamped = clampMalletPosition(1, tempHit.x, tempHit.z);
      this.p1TargetBuf.x = clamped.x;
      this.p1TargetBuf.z = clamped.z;
      this.p1Target = this.p1TargetBuf;
      this.capturePointerSafe(e.pointerId);
    }
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (!this.active) return;

    const isP1 = e.pointerId === this.p1PointerId;
    const isP2 = e.pointerId === this.p2PointerId;
    if (!isP1 && !isP2) return;

    // Once bound, moving a finger across center line NEVER hijacks opponent's mallet;
    // clamp strictly within the bound player's half-court and inner walls.
    if (isP1) {
      if (!this.raycastTablePlaneInto(e.clientX, e.clientY, this.p1RawBuf)) return;
      this.p1RawHit = this.p1RawBuf;
      const clamped = clampMalletPosition(1, this.p1RawBuf.x, this.p1RawBuf.z);
      this.p1TargetBuf.x = clamped.x;
      this.p1TargetBuf.z = clamped.z;
      this.p1Target = this.p1TargetBuf;
    } else if (isP2) {
      if (!this.raycastTablePlaneInto(e.clientX, e.clientY, this.p2RawBuf)) return;
      this.p2RawHit = this.p2RawBuf;
      const clamped = clampMalletPosition(2, this.p2RawBuf.x, this.p2RawBuf.z);
      this.p2TargetBuf.x = clamped.x;
      this.p2TargetBuf.z = clamped.z;
      this.p2Target = this.p2TargetBuf;
    }
  };

  private readonly handlePointerEnd = (e: PointerEvent): void => {
    if (e.pointerId === this.p1PointerId) {
      this.p1PointerId = null;
      this.p1Target = null;
      this.p1RawHit = null;
    }
    if (e.pointerId === this.p2PointerId) {
      this.p2PointerId = null;
      this.p2Target = null;
      this.p2RawHit = null;
    }
  };

  private capturePointerSafe(pointerId: number): void {
    try {
      this.canvas.setPointerCapture(pointerId);
    } catch {
      // Ignore synthetic events or unsupported pointers
    }
  }

  private readonly preventCanvasDefault = (e: Event): void => {
    e.preventDefault();
  };

  private readonly preventSafariGesture = (e: Event): void => {
    e.preventDefault();
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    this.onFirstGesture();
    if (
      e.code === 'KeyW' ||
      e.code === 'KeyA' ||
      e.code === 'KeyS' ||
      e.code === 'KeyD' ||
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight'
    ) {
      this.heldKeys.add(e.code);
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.heldKeys.delete(e.code);
  };

  private readonly handleWindowBlur = (): void => {
    this.clearAllInputs();
  };

  private readonly handleVisibilityChange = (): void => {
    if (document.hidden) {
      this.clearAllInputs();
    }
  };

  private bindEvents(): void {
    // Pointer events for independent multi-touch & mouse drag
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerup', this.handlePointerEnd);
    this.canvas.addEventListener('pointercancel', this.handlePointerEnd);
    this.canvas.addEventListener('lostpointercapture', this.handlePointerEnd);

    // Non-passive touchstart / touchmove / contextmenu specifically on the Three.js canvas
    // so Safari never scrolls/rubber-bands/zooms while HTML overlay buttons stay cleanly tappable.
    this.canvas.addEventListener('touchstart', this.preventCanvasDefault, { passive: false });
    this.canvas.addEventListener('touchmove', this.preventCanvasDefault, { passive: false });
    this.canvas.addEventListener('contextmenu', this.preventCanvasDefault, { passive: false });

    // Block Safari pinch-zoom gesture events globally
    document.addEventListener('gesturestart', this.preventSafariGesture, { passive: false });
    document.addEventListener('gesturechange', this.preventSafariGesture, { passive: false });

    // Keyboard & focus hygiene
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.updateCanvasRect());
      this.resizeObserver.observe(this.canvas);
    }
  }

  public dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerup', this.handlePointerEnd);
    this.canvas.removeEventListener('pointercancel', this.handlePointerEnd);
    this.canvas.removeEventListener('lostpointercapture', this.handlePointerEnd);

    this.canvas.removeEventListener('touchstart', this.preventCanvasDefault);
    this.canvas.removeEventListener('touchmove', this.preventCanvasDefault);
    this.canvas.removeEventListener('contextmenu', this.preventCanvasDefault);

    document.removeEventListener('gesturestart', this.preventSafariGesture);
    document.removeEventListener('gesturechange', this.preventSafariGesture);

    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
  }
}
