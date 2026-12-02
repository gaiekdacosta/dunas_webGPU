/** Loudest the wind gets, and a single step at a run (linear gain). */
const WIND_GAIN = 0.1;
const STEP_GAIN = 0.3;
const CHIME_GAIN = 0.12;
/** The ringing in the ears of someone who just came to: its pitch, in hertz, and how loud it gets. */
const RINGING_PITCH = 4300;
const RINGING_GAIN = 0.035;
/** What muffled ears still let through, and clear ones, in hertz. */
const HEARING = [220, 20000];

/**
 * Procedural sound, no samples: the wind over the dunes and the player's steps in
 * dry sand, both shaped out of noise. Create it from a user gesture, as browsers require.
 */
export class Soundscape {
  private readonly context = new AudioContext();
  private readonly noise: AudioBuffer;
  private readonly windTone: BiquadFilterNode;
  private readonly windGain: GainNode;
  /** Everything of the desert passes through the ears; the ringing is in the head. */
  private readonly ears: BiquadFilterNode;
  private readonly ringing: GainNode;

  constructor() {
    const ctx = this.context;
    this.ears = ctx.createBiquadFilter();
    this.ears.type = 'lowpass';
    this.ears.frequency.value = HEARING[1];
    this.ears.connect(ctx.destination);
    // Two tones a few hertz apart: the ringing wavers, as it does.
    this.ringing = ctx.createGain();
    this.ringing.gain.value = 0;
    this.ringing.connect(ctx.destination);
    for (const pitch of [RINGING_PITCH, RINGING_PITCH + 7]) {
      const tone = ctx.createOscillator();
      tone.frequency.value = pitch;
      tone.connect(this.ringing);
      tone.start();
    }
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const samples = this.noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;

    // Wind: a loop of noise through a band-pass whose pitch and loudness follow the gusts.
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    this.windTone = ctx.createBiquadFilter();
    this.windTone.type = 'bandpass';
    this.windTone.Q.value = 0.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    source.connect(this.windTone).connect(this.windGain).connect(this.ears);
    source.start();
    this.wind(0.5);
  }

  /** How dazed the listener is: 1 hears a ringing and little else, 0 hears the desert. */
  daze(amount: number): void {
    const now = this.context.currentTime;
    this.ears.frequency.setTargetAtTime(HEARING[0] * (HEARING[1] / HEARING[0]) ** (1 - amount), now, 0.05);
    this.ringing.gain.setTargetAtTime(RINGING_GAIN * amount, now, 0.05);
  }

  /** Follows the wind: `strength` 0..1 between a lull and a gust. */
  wind(strength: number): void {
    const now = this.context.currentTime;
    this.windGain.gain.setTargetAtTime(WIND_GAIN * (0.3 + 0.7 * strength), now, 0.8);
    this.windTone.frequency.setTargetAtTime(250 + 350 * strength, now, 0.8);
  }

  /** One step in dry sand: a short, soft crunch. `force` 0..1 grows with speed. */
  step(force: number): void {
    const ctx = this.context;
    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    const tone = ctx.createBiquadFilter();
    tone.type = 'bandpass';
    tone.frequency.value = 900 + 700 * Math.random(); // no two steps sound the same
    tone.Q.value = 0.9;
    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(0, now);
    envelope.gain.linearRampToValueAtTime(STEP_GAIN * (0.4 + 0.6 * force), now + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    source.connect(tone).connect(envelope).connect(this.ears);
    source.start(now, Math.random() * 1.5, 0.2);
  }

  /** A relic picked up: two soft bell notes, a fifth apart. */
  chime(): void {
    const ctx = this.context;
    [880, 1320].forEach((pitch, i) => {
      const start = ctx.currentTime + i * 0.12;
      const tone = ctx.createOscillator();
      tone.frequency.value = pitch;
      const envelope = ctx.createGain();
      envelope.gain.setValueAtTime(0, start);
      envelope.gain.linearRampToValueAtTime(CHIME_GAIN, start + 0.01);
      envelope.gain.exponentialRampToValueAtTime(0.001, start + 1.2);
      tone.connect(envelope).connect(this.ears);
      tone.start(start);
      tone.stop(start + 1.3);
    });
  }

  /** Silences everything while the page is hidden, and brings it back. */
  pause(): void {
    void this.context.suspend();
  }

  resume(): void {
    void this.context.resume();
  }

  destroy(): void {
    void this.context.close();
  }
}
