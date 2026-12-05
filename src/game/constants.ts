export type GameMode = '2p' | '1p';
export type AIDifficulty = 'easy' | 'medium' | 'pro';
export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover';
export type GlowQuality = 'high' | 'performance';

export interface GameSettings {
  mode: GameMode;
  difficulty: AIDifficulty;
  targetScore: 5 | 7 | 10;
  glowQuality: GlowQuality;
  soundEnabled: boolean;
  debugEnabled: boolean;
}

export interface Vec2 {
  x: number;
  z: number;
}

export interface PhysicsEvent {
  type: 'mallet' | 'wall' | 'post' | 'goal' | 'pinch' | 'failsafe';
  x: number;
  z: number;
  nx: number;
  nz: number;
  intensity: number; // 0..1 normalized
  speed: number;
  player?: 1 | 2; // scoring player for 'goal', striking player for 'mallet'
}

export interface DebugTelemetry {
  fps: number;
  puckSpeed: number;
  p1PointerId: number | null;
  p2PointerId: number | null;
  p1Pos: Vec2;
  p2Pos: Vec2;
  p1Target: Vec2 | null;
  p2Target: Vec2 | null;
  puckPos: Vec2;
  substeps: number;
  isSoftwareGl: boolean;
}

export interface MatchStats {
  winner: 1 | 2;
  p1Score: number;
  p2Score: number;
  maxPuckSpeed: number;
  totalHits: number;
  elapsedSeconds: number;
  mode: GameMode;
  difficulty: AIDifficulty;
}

// ============================================================
// Table Dimensions (World Units, Y = 0 playing surface)
// X = width (-HALF_W .. +HALF_W)
// Z = length (-HALF_L .. +HALF_L), P1 = South (+Z), P2 = North (-Z)
// ============================================================
export const TABLE_WIDTH = 10.0;
export const TABLE_LENGTH = 17.6;
export const HALF_W = TABLE_WIDTH / 2; // 5.0
export const HALF_L = TABLE_LENGTH / 2; // 8.8

export const CORNER_RADIUS = 1.4;
export const GOAL_WIDTH = 3.6;
export const GOAL_HALF_WIDTH = GOAL_WIDTH / 2; // 1.8
export const GOAL_DEPTH = 1.15;
export const GOAL_POST_RADIUS = 0.16;

export const WALL_THICKNESS = 0.52;
export const WALL_HEIGHT = 0.64;

// Disc dimensions
export const PUCK_RADIUS = 0.44;
export const PUCK_HEIGHT = 0.16;
export const MALLET_RADIUS = 0.72;
export const MALLET_BASE_HEIGHT = 0.22;
export const MALLET_KNOB_HEIGHT = 0.56;

// Starting positions
export const P1_START_Z = HALF_L - 2.3;
export const P2_START_Z = -HALF_L + 2.3;
export const SERVE_OFFSET_Z = 2.1;

// ============================================================
// Deterministic Sub-Stepped Physics Tuning
// ============================================================
export const SUBSTEPS = 12;
export const MAX_DT = 1 / 30;
export const MAX_MALLET_SPEED = 46.0;
export const MAX_PUCK_SPEED = 40.0;
export const RESTITUTION_MALLET = 0.92;
export const RESTITUTION_WALL = 0.88;
export const RESTITUTION_POST = 0.86;
export const AIR_FRICTION_60HZ = 0.996;
export const MIN_PUCK_SPEED_EPS = 0.025;
export const MALLET_VEL_SMOOTHING = 0.58;
export const KEYBOARD_MALLET_SPEED = 16.5;

// Game feel tuning
export const HITSTOP_SPEED_THRESHOLD = 21.0;
export const HITSTOP_DURATION = 0.036;
export const GOAL_RESET_DELAY = 1.05;

// ============================================================
// AI Difficulty Tiers
// ============================================================
export interface AIProfile {
  maxSpeed: number;
  defenseSpeed: number;
  reactionInterval: number; // seconds between aim updates
  predictionTime: number; // seconds ahead to predict puck
  predictBounces: boolean;
  aimError: number; // max X offset jitter
  strikeAggression: number; // 0..1
  attackZLimit: number; // how far toward center line AI attacks
  homeZ: number;
}

export const AI_PROFILES: Record<AIDifficulty, AIProfile> = {
  easy: {
    maxSpeed: 10.5,
    defenseSpeed: 7.5,
    reactionInterval: 0.13,
    predictionTime: 0.14,
    predictBounces: false,
    aimError: 0.62,
    strikeAggression: 0.45,
    attackZLimit: -1.8,
    homeZ: -HALF_L + 2.25,
  },
  medium: {
    maxSpeed: 17.2,
    defenseSpeed: 12.2,
    reactionInterval: 0.065,
    predictionTime: 0.34,
    predictBounces: false,
    aimError: 0.28,
    strikeAggression: 0.72,
    attackZLimit: -1.05,
    homeZ: -HALF_L + 2.35,
  },
  pro: {
    maxSpeed: 26.5,
    defenseSpeed: 18.5,
    reactionInterval: 0.022,
    predictionTime: 0.62,
    predictBounces: true,
    aimError: 0.07,
    strikeAggression: 0.94,
    attackZLimit: -MALLET_RADIUS - 0.12,
    homeZ: -HALF_L + 2.5,
  },
};

// ============================================================
// Physical White Tabletop Palette (Blue Puck, Red P1, Emerald P2)
// ============================================================
export const PALETTE = {
  bgDeep: '#e8eef5',
  bgHex: 0xe8eef5,
  tableSurface: '#f7f9fc',
  chassisDark: '#cbd5e1',
  chassisTrim: '#94a3b8',
  p1Cyan: '#e11d48', // Player 1: Classic Arcade Red
  p1CyanHex: 0xe11d48,
  p1CyanDark: 0x9f1239,
  p2Magenta: '#059669', // Player 2 / AI: Classic Arcade Emerald
  p2MagentaHex: 0x059669,
  p2MagentaDark: 0x065f46,
  puckCore: '#1d63ff', // Classic Royal Blue Puck
  puckCoreHex: 0x1d63ff,
  puckAmberHex: 0x3b82f6,
  neutralGlow: '#2563eb',
  neutralGlowHex: 0x2563eb,
} as const;

export const DEFAULT_SETTINGS: GameSettings = {
  mode: '2p',
  difficulty: 'medium',
  targetScore: 7,
  glowQuality: 'high',
  soundEnabled: true,
  debugEnabled: false,
};
