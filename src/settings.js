import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULTS = {
  // Claude (via ton abonnement, sans clé API)
  model: 'sonnet', // 'sonnet' (rapide) | 'opus' (plus fort, plus lent) | 'haiku' (le plus rapide)
  effort: 'low', // 'low' | 'medium' | 'high' — plus bas = réponse plus rapide
  claudePath: '', // optionnel : chemin vers un binaire `claude` à utiliser à la place de celui du SDK

  // Transcription locale (Whisper, rien ne part sur Internet)
  whisperModel: 'Xenova/whisper-small', // 'Xenova/whisper-base' plus rapide, 'Xenova/whisper-small' plus précis
  language: 'french',

  // Audio
  audioSource: 'system', // 'system' (son de la visio) | 'mic' | 'both' | 'device' (ex. BlackHole)
  inputDeviceId: '',
  vadThreshold: 0.012, // sensibilité de détection de la voix (plus bas = plus sensible)

  // Comportement
  autoAnswer: true, // répondre automatiquement quand une question est détectée
  opacity: 0.92,
  answerLanguage: 'français',

  // Contexte personnel envoyé à Claude
  profile: '', // ton CV / parcours
  jobDescription: '', // l'offre / le contexte de l'entretien
  extraInstructions: '',
};

const file = () => path.join(app.getPath('userData'), 'settings.json');

export function loadSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file(), 'utf8')) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(next) {
  const merged = { ...loadSettings(), ...next };
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(merged, null, 2));
  return merged;
}
