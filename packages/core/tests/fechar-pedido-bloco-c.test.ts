import { describe, expect, it } from 'vitest';
import {
  Marca,
  calcularResumoComercialPedido,
  compraPodeEditarItens,
  compraPodeSerCancelada
} from '../src/index.js';

describe('Fechar pedido com a marca — Bloco C (Issue #16)', () => {
  it('calcula custo, receita, margem estimada e progresso do pedido mínimo da marca', () => {
    const resumo = calcularResumoComercialPedido(
      [
        { quantidade: 2, custoUnitarioCentavos: 7000, precoVendaCentavos: 10000 },
        { quantidade: 1, custoUnitarioCentavos: 6000, precoVendaCentavos: 10000 }
      ],
      25000
    );

    expect(resumo).toEqual({
      quantidadeTotal: 3,
      custoTotalCentavos: 20000,
      temCustoParcial: false,
      receitaPrevistaCentavos: 30000,
      margemEstimadaCentavos: 10000,
      margemPercentual: 33.3,
      pedidoMinimoCentavos: 25000,
      faltaParaMinimoCentavos: 5000,
      atingiuMinimo: false,
      progressoMinimoPercentual: 80
    });
  });

  it('marca mínimo como atingido e limita progresso em 100%', () => {
    const resumo = calcularResumoComercialPedido(
      [{ quantidade: 5, custoUnitarioCentavos: 7000, precoVendaCentavos: 10000 }],
      25000
    );

    expect(resumo.atingiuMinimo).toBe(true);
    expect(resumo.faltaParaMinimoCentavos).toBe(0);
    expect(resumo.progressoMinimoPercentual).toBe(100);
    expect(resumo.margemPercentual).toBe(30);
  });

  it('sinaliza custos parciais quando algum item não tem custo definido', () => {
    const resumo = calcularResumoComercialPedido(
      [
        { quantidade: 1, custoUnitarioCentavos: 7000, precoVendaCentavos: 10000 },
        { quantidade: 1, custoUnitarioCentavos: null, precoVendaCentavos: 8000 }
      ],
      null
    );

    expect(resumo.temCustoParcial).toBe(true);
    expect(resumo.margemPercentual).toBeNull();
    expect(resumo.pedidoMinimoCentavos).toBeNull();
    expect(resumo.atingiuMinimo).toBe(true);
  });

  it('só permite editar itens ou cancelar pedido antes de qualquer conferência ou falta', () => {
    const aberto = {
      status: 'PEDIDO_REGISTRADO',
      itens: [{ quantidade_recebida: 0, quantidade_cancelada_falta: 0 }]
    };
    expect(compraPodeEditarItens(aberto)).toBe(true);
    expect(compraPodeSerCancelada(aberto)).toBe(true);

    const parcial = {
      status: 'PEDIDO_REGISTRADO',
      itens: [{ quantidade_recebida: 1, quantidade_cancelada_falta: 0 }]
    };
    expect(compraPodeEditarItens(parcial)).toBe(false);
    expect(compraPodeSerCancelada(parcial)).toBe(false);

    const comFalta = {
      status: 'PEDIDO_REGISTRADO',
      itens: [{ quantidade_recebida: 0, quantidade_cancelada_falta: 1 }]
    };
    expect(compraPodeEditarItens(comFalta)).toBe(false);
    expect(compraPodeSerCancelada(comFalta)).toBe(false);

    expect(compraPodeSerCancelada({ status: 'CONFERIDA', itens: [] })).toBe(false);
    expect(compraPodeSerCancelada({ status: 'CANCELADA', itens: [] })).toBe(false);
  });

  it('valida pedidoMinimoCentavos na entidade Marca', () => {
    const m = new Marca({ operacaoId: 'op-1', nome: 'Eudora', percentualPadrao: 30, pedidoMinimoCentavos: 25000 });
    expect(m.pedidoMinimoCentavos).toBe(25000);

    m.atualizar({ pedidoMinimoCentavos: 30000 });
    expect(m.pedidoMinimoCentavos).toBe(30000);

    m.atualizar({ pedidoMinimoCentavos: null });
    expect(m.pedidoMinimoCentavos).toBeNull();

    expect(() => new Marca({ operacaoId: 'op-1', nome: 'Eudora', pedidoMinimoCentavos: -100 })).toThrow();
    expect(() => m.atualizar({ pedidoMinimoCentavos: 12.5 })).toThrow();
  });
});
