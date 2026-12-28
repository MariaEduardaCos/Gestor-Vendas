import { gerarUuidV7, quantidadeComprometidaCompra } from '@consultorasync/core';

export interface ItemCompraInput {
  produto_id: string;
  destinacao: 'CLIENTE' | 'PRONTA_ENTREGA';
  quantidade: number;
  cliente_id?: string | null;
  encomenda_id?: string | null;
  item_conta_id?: string | null;
  custo_unitario_centavos?: number | null;
}

export interface CriarCompraBody {
  marca_id: string;
  numero_pedido?: string | null;
  observacoes?: string | null;
  itens: ItemCompraInput[];
  /** Chave de idempotência: retry com a mesma chave devolve a compra já criada, sem duplicar o pedido. */
  idempotency_key?: string;
}

export interface EditarCompraBody {
  numero_pedido?: string | null;
  observacoes?: string | null;
  itens?: ItemCompraInput[];
}

export interface CancelarCompraBody {
  motivo?: string | null;
}

export interface ComprasQuery {
  marca_id?: string;
  status?: string;
}

export interface PendenciasQuery {
  marca_id?: string;
}

/** Junta ao espelho os dados que a revendedora digita no site da marca: nome, códigos e foto. */
export function espelhoComProdutos<T extends { produtoId: string }>(
  espelho: T[],
  produtos: Array<{ id: string; nome: string; variante: string | null; codigo_revista: string | null; codigo_barras: string | null; imagem_url: string | null }>
) {
  const porId = new Map(produtos.map((p) => [p.id, p]));
  return espelho.map((linha) => {
    const p = porId.get(linha.produtoId);
    return {
      ...linha,
      produtoNome: p?.nome ?? 'Produto',
      variante: p?.variante ?? null,
      codigoRevista: p?.codigo_revista ?? null,
      codigoBarras: p?.codigo_barras ?? null,
      imagemUrl: p?.imagem_url ?? null
    };
  });
}

/**
 * Quanto de cada item da conta já está comprometido em pedido aberto à marca
 * (pedido − recebido − falta registrada, ignorando compras canceladas).
 * É a base anti-duplicidade: pendência de verdade = aguardando − comprometido.
 */
export async function comprometidoPorItemConta(
  db: any,
  itemContaIds: string[],
  excluirCompraId?: string
): Promise<Map<string, number>> {
  const mapa = new Map<string, number>();
  if (itemContaIds.length === 0) return mapa;
  const vinculos = await db.itemCompraMarca.findMany({
    where: {
      item_conta_id: { in: itemContaIds },
      ...(excluirCompraId ? { compra_id: { not: excluirCompraId } } : {}),
      compra: { status: { not: 'CANCELADA' } }
    }
  });
  for (const v of vinculos) {
    if (!v.item_conta_id) continue;
    const comprometido = quantidadeComprometidaCompra({
      quantidade: v.quantidade,
      quantidadeRecebida: v.quantidade_recebida,
      quantidadeCanceladaFalta: v.quantidade_cancelada_falta || 0
    });
    mapa.set(v.item_conta_id, (mapa.get(v.item_conta_id) ?? 0) + comprometido);
  }
  return mapa;
}

/**
 * Parcialidade de verdade (issue #16, P0): o ItemConta guarda uma quantidade
 * homogênea num estado. Quando parte das unidades muda de estado (chegou 1
 * de 3; faltaram 2 de 3), a linha é dividida: a linha original permanece
 * como o restante aguardando a marca (mantendo os vínculos de compras
 * abertas) e nasce uma linha nova, com o mesmo snapshot de preço/custo, na
 * quantidade que mudou. Assim saldo cobrável, entrega e ganho — que leem
 * linhas — enxergam só o que de fato chegou, sem cancelar o item inteiro.
 */
export async function separarQuantidadeItemConta(
  tx: any,
  itemConta: any,
  quantidadeSeparada: number,
  novoStatus: string
): Promise<void> {
  if (quantidadeSeparada >= itemConta.quantidade) {
    await tx.itemConta.update({
      where: { id: itemConta.id },
      data: { status_entrega: novoStatus }
    });
    return;
  }
  await tx.itemConta.update({
    where: { id: itemConta.id },
    data: { quantidade: itemConta.quantidade - quantidadeSeparada }
  });
  await tx.itemConta.create({
    data: {
      id: gerarUuidV7(),
      operacao_id: itemConta.operacao_id,
      conta_id: itemConta.conta_id,
      encomenda_id: itemConta.encomenda_id,
      produto_id: itemConta.produto_id,
      quantidade: quantidadeSeparada,
      preco_unitario_centavos: itemConta.preco_unitario_centavos,
      custo_unitario_centavos: itemConta.custo_unitario_centavos,
      origem_custo: itemConta.origem_custo,
      status_entrega: novoStatus,
      criado_em: itemConta.criado_em
    }
  });
}
