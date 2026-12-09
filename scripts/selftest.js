// Test rapide hors Electron : vérifie la connexion Claude (abonnement) et la transcription Whisper.
// Usage : node scripts/selftest.js [claude|whisper]
import { query } from '@anthropic-ai/claude-agent-sdk';
import { pipeline } from '@huggingface/transformers';

async function testClaude() {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;

  // File d'entrée simple : une session, plusieurs questions (comme dans l'app).
  const pending = [];
  let wake;
  const push = (text) => {
    pending.push({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null });
    wake?.();
  };
  let done = false;
  const prompt = (async function* () {
    while (!done) {
      if (!pending.length) await new Promise((r) => (wake = r));
      while (pending.length) yield pending.shift();
    }
  })();

  const questions = ['Interlocuteur : Pouvez-vous vous présenter en deux phrases ?', 'Interlocuteur : Quel est votre principal défaut ?'];
  let t0 = Date.now();
  let first = 0;
  let text = '';
  const q = query({
    prompt,
    options: {
      model: 'sonnet',
      effort: 'low',
      systemPrompt: "Tu es un copilote d'entretien. Réponds en français, en 2 phrases, à la première personne, comme si tu étais le candidat.",
      tools: [],
      settingSources: [],
      mcpServers: {},
      strictMcpConfig: true,
      persistSession: false,
      includePartialMessages: true,
      env,
    },
  });
  push(questions[0]);
  let i = 0;
  for await (const m of q) {
    if (m.type === 'stream_event' && m.event.type === 'content_block_delta' && m.event.delta?.type === 'text_delta') {
      if (!first) first = Date.now() - t0;
      text += m.event.delta.text;
    }
    if (m.type === 'result') {
      console.log(`Q${i + 1} (${m.subtype}) — 1er mot en ${first} ms, total ${Date.now() - t0} ms\n  → ${text.trim()}`);
      i++;
      if (i >= questions.length) {
        done = true;
        wake?.();
        break;
      }
      text = '';
      first = 0;
      t0 = Date.now();
      push(questions[i]);
    }
  }
}

async function testWhisper() {
  const t0 = Date.now();
  const asr = await pipeline('automatic-speech-recognition', 'Xenova/whisper-base', {
    dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' },
  });
  const tone = new Float32Array(16000 * 2);
  for (let i = 0; i < tone.length; i++) tone[i] = Math.sin(i / 8) * 0.05;
  const out = await asr(tone, { language: 'french', task: 'transcribe' });
  console.log(`Whisper OK — chargé + transcrit en ${Date.now() - t0} ms, sortie: ${JSON.stringify(out.text)}`);
}

const which = process.argv[2];
if (!which || which === 'claude') await testClaude();
if (!which || which === 'whisper') await testWhisper();
