// Royalty-free soundtrack generator: synthesises a beat loop (drums, bass, chords) for templates, so videos never need
// licensed music. Rendered offline with the Web Audio API.
export type MusicStyle = 'pop' | 'chill' | 'trap' | 'cinematic' | 'house';
export const MUSIC_STYLES: MusicStyle[] = ['pop', 'house', 'chill', 'trap', 'cinematic'];

const NOTE = (n: number) => 440 * Math.pow(2, (n - 69) / 12);
const PROG: Record<MusicStyle, number[][]> = {
  pop: [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]],     // Am F C G
  house: [[57, 60, 64], [57, 60, 64], [53, 57, 60], [55, 59, 62]],
  chill: [[53, 57, 60, 64], [52, 55, 59, 62], [50, 53, 57, 60], [55, 59, 62, 65]], // Fmaj7 Em7 Dm7 G7
  trap: [[49, 52, 56], [49, 52, 56], [45, 49, 52], [47, 51, 54]],
  cinematic: [[45, 52, 57], [41, 48, 53], [43, 50, 55], [40, 47, 52]]
};

export async function renderMusic(style: MusicStyle, bpm: number, seconds: number, rate = 48000): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(seconds * rate)), rate);
  const master = ctx.createGain(); master.gain.value = 0.8;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
  master.connect(comp); comp.connect(ctx.destination);
  const beat = 60 / bpm, bar = beat * 4;
  const noise = ctx.createBuffer(1, rate, rate); { const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const env = (g: AudioParam, t: number, a: number, peak: number, d: number) => { g.setValueAtTime(0.0001, t); g.exponentialRampToValueAtTime(peak, t + a); g.exponentialRampToValueAtTime(0.0001, t + a + d); };
  const kick = (t: number, deep = false) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(deep ? 140 : 160, t); o.frequency.exponentialRampToValueAtTime(deep ? 36 : 45, t + (deep ? 0.5 : 0.15)); env(g.gain, t, 0.002, deep ? 1 : 0.95, deep ? 0.9 : 0.35); o.connect(g); g.connect(master); o.start(t); o.stop(t + 1); };
  const snare = (t: number, soft = false) => { const s = ctx.createBufferSource(); s.buffer = noise; const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = soft ? 2500 : 1800; const g = ctx.createGain(); env(g.gain, t, 0.002, soft ? 0.25 : 0.5, soft ? 0.12 : 0.2); s.connect(f); f.connect(g); g.connect(master); s.start(t); s.stop(t + 0.3); };
  const clap = (t: number) => { for (const d of [0, 0.012, 0.024]) snare(t + d, true); };
  const hat = (t: number, open = false, v = 0.12) => { const s = ctx.createBufferSource(); s.buffer = noise; const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7500; const g = ctx.createGain(); env(g.gain, t, 0.001, v, open ? 0.25 : 0.04); s.connect(f); f.connect(g); g.connect(master); s.start(t); s.stop(t + 0.4); };
  const bass = (t: number, n: number, d: number, sub = false) => { const o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter(); o.type = sub ? 'sine' : 'sawtooth'; o.frequency.value = NOTE(n); f.type = 'lowpass'; f.frequency.value = sub ? 400 : 700; env(g.gain, t, 0.01, sub ? 0.5 : 0.22, d); o.connect(f); f.connect(g); g.connect(master); o.start(t); o.stop(t + d + 0.1); };
  const pad = (t: number, notes: number[], d: number, v = 0.05) => {
    for (const n of notes) for (const det of [-6, 6]) {
      const o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
      o.type = style === 'cinematic' ? 'triangle' : 'sawtooth'; o.frequency.value = NOTE(n); o.detune.value = det;
      f.type = 'lowpass'; f.frequency.value = style === 'chill' ? 1200 : 1800;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + Math.min(0.4, d / 3)); g.gain.setValueAtTime(v, t + d - 0.2); g.gain.linearRampToValueAtTime(0.0001, t + d);
      o.connect(f); f.connect(g); g.connect(master); o.start(t); o.stop(t + d + 0.05);
    }
  };
  const pluck = (t: number, n: number) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'triangle'; o.frequency.value = NOTE(n + 12); env(g.gain, t, 0.003, 0.08, 0.3); o.connect(g); g.connect(master); o.start(t); o.stop(t + 0.4); };
  const prog = PROG[style];
  for (let b = 0, t = 0; t < seconds; b++, t += bar) {
    const ch = prog[b % prog.length], root = ch[0] - 12;
    if (style === 'cinematic') {
      pad(t, ch, bar, 0.045);
      if (b % 2 === 0) kick(t, true);
      for (let i = 0; i < 4; i++) hat(t + i * beat + beat / 2, false, 0.03);
      bass(t, root - 12, bar * 0.95, true);
      continue;
    }
    pad(t, ch, bar, style === 'chill' ? 0.04 : 0.03);
    for (let i = 0; i < 4; i++) {
      const bt = t + i * beat;
      if (style === 'trap') {
        if (i === 0 || (i === 2 && b % 2 === 1)) kick(bt, true);
        if (i === 2) clap(bt);
        for (let s = 0; s < 4; s++) hat(bt + (s * beat) / 4, false, s % 2 ? 0.06 : 0.1);
        if (i === 3 && b % 2) for (let s = 0; s < 6; s++) hat(bt + (s * beat) / 6, false, 0.07);
        if (i === 0) bass(bt, root - 12, beat * 2, true);
      } else if (style === 'chill') {
        if (i === 0 || i === 2) kick(bt);
        if (i === 1 || i === 3) snare(bt, true);
        hat(bt + beat / 2, false, 0.06);
        bass(bt, root, beat * 0.9, true);
        if (i % 2 === 0) pluck(bt + beat * 0.75, ch[(b + i) % ch.length]);
      } else {
        kick(bt);
        if (i === 1 || i === 3) style === 'house' ? clap(bt) : snare(bt);
        hat(bt + beat / 2, style === 'house', style === 'house' ? 0.09 : 0.12);
        if (style === 'pop') hat(bt, false, 0.06);
        bass(bt + (style === 'house' ? beat / 2 : 0), root, beat * 0.45);
        if (style === 'pop') pluck(bt + beat / 2, ch[(i + b) % ch.length]);
      }
    }
  }
  // fade out
  master.gain.setValueAtTime(0.8, Math.max(0, seconds - 1.2)); master.gain.linearRampToValueAtTime(0.0001, seconds);
  return ctx.startRendering();
}

/** WAV file of an AudioBuffer (for preview playback through an <audio> element). */
export function wavOf(buf: AudioBuffer): Blob {
  const n = buf.length, ch = buf.numberOfChannels, rate = buf.sampleRate, out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); w(36, 'data'); out.setUint32(40, n * ch * 2, true);
  const data = [...Array(ch)].map((_, c) => buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, data[c][i])); out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2; }
  return new Blob([out.buffer], { type: 'audio/wav' });
}
