import { describe, expect, it } from 'vitest';
import { documentoCompraDeNotaFiscal } from '../src/domain/documento-compra.js';
import type { NotaFiscalParseada } from '../src/domain/nfe.js';

const nota: NotaFiscalParseada = {
  chave_acesso: '35261200111222000199550010000482101123456789',
  numero: '48210', serie: '1', data_emissao: '2026-12-20',
  emitente_nome: 'MARCA TESTE LTDA', emitente_fantasia: null, emitente_cnpj: null,
  total_produtos_centavos: 7000, frete_centavos: 0, desconto_centavos: 0,
  outras_despesas_centavos: 0, valor_total_nota_centavos: 7000,
  itens: [
    { numero_item: 1, codigo_produto: '55958', ean: '7899563201142', descricao: 'HIDRATANTE TESTE', quantidade: 2, valor_unitario_centavos: 3500, valor_total_centavos: 7000, desconto_centavos: 0, frete_rateado_centavos: 0, custo_real_unitario_centavos: 3500 },
    { numero_item: 2, codigo_produto: 'SKU-9', ean: null, descricao: 'AMOSTRA TESTE', quantidade: 1, valor_unitario_centavos: 0, valor_total_centavos: 0, desconto_centavos: 0, frete_rateado_centavos: 0, custo_real_unitario_centavos: 0 }
  ],
  duplicatas: [{ numero: '001', vencimento: '2027-01-20', valor_centavos: 7000 }]
};

describe('documentoCompraDeNotaFiscal', () => {
  it('normaliza sem alterar custo real, parcelas e identificador', () => {
    const doc = documentoCompraDeNotaFiscal(nota, 'NFE_XML');
    expect(doc.identificador).toBe(nota.chave_acesso);
    expect(doc.itens[0]).toMatchObject({ codigo_revista: '55958', codigo_barras: '7899563201142', custo_real_unitario_centavos: 3500, brinde: false });
    expect(doc.parcelas).toEqual([{ numero: '001', vencimento: '2027-01-20', valor_centavos: 7000 }]);
    expect(doc.valor_total_centavos).toBe(7000);
  });
  it('código não numérico não vira código de revista e custo zero é brinde', () => {
    const doc = documentoCompraDeNotaFiscal(nota, 'DANFE_PDF');
    expect(doc.origem).toBe('DANFE_PDF');
    expect(doc.itens[1].codigo_revista).toBeNull();
    expect(doc.itens[1].brinde).toBe(true);
  });
});
