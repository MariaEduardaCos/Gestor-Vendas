import { describe, it, expect } from 'vitest';
import type { ItemFilaCobranca, ResumoCobranca } from '@consultorasync/core';
import {
  MODELOS_RESERVA,
  categoriaCobrancaConta,
  categoriaFilaCobranca,
  ordenarParaTela,
  valoresCobrancaConta,
  valoresFilaCobranca,
  valoresItens
} from '../src/app/mensagens/modelos';

const cobrancaAtrasada: ResumoCobranca = {
  situacao: 'ATRASADA',
  saldo_centavos: 9000,
  valor_vencido_centavos: 3000,
  dias_atraso: 5,
  proximo_vencimento: '2027-01-10',
  parcelas: [
    { numero: 1, vencimento: '2026-12-10', valor_centavos: 3000, pago_centavos: 0, situacao: 'VENCIDA' },
    { numero: 2, vencimento: '2027-01-10', valor_centavos: 3000, pago_centavos: 0, situacao: 'ABERTA' },
    { numero: 3, vencimento: '2027-02-10', valor_centavos: 3000, pago_centavos: 0, situacao: 'ABERTA' }
  ]
};

describe('valores para os modelos de mensagem', () => {
  it('conta atrasada: valor é o vencido, vencimento é o da parcela vencida, saldo é o total', () => {
    const v = valoresCobrancaConta(cobrancaAtrasada);
    expect(v.valor).toContain('30,00');
    expect(v.vencimento).toBe('10/12/2026');
    expect(v.saldo).toContain('90,00');
    expect(categoriaCobrancaConta(cobrancaAtrasada)).toBe('COBRANCA_VENCIDA');
  });

  it('conta em dia: valor é o saldo e o modelo sugerido é o lembrete', () => {
    const emDia: ResumoCobranca = {
      ...cobrancaAtrasada,
      situacao: 'EM_DIA',
      valor_vencido_centavos: 0,
      dias_atraso: 0,
      parcelas: cobrancaAtrasada.parcelas.map((p) => ({ ...p, situacao: 'ABERTA' as const }))
    };
    const v = valoresCobrancaConta(emDia);
    expect(v.valor).toContain('90,00');
    expect(v.vencimento).toBe('10/01/2027');
    expect(categoriaCobrancaConta(emDia)).toBe('LEMBRETE_VENCIMENTO');
  });

  it('conta sem vencimento: vencimento vazio (a frase sai da mensagem)', () => {
    const semData: ResumoCobranca = {
      situacao: 'SEM_VENCIMENTO',
      saldo_centavos: 5000,
      valor_vencido_centavos: 0,
      dias_atraso: 0,
      proximo_vencimento: null,
      parcelas: []
    };
    expect(valoresCobrancaConta(semData).vencimento).toBe('');
  });

  it('fila de cobrança soma vencido + vence hoje e usa o vencimento mais antigo', () => {
    const item: ItemFilaCobranca = {
      cliente_id: 'c1',
      motivo: 'ATRASADA',
      valor_vencido_centavos: 3000,
      valor_vence_hoje_centavos: 2000,
      valor_em_breve_centavos: 0,
      vencido_desde: '2026-12-10',
      proximo_vencimento: null,
      dias_atraso: 5,
      saldo_centavos: 8000,
      conta_ids: ['a', 'b']
    };
    const v = valoresFilaCobranca(item);
    expect(v.valor).toContain('50,00');
    expect(v.vencimento).toBe('10/12/2026');
    expect(v.saldo).toContain('80,00');
    expect(categoriaFilaCobranca(item)).toBe('COBRANCA_VENCIDA');
    expect(categoriaFilaCobranca({ ...item, motivo: 'VENCE_EM_BREVE' })).toBe('LEMBRETE_VENCIMENTO');
  });

  it('itens ignoram cancelados e aceitam os dois formatos de listagem', () => {
    expect(
      valoresItens([
        { quantidade: 2, status_entrega: 'RESERVADO_PRESENTE', produto: { nome: 'Hidratante' } },
        { quantidade: 1, status_entrega: 'CANCELADO', produto: { nome: 'Batom' } }
      ])
    ).toBe('2× Hidratante');
    expect(valoresItens([{ quantidade: 1, status_entrega: 'AGUARDANDO_FABRICA', produto_nome: 'Perfume' }])).toBe('Perfume');
  });

  it('modelo sugerido da tela vem primeiro; reserva tem os seis padrões', () => {
    const ordenados = ordenarParaTela(MODELOS_RESERVA.modelos, 'ENCOMENDA_PRONTA');
    expect(ordenados[0].categoria).toBe('ENCOMENDA_PRONTA');
    expect(MODELOS_RESERVA.modelos).toHaveLength(6);
  });
});
