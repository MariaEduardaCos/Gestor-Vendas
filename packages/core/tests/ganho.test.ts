import { describe, it, expect } from 'vitest';
import { calcularGanhoConta, resumirGanho, type ItemGanho } from '../src/domain/ganho.js';

const item = (parcial: Partial<ItemGanho>): ItemGanho => ({
  quantidade: 1,
  preco_unitario_centavos: 20000,
  custo_unitario_centavos: 13000,
  origem_custo: 'INFORMADO_MANUAL',
  status_entrega: 'ENTREGUE',
  ...parcial
});

describe('ganho realizado (issue #10)', () => {
  it('venda 200, custo 130, metade paga: ganho realizado 35 e preso 35', () => {
    const g = calcularGanhoConta({ valor_total: 20000, total_pago: 10000, itens: [item({})] });
    expect(g).toMatchObject({
      calculado: true,
      estimativa: false,
      ganho_total_centavos: 7000,
      ganho_realizado_centavos: 3500,
      ganho_preso_centavos: 3500
    });
  });

  it('cliente paga o resto: ganho realizado total 70', () => {
    const g = calcularGanhoConta({ valor_total: 20000, total_pago: 20000, itens: [item({})] });
    expect(g).toMatchObject({ calculado: true, ganho_realizado_centavos: 7000, ganho_preso_centavos: 0 });
  });

  it('sem custo conhecido: ganho não calculado, sem inventar margem', () => {
    const g = calcularGanhoConta({
      valor_total: 20000,
      total_pago: 10000,
      itens: [item({ custo_unitario_centavos: null, origem_custo: 'DESCONHECIDO' })]
    });
    expect(g).toMatchObject({ calculado: false, valor_sem_custo_centavos: 20000 });
  });

  it('custo estimado por percentual: calculado, marcado como estimativa', () => {
    const g = calcularGanhoConta({
      valor_total: 20000,
      total_pago: 20000,
      itens: [item({ origem_custo: 'ESTIMADO_PERCENTUAL' })]
    });
    expect(g).toMatchObject({ calculado: true, estimativa: true, ganho_realizado_centavos: 7000 });
  });

  it('desconto de 20: preço final 180, custo 130, recebido 90 — realizado 25', () => {
    const g = calcularGanhoConta({ valor_total: 18000, total_pago: 9000, itens: [item({})] });
    expect(g).toMatchObject({ calculado: true, ganho_total_centavos: 5000, ganho_realizado_centavos: 2500 });
  });

  it('item cancelado sai da conta; estorno (total_pago menor) recalcula sem duplicar', () => {
    const g = calcularGanhoConta({
      valor_total: 20000,
      total_pago: 5000,
      itens: [item({}), item({ status_entrega: 'CANCELADO', preco_unitario_centavos: 99900, custo_unitario_centavos: 1 })]
    });
    expect(g).toMatchObject({ calculado: true, ganho_total_centavos: 7000, ganho_realizado_centavos: 1750 });
  });

  it('resumo do período separa calculado, estimado e sem custo', () => {
    const r = resumirGanho([
      { valor_total: 20000, total_pago: 10000, itens: [item({})] },
      { valor_total: 20000, total_pago: 20000, itens: [item({ origem_custo: 'ESTIMADO_PERCENTUAL' })] },
      { valor_total: 5000, total_pago: 5000, itens: [item({ preco_unitario_centavos: 5000, custo_unitario_centavos: null, origem_custo: 'DESCONHECIDO' })] }
    ]);
    expect(r).toMatchObject({
      // Decomposição: recebido calculado 300 = custo realizado 195 + ganho 105
      recebido_calculado_centavos: 30000,
      custo_realizado_centavos: 19500,
      custo_realizado_estimado_centavos: 13000,
      origens_custo: expect.arrayContaining(['INFORMADO_MANUAL', 'ESTIMADO_PERCENTUAL']),
      vendido_centavos: 45000,
      recebido_centavos: 35000,
      a_receber_centavos: 10000,
      ganho_realizado_centavos: 10500,
      ganho_preso_centavos: 3500,
      ganho_realizado_estimado_centavos: 7000,
      contas_calculadas: 2,
      contas_sem_custo: 1,
      valor_sem_custo_centavos: 5000
    });
  });
});

describe('decomposição do recebido (feedback 21/12/2026: "recebi mais de 800, ganho só 200 e poucos")', () => {
  it('recebido 870,06 com custo estimado 609,03: ganho 261,03 e a soma fecha', () => {
    const g = calcularGanhoConta({
      valor_total: 87006,
      total_pago: 87006,
      itens: [item({ preco_unitario_centavos: 87006, custo_unitario_centavos: 60903, origem_custo: 'ESTIMADO_PERCENTUAL' })]
    });
    expect(g).toMatchObject({
      calculado: true,
      estimativa: true,
      recebido_centavos: 87006,
      custo_realizado_centavos: 60903,
      ganho_realizado_centavos: 26103,
      origens_custo: ['ESTIMADO_PERCENTUAL']
    });
    if (g.calculado) expect(g.custo_realizado_centavos + g.ganho_realizado_centavos).toBe(g.recebido_centavos);
  });

  it('pagamento parcial: custo realizado acompanha a fração recebida e a soma fecha', () => {
    const g = calcularGanhoConta({ valor_total: 20000, total_pago: 5000, itens: [item({})] });
    expect(g).toMatchObject({ calculado: true, custo_realizado_centavos: 3250, ganho_realizado_centavos: 1750, origens_custo: ['INFORMADO_MANUAL'] });
  });
});
