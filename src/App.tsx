import { useCallback, useEffect, useRef, useState } from 'react';
import { HUD } from './components/HUD';
import { AirHockeyScene } from './game/AirHockeyScene';
import {
  DEFAULT_SETTINGS,
  type DebugTelemetry,
  GOAL_RESET_DELAY,
  type GamePhase,
  type GameSettings,
  HITSTOP_DURATION,
  HITSTOP_SPEED_THRESHOLD,
  MAX_DT,
  type MatchStats,
  PALETTE,
  SUBSTEPS,
} from './game/constants';
import { InputManager } from './game/InputManager';
import { PhysicsEngine } from './game/PhysicsEngine';
import { SoundEngine } from './game/SoundEngine';

function getInitialAutoStart(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('autostart') === '1';
  } catch {
    return false;
  }
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);

  const [phase, setPhase] = useState<GamePhase>(() => (getInitialAutoStart() ? 'playing' : 'title'));
  const [settings, setSettings] = useState<GameSettings>(DEFAULT_SETTINGS);
  const [p1Score, setP1Score] = useState(0);
  const [p2Score, setP2Score] = useState(0);
  const [goalFlashPlayer, setGoalFlashPlayer] = useState<1 | 2 | null>(null);
  const [matchStats, setMatchStats] = useState<MatchStats | null>(null);
  const [debugTelemetry, setDebugTelemetry] = useState<DebugTelemetry | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenNotice, setFullscreenNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  // Mutable simulation refs decoupled from React reconciliation so 60/120Hz loop never triggers re-renders
  const phaseRef = useRef<GamePhase>(phase);
  const settingsRef = useRef<GameSettings>(settings);
  const p1ScoreRef = useRef(0);
  const p2ScoreRef = useRef(0);

  const physicsRef = useRef<PhysicsEngine | null>(null);
  const sceneRef = useRef<AirHockeyScene | null>(null);
  const inputRef = useRef<InputManager | null>(null);
  const soundRef = useRef<SoundEngine | null>(null);

  const matchClockRef = useRef(0);
  const maxPuckSpeedRef = useRef(0);
  const totalHitsRef = useRef(0);
  const goalResetTimerRef = useRef(0);
  const pendingServeToRef = useRef<0 | 1 | 2>(0);
  const hitstopTimerRef = useRef(0);

  // Keep body data-state synchronized immediately for accessibility & verification
  useEffect(() => {
    phaseRef.current = phase;
    document.body.dataset.state = phase;
    if (inputRef.current) {
      inputRef.current.setActive(phase === 'playing');
    }
    if (sceneRef.current) {
      sceneRef.current.setTitleShowcase(phase === 'title');
    }
  }, [phase]);

  // Sync settings changes to engine subsystems
  useEffect(() => {
    settingsRef.current = settings;
    if (physicsRef.current) {
      physicsRef.current.mode = settings.mode;
      physicsRef.current.difficulty = settings.difficulty;
    }
    if (inputRef.current) {
      inputRef.current.setMode(settings.mode);
    }
    if (sceneRef.current) {
      sceneRef.current.setGlowQuality(settings.glowQuality);
      sceneRef.current.setDebugVisible(settings.debugEnabled);
    }
    if (soundRef.current) {
      soundRef.current.setEnabled(settings.soundEnabled);
    }
    if (!settings.debugEnabled) {
      setDebugTelemetry(null);
    }
  }, [settings]);

  const startFreshMatch = useCallback(() => {
    soundRef.current?.unlock();
    soundRef.current?.playUiClick();

    const physics = physicsRef.current;
    const scene = sceneRef.current;
    const input = inputRef.current;

    p1ScoreRef.current = 0;
    p2ScoreRef.current = 0;
    matchClockRef.current = 0;
    maxPuckSpeedRef.current = 0;
    totalHitsRef.current = 0;
    goalResetTimerRef.current = 0;
    pendingServeToRef.current = 0;
    hitstopTimerRef.current = 0;

    setP1Score(0);
    setP2Score(0);
    setGoalFlashPlayer(null);
    setMatchStats(null);

    if (physics) {
      physics.mode = settingsRef.current.mode;
      physics.difficulty = settingsRef.current.difficulty;
      physics.resetMatch();
    }
    if (scene) {
      scene.resetTrail(0, 0);
      scene.setTitleShowcase(false);
    }
    if (input) {
      input.clearAllInputs();
      input.setActive(true);
    }

    // Immediate synchronous state handshake
    phaseRef.current = 'playing';
    document.body.dataset.state = 'playing';
    setPhase('playing');
  }, []);

  const handleResume = useCallback(() => {
    soundRef.current?.unlock();
    soundRef.current?.playUiClick();
    inputRef.current?.clearAllInputs();
    inputRef.current?.setActive(true);
    phaseRef.current = 'playing';
    document.body.dataset.state = 'playing';
    setPhase('playing');
  }, []);

  const handlePause = useCallback(() => {
    soundRef.current?.unlock();
    soundRef.current?.playUiClick();
    inputRef.current?.setActive(false);
    phaseRef.current = 'paused';
    document.body.dataset.state = 'paused';
    setPhase('paused');
  }, []);

  const handleReturnToTitle = useCallback(() => {
    soundRef.current?.unlock();
    soundRef.current?.playUiClick();
    inputRef.current?.setActive(false);
    goalResetTimerRef.current = 0;
    setGoalFlashPlayer(null);
    setMatchStats(null);
    if (physicsRef.current) {
      physicsRef.current.resetMatch();
      physicsRef.current.spawnPuck(0, 12);
    }
    sceneRef.current?.resetTrail(0, 0);
    sceneRef.current?.setTitleShowcase(true);
    phaseRef.current = 'title';
    document.body.dataset.state = 'title';
    setPhase('title');
  }, []);

  const handleUpdateSettings = useCallback((partial: Partial<GameSettings>) => {
    soundRef.current?.unlock();
    soundRef.current?.playUiClick();
    setSettings((prev) => ({ ...prev, ...partial }));
  }, []);

  const showFullscreenHint = useCallback((msg: string) => {
    setFullscreenNotice(msg);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setFullscreenNotice(null);
      noticeTimerRef.current = null;
    }, 4500);
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    soundRef.current?.unlock();
    soundRef.current?.playUiClick();

    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const rootEl = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };

    const currentFs = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;

    if (currentFs) {
      const exitFn = doc.exitFullscreen?.bind(doc) ?? doc.webkitExitFullscreen?.bind(doc);
      if (exitFn) {
        Promise.resolve(exitFn()).catch(() => {});
      }
      return;
    }

    const requestFn =
      rootEl.requestFullscreen?.bind(rootEl) ?? rootEl.webkitRequestFullscreen?.bind(rootEl);

    if (!requestFn) {
      showFullscreenHint('若 iPad Safari 限制全螢幕，請點選「分享 → 加入主畫面」即可全螢幕遊玩');
      return;
    }

    Promise.resolve(requestFn()).catch(() => {
      showFullscreenHint('若此瀏覽器或預覽視窗限制全螢幕，請在新分頁開啟或加入主畫面');
    });
  }, [showFullscreenHint]);

  // Listen for fullscreen changes to sync UI & refit 3D tabletop immediately
  useEffect(() => {
    const syncFs = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      setIsFullscreen(Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement));
      const mountEl = canvasMountRef.current;
      if (mountEl && sceneRef.current) {
        sceneRef.current.resize(mountEl.clientWidth, mountEl.clientHeight);
        inputRef.current?.updateCanvasRect();
      }
    };
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  // Global keyboard shortcuts (Enter/Space on title, Esc/P to pause/resume, M to mute, F fullscreen)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (phaseRef.current === 'title' && (e.code === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        startFreshMatch();
        return;
      }
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (phaseRef.current === 'playing') {
          e.preventDefault();
          handlePause();
        } else if (phaseRef.current === 'paused') {
          e.preventDefault();
          handleResume();
        }
        return;
      }
      if (e.code === 'KeyM') {
        setSettings((prev) => ({ ...prev, soundEnabled: !prev.soundEnabled }));
        return;
      }
      if (e.code === 'KeyF') {
        e.preventDefault();
        handleToggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [startFreshMatch, handlePause, handleResume, handleToggleFullscreen]);

  // Mount Three.js scene, physics, multi-touch input, and Web Audio ONCE
  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    const physics = new PhysicsEngine();
    const sound = new SoundEngine();
    const airScene = new AirHockeyScene(mountEl);
    const input = new InputManager(airScene.renderer.domElement, airScene.camera, () => {
      sound.unlock();
    });

    physicsRef.current = physics;
    soundRef.current = sound;
    sceneRef.current = airScene;
    inputRef.current = input;

    // Apply initial settings
    physics.mode = settingsRef.current.mode;
    physics.difficulty = settingsRef.current.difficulty;
    input.setMode(settingsRef.current.mode);
    airScene.setGlowQuality(settingsRef.current.glowQuality);
    airScene.setDebugVisible(settingsRef.current.debugEnabled);
    sound.setEnabled(settingsRef.current.soundEnabled);

    if (phaseRef.current === 'title') {
      physics.resetMatch();
      physics.spawnPuck(0, 11.5); // Lively ambient title rally
      airScene.setTitleShowcase(true);
      input.setActive(false);
    } else {
      physics.resetMatch();
      airScene.setTitleShowcase(false);
      input.setActive(true);
    }

    const handleResize = () => {
      if (!mountEl) return;
      const w = mountEl.clientWidth || window.innerWidth;
      const h = mountEl.clientHeight || window.innerHeight;
      airScene.resize(w, h);
      input.updateCanvasRect();
    };
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(handleResize);
      resizeObserver.observe(mountEl);
    }

    // Loop & software-WebGL pacing (strictly following Three.js skill afterDraw fenceSync)
    let disposed = false;
    let frameId = 0;
    let lastTime = performance.now();
    let fpsSmoothed = 60;
    let debugEmitAccum = 0;

    const afterDraw = (cb: () => void) => {
      const gl = airScene.renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    };

    const tick = () => {
      if (disposed) return;

      const now = performance.now();
      const rawDt = Math.max(0.001, (now - lastTime) / 1000);
      lastTime = now;
      const dt = Math.min(rawDt, MAX_DT);

      const instFps = Math.min(240, 1 / rawDt);
      fpsSmoothed = fpsSmoothed * 0.88 + instFps * 0.12;

      const currentPhase = phaseRef.current;
      let p1RawHit = null;
      let p2RawHit = null;
      let puckVisible = true;

      if (currentPhase === 'title') {
        // Live attract-mode rally on the 3D table behind title menu
        const result = physics.step(dt, null, null, true);
        if (result.scoredBy !== null) {
          physics.spawnPuck(0, 11.5);
          airScene.resetTrail(0, 0);
        }
        // Keep attract rally moving gently if puck stalls
        if (result.puckSpeed < 1.2) {
          physics.setPuckState(physics.puck.x, physics.puck.z, 6.5, physics.puck.z >= 0 ? -9.5 : 9.5);
        }
      } else if (currentPhase === 'playing') {
        matchClockRef.current += dt;

        const snap = input.getFrameTargets(dt, physics.p1, physics.p2);
        p1RawHit = snap.p1RawHit;
        p2RawHit = snap.p2RawHit;

        if (goalResetTimerRef.current > 0) {
          // Goal celebration beat: mallets stay responsive while puck rests before respawn
          puckVisible = false;
          goalResetTimerRef.current -= dt;
          if (snap.p1Target) {
            physics.setMalletImmediate(1, snap.p1Target.x, snap.p1Target.z);
          }
          if (settingsRef.current.mode === '2p' && snap.p2Target) {
            physics.setMalletImmediate(2, snap.p2Target.x, snap.p2Target.z);
          }
          if (goalResetTimerRef.current <= 0) {
            setGoalFlashPlayer(null);
            physics.spawnPuck(pendingServeToRef.current, 0);
            airScene.resetTrail(physics.puck.x, physics.puck.z);
            puckVisible = true;
          }
        } else if (hitstopTimerRef.current > 0) {
          // Brief 36ms sim hitstop on heavy strikes while visual flashes/shake keep ticking
          hitstopTimerRef.current -= dt;
        } else {
          const result = physics.step(dt, snap.p1Target, snap.p2Target, false);

          if (result.puckSpeed > maxPuckSpeedRef.current) {
            maxPuckSpeedRef.current = result.puckSpeed;
          }

          if (result.maxImpactSpeed >= HITSTOP_SPEED_THRESHOLD) {
            hitstopTimerRef.current = HITSTOP_DURATION;
          }

          // Process physics events into procedural audio, sparks, hit flashes, & camera shake
          for (let i = 0; i < result.events.length; i++) {
            const ev = result.events[i];
            if (ev.type === 'mallet') {
              totalHitsRef.current += 1;
              sound.playMalletHit(ev.intensity);
              if (ev.player) {
                airScene.triggerMalletFlash(ev.player, ev.intensity);
              }
              const sparkColor =
                ev.player === 1 ? PALETTE.p1CyanHex : PALETTE.p2MagentaHex;
              const sparkCount = ev.intensity > 0.55 ? 14 : 6;
              airScene.spawnSparks(ev.x, ev.z, ev.nx, ev.nz, sparkCount, sparkColor, ev.intensity);
              if (ev.intensity > 0.65) {
                airScene.addCameraShake(0.22 * ev.intensity);
              }
            } else if (ev.type === 'wall') {
              sound.playWallHit(ev.intensity);
              if (ev.intensity > 0.28) {
                airScene.spawnSparks(
                  ev.x,
                  ev.z,
                  ev.nx,
                  ev.nz,
                  Math.round(4 + ev.intensity * 8),
                  PALETTE.puckCoreHex,
                  ev.intensity,
                );
              }
            } else if (ev.type === 'post') {
              sound.playPostHit(ev.intensity);
              airScene.spawnSparks(ev.x, ev.z, ev.nx, ev.nz, 10, 0xffffff, ev.intensity);
              airScene.addCameraShake(0.18 * ev.intensity);
            } else if (ev.type === 'pinch') {
              sound.playMalletHit(ev.intensity * 0.8);
              airScene.spawnSparks(ev.x, ev.z, ev.nx, ev.nz, 8, PALETTE.puckCoreHex, ev.intensity);
            } else if (ev.type === 'goal' && ev.player) {
              const scorer = ev.player;
              airScene.triggerGoalEffect(scorer, ev.x, ev.z);
              puckVisible = false;

              if (scorer === 1) {
                p1ScoreRef.current += 1;
                setP1Score(p1ScoreRef.current);
              } else {
                p2ScoreRef.current += 1;
                setP2Score(p2ScoreRef.current);
              }

              const target = settingsRef.current.targetScore;
              if (p1ScoreRef.current >= target || p2ScoreRef.current >= target) {
                sound.playVictory();
                const winner: 1 | 2 = p1ScoreRef.current >= target ? 1 : 2;
                setGoalFlashPlayer(null);
                setMatchStats({
                  winner,
                  p1Score: p1ScoreRef.current,
                  p2Score: p2ScoreRef.current,
                  maxPuckSpeed: maxPuckSpeedRef.current,
                  totalHits: totalHitsRef.current,
                  elapsedSeconds: matchClockRef.current,
                  mode: settingsRef.current.mode,
                  difficulty: settingsRef.current.difficulty,
                });
                input.setActive(false);
                phaseRef.current = 'gameover';
                document.body.dataset.state = 'gameover';
                setPhase('gameover');
              } else {
                sound.playGoal(scorer);
                setGoalFlashPlayer(scorer);
                goalResetTimerRef.current = GOAL_RESET_DELAY;
                // Conceding player receives the serve
                pendingServeToRef.current = scorer === 1 ? 2 : 1;
              }
            }
          }
        }

        // Throttled debug HUD readout (~10 Hz) only when user enables Debug HUD
        if (settingsRef.current.debugEnabled) {
          debugEmitAccum += rawDt;
          if (debugEmitAccum >= 0.1) {
            debugEmitAccum = 0;
            setDebugTelemetry({
              fps: fpsSmoothed,
              puckSpeed: physics.getPuckSpeed(),
              p1PointerId: snap.p1PointerId,
              p2PointerId: snap.p2PointerId,
              p1Pos: { x: physics.p1.x, z: physics.p1.z },
              p2Pos: { x: physics.p2.x, z: physics.p2.z },
              p1Target: snap.p1Target,
              p2Target: snap.p2Target,
              puckPos: { x: physics.puck.x, z: physics.puck.z },
              substeps: SUBSTEPS,
              isSoftwareGl: airScene.isSoftwareGl,
            });
          }
        }
      }

      airScene.syncAndRender(
        dt,
        physics.puck,
        physics.getPuckSpeed(),
        physics.p1,
        physics.p2,
        p1RawHit,
        p2RawHit,
        puckVisible,
      );

      if (airScene.isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    if (airScene.isSoftwareGl) {
      // Draw initial frame then enter fenceSync-paced software loop
      airScene.syncAndRender(
        1 / 60,
        physics.puck,
        physics.getPuckSpeed(),
        physics.p1,
        physics.p2,
        null,
        null,
        true,
      );
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      input.dispose();
      airScene.dispose();
      sound.dispose();
      physicsRef.current = null;
      sceneRef.current = null;
      inputRef.current = null;
      soundRef.current = null;
    };
  }, []);

  return (
    <main className="fixed inset-0 w-full h-full overflow-hidden bg-[#e8eef5]">
      {/* Isolated WebGL canvas container (never re-rendered by React HUD updates) */}
      <div ref={canvasMountRef} className="fixed inset-0 w-full h-full" />

      <HUD
        phase={phase}
        settings={settings}
        p1Score={p1Score}
        p2Score={p2Score}
        goalFlashPlayer={goalFlashPlayer}
        matchStats={matchStats}
        debugTelemetry={debugTelemetry}
        isFullscreen={isFullscreen}
        fullscreenNotice={fullscreenNotice}
        onToggleFullscreen={handleToggleFullscreen}
        onStartMatch={startFreshMatch}
        onResume={handleResume}
        onPause={handlePause}
        onRestart={startFreshMatch}
        onReturnToTitle={handleReturnToTitle}
        onUpdateSettings={handleUpdateSettings}
      />
    </main>
  );
}
