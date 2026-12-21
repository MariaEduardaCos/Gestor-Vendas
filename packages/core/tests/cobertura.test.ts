import { describe, it, expect } from 'vitest';
import { calcularCobertura, fimDaJanela, sugerirCaixa, type BoletoCobertura, type ContaCobertura } from '../src/domain/cobertura.js';

const boleto = (parcial: Partial<BoletoCobertura>): BoletoCobertura => ({
  id: 'b1',
  descricao: 'Pedido da marca',
  marca_nome: 'Natura',
  valor_centavos: 64000,
  vencimento: '2026-12-23',
  status: 'ABERTO',
  manual: false,
  ...parcial
});

const conta = (parcial: Partial<ContaCobertura>): ContaCobertura => ({
  id: 'c1',
  cliente_nome: 'Cliente',
  cliente_telefone: null,
  valor_total: 41000,
  total_pago: 0,
  vencimentos: ['2026-12-22'],
  ...parcial
});

// 2026-12-21 é segunda-feira.
const HOJE = '2026-12-21';

describe('cobertura (issue #9)', () => {
  it('cenário de aceitação: caixa 230 + a receber 410 cobre boleto de 640, sobra 0', () => {
    const r = calcularCobertura({
      hoje: HOJE,
      janela: 7,
      caixa_centavos: 23000,
      boletos: [boleto({})],
      contas: [conta({})]
    });
    expect(r.cobre).toBe(true);
    expect(r.sobra_centavos).toBe(0);
    expect(r.falta_centavos).toBe(0);
    expect(r.total_a_pagar_centavos).toBe(64000);
    expect(r.total_a_receber_previsto_centavos).toBe(41000);
  });

  it('semana seguinte: a receber 180, boleto 400, caixa 0 — faltam 220', () => {
    const r = calcularCobertura({
      hoje: '2026-12-28',
      janela: 7,
      caixa_centavos: 0,
      boletos: [boleto({ valor_centavos: 40000, vencimento: '2026-12-30' })],
      contas: [conta({ valor_total: 18000, vencimentos: ['2026-12-29'] })]
    });
    expect(r.cobre).toBe(false);
    expect(r.falta_centavos).toBe(22000);
    expect(r.proximo_boleto?.valor_centavos).toBe(40000);
  });

  it('boleto vencido de 185 entra na conta por padrão e aparece separado no topo', () => {
    const r = calcularCobertura({
      hoje: HOJE,
      janela: 7,
      caixa_centavos: 23000,
      boletos: [boleto({}), boleto({ id: 'b2', marca_nome: 'Eudora', valor_centavos: 18500, vencimento: '2026-12-15' })],
      contas: [conta({})]
    });
    expect(r.boletos_vencidos).toHaveLength(1);
    expect(r.boletos_vencidos[0].vencido).toBe(true);
    expect(r.cobre).toBe(false);
    expect(r.falta_centavos).toBe(18500);
  });

  it('simulação sem vencidos volta a sobrar 0, mas o vencido continua listado', () => {
    const r = calcularCobertura({
      hoje: HOJE,
      janela: 7,
      caixa_centavos: 23000,
      incluir_vencidos: false,
      boletos: [boleto({}), boleto({ id: 'b2', valor_centavos: 18500, vencimento: '2026-12-15' })],
      contas: [conta({})]
    });
    expect(r.cobre).toBe(true);
    expect(r.sobra_centavos).toBe(0);
    expect(r.boletos_vencidos).toHaveLength(1);
    expect(r.total_vencido_centavos).toBe(18500);
  });

  it('conta de cliente vencida sem pagamento não entra no previsto e vai para cobrança', () => {
    const r = calcularCobertura({
      hoje: HOJE,
      janela: 7,
      caixa_centavos: 0,
      boletos: [],
      contas: [conta({ valor_total: 15000, vencimentos: ['2026-12-10'] })]
    });
    expect(r.total_a_receber_previsto_centavos).toBe(0);
    expect(r.contas_vencidas).toHaveLength(1);
    expect(r.total_vencido_clientes_centavos).toBe(15000);
  });

  it('fatura manual entra no a pagar igual a boleto', () => {
    const r = calcularCobertura({
      hoje: HOJE,
      janela: 7,
      caixa_centavos: 0,
      boletos: [boleto({ manual: true, valor_centavos: 10000, vencimento: '2026-12-24' })],
      contas: []
    });
    expect(r.total_a_pagar_centavos).toBe(10000);
    expect(r.falta_centavos).toBe(10000);
  });

  it('boleto pago/cancelado/substituído e boleto fora da janela não entram', () => {
    const r = calcularCobertura({
      hoje: HOJE,
      janela: 7,
      caixa_centavos: 0,
      boletos: [
        boleto({ id: 'p', status: 'PAGO' }),
        boleto({ id: 'c', status: 'CANCELADO' }),
        boleto({ id: 's', status: 'SUBSTITUIDO' }),
        boleto({ id: 'f', vencimento: '2027-01-20' })
      ],
      contas: []
    });
    expect(r.total_a_pagar_centavos).toBe(0);
    expect(r.boletos_na_janela).toHaveLength(0);
  });

  it('parcela parcialmente paga entra só pelo saldo; conta sem data fica separada', () => {
    const r = calcularCobertura({
      hoje: HOJE,
      janela: 14,
      caixa_centavos: 0,
      boletos: [],
      contas: [
        conta({ id: 'c1', valor_total: 20000, total_pago: 5000, vencimentos: ['2026-12-22', '2027-01-22'] }),
        conta({ id: 'c2', valor_total: 9000, vencimentos: [] })
      ]
    });
    // Parcelas de 10000: a primeira com 5000 pagos entra por 5000; a segunda está fora da janela.
    expect(r.total_a_receber_previsto_centavos).toBe(5000);
    expect(r.total_sem_data_centavos).toBe(9000);
  });

  it('janela do mês vai até o fim do mês corrente', () => {
    expect(fimDaJanela(HOJE, 'MES')).toBe('2026-12-31');
    expect(fimDaJanela(HOJE, 7)).toBe('2026-12-27');
    expect(fimDaJanela(HOJE, 14)).toBe('2027-01-03');
  });
});

describe('sugestão de caixa inicial (feedback 21/12/2026)', () => {
  it('recebido líquido 866,71 menos boletos pagos 565,00 sugere 301,71', () => {
    const s = sugerirCaixa({ recebido_liquido_centavos: 86671, boletos_pagos_centavos: 56500 });
    expect(s).toMatchObject({ valor_centavos: 30171, diferenca_centavos: 30171, negativa: false });
  });

  it('devolução em dinheiro também sai da sugestão', () => {
    const s = sugerirCaixa({ recebido_liquido_centavos: 86671, boletos_pagos_centavos: 56500, devolvido_centavos: 1000 });
    expect(s.valor_centavos).toBe(29171);
  });

  it('pagou mais do que recebeu: sugere 0 e marca negativa, sem esconder a diferença', () => {
    const s = sugerirCaixa({ recebido_liquido_centavos: 10000, boletos_pagos_centavos: 25000 });
    expect(s).toMatchObject({ valor_centavos: 0, diferenca_centavos: -15000, negativa: true });
  });

  it('sem nenhum registro sugere 0 (não inventa caixa) e entradas inválidas viram 0', () => {
    expect(sugerirCaixa({ recebido_liquido_centavos: 0, boletos_pagos_centavos: 0 }).valor_centavos).toBe(0);
    expect(sugerirCaixa({ recebido_liquido_centavos: -500, boletos_pagos_centavos: Number.NaN }).valor_centavos).toBe(0);
  });
});
