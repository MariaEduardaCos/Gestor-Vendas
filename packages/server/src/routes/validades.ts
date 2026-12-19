import type { FastifyPluginAsync } from 'fastify';
import {
  createProblemDetails,
  dataIsoParaBr,
  DomainError,
  EstoqueItem,
  gerarUuidV7,
  hojeNoFuso,
  montarCartaoValidades,
  planejarSaida,
  reconciliarLotes,
  situacaoValidade,
  type LoteValidade
} from '@consultorasync/core';
import { travarEstoque } from '../db/bloqueio-estoque.js';
import { lerLotes, sincronizarLotes } from '../services/lotes-estoque.js';

/**
 * Validade por lote (FR-050, FR-051).
 * O cartão é calculado ao abrir a tela Hoje (não há tarefa agendada no servidor gratuito).
 * Só os produtos que já têm lote entram no acompanhamento.
 */
export const validadesRoutes: FastifyPluginAsync = async (fastify) => {
  /** GET /api/validades — cartão "Validades" da tela Hoje. ?dias=1..30 (padrão 7). */
  fastify.get<{ Querystring: { dias?: string } }>('/api/validades', { preHandler: fastify.requireSession }, async (request) => {
    const db = request.tenantPrisma;
    const hoje = hojeNoFuso();
    const dias = Math.min(30, Math.max(1, Number.parseInt(request.query.dias ?? '7', 10) || 7));

    const lotesGravados: LoteValidade[] = await db.estoqueLote.findMany({
      where: { quantidade: { gt: 0 } },
      select: { id: true, produto_id: true, quantidade: true, validade: true, entrada_em: true, visto_em: true }
    });

    // Confere cada produto contra o saldo da estante, sem gravar (a gravação acontece nas saídas e entradas).
    const produtosComLote = [...new Set(lotesGravados.map((l) => l.produto_id))];
    const estoques = await db.estoqueItem.findMany({
      where: { produto_id: { in: produtosComLote } },
      select: { produto_id: true, presentes: true }
    });
    const presentesPorProduto = new Map<string, number>(estoques.map((e: { produto_id: string; presentes: number }) => [e.produto_id, e.presentes]));
    const lotes = produtosComLote.flatMap((produtoId) =>
      reconciliarLotes(
        lotesGravados.filter((l) => l.produto_id === produtoId),
        presentesPorProduto.get(produtoId) ?? 0,
        hoje,
        produtoId,
        dias
      ).lotes
    );
    const cartao = montarCartaoValidades(lotes, hoje, dias);

    const produtoIds = [...new Set([...cartao.vencidos, ...cartao.vencem_em_breve].map((i) => i.produto_id))];
    const produtos = await db.produto.findMany({ where: { id: { in: produtoIds } }, select: { id: true, nome: true } });
    const nomePorId = new Map(produtos.map((p: { id: string; nome: string }) => [p.id, p.nome]));
    const comNome = <T extends { produto_id: string; validade: string }>(i: T) => ({
      ...i,
      produto_nome: nomePorId.get(i.produto_id) ?? 'Produto',
      validade_br: dataIsoParaBr(i.validade)
    });

    return {
      hoje,
      dias_aviso: dias,
      vencidos: cartao.vencidos.map(comNome),
      vencem_em_breve: cartao.vencem_em_breve.map(comNome),
      vistos_aguardando: cartao.vistos_aguardando,
      sem_data: cartao.sem_data
    };
  });

  /**
   * GET /api/validades/aviso?produto_id=&quantidade= — o que a venda/reserva vai tirar dos lotes.
   * Usado pela tela de venda para mostrar "Este lote vence em DD/MM/AAAA" antes de confirmar.
   */
  fastify.get<{ Querystring: { produto_id?: string; quantidade?: string } }>(
    '/api/validades/aviso',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const produtoId = (request.query.produto_id ?? '').trim();
      const quantidade = Number.parseInt(request.query.quantidade ?? '1', 10);
      if (!produtoId || !Number.isInteger(quantidade) || quantidade <= 0) {
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(400, 'PARAMETROS_INVALIDOS', 'Parâmetros Inválidos', 'Informe produto_id e uma quantidade maior que zero.')
        );
      }
      const db = request.tenantPrisma;
      const hoje = hojeNoFuso();
      const lotesGravados = await lerLotes(db, produtoId);
      if (lotesGravados.length === 0) {
        return { produto_id: produtoId, acompanhado: false, aviso: null, vencidas: 0 };
      }
      const estoque = await db.estoqueItem.findFirst({ where: { produto_id: produtoId }, select: { presentes: true } });
      const lotes = reconciliarLotes(lotesGravados, estoque?.presentes ?? 0, hoje, produtoId).lotes;
      const plano = planejarSaida(lotes, quantidade, hoje);
      return {
        produto_id: produtoId,
        acompanhado: true,
        vencidas: plano.vencidas_fora,
        aviso: plano.aviso
          ? { validade: plano.aviso.validade, validade_br: dataIsoParaBr(plano.aviso.validade), dias: plano.aviso.dias }
          : null
      };
    }
  );

  /** POST /api/validades/lotes/:id/visto — "Já vi": tira do cartão até o dia em que o lote vence. */
  fastify.post<{ Params: { id: string } }>(
    '/api/validades/lotes/:id/visto',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const lote = await request.tenantPrisma.estoqueLote.findFirst({ where: { id: request.params.id } });
      if (!lote) {
        return reply.status(404).type('application/problem+json').send(
          createProblemDetails(404, 'NOT_FOUND', 'Lote Não Encontrado', 'O lote não existe ou não pertence a esta operação.')
        );
      }
      const hoje = hojeNoFuso();
      await request.tenantPrisma.estoqueLote.update({ where: { id: lote.id }, data: { visto_em: hoje } });
      return reply.status(200).send({ id: lote.id, visto_em: hoje });
    }
  );

  /**
   * POST /api/validades/lotes/:id/baixa — baixa de perda do lote vencido (FR-051).
   * Tira da estante e da pronta-entrega, grava MovimentacaoEstoque 'BAIXA_VENCIDO' e não mexe em contas.
   * Unidades reservadas precisam ter a reserva resolvida antes (409).
   */
  fastify.post<{ Params: { id: string } }>(
    '/api/validades/lotes/:id/baixa',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const session = request.session!;
      const hoje = hojeNoFuso();
      const encontrado = await request.tenantPrisma.estoqueLote.findFirst({ where: { id: request.params.id } });
      if (!encontrado) {
        return reply.status(404).type('application/problem+json').send(
          createProblemDetails(404, 'NOT_FOUND', 'Lote Não Encontrado', 'O lote não existe ou não pertence a esta operação.')
        );
      }

      try {
        const resultado = await (request.tenantPrisma as any).$transaction(async (tx: any) => {
          await travarEstoque(tx, session.operacaoId, encontrado.produto_id);
          const estoqueDb = await tx.estoqueItem.findFirst({ where: { produto_id: encontrado.produto_id } });
          if (!estoqueDb) {
            throw new DomainError(createProblemDetails(409, 'ESTOQUE_INEXISTENTE', 'Estoque Inexistente', 'Este produto não tem estoque na estante.'));
          }
          // Deixa os lotes em dia com a estante antes de ler a quantidade do lote.
          await sincronizarLotes(tx, session.operacaoId, encontrado.produto_id, estoqueDb.presentes, hoje);
          const lote = await tx.estoqueLote.findFirst({ where: { id: encontrado.id } });
          if (!lote || lote.quantidade <= 0) {
            throw new DomainError(createProblemDetails(409, 'LOTE_VAZIO', 'Lote Sem Unidades', 'Este lote já não tem unidades na estante.'));
          }
          if (situacaoValidade(lote.validade, hoje) !== 'VENCIDO') {
            throw new DomainError(
              createProblemDetails(409, 'LOTE_NAO_VENCIDO', 'Lote Não Vencido', 'Só dá para dar baixa de perda em lote vencido.')
            );
          }

          const item = new EstoqueItem({
            id: estoqueDb.id,
            operacaoId: session.operacaoId,
            produtoId: estoqueDb.produto_id,
            presentes: estoqueDb.presentes,
            reservados: estoqueDb.reservados,
            prontaEntrega: estoqueDb.pronta_entrega
          });
          item.baixarPerda(lote.quantidade);

          await tx.estoqueItem.update({
            where: { id: item.id },
            data: { presentes: item.presentes, reservados: item.reservados, pronta_entrega: item.prontaEntrega }
          });
          await tx.estoqueLote.update({ where: { id: lote.id }, data: { quantidade: 0 } });

          const produto = await tx.produto.findUnique({ where: { id: estoqueDb.produto_id }, select: { nome: true } });
          const detalhes = `Baixa de ${lote.quantidade} unidade(s) vencida(s) em ${dataIsoParaBr(lote.validade)}`;
          await tx.movimentacaoEstoque.create({
            data: {
              id: gerarUuidV7(),
              operacao_id: session.operacaoId,
              produto_id: estoqueDb.produto_id,
              estoque_item_id: item.id,
              tipo: 'BAIXA_VENCIDO',
              quantidade: lote.quantidade,
              presentes_anterior: estoqueDb.presentes,
              presentes_posterior: item.presentes,
              reservados_anterior: estoqueDb.reservados,
              reservados_posterior: item.reservados,
              pronta_entrega_anterior: estoqueDb.pronta_entrega,
              pronta_entrega_posterior: item.prontaEntrega,
              compra_id: null,
              operador_id: session.operadorId,
              operador_nome: session.operadorNome,
              detalhes
            }
          });
          await tx.registroAuditoria.create({
            data: {
              id: gerarUuidV7(),
              operacao_id: session.operacaoId,
              operador_id: session.operadorId,
              operador_nome: session.operadorNome,
              acao: 'BAIXA_LOTE_VENCIDO',
              detalhes: JSON.stringify({
                lote_id: lote.id,
                produto_id: estoqueDb.produto_id,
                produto_nome: produto?.nome,
                quantidade: lote.quantidade,
                validade: lote.validade
              })
            }
          });
          return { lote_id: lote.id, quantidade: lote.quantidade, presentes: item.presentes, pronta_entrega: item.prontaEntrega };
        });
        return reply.status(200).send(resultado);
      } catch (error) {
        if (error instanceof DomainError) {
          return reply.status(error.problem.status).type('application/problem+json').send(error.problem);
        }
        throw error;
      }
    }
  );
};
