// Connexion à Claude via le Claude Agent SDK.
// Le SDK lance le binaire Claude Code, qui s'authentifie avec TON compte Claude
// (abonnement Pro/Max, via `claude login`) — aucune clé API n'est utilisée.
import { query } from '@anthropic-ai/claude-agent-sdk';
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

/** File d'attente asynchrone : alimente une session Claude unique et persistante. */
class MessageQueue {
  constructor() {
    this.items = [];
    this.waiters = [];
    this.closed = false;
  }
  push(item) {
    if (this.closed) return;
    const w = this.waiters.shift();
    if (w) w({ value: item, done: false });
    else this.items.push(item);
  }
  close() {
    this.closed = true;
    for (const w of this.waiters.splice(0)) w({ value: undefined, done: true });
  }
  [Symbol.asyncIterator]() {
    return {
      next: () => {
        if (this.items.length) return Promise.resolve({ value: this.items.shift(), done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => this.waiters.push(resolve));
      },
    };
  }
}

function buildSystemPrompt(s) {
  const parts = [
    `Tu es un copilote discret pendant un entretien / une visio en direct. ` +
      `On t'envoie la transcription automatique (parfois imparfaite) de ce que dit l'interlocuteur, ` +
      `ou une capture d'écran. Ton rôle : donner à l'utilisateur, en quelques secondes, de quoi répondre.`,
    `Règles de réponse :
- Réponds en ${s.answerLanguage}, à la première personne, comme si l'utilisateur parlait.
- Commence directement par la réponse, sans préambule ni reformulation de la question.
- Format : 1 phrase d'accroche en **gras**, puis 2 à 5 puces courtes et faciles à lire à voix haute.
- Si c'est une question technique ou de code : donne la solution (bloc de code concis), puis la complexité et 1-2 points clés à expliquer.
- Si c'est un calcul / une estimation : donne le résultat puis le raisonnement en étapes courtes.
- Si la transcription ne contient pas vraiment de question, réponds uniquement « — » .
- Ne mentionne jamais que tu es une IA. Ne dépasse pas ~150 mots sauf pour du code.`,
  ];
  if (s.profile?.trim()) parts.push(`Profil de l'utilisateur (CV / parcours) :\n${s.profile.trim()}`);
  if (s.jobDescription?.trim()) parts.push(`Contexte de l'entretien / offre :\n${s.jobDescription.trim()}`);
  if (s.extraInstructions?.trim()) parts.push(`Consignes supplémentaires :\n${s.extraInstructions.trim()}`);
  return parts.join('\n\n');
}

const BIN = process.platform === 'win32' ? 'claude.exe' : 'claude';
const PLATFORM_PKG = `claude-agent-sdk-${process.platform}-${process.arch}`;

/** Chemin du binaire Claude Code embarqué, quand l'app est empaquetée (hors de l'archive asar). */
function packagedClaudeBinary() {
  if (!app.isPackaged) return undefined;
  const p = path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', '@anthropic-ai', PLATFORM_PKG, BIN);
  return fs.existsSync(p) ? p : undefined;
}

/** Chemin réel du binaire Claude utilisé (pour les diagnostics / l'autotest). */
export function resolveClaudeBinary() {
  if (app.isPackaged) return packagedClaudeBinary();
  const p = path.join(app.getAppPath(), 'node_modules', '@anthropic-ai', PLATFORM_PKG, BIN);
  return fs.existsSync(p) ? p : undefined;
}

export class ClaudeSession {
  /**
   * @param {() => object} getSettings
   * @param {{onStart:Function,onDelta:Function,onDone:Function,onError:Function,onStatus:Function}} handlers
   */
  constructor(getSettings, handlers) {
    this.getSettings = getSettings;
    this.h = handlers;
    this.q = null;
    this.queue = null;
    this.busy = false;
    this.generation = 0;
  }

  start() {
    const s = this.getSettings();
    const env = { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: 'ia-live/0.1.0' };
    // Force l'utilisation de l'abonnement Claude (login Claude Code) plutôt qu'une clé API.
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;

    this.queue = new MessageQueue();
    this.abort = new AbortController();
    const gen = ++this.generation;

    this.q = query({
      prompt: this.queue,
      options: {
        model: s.model,
        effort: s.effort,
        systemPrompt: buildSystemPrompt(s),
        tools: [], // aucun outil : Claude répond seulement, il ne touche pas à ton Mac
        settingSources: [], // n'applique pas tes réglages/CLAUDE.md Claude Code
        mcpServers: {},
        strictMcpConfig: true, // ne charge aucun connecteur/serveur MCP → démarrage plus rapide
        persistSession: false,
        includePartialMessages: true,
        cwd: app.getPath('userData'),
        env,
        abortController: this.abort,
        pathToClaudeCodeExecutable: s.claudePath || packagedClaudeBinary(),
        stderr: (d) => console.error('[claude]', d.trim()),
      },
    });

    this.h.onStatus('Claude prêt');
    this.loop(gen).catch((err) => {
      if (gen !== this.generation) return; // session remplacée volontairement
      this.busy = false;
      this.h.onError(explain(err));
      this.q = null;
    });
  }

  async loop(gen) {
    for await (const msg of this.q) {
      if (gen !== this.generation) return;
      if (msg.type === 'stream_event') {
        const ev = msg.event;
        if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
          this.h.onDelta(ev.delta.text);
        }
      } else if (msg.type === 'assistant' && msg.error) {
        this.h.onError(explain(msg.error));
      } else if (msg.type === 'result') {
        this.busy = false;
        if (msg.subtype !== 'success' && msg.subtype !== 'error_during_execution') {
          this.h.onError(`Claude : ${msg.subtype}`);
        }
        this.h.onDone();
      }
    }
  }

  /**
   * Pose une question à Claude (texte et, optionnellement, captures d'écran PNG en base64).
   */
  async ask(text, imagesBase64 = []) {
    if (!this.q) this.start();
    if (this.busy) {
      // Nouvelle question pendant une réponse : on coupe la précédente.
      try {
        await this.q.interrupt();
      } catch {}
    }
    const content = [
      ...imagesBase64.map((data) => ({
        type: 'image',
        source: { type: 'base64', media_type: 'image/png', data },
      })),
      { type: 'text', text },
    ];
    this.busy = true;
    this.h.onStart();
    this.queue.push({
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null,
    });
  }

  /** Repart d'une conversation vide (et recharge les réglages). */
  reset() {
    this.generation++;
    this.busy = false;
    try {
      this.queue?.close();
      this.abort?.abort();
    } catch {}
    this.q = null;
    this.start();
  }

  stop() {
    this.generation++;
    try {
      this.queue?.close();
      this.abort?.abort();
    } catch {}
    this.q = null;
  }
}

function explain(err) {
  const m = String(err?.message || err);
  if (/auth|login|401|credential/i.test(m)) {
    return "Claude n'est pas connecté. Ouvre le Terminal et lance : claude  puis tape /login (compte Claude Pro/Max).";
  }
  if (/rate|limit|429/i.test(m)) return "Limite d'utilisation de ton abonnement Claude atteinte pour le moment.";
  return `Erreur Claude : ${m}`;
}
