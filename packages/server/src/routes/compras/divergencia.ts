import type { FastifyPluginAsync } from 'fastify';
import { createProblemDetails, gerarUuidV7 } from '@consultorasync/core';
import { travarEstoque } from '../../db/bloqueio-estoque.js';
import { recalcularStatusEncomendas } from '../../services/encomenda-status.js';
import { separarQuantidadeItemConta } from './helpers.js';

interface DivergenciaBody {
  itens?: Array<{ item_compra_id: string; quantidade: number; motivo?: string }>;
  observacoes?: string | null;
}

const MOTIVOS = new Set(['FALTANTE', 'AVARIA', 'TROCA', 'QUANTIDADE_DIFERENTE']);

/**
 * Exceção pós-importação (issue #31): a compra importada por documento entra
 * recebida sem conferência; se algo veio diferente, a divergência é registrada
 * aqui — reduz estoque e quantidade recebida, devolve a encomenda para
 * aguardando a marca e deixa trilha de auditoria, sem desfazer a importação.
 */
export const comprasDivergenciaRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post<{ Params: { id: string }; Body: DivergenciaBody }>(
    '/api/compras-marca/:id/divergencia',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const session = request.session!;
      const db = request.tenantPrisma!;
      const compra = await db.compraMarca.findUnique({
        where: { id: request.params.id.trim() },
        include: { itens: { include: { produto: true } }, marca: true }
      });
      if (!compra) {
        return reply.status(404).type('application/problem+json').send(
          createProblemDetails(404, 'COMPRA_NAO_ENCONTRADA', 'Compra Não Encontrada', 'A compra informada não foi localizada nesta operação.')
        );
      }
      if (compra.status === 'CANCELADA') {
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(400, 'COMPRA_CANCELADA', 'Compra Cancelada', 'Não é possível registrar divergência em compra cancelada.')
        );
      }
      const itens = request.body?.itens;
      if (!Array.isArray(itens) || itens.length === 0) {
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(400, 'ITENS_OBRIGATORIOS', 'Itens Obrigatórios', 'Informe ao menos um item divergente.')
        );
      }

      const mapa = new Map(compra.itens.map((it) => [it.id, it]));
      for (const entrada of itens) {
        const item = mapa.get(entrada.item_compra_id);
        if (!item) {
          return reply.status(404).type('application/problem+json').send(
            createProblemDetails(404, 'ITEM_COMPRA_NAO_ENCONTRADO', 'Item Não Pertence a esta Compra', 'Um dos itens não pertence à compra informada.')
          );
        }
        if (!Number.isInteger(entrada.quantidade) || entrada.quantidade <= 0 || entrada.quantidade > item.quantidade_recebida) {
          return reply.status(400).type('application/problem+json').send(
            createProblemDetails(400, 'QUANTIDADE_INVALIDA', 'Quantidade Inválida', `A divergência de "${item.produto.nome}" deve ser entre 1 e ${item.quantidade_recebida} un recebidas.`)
          );
        }
        if (entrada.motivo && !MOTIVOS.has(entrada.motivo)) {
          return reply.status(400).type('application/problem+json').send(
            createProblemDetails(400, 'MOTIVO_INVALIDO', 'Motivo Inválido', 'Use FALTANTE, AVARIA, TROCA ou QUANTIDADE_DIFERENTE.')
          );
        }
      }

      const resultado = await (db as any).$transaction(async (tx: any) => {
        const encomendas = new Set<string>();
        let totalDivergente = 0;

        for (const entrada of itens) {
          const item = mapa.get(entrada.item_compra_id)!;
          const qtd = entrada.quantidade;
          totalDivergente += qtd;

          await tx.itemCompraMarca.update({
            where: { id: item.id },
            data: { quantidade_recebida: { decrement: qtd } }
          });

          await travarEstoque(tx, session.operacaoId, item.produto_id);
          const estoque = await tx.estoqueItem.findUnique({
            where: { operacao_id_produto_id: { operacao_id: session.operacaoId, produto_id: item.produto_id } }
          });
          if (estoque) {
            const ehCliente = item.destinacao === 'CLIENTE' && item.cliente_id;
            const presentesPosterior = Math.max(0, estoque.presentes - qtd);
            const reservadosPosterior = Math.max(0, estoque.reservados - (ehCliente ? qtd : 0));
            const prontaPosterior = Math.max(0, estoque.pronta_entrega - (ehCliente ? 0 : qtd));
            await tx.estoqueItem.update({
              where: { id: estoque.id },
              data: { presentes: presentesPosterior, reservados: reservadosPosterior, pronta_entrega: prontaPosterior }
            });
            await tx.movimentacaoEstoque.create({
              data: {
                id: gerarUuidV7(),
                operacao_id: session.operacaoId,
                produto_id: item.produto_id,
                estoque_item_id: estoque.id,
                tipo: 'AJUSTE_DIVERGENCIA_COMPRA',
                quantidade: -qtd,
                presentes_anterior: estoque.presentes,
                presentes_posterior: presentesPosterior,
                reservados_anterior: estoque.reservados,
                reservados_posterior: reservadosPosterior,
                pronta_entrega_anterior: estoque.pronta_entrega,
                pronta_entrega_posterior: prontaPosterior,
                compra_id: compra.id,
                operador_id: session.operadorId,
                operador_nome: session.operadorNome,
                detalhes: JSON.stringify({
                  produto_nome: item.produto.nome,
                  motivo: entrada.motivo ?? 'FALTANTE',
                  compra_id: compra.id,
                  observacoes: request.body?.observacoes ?? null
                })
              }
            });
          }

          if (item.item_conta_id) {
            const reservados = await tx.itemConta.findMany({
              where: {
                operacao_id: session.operacaoId,
                produto_id: item.produto_id,
                status_entrega: 'RESERVADO_PRESENTE',
                encomenda_id: item.encomenda_id ?? undefined
              },
              orderBy: { criado_em: 'asc' }
            });
            let restante = qtd;
            for (const ic of reservados) {
              if (restante <= 0) break;
              const voltar = Math.min(restante, ic.quantidade);
              await separarQuantidadeItemConta(tx, ic, voltar, 'AGUARDANDO_FABRICA');
              restante -= voltar;
            }
          }
          if (item.encomenda_id) encomendas.add(item.encomenda_id);
        }

        const itensTotais = await tx.itemCompraMarca.findMany({ where: { compra_id: compra.id } });
        const todosRecebidos = itensTotais.every(
          (it: any) => it.quantidade_recebida + (it.quantidade_cancelada_falta || 0) >= it.quantidade
        );
        const novoStatus = todosRecebidos ? 'CONFERIDA' : 'CONFERENCIA_EM_ANDAMENTO';
        await tx.compraMarca.update({ where: { id: compra.id }, data: { status: novoStatus } });
        if (encomendas.size > 0) await recalcularStatusEncomendas(tx, [...encomendas]);

        await tx.registroAuditoria.create({
          data: {
            id: gerarUuidV7(),
            operacao_id: session.operacaoId,
            operador_id: session.operadorId,
            operador_nome: session.operadorNome,
            acao: 'DIVERGENCIA_COMPRA_MARCA',
            detalhes: JSON.stringify({
              compra_id: compra.id,
              marca_nome: compra.marca.nome,
              total_divergente: totalDivergente,
              itens: itens.map((i) => ({ item_compra_id: i.item_compra_id, quantidade: i.quantidade, motivo: i.motivo ?? 'FALTANTE' })),
              observacoes: request.body?.observacoes ?? null
            })
          }
        });

        return { compra_id: compra.id, status_compra: novoStatus, total_divergente: totalDivergente };
      });

      return reply.status(200).send(resultado);
    }
  );
};
