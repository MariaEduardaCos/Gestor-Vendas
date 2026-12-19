// Sobe a API e as telas juntas, em qualquer sistema (Windows, Linux, macOS).
// Uso: npm run dev   (antes: npm run prisma:generate -w @consultorasync/server)
import { spawn, spawnSync } from 'node:child_process';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const opcoes = { stdio: 'inherit', shell: process.platform === 'win32' };

const build = spawnSync(npm, ['run', 'build'], opcoes);
if (build.status !== 0) process.exit(build.status ?? 1);

const env = { ...process.env, NODE_ENV: 'development' };
const filhos = [
  spawn(process.execPath, ['packages/server/dist/index.js'], { stdio: 'inherit', env }),
  spawn(npm, ['--prefix', 'packages/web', 'run', 'dev'], { ...opcoes, env })
];

// Fechou um (ou Ctrl+C): fecha o outro também.
const encerrar = (codigo = 0) => {
  for (const f of filhos) if (f.exitCode === null) f.kill();
  process.exit(codigo);
};
for (const f of filhos) f.on('exit', (c) => encerrar(c ?? 0));
process.on('SIGINT', () => encerrar(0));
