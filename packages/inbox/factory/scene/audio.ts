/**
 * 数字化工厂 · 音效：全部用 WebAudio 现合成，不带任何音频文件。
 * 浏览器要求先有一次点击才能出声，所以第一次点场景时才建 AudioContext（unlock）。
 * 静音是设备偏好（localStorage），不随工厂数据走。
 */

export type SfxName = 'click' | 'select' | 'pop' | 'ding' | 'coin' | 'stamp' | 'alarm' | 'ship' | 'levelup' | 'bark' | 'advance' | 'telegram' | 'speech';

export interface Sfx {
  play: (name: SfxName) => void;
  setMuted: (muted: boolean) => void;
  unlock: () => void;
}

interface ToneOpts {
  type?: OscillatorType;
  gain?: number;
  /** 滑到另一个频率。 */
  to?: number;
  delay?: number;
}

export function createSfx(): Sfx {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let muted = false;

  const tone = (freq: number, dur: number, opts: ToneOpts = {}): void => {
    if (!ctx || !master) return;
    const t0 = ctx.currentTime + (opts.delay ?? 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (opts.to) osc.frequency.exponentialRampToValueAtTime(opts.to, t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(opts.gain ?? 0.5, t0 + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  };

  const noise = (dur: number, freq: number, gainPeak: number, delay = 0): void => {
    if (!ctx || !master) return;
    const t0 = ctx.currentTime + delay;
    const buffer = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate * dur)), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainPeak, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    source.connect(filter).connect(gain).connect(master);
    source.start(t0);
  };

  const voices: Record<SfxName, () => void> = {
    click: () => tone(720, 0.06, { type: 'triangle', to: 980, gain: 0.35 }),
    select: () => tone(520, 0.07, { to: 700, gain: 0.35 }),
    pop: () => {
      tone(440, 0.09, { to: 880, gain: 0.4 });
      tone(880, 0.09, { delay: 0.07, gain: 0.25 });
    },
    ding: () => {
      tone(1320, 0.26, { type: 'triangle', gain: 0.3 });
      tone(1980, 0.3, { delay: 0.06, gain: 0.16 });
    },
    coin: () => {
      tone(988, 0.08, { type: 'square', gain: 0.14 });
      tone(1319, 0.32, { type: 'square', gain: 0.14, delay: 0.08 });
    },
    stamp: () => {
      tone(160, 0.17, { to: 55, gain: 0.8 });
      noise(0.09, 900, 0.4);
    },
    alarm: () => {
      tone(880, 0.12, { type: 'square', gain: 0.12 });
      tone(880, 0.12, { type: 'square', gain: 0.12, delay: 0.17 });
    },
    ship: () => {
      tone(196, 0.5, { type: 'sawtooth', gain: 0.1 });
      tone(247, 0.5, { type: 'sawtooth', gain: 0.08 });
      [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.16, { type: 'triangle', gain: 0.22, delay: 0.16 + i * 0.09 }));
    },
    levelup: () => {
      [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.18, { type: 'triangle', gain: 0.26, delay: i * 0.1 }));
      [1047, 1319, 1568].forEach((f) => tone(f, 0.6, { type: 'triangle', gain: 0.14, delay: 0.55 }));
    },
    bark: () => {
      tone(320, 0.09, { type: 'square', to: 180, gain: 0.16 });
      noise(0.06, 1200, 0.2);
    },
    advance: () => {
      noise(0.25, 1800, 0.14);
      tone(660, 0.09, { type: 'triangle', gain: 0.22, delay: 0.12 });
    },
    telegram: () => {
      for (let i = 0; i < 3; i++) tone(1400, 0.05, { type: 'square', gain: 0.08, delay: i * 0.09 });
    },
    speech: () => {
      tone(620, 0.07, { to: 760, gain: 0.3 });
      tone(760, 0.07, { to: 900, gain: 0.22, delay: 0.08 });
    },
  };

  return {
    play: (name) => {
      if (muted || !ctx || ctx.state !== 'running') return;
      try {
        voices[name]();
      } catch {
        /* 合成失败不影响画面 */
      }
    },
    setMuted: (next) => {
      muted = next;
    },
    unlock: () => {
      try {
        if (!ctx) {
          const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (!Ctor) return;
          ctx = new Ctor();
          master = ctx.createGain();
          master.gain.value = 0.16;
          master.connect(ctx.destination);
        }
        if (ctx.state === 'suspended') void ctx.resume();
      } catch {
        /* 没有声音就算了 */
      }
    },
  };
}
