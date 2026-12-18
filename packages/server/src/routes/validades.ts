import type { FastifyPluginAsync } from 'fastify';
import { createProblemDetails, dataIsoParaBr, hojeNoFuso, montarCartaoValidades } from '@consultorasync/core';

/**
 * Validade por lote (FR-050, FR-051) — BASE PARA MODIFICAÇÃO.
 * O cartão é calculado ao abrir a tela Hoje (não há tarefa agendada no servidor gratuito).
 */
export const validadesRoutes: FastifyPluginAsync = async (fastify) => {
  /** GET /api/validades — cartão "Validades" da tela Hoje. ?dias=1..30 (padrão 7). */
  fastify.get<{ Querystring: { dias?: string } }>('/api/validades', { preHandler: fastify.requireSession }, async (request) => {
    const db = request.tenantPrisma;
    const hoje = hojeNoFuso();
    const dias = Math.min(30, Math.max(1, Number.parseInt(request.query.dias ?? '7', 10) || 7));

    const lotes = await db.estoqueLote.findMany({
      where: { quantidade: { gt: 0 } },
      select: { id: true, produto_id: true, quantidade: true, validade: true, entrada_em: true, visto_em: true }
    });
    const cartao = montarCartaoValidades(lotes, hoje, dias);

    const produtoIds = [...new Set([...cartao.vencidos, ...cartao.vencem_em_breve].map((i) => i.produto_id))];
    const produtos = await db.produto.findMany({ where: { id: { in: produtoIds } }, select: { id: true, nome: true } });
    const nomePorId = new Map(produtos.map((p) => [p.id, p.nome]));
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

  // TODO (próximos passos, ver LEIA-ME-VALIDADE.md):
  // - POST /api/validades/lotes/:id/baixa — baixa de perda do lote vencido (tira de presentes/pronta-entrega
  //   e grava MovimentacaoEstoque tipo 'BAIXA_VENCIDO', sem mexer em contas).
  // - Venda/reserva/entrega: usar planejarSaida() do core para escolher os lotes (FEFO) e mostrar o aviso.
};
