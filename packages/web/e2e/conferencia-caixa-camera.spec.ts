import { test, expect, devices } from '@playwright/test';
import { CODIGO_PRODUTO, NOME_PRODUTO, prepararCaixaParaConferir } from './apoio/dados';
import { abrirConferenciaDoPedido, entrarComContaDemonstracao, esperarCameraAberta } from './apoio/camera';

/**
 * Conferência de caixa: dá para bipar com a câmera do próprio aparelho em que a tela
 * está aberta, ou passar a leitura para o celular pareado (botão "Usar o celular").
 * Cada código lido dá baixa de 1 unidade no pedido.
 */
test.describe('Conferir caixa com a câmera', () => {
  let numeroPedido: string;

  test.beforeEach(async ({ request }) => {
    ({ numeroPedido } = await prepararCaixaParaConferir(request));
  });

  test('abre a câmera, lê o código de barras e confere 1 unidade', async ({ page }) => {
    await entrarComContaDemonstracao(page);
    await abrirConferenciaDoPedido(page, numeroPedido);
    await expect(page.getByText(/Progresso da Caixa:\s*0\s*de\s*2/)).toBeVisible();

    await page.getByRole('button', { name: /Abrir câmera para bipar a caixa/ }).click();
    await esperarCameraAberta(page);

    // O vídeo da câmera falsa mostra o código de barras do produto.
    await expect(page.getByText(`✓ Código ${CODIGO_PRODUTO} capturado com sucesso!`)).toBeVisible();
    await expect(page.getByText(/Progresso da Caixa:\s*[12]\s*de\s*2/)).toBeVisible();
    await expect(page.getByText(NOME_PRODUTO).first()).toBeVisible();
  });

  test('o botão fecha a câmera e devolve o aparelho', async ({ page }) => {
    await entrarComContaDemonstracao(page);
    await abrirConferenciaDoPedido(page, numeroPedido);
    await page.getByRole('button', { name: /Abrir câmera para bipar a caixa/ }).click();
    await esperarCameraAberta(page);

    await page.getByRole('button', { name: /Ocultar Câmera/ }).click();
    await expect(page.locator('video')).toHaveCount(0);
  });

  test('começa no computador e passa a leitura para o celular pareado', async ({ page, browser, baseURL }) => {
    // Guarda as sessões de pareamento criadas; vale a última, que é a do QR code na tela.
    const sessoes: Array<{ token: string }> = [];
    page.on('response', async (r) => {
      if (r.url().includes('/api/pareamento/criar') && r.ok()) sessoes.push(await r.json());
    });

    await entrarComContaDemonstracao(page);
    await abrirConferenciaDoPedido(page, numeroPedido);
    await expect(page.getByText(/Progresso da Caixa:\s*0\s*de\s*2/)).toBeVisible();

    await page.getByRole('button', { name: /Usar o celular/ }).click();
    await expect(page.getByAltText('QR Code de Pareamento do Celular')).toBeVisible();
    await expect.poll(() => sessoes.length).toBeGreaterThan(0);
    const { token } = sessoes[sessoes.length - 1];

    // No computador, a câmera não abre: quem lê é o celular.
    await expect(page.locator('video')).toHaveCount(0);

    const celular = await browser.newContext({ ...devices['Pixel 7'], permissions: ['camera'], baseURL });
    try {
      const telaCelular = await celular.newPage();
      await telaCelular.goto(`/?leitor_token=${encodeURIComponent(token)}`);

      await expect(page.getByText('Celular Conectado')).toBeVisible();
      await esperarCameraAberta(telaCelular);

      // O código lido no celular chega ao computador e confere a unidade no pedido aberto.
      await expect(page.getByText(/Progresso da Caixa:\s*[12]\s*de\s*2/)).toBeVisible();
      await expect(page.locator('div', { hasText: 'Último Código Bipado no Celular:' }).last()).toContainText(
        CODIGO_PRODUTO
      );
    } finally {
      await celular.close();
    }

    await page.getByRole('button', { name: /Parar de usar o celular/ }).click();
    await expect(page.getByAltText('QR Code de Pareamento do Celular')).toHaveCount(0);
  });
});
