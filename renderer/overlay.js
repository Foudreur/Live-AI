import { AudioCapture } from './audio.js';
import { renderMarkdown } from './markdown.js';

const api = window.ialive;
const $ = (id) => document.getElementById(id);

const answerEl = $('answer');
const answerWrap = $('answer-wrap');
const questionEl = $('question');
const statusEl = $('status');
const dot = $('dot');
const transcriptEl = $('transcript');
const form = $('ask-form');
const input = $('ask-input');

let settings = await api.getSettings();
let buffer = '';
let renderQueued = false;

// ---------------------------------------------------------------- Audio

const capture = new AudioCapture({
  onSegment: (who, samples) => api.sendSegment(who, samples),
  onSpeech: (who, active) => {
    dot.classList.toggle('speaking', active);
    if (active) api.speechActivity(who);
  },
  onError: (msg) => api.captureError(msg),
});

api.onListening(({ on }) => {
  dot.classList.toggle('on', on);
  $('btn-listen').classList.toggle('active', on);
  if (on) capture.start({ source: settings.audioSource, deviceId: settings.inputDeviceId, threshold: settings.vadThreshold });
  else capture.stop();
});

// ---------------------------------------------------------------- Réponses

function render() {
  renderQueued = false;
  const nearBottom = answerWrap.scrollHeight - answerWrap.scrollTop - answerWrap.clientHeight < 40;
  answerEl.innerHTML = renderMarkdown(buffer);
  if (nearBottom) answerWrap.scrollTop = answerWrap.scrollHeight;
}

api.onAnswerStart(({ question }) => {
  buffer = '';
  questionEl.textContent = question.length > 220 ? '…' + question.slice(-220) : question;
  answerEl.innerHTML = '';
  answerEl.classList.add('streaming');
  answerWrap.scrollTop = 0;
});

api.onAnswerDelta((t) => {
  buffer += t;
  if (!renderQueued) {
    renderQueued = true;
    requestAnimationFrame(render);
  }
});

api.onAnswerDone(() => {
  answerEl.classList.remove('streaming');
  render();
});

api.onAnswerError((m) => {
  answerEl.classList.remove('streaming');
  answerEl.insertAdjacentHTML('beforeend', `<p class="error"></p>`);
  answerEl.lastElementChild.textContent = m;
});

// ---------------------------------------------------------------- Transcription & statut

api.onTranscript(({ who, text }) => {
  const line = document.createElement('div');
  line.className = who;
  line.textContent = `${who === 'me' ? 'Moi' : 'Eux'} : ${text}`;
  transcriptEl.append(line);
  while (transcriptEl.childElementCount > 60) transcriptEl.firstElementChild.remove();
  transcriptEl.scrollTop = transcriptEl.scrollHeight;
});

api.onStatus((t) => {
  statusEl.textContent = t;
  statusEl.title = t;
});

api.onSettings((s) => (settings = s));

api.onCleared(() => {
  buffer = '';
  questionEl.textContent = '';
  answerEl.innerHTML = '<p class="hint">Nouvelle conversation.</p>';
  transcriptEl.innerHTML = '';
});

api.onScroll((dir) => answerWrap.scrollBy({ top: dir * 120 }));

// ---------------------------------------------------------------- Question tapée

api.onFocusInput(() => {
  form.hidden = false;
  input.value = '';
  input.focus();
});

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = input.value;
  form.hidden = true;
  api.askText(text);
});

input.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    form.hidden = true;
    api.inputBlur();
  }
});
input.addEventListener('blur', () => {
  form.hidden = true;
  api.inputBlur();
});

// ---------------------------------------------------------------- Boutons

$('btn-listen').onclick = () => api.toggleListening();
$('btn-answer').onclick = () => api.answerNow();
$('btn-screen').onclick = () => api.analyzeScreen();
$('btn-settings').onclick = () => api.openSettings();
$('btn-hide').onclick = () => api.hide();
$('btn-quit').onclick = () => api.quit();
