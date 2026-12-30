import type { FastifyPluginAsync } from 'fastify';
import {
  createProblemDetails,
  normalizarTexto,
  classificarCodigo,
  variantesCodigoBarras,
  type LinhaCatalogo
} from '@consultorasync/core';
import { listarSugestoes, usarReferencia, ReferenciaNaoEncontrada } from '../services/catalogo-virtual.js';
import { ErroCodigoProduto } from '../services/produto-codigos.js';
import {
  aplicarCatalogoMarca,
  catalogoDisponivelParaMarca,
  planejarCatalogoMarca
} from '../services/catalogo-marca.js';

export { referenciasDaCampanhaAtual, contribuirCatalogoCompartilhado } from '../services/catalogo-marca.js';

interface ImportarCatalogoBody {
  ciclo: string;
  itens: LinhaCatalogo[];
  /** true: só calcula a prévia, sem gravar nada. */
  simular?: boolean;
  /** Contribuir com o catálogo compartilhado (só nome, variante, código e preço). Padrão: sim. */
  compartilhar?: boolean;
}

const MAX_ITENS = 2000;

export const catalogoRoutes: FastifyPluginAsync = async (fastify) => {
  // GET /api/catalogo/sugestoes — catálogo da campanha das marcas da conta (catálogo virtual:
  // nada é copiado; produto_id diz quais a revendedora já tem)
  fastify.get<{ Querystring: { q?: string; marca_id?: string; pagina?: string; limite?: string } }>(
    '/api/catalogo/sugestoes',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { q, marca_id, pagina, limite } = request.query;
      const resultado = await listarSugestoes(fastify.prisma, request.session!.operacaoId, {
        q,
        marcaId: marca_id?.trim() || undefined,
        pagina: pagina ? Number(pagina) : undefined,
        limite: limite ? Number(limite) : undefined
      });
      if (!resultado) {
        return reply.status(404).type('application/problem+json').send(
          createProblemDetails(404, 'MARCA_NAO_ENCONTRADA', 'Marca Não Encontrada', 'A marca não existe ou não pertence a esta operação.')
        );
      }
      return reply.send(resultado);
    }
  );

  // POST /api/catalogo/sugestoes/:id/usar — traz o item do catálogo para a conta (ou devolve o que ela já tem)
  fastify.post<{ Params: { id: string }; Body: { codigo?: string } }>(
    '/api/catalogo/sugestoes/:id/usar',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const session = request.session!;
      try {
        const { produto, criado } = await usarReferencia(
          fastify.prisma,
          { operacaoId: session.operacaoId, operadorId: session.operadorId, operadorNome: session.operadorNome },
          request.params.id,
          // Código bipado/digitado que levou à sugestão: fica guardado no produto.
          request.body?.codigo
        );
        return reply.status(criado ? 201 : 200).send(produto);
      } catch (e) {
        if (e instanceof ErroCodigoProduto) {
          return reply.status(e.status).type('application/problem+json').send(createProblemDetails(e.status, e.tipo, e.titulo, e.message));
        }
        if (e instanceof ReferenciaNaoEncontrada) {
          return reply.status(404).type('application/problem+json').send(
            createProblemDetails(404, 'NOT_FOUND', 'Produto fora do catálogo', e.message)
          );
        }
        throw e;
      }
    }
  );

  // POST /api/marcas/:id/catalogo — carrega o catálogo do ciclo da marca (prévia ou aplicação)
  fastify.post<{ Params: { id: string }; Body: ImportarCatalogoBody }>(
    '/api/marcas/:id/catalogo',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const session = request.session!;
      const { ciclo, itens, simular, compartilhar = false } = request.body || ({} as ImportarCatalogoBody);
      const cicloLimpo = (ciclo ?? '').trim();

      const invalido = (detalhe: string) =>
        reply.status(400).type('application/problem+json').send(createProblemDetails(400, 'BAD_REQUEST', 'Catálogo inválido', detalhe));

      if (!cicloLimpo) return invalido('Informe o ciclo ou campanha do catálogo (ex.: "Ciclo 17/2026").');
      if (!Array.isArray(itens) || itens.length === 0) return invalido('O catálogo não tem nenhum produto.');
      if (itens.length > MAX_ITENS) return invalido(`O catálogo pode ter no máximo ${MAX_ITENS} produtos por vez.`);
      for (const [i, it] of itens.entries()) {
        if (!it?.nome?.trim() || !Number.isInteger(it.precoVendaCentavos) || it.precoVendaCentavos <= 0) {
          return invalido(`Produto ${i + 1}: nome e preço positivo em centavos são obrigatórios.`);
        }
      }

      const marca = await request.tenantPrisma.marca.findUnique({ where: { id: request.params.id } });
      if (!marca) {
        return reply.status(404).type('application/problem+json').send(
          createProblemDetails(404, 'MARCA_NAO_ENCONTRADA', 'Marca Não Encontrada', 'A marca não existe ou não pertence a esta operação.')
        );
      }

      const ctx = { operacaoId: session.operacaoId, operadorId: session.operadorId, operadorNome: session.operadorNome };
      if (simular) {
        const { resumo } = await planejarCatalogoMarca(request.tenantPrisma, marca, itens);
        return reply.status(200).send({ ciclo: cicloLimpo, ...resumo, aplicado: false });
      }

      const resumo = await aplicarCatalogoMarca(request.tenantPrisma, ctx, marca, cicloLimpo, itens, { compartilhar });
      return reply.status(200).send({ ...resumo, aplicado: true });
    }
  );

  // GET /api/marcas/:id/catalogo-compartilhado — lista de referência da marca, montada por outras revendedoras
  fastify.get<{ Params: { id: string } }>(
    '/api/marcas/:id/catalogo-compartilhado',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const marca = await request.tenantPrisma.marca.findUnique({ where: { id: request.params.id } });
      if (!marca) {
        return reply.status(404).type('application/problem+json').send(
          createProblemDetails(404, 'MARCA_NAO_ENCONTRADA', 'Marca Não Encontrada', 'A marca não existe ou não pertence a esta operação.')
        );
      }
      const disponivel = await catalogoDisponivelParaMarca(request.tenantPrisma, marca.nome);
      return reply.send({
        marca_nome: marca.nome,
        ciclo: disponivel?.ciclo ?? null,
        oficial: disponivel?.oficial ?? false,
        atualizado_em: disponivel?.atualizado_em ?? null,
        quantidade: disponivel?.itens.length ?? 0,
        itens: disponivel?.itens ?? []
      });
    }
  );

  // GET /api/catalogo-compartilhado/codigo/:codigo — sugestão para código desconhecido.
  // Código de barras: busca em todas as marcas. Código da revista (curto, repete entre marcas):
  // só nas marcas que esta revendedora vende.
  fastify.get<{ Params: { codigo: string } }>(
    '/api/catalogo-compartilhado/codigo/:codigo',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const c = classificarCodigo(request.params.codigo);
      let refs;
      if (c.tipo === 'BARRAS') {
        refs = await fastify.prisma.produtoReferencia.findMany({ where: { codigo_barras: { in: variantesCodigoBarras(c.valor) } }, take: 5 });
      } else if (c.tipo === 'REVISTA') {
        const marcas = await request.tenantPrisma.marca.findMany({ select: { nome: true } });
        const chaves = marcas.map((m) => normalizarTexto(m.nome));
        refs = chaves.length
          ? await fastify.prisma.produtoReferencia.findMany({ where: { codigo_revista: c.valor, marca_chave: { in: chaves } }, take: 5 })
          : [];
      } else {
        return reply.send([]);
      }
      return reply.send(
        refs.map((r) => ({
          referencia_id: r.id,
          marca_nome: r.marca_nome,
          nome: r.nome,
          variante: r.variante,
          codigo_barras: r.codigo_barras,
          codigo_revista: r.codigo_revista,
          imagem_url: r.imagem_url,
          preco_sugerido_centavos: r.preco_sugerido_centavos,
          ciclo: r.ciclo,
          oficial: r.origem === 'OFICIAL'
        }))
      );
    }
  );
};
