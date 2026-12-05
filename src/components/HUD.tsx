import React from 'react';
import {
  type AIDifficulty,
  type DebugTelemetry,
  type GameMode,
  type GamePhase,
  type GameSettings,
  type MatchStats,
} from '../game/constants';

interface HUDProps {
  phase: GamePhase;
  settings: GameSettings;
  p1Score: number;
  p2Score: number;
  goalFlashPlayer: 1 | 2 | null;
  matchStats: MatchStats | null;
  debugTelemetry: DebugTelemetry | null;
  isFullscreen: boolean;
  fullscreenNotice: string | null;
  onToggleFullscreen: () => void;
  onStartMatch: () => void;
  onResume: () => void;
  onPause: () => void;
  onRestart: () => void;
  onReturnToTitle: () => void;
  onUpdateSettings: (partial: Partial<GameSettings>) => void;
}

function TabletopTitleLockup() {
  return (
    <div className="flex flex-col items-center select-none">
      <svg
        viewBox="0 0 380 86"
        className="w-full max-w-[340px] h-auto"
        role="img"
        aria-label="桌上空氣曲棍球 3D"
      >
        {/* Outer clean white-metal rink badge */}
        <path
          d="M 18 12 L 164 12 L 176 4 L 204 4 L 216 12 L 362 12 L 372 22 L 372 64 L 362 74 L 216 74 L 204 82 L 176 82 L 164 74 L 18 74 L 8 64 L 8 22 Z"
          fill="#f8fafc"
          stroke="#cbd5e1"
          strokeWidth="2.2"
        />

        {/* Subtle air-jet perforation dot pattern accents inside crest */}
        <g fill="#1e293b" fillOpacity="0.16">
          <circle cx="34" cy="28" r="1.5" />
          <circle cx="48" cy="28" r="1.5" />
          <circle cx="34" cy="43" r="1.5" />
          <circle cx="48" cy="43" r="1.5" />
          <circle cx="34" cy="58" r="1.5" />
          <circle cx="48" cy="58" r="1.5" />
          <circle cx="332" cy="28" r="1.5" />
          <circle cx="346" cy="28" r="1.5" />
          <circle cx="332" cy="43" r="1.5" />
          <circle cx="346" cy="43" r="1.5" />
          <circle cx="332" cy="58" r="1.5" />
          <circle cx="346" cy="58" r="1.5" />
        </g>

        {/* Left Classic Red Rail Accent */}
        <path
          d="M 18 12 L 8 22 L 8 64 L 18 74 L 128 74"
          fill="none"
          stroke="#e11d48"
          strokeWidth="3.2"
          strokeLinecap="round"
        />

        {/* Right Classic Emerald Rail Accent */}
        <path
          d="M 362 74 L 372 64 L 372 22 L 362 12 L 252 12"
          fill="none"
          stroke="#059669"
          strokeWidth="3.2"
          strokeLinecap="round"
        />

        {/* Blue puck emblem behind title */}
        <circle cx="190" cy="43" r="21" fill="#2563eb" fillOpacity="0.1" stroke="#2563eb" strokeOpacity="0.35" strokeWidth="1.6" />

        {/* Main Display Title in Traditional Chinese */}
        <text
          x="190"
          y="42"
          textAnchor="middle"
          fill="#0f172a"
          fontFamily="-apple-system, BlinkMacSystemFont, PingFang TC, Microsoft JhengHei, sans-serif"
          fontWeight="900"
          fontSize="24"
          letterSpacing="3"
        >
          桌上空氣曲棍球
        </text>
        <text
          x="190"
          y="62"
          textAnchor="middle"
          fill="#1d63ff"
          fontFamily="SF Pro Rounded, SF Pro Display, -apple-system, sans-serif"
          fontWeight="800"
          fontSize="11"
          letterSpacing="5"
        >
          AIR HOCKEY 3D
        </text>
      </svg>
    </div>
  );
}

function PauseIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" aria-hidden="true">
      <rect x="6" y="5" width="4" height="14" rx="1" fill="#0f172a" />
      <rect x="14" y="5" width="4" height="14" rx="1" fill="#0f172a" />
    </svg>
  );
}

function FullscreenIcon({ isFullscreen }: { isFullscreen: boolean }) {
  if (isFullscreen) {
    return (
      <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="#0f172a" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M8 3v3a2 2 0 0 1-2 2H3" />
        <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
        <path d="M3 16h3a2 2 0 0 1 2 2v3" />
        <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="#0f172a" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 8V5a2 2 0 0 1 2-2h3" />
      <path d="M16 3h3a2 2 0 0 1 2 2v3" />
      <path d="M21 16v3a2 2 0 0 1-2 2h-3" />
      <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
    </svg>
  );
}

function SettingsPanel({
  settings,
  isFullscreen,
  onToggleFullscreen,
  onUpdateSettings,
}: {
  settings: GameSettings;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onUpdateSettings: (partial: Partial<GameSettings>) => void;
}) {
  const modes: Array<{ value: GameMode; label: string }> = [
    { value: '2p', label: '雙人 iPad 桌上對戰' },
    { value: '1p', label: '單人對戰電腦' },
  ];
  const diffs: Array<{ value: AIDifficulty; label: string }> = [
    { value: 'easy', label: '簡單' },
    { value: 'medium', label: '中等' },
    { value: 'pro', label: '專家' },
  ];
  const targets: Array<5 | 7 | 10> = [5, 7, 10];

  return (
    <div className="space-y-3.5 text-left">
      {/* Mode selector */}
      <div>
        <div className="text-[11px] font-bold tracking-[0.12em] text-slate-500 mb-1.5">
          對戰模式
        </div>
        <div className="grid grid-cols-2 gap-2">
          {modes.map((m) => {
            const active = settings.mode === m.value;
            return (
              <button
                key={m.value}
                type="button"
                aria-pressed={active}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onUpdateSettings({ mode: m.value });
                }}
                className={`px-3 py-2.5 rounded-xl text-xs sm:text-sm font-bold border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#1d63ff] border-[#1d63ff] text-white'
                    : 'bg-slate-50 border-slate-300 text-slate-700 hover:border-slate-400'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* AI Difficulty */}
      <div className={settings.mode === '2p' ? 'opacity-45' : ''}>
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[11px] font-bold tracking-[0.12em] text-slate-500">
            電腦難度
          </span>
          {settings.mode === '2p' && (
            <span className="text-[11px] text-slate-400">僅限單人模式</span>
          )}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {diffs.map((d) => {
            const active = settings.difficulty === d.value;
            return (
              <button
                key={d.value}
                type="button"
                disabled={settings.mode === '2p'}
                aria-pressed={active}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onUpdateSettings({ difficulty: d.value });
                }}
                className={`px-2.5 py-2 rounded-xl text-xs font-bold border transition-colors ${
                  settings.mode === '2p' ? 'cursor-not-allowed' : 'cursor-pointer'
                } ${
                  active
                    ? 'bg-[#059669] border-[#059669] text-white'
                    : 'bg-slate-50 border-slate-300 text-slate-700 hover:border-slate-400'
                }`}
              >
                {d.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Target Score */}
      <div>
        <div className="text-[11px] font-bold tracking-[0.12em] text-slate-500 mb-1.5">
          獲勝分數
        </div>
        <div className="grid grid-cols-3 gap-2">
          {targets.map((score) => {
            const active = settings.targetScore === score;
            return (
              <button
                key={score}
                type="button"
                aria-pressed={active}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onUpdateSettings({ targetScore: score });
                }}
                className={`px-2.5 py-2 rounded-xl text-sm font-display font-bold tabular-nums border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#e11d48] border-[#e11d48] text-white'
                    : 'bg-slate-50 border-slate-300 text-slate-700 hover:border-slate-400'
                }`}
              >
                {score} 分
              </button>
            );
          })}
        </div>
      </div>

      {/* Toggles row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-0.5">
        <button
          type="button"
          aria-pressed={isFullscreen}
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleFullscreen();
          }}
          className={`px-2 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
            isFullscreen
              ? 'bg-[#1d63ff]/12 border-[#1d63ff] text-[#1d4ed8]'
              : 'bg-slate-50 border-slate-300 text-slate-700 hover:border-slate-400'
          }`}
        >
          {isFullscreen ? '退出全螢幕' : '全螢幕'}
        </button>

        <button
          type="button"
          aria-pressed={settings.glowQuality === 'high'}
          onClick={(e) => {
            e.currentTarget.blur();
            onUpdateSettings({
              glowQuality: settings.glowQuality === 'high' ? 'performance' : 'high',
            });
          }}
          className={`px-2 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
            settings.glowQuality === 'high'
              ? 'bg-[#1d63ff]/12 border-[#1d63ff] text-[#1d4ed8]'
              : 'bg-slate-50 border-slate-300 text-slate-600 hover:border-slate-400'
          }`}
        >
          {settings.glowQuality === 'high' ? '高畫質' : '效能模式'}
        </button>

        <button
          type="button"
          aria-pressed={settings.soundEnabled}
          onClick={(e) => {
            e.currentTarget.blur();
            onUpdateSettings({ soundEnabled: !settings.soundEnabled });
          }}
          className={`px-2 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
            settings.soundEnabled
              ? 'bg-[#1d63ff]/12 border-[#1d63ff] text-[#1d4ed8]'
              : 'bg-slate-50 border-slate-300 text-slate-600 hover:border-slate-400'
          }`}
        >
          {settings.soundEnabled ? '音效開' : '音效關'}
        </button>

        <button
          type="button"
          aria-pressed={settings.debugEnabled}
          onClick={(e) => {
            e.currentTarget.blur();
            onUpdateSettings({ debugEnabled: !settings.debugEnabled });
          }}
          className={`px-2 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
            settings.debugEnabled
              ? 'bg-amber-100 border-amber-500 text-amber-900'
              : 'bg-slate-50 border-slate-300 text-slate-600 hover:border-slate-400'
          }`}
        >
          {settings.debugEnabled ? '除錯開' : '除錯資訊'}
        </button>
      </div>
    </div>
  );
}

export const HUD: React.FC<HUDProps> = ({
  phase,
  settings,
  p1Score,
  p2Score,
  goalFlashPlayer,
  matchStats,
  debugTelemetry,
  isFullscreen,
  fullscreenNotice,
  onToggleFullscreen,
  onStartMatch,
  onResume,
  onPause,
  onRestart,
  onReturnToTitle,
  onUpdateSettings,
}) => {
  const showActiveHud = phase === 'playing' || phase === 'paused';

  return (
    <div className="fixed inset-0 pointer-events-none z-10 select-none">
      {/* ================================================================
          FULLSCREEN NOTICE TOAST (If browser/iOS restricts Fullscreen API)
          ================================================================ */}
      {fullscreenNotice && (
        <div
          role="status"
          className="fixed top-3 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-xl bg-slate-900/95 text-white text-xs sm:text-sm font-medium border border-slate-700 text-center max-w-[92vw]"
          style={{ boxShadow: '0 10px 28px rgba(15, 23, 42, 0.25)' }}
        >
          {fullscreenNotice}
        </div>
      )}

      {/* ================================================================
          ACTIVE GAMEPLAY HUD: Minimalist Side-Edge Scoreboard & Controls
          ================================================================ */}
      {showActiveHud && (
        <>
          {/* Right Side-Edge Center-Line Scoreboard
              Player 2 (Top) rotated 180 deg facing top edge; Player 1 (Bottom) facing bottom edge */}
          <div
            aria-label="計分板"
            className="fixed right-2 sm:right-4 top-1/2 -translate-y-1/2 flex flex-col items-center gap-3 pointer-events-none"
          >
            {/* Player 2 / AI Score (Rotated 180 degrees for seated tabletop opponent) */}
            <div
              data-testid="p2-score"
              className="rotate-180 flex flex-col items-center px-2.5 py-2 rounded-xl border-2 border-[#059669] bg-white/94"
              style={{ boxShadow: '0 4px 14px rgba(15, 23, 42, 0.12)' }}
            >
              <span className="text-[10px] font-bold tracking-wider text-[#047857]">
                {settings.mode === '1p' ? '電腦' : '玩家 2'}
              </span>
              <span className="font-display text-3xl sm:text-4xl font-extrabold leading-none text-[#059669] tabular-nums mt-0.5">
                {p2Score}
              </span>
            </div>

            {/* Subtle Center-Line Divider Marker */}
            <div className="flex flex-col items-center gap-1">
              <div className="w-4 h-[2px] bg-[#059669]/70" />
              <span className="text-[10px] font-mono-hud font-bold text-slate-500">
                /{settings.targetScore}
              </span>
              <div className="w-4 h-[2px] bg-[#e11d48]/70" />
            </div>

            {/* Player 1 Score (Standard orientation facing bottom edge) */}
            <div
              data-testid="p1-score"
              className="flex flex-col items-center px-2.5 py-2 rounded-xl border-2 border-[#e11d48] bg-white/94"
              style={{ boxShadow: '0 4px 14px rgba(15, 23, 42, 0.12)' }}
            >
              <span className="text-[10px] font-bold tracking-wider text-[#be123c]">
                玩家 1
              </span>
              <span className="font-display text-3xl sm:text-4xl font-extrabold leading-none text-[#e11d48] tabular-nums mt-0.5">
                {p1Score}
              </span>
            </div>
          </div>

          {/* Left Side-Edge Center-Line Pause & Fullscreen Triggers (tucked away from strike zones) */}
          <div className="fixed left-2 sm:left-4 top-1/2 -translate-y-1/2 flex flex-col gap-2.5 pointer-events-auto">
            <button
              type="button"
              tabIndex={-1}
              aria-label="暫停與設定"
              title="暫停與設定 (Esc / P)"
              onClick={(e) => {
                e.currentTarget.blur();
                onPause();
              }}
              className="w-11 h-11 rounded-xl flex items-center justify-center bg-white/92 border border-slate-300 hover:border-[#1d63ff] active:scale-95 transition-transform cursor-pointer"
              style={{ boxShadow: '0 4px 14px rgba(15, 23, 42, 0.12)' }}
            >
              <PauseIcon />
            </button>

            <button
              type="button"
              tabIndex={-1}
              aria-label={isFullscreen ? '退出全螢幕' : '進入全螢幕'}
              title={isFullscreen ? '退出全螢幕 (F)' : '進入全螢幕 (F)'}
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleFullscreen();
              }}
              className={`w-11 h-11 rounded-xl flex items-center justify-center border active:scale-95 transition-transform cursor-pointer ${
                isFullscreen
                  ? 'bg-[#dbeafe] border-[#1d63ff]'
                  : 'bg-white/92 border-slate-300 hover:border-[#1d63ff]'
              }`}
              style={{ boxShadow: '0 4px 14px rgba(15, 23, 42, 0.12)' }}
            >
              <FullscreenIcon isFullscreen={isFullscreen} />
            </button>
          </div>
        </>
      )}

      {/* ================================================================
          GOAL CELEBRATION FLASH CALLOUT (Non-Blocking)
          ================================================================ */}
      {phase === 'playing' && goalFlashPlayer !== null && (
        <div className="fixed inset-x-0 top-1/2 -translate-y-1/2 flex flex-col items-center justify-center pointer-events-none gap-2">
          <div
            className={`px-6 py-2.5 rounded-xl border-2 text-2xl sm:text-3xl font-black tracking-[0.14em] ${
              goalFlashPlayer === 1
                ? 'bg-white/96 border-[#e11d48] text-[#e11d48]'
                : 'bg-white/96 border-[#059669] text-[#059669]'
            }`}
            style={{ boxShadow: '0 10px 30px rgba(15, 23, 42, 0.2)' }}
          >
            {goalFlashPlayer === 1
              ? '玩家 1 得分！'
              : settings.mode === '1p'
                ? '電腦得分！'
                : '玩家 2 得分！'}
          </div>
        </div>
      )}

      {/* ================================================================
          OPTIONAL TOUCH / PHYSICS DEBUG OVERLAY
          ================================================================ */}
      {phase === 'playing' && settings.debugEnabled && debugTelemetry && (
        <div
          data-testid="debug-hud"
          className="fixed top-2.5 left-2.5 px-3 py-2 rounded-xl bg-white/94 border border-slate-300 font-mono-hud text-[11px] leading-relaxed text-slate-700 pointer-events-none"
          style={{ boxShadow: '0 4px 14px rgba(15, 23, 42, 0.1)' }}
        >
          <div className="text-[#1d63ff] font-bold tracking-wider mb-0.5">
            觸控與物理除錯
          </div>
          <div>
            幀率: <span className="text-slate-900 font-bold">{Math.round(debugTelemetry.fps)}</span> · 子步數:{' '}
            <span>{debugTelemetry.substeps}</span>
          </div>
          <div>
            球速:{' '}
            <span className="text-[#1d63ff] font-bold">{debugTelemetry.puckSpeed.toFixed(1)} u/s</span> (
            {debugTelemetry.puckPos.x.toFixed(1)}, {debugTelemetry.puckPos.z.toFixed(1)})
          </div>
          <div>
            P1 觸控:{' '}
            <span className="text-[#e11d48] font-bold">
              {debugTelemetry.p1PointerId === null ? '無' : `#${debugTelemetry.p1PointerId}`}
            </span>{' '}
            ({debugTelemetry.p1Pos.x.toFixed(1)}, {debugTelemetry.p1Pos.z.toFixed(1)})
          </div>
          <div>
            P2 觸控:{' '}
            <span className="text-[#059669] font-bold">
              {debugTelemetry.p2PointerId === null ? '無' : `#${debugTelemetry.p2PointerId}`}
            </span>{' '}
            ({debugTelemetry.p2Pos.x.toFixed(1)}, {debugTelemetry.p2Pos.z.toFixed(1)})
          </div>
        </div>
      )}

      {/* ================================================================
          TITLE / START OVERLAY
          ================================================================ */}
      {phase === 'title' && (
        <div className="fixed inset-0 flex flex-col items-center justify-between px-4 py-5 sm:py-7 pointer-events-auto bg-[#e8eef5]/35">
          <div className="flex-1 flex items-center justify-center w-full">
            <div
              className="w-full max-w-[420px] rounded-2xl border border-slate-300 bg-white/95 px-5 py-5 sm:px-6 sm:py-6 space-y-5"
              style={{
                boxShadow: '0 22px 54px rgba(15, 23, 42, 0.16)',
              }}
            >
              <TabletopTitleLockup />

              <SettingsPanel
                settings={settings}
                isFullscreen={isFullscreen}
                onToggleFullscreen={onToggleFullscreen}
                onUpdateSettings={onUpdateSettings}
              />

              <button
                type="button"
                data-start="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onStartMatch();
                }}
                className="w-full py-3.5 rounded-xl text-base font-black tracking-[0.18em] bg-[#1d63ff] text-white hover:bg-[#1e40af] active:scale-[0.99] transition-all cursor-pointer"
                style={{ boxShadow: '0 8px 22px rgba(29, 99, 255, 0.32)' }}
              >
                開始對戰
              </button>
            </div>
          </div>

          {/* Single flat borderless control-hint line */}
          <div className="text-[11px] sm:text-xs font-medium tracking-[0.06em] text-slate-600 text-center pt-2">
            雙手各控半場 · WASD / 方向鍵移動 · Esc / P 暫停 · M 靜音 · F 全螢幕
          </div>
        </div>
      )}

      {/* ================================================================
          PAUSE / SETTINGS OVERLAY
          ================================================================ */}
      {phase === 'paused' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="遊戲暫停"
          className="fixed inset-0 flex items-center justify-center px-4 pointer-events-auto bg-slate-900/35"
        >
          <div
            className="w-full max-w-[410px] rounded-2xl border border-slate-300 bg-white/97 px-5 py-5 sm:px-6 sm:py-6 space-y-4"
            style={{ boxShadow: '0 24px 60px rgba(15, 23, 42, 0.24)' }}
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-lg font-black tracking-[0.12em] text-slate-900">
                遊戲暫停
              </h2>
              <span className="font-mono-hud text-xs font-bold text-slate-500">
                玩家 1 {p1Score} — {p2Score} {settings.mode === '1p' ? '電腦' : '玩家 2'}
              </span>
            </div>

            <SettingsPanel
              settings={settings}
              isFullscreen={isFullscreen}
              onToggleFullscreen={onToggleFullscreen}
              onUpdateSettings={onUpdateSettings}
            />

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onResume();
                }}
                className="w-full py-3 rounded-xl text-sm font-black tracking-[0.14em] bg-[#1d63ff] text-white hover:bg-[#1e40af] cursor-pointer"
              >
                繼續對戰
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onRestart();
                  }}
                  className="py-2.5 rounded-xl text-xs font-bold tracking-[0.1em] bg-slate-100 border border-slate-300 text-slate-700 hover:bg-slate-200 cursor-pointer"
                >
                  重新開始
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onReturnToTitle();
                  }}
                  className="py-2.5 rounded-xl text-xs font-bold tracking-[0.1em] bg-slate-100 border border-slate-300 text-slate-700 hover:bg-slate-200 cursor-pointer"
                >
                  返回主選單
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          VICTORY / GAME OVER OVERLAY
          ================================================================ */}
      {phase === 'gameover' && matchStats && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="比賽結束"
          className="fixed inset-0 flex items-center justify-center px-4 pointer-events-auto bg-slate-900/38"
        >
          <div
            className="w-full max-w-[400px] rounded-2xl border-2 bg-white/97 px-6 py-6 space-y-5 text-center"
            style={{
              borderColor: matchStats.winner === 1 ? '#e11d48' : '#059669',
              boxShadow: '0 24px 60px rgba(15, 23, 42, 0.25)',
            }}
          >
            <div>
              <div className="text-xs font-bold tracking-[0.2em] text-slate-500 mb-1">
                比賽結束
              </div>
              <h2
                className="text-2xl sm:text-3xl font-black tracking-[0.08em]"
                style={{
                  color: matchStats.winner === 1 ? '#e11d48' : '#059669',
                }}
              >
                {matchStats.winner === 1
                  ? '玩家 1 獲勝！'
                  : matchStats.mode === '1p'
                    ? '電腦獲勝！'
                    : '玩家 2 獲勝！'}
              </h2>
            </div>

            {/* Final score display */}
            <div className="flex items-center justify-center gap-6 py-2.5 bg-slate-50 rounded-xl border border-slate-200">
              <div>
                <div className="text-[11px] font-bold text-[#be123c]">玩家 1</div>
                <div className="font-display text-4xl font-black text-[#e11d48] tabular-nums">
                  {matchStats.p1Score}
                </div>
              </div>
              <div className="text-slate-400 font-display text-xl">:</div>
              <div>
                <div className="text-[11px] font-bold text-[#047857]">
                  {matchStats.mode === '1p' ? '電腦' : '玩家 2'}
                </div>
                <div className="font-display text-4xl font-black text-[#059669] tabular-nums">
                  {matchStats.p2Score}
                </div>
              </div>
            </div>

            {/* Match telemetry summary */}
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl bg-slate-50 border border-slate-200 py-2 px-1">
                <div className="text-[11px] text-slate-500">最高球速</div>
                <div className="font-mono-hud text-sm font-bold text-[#1d63ff] mt-0.5">
                  {Math.round(matchStats.maxPuckSpeed)} u/s
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 py-2 px-1">
                <div className="text-[11px] text-slate-500">擊球次數</div>
                <div className="font-mono-hud text-sm font-bold text-slate-900 mt-0.5">
                  {matchStats.totalHits}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 py-2 px-1">
                <div className="text-[11px] text-slate-500">對戰時間</div>
                <div className="font-mono-hud text-sm font-bold text-slate-900 mt-0.5">
                  {Math.floor(matchStats.elapsedSeconds / 60)}:
                  {String(Math.floor(matchStats.elapsedSeconds % 60)).padStart(2, '0')}
                </div>
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                data-start="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onStartMatch();
                }}
                className="w-full py-3.5 rounded-xl text-sm font-black tracking-[0.16em] bg-[#1d63ff] text-white hover:bg-[#1e40af] cursor-pointer"
              >
                再來一局
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onReturnToTitle();
                }}
                className="w-full py-2.5 rounded-xl text-xs font-bold tracking-[0.12em] bg-slate-100 border border-slate-300 text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                返回主選單
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
