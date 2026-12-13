// audio.js — tiny WebAudio bleeps, all synthesized (no assets).
// Sound only starts after the first user gesture (AudioContext resume).

let ctx = null;
let muted = false;

function ensureCtx() {
  if (ctx === null) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

// one enveloped sine-ish blip
function blip({ freq = 440, endFreq = null, dur = 0.09, type = "sine", vol = 0.22, delay = 0 }) {
  if (muted) return;
  const ac = ensureCtx();
  if (!ac) return;
  const t0 = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (endFreq !== null) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, endFreq), t0 + dur);
  }
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

// ---------- sound effects ----------

export function playStep() {
  // low soft footstep thock, slight downward pitch
  blip({ freq: 190, endFreq: 140, dur: 0.06, type: "triangle", vol: 0.10 });
}

export function playCollect() {
  // bright two-note sparkle for gem pickup
  blip({ freq: 880, endFreq: 1320, dur: 0.09, type: "sine", vol: 0.18 });
  blip({ freq: 1320, endFreq: 1760, dur: 0.11, type: "sine", vol: 0.14, delay: 0.07 });
}

export function playClick() {
  // UI tick
  blip({ freq: 660, endFreq: 520, dur: 0.045, type: "square", vol: 0.08 });
}

export function playWin() {
  // little rising fanfare
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((f, i) => {
    blip({ freq: f, dur: 0.16, type: "triangle", vol: 0.16, delay: i * 0.09 });
  });
  blip({ freq: 1046.5, endFreq: 1568, dur: 0.4, type: "sine", vol: 0.12, delay: 0.38 });
}

export function playDeny() {
  // bump into wall / invalid click
  blip({ freq: 140, endFreq: 90, dur: 0.08, type: "sawtooth", vol: 0.09 });
}

// ---------- controls ----------

// Mute toggle; returns the new muted state.
export function toggleMute() {
  muted = !muted;
  return muted;
}

export function setMuted(value) {
  muted = !!value;
  return muted;
}

export function isMuted() {
  return muted;
}

// call on first user gesture to unlock audio early
export function unlockAudio() {
  ensureCtx();
}
