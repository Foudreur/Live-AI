import { listInputDevices } from './audio.js';

const api = window.ialive;
const FIELDS = [
  'model', 'effort', 'answerLanguage', 'audioSource', 'inputDeviceId', 'whisperModel',
  'language', 'vadThreshold', 'autoAnswer', 'opacity', 'profile', 'jobDescription', 'extraInstructions',
];
const NUMBERS = { vadThreshold: [0.001, 0.1], opacity: [0.3, 1] };

const s = await api.getSettings();

const deviceSelect = document.getElementById('inputDeviceId');
deviceSelect.append(new Option('Par défaut', ''));
for (const d of await listInputDevices()) deviceSelect.append(new Option(d.label, d.id));

for (const k of FIELDS) {
  const el = document.getElementById(k);
  if (el.type === 'checkbox') el.checked = !!s[k];
  else el.value = s[k] ?? '';
}

document.getElementById('save').onclick = async () => {
  const next = {};
  for (const k of FIELDS) {
    const el = document.getElementById(k);
    if (el.type === 'checkbox') next[k] = el.checked;
    else if (NUMBERS[k]) {
      const [min, max] = NUMBERS[k];
      const n = parseFloat(String(el.value).replace(',', '.'));
      next[k] = Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : s[k];
      el.value = next[k];
    } else next[k] = el.value;
  }
  await api.saveSettings(next);
  const saved = document.getElementById('saved');
  saved.textContent = 'Enregistré ✓';
  setTimeout(() => (saved.textContent = ''), 2000);
};
