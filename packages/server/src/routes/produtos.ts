import type { FastifyPluginAsync } from 'fastify';
import {
  Produto,
  Centavos,
  gerarUuidV7,
  createProblemDetails,
  classificarCodigo,
  digitoVerificadorValido,
  hojeNoFuso,
  type ProvenienciaCusto
} from '@consultorasync/core';
import { consultarCodigoOnline, estadoConsultaOnline, FontesIndisponiveis, imagemSegura } from '../services/consulta-online.js';
import {
  ErroCodigoProduto,
  codigoParaDTO,
  filtroProdutoPorCodigo,
  normalizarCodigoProduto,
  registrarCodigo,
  removerCodigo,
  sincronizarCodigosDoEspelho,
  type FonteCodigo
} from '../services/produto-codigos.js';
import type { PrismaClient } from '@prisma/client';
import { infoCiclo } from '../services/produto-dto.js';
import { ehCustoRealOuManual, infoCustoProduto, percentualEfetivoMarca } from '../services/custo-produto.js';
import { lerPaginacao } from '../lib/validacao.js';
import { buscarImagensProduto, validarImagemConfirmada } from '../services/busca-imagem-web.js';

/** Limite diário de pesquisas online novas por operação (as fontes gratuitas têm cota pequena). */
const LIMITE_PESQUISAS_DIA = 40;
const pesquisasDoDia = new Map<string, { dia: string; quantidade: number }>();

/** Filtro para um código bipado/digitado: espelho ou qualquer código guardado/aprendido. */
function filtroPorCodigo(entrada: string, operacaoId: string) {
  return filtroProdutoPorCodigo(entrada, operacaoId);
}

/** Origens de foto aceitas do cadastro; qualquer outra vira null (tratada como foto já cadastrada). */
const ORIGENS_FOTO = new Set(['CATALOGO', 'ONLINE_CODIGO', 'UPLOAD', 'WEB_NOME']);
const origemFotoValida = (v: string | null | undefined): string | null => (v && ORIGENS_FOTO.has(v) ? v : null);

const problemaCodigo = (reply: any, e: ErroCodigoProduto) =>
  reply.status(e.status).type('application/problem+json').send(createProblemDetails(e.status, e.tipo, e.titulo, e.message));

interface ProdutoBody {
  marca_id?: string | null;
  nome: string;
  variante?: string | null;
  codigo_barras?: string | null;
  codigo_revista?: string | null;
  imagem_url?: string | null;
  imagem_origem?: string | null;
  preco_venda_centavos: number;
  custo_manual_centavos?: number | null;
  custo_centavos?: number | null;
  proveniencia_custo?: ProvenienciaCusto;
}

interface ProdutosQuery {
  busca?: string;
  q?: string;
  codigo_barras?: string;
  marca_id?: string;
  limite?: string;
  deslocamento?: string;
}

// Upload de foto própria custo zero (#29, Supabase Storage).
import {
  FotoInvalida, StorageIndisponivel, apagarFoto, caminhoDaUrlPublica, caminhoFoto,
  configStorage, enviarFoto, validarFoto
} from '../services/foto-produto-storage.js';
import { randomUUID } from 'node:crypto';

export const produtosRoutes: FastifyPluginAsync = async (fastify) => {
  // POST /api/produtos - Cadastrar produto ou variante com cálculo dinâmico de custo
  fastify.post<{ Body: ProdutoBody }>(
    '/api/produtos',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const {
        marca_id,
        nome,
        variante,
        codigo_barras,
        codigo_revista,
        imagem_url,
        imagem_origem,
        preco_venda_centavos,
        custo_manual_centavos,
        custo_centavos,
        proveniencia_custo
      } = request.body || {};
      const session = request.session!;

      let marcaPercentualPadrao: number | null = null;
      let marcaNome: string | null = null;

      if (marca_id && marca_id.trim().length > 0) {
        const marca = await request.tenantPrisma.marca.findUnique({
          where: { id: marca_id.trim() }
        });

        if (!marca) {
          return reply.status(404).type('application/problem+json').send(
            createProblemDetails(
              404,
              'MARCA_NAO_ENCONTRADA',
              'Marca Não Encontrada',
              'A marca selecionada não foi encontrada ou não pertence a esta operação.'
            )
          );
        }

        // Marca conhecida ainda sem percentual: usa (e grava) o de referência dela.
        marcaPercentualPadrao = percentualEfetivoMarca(marca);
        marcaNome = marca.nome;
        if (marca.percentual_padrao === null && marcaPercentualPadrao !== null) {
          await request.tenantPrisma.marca.updateMany({
            where: { id: marca.id, operacao_id: session.operacaoId },
            data: { percentual_padrao: marcaPercentualPadrao }
          });
        }
      }

      let produtoDomain: Produto;
      try {
        produtoDomain = new Produto({
          id: gerarUuidV7(),
          operacaoId: session.operacaoId,
          marcaId: marca_id,
          nome,
          variante,
          codigoBarras: codigo_barras,
          codigoRevista: codigo_revista,
          precoVendaCentavos: preco_venda_centavos,
          custoManualCentavos: custo_manual_centavos,
          percentualDescontoMarca: marcaPercentualPadrao,
          custoCentavos: custo_centavos,
          provenienciaCusto: proveniencia_custo
        });
      } catch (err: any) {
        if (err.problem) {
          return reply.status(err.problem.status).type('application/problem+json').send(err.problem);
        }
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(400, 'BAD_REQUEST', 'Dados Inválidos', err.message || 'Erro ao validar produto.')
        );
      }

      const produto = await request.tenantPrisma.produto.create({
        data: {
          id: produtoDomain.id,
          operacao_id: session.operacaoId,
          marca_id: produtoDomain.marcaId,
          nome: produtoDomain.nome,
          variante: produtoDomain.variante,
          codigo_barras: produtoDomain.codigoBarras,
          codigo_revista: produtoDomain.codigoRevista,
          imagem_url: imagemSegura(imagem_url),
          imagem_origem: imagemSegura(imagem_url) ? origemFotoValida(imagem_origem) : null,
          preco_venda_centavos: produtoDomain.precoVendaCentavos,
          custo_centavos: produtoDomain.custoCentavos,
          proveniencia_custo: produtoDomain.provenienciaCusto,
          criado_em: new Date(produtoDomain.criadoEm),
          atualizado_em: new Date(produtoDomain.atualizadoEm)
        },
        include: {
          marca: true
        }
      });

      // Códigos do cadastro também entram na tabela de códigos (busca/vínculo aprendido).
      await sincronizarCodigosDoEspelho(request.tenantPrisma as unknown as PrismaClient, session.operacaoId, produto, 'CADASTRO');
      const codigosCriado = await request.tenantPrisma.produtoCodigo.findMany({ where: { produto_id: produto.id } });

      // Auditoria nominal com operador e timestamp UTC (NFR-003)
      await request.tenantPrisma.registroAuditoria.create({
        data: {
          id: gerarUuidV7(),
          operacao_id: session.operacaoId,
          operador_id: session.operadorId,
          operador_nome: session.operadorNome,
          acao: 'CADASTRAR_PRODUTO',
          detalhes: `Cadastro de produto: ${produto.nome}${produto.variante ? ` (${produto.variante})` : ''} - Preço: ${produtoDomain.precoVendaFormatado} - Custo: ${produtoDomain.custoFormatado} (${produto.proveniencia_custo}) (ID: ${produto.id})`,
          criado_em: new Date()
        }
      });

      return reply.status(201).send({
        id: produto.id,
        operacao_id: produto.operacao_id,
        marca_id: produto.marca_id,
        marca_nome: produto.marca?.nome ?? marcaNome,
        nome: produto.nome,
        variante: produto.variante,
        codigo_barras: produto.codigo_barras,
        codigo_revista: produto.codigo_revista,
        codigos: codigosCriado.map(codigoParaDTO),
        imagem_url: produto.imagem_url,
        imagem_origem: produto.imagem_origem ?? null,

        ...infoCiclo(produto),
        ...infoCustoProduto(produto, produto.marca),
        preco_venda_centavos: produto.preco_venda_centavos,
        preco_venda_formatado: produtoDomain.precoVendaFormatado,
        custo_centavos: produto.custo_centavos,
        custo_formatado: produtoDomain.custoFormatado,
        proveniencia_custo: produto.proveniencia_custo,
        criado_em: produto.criado_em.toISOString(),
        atualizado_em: produto.atualizado_em.toISOString()
      });
    }
  );

  // GET /api/produtos - Listagem e busca de produtos no catálogo (< 2s)
  fastify.get<{ Querystring: ProdutosQuery }>(
    '/api/produtos',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const termo = (request.query.busca || request.query.q || '').trim();
      const codigoBarras = request.query.codigo_barras?.trim();
      const marcaId = request.query.marca_id?.trim();

      const whereClause: any = {};

      if (codigoBarras && codigoBarras.length > 0) {
        Object.assign(whereClause, filtroPorCodigo(codigoBarras, request.session!.operacaoId) ?? { codigo_barras: codigoBarras });
      }

      if (marcaId && marcaId.length > 0) {
        whereClause.marca_id = marcaId;
      }

      if (termo.length > 0) {
        const porCodigo = filtroPorCodigo(termo, request.session!.operacaoId);
        const soNumeros = termo.replace(/[\s.\-/]/g, '');
        whereClause.OR = [
          { nome: { contains: termo, mode: 'insensitive' } },
          { variante: { contains: termo, mode: 'insensitive' } },
          { codigo_barras: { contains: /^\d+$/.test(soNumeros) ? soNumeros : termo } },
          { codigo_revista: { contains: /^\d+$/.test(soNumeros) ? soNumeros : termo } },
          { codigos: { some: { operacao_id: request.session!.operacaoId, valor: { contains: termo.toUpperCase() } } } },
          { marca: { nome: { contains: termo, mode: 'insensitive' } } },
          ...(porCodigo ? [porCodigo] : [])
        ];
      }

      const produtos = await request.tenantPrisma.produto.findMany({
        where: whereClause,
        include: {
          marca: true,
          itens_estoque: true,
          codigos: true
        },
        orderBy: [
          { nome: 'asc' },
          { variante: 'asc' }
        ],
        ...lerPaginacao(request.query as Record<string, unknown>)
      });

      return reply.status(200).send(
        produtos.map((p) => {
          const precoFormatado = Centavos.deInteiro(p.preco_venda_centavos).paraFormatado();
          const custoFormatado = p.custo_centavos !== null
            ? Centavos.deInteiro(p.custo_centavos).paraFormatado()
            : 'Desconhecido';

          const estoqueItem = p.itens_estoque?.[0];
          const estoque = {
            presentes: estoqueItem ? estoqueItem.presentes : 0,
            reservados: estoqueItem ? estoqueItem.reservados : 0,
            pronta_entrega: estoqueItem ? estoqueItem.pronta_entrega : 0
          };

          return {
            id: p.id,
            operacao_id: p.operacao_id,
            marca_id: p.marca_id,
            marca_nome: p.marca?.nome ?? null,
            nome: p.nome,
            variante: p.variante,
            codigo_barras: p.codigo_barras,
            codigo_revista: p.codigo_revista,
            codigos: (p.codigos ?? []).map(codigoParaDTO),
            imagem_url: p.imagem_url,
            imagem_origem: p.imagem_origem ?? null,

            ...infoCiclo(p),
            ...infoCustoProduto(p, p.marca),
            preco_venda_centavos: p.preco_venda_centavos,
            preco_venda_formatado: precoFormatado,
            custo_centavos: p.custo_centavos,
            custo_formatado: custoFormatado,
            proveniencia_custo: p.proveniencia_custo,
            estoque,
            criado_em: p.criado_em.toISOString(),
            atualizado_em: p.atualizado_em.toISOString()
          };
        })
      );
    }
  );

  // GET /api/produtos/consulta-online/:codigo - Pesquisa na internet um código de barras que
  // não está no banco: nome, marca, preço médio e foto, para preencher o cadastro (com revisão).
  fastify.get<{ Params: { codigo: string } }>(
    '/api/produtos/consulta-online/:codigo',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const problema = (status: number, tipo: string, titulo: string, detalhe: string) =>
        reply.status(status).type('application/problem+json').send(createProblemDetails(status, tipo, titulo, detalhe));

      const c = classificarCodigo(request.params.codigo);
      if (c.tipo !== 'BARRAS') {
        return problema(400, 'BAD_REQUEST', 'Código inválido', 'A pesquisa online funciona só com o código de barras da embalagem (8 a 14 números).');
      }
      if (!digitoVerificadorValido(c.valor)) {
        return problema(400, 'BAD_REQUEST', 'Código com erro', 'Este código de barras parece ter um número errado. Confira e tente de novo.');
      }
      const estadoOnline = estadoConsultaOnline();
      if (!estadoOnline.disponivel) {
        return problema(
          503,
          'SERVICE_UNAVAILABLE',
          'Pesquisa indisponível',
          'A busca externa não está configurada neste servidor (faltam COSMOS_TOKEN e/ou SI5_TOKEN no Render, e a base aberta está desligada). Vincule o código a um produto já cadastrado ou cadastre à mão.'
        );
      }

      const operacaoId = request.session!.operacaoId;
      const hoje = hojeNoFuso();
      const uso = pesquisasDoDia.get(operacaoId);
      const usadas = uso?.dia === hoje ? uso.quantidade : 0;

      try {
        // Código já guardado não gasta a cota; só bloqueia quando precisaria consultar as fontes de novo.
        const guardado = await fastify.prisma.consultaCodigoOnline.findUnique({ where: { codigo_barras: c.valor }, select: { codigo_barras: true } });
        if (!guardado && usadas >= LIMITE_PESQUISAS_DIA) {
          return problema(429, 'TOO_MANY_REQUESTS', 'Limite de pesquisas', `Você já fez ${LIMITE_PESQUISAS_DIA} pesquisas online hoje. Cadastre este produto à mão ou tente amanhã.`);
        }
        const resultado = await consultarCodigoOnline(fastify.prisma, c.valor, {
          buscador: fastify.buscadorOnline,
          log: (mensagem, dados) => request.log.info(dados, mensagem)
        });
        if (!resultado.do_cache) pesquisasDoDia.set(operacaoId, { dia: hoje, quantidade: usadas + 1 });
        return reply.send({
          codigo_barras: c.valor,
          encontrado: resultado.encontrado,
          do_cache: resultado.do_cache,
          fontes_consultadas: resultado.fontes_consultadas,
          busca_limitada: resultado.busca_limitada,
          aviso: resultado.aviso,
          ...(resultado.produto ?? {})
        });
      } catch (e) {
        if (e instanceof FontesIndisponiveis) return problema(503, 'SERVICE_UNAVAILABLE', 'Pesquisa indisponível', e.message);
        throw e;
      }
    }
  );

  // GET /api/produtos/por-codigo/:codigo - Todos os produtos com este código de barras ou da revista
  // (o código da revista pode se repetir entre marcas; a tela mostra a lista para escolher)
  fastify.get<{ Params: { codigo: string } }>(
    '/api/produtos/por-codigo/:codigo',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const filtro = filtroPorCodigo(request.params.codigo || '', request.session!.operacaoId);
      if (!filtro) return reply.send([]);
      const produtos = await request.tenantPrisma.produto.findMany({
        where: filtro,
        include: { marca: true, itens_estoque: true, codigos: true },
        orderBy: [{ nome: 'asc' }, { variante: 'asc' }],
        take: 20
      });
      return reply.send(
        produtos.map((p) => {
          const estoqueItem = p.itens_estoque?.[0];
          return {
            id: p.id,
            operacao_id: p.operacao_id,
            marca_id: p.marca_id,
            marca_nome: p.marca?.nome ?? null,
            nome: p.nome,
            variante: p.variante,
            codigo_barras: p.codigo_barras,
            codigo_revista: p.codigo_revista,
            codigos: (p.codigos ?? []).map(codigoParaDTO),
            imagem_url: p.imagem_url,
            imagem_origem: p.imagem_origem ?? null,

            ...infoCiclo(p),
            ...infoCustoProduto(p, p.marca),
            preco_venda_centavos: p.preco_venda_centavos,
            preco_venda_formatado: Centavos.deInteiro(p.preco_venda_centavos).paraFormatado(),
            custo_centavos: p.custo_centavos,
            custo_formatado: p.custo_centavos !== null ? Centavos.deInteiro(p.custo_centavos).paraFormatado() : 'Desconhecido',
            proveniencia_custo: p.proveniencia_custo,
            estoque: {
              presentes: estoqueItem?.presentes ?? 0,
              reservados: estoqueItem?.reservados ?? 0,
              pronta_entrega: estoqueItem?.pronta_entrega ?? 0
            },
            criado_em: p.criado_em.toISOString(),
            atualizado_em: p.atualizado_em.toISOString()
          };
        })
      );
    }
  );

  // GET /api/produtos/codigo/:codigo - Busca direta por código de barras ou da revista (primeiro encontrado)
  fastify.get<{ Params: { codigo: string } }>(
    '/api/produtos/codigo/:codigo',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { codigo } = request.params;
      const codigoNormalizado = (codigo || '').trim();
      const filtro = filtroPorCodigo(codigoNormalizado, request.session!.operacaoId);

      const produto = filtro
        ? await request.tenantPrisma.produto.findFirst({
            where: filtro,
            include: {
              marca: true,
              itens_estoque: true,
              codigos: true
            }
          })
        : null;

      if (!produto) {
        return reply.status(404).type('application/problem+json').send(
          createProblemDetails(
            404,
            'NOT_FOUND',
            'Produto Não Encontrado',
            `Nenhum produto cadastrado com o código '${codigoNormalizado}' nesta operação.`
          )
        );
      }

      const precoFormatado = Centavos.deInteiro(produto.preco_venda_centavos).paraFormatado();
      const custoFormatado = produto.custo_centavos !== null
        ? Centavos.deInteiro(produto.custo_centavos).paraFormatado()
        : 'Desconhecido';

      const estoqueItem = produto.itens_estoque?.[0];
      const estoque = {
        presentes: estoqueItem ? estoqueItem.presentes : 0,
        reservados: estoqueItem ? estoqueItem.reservados : 0,
        pronta_entrega: estoqueItem ? estoqueItem.pronta_entrega : 0
      };

      return reply.status(200).send({
        id: produto.id,
        operacao_id: produto.operacao_id,
        marca_id: produto.marca_id,
        marca_nome: produto.marca?.nome ?? null,
        nome: produto.nome,
        variante: produto.variante,
        codigo_barras: produto.codigo_barras,
        codigo_revista: produto.codigo_revista,
        codigos: (produto.codigos ?? []).map(codigoParaDTO),
        imagem_url: produto.imagem_url,
        imagem_origem: produto.imagem_origem ?? null,

        ...infoCiclo(produto),
        ...infoCustoProduto(produto, produto.marca),
        preco_venda_centavos: produto.preco_venda_centavos,
        preco_venda_formatado: precoFormatado,
        custo_centavos: produto.custo_centavos,
        custo_formatado: custoFormatado,
        proveniencia_custo: produto.proveniencia_custo,
        estoque,
        criado_em: produto.criado_em.toISOString(),
        atualizado_em: produto.atualizado_em.toISOString()
      });
    }
  );

  // GET /api/produtos/:id/codigos - Todos os códigos conhecidos do produto
  fastify.get<{ Params: { id: string } }>(
    '/api/produtos/:id/codigos',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const produto = await request.tenantPrisma.produto.findUnique({ where: { id: request.params.id }, select: { id: true } });
      if (!produto) {
        return reply.status(404).type('application/problem+json').send(
          createProblemDetails(404, 'NOT_FOUND', 'Produto Não Encontrado', 'O produto solicitado não existe ou não pertence a esta operação.')
        );
      }
      const codigos = await request.tenantPrisma.produtoCodigo.findMany({
        where: { produto_id: produto.id },
        orderBy: [{ criado_em: 'asc' }, { id: 'asc' }]
      });
      return reply.send(codigos.map(codigoParaDTO));
    }
  );

  // POST /api/produtos/:id/codigos - "É este aqui?": vincula um código desconhecido
  // (bipado no leitor ou na conferência da caixa) a um produto que ela já tem.
  // Da próxima bipagem em diante o produto é achado direto por esse código.
  fastify.post<{ Params: { id: string }; Body: { codigo?: string; tipo?: string; fonte?: string } }>(
    '/api/produtos/:id/codigos',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const session = request.session!;
      const fontes: FonteCodigo[] = ['VINCULO_BIPAGEM', 'CONFERENCIA_CAIXA', 'CADASTRO'];
      const fonte = fontes.includes(request.body?.fonte as FonteCodigo) ? (request.body!.fonte as FonteCodigo) : 'VINCULO_BIPAGEM';
      try {
        const { tipo, valor } = normalizarCodigoProduto(request.body?.tipo, request.body?.codigo);
        const resultado = await request.tenantPrisma.$transaction(async (tx) => {
          const { codigo, criado } = await registrarCodigo(tx as unknown as PrismaClient, {
            operacaoId: session.operacaoId,
            produtoId: request.params.id,
            tipo,
            valor,
            fonte
          });
          const produto = await tx.produto.findFirst({
            where: { id: request.params.id, operacao_id: session.operacaoId },
            include: { marca: true, itens_estoque: true, codigos: true }
          });
          if (criado) {
            await tx.registroAuditoria.create({
              data: {
                id: gerarUuidV7(),
                operacao_id: session.operacaoId,
                operador_id: session.operadorId,
                operador_nome: session.operadorNome,
                acao: 'VINCULAR_CODIGO_PRODUTO',
                detalhes: `Código ${tipo} ${valor} vinculado a "${produto!.nome}"${produto!.variante ? ` (${produto!.variante})` : ''} (${fonte}).`,
                criado_em: new Date()
              }
            });
          }
          return { codigo, criado, produto: produto! };
        });
        return reply.status(resultado.criado ? 201 : 200).send({
          codigo: codigoParaDTO(resultado.codigo),
          criado: resultado.criado,
          produto: {
            id: resultado.produto.id,
            nome: resultado.produto.nome,
            variante: resultado.produto.variante,
            marca_nome: resultado.produto.marca?.nome ?? null,
            codigo_barras: resultado.produto.codigo_barras,
            codigo_revista: resultado.produto.codigo_revista,
            codigos: resultado.produto.codigos.map(codigoParaDTO)
          }
        });
      } catch (e) {
        if (e instanceof ErroCodigoProduto) return problemaCodigo(reply, e);
        throw e;
      }
    }
  );

  // DELETE /api/produtos/:id/codigos/:codigoId - Desfaz um vínculo (não mexe em histórico financeiro)
  fastify.delete<{ Params: { id: string; codigoId: string } }>(
    '/api/produtos/:id/codigos/:codigoId',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const session = request.session!;
      try {
        const resultado = await request.tenantPrisma.$transaction(async (tx) => {
          const removido = await removerCodigo(tx as unknown as PrismaClient, session.operacaoId, request.params.id, request.params.codigoId);
          const produto = await tx.produto.findFirst({
            where: { id: request.params.id, operacao_id: session.operacaoId },
            include: { codigos: true }
          });
          await tx.registroAuditoria.create({
            data: {
              id: gerarUuidV7(),
              operacao_id: session.operacaoId,
              operador_id: session.operadorId,
              operador_nome: session.operadorNome,
              acao: 'DESVINCULAR_CODIGO_PRODUTO',
              detalhes: `Código ${removido.tipo} ${removido.valor} desvinculado de "${produto?.nome ?? request.params.id}".`,
              criado_em: new Date()
            }
          });
          return { removido, produto };
        });
        return reply.send({
          removido: codigoParaDTO(resultado.removido),
          produto: resultado.produto
            ? {
                id: resultado.produto.id,
                codigo_barras: resultado.produto.codigo_barras,
                codigo_revista: resultado.produto.codigo_revista,
                codigos: resultado.produto.codigos.map(codigoParaDTO)
              }
            : null
        });
      } catch (e) {
        if (e instanceof ErroCodigoProduto) return problemaCodigo(reply, e);
        throw e;
      }
    }
  );

  // GET /api/produtos/busca-imagem?nome=&marca=&codigo_revista= - Candidatas de foto (issues #30/#45).
  // Nada é aplicado aqui: a revendedora confirma a foto na tela.
  fastify.get<{ Querystring: { nome?: string; marca?: string; codigo_revista?: string } }>(
    '/api/produtos/busca-imagem',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const resultado = await buscarImagensProduto(request.query.nome ?? '', request.query.marca ?? null, undefined, request.query.codigo_revista ?? null);
      return reply.status(200).send(resultado);
    }
  );

  // POST /api/produtos/:id/foto-web - Grava a foto confirmada pela revendedora.
  fastify.post<{ Params: { id: string }; Body: { url?: string } }>(
    '/api/produtos/:id/foto-web',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const session = request.session!;
      const produto = await request.tenantPrisma.produto.findUnique({ where: { id: request.params.id } });
      if (!produto) {
        return reply.status(404).type('application/problem+json').send(
          createProblemDetails(404, 'NOT_FOUND', 'Produto Não Encontrado', 'O produto solicitado não existe ou não pertence a esta operação.')
        );
      }
      // Foto do catálogo (ou já cadastrada) tem prioridade máxima (29/12/2026):
      // a busca na web só entra quando o produto não tem foto nenhuma.
      if (produto.imagem_url?.trim()) {
        return reply.status(409).type('application/problem+json').send(
          createProblemDetails(
            409,
            'FOTO_CATALOGO_PRIORITARIA',
            'Produto Já Tem Foto',
            'Este produto já tem foto (do catálogo ou cadastrada), que tem prioridade. A foto da web só é usada quando o produto não tem foto; remova a foto atual antes, se quiser trocar.'
          )
        );
      }
      const validacao = await validarImagemConfirmada(request.body?.url ?? '');
      if (!validacao.ok) {
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(400, 'FOTO_INVALIDA', 'Foto Inválida', validacao.motivo)
        );
      }
      const atualizado = await request.tenantPrisma.produto.update({
        where: { id: produto.id },
        data: { imagem_url: validacao.url }
      });
      await request.tenantPrisma.registroAuditoria.create({
        data: {
          id: gerarUuidV7(),
          operacao_id: session.operacaoId,
          operador_id: session.operadorId,
          operador_nome: session.operadorNome,
          acao: 'FOTO_WEB_CONFIRMADA',
          detalhes: `Foto da web confirmada para "${produto.nome}".`
        }
      });
      return reply.status(200).send({ id: atualizado.id, imagem_url: atualizado.imagem_url });
    }
  );

  // GET /api/produtos/:id - Obter detalhes do produto por ID
  fastify.get<{ Params: { id: string } }>(
    '/api/produtos/:id',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { id } = request.params;

      const produto = await request.tenantPrisma.produto.findUnique({
        where: { id },
        include: {
          marca: true,
          codigos: true
        }
      });

      if (!produto) {
        return reply.status(404).type('application/problem+json').send(
          createProblemDetails(
            404,
            'NOT_FOUND',
            'Produto Não Encontrado',
            'O produto solicitado não existe ou não pertence a esta operação.'
          )
        );
      }

      const precoFormatado = Centavos.deInteiro(produto.preco_venda_centavos).paraFormatado();
      const custoFormatado = produto.custo_centavos !== null
        ? Centavos.deInteiro(produto.custo_centavos).paraFormatado()
        : 'Desconhecido';

      return reply.status(200).send({
        id: produto.id,
        operacao_id: produto.operacao_id,
        marca_id: produto.marca_id,
        marca_nome: produto.marca?.nome ?? null,
        nome: produto.nome,
        variante: produto.variante,
        codigo_barras: produto.codigo_barras,
        codigo_revista: produto.codigo_revista,
        codigos: (produto.codigos ?? []).map(codigoParaDTO),
        imagem_url: produto.imagem_url,
        imagem_origem: produto.imagem_origem ?? null,

        ...infoCiclo(produto),
        ...infoCustoProduto(produto, produto.marca),
        preco_venda_centavos: produto.preco_venda_centavos,
        preco_venda_formatado: precoFormatado,
        custo_centavos: produto.custo_centavos,
        custo_formatado: custoFormatado,
        proveniencia_custo: produto.proveniencia_custo,
        criado_em: produto.criado_em.toISOString(),
        atualizado_em: produto.atualizado_em.toISOString()
      });
    }
  );

  // PUT /api/produtos/:id - Editar produto/variante e atualizar precificação
  fastify.put<{ Params: { id: string }; Body: ProdutoBody & { recalcular_custo_por_marca?: boolean } }>(
    '/api/produtos/:id',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { id } = request.params;
      const {
        marca_id,
        nome,
        variante,
        codigo_barras,
        codigo_revista,
        imagem_url,
        imagem_origem,
        preco_venda_centavos,
        custo_manual_centavos,
        custo_centavos,
        proveniencia_custo,
        recalcular_custo_por_marca
      } = request.body || {};
      const session = request.session!;

      const existente = await request.tenantPrisma.produto.findUnique({
        where: { id },
        include: {
          marca: true
        }
      });

      if (!existente) {
        return reply.status(404).type('application/problem+json').send(
          createProblemDetails(
            404,
            'NOT_FOUND',
            'Produto Não Encontrado',
            'O produto solicitado não existe ou não pertence a esta operação.'
          )
        );
      }

      let marcaPercentualPadrao = percentualEfetivoMarca(existente.marca);
      let novaMarcaId = existente.marca_id;

      if (marca_id !== undefined) {
        novaMarcaId = marca_id && marca_id.trim().length > 0 ? marca_id.trim() : null;
        if (novaMarcaId) {
          const marca = await request.tenantPrisma.marca.findUnique({
            where: { id: novaMarcaId }
          });
          if (!marca) {
            return reply.status(404).type('application/problem+json').send(
              createProblemDetails(
                404,
                'MARCA_NAO_ENCONTRADA',
                'Marca Não Encontrada',
                'A marca selecionada não foi encontrada ou não pertence a esta operação.'
              )
            );
          }
          marcaPercentualPadrao = percentualEfetivoMarca(marca);
          if (marca.percentual_padrao === null && marcaPercentualPadrao !== null) {
            await request.tenantPrisma.marca.updateMany({
              where: { id: marca.id, operacao_id: session.operacaoId },
              data: { percentual_padrao: marcaPercentualPadrao }
            });
          }
        } else {
          marcaPercentualPadrao = null;
        }
      }

      let produtoDomain: Produto;
      try {
        produtoDomain = new Produto({
          id: existente.id,
          operacaoId: existente.operacao_id,
          marcaId: existente.marca_id,
          nome: existente.nome,
          variante: existente.variante,
          codigoBarras: existente.codigo_barras,
          codigoRevista: existente.codigo_revista,
          precoVendaCentavos: existente.preco_venda_centavos,
          custoCentavos: existente.custo_centavos,
          provenienciaCusto: existente.proveniencia_custo as ProvenienciaCusto,
          criadoEm: existente.criado_em.toISOString(),
          atualizadoEm: existente.atualizado_em.toISOString()
        });

        if (codigo_revista !== undefined) produtoDomain.atualizar({ codigoRevista: codigo_revista });

        const novoPreco = preco_venda_centavos ?? existente.preco_venda_centavos;

        const base = { nome, marcaId: novaMarcaId, variante, codigoBarras: codigo_barras, precoVendaCentavos: novoPreco };
        if (custo_manual_centavos !== undefined && custo_manual_centavos !== null) {
          produtoDomain.atualizar({ ...base, custoManualCentavos: custo_manual_centavos });
        } else if (custo_manual_centavos === null) {
          // Removeu o custo manual: volta para a estimativa da marca (ou desconhecido honesto).
          produtoDomain.atualizar({ ...base, custoManualCentavos: null, percentualDescontoMarca: marcaPercentualPadrao });
        } else if (recalcular_custo_por_marca && existente.proveniencia_custo === 'INFORMADO_MANUAL' && marcaPercentualPadrao !== null) {
          // Ela desmarcou o custo manual na tela: decisão dela, volta para a estimativa.
          produtoDomain.atualizar({ ...base, percentualDescontoMarca: marcaPercentualPadrao });
        } else if (ehCustoRealOuManual(existente.proveniencia_custo) && existente.custo_centavos !== null) {
          // Custo real de documento/manual nunca é sobrescrito por estimativa.
          produtoDomain.atualizar({
            ...base,
            custoCentavos: existente.custo_centavos,
            provenienciaCusto: existente.proveniencia_custo as ProvenienciaCusto
          });
        } else if (
          custo_centavos !== undefined && proveniencia_custo !== undefined &&
          !(custo_centavos === null && proveniencia_custo === 'DESCONHECIDO') && !recalcular_custo_por_marca
        ) {
          produtoDomain.atualizar({ ...base, custoCentavos: custo_centavos, provenienciaCusto: proveniencia_custo });
        } else if (marcaPercentualPadrao !== null) {
          // Existente sem custo ou com estimativa: (re)calcula pela comissão atual da marca,
          // mesmo sem trocar de marca (recalcular_custo_por_marca da tela cai aqui).
          produtoDomain.atualizar({ ...base, percentualDescontoMarca: marcaPercentualPadrao });
        } else {
          // Sem marca/percentual: mantém o que havia (estimativa acompanha o preço no domínio)
          // ou segue desconhecido — nunca zero silencioso.
          produtoDomain.atualizar({ ...base });
        }
      } catch (err: any) {
        if (err.problem) {
          return reply.status(err.problem.status).type('application/problem+json').send(err.problem);
        }
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(400, 'BAD_REQUEST', 'Dados Inválidos', err.message || 'Erro ao atualizar produto.')
        );
      }

      const atualizado = await request.tenantPrisma.produto.update({
        where: { id },
        data: {
          nome: produtoDomain.nome,
          marca_id: produtoDomain.marcaId,
          variante: produtoDomain.variante,
          codigo_barras: produtoDomain.codigoBarras,
          codigo_revista: produtoDomain.codigoRevista,
          ...(imagem_url !== undefined ? { imagem_url: imagemSegura(imagem_url), imagem_origem: imagemSegura(imagem_url) ? (imagem_origem !== undefined ? origemFotoValida(imagem_origem) : existente.imagem_origem) : null } : {}),
          preco_venda_centavos: produtoDomain.precoVendaCentavos,
          custo_centavos: produtoDomain.custoCentavos,
          proveniencia_custo: produtoDomain.provenienciaCusto,
          atualizado_em: new Date()
        },
        include: {
          marca: true
        }
      });

      await sincronizarCodigosDoEspelho(request.tenantPrisma as unknown as PrismaClient, session.operacaoId, atualizado, 'CADASTRO');
      const codigosAtualizado = await request.tenantPrisma.produtoCodigo.findMany({ where: { produto_id: atualizado.id } });

      // Auditoria nominal com operador e timestamp UTC
      await request.tenantPrisma.registroAuditoria.create({
        data: {
          id: gerarUuidV7(),
          operacao_id: session.operacaoId,
          operador_id: session.operadorId,
          operador_nome: session.operadorNome,
          acao: 'EDITAR_PRODUTO',
          detalhes: `Edição de produto: ${atualizado.nome}${atualizado.variante ? ` (${atualizado.variante})` : ''} - Preço: ${produtoDomain.precoVendaFormatado} - Custo: ${produtoDomain.custoFormatado} (${atualizado.proveniencia_custo}) (ID: ${atualizado.id})`,
          criado_em: new Date()
        }
      });

      return reply.status(200).send({
        id: atualizado.id,
        operacao_id: atualizado.operacao_id,
        marca_id: atualizado.marca_id,
        marca_nome: atualizado.marca?.nome ?? null,
        nome: atualizado.nome,
        variante: atualizado.variante,
        codigo_barras: atualizado.codigo_barras,
        codigo_revista: atualizado.codigo_revista,
        codigos: codigosAtualizado.map(codigoParaDTO),
        imagem_url: atualizado.imagem_url,
        imagem_origem: atualizado.imagem_origem ?? null,

        ...infoCiclo(atualizado),
        ...infoCustoProduto(atualizado, atualizado.marca),
        preco_venda_centavos: atualizado.preco_venda_centavos,
        preco_venda_formatado: produtoDomain.precoVendaFormatado,
        custo_centavos: atualizado.custo_centavos,
        custo_formatado: produtoDomain.custoFormatado,
        proveniencia_custo: atualizado.proveniencia_custo,
        criado_em: atualizado.criado_em.toISOString(),
        atualizado_em: atualizado.atualizado_em.toISOString()
      });
    }
  );

  // POST /api/produtos/:id/foto - Upload de foto própria (#29, Supabase Storage custo zero).
  // Prioridade máxima da foto do catálogo (decisão da Maria, 29/12/2026): o upload só
  // entra quando o produto não tem foto, ou para substituir o próprio upload. A foto
  // chega reduzida pelo navegador; o servidor valida e guarda. Sem configuração do
  // Supabase, responde indisponível com aviso honesto e nada quebra.
  fastify.post<{ Params: { id: string }; Body: { tipo?: string; imagem_base64?: string } }>(
    '/api/produtos/:id/foto',
    { preHandler: fastify.requireSession, bodyLimit: 600 * 1024 },
    async (request, reply) => {
      const cfg = configStorage();
      if (!cfg) {
        return reply.status(503).type('application/problem+json').send(createProblemDetails(
          503, 'FOTO_NAO_CONFIGURADA', 'Upload de foto não configurado',
          'O envio de foto ainda não foi configurado neste servidor (Supabase Storage). O restante do app funciona normalmente.'));
      }
      const produto = await request.tenantPrisma.produto.findUnique({ where: { id: request.params.id } });
      if (!produto) {
        return reply.status(404).type('application/problem+json').send(createProblemDetails(
          404, 'NOT_FOUND', 'Produto Não Encontrado', 'O produto solicitado não existe ou não pertence a esta operação.'));
      }
      // Foto do catálogo (ou de origem não-upload, incl. origem nula de catálogo/online)
      // nunca é substituída por upload: a revendedora só envia foto quando não há foto.
      if (produto.imagem_url && produto.imagem_origem !== 'UPLOAD') {
        return reply.status(409).type('application/problem+json').send(createProblemDetails(
          409, 'FOTO_CATALOGO_PRIORITARIA', 'Foto do catálogo tem prioridade',
          'Este produto já tem foto do catálogo, que tem prioridade e não é substituída por foto enviada. O envio só aparece quando o produto não tem foto.'));
      }
      try {
        const foto = validarFoto(request.body?.tipo, request.body?.imagem_base64);
        const caminho = caminhoFoto(produto.operacao_id, produto.id, foto.extensao, randomUUID().slice(0, 8));
        const url = await enviarFoto(cfg, caminho, foto.tipo, foto.bytes);
        const anterior = produto.imagem_origem === 'UPLOAD' ? produto.imagem_anterior_url : produto.imagem_url;
        const atualizado = await request.tenantPrisma.produto.update({
          where: { id: produto.id },
          data: { imagem_url: url, imagem_origem: 'UPLOAD', imagem_anterior_url: anterior }
        });
        const caminhoAntigo = caminhoDaUrlPublica(cfg, produto.imagem_url);
        if (produto.imagem_origem === 'UPLOAD' && caminhoAntigo) await apagarFoto(cfg, caminhoAntigo);
        return reply.send({ imagem_url: atualizado.imagem_url, imagem_origem: atualizado.imagem_origem });
      } catch (e) {
        if (e instanceof FotoInvalida) {
          return reply.status(400).type('application/problem+json').send(createProblemDetails(400, 'FOTO_INVALIDA', 'Foto inválida', e.message));
        }
        if (e instanceof StorageIndisponivel) {
          return reply.status(503).type('application/problem+json').send(createProblemDetails(503, 'FOTO_INDISPONIVEL', 'Foto indisponível', e.message));
        }
        throw e;
      }
    }
  );

  // DELETE /api/produtos/:id/foto - Remove a foto enviada e restaura catálogo/placeholder.
  fastify.delete<{ Params: { id: string } }>(
    '/api/produtos/:id/foto',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const produto = await request.tenantPrisma.produto.findUnique({ where: { id: request.params.id } });
      if (!produto) {
        return reply.status(404).type('application/problem+json').send(createProblemDetails(
          404, 'NOT_FOUND', 'Produto Não Encontrado', 'O produto solicitado não existe ou não pertence a esta operação.'));
      }
      const cfg = configStorage();
      // Upload exibido, ou upload preservado em imagem_anterior_url atrás da foto do
      // catálogo: nos dois casos remover apaga o arquivo próprio, nunca a foto do catálogo.
      const urlUpload = produto.imagem_origem === 'UPLOAD' ? produto.imagem_url : produto.imagem_anterior_url;
      const caminhoAntigo = cfg && urlUpload ? caminhoDaUrlPublica(cfg, urlUpload) : null;
      const atualizado = await request.tenantPrisma.produto.update({
        where: { id: produto.id },
        data: {
          imagem_url: produto.imagem_origem === 'UPLOAD' ? produto.imagem_anterior_url : produto.imagem_url,
          imagem_origem: produto.imagem_origem === 'UPLOAD' ? (produto.imagem_anterior_url ? 'CATALOGO' : null) : produto.imagem_origem,
          imagem_anterior_url: null
        }
      });
      if (cfg && caminhoAntigo) await apagarFoto(cfg, caminhoAntigo);
      return reply.send({ imagem_url: atualizado.imagem_url, imagem_origem: atualizado.imagem_origem });
    }
  );

  // DELETE /api/produtos/:id - Excluir produto
  fastify.delete<{ Params: { id: string } }>(
    '/api/produtos/:id',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { id } = request.params;
      const session = request.session!;

      const existente = await request.tenantPrisma.produto.findUnique({
        where: { id }
      });

      if (!existente) {
        return reply.status(404).type('application/problem+json').send(
          createProblemDetails(
            404,
            'NOT_FOUND',
            'Produto Não Encontrado',
            'O produto solicitado não existe ou não pertence a esta operação.'
          )
        );
      }

      const itensVinculados = await request.tenantPrisma.itemConta.count({
        where: { produto_id: id }
      });

      if (itensVinculados > 0) {
        return reply.status(409).type('application/problem+json').send(
          createProblemDetails(
            409,
            'CONFLICT',
            'Produto em Uso',
            'Este produto possui contas ou encomendas vinculadas e não pode ser excluído.'
          )
        );
      }

      await request.tenantPrisma.produto.delete({
        where: { id }
      });

      // Auditoria de exclusão
      await request.tenantPrisma.registroAuditoria.create({
        data: {
          id: gerarUuidV7(),
          operacao_id: session.operacaoId,
          operador_id: session.operadorId,
          operador_nome: session.operadorNome,
          acao: 'EXCLUIR_PRODUTO',
          detalhes: `Exclusão de produto: ${existente.nome}${existente.variante ? ` (${existente.variante})` : ''} (ID: ${existente.id})`,
          criado_em: new Date()
        }
      });

      return reply.status(200).send({
        id: existente.id,
        sucesso: true,
        mensagem: 'Produto excluído com sucesso.'
      });
    }
  );
};
