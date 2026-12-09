// Transcription vocale 100 % locale avec Whisper (transformers.js + onnxruntime).
// Le modèle est téléchargé une seule fois (≈ 250-500 Mo selon le modèle) puis mis en cache.
import { pipeline, env } from '@huggingface/transformers';
import { app } from 'electron';
import path from 'node:path';

env.cacheDir = path.join(app.getPath('userData'), 'models');
env.allowLocalModels = false;

let asr = null;
let loadedModel = null;
let loading = null;
let chain = Promise.resolve();

// Phrases que Whisper « invente » sur du silence ou du bruit.
const HALLUCINATIONS = [
  /sous-titr/i,
  /amara\.org/i,
  /merci d'avoir regardé/i,
  /abonnez-vous/i,
  /thanks? for watching/i,
  /^\s*\[.*\]\s*$/,
  /^\s*\(.*\)\s*$/,
  /^[\s.…,!?-]*$/,
  /^\s*(merci|thank you)[.!]?\s*$/i,
];

export async function loadTranscriber(model, onProgress = () => {}) {
  if (asr && loadedModel === model) return;
  if (loading) return loading;
  loading = (async () => {
    onProgress(`Chargement du modèle de transcription (${model})…`);
    let lastPct = -1;
    asr = await pipeline('automatic-speech-recognition', model, {
      dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' },
      progress_callback: (p) => {
        if (p.status === 'progress' && p.file?.endsWith('.onnx')) {
          const pct = Math.round(p.progress);
          if (pct !== lastPct && pct % 5 === 0) {
            lastPct = pct;
            onProgress(`Téléchargement du modèle : ${pct}%`);
          }
        }
      },
    });
    loadedModel = model;
    onProgress('Transcription prête');
  })().finally(() => {
    loading = null;
  });
  return loading;
}

/**
 * Transcrit un segment audio mono 16 kHz (Float32Array). Les appels sont mis en file.
 * @returns {Promise<string>} texte nettoyé ('' si rien d'utile)
 */
export function transcribe(samples, language) {
  const job = chain.then(async () => {
    if (!asr) return '';
    const out = await asr(samples, { language, task: 'transcribe' });
    const text = (Array.isArray(out) ? out.map((o) => o.text).join(' ') : out.text || '').trim();
    if (!text || HALLUCINATIONS.some((re) => re.test(text))) return '';
    return text;
  });
  chain = job.catch(() => {});
  return job;
}
