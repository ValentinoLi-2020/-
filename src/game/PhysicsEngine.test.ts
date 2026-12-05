import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CORNER_RADIUS,
  GOAL_HALF_WIDTH,
  HALF_L,
  HALF_W,
  MALLET_RADIUS,
  MAX_PUCK_SPEED,
  PUCK_RADIUS,
} from './constants';
import { PhysicsEngine, clampMalletPosition } from './PhysicsEngine';

test('strict half-court & rounded-corner clamping prevents mallets from crossing midline or walls', () => {
  // Player 1 tries to drag deep into Player 2's North half and outside right wall
  const p1 = clampMalletPosition(1, HALF_W + 5, -5);
  assert.ok(p1.z >= MALLET_RADIUS - 1e-6, 'P1 must stay in South half (z >= MALLET_RADIUS)');
  assert.ok(p1.x <= HALF_W - MALLET_RADIUS + 1e-6, 'P1 must stay inside right wall');

  // Player 2 tries to drag into South half and outside left wall
  const p2 = clampMalletPosition(2, -HALF_W - 5, 5);
  assert.ok(p2.z <= -MALLET_RADIUS + 1e-6, 'P2 must stay in North half (z <= -MALLET_RADIUS)');
  assert.ok(p2.x >= -HALF_W + MALLET_RADIUS - 1e-6, 'P2 must stay inside left wall');

  // Rounded corner containment check
  const cornerP1 = clampMalletPosition(1, HALF_W, HALF_L);
  const cx = HALF_W - CORNER_RADIUS;
  const cz = HALF_L - CORNER_RADIUS;
  const distFromArcCenter = Math.hypot(cornerP1.x - cx, cornerP1.z - cz);
  assert.ok(
    distFromArcCenter <= CORNER_RADIUS - MALLET_RADIUS + 1e-4,
    'Mallet must stay inside rounded quarter-circle corner',
  );
});

test('high-speed mallet swipe transfers elastic momentum without tunneling and caps puck speed', () => {
  const engine = new PhysicsEngine();
  engine.mode = '2p';
  engine.setMalletImmediate(1, 0, 3.0);
  engine.setPuckState(0, 1.5, 0, 0);

  // Violent upward swipe right through the puck in a single frame
  const result = engine.step(1 / 60, { x: 0, z: MALLET_RADIUS }, null);

  assert.ok(result.events.some((e) => e.type === 'mallet' && e.player === 1), 'Must detect mallet hit');
  assert.ok(engine.puck.vz < -5, 'Puck should launch strongly toward North (-Z)');
  assert.ok(engine.getPuckSpeed() <= MAX_PUCK_SPEED + 1e-5, 'Puck speed must be capped at MAX_PUCK_SPEED');

  // Verify no overlap remains after collision resolution
  const dist = Math.hypot(engine.puck.x - engine.p1.x, engine.puck.z - engine.p1.z);
  assert.ok(dist >= PUCK_RADIUS + MALLET_RADIUS - 1e-3, 'Puck and mallet must not remain overlapping');
});

test('pinch / wall-crush protection ejects puck cleanly inside rink instead of tunneling outside wall', () => {
  const engine = new PhysicsEngine();
  engine.mode = '2p';
  // Place puck tight against right side wall
  engine.setPuckState(HALF_W - PUCK_RADIUS - 0.01, 3.0, 0, 0);
  // Slam Player 1 mallet directly into puck toward right wall
  engine.setMalletImmediate(1, HALF_W - PUCK_RADIUS - MALLET_RADIUS - 0.3, 3.0);

  for (let i = 0; i < 6; i++) {
    engine.step(1 / 60, { x: HALF_W - MALLET_RADIUS, z: 3.0 }, null);
    assert.ok(
      Math.abs(engine.puck.x) <= HALF_W - PUCK_RADIUS + 1e-3,
      `Puck must never tunnel outside side wall (x=${engine.puck.x})`,
    );
    assert.ok(Number.isFinite(engine.puck.x) && Number.isFinite(engine.puck.z));
  }
});

test('rounded corner arcs smoothly deflect puck inward rather than trapping it', () => {
  const engine = new PhysicsEngine();
  engine.mode = '2p';
  engine.setMalletImmediate(1, 0, HALF_L - 2);
  engine.setMalletImmediate(2, 0, -HALF_L + 2);

  // Launch puck straight into the +X, +Z corner
  engine.setPuckState(HALF_W - 1.5, HALF_L - 1.5, 16, 16);

  let hitWall = false;
  for (let i = 0; i < 20; i++) {
    const res = engine.step(1 / 60, null, null);
    if (res.events.some((e) => e.type === 'wall')) hitWall = true;
    assert.ok(Math.abs(engine.puck.x) <= HALF_W - PUCK_RADIUS + 1e-2);
    assert.ok(engine.puck.z <= HALF_L - PUCK_RADIUS + 1e-2);
  }

  assert.ok(hitWall, 'Puck should bounce off the rounded corner arc');
  assert.ok(engine.getPuckSpeed() > 5, 'Puck should retain momentum after corner bounce');
  assert.ok(engine.puck.vx < 0 || engine.puck.vz < 0, 'Puck should deflect inward away from corner');
});

test('goal detection triggers only when puck fully crosses North/South goal line and posts deflect cleanly', () => {
  // 1. North goal (-Z) scored by Player 1
  const engine1 = new PhysicsEngine();
  engine1.setPuckState(0, -HALF_L + 0.5, 0, -24);
  let scorer1: 1 | 2 | null = null;
  for (let i = 0; i < 15 && scorer1 === null; i++) {
    const res = engine1.step(1 / 60, null, null);
    if (res.scoredBy) scorer1 = res.scoredBy;
  }
  assert.equal(scorer1, 1, 'Crossing North (-Z) goal line must score for Player 1');

  // 2. South goal (+Z) scored by Player 2
  const engine2 = new PhysicsEngine();
  engine2.setPuckState(0, HALF_L - 0.5, 0, 24);
  let scorer2: 1 | 2 | null = null;
  for (let i = 0; i < 15 && scorer2 === null; i++) {
    const res = engine2.step(1 / 60, null, null);
    if (res.scoredBy) scorer2 = res.scoredBy;
  }
  assert.equal(scorer2, 2, 'Crossing South (+Z) goal line must score for Player 2');

  // 3. Direct hit on North-Right goal post must bounce off rather than scoring
  const enginePost = new PhysicsEngine();
  enginePost.setPuckState(GOAL_HALF_WIDTH + 0.12, -HALF_L + 1.2, 0, -18);
  let postHit = false;
  let scored = false;
  for (let i = 0; i < 12; i++) {
    const res = enginePost.step(1 / 60, null, null);
    if (res.events.some((e) => e.type === 'post')) postHit = true;
    if (res.scoredBy !== null) scored = true;
  }
  assert.ok(postHit, 'Puck should collide with physical goal post circle');
  assert.equal(scored, false, 'Post rebound must not falsely trigger a goal');
});

test('failsafe out-of-bounds recovery respawns puck safely at center', () => {
  const engine = new PhysicsEngine();
  engine.setPuckState(999, -999, 0, 0);
  const res = engine.step(1 / 60, null, null);
  assert.ok(res.events.some((e) => e.type === 'failsafe'), 'Failsafe event should fire');
  assert.equal(engine.puck.x, 0);
  assert.equal(engine.puck.z, 0);
});

test('AI opponent in 1P mode tracks incoming puck on North half and respects half-court bounds', () => {
  for (const difficulty of ['easy', 'medium', 'pro'] as const) {
    const engine = new PhysicsEngine();
    engine.mode = '1p';
    engine.difficulty = difficulty;
    engine.resetMatch();

    // Send puck smoothly into North half toward right side
    engine.setPuckState(1.6, -2.5, 0.5, -5.0);
    const startX = engine.p2.x;

    for (let i = 0; i < 24; i++) {
      engine.step(1 / 60, null, null);
      assert.ok(
        engine.p2.z <= -MALLET_RADIUS + 1e-5,
        `AI (${difficulty}) must stay strictly inside North half-court`,
      );
    }

    assert.ok(engine.p2.x > startX + 0.3, `AI (${difficulty}) should track puck moving to +X`);
  }
});
