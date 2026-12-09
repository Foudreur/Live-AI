// Lance le Claude Code embarqué dans le SDK pour te connecter avec ton compte Claude (Pro/Max).
// Dans la session qui s'ouvre, tape /login, suis le navigateur, puis /exit.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const pkg = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`;
let bin;
try {
  bin = path.join(path.dirname(require.resolve(`${pkg}/package.json`)), process.platform === 'win32' ? 'claude.exe' : 'claude');
} catch {
  console.error(`Binaire Claude introuvable (${pkg}). Lance d'abord : npm install`);
  process.exit(1);
}

const env = { ...process.env };
delete env.ANTHROPIC_API_KEY;
console.log('Dans Claude, tape  /login  et choisis ton compte Claude (abonnement). Puis  /exit .\n');
spawn(bin, [], { stdio: 'inherit', env }).on('exit', (code) => process.exit(code ?? 0));
