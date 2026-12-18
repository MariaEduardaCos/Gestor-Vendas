import { test, expect } from '@playwright/test';
import { CODIGO_PRODUTO, NOME_PRODUTO, NUMERO_PEDIDO, prepararCaixaParaConferir } from './apoio/dados';
import { entrarComContaDemonstracao, esperarCameraAberta } from './apoio/camera';

/**
 * Conferência de caixa: a câmera abre no próprio aparelho em que a tela está aberta
 * (computador ou celular) e cada código lido dá baixa de 1 unidade no pedido.
 */
test.describe('Conferir caixa com a câmera', () => {
  test.beforeEach(async ({ request }) => {
    await prepararCaixaParaConferir(request);
  });

  test('abre a câmera, lê o código de barras e confere 1 unidade', async ({ page }) => {
    await entrarComContaDemonstracao(page);

    await page.getByRole('button', { name: 'Conferir caixa' }).first().click();
    await expect(page.getByRole('heading', { name: 'Conferir caixa da marca' })).toBeVisible();

    // Com mais de um pedido aberto, escolhe o deste teste.
    const seletorPedido = page.locator('select').filter({ hasText: NUMERO_PEDIDO });
    if (await seletorPedido.isVisible().catch(() => false)) {
      const opcao = seletorPedido.locator('option', { hasText: NUMERO_PEDIDO });
      await seletorPedido.selectOption(await opcao.getAttribute('value') ?? '');
    }
    await expect(page.getByText(`Ped: #${NUMERO_PEDIDO}`)).toBeVisible();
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
    await page.getByRole('button', { name: 'Conferir caixa' }).first().click();
    await page.getByRole('button', { name: /Abrir câmera para bipar a caixa/ }).click();
    await esperarCameraAberta(page);

    await page.getByRole('button', { name: /Ocultar Câmera/ }).click();
    await expect(page.locator('video')).toHaveCount(0);
  });
});
