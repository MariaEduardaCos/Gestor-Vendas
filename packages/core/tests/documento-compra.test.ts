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
  it('código não numérico não vira código de revista e custo zero na NF-e não é brinde (estima/avisa)', () => {
    const doc = documentoCompraDeNotaFiscal(nota, 'DANFE_PDF');
    expect(doc.origem).toBe('DANFE_PDF');
    expect(doc.itens[1].codigo_revista).toBeNull();
    expect(doc.itens[1].brinde).toBe(false);
  });
});

// Issues #40 (importação única) e #44 (nome abreviado do extrato).
import {
  detectarTipoDocumentoCompra,
  escolherReferenciaCatalogo,
  limparNomeAbreviadoDocumento
} from '../src/domain/documento-compra.js';

describe('detectarTipoDocumentoCompra (#40)', () => {
  it('detecta NF-e pelo XML', () => {
    expect(
      detectarTipoDocumentoCompra({ xml: '<nfeProc><NFe><infNFe Id="NFe123"></infNFe></NFe></nfeProc>' })
    ).toBe('NFE_XML');
  });

  it('detecta extrato de pedido pelo texto do PDF', () => {
    expect(
      detectarTipoDocumentoCompra({ textoPdf: 'Extrato de Pedido\nPEDIDO Nº 123.456\nITENS ENTREGUES DO PEDIDO' })
    ).toBe('EXTRATO_BOTICARIO');
  });

  it('detecta DANFE pelo texto do PDF (chave de 44 dígitos)', () => {
    const chave = Array.from({ length: 11 }, () => '1234').join(' ');
    expect(detectarTipoDocumentoCompra({ textoPdf: `DANFE\nCHAVE DE ACESSO\n${chave}` })).toBe('DANFE_PDF');
  });

  it('não reconhece arquivo estranho', () => {
    expect(detectarTipoDocumentoCompra({ textoPdf: 'boleto qualquer sem estrutura' })).toBeNull();
    expect(detectarTipoDocumentoCompra({ xml: '<outro/>' })).toBeNull();
    expect(detectarTipoDocumentoCompra({})).toBeNull();
  });
});

describe('limparNomeAbreviadoDocumento (#44)', () => {
  it('limpa o nome abreviado do extrato sem inventar expansão', () => {
    expect(limparNomeAbreviadoDocumento('CJ SCH INSTANC CR DES H CP PNK/PIT 3x7ml')).toBe(
      'Cj Sch Instanc Cr Des H Cp Pnk/Pit 3x7ml'
    );
    expect(limparNomeAbreviadoDocumento('  SIAGE   CONDICIONADOR  CICA THERAPY 400ML ')).toBe(
      'Siage Condicionador Cica Therapy 400ml'
    );
  });
});

describe('escolherReferenciaCatalogo (#44)', () => {
  const base = { nome: 'Nome Completo', variante: '75ml', origem: 'OFICIAL', ciclo: '16/2026' };

  it('prefere a marca sugerida e o ciclo do extrato', () => {
    const escolhida = escolherReferenciaCatalogo(
      [
        { ...base, id: 'eudora', marca_chave: 'eudora', nome: 'Outro Nome' },
        { ...base, id: 'boti', marca_chave: 'o boticario' }
      ],
      { marcaChavePreferida: 'o boticario', ciclo: '16/2026' }
    );
    expect(escolhida?.id).toBe('boti');
  });

  it('#47: referência gravada "o.u.i paris" casa com a marca preferida "O.U.i" (e vice-versa)', () => {
    const candidatas = [
      { ...base, id: 'eudora', marca_chave: 'eudora', nome: 'Outro Nome' },
      { ...base, id: 'oui', marca_chave: 'o.u.i paris' }
    ];
    expect(escolherReferenciaCatalogo(candidatas, { marcaChavePreferida: 'o.u.i', ciclo: null })?.id).toBe('oui');
    expect(
      escolherReferenciaCatalogo(
        candidatas.map((c) => (c.id === 'oui' ? { ...c, marca_chave: 'o.u.i' } : c)),
        { marcaChavePreferida: 'o.u.i paris', ciclo: null }
      )?.id
    ).toBe('oui');
  });

  it('sem preferência, nomes diferentes para o mesmo código são ambíguos (não casa)', () => {
    const escolhida = escolherReferenciaCatalogo(
      [
        { ...base, id: 'a', marca_chave: 'eudora', nome: 'Produto A' },
        { ...base, id: 'b', marca_chave: 'o boticario', nome: 'Produto B' }
      ],
      { marcaChavePreferida: null, ciclo: null }
    );
    expect(escolhida).toBeNull();
  });

  it('mesmo nome em marcas do grupo casa normalmente', () => {
    const escolhida = escolherReferenciaCatalogo(
      [
        { ...base, id: 'a', marca_chave: 'eudora' },
        { ...base, id: 'b', marca_chave: 'o boticario' }
      ],
      { marcaChavePreferida: null, ciclo: null }
    );
    expect(escolhida).not.toBeNull();
  });
});
