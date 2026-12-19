import { describe, it, expect } from 'vitest';
import {
  podeExecutar,
  entraNosTotais,
  validarMotivo,
  ultimoDiaSemEncargos,
  situacaoVencimento,
  procurarRepetido,
  registrarPagamento,
  validarDataPagamento,
  validarSubstituicao,
  acharLinhaNoTexto,
  estimarCobertura,
  type BoletoComparavel
} from '../src/domain/boleto-regras.js';

const HOJE = '2026-12-18'; // sexta-feira
const LINHA_ITAU = '34191.79001 01043.510047 91020.150008 5 91230000026000';

describe('estados do boleto', () => {
  it('só aberto e pago entram nos totais', () => {
    expect(entraNosTotais('ABERTO')).toBe(true);
    expect(entraNosTotais('PAGO')).toBe(true);
    expect(entraNosTotais('CANCELADO')).toBe(false);
    expect(entraNosTotais('SUBSTITUIDO')).toBe(false);
  });

  it('boleto aberto pode ser pago, cancelado, substituído, editado ou excluído', () => {
    for (const acao of ['PAGAR', 'CANCELAR', 'SUBSTITUIR', 'EDITAR', 'EXCLUIR'] as const) {
      expect(podeExecutar('ABERTO', acao).ok).toBe(true);
    }
    expect(podeExecutar('ABERTO', 'REABRIR').ok).toBe(false);
  });

  it('boleto pago só pode ser reaberto; não edita nem exclui', () => {
    expect(podeExecutar('PAGO', 'REABRIR').ok).toBe(true);
    expect(podeExecutar('PAGO', 'EDITAR')).toEqual({ ok: false, motivo: expect.stringContaining('reabra') });
    expect(podeExecutar('PAGO', 'EXCLUIR').ok).toBe(false);
  });

  it('cancelado e substituído ficam só no histórico', () => {
    expect(podeExecutar('CANCELADO', 'PAGAR').ok).toBe(false);
    expect(podeExecutar('SUBSTITUIDO', 'REABRIR').ok).toBe(false);
  });

  it('motivo precisa ter de 5 a 300 letras', () => {
    expect(validarMotivo('erro').ok).toBe(false);
    expect(validarMotivo('   ').ok).toBe(false);
    expect(validarMotivo('Marquei o boleto errado').ok).toBe(true);
  });
});

describe('vencimento', () => {
  it('sábado e domingo passam para segunda', () => {
    expect(ultimoDiaSemEncargos('2026-12-19')).toBe('2026-12-21');
    expect(ultimoDiaSemEncargos('2026-12-20')).toBe('2026-12-21');
    expect(ultimoDiaSemEncargos('2026-12-18')).toBe('2026-12-18');
  });

  it('vence hoje não é vencido', () => {
    expect(situacaoVencimento('2026-12-18', HOJE)).toEqual({ situacao: 'VENCE_HOJE' });
  });

  it('conta os dias até vencer e os dias de atraso', () => {
    expect(situacaoVencimento('2026-12-23', HOJE)).toEqual({ situacao: 'EM_DIA', diasParaVencer: 5 });
    expect(situacaoVencimento('2026-12-15', HOJE)).toEqual({ situacao: 'VENCIDO', diasDeAtraso: 3 });
  });

  it('boleto de sábado ainda não está vencido no domingo', () => {
    expect(situacaoVencimento('2026-12-19', '2026-12-20')).toEqual({ situacao: 'EM_DIA', diasParaVencer: 1 });
    expect(situacaoVencimento('2026-12-19', '2026-12-22')).toEqual({ situacao: 'VENCIDO', diasDeAtraso: 1 });
  });
});

describe('boleto repetido', () => {
  const base: BoletoComparavel = {
    id: 'b1',
    status: 'ABERTO',
    linha_digitavel: LINHA_ITAU.replace(/\D/g, ''),
    marca_id: 'natura',
    valor_centavos: 26000,
    vencimento: '2026-12-28'
  };

  it('mesma linha digitável, mesmo com pontuação, é bloqueio', () => {
    expect(procurarRepetido({ ...base, linha_digitavel: LINHA_ITAU }, [base])).toEqual({ tipo: 'MESMA_LINHA', existenteId: 'b1' });
  });

  it('sem linha, mesma marca, valor e vencimento é aviso', () => {
    const semLinha = { ...base, linha_digitavel: null };
    expect(procurarRepetido(semLinha, [semLinha])).toEqual({ tipo: 'PARECIDO', existenteId: 'b1' });
  });

  it('outra marca ou outro valor não é repetido', () => {
    const semLinha = { ...base, linha_digitavel: null };
    expect(procurarRepetido({ ...semLinha, marca_id: 'boticario' }, [semLinha])).toEqual({ tipo: 'NENHUM' });
    expect(procurarRepetido({ ...semLinha, valor_centavos: 26001 }, [semLinha])).toEqual({ tipo: 'NENHUM' });
  });

  it('boleto cancelado ou substituído não conta como repetido', () => {
    expect(procurarRepetido(base, [{ ...base, status: 'SUBSTITUIDO' }])).toEqual({ tipo: 'NENHUM' });
  });
});

describe('pagamento', () => {
  it('valor igual não pede motivo', () => {
    expect(registrarPagamento(26000, undefined, undefined)).toEqual({
      ok: true,
      pagamento: { valor_pago_centavos: 26000, encargos_centavos: 0, desconto_centavos: 0, motivo_diferenca: null }
    });
  });

  it('pagou a mais por juros e multa: a diferença vira encargo', () => {
    const r = registrarPagamento(26000, 26780, 'JUROS_MULTA');
    expect(r.ok && r.pagamento.encargos_centavos).toBe(780);
  });

  it('pagou a mais sem motivo é recusado', () => {
    expect(registrarPagamento(26000, 26780, null).ok).toBe(false);
  });

  it('pagou menos sem desconto aponta para Substituir', () => {
    const r = registrarPagamento(26000, 13000, null);
    expect(r).toEqual({ ok: false, motivo: expect.stringContaining('Substituir') });
  });

  it('desconto da marca fica registrado', () => {
    const r = registrarPagamento(26000, 25000, 'DESCONTO');
    expect(r.ok && r.pagamento.desconto_centavos).toBe(1000);
  });

  it('data do pagamento pode ser passada, não futura', () => {
    expect(validarDataPagamento('2026-12-10', HOJE)).toEqual({ ok: true, data: '2026-12-10' });
    expect(validarDataPagamento(undefined, HOJE)).toEqual({ ok: true, data: HOJE });
    expect(validarDataPagamento('2026-12-19', HOJE).ok).toBe(false);
  });
});

describe('substituição', () => {
  it('segunda via tem um boleto novo', () => {
    expect(validarSubstituicao('SEGUNDA_VIA', [{ valor_centavos: 26000, vencimento: '2026-12-28' }]).ok).toBe(true);
    expect(
      validarSubstituicao('SEGUNDA_VIA', [
        { valor_centavos: 13000, vencimento: '2026-12-28' },
        { valor_centavos: 13000, vencimento: '2027-01-28' }
      ]).ok
    ).toBe(false);
  });

  it('renegociação aceita vários boletos novos', () => {
    expect(
      validarSubstituicao('RENEGOCIACAO', [
        { valor_centavos: 13500, vencimento: '2026-12-28' },
        { valor_centavos: 13500, vencimento: '2027-01-28' }
      ]).ok
    ).toBe(true);
    expect(validarSubstituicao('RENEGOCIACAO', []).ok).toBe(false);
  });
});

describe('PDF do boleto', () => {
  it('acha a linha digitável no meio do texto do PDF', () => {
    const texto = `Natura Cosméticos S/A  Vencimento 28/12/2026  Pedido 123456\nLinha: ${LINHA_ITAU}\nValor R$ 260,00`;
    expect(acharLinhaNoTexto(texto, HOJE)).toBe(LINHA_ITAU.replace(/\D/g, ''));
  });

  it('texto sem linha válida devolve null', () => {
    expect(acharLinhaNoTexto('Pedido 123456 CNPJ 71.673.990/0001-77', HOJE)).toBeNull();
    expect(acharLinhaNoTexto(LINHA_ITAU.replace('5 9123', '6 9123'), HOJE)).toBeNull();
  });
});

describe('cobertura do pedido (estimativa)', () => {
  it('conta paga pela metade cobre metade dos itens do pedido', () => {
    const r = estimarCobertura([{ conta_id: 'c1', valor_centavos: 10000 }], [{ id: 'c1', valor_total: 10000, total_pago: 5000 }]);
    expect(r).toEqual({ vendido_centavos: 10000, recebido_estimado_centavos: 5000 });
  });

  it('conta com itens de dois pedidos entra em cada um pela sua parte', () => {
    const contas = [{ id: 'c1', valor_total: 20000, total_pago: 10000 }];
    const pedidoA = estimarCobertura([{ conta_id: 'c1', valor_centavos: 15000 }], contas);
    const pedidoB = estimarCobertura([{ conta_id: 'c1', valor_centavos: 5000 }], contas);
    expect(pedidoA.recebido_estimado_centavos + pedidoB.recebido_estimado_centavos).toBe(10000);
    expect(pedidoA.recebido_estimado_centavos).toBe(7500);
  });

  it('pago a mais na conta não passa do valor dos itens', () => {
    const r = estimarCobertura([{ conta_id: 'c1', valor_centavos: 4000 }], [{ id: 'c1', valor_total: 4000, total_pago: 6000 }]);
    expect(r.recebido_estimado_centavos).toBe(4000);
  });
});
