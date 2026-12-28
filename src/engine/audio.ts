/** All sound is synthesised with WebAudio: original, no downloads, no licences. */
export type Sfx = "move" | "capture" | "check" | "mate" | "start" | "win" | "lose" | "click" | "notify" | "friend" | "message";

class AudioEngine {
  private ctx: AudioContext | null = null;
  private music!: GainNode;
  private effects!: GainNode;
  private timer: ReturnType<typeof setInterval> | null = null;
  private nextChord = 0;
  private chord = 0;
  private levels = { music: 0.35, effects: 0.7, muted: false };

  /** Browsers only allow audio after a user gesture. */
  unlock() {
    if (typeof window === "undefined" || !window.AudioContext) return;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.music = this.ctx.createGain();
      this.effects = this.ctx.createGain();
      this.music.connect(this.ctx.destination);
      this.effects.connect(this.ctx.destination);
      this.apply();
      this.nextChord = this.ctx.currentTime + 0.2;
      this.timer = setInterval(() => this.schedule(), 400);
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) void this.ctx?.suspend();
        else void this.ctx?.resume();
      });
    }
    if (this.ctx.state === "suspended" && !document.hidden) void this.ctx.resume();
  }

  setLevels(music: number, effects: number, muted: boolean) {
    this.levels = { music, effects, muted };
    this.apply();
  }

  private apply() {
    if (!this.ctx) return;
    const { music, effects, muted } = this.levels;
    this.music.gain.setTargetAtTime(muted ? 0 : music * 0.35, this.ctx.currentTime, 0.1);
    this.effects.gain.setTargetAtTime(muted ? 0 : effects, this.ctx.currentTime, 0.02);
  }

  private tone(freq: number, at: number, length: number, gain: number, out: GainNode, type: OscillatorType = "sine", attack = 0.01) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(gain, at + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(env).connect(out);
    osc.start(at);
    osc.stop(at + length + 0.05);
  }

  private knock(at: number, freq: number, gain: number) {
    const ctx = this.ctx!;
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.09), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 4;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = freq;
    filter.Q.value = 1.4;
    const env = ctx.createGain();
    env.gain.value = gain;
    source.connect(filter).connect(env).connect(this.effects);
    source.start(at);
    this.tone(freq / 5, at, 0.12, gain * 0.25, this.effects, "triangle", 0.003);
  }

  /** Slow ambient progression with sparse notes; scheduled ahead so it loops without gaps. */
  private schedule() {
    const ctx = this.ctx!;
    if (ctx.state !== "running" || this.levels.muted || !this.levels.music) {
      this.nextChord = ctx.currentTime + 0.2;
      return;
    }
    const chords = [
      [146.83, 220, 261.63, 329.63],
      [116.54, 174.61, 220, 293.66],
      [130.81, 196, 246.94, 329.63],
      [110, 164.81, 220, 277.18],
    ];
    while (this.nextChord < ctx.currentTime + 1.5) {
      const notes = chords[this.chord % chords.length];
      for (const f of notes) this.tone(f, this.nextChord, 9, 0.16, this.music, "sine", 3);
      for (let i = 0; i < 3; i++)
        if (Math.random() < 0.6)
          this.tone(notes[1 + Math.floor(Math.random() * 3)] * 2, this.nextChord + 1 + i * 2.1, 2.6, 0.09, this.music, "triangle", 0.03);
      this.nextChord += 7.5;
      this.chord++;
    }
  }

  play(name: Sfx) {
    if (!this.ctx || this.ctx.state !== "running") return;
    const t = this.ctx.currentTime + 0.01;
    const notes = (list: number[], gap: number, length = 0.35, gain = 0.2) =>
      list.forEach((f, i) => this.tone(f, t + i * gap, length, gain, this.effects, "triangle"));
    if (name === "move") this.knock(t, 900, 0.9);
    else if (name === "capture") {
      this.knock(t, 1500, 1.1);
      this.knock(t + 0.07, 600, 0.9);
    } else if (name === "check") notes([880, 1174.7], 0.1);
    else if (name === "mate") notes([587.3, 440, 293.7, 146.8], 0.17, 0.9);
    else if (name === "start") notes([293.7, 440, 587.3], 0.1);
    else if (name === "win") notes([523.3, 659.3, 784, 1046.5], 0.13, 0.7);
    else if (name === "lose") notes([392, 329.6, 261.6, 196], 0.18, 0.8);
    else if (name === "click") this.tone(600, t, 0.05, 0.08, this.effects);
    else if (name === "notify") notes([784, 988], 0.09);
    else if (name === "friend") notes([523.3, 784, 659.3], 0.1);
    else notes([1046.5, 1318.5], 0.06, 0.18, 0.12);
  }

  dispose() {
    if (this.timer) clearInterval(this.timer);
  }
}

export const audio = new AudioEngine();
