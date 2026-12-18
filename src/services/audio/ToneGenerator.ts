// Synthesized smartphone calling audio tones & haptic feedback (zero external audio dependencies)

class ToneGenerator {
  private ctx: AudioContext | null = null;
  private activeTimer: number | null = null;
  private activeNodes: Array<{ stop?: () => void; disconnect?: () => void }> = [];

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playTone(freqs: number[], durationMs: number, volume = 0.08, type: OscillatorType = 'sine') {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.025);
    gain.gain.setValueAtTime(volume, now + Math.max(0.03, durationMs / 1000 - 0.04));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationMs / 1000);
    gain.connect(ctx.destination);

    for (const freq of freqs) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + durationMs / 1000 + 0.02);
      this.activeNodes.push(osc);
    }
    this.activeNodes.push(gain);
  }

  stop() {
    if (this.activeTimer !== null) {
      window.clearInterval(this.activeTimer);
      this.activeTimer = null;
    }
    for (const node of this.activeNodes) {
      try {
        node.stop?.();
        node.disconnect?.();
      } catch {
        // Ignore already stopped oscillators
      }
    }
    this.activeNodes = [];
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(0);
      } catch {
        // Ignore
      }
    }
  }

  startIncomingRingtone(style: 'classic' | 'minimal' | 'pulse' = 'classic', vibrate = true) {
    this.stop();
    const playPattern = () => {
      if (style === 'classic') {
        this.playTone([523.25, 659.25], 260, 0.09, 'triangle');
        window.setTimeout(() => this.playTone([659.25, 783.99], 280, 0.09, 'triangle'), 300);
        window.setTimeout(() => this.playTone([783.99, 1046.5], 380, 0.08, 'sine'), 620);
      } else if (style === 'minimal') {
        this.playTone([440, 554.37], 420, 0.07, 'sine');
        window.setTimeout(() => this.playTone([554.37, 659.25], 420, 0.07, 'sine'), 480);
      } else {
        this.playTone([480, 620], 180, 0.08, 'sine');
        window.setTimeout(() => this.playTone([480, 620], 180, 0.08, 'sine'), 240);
        window.setTimeout(() => this.playTone([640, 800], 260, 0.08, 'sine'), 500);
      }
      if (vibrate && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate([320, 180, 320, 480]);
        } catch {
          // Ignore unsupported vibration
        }
      }
    };

    playPattern();
    this.activeTimer = window.setInterval(playPattern, 2400);
  }

  startOutgoingRingback() {
    this.stop();
    const playBurst = () => {
      // Standard North American / international subtle dual-frequency ringback
      this.playTone([440, 480], 1200, 0.055, 'sine');
    };
    playBurst();
    this.activeTimer = window.setInterval(playBurst, 3400);
  }

  playConnectedChime() {
    this.stop();
    this.playTone([587.33], 90, 0.07, 'sine');
    window.setTimeout(() => this.playTone([880], 140, 0.07, 'sine'), 95);
  }

  playEndCallTone() {
    this.stop();
    this.playTone([480], 110, 0.07, 'sine');
    window.setTimeout(() => this.playTone([340], 170, 0.06, 'sine'), 120);
  }

  playMessageChime() {
    this.playTone([740, 987.77], 110, 0.045, 'sine');
  }

  playMissedCallTone(vibrate = true) {
    // Gentle descending two-tone missed call alert
    this.playTone([622.25], 130, 0.065, 'sine');
    window.setTimeout(() => this.playTone([440], 210, 0.06, 'sine'), 150);
    if (vibrate && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate([120, 80, 120]);
      } catch {
        // Ignore unsupported vibration
      }
    }
  }
}

export const toneGenerator = new ToneGenerator();
