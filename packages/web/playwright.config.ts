import { defineConfig, devices } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ean13, gerarVideoCodigoBarras } from './e2e/apoio/video-codigo-barras';

/**
 * Testes de ponta a ponta no navegador (Playwright + Chromium).
 *
 * A câmera é falsa: o Chromium recebe um vídeo com um código de barras EAN-13
 * no lugar da webcam. Isso prova que as telas pedem a câmera, mostram a imagem,
 * leem o código e mandam o resultado adiante. Não prova a câmera de um celular de verdade.
 *
 * Como rodar (na raiz do projeto, com o PostgreSQL local ligado):
 *   npm run test:e2e
 */

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, '../..');

// Schema e portas próprios dos testes de navegador, para nunca mexer nos dados
// nem no servidor de desenvolvimento que estiver aberto (3333 e 3000).
const PORTA_API = 3334;
const PORTA_WEB = 3100;

// Um código novo a cada execução (os processos dos testes herdam esta variável).
process.env.E2E_CODIGO_PRODUTO ||= ean13(`789${String(Date.now()).slice(-9)}`);
process.env.E2E_API_URL ||= `http://127.0.0.1:${PORTA_API}`;
const videoCamera = gerarVideoCodigoBarras(process.env.E2E_CODIGO_PRODUTO, path.join(os.tmpdir(), 'consultorasync-e2e'));

const bancoE2E =
  process.env.E2E_DATABASE_URL || 'postgresql://postgres@127.0.0.1:5433/consultorasync?schema=e2e';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORTA_WEB}`,
    permissions: ['camera'],
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        `--use-file-for-fake-video-capture=${videoCamera}`
      ]
    }
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      // API já compilada (npm run build). Cria as tabelas do schema "e2e" antes de subir.
      command: 'npx prisma db push --skip-generate && node dist/index.js',
      cwd: path.join(raiz, 'packages/server'),
      url: `http://127.0.0.1:${PORTA_API}/api/auth/config`,
      env: { NODE_ENV: 'development', DATABASE_URL: bancoE2E, PORT: String(PORTA_API) },
      reuseExistingServer: false,
      timeout: 120_000
    },
    {
      command: 'npm run dev',
      cwd: aqui,
      url: `http://localhost:${PORTA_WEB}`,
      env: { WEB_PORT: String(PORTA_WEB), API_PROXY_URL: `http://localhost:${PORTA_API}` },
      reuseExistingServer: false,
      timeout: 120_000
    }
  ]
});
