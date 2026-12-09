// Capture audio + détection de voix (VAD) → segments mono 16 kHz envoyés à Whisper.

const SAMPLE_RATE = 16000;
const FRAME = 1600; // 100 ms

const WORKLET = `
class PcmTap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(${FRAME}); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice(0)); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor('pcm-tap', PcmTap);
`;
const workletUrl = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));

class Channel {
  /**
   * @param {'them'|'me'} who
   * @param {MediaStream} stream
   * @param {{threshold:number, onSegment:Function, onSpeech:Function}} opts
   */
  constructor(who, stream, opts) {
    this.who = who;
    this.stream = stream;
    this.opts = opts;
    this.noise = 0.004;
    this.speaking = false;
    this.frames = [];
    this.preroll = [];
    this.silence = 0;
    this.voiced = 0;
  }

  async start() {
    this.ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
    await this.ctx.audioWorklet.addModule(workletUrl);
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, 'pcm-tap');
    this.node.port.onmessage = (e) => this.onFrame(e.data);
    const mute = this.ctx.createGain();
    mute.gain.value = 0; // on ne rejoue pas le son (pas d'écho)
    src.connect(this.node).connect(mute).connect(this.ctx.destination);
  }

  onFrame(frame) {
    let sum = 0;
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
    const rms = Math.sqrt(sum / frame.length);
    const threshold = Math.max(this.opts.threshold, this.noise * 3);
    const isVoice = rms > threshold;

    if (!this.speaking) {
      this.noise = this.noise * 0.95 + Math.min(rms, 0.05) * 0.05;
      this.preroll.push(frame);
      if (this.preroll.length > 3) this.preroll.shift();
      if (isVoice) {
        this.speaking = true;
        this.frames = [...this.preroll];
        this.preroll = [];
        this.silence = 0;
        this.voiced = 1;
        this.opts.onSpeech(this.who, true);
      }
      return;
    }

    this.frames.push(frame);
    if (isVoice) {
      this.voiced++;
      this.silence = 0;
    } else {
      this.silence++;
    }
    // Fin de phrase : ~0,8 s de silence, ou segment trop long (20 s).
    if (this.silence >= 8 || this.frames.length >= 200) this.flush();
  }

  flush() {
    const frames = this.frames;
    const voiced = this.voiced;
    this.speaking = false;
    this.frames = [];
    this.silence = 0;
    this.voiced = 0;
    this.opts.onSpeech(this.who, false);
    if (voiced < 4) return; // < 0,4 s de voix : bruit
    const out = new Float32Array(frames.length * FRAME);
    frames.forEach((f, i) => out.set(f, i * FRAME));
    this.opts.onSegment(this.who, out);
  }

  stop() {
    try {
      if (this.speaking) this.flush();
      this.node?.disconnect();
      this.ctx?.close();
      this.stream.getTracks().forEach((t) => t.stop());
    } catch {}
  }
}

async function systemAudioStream() {
  // Le process principal répond avec l'écran + audio « loopback » (son du Mac).
  const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
  stream.getVideoTracks().forEach((t) => {
    t.stop();
    stream.removeTrack(t);
  });
  if (!stream.getAudioTracks().length) {
    throw new Error(
      "Son système indisponible. Autorise l'enregistrement de l'écran/audio pour IA Live, ou choisis « Périphérique (BlackHole) » dans les réglages."
    );
  }
  return stream;
}

function micStream(deviceId, clean = true) {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: clean,
      noiseSuppression: clean,
      autoGainControl: clean,
    },
  });
}

export class AudioCapture {
  constructor({ onSegment, onSpeech, onError }) {
    this.onSegment = onSegment;
    this.onSpeech = onSpeech;
    this.onError = onError;
    this.channels = [];
  }

  async start({ source, deviceId, threshold }) {
    this.stop();
    const opts = { threshold, onSegment: this.onSegment, onSpeech: this.onSpeech };
    try {
      const plan = [];
      if (source === 'system' || source === 'both') plan.push(['them', await systemAudioStream()]);
      if (source === 'device') plan.push(['them', await micStream(deviceId, false)]);
      if (source === 'mic') plan.push(['them', await micStream(deviceId)]);
      if (source === 'both') plan.push(['me', await micStream('')]);
      for (const [who, stream] of plan) {
        const ch = new Channel(who, stream, opts);
        await ch.start();
        this.channels.push(ch);
      }
    } catch (e) {
      this.stop();
      this.onError(e.message || String(e));
    }
  }

  stop() {
    this.channels.forEach((c) => c.stop());
    this.channels = [];
  }
}

export async function listInputDevices() {
  try {
    // Les noms des périphériques ne sont visibles qu'après une autorisation micro.
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
  } catch {}
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === 'audioinput').map((d) => ({ id: d.deviceId, label: d.label || d.deviceId }));
}
