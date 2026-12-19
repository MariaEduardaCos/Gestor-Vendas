import { expect, type Page } from '@playwright/test';

/**
 * Confere que a câmera abriu de verdade dentro da tela: existe um <video> recebendo
 * imagem de um MediaStream com a trilha de vídeo ligada.
 */
export async function esperarCameraAberta(page: Page) {
  const video = page.locator('video').first();
  await expect(video).toBeVisible();
  await expect
    .poll(
      () =>
        video.evaluate((el) => {
          const v = el as HTMLVideoElement;
          const stream = v.srcObject as MediaStream | null;
          const trilha = stream?.getVideoTracks()[0];
          return Boolean(trilha && trilha.readyState === 'live' && v.readyState >= 2 && v.videoWidth > 0);
        }),
      { message: 'a câmera devia estar mostrando imagem' }
    )
    .toBe(true);
}

export async function entrarComContaDemonstracao(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Entrar com a conta de demonstração' }).click();
  await expect(page.getByRole('button', { name: 'Entrar com a conta de demonstração' })).toBeHidden();
}

/** Abre "Conferir caixa" pela tela Hoje e escolhe o pedido indicado, se houver mais de um aberto. */
export async function abrirConferenciaDoPedido(page: Page, numeroPedido: string) {
  await page.getByRole('button', { name: 'Conferir caixa' }).first().click();
  await expect(page.getByRole('heading', { name: 'Conferir caixa da marca' })).toBeVisible();

  const seletorPedido = page.locator('select').filter({ hasText: numeroPedido });
  if (await seletorPedido.isVisible().catch(() => false)) {
    const opcao = seletorPedido.locator('option', { hasText: `(Ped: ${numeroPedido})` });
    await seletorPedido.selectOption((await opcao.getAttribute('value')) ?? '');
  }
  await expect(page.getByText(`Ped: #${numeroPedido}`, { exact: true })).toBeVisible();
}
