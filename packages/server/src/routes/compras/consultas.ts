import type { FastifyPluginAsync } from 'fastify';
import {
  CompraMarca,
  ItemCompraMarca,
  createProblemDetails,
  quantidadeAindaPedivel,
  compraPodeSerCancelada,
  compraPodeEditarItens
} from '@consultorasync/core';
import {
  type ComprasQuery,
  type PendenciasQuery,
  comprometidoPorItemConta,
  espelhoComProdutos
} from './helpers.js';

export const comprasConsultasRoutes: FastifyPluginAsync = async (fastify) => {
  // GET /api/compras-marca/pendencias - Encomendas pendentes de fábrica para a marca (FR-017, FR-018)
  fastify.get<{ Querystring: PendenciasQuery }>(
    '/api/compras-marca/pendencias',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { marca_id } = request.query;
      const operacaoId = request.session!.operacaoId;

      // Buscar itens de conta com status AGUARDANDO_FABRICA
      const itensPendentes = await request.tenantPrisma.itemConta.findMany({
        where: {
          operacao_id: operacaoId,
          status_entrega: 'AGUARDANDO_FABRICA',
          produto: marca_id ? { marca_id: marca_id.trim() } : undefined
        },
        include: {
          produto: {
            include: {
              marca: true
            }
          },
          conta: {
            include: {
              cliente: true
            }
          },
          encomenda: true
        },
        orderBy: { criado_em: 'asc' }
      });

      // Pendência de verdade: item já incluído num pedido aberto à marca não
      // volta aqui (era a duplicidade que o sistema promete evitar).
      const comprometidos = await comprometidoPorItemConta(
        request.tenantPrisma,
        itensPendentes.map((i) => i.id)
      );

      const pendenciasFormatadas = itensPendentes
        .map((item) => {
          const jaPedido = comprometidos.get(item.id) ?? 0;
          const quantidadePendente = quantidadeAindaPedivel(item.quantidade, jaPedido);
          return {
            item_conta_id: item.id,
            encomenda_id: item.encomenda_id,
            cliente_id: item.conta.cliente.id,
            cliente_nome: item.conta.cliente.nome,
            produto_id: item.produto_id,
            produto_nome: item.produto.nome,
            variante: item.produto.variante,
            codigo_revista: item.produto.codigo_revista,
            codigo_barras: item.produto.codigo_barras,
            imagem_url: item.produto.imagem_url,
            marca_id: item.produto.marca_id,
            marca_nome: item.produto.marca?.nome || null,
            // quantidade = o que ainda falta pedir (a tela pré-marca só isso)
            quantidade: quantidadePendente,
            quantidade_aguardando: item.quantidade,
            quantidade_ja_pedida: Math.min(item.quantidade, jaPedido),
            preco_venda_centavos: item.preco_unitario_centavos,
            custo_unitario_centavos: item.custo_unitario_centavos,
            origem_custo: item.origem_custo,
            criado_em: item.criado_em.toISOString()
          };
        })
        .filter((p) => p.quantidade > 0);

      return reply.send({
        pendencias: pendenciasFormatadas,
        total_itens: pendenciasFormatadas.reduce((acc, p) => acc + p.quantidade, 0)
      });
    }
  );

  // GET /api/compras-marca - Listagem de compras da operação
  fastify.get<{ Querystring: ComprasQuery }>(
    '/api/compras-marca',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { marca_id, status } = request.query;
      const operacaoId = request.session!.operacaoId;

      const compras = await request.tenantPrisma.compraMarca.findMany({
        where: {
          operacao_id: operacaoId,
          marca_id: marca_id ? marca_id.trim() : undefined,
          status: status ? status.trim() : undefined
        },
        include: {
          marca: true,
          itens: {
            include: {
              produto: true,
              cliente: true
            }
          }
        },
        orderBy: { data_pedido: 'desc' }
      });

      const response = compras.map((compra) => {
        const totalItens = compra.itens.reduce((acc, it) => acc + it.quantidade, 0);
        const totalClientes = compra.itens
          .filter((it) => it.destinacao === 'CLIENTE')
          .reduce((acc, it) => acc + it.quantidade, 0);
        const totalPe = compra.itens
          .filter((it) => it.destinacao === 'PRONTA_ENTREGA')
          .reduce((acc, it) => acc + it.quantidade, 0);
        const custoTotalCentavos = compra.itens.reduce(
          (acc, it) => acc + (it.custo_unitario_centavos ?? 0) * it.quantidade,
          0
        );

        return {
          id: compra.id,
          operacao_id: compra.operacao_id,
          marca_id: compra.marca_id,
          marca_nome: compra.marca.nome,
          marca_pedido_minimo_centavos: compra.marca.pedido_minimo_centavos ?? null,
          numero_pedido: compra.numero_pedido,
          observacoes: compra.observacoes,
          status: compra.status,
          pode_editar_itens: compraPodeEditarItens({ status: compra.status, itens: compra.itens }),
          pode_cancelar: compraPodeSerCancelada({ status: compra.status, itens: compra.itens }),
          data_pedido: compra.data_pedido.toISOString(),
          quantidade_total_itens: totalItens,
          quantidade_itens_clientes: totalClientes,
          quantidade_itens_pronta_entrega: totalPe,
          custo_total_centavos: custoTotalCentavos,
          custo_total_formatado: (custoTotalCentavos / 100).toLocaleString('pt-BR', {
            style: 'currency',
            currency: 'BRL'
          }),
          itens_count: compra.itens.length
        };
      });

      return reply.send(response);
    }
  );

  // GET /api/compras-marca/:id - Consulta de compra com espelho consolidado (FR-017, FR-018)
  fastify.get<{ Params: { id: string } }>(
    '/api/compras-marca/:id',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { id } = request.params;
      const operacaoId = request.session!.operacaoId;

      const compra = await request.tenantPrisma.compraMarca.findUnique({
        where: { id: id.trim() },
        include: {
          marca: true,
          itens: {
            include: {
              produto: true,
              cliente: true,
              item_conta: true
            }
          }
        }
      });

      if (!compra) {
        return reply.status(404).type('application/problem+json').send(
          createProblemDetails(
            404,
            'COMPRA_NAO_ENCONTRADA',
            'Compra Não Encontrada',
            'O registro de compra não foi localizado nesta operação.'
          )
        );
      }

      // Reconstrução do domínio puro para gerar o espelho
      const domainItens = compra.itens.map(
        (it) =>
          new ItemCompraMarca({
            id: it.id,
            operacaoId: it.operacao_id,
            compraId: it.compra_id,
            produtoId: it.produto_id,
            destinacao: it.destinacao as any,
            clienteId: it.cliente_id,
            clienteNome: it.cliente?.nome || null,
            encomendaId: it.encomenda_id,
            itemContaId: it.item_conta_id,
            quantidade: it.quantidade,
            quantidadeRecebida: it.quantidade_recebida,
            quantidadeCanceladaFalta: it.quantidade_cancelada_falta || 0,
            custoUnitarioCentavos: it.custo_unitario_centavos,
            origemCusto: it.origem_custo as any
          })
      );

      const domainCompra = new CompraMarca({
        id: compra.id,
        operacaoId: compra.operacao_id,
        marcaId: compra.marca_id,
        marcaNome: compra.marca.nome,
        numeroPedido: compra.numero_pedido,
        observacoes: compra.observacoes,
        status: compra.status as any,
        dataPedido: compra.data_pedido.toISOString(),
        itens: domainItens
      });

      const espelho = espelhoComProdutos(domainCompra.gerarEspelhoPorProduto(), compra.itens.map((it) => it.produto));

      return reply.send({
        id: domainCompra.id,
        operacao_id: domainCompra.operacaoId,
        marca_id: domainCompra.marcaId,
        marca_nome: domainCompra.marcaNome,
        marca_pedido_minimo_centavos: compra.marca.pedido_minimo_centavos ?? null,
        numero_pedido: domainCompra.numeroPedido,
        observacoes: domainCompra.observacoes,
        status: domainCompra.status,
        pode_editar_itens: compraPodeEditarItens({ status: compra.status, itens: compra.itens }),
        pode_cancelar: compraPodeSerCancelada({ status: compra.status, itens: compra.itens }),
        data_pedido: domainCompra.dataPedido,
        quantidade_total_itens: domainCompra.quantidadeTotalItens,
        quantidade_itens_clientes: domainCompra.quantidadeItensClientes,
        quantidade_itens_pronta_entrega: domainCompra.quantidadeItensProntaEntrega,
        custo_total_estimado_centavos: domainCompra.custoTotalEstimadoCentavos,
        custo_total_estimado_formatado: domainCompra.custoTotalEstimadoFormatado,
        espelho_produtos: espelho,
        itens: compra.itens.map((it) => ({
          id: it.id,
          produto_id: it.produto_id,
          produto_nome: it.produto.nome,
          produto_imagem_url: it.produto.imagem_url ?? null,
          variante: it.produto.variante,
          codigo_revista: it.produto.codigo_revista,
          codigo_barras: it.produto.codigo_barras,
          imagem_url: it.produto.imagem_url,
          destinacao: it.destinacao,
          quantidade: it.quantidade,
          quantidade_recebida: it.quantidade_recebida,
          quantidade_cancelada_falta: it.quantidade_cancelada_falta || 0,
          quantidade_pendente: Math.max(
            0,
            it.quantidade - it.quantidade_recebida - (it.quantidade_cancelada_falta || 0)
          ),
          cliente_id: it.cliente_id,
          cliente_nome: it.cliente?.nome || null,
          encomenda_id: it.encomenda_id,
          item_conta_id: it.item_conta_id,
          preco_venda_centavos: it.item_conta?.preco_unitario_centavos ?? it.produto.preco_venda_centavos,
          custo_unitario_centavos: it.custo_unitario_centavos,
          origem_custo: it.origem_custo
        }))
      });
    }
  );
};
