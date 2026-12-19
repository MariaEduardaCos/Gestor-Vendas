import { test, expect, devices } from '@playwright/test';
import { CODIGO_PRODUTO, prepararCaixaParaConferir } from './apoio/dados';
import { entrarComContaDemonstracao, esperarCameraAberta } from './apoio/camera';

/**
 * Celular como leitor sem fio (tela Leitor > Parear Celular):
 * o computador mostra um QR code, o celular abre o link, liga a câmera
 * e cada código lido no celular aparece no computador.
 *
 * Aqui o "celular" é uma segunda janela do Chromium com tela e jeito de celular (Pixel 7)
 * e a mesma câmera falsa. O caminho testado é o real: link do pareamento, conexão ao vivo
 * (WebSocket) entre os dois, câmera ligada no celular e o código chegando no computador.
 */
test('celular pareado abre a câmera e manda o código lido para o computador', async ({ page, browser, request, baseURL }) => {
  await prepararCaixaParaConferir(request);
  await entrarComContaDemonstracao(page);

  // A tela cria a sessão de pareamento sozinha ao abrir. Em desenvolvimento o React pode
  // criar duas seguidas; vale a última, que é a do QR code na tela.
  const sessoes: Array<{ token: string; urlPareamento?: string }> = [];
  page.on('response', async (r) => {
    if (r.url().includes('/api/pareamento/criar') && r.ok()) sessoes.push(await r.json());
  });

  await page.goto('/leitor');
  await page.getByRole('button', { name: /Parear Celular/ }).first().click();
  await expect(page.getByAltText('QR Code de Pareamento do Celular')).toBeVisible();
  await expect.poll(() => sessoes.length).toBeGreaterThan(0);
  const sessao = sessoes[sessoes.length - 1];

  // O link do QR code aponta para a tela do leitor no celular.
  expect(sessao.urlPareamento ?? '').toContain(`leitor_token=${encodeURIComponent(sessao.token)}`);

  const celular = await browser.newContext({ ...devices['Pixel 7'], permissions: ['camera'], baseURL });
  try {
    const telaCelular = await celular.newPage();
    await telaCelular.goto(`/?leitor_token=${encodeURIComponent(sessao.token)}`);

    await expect(page.getByText('Celular Conectado')).toBeVisible();
    await esperarCameraAberta(telaCelular);

    // O celular lê o código de barras e ele aparece no computador.
    await expect(telaCelular.getByText(CODIGO_PRODUTO).first()).toBeVisible();
    // Esse quadro só aparece no computador quando o código chega pela conexão com o celular.
    const recebido = page.locator('div', { hasText: 'Último Código Bipado no Celular:' }).last();
    await expect(recebido).toContainText(CODIGO_PRODUTO);
  } finally {
    await celular.close();
  }
});
