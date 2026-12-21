import { describe, it, expect } from 'vitest';
import {
  ContaCliente,
  ItemCompraMarca,
  ItemConta,
  calcularGanhoConta,
  derivarStatusEncomenda,
  quantidadeAindaPedivel,
  quantidadeComprometidaCompra,
  statusItemCancelado
} from '../src/index.js';

/**
 * Issue #16 (P0): fechar pedido com a marca sem quebrar a confiança.
 * Parcialidade é por divisão de linha do ItemConta: cada linha guarda uma
 * quantidade homogênea num estado (1 reservada + 2 aguardando), com o mesmo
 * snapshot de preço/custo — conta, saldo cobrável e ganho leem as linhas.
 */

const item = (quantidade: number, statusEntrega: ItemConta['statusEntrega']) =>
  new ItemConta({
    operacaoId: 'op-1',
    contaId: 'conta-1',
    encomendaId: 'enc-1',
    produtoId: 'prod-1',
    quantidade,
    precoUnitarioCentavos: 10000,
    custoUnitarioCentavos: 7000,
    origemCusto: 'TABELA_ORIGINAL',
    statusEntrega
  });

describe('derivarStatusEncomenda (status gravado no servidor)', () => {
  const base = { aguardando: 0, jaPedido: 0, reservado: 0, entregue: 0, cancelado: 0 };

  it('aguardando a marca quando nada foi pedido ainda', () => {
    expect(derivarStatusEncomenda({ ...base, aguardando: 3 })).toBe('AGUARDANDO_FABRICA');
  });

  it('pedido feito quando tudo que falta já está num pedido à marca', () => {
    expect(derivarStatusEncomenda({ ...base, aguardando: 3, jaPedido: 3 })).toBe('PEDIDO_FEITO');
  });

  it('pedido parcial continua aguardando (ainda há o que pedir)', () => {
    expect(derivarStatusEncomenda({ ...base, aguardando: 3, jaPedido: 2 })).toBe('AGUARDANDO_FABRICA');
  });

  it('chegou 1 de 3: parcialmente recebido', () => {
    expect(derivarStatusEncomenda({ ...base, aguardando: 2, jaPedido: 2, reservado: 1 })).toBe(
      'PARCIALMENTE_RECEBIDO'
    );
  });

  it('tudo em casa reservado: recebido; entregue parte e resto reservado: recebido', () => {
    expect(derivarStatusEncomenda({ ...base, reservado: 3 })).toBe('RECEBIDO');
    expect(derivarStatusEncomenda({ ...base, reservado: 1, entregue: 2 })).toBe('RECEBIDO');
  });

  it('tudo entregue: entregue, mesmo com falta cancelada no caminho', () => {
    expect(derivarStatusEncomenda({ ...base, entregue: 1, cancelado: 2 })).toBe('ENTREGUE');
  });

  it('sem unidade ativa: cancelado', () => {
    expect(derivarStatusEncomenda({ ...base, cancelado: 3 })).toBe('CANCELADO');
  });
});

describe('pendência de verdade (duplicidade)', () => {
  it('comprometido desconta recebido e falta já registrada', () => {
    expect(
      quantidadeComprometidaCompra({ quantidade: 3, quantidadeRecebida: 1, quantidadeCanceladaFalta: 1 })
    ).toBe(1);
    expect(
      quantidadeComprometidaCompra({ quantidade: 3, quantidadeRecebida: 3, quantidadeCanceladaFalta: 0 })
    ).toBe(0);
  });

  it('item já incluído em pedido aberto não volta como pendência', () => {
    expect(quantidadeAindaPedivel(3, 3)).toBe(0);
    expect(quantidadeAindaPedivel(3, 2)).toBe(1);
    expect(quantidadeAindaPedivel(2, 5)).toBe(0);
  });
});

describe('conferência respeita falta já registrada (core)', () => {
  const itemCompra = () =>
    new ItemCompraMarca({
      operacaoId: 'op-1',
      compraId: 'compra-1',
      produtoId: 'prod-1',
      destinacao: 'CLIENTE',
      clienteId: 'cli-1',
      quantidade: 3,
      quantidadeRecebida: 1,
      quantidadeCanceladaFalta: 1
    });

  it('pendente é pedido − recebido − falta', () => {
    expect(itemCompra().pendenteRecebimento).toBe(1);
  });

  it('conferir além do que ainda pode chegar é recusado', () => {
    expect(() => itemCompra().registrarRecebimento(2)).toThrow();
    const ok = itemCompra();
    ok.registrarRecebimento(1);
    expect(ok.pendenteRecebimento).toBe(0);
  });
});

describe('parcialidade na conta: chegou 1 de 3', () => {
  it('só a unidade reservada é cobrável hoje; as aguardando ficam fora', () => {
    const conta = new ContaCliente({
      operacaoId: 'op-1',
      clienteId: 'cli-1',
      encomendaId: 'enc-1',
      itens: [item(1, 'RESERVADO_PRESENTE'), item(2, 'AGUARDANDO_FABRICA')]
    });
    expect(conta.valorTotalCentavos).toBe(30000);
    expect(conta.calcularSaldoCobravelHojeCentavos()).toBe(10000);
  });

  it('falta parcial não cancela o item inteiro: 1 reservada + 2 em falta', () => {
    const conta = new ContaCliente({
      operacaoId: 'op-1',
      clienteId: 'cli-1',
      encomendaId: 'enc-1',
      itens: [item(1, 'RESERVADO_PRESENTE'), item(2, 'CANCELADO_FALTA_FABRICA')]
    });
    // Valor total só da unidade que existe; a falta sai da conta e do cobrável.
    expect(conta.valorTotalCentavos).toBe(10000);
    expect(conta.calcularSaldoCobravelHojeCentavos()).toBe(10000);
    expect(statusItemCancelado('CANCELADO_FALTA_FABRICA')).toBe(true);
  });

  it('ganho proporcional ignora unidade em falta e mantém snapshot', () => {
    const ganho = calcularGanhoConta({
      valor_total: 10000,
      total_pago: 5000,
      itens: [
        {
          quantidade: 1,
          preco_unitario_centavos: 10000,
          custo_unitario_centavos: 7000,
          origem_custo: 'TABELA_ORIGINAL',
          status_entrega: 'RESERVADO_PRESENTE'
        },
        {
          quantidade: 2,
          preco_unitario_centavos: 10000,
          custo_unitario_centavos: 7000,
          origem_custo: 'TABELA_ORIGINAL',
          status_entrega: 'CANCELADO_FALTA_FABRICA'
        }
      ]
    });
    expect(ganho).toMatchObject({
      calculado: true,
      custo_total_centavos: 7000,
      ganho_total_centavos: 3000,
      ganho_realizado_centavos: 1500
    });
  });

  it('sem custo conhecido o ganho continua não calculado', () => {
    const ganho = calcularGanhoConta({
      valor_total: 10000,
      total_pago: 10000,
      itens: [
        {
          quantidade: 1,
          preco_unitario_centavos: 10000,
          custo_unitario_centavos: null,
          origem_custo: 'DESCONHECIDO',
          status_entrega: 'RESERVADO_PRESENTE'
        }
      ]
    });
    expect(ganho.calculado).toBe(false);
  });
});
