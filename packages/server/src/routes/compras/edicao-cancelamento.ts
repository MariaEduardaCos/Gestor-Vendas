import type { FastifyPluginAsync } from 'fastify';
import {
  CompraMarca,
  ItemCompraMarca,
  gerarUuidV7,
  createProblemDetails,
  quantidadeAindaPedivel,
  compraPodeSerCancelada,
  compraPodeEditarItens
} from '@consultorasync/core';
import { recalcularStatusEncomendas } from '../../services/encomenda-status.js';
import {
  type CancelarCompraBody,
  type EditarCompraBody,
  comprometidoPorItemConta,
  espelhoComProdutos
} from './helpers.js';

export const comprasEdicaoCancelamentoRoutes: FastifyPluginAsync = async (fastify) => {
  // PATCH /api/compras-marca/:id - Editar pedido à marca (issue #16, Bloco C)
  fastify.patch<{ Params: { id: string }; Body: EditarCompraBody }>(
    '/api/compras-marca/:id',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { id } = request.params;
      const { numero_pedido, observacoes, itens } = request.body || {};
      const session = request.session!;

      const compra = await request.tenantPrisma.compraMarca.findUnique({
        where: { id: id.trim() },
        include: {
          marca: true,
          itens: true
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

      if (compra.status === 'CANCELADA') {
        return reply.status(409).type('application/problem+json').send(
          createProblemDetails(
            409,
            'COMPRA_CANCELADA',
            'Pedido Cancelado',
            'Não é possível editar um pedido que já foi cancelado.'
          )
        );
      }

      const numeroPedidoNovo =
        numero_pedido !== undefined
          ? typeof numero_pedido === 'string' && numero_pedido.trim().length > 0
            ? numero_pedido.trim()
            : null
          : compra.numero_pedido;

      const observacoesNovas =
        observacoes !== undefined
          ? typeof observacoes === 'string' && observacoes.trim().length > 0
            ? observacoes.trim()
            : null
          : compra.observacoes;

      const alterandoItens = itens !== undefined;
      type ItemEditado = {
        produto_id: string;
        destinacao: 'CLIENTE' | 'PRONTA_ENTREGA';
        quantidade: number;
        cliente_id: string | null;
        encomenda_id: string | null;
        item_conta_id: string | null;
        custo_unitario_centavos: number | null;
        origem_custo: string;
      };
      const itensProcessados: ItemEditado[] = [];

      if (alterandoItens) {
        if (!compraPodeEditarItens({ status: compra.status, itens: compra.itens })) {
          return reply.status(409).type('application/problem+json').send(
            createProblemDetails(
              409,
              'COMPRA_JA_CONFERIDA',
              'Itens Bloqueados para Edição',
              'Não é possível alterar os itens de um pedido que já teve conferência ou falta registrada. Você ainda pode editar o número do pedido e as observações.'
            )
          );
        }

        if (!Array.isArray(itens) || itens.length === 0) {
          return reply.status(400).type('application/problem+json').send(
            createProblemDetails(
              400,
              'ITENS_OBRIGATORIOS',
              'Itens Obrigatórios',
              'O pedido à marca precisa conter ao menos um item.'
            )
          );
        }

        const quantidadePorItemContaNestePedido = new Map<string, number>();

        for (const itemInput of itens) {
          if (!itemInput || typeof itemInput !== 'object' || typeof itemInput.produto_id !== 'string' || !itemInput.produto_id.trim()) {
            return reply.status(400).type('application/problem+json').send(
              createProblemDetails(400, 'BAD_REQUEST', 'Produto Obrigatório', 'Cada item deve possuir um produto_id válido.')
            );
          }

          if (!Number.isInteger(itemInput.quantidade) || itemInput.quantidade <= 0) {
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

          if (produto.marca_id !== compra.marca_id) {
            return reply.status(400).type('application/problem+json').send(
              createProblemDetails(
                400,
                'PRODUTO_MARCA_INCOMPATIVEL',
                'Produto de Marca Incompatível',
                `O produto "${produto.nome}" pertence a outra marca e não pode entrar neste pedido.`
              )
            );
          }

          const textoOuNull = (v: unknown) => (typeof v === 'string' && v.trim().length > 0 ? v.trim() : null);
          const clienteIdInput = textoOuNull(itemInput.cliente_id);
          const encomendaIdInput = textoOuNull(itemInput.encomenda_id);
          const itemContaIdInput = textoOuNull(itemInput.item_conta_id);

          let clienteIdFinal: string | null = null;
          let encomendaIdFinal: string | null = null;
          let itemContaIdFinal: string | null = null;
          let itemContaVinculado: any = null;

          if (itemInput.destinacao === 'PRONTA_ENTREGA') {
            if (clienteIdInput || encomendaIdInput || itemContaIdInput) {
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
            if (!clienteIdInput) {
              return reply.status(400).type('application/problem+json').send(
                createProblemDetails(
                  400,
                  'CLIENTE_OBRIGATORIO',
                  'Cliente Obrigatório para Vínculo',
                  `O item do produto "${produto.nome}" com destinação CLIENTE exige a identificação nominal de uma cliente.`
                )
              );
            }

            const cliente = await request.tenantPrisma.cliente.findUnique({ where: { id: clienteIdInput } });
            if (!cliente) {
              return reply.status(404).type('application/problem+json').send(
                createProblemDetails(404, 'CLIENTE_NAO_ENCONTRADA', 'Cliente Não Encontrada', `A cliente ${clienteIdInput} não foi encontrada na operação.`)
              );
            }
            clienteIdFinal = cliente.id;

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
                  createProblemDetails(404, 'ITEM_CONTA_NAO_ENCONTRADO', 'Item da Encomenda Não Encontrado', 'O item de conta vinculado não foi encontrado nesta operação.')
                );
              }
              if (itemContaVinculado.produto_id !== produto.id || itemContaVinculado.conta.cliente_id !== clienteIdFinal) {
                return reply.status(400).type('application/problem+json').send(
                  createProblemDetails(400, 'VINCULO_INCOMPATIVEL', 'Vínculo Incompatível', 'O item vinculado não corresponde ao produto ou cliente informados.')
                );
              }
              if (encomendaIdInput && itemContaVinculado.encomenda_id !== encomendaIdInput) {
                return reply.status(400).type('application/problem+json').send(
                  createProblemDetails(400, 'VINCULO_INCOMPATIVEL', 'Vínculo Incompatível', 'O item vinculado não pertence à encomenda informada.')
                );
              }
              if (itemContaVinculado.status_entrega !== 'AGUARDANDO_FABRICA') {
                return reply.status(409).type('application/problem+json').send(
                  createProblemDetails(
                    409,
                    'ITEM_NAO_AGUARDANDO_MARCA',
                    'Item Não Está Aguardando a Marca',
                    `O item de "${produto.nome}" não está aguardando a marca (situação atual: ${itemContaVinculado.status_entrega}).`
                  )
                );
              }

              // Exclui os itens atuais deste próprio pedido ao verificar pendência disponível
              const comprometidos = await comprometidoPorItemConta(request.tenantPrisma, [itemContaVinculado.id], compra.id);
              const jaPedidoOutros = comprometidos.get(itemContaVinculado.id) ?? 0;
              const jaNestePedido = quantidadePorItemContaNestePedido.get(itemContaVinculado.id) ?? 0;
              const disponivel = quantidadeAindaPedivel(itemContaVinculado.quantidade, jaPedidoOutros + jaNestePedido);
              if (itemInput.quantidade > disponivel) {
                return reply.status(409).type('application/problem+json').send(
                  createProblemDetails(
                    409,
                    'QUANTIDADE_EXCEDE_PENDENCIA',
                    'Quantidade Excede a Pendência',
                    `O item de "${produto.nome}" só tem ${disponivel} unidade(s) disponível(is) para pedir.`
                  )
                );
              }
              quantidadePorItemContaNestePedido.set(itemContaVinculado.id, jaNestePedido + itemInput.quantidade);
              itemContaIdFinal = itemContaVinculado.id;
              encomendaIdFinal = itemContaVinculado.encomenda_id ?? encomendaIdInput;
            }
          }

          let custoFinal: number | null = null;
          let origemCustoFinal = 'DESCONHECIDO';
          if (itemContaVinculado) {
            custoFinal = itemContaVinculado.custo_unitario_centavos;
            origemCustoFinal = itemContaVinculado.origem_custo;
          } else if (typeof itemInput.custo_unitario_centavos === 'number' && Number.isInteger(itemInput.custo_unitario_centavos) && itemInput.custo_unitario_centavos >= 0) {
            custoFinal = itemInput.custo_unitario_centavos;
            origemCustoFinal = 'TABELA_ORIGINAL';
          } else if (produto.custo_centavos !== null) {
            custoFinal = produto.custo_centavos;
            origemCustoFinal = produto.proveniencia_custo === 'ESTIMADO_PERCENTUAL' ? 'ESTIMADO_PERCENTUAL' : 'TABELA_ORIGINAL';
          }

          itensProcessados.push({
            produto_id: produto.id,
            destinacao: itemInput.destinacao,
            quantidade: itemInput.quantidade,
            cliente_id: clienteIdFinal,
            encomenda_id: encomendaIdFinal,
            item_conta_id: itemContaIdFinal,
            custo_unitario_centavos: custoFinal,
            origem_custo: origemCustoFinal
          });
        }
      }

      const compraAtualizada = await request.tenantPrisma.$transaction(async (tx: any) => {
        const encomendasAfetadas = new Set<string>();
        for (const itAntigo of compra.itens) {
          if (itAntigo.encomenda_id) encomendasAfetadas.add(itAntigo.encomenda_id);
        }

        if (alterandoItens) {
          await tx.itemCompraMarca.deleteMany({ where: { compra_id: compra.id } });
          for (const itNovo of itensProcessados) {
            if (itNovo.encomenda_id) encomendasAfetadas.add(itNovo.encomenda_id);
            await tx.itemCompraMarca.create({
              data: {
                id: gerarUuidV7(),
                operacao_id: session.operacaoId,
                compra_id: compra.id,
                produto_id: itNovo.produto_id,
                destinacao: itNovo.destinacao,
                quantidade: itNovo.quantidade,
                cliente_id: itNovo.cliente_id,
                encomenda_id: itNovo.encomenda_id,
                item_conta_id: itNovo.item_conta_id,
                custo_unitario_centavos: itNovo.custo_unitario_centavos,
                origem_custo: itNovo.origem_custo
              }
            });
          }
        }

        const atualizada = await tx.compraMarca.update({
          where: { id: compra.id },
          data: {
            numero_pedido: numeroPedidoNovo,
            observacoes: observacoesNovas
          },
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

        if (alterandoItens && encomendasAfetadas.size > 0) {
          await recalcularStatusEncomendas(tx, Array.from(encomendasAfetadas));
        }

        await tx.registroAuditoria.create({
          data: {
            id: gerarUuidV7(),
            operacao_id: session.operacaoId,
            operador_id: session.operadorId,
            operador_nome: session.operadorNome,
            acao: 'EDITAR_COMPRA_MARCA',
            detalhes: JSON.stringify({
              compra_id: compra.id,
              marca_nome: compra.marca.nome,
              numero_pedido: numeroPedidoNovo,
              itens_alterados: alterandoItens,
              total_itens: atualizada.itens.reduce((acc: number, it: any) => acc + it.quantidade, 0)
            })
          }
        });

        return atualizada;
      });

      const domainItens = compraAtualizada.itens.map(
        (it: any) =>
          new ItemCompraMarca({
            id: it.id,
            operacaoId: it.operacao_id,
            compraId: it.compra_id,
            produtoId: it.produto_id,
            destinacao: it.destinacao,
            clienteId: it.cliente_id,
            clienteNome: it.cliente?.nome || null,
            encomendaId: it.encomenda_id,
            itemContaId: it.item_conta_id,
            quantidade: it.quantidade,
            quantidadeRecebida: it.quantidade_recebida,
            quantidadeCanceladaFalta: it.quantidade_cancelada_falta || 0,
            custoUnitarioCentavos: it.custo_unitario_centavos,
            origemCusto: it.origem_custo
          })
      );

      const domainCompra = new CompraMarca({
        id: compraAtualizada.id,
        operacaoId: compraAtualizada.operacao_id,
        marcaId: compraAtualizada.marca_id,
        marcaNome: compraAtualizada.marca.nome,
        numeroPedido: compraAtualizada.numero_pedido,
        observacoes: compraAtualizada.observacoes,
        status: compraAtualizada.status as any,
        dataPedido: compraAtualizada.data_pedido.toISOString(),
        itens: domainItens
      });

      const espelho = espelhoComProdutos(
        domainCompra.gerarEspelhoPorProduto(),
        compraAtualizada.itens.map((it: any) => it.produto)
      );

      return reply.status(200).send({
        id: domainCompra.id,
        operacao_id: domainCompra.operacaoId,
        marca_id: domainCompra.marcaId,
        marca_nome: domainCompra.marcaNome,
        marca_pedido_minimo_centavos: compraAtualizada.marca.pedido_minimo_centavos ?? null,
        numero_pedido: domainCompra.numeroPedido,
        observacoes: domainCompra.observacoes,
        status: domainCompra.status,
        pode_editar_itens: compraPodeEditarItens({ status: compraAtualizada.status, itens: compraAtualizada.itens }),
        pode_cancelar: compraPodeSerCancelada({ status: compraAtualizada.status, itens: compraAtualizada.itens }),
        data_pedido: domainCompra.dataPedido,
        quantidade_total_itens: domainCompra.quantidadeTotalItens,
        quantidade_itens_clientes: domainCompra.quantidadeItensClientes,
        quantidade_itens_pronta_entrega: domainCompra.quantidadeItensProntaEntrega,
        custo_total_estimado_centavos: domainCompra.custoTotalEstimadoCentavos,
        custo_total_estimado_formatado: domainCompra.custoTotalEstimadoFormatado,
        espelho_produtos: espelho,
        itens: compraAtualizada.itens.map((it: any) => ({
          id: it.id,
          produto_id: it.produto_id,
          produto_nome: it.produto.nome,
          variante: it.produto.variante,
          codigo_revista: it.produto.codigo_revista,
          codigo_barras: it.produto.codigo_barras,
          imagem_url: it.produto.imagem_url,
          destinacao: it.destinacao,
          quantidade: it.quantidade,
          quantidade_recebida: it.quantidade_recebida,
          quantidade_cancelada_falta: it.quantidade_cancelada_falta || 0,
          quantidade_pendente: Math.max(0, it.quantidade - it.quantidade_recebida - (it.quantidade_cancelada_falta || 0)),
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

  // POST /api/compras-marca/:id/cancelar - Cancelar pedido antes da conferência (issue #16, Bloco C)
  fastify.post<{ Params: { id: string }; Body: CancelarCompraBody }>(
    '/api/compras-marca/:id/cancelar',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { id } = request.params;
      const { motivo } = request.body || {};
      const session = request.session!;

      const compra = await request.tenantPrisma.compraMarca.findUnique({
        where: { id: id.trim() },
        include: {
          marca: true,
          itens: true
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

      if (compra.status === 'CANCELADA') {
        return reply.status(409).type('application/problem+json').send(
          createProblemDetails(
            409,
            'COMPRA_JA_CANCELADA',
            'Pedido Já Cancelado',
            'Este pedido à marca já está cancelado.'
          )
        );
      }

      if (!compraPodeSerCancelada({ status: compra.status, itens: compra.itens })) {
        return reply.status(409).type('application/problem+json').send(
          createProblemDetails(
            409,
            'COMPRA_JA_CONFERIDA',
            'Pedido Não Pode Ser Cancelado',
            'Este pedido já teve itens conferidos ou marcados em falta e não pode mais ser cancelado.'
          )
        );
      }

      const boletosAtivos = await request.tenantPrisma.boleto.count({
        where: {
          compra_id: compra.id,
          status: { not: 'CANCELADO' }
        }
      });

      if (boletosAtivos > 0) {
        return reply.status(409).type('application/problem+json').send(
          createProblemDetails(
            409,
            'COMPRA_COM_BOLETOS',
            'Pedido Possui Boletos Ativos',
            'Cancele os boletos vinculados a este pedido antes de cancelar o pedido à marca.'
          )
        );
      }

      const encomendasIds = Array.from(
        new Set(compra.itens.map((it) => it.encomenda_id).filter((eid): eid is string => Boolean(eid)))
      );

      await request.tenantPrisma.$transaction(async (tx: any) => {
        await tx.compraMarca.update({
          where: { id: compra.id },
          data: { status: 'CANCELADA' }
        });

        if (encomendasIds.length > 0) {
          await recalcularStatusEncomendas(tx, encomendasIds);
        }

        await tx.registroAuditoria.create({
          data: {
            id: gerarUuidV7(),
            operacao_id: session.operacaoId,
            operador_id: session.operadorId,
            operador_nome: session.operadorNome,
            acao: 'CANCELAR_COMPRA_MARCA',
            detalhes: JSON.stringify({
              compra_id: compra.id,
              marca_nome: compra.marca.nome,
              motivo: typeof motivo === 'string' && motivo.trim() ? motivo.trim() : null,
              encomendas_liberadas: encomendasIds.length
            })
          }
        });
      });

      return reply.status(200).send({
        id: compra.id,
        status: 'CANCELADA',
        encomendas_liberadas: encomendasIds.length
      });
    }
  );
};
