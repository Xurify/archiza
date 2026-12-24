let context: AudioContext | undefined;
let noise: AudioBuffer | undefined;

function audio() {
  context ??= new AudioContext();
  if (context.state === "suspended") context.resume();
  return context;
}

function noiseBuffer(ctx: AudioContext) {
  if (noise) return noise;
  noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  return noise;
}

export function hiss(volume: number, seconds = 1.4) {
  const ctx = audio();
  const t = ctx.currentTime;
  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer(ctx);
  source.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 3200;
  filter.Q.value = 0.6;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(0.22 * volume, t + 0.04);
  gain.gain.setTargetAtTime(0, t + seconds * 0.6, seconds / 5);
  source.connect(filter).connect(gain).connect(ctx.destination);
  source.start(t);
  source.stop(t + seconds + 1);

  return () => {
    const now = ctx.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setTargetAtTime(0, now, 0.05);
    source.stop(now + 0.3);
  };
}

export function powerThump(volume: number) {
  const ctx = audio();
  const t = ctx.currentTime;
  const thump = ctx.createOscillator();
  thump.frequency.setValueAtTime(110, t);
  thump.frequency.exponentialRampToValueAtTime(35, t + 0.3);
  const thumpGain = ctx.createGain();
  thumpGain.gain.setValueAtTime(0.7 * volume, t);
  thumpGain.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
  thump.connect(thumpGain).connect(ctx.destination);
  thump.start(t);
  thump.stop(t + 0.4);

  const whine = ctx.createOscillator();
  whine.frequency.value = 15625;
  const whineGain = ctx.createGain();
  whineGain.gain.setValueAtTime(0, t);
  whineGain.gain.linearRampToValueAtTime(0.02 * volume, t + 0.2);
  whineGain.gain.setTargetAtTime(0, t + 0.6, 0.4);
  whine.connect(whineGain).connect(ctx.destination);
  whine.start(t);
  whine.stop(t + 2.5);
}
