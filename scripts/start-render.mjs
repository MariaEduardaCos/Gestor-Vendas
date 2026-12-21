// Inicialização em produção (Render): aplica migrations do Prisma e sobe o servidor.
// Se o banco já existia antes das migrations (criado via db push), o Prisma retorna P3005;
// nesse caso, faz uma única vez o db push sem perda de dados, marca a baseline e segue.
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASELINE = '20261221000000_baseline';
const pastaServer = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../packages/server');
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const shell = process.platform === 'win32';

function rodarPrisma(args, { capturar = false } = {}) {
  const res = spawnSync(npx, ['--no-install', 'prisma', ...args], {
    cwd: pastaServer,
    shell,
    encoding: 'utf8',
    stdio: capturar ? 'pipe' : 'inherit'
  });
  if (capturar) {
    if (res.stdout) process.stdout.write(res.stdout);
    if (res.stderr) process.stderr.write(res.stderr);
  }
  return res;
}

const deploy = rodarPrisma(['migrate', 'deploy'], { capturar: true });

if (deploy.status !== 0) {
  const saida = `${deploy.stdout ?? ''}\n${deploy.stderr ?? ''}`;
  if (!saida.includes('P3005')) {
    process.exit(deploy.status ?? 1);
  }

  console.log(
    `[start-render] Banco existente sem histórico de migrations (P3005). ` +
      `Sincronizando schema e registrando baseline ${BASELINE}...`
  );

  const push = rodarPrisma(['db', 'push', '--skip-generate']);
  if (push.status !== 0) process.exit(push.status ?? 1);

  const resolve = rodarPrisma(['migrate', 'resolve', '--applied', BASELINE]);
  if (resolve.status !== 0) process.exit(resolve.status ?? 1);

  const deployPosBaseline = rodarPrisma(['migrate', 'deploy']);
  if (deployPosBaseline.status !== 0) process.exit(deployPosBaseline.status ?? 1);
}

const servidor = spawn(process.execPath, ['dist/index.js'], {
  cwd: pastaServer,
  stdio: 'inherit'
});

for (const sinal of ['SIGTERM', 'SIGINT']) {
  process.on(sinal, () => {
    if (servidor.exitCode === null) servidor.kill(sinal);
  });
}

servidor.on('exit', (codigo, sinal) => {
  if (sinal) {
    process.kill(process.pid, sinal);
    return;
  }
  process.exit(codigo ?? 0);
});
