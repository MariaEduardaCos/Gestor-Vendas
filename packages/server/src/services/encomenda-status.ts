import {
  derivarStatusEncomenda,
  quantidadeComprometidaCompra,
  statusItemCancelado,
  type QuantidadesEncomenda
} from '@consultorasync/core';

/**
 * Status da encomenda gravado de verdade (issue #16, P0).
 *
 * Antes, `encomendas.status` nunca avançava no servidor e a situação era
 * derivada só na tela — API e exportação liam AGUARDANDO_FABRICA para sempre.
 * Agora toda mutação do fluxo (fechar pedido, conferência, falta, entrega,
 * cancelamento de item) chama este recálculo dentro da mesma transação:
 * as quantidades por estado dos itens (+ o que já está pedido à marca)
 * viram o status persistido via regra pura do core.
 *
 * `tx` é o cliente tenant (ou a transação dele): o isolamento por operação
 * continua valendo em todas as consultas.
 */
export async function recalcularStatusEncomenda(
  tx: any,
  encomendaId: string | null | undefined
): Promise<void> {
  if (!encomendaId) return;

  const itens = await tx.itemConta.findMany({
    where: { encomenda_id: encomendaId }
  });
  if (itens.length === 0) return;

  // O que já está incluído em pedido aberto à marca, por item da conta.
  const vinculos = await tx.itemCompraMarca.findMany({
    where: {
      item_conta_id: { in: itens.map((i: any) => i.id) },
      compra: { status: { not: 'CANCELADA' } }
    }
  });
  const comprometidoPorItem = new Map<string, number>();
  for (const v of vinculos) {
    if (!v.item_conta_id) continue;
    const comprometido = quantidadeComprometidaCompra({
      quantidade: v.quantidade,
      quantidadeRecebida: v.quantidade_recebida,
      quantidadeCanceladaFalta: v.quantidade_cancelada_falta || 0
    });
    comprometidoPorItem.set(v.item_conta_id, (comprometidoPorItem.get(v.item_conta_id) ?? 0) + comprometido);
  }

  const quantidades: QuantidadesEncomenda = {
    aguardando: 0,
    jaPedido: 0,
    reservado: 0,
    entregue: 0,
    cancelado: 0
  };
  for (const item of itens) {
    if (statusItemCancelado(item.status_entrega)) {
      quantidades.cancelado += item.quantidade;
    } else if (item.status_entrega === 'RESERVADO_PRESENTE') {
      quantidades.reservado += item.quantidade;
    } else if (item.status_entrega === 'ENTREGUE') {
      quantidades.entregue += item.quantidade;
    } else {
      // AGUARDANDO_FABRICA (e qualquer estado desconhecido legado conta como aguardando)
      quantidades.aguardando += item.quantidade;
      quantidades.jaPedido += Math.min(item.quantidade, comprometidoPorItem.get(item.id) ?? 0);
    }
  }

  const novoStatus = derivarStatusEncomenda(quantidades);
  await tx.encomenda.update({
    where: { id: encomendaId },
    data: { status: novoStatus }
  });
}

/** Recalcula várias encomendas (ex.: um pedido com itens de várias clientes). */
export async function recalcularStatusEncomendas(
  tx: any,
  encomendaIds: Array<string | null | undefined>
): Promise<void> {
  for (const id of new Set(encomendaIds.filter(Boolean) as string[])) {
    await recalcularStatusEncomenda(tx, id);
  }
}
