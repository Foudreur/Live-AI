const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (cb) => {
  const listener = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('ialive', {
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSettings: (s) => ipcRenderer.invoke('save-settings', s),

  sendSegment: (who, samples) => ipcRenderer.send('audio-segment', { who, samples }),
  speechActivity: (who) => ipcRenderer.send('speech-activity', who),
  askText: (text) => ipcRenderer.send('ask-text', text),
  inputBlur: () => ipcRenderer.send('input-blur'),
  answerNow: () => ipcRenderer.send('answer-now'),
  toggleListening: () => ipcRenderer.send('toggle-listening'),
  analyzeScreen: () => ipcRenderer.send('analyze-screen'),
  openSettings: () => ipcRenderer.send('open-settings'),
  hide: () => ipcRenderer.send('hide-overlay'),
  quit: () => ipcRenderer.send('quit'),
  captureError: (msg) => ipcRenderer.send('capture-error', msg),

  onStatus: on('status'),
  onSettings: on('settings'),
  onListening: on('listening'),
  onTranscript: on('transcript'),
  onAnswerStart: on('answer-start'),
  onAnswerDelta: on('answer-delta'),
  onAnswerDone: on('answer-done'),
  onAnswerError: on('answer-error'),
  onScroll: on('scroll'),
  onFocusInput: on('focus-input'),
  onCleared: on('cleared'),
});
