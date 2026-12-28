import { test, expect } from '@playwright/test';
import { entrarComContaDemonstracao } from './apoio/camera';

const XML_NFE_E2E = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">
  <NFe>
    <infNFe Id="NFe35261200111222000199550010000777771123456789" versao="4.00">
      <ide>
        <nNF>77777</nNF>
        <serie>1</serie>
        <dhEmi>2026-12-27T10:00:00-03:00</dhEmi>
      </ide>
      <emit>
        <CNPJ>71673990000177</CNPJ>
        <xNome>NATURA COSMETICOS S/A</xNome>
        <xFant>NATURA</xFant>
      </emit>
      <det nItem="1">
        <prod>
          <cProd>55958</cProd>
          <cEAN>7899563201142</cEAN>
          <xProd>HIDRATANTE E2E TESTE 400ML</xProd>
          <qCom>2.0000</qCom>
          <vUnCom>35.00</vUnCom>
          <vProd>70.00</vProd>
        </prod>
      </det>
      <total>
        <ICMSTot>
          <vProd>70.00</vProd>
          <vFrete>10.00</vFrete>
          <vDesc>0.00</vDesc>
          <vOutro>0.00</vOutro>
          <vNF>80.00</vNF>
        </ICMSTot>
      </total>
    </infNFe>
  </NFe>
</nfeProc>`;

/**
 * Testes E2E de QA (Desktop + Issue #21 NF-e + Ficha da Cliente):
 * - Busca rápida Ctrl+K (abre e fecha com Escape)
 * - Importação de NF-e XML -> revisão -> confirmação -> conferência pré-preenchida
 * - Verificação de heading h1 e ausência de overflow horizontal
 */
test.describe('Fluxos Desktop — Busca rápida e Importação NF-e', () => {
  test('abre e fecha a busca rápida (Ctrl+K) e valida h1 sem overflow', async ({ page }) => {
    await entrarComContaDemonstracao(page);
    await expect(page.locator('h1').first()).toBeVisible();

    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog', { name: 'Busca rápida' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Busca rápida' })).toHaveCount(0);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
  });

  test('importa XML de NF-e em /pedidos/importar-nfe e abre a conferência pré-preenchida', async ({ page }) => {
    await entrarComContaDemonstracao(page);
    await page.goto('/pedidos/importar-nfe');
    await expect(page.getByRole('heading', { level: 1, name: /Importar NF-e/ })).toBeVisible();

    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: 'nfe-teste-77777.xml',
      mimeType: 'application/xml',
      buffer: Buffer.from(XML_NFE_E2E, 'utf-8')
    });

    await expect(page.getByText(/HIDRATANTE E2E TESTE 400ML/)).toBeVisible();
    await expect(page.getByText(/EAN 7899563201142/)).toBeVisible();

    await page.getByRole('button', { name: /Confirmar e abrir conferência/ }).click();
    await expect(page).toHaveURL(/\/pedidos\/.+\/conferencia/);
    await expect(page.getByRole('heading', { name: 'Conferir caixa da marca' })).toBeVisible();
    await expect(page.getByText(/HIDRATANTE E2E TESTE 400ML/)).toBeVisible();
  });
});
