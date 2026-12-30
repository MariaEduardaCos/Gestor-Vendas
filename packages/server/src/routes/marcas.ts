import type { FastifyPluginAsync } from 'fastify';
import {
  Marca,
  Produto,
  chaveMarca,
  chavesMarca,
  gerarUuidV7,
  percentualSugeridoMarca,
  createProblemDetails
} from '@consultorasync/core';
import { carregarCatalogoAutomatico, sincronizarCatalogosAutomaticos } from '../services/catalogo-marca.js';
import { ehCustoRealOuManual } from '../services/custo-produto.js';

interface MarcaBody {
  nome: string;
  percentual_padrao?: number | null;
  pedido_minimo_centavos?: number | null;
  /** Nível/segmentação da revendedora na marca (ex.: "Ouro" na Natura/Avon), para o percentual de referência. */
  nivel?: string | null;
}

interface MarcasQuery {
  busca?: string;
  q?: string;
}

export const marcasRoutes: FastifyPluginAsync = async (fastify) => {
  // POST /api/marcas - Cadastrar nova marca
  fastify.post<{ Body: MarcaBody }>(
    '/api/marcas',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { nome, percentual_padrao, pedido_minimo_centavos, nivel } = request.body || {};
      const session = request.session!;
      // Sem percentual informado, marca conhecida entra com o de referência (por nível, quando houver).
      // Percentual informado/ajustado pela revendedora nunca é sobrescrito (issue #32).
      const percentualEfetivo = percentual_padrao ?? percentualSugeridoMarca(nome, nivel);

      let marcaDomain: Marca;
      try {
        marcaDomain = new Marca({
          id: gerarUuidV7(),
          operacaoId: session.operacaoId,
          nome,
          percentualPadrao: percentualEfetivo,
          pedidoMinimoCentavos: pedido_minimo_centavos
        });
      } catch (err: any) {
        if (err.problem) {
          return reply.status(err.problem.status).type('application/problem+json').send(err.problem);
        }
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(400, 'BAD_REQUEST', 'Dados Inválidos', err.message || 'Erro ao validar marca.')
        );
      }

      const marca = await request.tenantPrisma.marca.create({
        data: {
          id: marcaDomain.id,
          operacao_id: session.operacaoId,
          nome: marcaDomain.nome,
          percentual_padrao: marcaDomain.percentualPadrao,
          pedido_minimo_centavos: marcaDomain.pedidoMinimoCentavos,
          criado_em: new Date(marcaDomain.criadoEm),
          atualizado_em: new Date(marcaDomain.atualizadoEm)
        }
      });

      // Auditoria nominal com operador e timestamp UTC (NFR-003)
      await request.tenantPrisma.registroAuditoria.create({
        data: {
          id: gerarUuidV7(),
          operacao_id: session.operacaoId,
          operador_id: session.operadorId,
          operador_nome: session.operadorNome,
          acao: 'CADASTRAR_MARCA',
          detalhes: `Cadastro de marca: ${marca.nome} com percentual padrão: ${marca.percentual_padrao ?? 'Nenhum'}% (ID: ${marca.id})`,
          criado_em: new Date()
        }
      });

      // Catálogo oficial/compartilhado disponível carrega na mesma ação, sem clique extra (issue #32).
      // Marca sem catálogo disponível não promete automático: catalogo_automatico vem null e o
      // caminho manual continua. Falha na carga não desfaz a marca; vem sinalizada na resposta.
      let catalogoAutomatico: Record<string, unknown> | null = null;
      let catalogoCiclo: string | null = null;
      try {
        const resumo = await carregarCatalogoAutomatico(
          request.tenantPrisma,
          { operacaoId: session.operacaoId, operadorId: session.operadorId, operadorNome: session.operadorNome },
          marca
        );
        if (resumo) {
          catalogoCiclo = resumo.ciclo;
          catalogoAutomatico = {
            carregado: true,
            ciclo: resumo.ciclo,
            oficial: resumo.oficial,
            novos: resumo.novos,
            precos_alterados: resumo.precos_alterados,
            sem_mudanca: resumo.sem_mudanca
          };
        }
      } catch (err: any) {
        catalogoAutomatico = { carregado: false, erro: err?.message || 'Falha ao carregar o catálogo automaticamente.' };
      }

      return reply.status(201).send({
        id: marca.id,
        operacao_id: marca.operacao_id,
        nome: marca.nome,
        percentual_padrao: marca.percentual_padrao,
        pedido_minimo_centavos: marca.pedido_minimo_centavos,
        catalogo_ciclo: catalogoCiclo,
        catalogo_automatico: catalogoAutomatico,
        criado_em: marca.criado_em.toISOString(),
        atualizado_em: marca.atualizado_em.toISOString()
      });
    }
  );

  // POST /api/marcas/catalogo-automatico/sincronizar - catálogo entra sozinho, sem botão manual (issues #32/#42).
  // A tela de marcas chama ao abrir; preserva percentual ajustado, códigos e fotos aprendidos.
  fastify.post(
    '/api/marcas/catalogo-automatico/sincronizar',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const session = request.session!;
      const atualizadas = await sincronizarCatalogosAutomaticos(request.tenantPrisma, {
        operacaoId: session.operacaoId,
        operadorId: session.operadorId,
        operadorNome: session.operadorNome
      });
      return reply.status(200).send({ atualizadas });
    }
  );

  // GET /api/marcas - Listar marcas da operação ativa
  fastify.get<{ Querystring: MarcasQuery }>(
    '/api/marcas',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const termo = (request.query.busca || request.query.q || '').trim();

      const marcas = await request.tenantPrisma.marca.findMany({
        where: termo.length > 0
          ? {
              nome: { contains: termo, mode: 'insensitive' }
            }
          : {},
        orderBy: { nome: 'asc' },
        include: { _count: { select: { produtos: true } } }
      });

      // Quantos produtos o catálogo compartilhado tem para cada marca (tabela global, sem dados da operação)
      const chaves = marcas.flatMap((m) => chavesMarca(m.nome));
      const grupos = await fastify.prisma.produtoReferencia.groupBy({
        by: ['marca_chave', 'origem', 'ciclo'],
        where: { marca_chave: { in: chaves } },
        _count: { _all: true },
        _max: { atualizado_em: true }
      });
      // Com carga oficial, vale a campanha oficial mais recente; sem ela, tudo o que foi compartilhado.
      const referencia = (chave: string) => {
        // Alias unificado (issue #47): grupos gravados "o.u.i paris" contam para a marca "O.U.i".
        const daMarca = grupos.filter((g) => chaveMarca(g.marca_chave) === chave);
        const oficiais = daMarca.filter((g) => g.origem === 'OFICIAL');
        if (oficiais.length === 0) return { quantidade: daMarca.reduce((t, g) => t + g._count._all, 0), cicloOficial: null as string | null };
        const atual = oficiais.reduce((m, g) => ((g._max.atualizado_em ?? 0) > (m._max.atualizado_em ?? 0) ? g : m));
        const quantidade = oficiais.filter((g) => g.ciclo === atual.ciclo).reduce((t, g) => t + g._count._all, 0);
        return { quantidade, cicloOficial: atual.ciclo };
      };

      return reply.status(200).send(
        marcas.map((m) => ({
          catalogo_compartilhado_quantidade: referencia(chaveMarca(m.nome)).quantidade,
          /** Ciclo da carga oficial disponível para esta marca (null se só houver lista das revendedoras). */
          catalogo_oficial_ciclo: referencia(chaveMarca(m.nome)).cicloOficial,
          id: m.id,
          operacao_id: m.operacao_id,
          nome: m.nome,
          percentual_padrao: m.percentual_padrao,
          pedido_minimo_centavos: m.pedido_minimo_centavos,
          catalogo_ciclo: m.catalogo_ciclo,
          catalogo_atualizado_em: m.catalogo_atualizado_em?.toISOString() ?? null,
          quantidade_produtos: m._count.produtos,
          criado_em: m.criado_em.toISOString(),
          atualizado_em: m.atualizado_em.toISOString()
        }))
      );
    }
  );

  // GET /api/marcas/:id - Obter detalhes da marca
  fastify.get<{ Params: { id: string } }>(
    '/api/marcas/:id',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { id } = request.params;

      const marca = await request.tenantPrisma.marca.findUnique({
        where: { id }
      });

      if (!marca) {
        return reply.status(404).type('application/problem+json').send(
          createProblemDetails(
            404,
            'NOT_FOUND',
            'Marca Não Encontrada',
            'A marca solicitada não existe ou não pertence a esta operação.'
          )
        );
      }

      return reply.status(200).send({
        id: marca.id,
        operacao_id: marca.operacao_id,
        nome: marca.nome,
        percentual_padrao: marca.percentual_padrao,
        pedido_minimo_centavos: marca.pedido_minimo_centavos,
        criado_em: marca.criado_em.toISOString(),
        atualizado_em: marca.atualizado_em.toISOString()
      });
    }
  );

  // PUT /api/marcas/:id - Atualizar marca
  fastify.put<{ Params: { id: string }; Body: MarcaBody }>(
    '/api/marcas/:id',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { id } = request.params;
      const { nome, percentual_padrao, pedido_minimo_centavos, nivel } = request.body || {};
      const session = request.session!;
      // Sem percentual informado, marca conhecida entra com o de referência (por nível, quando houver).
      // Percentual informado/ajustado pela revendedora nunca é sobrescrito (issue #32).
      const percentualEfetivo = percentual_padrao ?? percentualSugeridoMarca(nome, nivel);

      const existente = await request.tenantPrisma.marca.findUnique({
        where: { id }
      });

      if (!existente) {
        return reply.status(404).type('application/problem+json').send(
          createProblemDetails(
            404,
            'NOT_FOUND',
            'Marca Não Encontrada',
            'A marca solicitada não existe ou não pertence a esta operação.'
          )
        );
      }

      let marcaDomain: Marca;
      try {
        marcaDomain = new Marca({
          id: existente.id,
          operacaoId: existente.operacao_id,
          nome: existente.nome,
          percentualPadrao: existente.percentual_padrao,
          pedidoMinimoCentavos: existente.pedido_minimo_centavos,
          criadoEm: existente.criado_em.toISOString(),
          atualizadoEm: existente.atualizado_em.toISOString()
        });

        marcaDomain.atualizar({
          nome,
          percentualPadrao: percentualEfetivo,
          pedidoMinimoCentavos: pedido_minimo_centavos
        });
      } catch (err: any) {
        if (err.problem) {
          return reply.status(err.problem.status).type('application/problem+json').send(err.problem);
        }
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(400, 'BAD_REQUEST', 'Dados Inválidos', err.message || 'Erro ao atualizar marca.')
        );
      }

      const atualizada = await request.tenantPrisma.marca.update({
        where: { id },
        data: {
          nome: marcaDomain.nome,
          percentual_padrao: marcaDomain.percentualPadrao,
          pedido_minimo_centavos: marcaDomain.pedidoMinimoCentavos,
          atualizado_em: new Date()
        }
      });

      // Comissão nova vale na hora para as estimativas dos produtos da marca (issue #43);
      // custo informado manualmente nunca é sobrescrito.
      if (atualizada.percentual_padrao !== null && atualizada.percentual_padrao !== existente.percentual_padrao) {
        const produtos = await request.tenantPrisma.produto.findMany({
          where: { marca_id: atualizada.id },
          select: { id: true, preco_venda_centavos: true, proveniencia_custo: true }
        });
        for (const produto of produtos) {
          // Custo real de documento/manual nunca é sobrescrito pela estimativa nova.
          if (ehCustoRealOuManual(produto.proveniencia_custo)) continue;
          const { custoCentavos, provenienciaCusto } = Produto.calcularCusto(produto.preco_venda_centavos, {
            percentualDescontoMarca: atualizada.percentual_padrao
          });
          await request.tenantPrisma.produto.updateMany({
            where: { id: produto.id, operacao_id: session.operacaoId },
            data: { custo_centavos: custoCentavos, proveniencia_custo: provenienciaCusto }
          });
        }
      }

      if (atualizada.percentual_padrao === null && existente.percentual_padrao !== null) {
        // Percentual removido (marca sem referência): estimativa velha não fica fingindo
        // precisão — volta a desconhecido; custo real/manual não é tocado.
        await request.tenantPrisma.produto.updateMany({
          where: { marca_id: atualizada.id, operacao_id: session.operacaoId, proveniencia_custo: 'ESTIMADO_PERCENTUAL' },
          data: { custo_centavos: null, proveniencia_custo: 'DESCONHECIDO' }
        });
      }

      // Auditoria nominal com operador e timestamp UTC
      await request.tenantPrisma.registroAuditoria.create({
        data: {
          id: gerarUuidV7(),
          operacao_id: session.operacaoId,
          operador_id: session.operadorId,
          operador_nome: session.operadorNome,
          acao: 'EDITAR_MARCA',
          detalhes: `Edição de marca: ${atualizada.nome} (ID: ${atualizada.id})`,
          criado_em: new Date()
        }
      });

      return reply.status(200).send({
        id: atualizada.id,
        operacao_id: atualizada.operacao_id,
        nome: atualizada.nome,
        percentual_padrao: atualizada.percentual_padrao,
        pedido_minimo_centavos: atualizada.pedido_minimo_centavos,
        criado_em: atualizada.criado_em.toISOString(),
        atualizado_em: atualizada.atualizado_em.toISOString()
      });
    }
  );

  // DELETE /api/marcas/:id - Excluir marca
  fastify.delete<{ Params: { id: string } }>(
    '/api/marcas/:id',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { id } = request.params;
      const session = request.session!;

      const existente = await request.tenantPrisma.marca.findUnique({
        where: { id }
      });

      if (!existente) {
        return reply.status(404).type('application/problem+json').send(
          createProblemDetails(
            404,
            'NOT_FOUND',
            'Marca Não Encontrada',
            'A marca solicitada não existe ou não pertence a esta operação.'
          )
        );
      }

      await request.tenantPrisma.marca.delete({
        where: { id }
      });

      // Auditoria de exclusão
      await request.tenantPrisma.registroAuditoria.create({
        data: {
          id: gerarUuidV7(),
          operacao_id: session.operacaoId,
          operador_id: session.operadorId,
          operador_nome: session.operadorNome,
          acao: 'EXCLUIR_MARCA',
          detalhes: `Exclusão de marca: ${existente.nome} (ID: ${existente.id})`,
          criado_em: new Date()
        }
      });

      return reply.status(200).send({
        id: existente.id,
        sucesso: true,
        mensagem: 'Marca excluída com sucesso.'
      });
    }
  );
};
