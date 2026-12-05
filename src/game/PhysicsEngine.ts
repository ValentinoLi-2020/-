import {
  AIR_FRICTION_60HZ,
  AI_PROFILES,
  type AIDifficulty,
  CORNER_RADIUS,
  type GameMode,
  GOAL_DEPTH,
  GOAL_HALF_WIDTH,
  GOAL_POST_RADIUS,
  HALF_L,
  HALF_W,
  MALLET_RADIUS,
  MALLET_VEL_SMOOTHING,
  MAX_DT,
  MAX_MALLET_SPEED,
  MAX_PUCK_SPEED,
  MIN_PUCK_SPEED_EPS,
  P1_START_Z,
  P2_START_Z,
  PUCK_RADIUS,
  RESTITUTION_MALLET,
  RESTITUTION_POST,
  RESTITUTION_WALL,
  SERVE_OFFSET_Z,
  SUBSTEPS,
  type PhysicsEvent,
  type Vec2,
} from './constants';

export interface DiscState {
  x: number;
  z: number;
  vx: number;
  vz: number;
}

export interface MalletState extends DiscState {
  prevX: number;
  prevZ: number;
  targetX: number;
  targetZ: number;
}

export interface StepResult {
  events: PhysicsEvent[];
  scoredBy: 1 | 2 | null;
  puckSpeed: number;
  maxImpactSpeed: number;
}

const CORNER_CX = HALF_W - CORNER_RADIUS;
const CORNER_CZ = HALF_L - CORNER_RADIUS;

const GOAL_POSTS: ReadonlyArray<Vec2> = [
  { x: -GOAL_HALF_WIDTH, z: -HALF_L },
  { x: GOAL_HALF_WIDTH, z: -HALF_L },
  { x: -GOAL_HALF_WIDTH, z: HALF_L },
  { x: GOAL_HALF_WIDTH, z: HALF_L },
];

/**
 * Clamps a mallet center strictly within its own half-court and rounded inner rink walls.
 * Player 1 = South (+Z, z >= MALLET_RADIUS)
 * Player 2 = North (-Z, z <= -MALLET_RADIUS)
 */
export function clampMalletPosition(player: 1 | 2, x: number, z: number): Vec2 {
  const maxX = HALF_W - MALLET_RADIUS;
  let cx = Math.max(-maxX, Math.min(maxX, x));

  let cz: number;
  if (player === 1) {
    cz = Math.max(MALLET_RADIUS, Math.min(HALF_L - MALLET_RADIUS, z));
  } else {
    cz = Math.max(-HALF_L + MALLET_RADIUS, Math.min(-MALLET_RADIUS, z));
  }

  // Enforce rounded quarter-circle corners
  const sx = cx >= 0 ? 1 : -1;
  const sz = cz >= 0 ? 1 : -1;
  const absX = Math.abs(cx);
  const absZ = Math.abs(cz);

  if (absX > CORNER_CX && absZ > CORNER_CZ) {
    const dx = absX - CORNER_CX;
    const dz = absZ - CORNER_CZ;
    const dist = Math.hypot(dx, dz);
    const maxCornerDist = CORNER_RADIUS - MALLET_RADIUS;
    if (dist > maxCornerDist && dist > 1e-6) {
      const scale = maxCornerDist / dist;
      cx = sx * (CORNER_CX + dx * scale);
      cz = sz * (CORNER_CZ + dz * scale);
    }
  }

  return { x: cx, z: cz };
}

/**
 * Deterministic 2D-plane (X-Z, y = 0) Air Hockey physics engine with
 * 12x sub-stepping, anti-tunneling mallet interpolation, pinch protection,
 * quarter-circle rounded corners, physical goal posts, and 3-tier AI.
 */
export class PhysicsEngine {
  public puck: DiscState;
  public p1: MalletState;
  public p2: MalletState;

  public mode: GameMode = '2p';
  public difficulty: AIDifficulty = 'medium';

  // AI internal state
  private aiDecisionTimer = 0;
  private aiDesiredX = 0;
  private aiDesiredZ = P2_START_Z;
  private aiJitterOffset = 0;
  private p1AttractTimer = 0;
  private p1AttractDesiredX = 0;
  private p1AttractDesiredZ = P1_START_Z;

  // Deterministic LCG for AI jitter so unit tests remain reproducible
  private rngState = 0x51a7c3f1;

  constructor() {
    this.puck = { x: 0, z: 0, vx: 0, vz: 0 };
    this.p1 = {
      x: 0,
      z: P1_START_Z,
      vx: 0,
      vz: 0,
      prevX: 0,
      prevZ: P1_START_Z,
      targetX: 0,
      targetZ: P1_START_Z,
    };
    this.p2 = {
      x: 0,
      z: P2_START_Z,
      vx: 0,
      vz: 0,
      prevX: 0,
      prevZ: P2_START_Z,
      targetX: 0,
      targetZ: P2_START_Z,
    };
  }

  private nextRandom(): number {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0;
    return this.rngState / 0xffffffff;
  }

  public resetMatch(): void {
    this.resetMallets();
    this.spawnPuck(0);
    this.aiDecisionTimer = 0;
    this.aiDesiredX = 0;
    this.aiDesiredZ = P2_START_Z;
  }

  public resetMallets(): void {
    this.p1.x = 0;
    this.p1.z = P1_START_Z;
    this.p1.prevX = 0;
    this.p1.prevZ = P1_START_Z;
    this.p1.targetX = 0;
    this.p1.targetZ = P1_START_Z;
    this.p1.vx = 0;
    this.p1.vz = 0;

    this.p2.x = 0;
    this.p2.z = P2_START_Z;
    this.p2.prevX = 0;
    this.p2.prevZ = P2_START_Z;
    this.p2.targetX = 0;
    this.p2.targetZ = P2_START_Z;
    this.p2.vx = 0;
    this.p2.vz = 0;
  }

  /**
   * Spawns puck on center face-off (serveTo = 0) or toward conceding player (1 or 2).
   */
  public spawnPuck(serveTo: 0 | 1 | 2, initialSpeed = 0): void {
    this.puck.x = 0;
    if (serveTo === 1) {
      this.puck.z = SERVE_OFFSET_Z;
    } else if (serveTo === 2) {
      this.puck.z = -SERVE_OFFSET_Z;
    } else {
      this.puck.z = 0;
    }
    this.puck.vx = initialSpeed > 0 ? (this.nextRandom() - 0.5) * initialSpeed : 0;
    this.puck.vz = initialSpeed > 0 ? (this.nextRandom() > 0.5 ? 1 : -1) * initialSpeed : 0;
  }

  public setPuckState(x: number, z: number, vx: number, vz: number): void {
    this.puck.x = x;
    this.puck.z = z;
    this.puck.vx = vx;
    this.puck.vz = vz;
  }

  public setMalletImmediate(player: 1 | 2, x: number, z: number): void {
    const clamped = clampMalletPosition(player, x, z);
    const m = player === 1 ? this.p1 : this.p2;
    m.x = clamped.x;
    m.z = clamped.z;
    m.prevX = clamped.x;
    m.prevZ = clamped.z;
    m.targetX = clamped.x;
    m.targetZ = clamped.z;
    m.vx = 0;
    m.vz = 0;
  }

  public getPuckSpeed(): number {
    return Math.hypot(this.puck.vx, this.puck.vz);
  }

  /**
   * Advances the physics simulation by one frame using 12 deterministic micro-steps.
   */
  public step(
    rawDt: number,
    p1InputTarget: Vec2 | null,
    p2InputTarget: Vec2 | null,
    attractMode = false,
  ): StepResult {
    const dt = Math.min(Math.max(rawDt, 0), MAX_DT);
    const events: PhysicsEvent[] = [];

    if (dt <= 1e-6) {
      return {
        events,
        scoredBy: null,
        puckSpeed: this.getPuckSpeed(),
        maxImpactSpeed: 0,
      };
    }

    // Store starting mallet positions for sub-step linear interpolation
    this.p1.prevX = this.p1.x;
    this.p1.prevZ = this.p1.z;
    this.p2.prevX = this.p2.x;
    this.p2.prevZ = this.p2.z;

    // Determine clamped targets for both mallets
    if (attractMode) {
      const p1Ai = this.computeAttractP1Target(dt);
      this.p1.targetX = p1Ai.x;
      this.p1.targetZ = p1Ai.z;
      const p2Ai = this.computeAITarget(dt, 'medium');
      this.p2.targetX = p2Ai.x;
      this.p2.targetZ = p2Ai.z;
    } else {
      if (p1InputTarget) {
        const clamped1 = clampMalletPosition(1, p1InputTarget.x, p1InputTarget.z);
        this.p1.targetX = clamped1.x;
        this.p1.targetZ = clamped1.z;
      } else {
        this.p1.targetX = this.p1.x;
        this.p1.targetZ = this.p1.z;
      }

      if (this.mode === '1p') {
        const p2Ai = this.computeAITarget(dt, this.difficulty);
        this.p2.targetX = p2Ai.x;
        this.p2.targetZ = p2Ai.z;
      } else if (p2InputTarget) {
        const clamped2 = clampMalletPosition(2, p2InputTarget.x, p2InputTarget.z);
        this.p2.targetX = clamped2.x;
        this.p2.targetZ = clamped2.z;
      } else {
        this.p2.targetX = this.p2.x;
        this.p2.targetZ = this.p2.z;
      }
    }

    // Compute smoothed, speed-capped mallet velocities
    this.updateMalletVelocity(this.p1, dt);
    this.updateMalletVelocity(this.p2, dt);

    const subDt = dt / SUBSTEPS;
    const damping = Math.pow(AIR_FRICTION_60HZ, subDt * 60);

    let scoredBy: 1 | 2 | null = null;
    let maxImpactSpeed = 0;

    for (let stepIdx = 0; stepIdx < SUBSTEPS; stepIdx++) {
      const alpha = (stepIdx + 1) / SUBSTEPS;

      // Interpolate mallets across the 12 substeps
      this.p1.x = this.p1.prevX + (this.p1.targetX - this.p1.prevX) * alpha;
      this.p1.z = this.p1.prevZ + (this.p1.targetZ - this.p1.prevZ) * alpha;
      this.p2.x = this.p2.prevX + (this.p2.targetX - this.p2.prevX) * alpha;
      this.p2.z = this.p2.prevZ + (this.p2.targetZ - this.p2.prevZ) * alpha;

      // Advance puck on Y=0 plane
      this.puck.x += this.puck.vx * subDt;
      this.puck.z += this.puck.vz * subDt;

      // Pre-clamp out-of-bounds / NaN anomaly failsafe
      if (
        !Number.isFinite(this.puck.x) ||
        !Number.isFinite(this.puck.z) ||
        !Number.isFinite(this.puck.vx) ||
        !Number.isFinite(this.puck.vz) ||
        Math.abs(this.puck.x) > HALF_W + 1.5 ||
        Math.abs(this.puck.z) > HALF_L + GOAL_DEPTH + 1.5
      ) {
        this.spawnPuck(0);
        events.push({
          type: 'failsafe',
          x: 0,
          z: 0,
          nx: 0,
          nz: 0,
          intensity: 0.3,
          speed: 0,
        });
        break;
      }

      // Air-cushion exponential friction
      this.puck.vx *= damping;
      this.puck.vz *= damping;

      // Resolve mallet-puck collisions
      const m1Hit = this.resolveMalletPuckCollision(this.p1, 1);
      if (m1Hit) {
        events.push(m1Hit);
        if (m1Hit.speed > maxImpactSpeed) maxImpactSpeed = m1Hit.speed;
      }
      const m2Hit = this.resolveMalletPuckCollision(this.p2, 2);
      if (m2Hit) {
        events.push(m2Hit);
        if (m2Hit.speed > maxImpactSpeed) maxImpactSpeed = m2Hit.speed;
      }

      // Resolve rink walls, rounded corners, and goal posts
      const wallContact = this.resolveRinkBoundaries(events);
      if (wallContact.maxImpact > maxImpactSpeed) {
        maxImpactSpeed = wallContact.maxImpact;
      }

      // Pinch / wall-crush protection: if wall push shoved puck back into a mallet,
      // eject puck cleanly along the inward wall normal + tangent so it never tunnels out.
      if (wallContact.hitWall) {
        this.resolvePinchEscape(this.p1, 1, wallContact.nx, wallContact.nz, events);
        this.resolvePinchEscape(this.p2, 2, wallContact.nx, wallContact.nz, events);
        // Re-verify rink containment after pinch escape
        this.resolveRinkBoundaries(events);
      }

      // Cap puck speed strictly
      this.capPuckSpeed();

      // Check goal line crossing (must fully cross the goal line inside mouth)
      if (Math.abs(this.puck.x) <= GOAL_HALF_WIDTH) {
        if (this.puck.z <= -(HALF_L + PUCK_RADIUS)) {
          scoredBy = 1; // Player 1 scored into North (-Z) goal
          events.push({
            type: 'goal',
            player: 1,
            x: this.puck.x,
            z: -HALF_L,
            nx: 0,
            nz: 1,
            intensity: 1,
            speed: this.getPuckSpeed(),
          });
          break;
        }
        if (this.puck.z >= HALF_L + PUCK_RADIUS) {
          scoredBy = 2; // Player 2 scored into South (+Z) goal
          events.push({
            type: 'goal',
            player: 2,
            x: this.puck.x,
            z: HALF_L,
            nx: 0,
            nz: -1,
            intensity: 1,
            speed: this.getPuckSpeed(),
          });
          break;
        }
      }

      // Out-of-bounds anomaly failsafe
      if (
        !Number.isFinite(this.puck.x) ||
        !Number.isFinite(this.puck.z) ||
        !Number.isFinite(this.puck.vx) ||
        !Number.isFinite(this.puck.vz) ||
        Math.abs(this.puck.x) > HALF_W + 1.5 ||
        Math.abs(this.puck.z) > HALF_L + GOAL_DEPTH + 1.5
      ) {
        this.spawnPuck(0);
        events.push({
          type: 'failsafe',
          x: 0,
          z: 0,
          nx: 0,
          nz: 0,
          intensity: 0.3,
          speed: 0,
        });
        break;
      }
    }

    // Settle micro-drift below epsilon
    const finalSpeed = this.getPuckSpeed();
    if (finalSpeed < MIN_PUCK_SPEED_EPS) {
      this.puck.vx = 0;
      this.puck.vz = 0;
    }

    return {
      events,
      scoredBy,
      puckSpeed: this.getPuckSpeed(),
      maxImpactSpeed,
    };
  }

  private updateMalletVelocity(m: MalletState, dt: number): void {
    const rawVx = (m.targetX - m.prevX) / dt;
    const rawVz = (m.targetZ - m.prevZ) / dt;
    let vx = m.vx * (1 - MALLET_VEL_SMOOTHING) + rawVx * MALLET_VEL_SMOOTHING;
    let vz = m.vz * (1 - MALLET_VEL_SMOOTHING) + rawVz * MALLET_VEL_SMOOTHING;

    const speed = Math.hypot(vx, vz);
    if (speed > MAX_MALLET_SPEED) {
      const s = MAX_MALLET_SPEED / speed;
      vx *= s;
      vz *= s;
    }
    // Snap very tiny residual velocity to 0 when stationary
    if (Math.hypot(rawVx, rawVz) < 0.05 && speed < 0.25) {
      vx = 0;
      vz = 0;
    }
    m.vx = vx;
    m.vz = vz;
  }

  private resolveMalletPuckCollision(m: MalletState, player: 1 | 2): PhysicsEvent | null {
    const dx = this.puck.x - m.x;
    const dz = this.puck.z - m.z;
    const minDist = PUCK_RADIUS + MALLET_RADIUS;
    const distSq = dx * dx + dz * dz;

    if (distSq >= minDist * minDist) {
      return null;
    }

    let dist = Math.sqrt(distSq);
    let nx: number;
    let nz: number;
    if (dist < 1e-6) {
      nx = 0;
      nz = player === 1 ? -1 : 1;
      dist = 0;
    } else {
      nx = dx / dist;
      nz = dz / dist;
    }

    // 1. Resolve positional overlap strictly before impulse transfer
    const overlap = minDist - dist;
    this.puck.x += nx * (overlap + 1e-4);
    this.puck.z += nz * (overlap + 1e-4);

    // 2. Compute relative velocity along collision normal
    const rvx = this.puck.vx - m.vx;
    const rvz = this.puck.vz - m.vz;
    const velAlongNormal = rvx * nx + rvz * nz;

    const malletSpeed = Math.hypot(m.vx, m.vz);

    if (velAlongNormal < 0) {
      // Mallet has much higher effective mass than the lightweight air-table puck
      const impulse = -(1 + RESTITUTION_MALLET) * velAlongNormal;
      this.puck.vx += impulse * nx;
      this.puck.vz += impulse * nz;

      // Subtle tangential strike transfer (cut shots feel crisp and controllable)
      const tx = -nz;
      const tz = nx;
      const malletTangential = m.vx * tx + m.vz * tz;
      this.puck.vx += malletTangential * 0.14 * tx;
      this.puck.vz += malletTangential * 0.14 * tz;

      const impactSpeed = Math.abs(velAlongNormal);
      return {
        type: 'mallet',
        player,
        x: m.x + nx * MALLET_RADIUS,
        z: m.z + nz * MALLET_RADIUS,
        nx,
        nz,
        intensity: Math.min(1, impactSpeed / 26),
        speed: impactSpeed,
      };
    } else if (malletSpeed > 1.0 && overlap > 0.01) {
      // Ensure overlapping push transfers minimum outward separation speed
      const pushSpeed = Math.min(malletSpeed * 0.85, 16);
      this.puck.vx += nx * pushSpeed;
      this.puck.vz += nz * pushSpeed;
      return {
        type: 'mallet',
        player,
        x: m.x + nx * MALLET_RADIUS,
        z: m.z + nz * MALLET_RADIUS,
        nx,
        nz,
        intensity: Math.min(1, pushSpeed / 26),
        speed: pushSpeed,
      };
    }

    return null;
  }

  private resolveRinkBoundaries(events: PhysicsEvent[]): {
    hitWall: boolean;
    nx: number;
    nz: number;
    maxImpact: number;
  } {
    let hitWall = false;
    let wallNx = 0;
    let wallNz = 0;
    let maxImpact = 0;

    // 1. Quarter-circle rounded corners
    const absX = Math.abs(this.puck.x);
    const absZ = Math.abs(this.puck.z);
    if (absX > CORNER_CX && absZ > CORNER_CZ && absZ <= HALF_L + PUCK_RADIUS) {
      const sx = this.puck.x >= 0 ? 1 : -1;
      const sz = this.puck.z >= 0 ? 1 : -1;
      const cx = sx * CORNER_CX;
      const cz = sz * CORNER_CZ;
      const dx = this.puck.x - cx;
      const dz = this.puck.z - cz;
      const dist = Math.hypot(dx, dz);
      const maxDist = CORNER_RADIUS - PUCK_RADIUS;

      if (dist > maxDist && dist > 1e-6) {
        // Inward normal points toward corner arc center
        const nx = -dx / dist;
        const nz = -dz / dist;
        this.puck.x = cx + (dx / dist) * maxDist;
        this.puck.z = cz + (dz / dist) * maxDist;

        const vn = this.puck.vx * nx + this.puck.vz * nz;
        if (vn < 0) {
          this.puck.vx -= (1 + RESTITUTION_WALL) * vn * nx;
          this.puck.vz -= (1 + RESTITUTION_WALL) * vn * nz;
          const impact = Math.abs(vn);
          if (impact > maxImpact) maxImpact = impact;
          if (impact > 1.2) {
            events.push({
              type: 'wall',
              x: this.puck.x - nx * PUCK_RADIUS,
              z: this.puck.z - nz * PUCK_RADIUS,
              nx,
              nz,
              intensity: Math.min(1, impact / 24),
              speed: impact,
            });
          }
        }
        hitWall = true;
        wallNx += nx;
        wallNz += nz;
      }
    }

    // 2. Left / Right side walls (only when puck is within main rink length)
    const maxSideX = HALF_W - PUCK_RADIUS;
    if (this.puck.x > maxSideX) {
      this.puck.x = maxSideX;
      if (this.puck.vx > 0) {
        const impact = Math.abs(this.puck.vx);
        this.puck.vx = -this.puck.vx * RESTITUTION_WALL;
        if (impact > maxImpact) maxImpact = impact;
        if (impact > 1.2) {
          events.push({
            type: 'wall',
            x: HALF_W,
            z: this.puck.z,
            nx: -1,
            nz: 0,
            intensity: Math.min(1, impact / 24),
            speed: impact,
          });
        }
      }
      hitWall = true;
      wallNx -= 1;
    } else if (this.puck.x < -maxSideX) {
      this.puck.x = -maxSideX;
      if (this.puck.vx < 0) {
        const impact = Math.abs(this.puck.vx);
        this.puck.vx = -this.puck.vx * RESTITUTION_WALL;
        if (impact > maxImpact) maxImpact = impact;
        if (impact > 1.2) {
          events.push({
            type: 'wall',
            x: -HALF_W,
            z: this.puck.z,
            nx: 1,
            nz: 0,
            intensity: Math.min(1, impact / 24),
            speed: impact,
          });
        }
      }
      hitWall = true;
      wallNx += 1;
    }

    // 3. Goal-post corner circles (4 physical posts at ±GOAL_HALF_WIDTH, ±HALF_L)
    const postMinDist = PUCK_RADIUS + GOAL_POST_RADIUS;
    const postMinDistSq = postMinDist * postMinDist;
    for (let i = 0; i < GOAL_POSTS.length; i++) {
      const post = GOAL_POSTS[i];
      const dx = this.puck.x - post.x;
      const dz = this.puck.z - post.z;
      const distSq = dx * dx + dz * dz;
      if (distSq < postMinDistSq && distSq > 1e-8) {
        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const nz = dz / dist;
        this.puck.x = post.x + nx * postMinDist;
        this.puck.z = post.z + nz * postMinDist;

        const vn = this.puck.vx * nx + this.puck.vz * nz;
        if (vn < 0) {
          this.puck.vx -= (1 + RESTITUTION_POST) * vn * nx;
          this.puck.vz -= (1 + RESTITUTION_POST) * vn * nz;
          const impact = Math.abs(vn);
          if (impact > maxImpact) maxImpact = impact;
          if (impact > 1.0) {
            events.push({
              type: 'post',
              x: post.x + nx * GOAL_POST_RADIUS,
              z: post.z + nz * GOAL_POST_RADIUS,
              nx,
              nz,
              intensity: Math.min(1, impact / 22),
              speed: impact,
            });
          }
        }
        hitWall = true;
        wallNx += nx;
        wallNz += nz;
      }
    }

    // 4. North (-Z) and South (+Z) end walls outside the goal opening
    const inGoalCorridor = Math.abs(this.puck.x) < GOAL_HALF_WIDTH - GOAL_POST_RADIUS * 0.25;
    const maxEndZ = HALF_L - PUCK_RADIUS;

    if (!inGoalCorridor) {
      if (this.puck.z > maxEndZ) {
        this.puck.z = maxEndZ;
        if (this.puck.vz > 0) {
          const impact = Math.abs(this.puck.vz);
          this.puck.vz = -this.puck.vz * RESTITUTION_WALL;
          if (impact > maxImpact) maxImpact = impact;
          if (impact > 1.2) {
            events.push({
              type: 'wall',
              x: this.puck.x,
              z: HALF_L,
              nx: 0,
              nz: -1,
              intensity: Math.min(1, impact / 24),
              speed: impact,
            });
          }
        }
        hitWall = true;
        wallNz -= 1;
      } else if (this.puck.z < -maxEndZ) {
        this.puck.z = -maxEndZ;
        if (this.puck.vz < 0) {
          const impact = Math.abs(this.puck.vz);
          this.puck.vz = -this.puck.vz * RESTITUTION_WALL;
          if (impact > maxImpact) maxImpact = impact;
          if (impact > 1.2) {
            events.push({
              type: 'wall',
              x: this.puck.x,
              z: -HALF_L,
              nx: 0,
              nz: 1,
              intensity: Math.min(1, impact / 24),
              speed: impact,
            });
          }
        }
        hitWall = true;
        wallNz += 1;
      }
    } else if (Math.abs(this.puck.z) > HALF_L) {
      // Inside goal pocket: keep puck inside goal pocket side rails
      const pocketMaxX = GOAL_HALF_WIDTH - PUCK_RADIUS;
      if (this.puck.x > pocketMaxX) {
        this.puck.x = pocketMaxX;
        this.puck.vx = -Math.abs(this.puck.vx) * 0.5;
      } else if (this.puck.x < -pocketMaxX) {
        this.puck.x = -pocketMaxX;
        this.puck.vx = Math.abs(this.puck.vx) * 0.5;
      }
    }

    const nLen = Math.hypot(wallNx, wallNz);
    if (nLen > 1e-6) {
      wallNx /= nLen;
      wallNz /= nLen;
    }

    return { hitWall, nx: wallNx, nz: wallNz, maxImpact };
  }

  /**
   * Pinch / wall-crush protection: when the puck is squeezed between a mallet
   * and an outer wall/corner, slide it cleanly along the wall tangent + inward
   * normal instead of allowing it to tunnel outside the table.
   */
  private resolvePinchEscape(
    m: MalletState,
    player: 1 | 2,
    wallNx: number,
    wallNz: number,
    events: PhysicsEvent[],
  ): void {
    const dx = this.puck.x - m.x;
    const dz = this.puck.z - m.z;
    const minDist = PUCK_RADIUS + MALLET_RADIUS;
    const distSq = dx * dx + dz * dz;

    if (distSq >= minDist * minDist) {
      return;
    }

    // Two unit tangents along the wall
    const tx1 = -wallNz;
    const tz1 = wallNx;
    const tx2 = wallNz;
    const tz2 = -wallNx;

    // Pick the tangent pointing away from the mallet (or toward rink center if aligned)
    const dot1 = dx * tx1 + dz * tz1;
    const dot2 = dx * tx2 + dz * tz2;
    let tx: number;
    let tz: number;
    if (Math.abs(dot1 - dot2) > 1e-4) {
      tx = dot1 >= dot2 ? tx1 : tx2;
      tz = dot1 >= dot2 ? tz1 : tz2;
    } else {
      // Bias toward center of rink (0, 0)
      const toCenter1 = -this.puck.x * tx1 - this.puck.z * tz1;
      tx = toCenter1 >= 0 ? tx1 : tx2;
      tz = toCenter1 >= 0 ? tz1 : tz2;
    }

    // Combine wall tangent (75%) + inward wall normal (65%) and normalize
    let ex = tx * 0.78 + wallNx * 0.62;
    let ez = tz * 0.78 + wallNz * 0.62;
    const eLen = Math.hypot(ex, ez);
    if (eLen > 1e-6) {
      ex /= eLen;
      ez /= eLen;
    } else {
      ex = wallNx;
      ez = wallNz;
    }

    const dist = Math.sqrt(distSq);
    const needed = Math.max(0.08, minDist - dist + 0.04);
    this.puck.x += ex * needed;
    this.puck.z += ez * needed;

    // Give a clean pop-out impulse along the escape vector
    const currentSpeed = Math.hypot(this.puck.vx, this.puck.vz);
    const malletSpeed = Math.hypot(m.vx, m.vz);
    const popSpeed = Math.min(MAX_PUCK_SPEED * 0.65, Math.max(currentSpeed, malletSpeed * 0.7, 9.5));
    this.puck.vx = ex * popSpeed;
    this.puck.vz = ez * popSpeed;

    events.push({
      type: 'pinch',
      player,
      x: this.puck.x,
      z: this.puck.z,
      nx: ex,
      nz: ez,
      intensity: Math.min(1, popSpeed / 24),
      speed: popSpeed,
    });
  }

  private capPuckSpeed(): void {
    const speedSq = this.puck.vx * this.puck.vx + this.puck.vz * this.puck.vz;
    if (speedSq > MAX_PUCK_SPEED * MAX_PUCK_SPEED) {
      const s = MAX_PUCK_SPEED / Math.sqrt(speedSq);
      this.puck.vx *= s;
      this.puck.vz *= s;
    }
  }

  /**
   * Predicts puck X coordinate at targetZ, optionally accounting for side-wall bounces.
   */
  private predictPuckX(targetZ: number, maxTime: number, predictBounces: boolean): number {
    if (Math.abs(this.puck.vz) < 0.35) {
      return this.puck.x;
    }
    const timeToZ = (targetZ - this.puck.z) / this.puck.vz;
    if (timeToZ <= 0 || timeToZ > maxTime) {
      return this.puck.x + this.puck.vx * Math.min(maxTime * 0.5, 0.25);
    }

    let predX = this.puck.x + this.puck.vx * timeToZ;
    const boundX = HALF_W - PUCK_RADIUS;

    if (!predictBounces) {
      return Math.max(-boundX, Math.min(boundX, predX));
    }

    // Reflect across side walls up to 3 times for bank-shot anticipation
    for (let bounces = 0; bounces < 3; bounces++) {
      if (predX > boundX) {
        predX = boundX - (predX - boundX) * RESTITUTION_WALL;
      } else if (predX < -boundX) {
        predX = -boundX + (-boundX - predX) * RESTITUTION_WALL;
      } else {
        break;
      }
    }
    return Math.max(-boundX, Math.min(boundX, predX));
  }

  /**
   * Computes Player 2 (North, -Z) AI target with predictive tracking, defensive
   * retreat, anti-own-goal routing, and difficulty-tuned speed & reaction limits.
   */
  private computeAITarget(dt: number, difficulty: AIDifficulty): Vec2 {
    const profile = AI_PROFILES[difficulty];
    this.aiDecisionTimer -= dt;

    if (this.aiDecisionTimer <= 0) {
      this.aiDecisionTimer = profile.reactionInterval;
      this.aiJitterOffset = (this.nextRandom() * 2 - 1) * profile.aimError;

      const puckOnNorthHalf = this.puck.z <= 0.25;
      const puckApproachingNorth = this.puck.vz < -0.8;
      const puckBehindAI = this.puck.z < this.p2.z - 0.15;

      if (puckOnNorthHalf) {
        if (puckBehindAI) {
          // Puck slipped behind mallet toward AI's own goal — route around it laterally
          // to avoid knocking an own-goal!
          const dodgeSign = this.puck.x >= 0 ? -1 : 1;
          const safeX = this.puck.x + dodgeSign * (MALLET_RADIUS + PUCK_RADIUS + 0.45);
          this.aiDesiredX = Math.max(-HALF_W + MALLET_RADIUS + 0.3, Math.min(HALF_W - MALLET_RADIUS - 0.3, safeX));
          this.aiDesiredZ = Math.max(-HALF_L + MALLET_RADIUS + 0.25, this.puck.z - 0.85);
        } else {
          // Offensive intercept & strike toward South (+Z) goal!
          const leadTime = Math.min(profile.predictionTime * 0.45, 0.18);
          let strikeX = this.puck.x + this.puck.vx * leadTime + this.aiJitterOffset;
          const strikeZ = Math.min(
            profile.attackZLimit,
            this.puck.z + this.puck.vz * leadTime * 0.5 + 0.32 * profile.strikeAggression,
          );

          // Subtle aim offset toward South goal center (0, +HALF_L)
          if (difficulty !== 'easy') {
            const toGoalX = 0 - this.puck.x;
            strikeX -= Math.sign(toGoalX) * Math.min(0.28, Math.abs(toGoalX) * 0.08);
          }

          this.aiDesiredX = strikeX;
          this.aiDesiredZ = strikeZ;
        }
      } else if (puckApproachingNorth) {
        // Puck is on South half but coming fast toward North: intercept on defense line
        const interceptZ = profile.homeZ + 0.75;
        const predX = this.predictPuckX(interceptZ, profile.predictionTime, profile.predictBounces);
        this.aiDesiredX = Math.max(-GOAL_HALF_WIDTH - 0.9, Math.min(GOAL_HALF_WIDTH + 0.9, predX + this.aiJitterOffset));
        this.aiDesiredZ = interceptZ;
      } else {
        // Puck is on South half moving away or idle: retreat smoothly to home guard
        this.aiDesiredX = this.puck.x * 0.38;
        this.aiDesiredZ = profile.homeZ;
      }
    }

    const clampedDesired = clampMalletPosition(2, this.aiDesiredX, this.aiDesiredZ);
    const dx = clampedDesired.x - this.p2.x;
    const dz = clampedDesired.z - this.p2.z;
    const dist = Math.hypot(dx, dz);

    const speedLimit = this.puck.z <= 0.5 ? profile.maxSpeed : profile.defenseSpeed;
    const maxStep = speedLimit * dt;

    if (dist <= maxStep || dist < 1e-5) {
      return clampedDesired;
    }

    return clampMalletPosition(
      2,
      this.p2.x + (dx / dist) * maxStep,
      this.p2.z + (dz / dist) * maxStep,
    );
  }

  /**
   * Gentle Player 1 AI used solely for the live attract-mode title screen background.
   */
  private computeAttractP1Target(dt: number): Vec2 {
    this.p1AttractTimer -= dt;
    if (this.p1AttractTimer <= 0) {
      this.p1AttractTimer = 0.06;
      if (this.puck.z >= -0.2) {
        if (this.puck.z > this.p1.z + 0.15) {
          const dodge = this.puck.x >= 0 ? -1 : 1;
          this.p1AttractDesiredX = this.puck.x + dodge * 1.4;
          this.p1AttractDesiredZ = Math.min(HALF_L - MALLET_RADIUS - 0.25, this.puck.z + 0.8);
        } else {
          this.p1AttractDesiredX = this.puck.x + this.puck.vx * 0.1;
          this.p1AttractDesiredZ = Math.max(MALLET_RADIUS + 0.3, this.puck.z - 0.28);
        }
      } else {
        this.p1AttractDesiredX = this.puck.x * 0.42;
        this.p1AttractDesiredZ = P1_START_Z;
      }
    }

    const desired = clampMalletPosition(1, this.p1AttractDesiredX, this.p1AttractDesiredZ);
    const dx = desired.x - this.p1.x;
    const dz = desired.z - this.p1.z;
    const dist = Math.hypot(dx, dz);
    const maxStep = 14.5 * dt;
    if (dist <= maxStep || dist < 1e-5) return desired;
    return clampMalletPosition(1, this.p1.x + (dx / dist) * maxStep, this.p1.z + (dz / dist) * maxStep);
  }
}
