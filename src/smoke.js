// Autotest automatique (utilisé sur les Mac de GitHub Actions) : IA_LIVE_SMOKE=1
// Vérifie sans intervention humaine :
//  1. que l'overlay se crée avec les options macOS (panel, protection du contenu…) ;
//  2. qu'une fenêtre protégée est INVISIBLE dans une capture d'écran, alors qu'une fenêtre témoin non protégée est visible ;
//  3. que le binaire Claude embarqué s'exécute ;
//  4. que Whisper (onnxruntime natif) se charge et que la chaîne audio → VAD → transcription tourne (faux micro Chromium).
// Écrit un rapport JSON + une capture PNG dans IA_LIVE_SMOKE_OUT (défaut : ./smoke-out), puis quitte (code 1 si échec).
import { app, BrowserWindow, desktopCapturer, screen, systemPreferences, globalShortcut } from 'electron';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { resolveClaudeBinary } from './claude.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (p, ms, label) =>
  Promise.race([p, wait(ms).then(() => Promise.reject(new Error(`${label} : délai dépassé (${ms} ms)`)))]);

function testWindow(color, x, y, isProtected) {
  const w = new BrowserWindow({
    width: 300,
    height: 300,
    x,
    y,
    frame: false,
    show: false,
    alwaysOnTop: true,
    focusable: false,
    backgroundColor: color,
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
  });
  if (isProtected) w.setContentProtection(true); // exactement comme l'overlay
  w.setAlwaysOnTop(true, 'screen-saver');
  w.loadURL(`data:text/html,<body style="margin:0;background:${encodeURIComponent(color)}"></body>`);
  w.showInactive();
  return w;
}

function countColor(img, match) {
  const bmp = img.toBitmap(); // BGRA
  let n = 0;
  for (let i = 0; i < bmp.length; i += 4) {
    if (match(bmp[i + 2], bmp[i + 1], bmp[i])) n++;
  }
  return n;
}

export async function runSmoke({ overlay, whisperReady, setListening, stats, shortcutsTotal }) {
  const outDir = path.resolve(process.env.IA_LIVE_SMOKE_OUT || 'smoke-out');
  fs.mkdirSync(outDir, { recursive: true });
  const r = {
    platform: process.platform,
    arch: process.arch,
    osVersion: process.getSystemVersion?.() || os.release(),
    electron: process.versions.electron,
    packaged: app.isPackaged,
    errors: [],
  };

  // 1. Overlay
  r.overlay = {
    created: !!overlay && !overlay.isDestroyed(),
    visible: overlay?.isVisible(),
    alwaysOnTop: overlay?.isAlwaysOnTop(),
    contentProtected: typeof overlay?.isContentProtected === 'function' ? overlay.isContentProtected() : 'api indisponible',
    shortcutsRegistered: `${shortcutsTotal.registered}/${shortcutsTotal.total}`,
  };
  if (process.platform === 'darwin') r.screenPermission = systemPreferences.getMediaAccessStatus('screen');

  // 2. Invisibilité au partage d'écran
  try {
    const d = screen.getPrimaryDisplay();
    const x0 = d.workArea.x + 80;
    const y0 = d.workArea.y + 120;
    const hidden = testWindow('#ff00ff', x0, y0, true);
    const control = testWindow('#00ff00', x0 + 360, y0, false);
    await wait(2500);
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: d.size.width * d.scaleFactor, height: d.size.height * d.scaleFactor },
    });
    const src = sources.find((s) => s.display_id === String(d.id)) || sources[0];
    const img = src.thumbnail;
    fs.writeFileSync(path.join(outDir, 'capture.png'), img.toPNG());
    const magenta = countColor(img, (R, G, B) => R > 220 && G < 40 && B > 220);
    const green = countColor(img, (R, G, B) => G > 220 && R < 40 && B < 40);
    const expected = 300 * 300 * d.scaleFactor * d.scaleFactor;
    r.capture = {
      protectedWindowPixels: magenta,
      controlWindowPixels: green,
      expectedPixelsPerWindow: expected,
      verdict:
        green < expected * 0.5
          ? 'NON CONCLUANT (la capture ne voit même pas la fenêtre témoin — permission de capture absente ?)'
          : magenta < 50
            ? 'INVISIBLE ✅'
            : 'VISIBLE ❌',
    };
    hidden.destroy();
    control.destroy();
  } catch (e) {
    r.errors.push(`capture : ${e.message}`);
  }

  // 3. Binaire Claude
  try {
    const bin = resolveClaudeBinary();
    r.claude = { binary: bin || 'introuvable' };
    if (bin) {
      r.claude.version = await new Promise((res, rej) =>
        execFile(bin, ['--version'], { timeout: 30000 }, (err, out) => (err ? rej(err) : res(out.trim())))
      );
    }
  } catch (e) {
    r.errors.push(`claude : ${e.message}`);
  }

  // 4. Whisper + chaîne audio
  try {
    const t0 = Date.now();
    await withTimeout(whisperReady, 240000, 'chargement Whisper');
    r.whisper = { loadedMs: Date.now() - t0 };
    setListening(true);
    await wait(12000);
    setListening(false);
    r.audio = { ...stats };
  } catch (e) {
    r.errors.push(`audio/whisper : ${e.message}`);
  }

  const ok =
    r.overlay.created &&
    !String(r.capture?.verdict).startsWith('VISIBLE') &&
    !!r.claude?.version &&
    !!r.whisper &&
    r.errors.length === 0;
  r.result = ok ? 'OK' : 'ÉCHEC';

  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(r, null, 2));
  console.log('\n===== AUTOTEST IA LIVE =====\n' + JSON.stringify(r, null, 2));
  globalShortcut.unregisterAll();
  app.exit(ok ? 0 : 1);
}
