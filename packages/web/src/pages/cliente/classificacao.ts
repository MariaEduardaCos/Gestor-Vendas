import type { ContaDTO, EncomendaDTO } from '../../types/cliente';

/**
 * Issue #19: separar o que exige ação do histórico concluído na ficha.
 * Histórico nunca é apagado; só sai da visão principal e fica recolhido.
 * A definição de conta concluída é conservadora de propósito: qualquer
 * pendência financeira, de entrega ou de excedente mantém a conta ativa,
 * para dinheiro ou obrigação nunca sumirem da frente da revendedora.
 */

const STATUS_ENCOMENDA_CONCLUIDA = new Set(['ENTREGUE', 'CANCELADO']);
const STATUS_ITEM_CANCELADO = new Set(['CANCELADO', 'CANCELADO_FALTA_FABRICA']);

export function encomendaConcluida(enc: Pick<EncomendaDTO, 'status'>): boolean {
  return STATUS_ENCOMENDA_CONCLUIDA.has(enc.status);
}

export function contaConcluida(conta: ContaDTO): boolean {
  if (conta.status !== 'QUITADA') return false;
  if ((conta.excedentes ?? []).some((e) => e.status === 'PENDENTE')) return false;

  const itens = conta.itens ?? [];
  if (itens.length === 0) {
    // Sem itens para conferir, só o status consolidado decide; na dúvida, ativa.
    return conta.status_entrega === 'ENTREGUE';
  }
  const ativos = itens.filter((it) => !STATUS_ITEM_CANCELADO.has(it.status_entrega));
  if (ativos.length === 0) return true; // só itens cancelados: nada a entregar nem cobrar
  return ativos.every((it) => it.status_entrega === 'ENTREGUE');
}

export function separarAtivasEHistorico<T>(itens: T[], concluido: (item: T) => boolean): { ativas: T[]; historico: T[] } {
  const ativas: T[] = [];
  const historico: T[] = [];
  for (const item of itens) {
    (concluido(item) ? historico : ativas).push(item);
  }
  return { ativas, historico };
}
