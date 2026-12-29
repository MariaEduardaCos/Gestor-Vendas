import type { FastifyPluginAsync } from 'fastify';
import {
  Produto,
  gerarUuidV7,
  createProblemDetails,
  planejarImportacaoCatalogo,
  chaveProdutoCatalogo,
  normalizarTexto,
  classificarCodigo,
  variantesCodigoBarras,
  type LinhaCatalogo
} from '@consultorasync/core';
import type { PrismaClient } from '@prisma/client';
import { imagemSegura } from '../services/consulta-online.js';
import { listarSugestoes, usarReferencia, ReferenciaNaoEncontrada } from '../services/catalogo-virtual.js';
import { acharReferenciaExistente } from '../services/catalogo-oficial.js';
import { ErroCodigoProduto, sincronizarCodigosDoEspelho } from '../services/produto-codigos.js';

interface ImportarCatalogoBody {
  ciclo: string;
  itens: LinhaCatalogo[];
  /** true: só calcula a prévia, sem gravar nada. */
  simular?: boolean;
  /** Contribuir com o catálogo compartilhado (só nome, variante, código e preço). Padrão: sim. */
  compartilhar?: boolean;
}

const MAX_ITENS = 2000;


/**
 * Prioridade máxima da foto do catálogo (decisão da Maria, 29/12/2026; ADR 0003):
 * se a linha do ciclo traz imagem, ela volta a ser a exibida mesmo havendo upload
 * próprio — o upload não é apagado, fica preservado em imagem_anterior_url.
 * Sem imagem na linha, a foto atual (upload ou catálogo) fica como está.
 */
export function fotoDoCiclo(
  atual: { imagem_url: string | null; imagem_origem: string | null; imagem_anterior_url: string | null },
  imagemLinha: string | null
): { imagem_url: string | null; imagem_origem: string | null; imagem_anterior_url: string | null } {
  if (!imagemLinha) {
    return { imagem_url: atual.imagem_url, imagem_origem: atual.imagem_origem, imagem_anterior_url: atual.imagem_anterior_url };
  }
  return {
    imagem_url: imagemLinha,
    imagem_origem: 'CATALOGO',
    imagem_anterior_url: atual.imagem_origem === 'UPLOAD' ? atual.imagem_url : atual.imagem_anterior_url
  };
}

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

      const existentes = await request.tenantPrisma.produto.findMany({ where: { marca_id: marca.id }, include: { codigos: { select: { tipo: true, valor: true } } } });
      const acoes = planejarImportacaoCatalogo(
        existentes.map((p) => ({
          id: p.id,
          nome: p.nome,
          variante: p.variante,
          codigoBarras: p.codigo_barras,
          codigoRevista: p.codigo_revista,
          codigos: p.codigos as Array<{ tipo: 'EAN' | 'REVISTA' | 'SKU_MARCA' | 'INTERNO'; valor: string }>,
          precoVendaCentavos: p.preco_venda_centavos
        })),
        itens
      );

      // Produtos da marca que vieram de um catálogo e não aparecem neste: ficam "fora do ciclo".
      const tocados = new Set(acoes.flatMap((a) => (a.tipo === 'CRIAR' ? [] : [a.produtoId])));
      const foraDoCiclo = existentes.filter((p) => p.ciclo_catalogo && !tocados.has(p.id));

      const resumo = {
        ciclo: cicloLimpo,
        novos: acoes.filter((a) => a.tipo === 'CRIAR').length,
        precos_alterados: acoes.filter((a) => a.tipo === 'ATUALIZAR_PRECO').length,
        sem_mudanca: acoes.filter((a) => a.tipo === 'SEM_MUDANCA').length,
        fora_do_ciclo: foraDoCiclo.length,
        fora_do_ciclo_nomes: foraDoCiclo.slice(0, 20).map((p) => (p.variante ? `${p.nome} — ${p.variante}` : p.nome)),
        acoes: acoes.map((a) => ({
          tipo: a.tipo,
          nome: a.linha.nome,
          variante: a.linha.variante,
          codigo_barras: a.linha.codigoBarras,
          codigo_revista: a.linha.codigoRevista ?? null,
          preco_venda_centavos: a.linha.precoVendaCentavos,
          preco_anterior_centavos: a.tipo === 'ATUALIZAR_PRECO' ? a.precoAnteriorCentavos : null
        }))
      };

      if (simular) return reply.status(200).send({ ...resumo, aplicado: false });

      const porId = new Map(existentes.map((p) => [p.id, p]));
      const agora = new Date();

      await request.tenantPrisma.$transaction(async (tx) => {
        for (const acao of acoes) {
          const { linha } = acao;
          if (acao.tipo === 'CRIAR') {
            const novo = new Produto({
              operacaoId: session.operacaoId,
              marcaId: marca.id,
              nome: linha.nome,
              variante: linha.variante,
              codigoBarras: linha.codigoBarras,
              codigoRevista: linha.codigoRevista,
              precoVendaCentavos: linha.precoVendaCentavos,
              percentualDescontoMarca: marca.percentual_padrao
            });
            await tx.produto.create({
              data: {
                id: novo.id,
                operacao_id: session.operacaoId,
                marca_id: marca.id,
                nome: novo.nome,
                variante: novo.variante,
                codigo_barras: novo.codigoBarras,
                codigo_revista: novo.codigoRevista,
                imagem_url: imagemSegura(linha.imagemUrl),
                imagem_origem: imagemSegura(linha.imagemUrl) ? 'CATALOGO' : null,
                preco_venda_centavos: novo.precoVendaCentavos,
                custo_centavos: novo.custoCentavos,
                proveniencia_custo: novo.provenienciaCusto,
                ciclo_catalogo: cicloLimpo
              }
            });
            await sincronizarCodigosDoEspelho(tx as unknown as PrismaClient, session.operacaoId, { id: novo.id, codigo_barras: novo.codigoBarras, codigo_revista: novo.codigoRevista }, 'CATALOGO');
            continue;
          }

          const atual = porId.get(acao.produtoId)!;
          if (acao.tipo === 'SEM_MUDANCA') {
            await tx.produto.updateMany({
              where: { id: atual.id, operacao_id: session.operacaoId },
              data: {
                ciclo_catalogo: cicloLimpo,
                codigo_barras: atual.codigo_barras ?? linha.codigoBarras,
                codigo_revista: linha.codigoRevista ?? atual.codigo_revista,
                ...fotoDoCiclo(atual, imagemSegura(linha.imagemUrl))
              }
            });
            await sincronizarCodigosDoEspelho(
              tx as unknown as PrismaClient,
              session.operacaoId,
              { id: atual.id, codigo_barras: linha.codigoBarras ?? atual.codigo_barras, codigo_revista: linha.codigoRevista ?? atual.codigo_revista },
              'CATALOGO'
            );
            continue;
          }

          // Preço novo: custo informado manualmente é mantido; estimativa é recalculada pelo percentual da marca.
          const custoManual = atual.proveniencia_custo === 'INFORMADO_MANUAL' ? atual.custo_centavos : null;
          const atualizado = new Produto({
            id: atual.id,
            operacaoId: session.operacaoId,
            marcaId: marca.id,
            nome: atual.nome,
            variante: atual.variante,
            codigoBarras: atual.codigo_barras ?? linha.codigoBarras,
            precoVendaCentavos: linha.precoVendaCentavos,
            custoManualCentavos: custoManual,
            percentualDescontoMarca: custoManual === null ? marca.percentual_padrao : null
          });
          await tx.produto.updateMany({
            where: { id: atual.id, operacao_id: session.operacaoId },
            data: {
              preco_venda_centavos: atualizado.precoVendaCentavos,
              custo_centavos: atualizado.custoCentavos,
              proveniencia_custo: atualizado.provenienciaCusto,
              codigo_barras: atualizado.codigoBarras,
              codigo_revista: linha.codigoRevista ?? atual.codigo_revista,
              ...fotoDoCiclo(atual, imagemSegura(linha.imagemUrl)),
              ciclo_catalogo: cicloLimpo
            }
          });
          await sincronizarCodigosDoEspelho(
            tx as unknown as PrismaClient,
            session.operacaoId,
            { id: atual.id, codigo_barras: linha.codigoBarras ?? atual.codigo_barras, codigo_revista: linha.codigoRevista ?? atual.codigo_revista },
            'CATALOGO'
          );
        }

        await tx.marca.updateMany({
          where: { id: marca.id, operacao_id: session.operacaoId },
          data: { catalogo_ciclo: cicloLimpo, catalogo_atualizado_em: agora }
        });

        if (compartilhar) {
          await contribuirCatalogoCompartilhado(tx as unknown as PrismaClient, marca.nome, cicloLimpo, acoes.map((a) => a.linha));
        }

        await tx.registroAuditoria.create({
          data: {
            id: gerarUuidV7(),
            operacao_id: session.operacaoId,
            operador_id: session.operadorId,
            operador_nome: session.operadorNome,
            acao: 'IMPORTAR_CATALOGO_MARCA',
            detalhes: `Catálogo ${cicloLimpo} da marca ${marca.nome}: ${resumo.novos} novos, ${resumo.precos_alterados} preços alterados, ${resumo.sem_mudanca} sem mudança${compartilhar ? ', compartilhado' : ''}.`,
            criado_em: agora
          }
        });
      });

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
      // Tabela global: consultada pelo cliente base, sem filtro de operação, e só com dados de revista.
      const refs = await fastify.prisma.produtoReferencia.findMany({
        where: { marca_chave: normalizarTexto(marca.nome) },
        orderBy: [{ nome: 'asc' }, { variante: 'asc' }]
      });
      const { itens: lista, oficial } = referenciasDaCampanhaAtual(refs);
      const maisRecente = lista.reduce<(typeof refs)[number] | null>((m, r) => (!m || r.atualizado_em > m.atualizado_em ? r : m), null);
      return reply.send({
        marca_nome: marca.nome,
        ciclo: maisRecente?.ciclo ?? null,
        oficial,
        atualizado_em: maisRecente?.atualizado_em.toISOString() ?? null,
        quantidade: lista.length,
        itens: lista.map((r) => ({
          imagemUrl: r.imagem_url,
          codigoBarras: r.codigo_barras,
          codigoRevista: r.codigo_revista,
          nome: r.nome,
          variante: r.variante,
          precoVendaCentavos: r.preco_sugerido_centavos
        }))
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

/**
 * Lista de referência que vale para a marca: se houver carga oficial, só os produtos da
 * campanha oficial mais recente; senão, tudo o que as revendedoras compartilharam.
 */
export function referenciasDaCampanhaAtual<T extends { origem: string; ciclo: string; atualizado_em: Date }>(refs: T[]): { itens: T[]; oficial: boolean } {
  const oficiais = refs.filter((r) => r.origem === 'OFICIAL');
  if (oficiais.length === 0) return { itens: refs, oficial: false };
  const cicloAtual = oficiais.reduce((m, r) => (r.atualizado_em > m.atualizado_em ? r : m)).ciclo;
  return { itens: oficiais.filter((r) => r.ciclo === cicloAtual), oficial: true };
}

/**
 * Grava/atualiza a referência compartilhada da marca. Nunca leva dados da operação além do catálogo.
 * Dado da carga oficial não é sobrescrito por contribuição do mesmo ciclo (só ganha o código que faltar);
 * contribuição de um ciclo diferente passa a valer, até a próxima carga oficial.
 */
export async function contribuirCatalogoCompartilhado(db: PrismaClient, marcaNome: string, ciclo: string, linhas: LinhaCatalogo[]) {
  const marcaChave = normalizarTexto(marcaNome);
  for (const l of linhas) {
    const chave = chaveProdutoCatalogo(l);
    // Mesma identidade estável da carga oficial: EAN novo enriquece, não duplica.
    const existente = await acharReferenciaExistente(db, marcaChave, l);
    if (!existente) {
      await db.produtoReferencia.create({
        data: {
          id: gerarUuidV7(),
          marca_chave: marcaChave,
          marca_nome: marcaNome,
          chave,
          nome: l.nome,
          variante: l.variante,
          codigo_barras: l.codigoBarras,
          codigo_revista: l.codigoRevista ?? null,
          preco_sugerido_centavos: l.precoVendaCentavos,
          ciclo
        }
      });
      continue;
    }
    const codigosQueFaltam = {
      ...(l.codigoRevista && !existente.codigo_revista ? { codigo_revista: l.codigoRevista } : {}),
      ...(l.codigoBarras && !existente.codigo_barras ? { codigo_barras: l.codigoBarras } : {})
    };
    if (existente.origem === 'OFICIAL' && existente.ciclo === ciclo) {
      await db.produtoReferencia.update({ where: { id: existente.id }, data: { ...codigosQueFaltam, contribuicoes: { increment: 1 } } });
      continue;
    }
    await db.produtoReferencia.update({
      where: { id: existente.id },
      data: {
        nome: l.nome,
        variante: l.variante,
        ...(l.codigoRevista ? { codigo_revista: l.codigoRevista } : {}),
        ...codigosQueFaltam,
        preco_sugerido_centavos: l.precoVendaCentavos,
        ciclo,
        origem: 'COMUNIDADE',
        contribuicoes: { increment: 1 }
      }
    });
  }
}
