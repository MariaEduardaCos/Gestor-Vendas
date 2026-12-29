import type { FastifyPluginAsync } from 'fastify';
import {
  CompraMarca,
  ItemCompraMarca,
  gerarUuidV7,
  createProblemDetails,
  quantidadeAindaPedivel
} from '@consultorasync/core';
import { recalcularStatusEncomendas } from '../../services/encomenda-status.js';
import { estimarCusto } from '../../services/custo-produto.js';
import {
  type CriarCompraBody,
  comprometidoPorItemConta,
  espelhoComProdutos
} from './helpers.js';

export const comprasCriarRoutes: FastifyPluginAsync = async (fastify) => {
  // POST /api/compras-marca - Registro de compra à marca com consolidação e vínculo nominal (FR-017, FR-018, AD-1, AD-3, NFR-003)
  fastify.post<{ Body: CriarCompraBody }>(
    '/api/compras-marca',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { marca_id, numero_pedido, observacoes, itens } = request.body || {};
      const session = request.session!;

      // Idempotência: retry (rede, clique duplo) com a mesma chave devolve a
      // compra já criada em vez de duplicar o pedido à marca.
      const idempotencyKeyBruta =
        request.body?.idempotency_key ||
        (request.headers['idempotency-key'] as string) ||
        (request.headers['x-idempotency-key'] as string);
      const chaveIdempotencia =
        typeof idempotencyKeyBruta === 'string' && idempotencyKeyBruta.trim().length > 0
          ? idempotencyKeyBruta.trim()
          : null;
      if (chaveIdempotencia) {
        const registroExistente = await request.tenantPrisma.registroIdempotencia.findUnique({
          where: {
            operacao_id_chave: { operacao_id: session.operacaoId, chave: chaveIdempotencia }
          }
        });
        if (registroExistente) {
          return reply
            .status(registroExistente.status_code)
            .type('application/json')
            .send(JSON.parse(registroExistente.resposta_json));
        }
      }

      if (!marca_id || typeof marca_id !== 'string' || marca_id.trim().length === 0) {
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(400, 'BAD_REQUEST', 'Marca Obrigatória', 'O marca_id é obrigatório para registrar a compra.')
        );
      }

      // Validação de isolamento e existência da marca
      const marca = await request.tenantPrisma.marca.findUnique({
        where: { id: marca_id.trim() }
      });

      if (!marca) {
        return reply.status(404).type('application/problem+json').send(
          createProblemDetails(
            404,
            'MARCA_NAO_ENCONTRADA',
            'Marca Não Encontrada',
            'A marca selecionada não foi encontrada nesta operação.'
          )
        );
      }

      if (!Array.isArray(itens) || itens.length === 0) {
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(
            400,
            'ITENS_OBRIGATORIOS',
            'Itens Obrigatórios',
            'Informe ao menos um item para registrar a compra à marca.'
          )
        );
      }

      // Validação e resolução de dados de produtos e clientes
      const itensProcessados: Array<{
        produto_id: string;
        produto_nome: string;
        destinacao: 'CLIENTE' | 'PRONTA_ENTREGA';
        quantidade: number;
        cliente_id: string | null;
        cliente_nome: string | null;
        encomenda_id: string | null;
        item_conta_id: string | null;
        custo_unitario_centavos: number | null;
        origem_custo: 'TABELA_ORIGINAL' | 'ESTIMADO_PERCENTUAL' | 'DESCONHECIDO';
      }> = [];

      // Soma por item da conta dentro deste mesmo pedido (linhas repetidas não furam a pendência)
      const quantidadePorItemContaNestePedido = new Map<string, number>();

      for (const itemInput of itens) {
        if (!itemInput || typeof itemInput !== 'object' || typeof itemInput.produto_id !== 'string' || !itemInput.produto_id.trim()) {
          return reply.status(400).type('application/problem+json').send(
            createProblemDetails(400, 'BAD_REQUEST', 'Produto Obrigatório', 'Cada item deve possuir um produto_id válido.')
          );
        }

        const quantidade = itemInput.quantidade;
        if (!Number.isInteger(quantidade) || quantidade <= 0) {
          return reply.status(400).type('application/problem+json').send(
            createProblemDetails(
              400,
              'QUANTIDADE_INVALIDA',
              'Quantidade Inválida',
              'A quantidade do item deve ser um número inteiro maior que zero.'
            )
          );
        }

        if (itemInput.destinacao !== 'CLIENTE' && itemInput.destinacao !== 'PRONTA_ENTREGA') {
          return reply.status(400).type('application/problem+json').send(
            createProblemDetails(
              400,
              'DESTINACAO_INVALIDA',
              'Destinação Inválida',
              'A destinação deve ser obrigatoriamente "CLIENTE" ou "PRONTA_ENTREGA".'
            )
          );
        }

        // Buscar produto na operação e validar pertinência à marca
        const produto = await request.tenantPrisma.produto.findUnique({
          where: { id: itemInput.produto_id.trim() }
        });

        if (!produto) {
          return reply.status(404).type('application/problem+json').send(
            createProblemDetails(
              404,
              'PRODUTO_NAO_ENCONTRADO',
              'Produto Não Encontrado',
              `O produto ${itemInput.produto_id} não foi encontrado na operação.`
            )
          );
        }

        if (produto.marca_id !== marca.id) {
          return reply.status(400).type('application/problem+json').send(
            createProblemDetails(
              400,
              'PRODUTO_MARCA_INCOMPATIVEL',
              'Produto de Marca Incompatível',
              `O produto "${produto.nome}" pertence a outra marca ou não está vinculado à marca desta compra.`
            )
          );
        }

        let clienteId: string | null = null;
        let clienteNome: string | null = null;

        if (itemInput.destinacao === 'CLIENTE') {
          if (!itemInput.cliente_id || typeof itemInput.cliente_id !== 'string' || itemInput.cliente_id.trim().length === 0) {
            return reply.status(400).type('application/problem+json').send(
              createProblemDetails(
                400,
                'CLIENTE_OBRIGATORIO',
                'Cliente Obrigatório para Vínculo',
                `O item do produto "${produto.nome}" com destinação CLIENTE exige a identificação nominal de uma cliente.`
              )
            );
          }

          const cliente = await request.tenantPrisma.cliente.findUnique({
            where: { id: itemInput.cliente_id.trim() }
          });

          if (!cliente) {
            return reply.status(404).type('application/problem+json').send(
              createProblemDetails(
                404,
                'CLIENTE_NAO_ENCONTRADA',
                'Cliente Não Encontrada',
                `A cliente ${itemInput.cliente_id} não foi encontrada na operação.`
              )
            );
          }

          clienteId = cliente.id;
          clienteNome = cliente.nome;
        }

        // Vínculo validado na API (issue #16, P0): encomenda_id/item_conta_id
        // não são aceitos como string solta — existência nesta operação,
        // mesma cliente, mesmo produto, estado aguardando a marca e
        // quantidade que não excede a pendência de verdade (descontado o que
        // já está em pedido aberto). É isso que impede fechar o mesmo item
        // duas vezes.
        const textoOuNull = (v: unknown) => (typeof v === 'string' && v.trim().length > 0 ? v.trim() : null);
        const encomendaIdInput = textoOuNull(itemInput.encomenda_id);
        const itemContaIdInput = textoOuNull(itemInput.item_conta_id);
        let encomendaIdFinal: string | null = null;
        let itemContaIdFinal: string | null = null;
        let itemContaVinculado: any = null;

        if (itemInput.destinacao === 'PRONTA_ENTREGA') {
          if (encomendaIdInput || itemContaIdInput || textoOuNull(itemInput.cliente_id)) {
            return reply.status(400).type('application/problem+json').send(
              createProblemDetails(
                400,
                'DESTINACAO_INVALIDA',
                'Destinação Inválida',
                `O item do produto "${produto.nome}" é de pronta-entrega e não pode ter cliente, encomenda ou item de conta vinculados.`
              )
            );
          }
        } else {
          if (encomendaIdInput && !itemContaIdInput) {
            return reply.status(400).type('application/problem+json').send(
              createProblemDetails(
                400,
                'VINCULO_INCOMPLETO',
                'Vínculo Incompleto',
                'Informe também o item_conta_id da encomenda, para a quantidade pedida ser conferida com a pendência.'
              )
            );
          }

          if (itemContaIdInput) {
            itemContaVinculado = await request.tenantPrisma.itemConta.findUnique({
              where: { id: itemContaIdInput },
              include: { conta: true }
            });
            if (!itemContaVinculado) {
              return reply.status(404).type('application/problem+json').send(
                createProblemDetails(
                  404,
                  'ITEM_CONTA_NAO_ENCONTRADO',
                  'Item da Encomenda Não Encontrado',
                  'O item de conta vinculado não foi encontrado nesta operação.'
                )
              );
            }
            if (itemContaVinculado.produto_id !== produto.id) {
              return reply.status(400).type('application/problem+json').send(
                createProblemDetails(
                  400,
                  'VINCULO_INCOMPATIVEL',
                  'Vínculo Incompatível',
                  `O item vinculado é de outro produto, não de "${produto.nome}".`
                )
              );
            }
            if (itemContaVinculado.conta.cliente_id !== clienteId) {
              return reply.status(400).type('application/problem+json').send(
                createProblemDetails(
                  400,
                  'VINCULO_INCOMPATIVEL',
                  'Vínculo Incompatível',
                  'O item vinculado pertence a outra cliente.'
                )
              );
            }
            if (encomendaIdInput && itemContaVinculado.encomenda_id !== encomendaIdInput) {
              return reply.status(400).type('application/problem+json').send(
                createProblemDetails(
                  400,
                  'VINCULO_INCOMPATIVEL',
                  'Vínculo Incompatível',
                  'O item vinculado não pertence à encomenda informada.'
                )
              );
            }
            if (itemContaVinculado.status_entrega !== 'AGUARDANDO_FABRICA') {
              return reply.status(409).type('application/problem+json').send(
                createProblemDetails(
                  409,
                  'ITEM_NAO_AGUARDANDO_MARCA',
                  'Item Não Está Aguardando a Marca',
                  `O item de "${produto.nome}" não está aguardando a marca (situação atual: ${itemContaVinculado.status_entrega}) e não pode entrar num novo pedido.`
                )
              );
            }

            const comprometidos = await comprometidoPorItemConta(request.tenantPrisma, [itemContaVinculado.id]);
            const jaPedido = comprometidos.get(itemContaVinculado.id) ?? 0;
            const nestePedido = quantidadePorItemContaNestePedido.get(itemContaVinculado.id) ?? 0;
            const pendivel = quantidadeAindaPedivel(itemContaVinculado.quantidade, jaPedido + nestePedido);
            if (quantidade > pendivel) {
              return reply.status(409).type('application/problem+json').send(
                createProblemDetails(
                  409,
                  'QUANTIDADE_EXCEDE_PENDENCIA',
                  'Quantidade Excede a Pendência',
                  pendivel === 0
                    ? `O item de "${produto.nome}" da cliente já está incluído num pedido aberto à marca e não pode ser pedido de novo.`
                    : `Só restam ${pendivel} unidade(s) de "${produto.nome}" para pedir para esta cliente (${jaPedido + nestePedido} já estão em pedido à marca); o pedido tentou incluir ${quantidade}.`
                )
              );
            }
            quantidadePorItemContaNestePedido.set(itemContaVinculado.id, nestePedido + quantidade);

            itemContaIdFinal = itemContaVinculado.id;
            encomendaIdFinal = itemContaVinculado.encomenda_id ?? null;

            if (encomendaIdFinal) {
              const encomenda = await request.tenantPrisma.encomenda.findUnique({
                where: { id: encomendaIdFinal }
              });
              if (!encomenda) {
                return reply.status(404).type('application/problem+json').send(
                  createProblemDetails(
                    404,
                    'ENCOMENDA_NAO_ENCONTRADA',
                    'Encomenda Não Encontrada',
                    'A encomenda vinculada não foi encontrada nesta operação.'
                  )
                );
              }
              if (encomenda.cliente_id !== clienteId) {
                return reply.status(400).type('application/problem+json').send(
                  createProblemDetails(
                    400,
                    'VINCULO_INCOMPATIVEL',
                    'Vínculo Incompatível',
                    'A encomenda vinculada pertence a outra cliente.'
                  )
                );
              }
              if (encomenda.status === 'CANCELADO' || encomenda.status === 'ENTREGUE') {
                return reply.status(409).type('application/problem+json').send(
                  createProblemDetails(
                    409,
                    'ENCOMENDA_ENCERRADA',
                    'Encomenda Encerrada',
                    'Esta encomenda já foi encerrada e não pode entrar num novo pedido à marca.'
                  )
                );
              }
            }
          }
        }

        // Determinação de custo
        let custoUnitarioCentavos: number | null = itemInput.custo_unitario_centavos ?? null;
        let origemCusto: 'TABELA_ORIGINAL' | 'ESTIMADO_PERCENTUAL' | 'DESCONHECIDO' = 'DESCONHECIDO';

        if (custoUnitarioCentavos !== null && custoUnitarioCentavos !== undefined) {
          if (!Number.isInteger(custoUnitarioCentavos) || custoUnitarioCentavos < 0) {
            return reply.status(400).type('application/problem+json').send(
              createProblemDetails(
                400,
                'CUSTO_INVALIDO',
                'Custo Unitário Inválido',
                'O custo unitário em centavos deve ser um número inteiro não negativo.'
              )
            );
          }
          origemCusto = 'TABELA_ORIGINAL';
        } else if (itemContaVinculado && itemContaVinculado.custo_unitario_centavos !== null) {
          // Snapshot da encomenda: o custo congelado quando a cliente encomendou.
          custoUnitarioCentavos = itemContaVinculado.custo_unitario_centavos;
          origemCusto = itemContaVinculado.origem_custo || 'DESCONHECIDO';
        } else if (produto.custo_centavos !== null && produto.custo_centavos !== undefined) {
          custoUnitarioCentavos = produto.custo_centavos;
          origemCusto = (produto.proveniencia_custo as any) || 'TABELA_ORIGINAL';
        } else {
          // Sem custo gravado: estima pelo percentual efetivo da marca
          // (referência dela se ainda sem percentual); sem percentual, desconhecido.
          const estimativa = estimarCusto(produto.preco_venda_centavos, marca);
          if (estimativa) {
            custoUnitarioCentavos = estimativa.custo_centavos;
            origemCusto = estimativa.proveniencia_custo;
          }
        }

        itensProcessados.push({
          produto_id: produto.id,
          produto_nome: produto.nome,
          destinacao: itemInput.destinacao,
          quantidade,
          cliente_id: clienteId,
          cliente_nome: clienteNome,
          encomenda_id: encomendaIdFinal,
          item_conta_id: itemContaIdFinal,
          custo_unitario_centavos: custoUnitarioCentavos,
          origem_custo: origemCusto
        });
      }

      // Domínio puro + espelho antes da transação: a resposta é montada uma
      // vez e, havendo chave de idempotência, gravada junto com a compra.
      const compraId = gerarUuidV7();
      const dataPedido = new Date();
      const domainCompra = new CompraMarca({
        id: compraId,
        operacaoId: session.operacaoId,
        marcaId: marca.id,
        marcaNome: marca.nome,
        numeroPedido: numero_pedido?.trim() || null,
        observacoes: observacoes?.trim() || null,
        status: 'PEDIDO_REGISTRADO',
        dataPedido: dataPedido.toISOString(),
        itens: itensProcessados.map(
          (i) =>
            new ItemCompraMarca({
              operacaoId: session.operacaoId,
              compraId,
              produtoId: i.produto_id,
              destinacao: i.destinacao,
              clienteId: i.cliente_id,
              clienteNome: i.cliente_nome,
              encomendaId: i.encomenda_id,
              itemContaId: i.item_conta_id,
              quantidade: i.quantidade,
              custoUnitarioCentavos: i.custo_unitario_centavos,
              origemCusto: i.origem_custo
            })
        )
      });
      const espelho = espelhoComProdutos(
        domainCompra.gerarEspelhoPorProduto(),
        await request.tenantPrisma.produto.findMany({
          where: { id: { in: itensProcessados.map((i) => i.produto_id) } }
        })
      );
      const montarPayload = (itensCriados: any[]) => ({
        id: domainCompra.id,
        operacao_id: domainCompra.operacaoId,
        marca_id: domainCompra.marcaId,
        marca_nome: domainCompra.marcaNome,
        numero_pedido: domainCompra.numeroPedido,
        observacoes: domainCompra.observacoes,
        status: domainCompra.status,
        data_pedido: domainCompra.dataPedido,
        quantidade_total_itens: domainCompra.quantidadeTotalItens,
        quantidade_itens_clientes: domainCompra.quantidadeItensClientes,
        quantidade_itens_pronta_entrega: domainCompra.quantidadeItensProntaEntrega,
        custo_total_estimado_centavos: domainCompra.custoTotalEstimadoCentavos,
        custo_total_estimado_formatado: domainCompra.custoTotalEstimadoFormatado,
        espelho_produtos: espelho,
        itens: itensCriados.map((it: any, idx: number) => ({
          id: it.id,
          produto_id: it.produto_id,
          produto_nome: itensProcessados[idx].produto_nome,
          destinacao: it.destinacao,
          quantidade: it.quantidade,
          quantidade_recebida: it.quantidade_recebida,
          quantidade_cancelada_falta: it.quantidade_cancelada_falta ?? 0,
          cliente_id: it.cliente_id,
          cliente_nome: itensProcessados[idx].cliente_nome,
          encomenda_id: it.encomenda_id,
          item_conta_id: it.item_conta_id,
          custo_unitario_centavos: it.custo_unitario_centavos,
          origem_custo: it.origem_custo
        }))
      });

      // Execução atômica da transação
      let resultado: any;
      try {
        resultado = await (request.tenantPrisma as any).$transaction(async (tx: any) => {
        // Criar CompraMarca
        const compraCriada = await tx.compraMarca.create({
          data: {
            id: compraId,
            operacao_id: session.operacaoId,
            marca_id: marca.id,
            numero_pedido: numero_pedido?.trim() || null,
            observacoes: observacoes?.trim() || null,
            status: 'PEDIDO_REGISTRADO',
            data_pedido: dataPedido
          }
        });

        // Criar itens da compra
        const itensCriados = await Promise.all(
          itensProcessados.map((item) =>
            tx.itemCompraMarca.create({
              data: {
                id: gerarUuidV7(),
                operacao_id: session.operacaoId,
                compra_id: compraId,
                produto_id: item.produto_id,
                destinacao: item.destinacao,
                quantidade: item.quantidade,
                quantidade_recebida: 0,
                cliente_id: item.cliente_id,
                encomenda_id: item.encomenda_id,
                item_conta_id: item.item_conta_id,
                custo_unitario_centavos: item.custo_unitario_centavos,
                origem_custo: item.origem_custo
              }
            })
          )
        );

        // Produto que ainda não tinha custo ganha a estimativa usada nesta compra.
        for (const item of itensProcessados) {
          if (item.origem_custo === 'ESTIMADO_PERCENTUAL' && item.custo_unitario_centavos !== null) {
            await tx.produto.updateMany({
              where: { id: item.produto_id, operacao_id: session.operacaoId, custo_centavos: null },
              data: { custo_centavos: item.custo_unitario_centavos, proveniencia_custo: 'ESTIMADO_PERCENTUAL' }
            });
          }
        }

        // Registro de Auditoria nominal (NFR-003, AD-1)
        await tx.registroAuditoria.create({
          data: {
            id: gerarUuidV7(),
            operacao_id: session.operacaoId,
            operador_id: session.operadorId,
            operador_nome: session.operadorNome,
            acao: 'REGISTRAR_COMPRA_MARCA',
            detalhes: JSON.stringify({
              compra_id: compraId,
              marca_id: marca.id,
              marca_nome: marca.nome,
              numero_pedido: compraCriada.numero_pedido,
              total_itens: itensProcessados.reduce((acc, i) => acc + i.quantidade, 0),
              total_produtos_distintos: new Set(itensProcessados.map((i) => i.produto_id)).size,
              clientes_vinculados: itensProcessados.filter((i) => i.cliente_id).map((i) => i.cliente_id)
            })
          }
        });

        // Status da encomenda avança de verdade: aguardando → pedido feito.
        await recalcularStatusEncomendas(
          tx,
          itensProcessados.map((i) => i.encomenda_id)
        );

        if (chaveIdempotencia) {
          await tx.registroIdempotencia.create({
            data: {
              id: gerarUuidV7(),
              operacao_id: session.operacaoId,
              chave: chaveIdempotencia,
              recurso: 'CRIAR_COMPRA_MARCA',
              status_code: 201,
              resposta_json: JSON.stringify(montarPayload(itensCriados))
            }
          });
        }

        return { compra: compraCriada, itens: itensCriados };
        });
      } catch (err: any) {
        // Corrida de retry com a mesma chave: a outra requisição gravou
        // primeiro; devolve a resposta dela em vez de duplicar o pedido.
        if (chaveIdempotencia && err?.code === 'P2002') {
          const registro = await request.tenantPrisma.registroIdempotencia.findUnique({
            where: {
              operacao_id_chave: { operacao_id: session.operacaoId, chave: chaveIdempotencia }
            }
          });
          if (registro) {
            return reply.status(registro.status_code).type('application/json').send(JSON.parse(registro.resposta_json));
          }
        }
        throw err;
      }

      return reply.status(201).send(montarPayload(resultado.itens));
    }
  );
};
