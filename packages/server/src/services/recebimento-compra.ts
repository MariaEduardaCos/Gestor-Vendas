import { gerarUuidV7 } from '@consultorasync/core';
import { travarEstoque } from '../db/bloqueio-estoque.js';
import { separarQuantidadeItemConta } from '../routes/compras/helpers.js';
import { recalcularStatusEncomendas } from './encomenda-status.js';

interface SessaoMinima {
  operacaoId: string;
  operadorId: string;
  operadorNome: string;
}

/**
 * Recebimento direto por documento da marca (issue #31): importou NF-e ou
 * extrato, a compra entra como recebida — itens no estoque, reserva das
 * encomendas e compra CONFERIDA — sem conferência de caixa item a item.
 * A conferência manual continua existindo para compra manual, e divergência
 * (faltante/avaria) é registrada depois como exceção.
 * Deve ser chamado dentro da transação da importação.
 */
export async function receberCompraPorDocumento(
  tx: any,
  session: SessaoMinima,
  compraId: string,
  origemDocumento: string
): Promise<{ itensRecebidos: number }> {
  const itens = await tx.itemCompraMarca.findMany({
    where: { compra_id: compraId, operacao_id: session.operacaoId },
    include: { produto: true }
  });

  let total = 0;
  const encomendas = new Set<string>();

  for (const item of itens) {
    const pendente = Math.max(
      0,
      item.quantidade - item.quantidade_recebida - (item.quantidade_cancelada_falta || 0)
    );
    if (pendente <= 0) continue;
    total += pendente;

    await tx.itemCompraMarca.update({
      where: { id: item.id },
      data: { quantidade_recebida: { increment: pendente } }
    });

    await travarEstoque(tx, session.operacaoId, item.produto_id);
    let estoque = await tx.estoqueItem.findUnique({
      where: {
        operacao_id_produto_id: { operacao_id: session.operacaoId, produto_id: item.produto_id }
      }
    });
    if (!estoque) {
      estoque = await tx.estoqueItem.create({
        data: {
          id: gerarUuidV7(),
          operacao_id: session.operacaoId,
          produto_id: item.produto_id,
          presentes: 0,
          reservados: 0,
          pronta_entrega: 0
        }
      });
    }

    const presentesAnterior = estoque.presentes;
    const reservadosAnterior = estoque.reservados;
    const prontaAnterior = estoque.pronta_entrega;
    const presentesPosterior = presentesAnterior + pendente;
    const ehCliente = item.destinacao === 'CLIENTE' && item.cliente_id;
    const reservadosPosterior = reservadosAnterior + (ehCliente ? pendente : 0);
    const prontaPosterior = prontaAnterior + (ehCliente ? 0 : pendente);

    if (presentesPosterior !== reservadosPosterior + prontaPosterior) {
      throw new Error(
        `Violação de Invariante de Estoque (AD-3): Presentes (${presentesPosterior}) != Reservados (${reservadosPosterior}) + ProntaEntrega (${prontaPosterior})`
      );
    }

    await tx.estoqueItem.update({
      where: { id: estoque.id },
      data: {
        presentes: presentesPosterior,
        reservados: reservadosPosterior,
        pronta_entrega: prontaPosterior
      }
    });

    if (ehCliente && item.item_conta_id) {
      const itemConta = await tx.itemConta.findUnique({ where: { id: item.item_conta_id } });
      if (itemConta && itemConta.status_entrega === 'AGUARDANDO_FABRICA') {
        await separarQuantidadeItemConta(
          tx,
          itemConta,
          Math.min(pendente, itemConta.quantidade),
          'RESERVADO_PRESENTE'
        );
      }
    }
    if (item.encomenda_id) encomendas.add(item.encomenda_id);

    await tx.movimentacaoEstoque.create({
      data: {
        id: gerarUuidV7(),
        operacao_id: session.operacaoId,
        produto_id: item.produto_id,
        estoque_item_id: estoque.id,
        tipo: 'ENTRADA_COMPRA_MARCA',
        quantidade: pendente,
        presentes_anterior: presentesAnterior,
        presentes_posterior: presentesPosterior,
        reservados_anterior: reservadosAnterior,
        reservados_posterior: reservadosPosterior,
        pronta_entrega_anterior: prontaAnterior,
        pronta_entrega_posterior: prontaPosterior,
        compra_id: compraId,
        operador_id: session.operadorId,
        operador_nome: session.operadorNome,
        detalhes: JSON.stringify({
          produto_nome: item.produto?.nome ?? null,
          destinacao: item.destinacao,
          cliente_id: item.cliente_id,
          compra_id: compraId,
          origem_documento: origemDocumento,
          recebimento: 'DIRETO_POR_DOCUMENTO'
        })
      }
    });
  }

  await tx.compraMarca.update({ where: { id: compraId }, data: { status: 'CONFERIDA' } });
  if (encomendas.size > 0) await recalcularStatusEncomendas(tx, [...encomendas]);

  return { itensRecebidos: total };
}
