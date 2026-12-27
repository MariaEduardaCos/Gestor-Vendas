import { describe, it, expect } from 'vitest';
import { contaConcluida, encomendaConcluida, separarAtivasEHistorico } from '../src/pages/cliente/classificacao';
import type { ContaDTO } from '../src/types/cliente';

function conta(parcial: Partial<ContaDTO>): ContaDTO {
  return {
    id: 'c1',
    valor_total: 10000,
    total_pago: 10000,
    status: 'QUITADA',
    status_entrega: 'ENTREGUE',
    criado_em: '2026-12-01T00:00:00.000Z',
    itens: [
      {
        id: 'i1',
        produto_id: 'p1',
        produto_nome: 'Hidratante',
        quantidade: 1,
        preco_unitario_centavos: 10000,
        status_entrega: 'ENTREGUE'
      }
    ],
    pagamentos: [],
    excedentes: [],
    ...parcial
  };
}

describe('issue #19: ficha separa pendência de histórico concluído', () => {
  it('encomenda entregue ou cancelada é histórico; as demais são ativas', () => {
    expect(encomendaConcluida({ status: 'ENTREGUE' })).toBe(true);
    expect(encomendaConcluida({ status: 'CANCELADO' })).toBe(true);
    expect(encomendaConcluida({ status: 'AGUARDANDO_FABRICA' })).toBe(false);
    expect(encomendaConcluida({ status: 'PEDIDO_FEITO' })).toBe(false);
    expect(encomendaConcluida({ status: 'PARCIALMENTE_RECEBIDO' })).toBe(false);
    expect(encomendaConcluida({ status: 'RECEBIDO' })).toBe(false);
  });

  it('conta quitada e entregue, sem excedente, é histórico', () => {
    expect(contaConcluida(conta({}))).toBe(true);
  });

  it('quitada mas aguardando a marca continua ativa', () => {
    expect(
      contaConcluida(
        conta({
          status_entrega: 'AGUARDANDO_FABRICA',
          itens: [
            {
              id: 'i1',
              produto_id: 'p1',
              quantidade: 1,
              preco_unitario_centavos: 10000,
              status_entrega: 'AGUARDANDO_FABRICA'
            }
          ]
        })
      )
    ).toBe(false);
  });

  it('entregue mas devendo continua ativa', () => {
    expect(contaConcluida(conta({ status: 'ABERTA', total_pago: 0 }))).toBe(false);
    expect(contaConcluida(conta({ status: 'PARCIALMENTE_PAGA', total_pago: 5000 }))).toBe(false);
  });

  it('quitada e entregue com excedente pendente continua ativa', () => {
    expect(
      contaConcluida(
        conta({
          excedentes: [
            {
              id: 'e1',
              conta_id: 'c1',
              cliente_id: 'cli1',
              valor_centavos: 2000,
              origem: 'FALTA',
              status: 'PENDENTE',
              criado_em: '2026-12-01T00:00:00.000Z'
            }
          ]
        })
      )
    ).toBe(false);
  });

  it('conta só com itens cancelados é histórico; parcial entregue não é', () => {
    expect(
      contaConcluida(
        conta({
          itens: [
            {
              id: 'i1',
              produto_id: 'p1',
              quantidade: 1,
              preco_unitario_centavos: 10000,
              status_entrega: 'CANCELADO_FALTA_FABRICA'
            }
          ]
        })
      )
    ).toBe(true);
    expect(
      contaConcluida(
        conta({
          itens: [
            { id: 'i1', produto_id: 'p1', quantidade: 1, preco_unitario_centavos: 5000, status_entrega: 'ENTREGUE' },
            { id: 'i2', produto_id: 'p2', quantidade: 1, preco_unitario_centavos: 5000, status_entrega: 'RESERVADO_PRESENTE' }
          ]
        })
      )
    ).toBe(false);
  });

  it('separação preserva a ordem recebida (mais recentes primeiro)', () => {
    const itens = [
      { id: 'nova-ativa', status: 'PEDIDO_FEITO' },
      { id: 'velha-entregue', status: 'ENTREGUE' },
      { id: 'velha-ativa', status: 'AGUARDANDO_FABRICA' }
    ];
    const { ativas, historico } = separarAtivasEHistorico(itens, encomendaConcluida);
    expect(ativas.map((i) => i.id)).toEqual(['nova-ativa', 'velha-ativa']);
    expect(historico.map((i) => i.id)).toEqual(['velha-entregue']);
  });
});
