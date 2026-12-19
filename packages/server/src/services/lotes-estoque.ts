import {
  createProblemDetails,
  DomainError,
  gerarUuidV7,
  LOTE_SALDO_ANTERIOR,
  prontaEntregaVendavel,
  reconciliarLotes,
  unidadesVencidas,
  type LoteValidade
} from '@consultorasync/core';

/**
 * Lotes de validade (FR-050, FR-051).
 * Os lotes acompanham EstoqueItem.presentes: depois de cada mudança na estante chame
 * sincronizarLotes() na mesma transação. Caminhos que ainda não chamam (entrega de reserva,
 * compra da marca) ficam certos na próxima sincronização, pela regra de reconciliarLotes().
 */

const SELECAO_LOTE = { id: true, produto_id: true, quantidade: true, validade: true, entrada_em: true, visto_em: true } as const;

export async function lerLotes(db: any, produtoId: string): Promise<LoteValidade[]> {
  return db.estoqueLote.findMany({ where: { produto_id: produtoId, quantidade: { gt: 0 } }, select: SELECAO_LOTE });
}

/** Grava a reconciliação dos lotes de um produto que já tem lote com o saldo presente. Devolve os lotes como ficaram. */
export async function sincronizarLotes(
  tx: any,
  operacaoId: string,
  produtoId: string,
  presentes: number,
  hoje: string,
  opcoes: { iniciar?: boolean } = {}
): Promise<LoteValidade[]> {
  const lotes = await lerLotes(tx, produtoId);
  // Produto que nunca teve lote continua sem acompanhamento até a primeira entrada com lote
  // (iniciar: true), quando o saldo que já existia vira o lote SALDO_ANTERIOR.
  if (lotes.length === 0 && !opcoes.iniciar) return [];
  if (lotes.length === 0 && presentes === 0) return [];
  const r = reconciliarLotes(lotes, presentes, hoje, produtoId);
  for (const ajuste of r.ajustes) {
    await tx.estoqueLote.update({ where: { id: ajuste.lote_id }, data: { quantidade: ajuste.quantidade } });
  }
  if (r.saldo_sem_lote > 0) {
    const id = gerarUuidV7();
    await tx.estoqueLote.create({
      data: {
        id,
        operacao_id: operacaoId,
        produto_id: produtoId,
        quantidade: r.saldo_sem_lote,
        validade: null,
        entrada_em: hoje,
        origem: 'SALDO_ANTERIOR'
      }
    });
    return r.lotes.map((l) => (l.id === LOTE_SALDO_ANTERIOR ? { ...l, id, entrada_em: hoje } : l));
  }
  return r.lotes;
}

/**
 * Impede vender unidade vencida (FR-051). Chame depois de travar o estoque e antes de tirar da pronta-entrega.
 * Só lê: não grava nada.
 */
export async function garantirSaidaSemVencidos(
  db: any,
  produtoId: string,
  estoque: { presentes: number; reservados: number; pronta_entrega: number },
  quantidade: number,
  hoje: string,
  nomeProduto: string
): Promise<void> {
  const lotes = await lerLotes(db, produtoId);
  if (lotes.length === 0) return;
  const reconciliados = reconciliarLotes(lotes, estoque.presentes, hoje, produtoId).lotes;
  const vencidas = unidadesVencidas(reconciliados, hoje);
  if (vencidas === 0) return;
  const vendavel = prontaEntregaVendavel(estoque.pronta_entrega, estoque.reservados, vencidas);
  if (vendavel < quantidade) {
    throw new DomainError(
      createProblemDetails(
        409,
        'LOTE_VENCIDO',
        'Unidades Vencidas',
        `${nomeProduto}: ${vencidas} unidade(s) estão vencidas e não podem ser vendidas. Livres para venda: ${vendavel}. Dê baixa no cartão Validades da tela Hoje.`
      )
    );
  }
}
