const KEY = 'bannerMarchMute';
let context;
let muted = globalThis.localStorage?.getItem(KEY) === '1';

function setMuted(value) {
  muted = Boolean(value);
  globalThis.localStorage?.setItem(KEY, muted ? '1' : '0');
  return muted;
}

function isMuted() { return muted; }

function cue(name = 'tap') {
  if (muted) return;
  const notes = { tap: [440, .055], select: [540, .07], march: [330, .11], recruit: [620, .09], win: [740, .2], loss: [190, .18], battle: [250, .1] };
  const [frequency, duration] = notes[name] || notes.tap;
  try {
    context ||= new (globalThis.AudioContext || globalThis.webkitAudioContext)();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(frequency, context.currentTime);
    gain.gain.setValueAtTime(.035, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(.001, context.currentTime + duration);
    oscillator.connect(gain); gain.connect(context.destination);
    oscillator.start(); oscillator.stop(context.currentTime + duration);
  } catch { /* Audio is optional when the browser blocks it. */ }
}

export { cue, isMuted, setMuted };
