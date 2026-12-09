import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  screen,
  session,
  desktopCapturer,
  systemPreferences,
  Tray,
  Menu,
  nativeImage,
} from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSettings, saveSettings } from './src/settings.js';
import { ClaudeSession } from './src/claude.js';
import { loadTranscriber, transcribe } from './src/transcriber.js';
import { runSmoke } from './src/smoke.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isMac = process.platform === 'darwin';
const SMOKE = !!process.env.IA_LIVE_SMOKE; // autotest automatique (voir src/smoke.js)
const stats = { speechEvents: 0, segments: 0, transcripts: 0 };
const shortcutsTotal = { registered: 0, total: 0 };

if (SMOKE) {
  // Faux micro Chromium (bips) : permet de tester la chaîne audio sans humain ni autorisation.
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
}

// Capture du son système sur macOS (ScreenCaptureKit) via getDisplayMedia + loopback.
if (isMac) {
  app.commandLine.appendSwitch(
    'enable-features',
    'MacLoopbackAudioForScreenShare,MacSckSystemAudioLoopbackOverride'
  );
}

let settings;
let overlay = null;
let settingsWin = null;
let tray = null;
let claude = null;
let listening = false;

// Transcription de la conversation
const transcript = []; // { who: 'them' | 'me', text, t }
let answeredUpTo = 0; // index du premier segment pas encore traité par Claude
let autoTimer = null;

const send = (channel, payload) => {
  if (overlay && !overlay.isDestroyed()) overlay.webContents.send(channel, payload);
};
const status = (text) => send('status', text);

// ---------------------------------------------------------------- Fenêtres

function createOverlay() {
  const { workArea } = screen.getPrimaryDisplay();
  const width = 560;
  const height = 460;
  overlay = new BrowserWindow({
    width,
    height,
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: workArea.y + 24,
    minWidth: 360,
    minHeight: 200,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: true,
    movable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    fullscreenable: false,
    focusable: false, // ne vole jamais le focus de Zoom / Meet / Teams
    show: false,
    ...(isMac ? { type: 'panel' } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  // ⭐ Le cœur de l'invisibilité : la fenêtre est exclue des captures et partages d'écran
  // (NSWindowSharingNone sur macOS, WDA_EXCLUDEFROMCAPTURE sur Windows).
  overlay.setContentProtection(true);
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  if (typeof overlay.setHiddenInMissionControl === 'function') overlay.setHiddenInMissionControl(true);
  overlay.setOpacity(settings.opacity);

  overlay.loadFile(path.join(__dirname, 'renderer', 'overlay.html'));
  overlay.once('ready-to-show', () => overlay.showInactive());
  overlay.on('closed', () => (overlay = null));
}

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 620,
    height: 760,
    title: 'IA Live — Réglages',
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  settingsWin.setContentProtection(true); // invisible au partage aussi
  settingsWin.loadFile(path.join(__dirname, 'renderer', 'settings.html'));
  if (isMac) app.focus({ steal: true });
  settingsWin.on('closed', () => (settingsWin = null));
}

function toggleOverlay() {
  if (!overlay) return createOverlay();
  if (overlay.isVisible()) overlay.hide();
  else overlay.showInactive();
}

function moveOverlay(dx, dy) {
  if (!overlay) return;
  const [x, y] = overlay.getPosition();
  overlay.setPosition(x + dx, y + dy);
}

// ---------------------------------------------------------------- Écoute & questions

function setListening(on) {
  listening = on;
  send('listening', { on, source: settings.audioSource, deviceId: settings.inputDeviceId });
  status(on ? 'Écoute en cours…' : 'Écoute en pause');
}

const QUESTION_RE =
  /\?|\b(pourquoi|comment|quel(le)?s?|qu'est-ce|est-ce que|combien|pouvez-vous|pourriez-vous|peux-tu|parlez-moi|parle-moi|présentez|présente|décrivez|décris|expliquez|explique|racontez|raconte|donnez|citez|what|why|how|which|when|tell me|can you|could you|would you|describe|explain|walk me through)\b/i;

function pendingTheirText() {
  return transcript
    .slice(answeredUpTo)
    .filter((l) => l.who === 'them')
    .map((l) => l.text)
    .join(' ')
    .trim();
}

function scheduleAutoAnswer() {
  clearTimeout(autoTimer);
  if (!settings.autoAnswer) return;
  const pending = pendingTheirText();
  if (!pending || !QUESTION_RE.test(pending)) return;
  // On attend un court instant : si l'interlocuteur continue de parler, on attend la fin.
  autoTimer = setTimeout(() => answerNow('auto'), 1100);
}

function answerNow(trigger = 'manual') {
  clearTimeout(autoTimer);
  const recent = transcript.slice(Math.max(0, answeredUpTo - 6)); // un peu de contexte en plus
  const fresh = transcript.slice(answeredUpTo);
  if (!fresh.length && trigger === 'auto') return;
  const lines = (fresh.length ? recent : transcript.slice(-8))
    .map((l) => `${l.who === 'them' ? 'Interlocuteur' : 'Moi'} : ${l.text}`)
    .join('\n');
  if (!lines) {
    status("Rien entendu pour l'instant — parle ou tape une question (Ctrl+⌥+T).");
    return;
  }
  answeredUpTo = transcript.length;
  const question = fresh.filter((l) => l.who === 'them').map((l) => l.text).join(' ') || '(dernier échange)';
  send('answer-start', { question });
  claude.ask(
    `Transcription en direct (les dernières lignes sont les plus récentes) :\n"""\n${lines}\n"""\n` +
      `Donne-moi la réponse à la dernière question de l'interlocuteur.`
  );
}

function askTyped(text) {
  answeredUpTo = transcript.length;
  send('answer-start', { question: text });
  claude.ask(text);
}

async function analyzeScreen() {
  try {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const scale = Math.min(1, 1920 / (display.size.width * display.scaleFactor));
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: Math.round(display.size.width * display.scaleFactor * scale),
        height: Math.round(display.size.height * display.scaleFactor * scale),
      },
    });
    const src = sources.find((s) => s.display_id === String(display.id)) || sources[0];
    if (!src || src.thumbnail.isEmpty()) {
      status("Capture impossible : autorise « Enregistrement de l'écran » pour IA Live dans Réglages Système.");
      return;
    }
    const png = src.thumbnail.toPNG().toString('base64');
    const ctx = transcript
      .slice(-6)
      .map((l) => `${l.who === 'them' ? 'Interlocuteur' : 'Moi'} : ${l.text}`)
      .join('\n');
    answeredUpTo = transcript.length;
    send('answer-start', { question: "📸 Analyse de l'écran" });
    claude.ask(
      `Voici une capture de mon écran. Identifie la question, l'exercice ou le problème affiché et donne-moi directement la réponse/solution.` +
        (ctx ? `\nContexte récent de la conversation :\n"""\n${ctx}\n"""` : ''),
      [png]
    );
  } catch (e) {
    status(`Erreur capture : ${e.message}`);
  }
}

// ---------------------------------------------------------------- Raccourcis

function registerShortcuts() {
  // Control+Option (⌃⌥) : combinaison quasi jamais utilisée par Zoom, Meet, Teams ou les éditeurs de code.
  const map = {
    'Control+Alt+Space': toggleOverlay,
    'Control+Alt+Return': () => answerNow('manual'),
    'Control+Alt+L': () => setListening(!listening),
    'Control+Alt+S': analyzeScreen,
    'Control+Alt+T': () => {
      if (!overlay) return;
      overlay.setFocusable(true);
      overlay.show();
      overlay.focus();
      send('focus-input');
    },
    'Control+Alt+R': () => {
      transcript.length = 0;
      answeredUpTo = 0;
      claude.reset();
      send('cleared');
    },
    'Control+Alt+,': openSettings,
    'Control+Alt+Up': () => moveOverlay(0, -40),
    'Control+Alt+Down': () => moveOverlay(0, 40),
    'Control+Alt+Left': () => moveOverlay(-40, 0),
    'Control+Alt+Right': () => moveOverlay(40, 0),
    'Control+Alt+Shift+Up': () => send('scroll', -1),
    'Control+Alt+Shift+Down': () => send('scroll', 1),
  };
  for (const [acc, fn] of Object.entries(map)) {
    shortcutsTotal.total++;
    if (globalShortcut.register(acc, fn)) shortcutsTotal.registered++;
    else console.warn('Raccourci indisponible :', acc);
  }
}

// ---------------------------------------------------------------- IPC

function registerIpc() {
  ipcMain.handle('get-settings', () => settings);

  ipcMain.handle('save-settings', (_e, next) => {
    const before = settings;
    settings = saveSettings(next);
    overlay?.setOpacity(settings.opacity);
    send('settings', settings);
    const claudeChanged = ['model', 'effort', 'claudePath', 'profile', 'jobDescription', 'extraInstructions', 'answerLanguage'].some(
      (k) => before[k] !== settings[k]
    );
    if (claudeChanged) claude.reset();
    if (before.whisperModel !== settings.whisperModel) {
      loadTranscriber(settings.whisperModel, status).catch((e) => status(`Erreur Whisper : ${e.message}`));
    }
    if (listening) setListening(true); // relance la capture avec la nouvelle source
    return settings;
  });

  ipcMain.on('audio-segment', async (_e, { who, samples }) => {
    stats.segments++;
    try {
      const text = await transcribe(new Float32Array(samples), settings.language);
      if (!text) return;
      stats.transcripts++;
      transcript.push({ who, text, t: Date.now() });
      if (transcript.length > 400) {
        transcript.splice(0, 100);
        answeredUpTo = Math.max(0, answeredUpTo - 100);
      }
      send('transcript', { who, text });
      if (who === 'them') scheduleAutoAnswer();
    } catch (err) {
      status(`Erreur transcription : ${err.message}`);
    }
  });

  ipcMain.on('speech-activity', (_e, who) => {
    stats.speechEvents++;
    // L'interlocuteur reparle : on repousse la réponse automatique.
    if (who === 'them' && autoTimer) clearTimeout(autoTimer);
  });

  ipcMain.on('ask-text', (_e, text) => {
    overlay?.setFocusable(false);
    if (text?.trim()) askTyped(text.trim());
  });
  ipcMain.on('input-blur', () => overlay?.setFocusable(false));
  ipcMain.on('answer-now', () => answerNow('manual'));
  ipcMain.on('toggle-listening', () => setListening(!listening));
  ipcMain.on('analyze-screen', analyzeScreen);
  ipcMain.on('open-settings', openSettings);
  ipcMain.on('hide-overlay', () => overlay?.hide());
  ipcMain.on('quit', () => app.quit());
  ipcMain.on('capture-error', (_e, msg) => {
    if (SMOKE) stats.captureError = msg;
    listening = false;
    send('listening', { on: false });
    status(msg);
  });
}

// ---------------------------------------------------------------- Démarrage

app.whenReady().then(async () => {
  settings = loadSettings();
  if (SMOKE) {
    settings = { ...settings, audioSource: 'mic', inputDeviceId: '', whisperModel: 'Xenova/whisper-base', autoAnswer: false };
  }
  if (isMac) app.dock?.hide(); // pas d'icône dans le Dock ni dans Cmd+Tab

  // Autorise micro / capture audio pour nos propres fenêtres.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) =>
    cb(['media', 'display-capture'].includes(permission))
  );
  // getDisplayMedia → on renvoie l'écran principal + le son système (loopback), sans fenêtre de choix.
  session.defaultSession.setDisplayMediaRequestHandler(
    async (_req, callback) => {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      callback({ video: sources[0], audio: 'loopback' });
    },
    { useSystemPicker: false }
  );

  if (isMac && !SMOKE) {
    await systemPreferences.askForMediaAccess('microphone').catch(() => {});
  }

  claude = new ClaudeSession(() => settings, {
    onStart: () => {},
    onDelta: (t) => send('answer-delta', t),
    onDone: () => send('answer-done'),
    onError: (m) => {
      send('answer-error', m);
      status(m);
    },
    onStatus: status,
  });

  registerIpc();
  createOverlay();
  registerShortcuts();

  if (isMac) {
    tray = new Tray(nativeImage.createEmpty());
    tray.setTitle('◉');
    tray.setToolTip('IA Live');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Afficher / masquer  (⌃⌥Espace)', click: toggleOverlay },
        { label: 'Écoute on/off  (⌃⌥L)', click: () => setListening(!listening) },
        { label: 'Réglages…', click: openSettings },
        { type: 'separator' },
        { label: 'Quitter IA Live', click: () => app.quit() },
      ])
    );
  }

  overlay.webContents.once('did-finish-load', () => {
    send('settings', settings);
    if (isMac && systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
      status("⚠️ Autorise IA Live dans Réglages Système › Confidentialité › Enregistrement de l'écran et audio système, puis relance.");
    }
  });

  const whisperReady = loadTranscriber(settings.whisperModel, status);
  whisperReady.catch((e) => status(`Erreur Whisper : ${e.message}`));

  if (SMOKE) {
    // Pas de session Claude en autotest (aucun compte connecté sur les Mac de test).
    overlay.webContents.once('did-finish-load', () =>
      setTimeout(() => runSmoke({ overlay, whisperReady, setListening, stats, shortcutsTotal }), 1500)
    );
    return;
  }
  claude.start();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  claude?.stop();
});
app.on('window-all-closed', (e) => e.preventDefault?.());
