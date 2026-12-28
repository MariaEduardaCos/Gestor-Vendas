import { describe, expect, it } from 'vitest';
import { parsearTextoExtratoBoticario } from '../src/domain/extrato-boticario.js';

// Fixture fictícia no formato do extrato real anonimizado (issue #28).
const EXTRATO_FICTICIO = `
Extrato de Pedido
PEDIDO Nº DATA DO PEDIDO CICLO DO PEDIDO MOD. COMERCIAL DATA DO EXTRATO
123.456.789 10/11/2026 16/2026 Online 21/12/2026
ITENS ENTREGUES DO PEDIDO
CÓD. QTD. PRODUTO R$ TABELA R$ PRATICADO R$ REVENDA R$ A PAGAR R$ LUCRO OPERAÇÃO
55958 1 SIAGE CONDICIONADOR 74,99 74,99 74,99 59,99 15,00 Venda
CICA THERAPY 400ML
59516 5 REF LOC HID CPO 349,50 231,20 262,00 196,50 65,50 Venda
AMEI/NEG 350ml
58392 1 CJ DEM BOTI 60,90 0,00 0,00 0,00 0,00 Brinde
Revendedor
TOTAL 7 485,39 306,19 336,99 256,49 80,50
VALOR TOTAL DOS PRODUTOS 256,49
VALOR TOTAL DO PEDIDO (NF) 256,49
TOTAL A PAGAR (BOLETO) 256,49
LUCRO SUGERIDO 80,50
LUCRO SUGERIDO (%) 23,89%
PLANO DE PAGAMENTO DO PEDIDO
PARCELA DOCTO Nº VCTO. CRÉDITO VALOR ORIGINAL SALDO TOTAL
1 111.222.333 11/12/2026 128,24 128,24 0,00
2 111.222.334 11/01/2027 128,25 128,25 128,25
PRODUTOS PROMOCIONADOS
59516 5 REF LOC HID CPO AMEI/NEG 350ml PROMO Desconto de 12%
`;

describe('parsearTextoExtratoBoticario', () => {
  it('lê itens, custo real, brinde, ciclo, totais e parcelas', () => {
    const extrato = parsearTextoExtratoBoticario(EXTRATO_FICTICIO);
    expect(extrato.numero_pedido).toBe('123456789');
    expect(extrato.ciclo).toBe('16/2026');
    expect(extrato.data).toBe('2026-11-10');
    expect(extrato.itens).toHaveLength(3);
    expect(extrato.itens[0]).toMatchObject({
      codigo_revista: '55958',
      descricao: 'SIAGE CONDICIONADOR CICA THERAPY 400ML',
      custo_real_unitario_centavos: 5999,
      brinde: false
    });
    // 196,50 / 5 = 39,30 de custo real unitário
    expect(extrato.itens[1].custo_real_unitario_centavos).toBe(3930);
    expect(extrato.itens[2]).toMatchObject({ brinde: true, custo_real_unitario_centavos: 0 });
    expect(extrato.valor_total_centavos).toBe(25649);
    expect(extrato.lucro_sugerido_centavos).toBe(8050);
    expect(extrato.parcelas).toEqual([
      { numero: '001', vencimento: '2026-12-11', valor_centavos: 12824 },
      { numero: '002', vencimento: '2027-01-11', valor_centavos: 12825 }
    ]);
  });

  it('recusa texto que não é extrato', () => {
    expect(() => parsearTextoExtratoBoticario('documento qualquer sem estrutura')).toThrow();
  });
});
