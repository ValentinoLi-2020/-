/**
 * Procedural Web Audio API sound synthesizer (zero external audio files).
 * Auto-unlocks AudioContext on the first user pointer/touch/key event for iPadOS Safari.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled = true;
  private lastHitTime = 0;
  private lastWallTime = 0;

  private unlocked = false;

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Must be invoked on a user gesture (pointerdown/touchstart/keydown) to unlock
   * Web Audio on iPadOS Safari. Short-circuits once already running to avoid
   * spawning AudioNodes on every touch event.
   */
  public unlock(): void {
    if (this.unlocked && this.ctx && this.ctx.state === 'running') {
      return;
    }
    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();
        this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      if (!this.unlocked) {
        // Silent 1-sample unlock ping once for strict iOS/iPadOS Safari audio sessions
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        gain.gain.value = 0.0001;
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start();
        osc.stop(this.ctx.currentTime + 0.01);
        this.unlocked = true;
      }
    } catch {
      // Gracefully ignore in headless / restricted environments
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.12);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.22));
    }
    return buffer;
  }

  /**
   * Sharp velocity-scaled acrylic clack for mallet-puck strikes.
   */
  public playMalletHit(intensity: number): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - this.lastHitTime < 0.024) return;
    this.lastHitTime = now;

    const clamped = Math.max(0.15, Math.min(1, intensity));
    const pitchJitter = 0.93 + Math.random() * 0.14;

    // 1. Crisp acrylic snap transient (high-pass noise burst)
    if (this.noiseBuffer) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime((1900 + clamped * 1400) * pitchJitter, now);
      filter.Q.setValueAtTime(2.6, now);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.28 * clamped, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.042);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.ctx.destination);
      noise.start(now);
      noise.stop(now + 0.048);
    }

    // 2. Resonant plastic/acrylic clack body
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    const baseFreq = (680 + clamped * 340) * pitchJitter;
    osc.frequency.setValueAtTime(baseFreq * 1.45, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.58, now + 0.055);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.32 * clamped, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.068);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.072);

    // 3. Bright harmonic ping on heavy power shots
    if (clamped > 0.55) {
      const overtone = this.ctx.createOscillator();
      overtone.type = 'sine';
      overtone.frequency.setValueAtTime(1650 * pitchJitter, now);
      overtone.frequency.exponentialRampToValueAtTime(980 * pitchJitter, now + 0.07);

      const oGain = this.ctx.createGain();
      oGain.gain.setValueAtTime(0.14 * clamped, now);
      oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

      overtone.connect(oGain);
      oGain.connect(this.ctx.destination);
      overtone.start(now);
      overtone.stop(now + 0.085);
    }
  }

  /**
   * Resonant hollow table-rail bounce for wall impacts.
   */
  public playWallHit(intensity: number): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - this.lastWallTime < 0.028) return;
    this.lastWallTime = now;

    const clamped = Math.max(0.12, Math.min(1, intensity));
    const jitter = 0.94 + Math.random() * 0.12;

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    const f0 = (280 + clamped * 160) * jitter;
    osc.frequency.setValueAtTime(f0 * 1.35, now);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.52, now + 0.08);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1100 + clamped * 900, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.24 * clamped, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.095);
  }

  /**
   * Metallic goal-post ring clang.
   */
  public playPostHit(intensity: number): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const clamped = Math.max(0.2, Math.min(1, intensity));

    const freqs = [1080, 1690];
    freqs.forEach((f, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.94, now + 0.16);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime((idx === 0 ? 0.2 : 0.12) * clamped, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.19);
    });
  }

  /**
   * Arcade synth arpeggio + sub drop when a goal is scored.
   */
  public playGoal(scoringPlayer: 1 | 2): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // Player 1 = bright cyan C-major arpeggio, Player 2 = vibrant magenta D-major arpeggio
    const notes = scoringPlayer === 1 ? [523.25, 659.25, 783.99, 1046.5] : [587.33, 739.99, 880.0, 1174.66];

    notes.forEach((freq, i) => {
      if (!this.ctx) return;
      const start = now + i * 0.065;
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, start);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2800, start);
      filter.frequency.exponentialRampToValueAtTime(600, start + 0.22);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.16, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.24);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(start);
      osc.stop(start + 0.26);
    });

    // Sub-bass punch
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(140, now);
    sub.frequency.exponentialRampToValueAtTime(42, now + 0.28);

    const subGain = this.ctx.createGain();
    subGain.gain.setValueAtTime(0.28, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

    sub.connect(subGain);
    subGain.connect(this.ctx.destination);
    sub.start(now);
    sub.stop(now + 0.32);
  }

  /**
   * Celebratory victory synth fanfare.
   */
  public playVictory(): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const chord = [523.25, 659.25, 783.99, 1046.5, 1318.51];

    chord.forEach((freq, i) => {
      if (!this.ctx) return;
      const start = now + i * 0.085;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.17, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.45);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(start);
      osc.stop(start + 0.48);
    });
  }

  public playUiClick(): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(840, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.035);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
