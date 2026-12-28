import type { FastifyPluginAsync } from 'fastify';
import { travarEstoque } from '../../db/bloqueio-estoque.js';
import {
  CompraMarca,
  ItemCompraMarca,
  gerarUuidV7,
  createProblemDetails,
  DomainError
} from '@consultorasync/core';
import { recalcularStatusEncomendas } from '../../services/encomenda-status.js';
import { separarQuantidadeItemConta } from './helpers.js';

export const comprasConferenciaRoutes: FastifyPluginAsync = async (fastify) => {
  // GET /api/compras-marca/:id/conferencia - Dados da compra para a conferência de caixa (FR-020, UX-DR2)
  fastify.get<{ Params: { id: string } }>(
    '/api/compras-marca/:id/conferencia',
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
              produto: { include: { codigos: true } },
              cliente: true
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
            'O registro de compra informado não foi localizado nesta operação.'
          )
        );
      }

      if (compra.status === 'CANCELADA') {
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(
            400,
            'COMPRA_CANCELADA',
            'Compra Cancelada',
            'Não é possível conferir uma compra que foi cancelada.'
          )
        );
      }

      const itensConferencia = compra.itens.map((it) => {
        const falta = it.quantidade_cancelada_falta || 0;
        const pendente = Math.max(0, it.quantidade - it.quantidade_recebida - falta);
        return {
          item_compra_id: it.id,
          produto_id: it.produto_id,
          produto_nome: it.produto.nome,
          produto_imagem_url: it.produto.imagem_url ?? null,
          variante: it.produto.variante,
          codigo_barras: it.produto.codigo_barras,
          codigo_revista: it.produto.codigo_revista,
          // Todos os códigos conhecidos (aprendidos inclusive): bipar casa por qualquer um.
          codigos: it.produto.codigos.map((c) => ({ id: c.id, tipo: c.tipo, valor: c.valor, fonte: c.fonte })),
          destinacao: it.destinacao,
          cliente_id: it.cliente_id,
          cliente_nome: it.cliente?.nome || null,
          encomenda_id: it.encomenda_id,
          item_conta_id: it.item_conta_id,
          quantidade_pedida: it.quantidade,
          quantidade_recebida: it.quantidade_recebida,
          quantidade_cancelada_falta: falta,
          quantidade_pendente: pendente
        };
      });

      return reply.send({
        compra_id: compra.id,
        marca_id: compra.marca_id,
        marca_nome: compra.marca.nome,
        numero_pedido: compra.numero_pedido,
        status: compra.status,
        data_pedido: compra.data_pedido.toISOString(),
        total_itens_pedidos: compra.itens.reduce((acc, i) => acc + i.quantidade, 0),
        total_itens_recebidos: compra.itens.reduce((acc, i) => acc + i.quantidade_recebida, 0),
        total_itens_cancelados_falta: compra.itens.reduce((acc, i) => acc + (i.quantidade_cancelada_falta || 0), 0),
        itens: itensConferencia
      });
    }
  );

  // POST /api/compras-marca/:id/conferencia - Confirmação de conferência com Idempotência (FR-020, AD-3, AD-7, NFR-001)
  fastify.post<{
    Params: { id: string };
    Body: {
      idempotency_key?: string;
      itens_conferidos: Array<{
        item_compra_id: string;
        quantidade: number;
        destinacao?: 'CLIENTE' | 'PRONTA_ENTREGA';
        cliente_id?: string | null;
        item_conta_id?: string | null;
      }>;
    };
  }>(
    '/api/compras-marca/:id/conferencia',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { id } = request.params;
      const session = request.session!;

      // 1. Extração da Chave de Idempotência (AD-7)
      const idempotencyKey =
        request.body?.idempotency_key ||
        (request.headers['idempotency-key'] as string) ||
        (request.headers['x-idempotency-key'] as string);

      if (!idempotencyKey || typeof idempotencyKey !== 'string' || idempotencyKey.trim().length === 0) {
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(
            400,
            'IDEMPOTENCY_KEY_OBRIGATORIA',
            'Chave de Idempotência Obrigatória',
            'A confirmação de conferência de caixa exige o envio de uma chave de idempotência válida (AD-7).'
          )
        );
      }

      const chaveNormalizada = idempotencyKey.trim();

      // 2. Consulta prévia de Idempotência existente (AD-7, NFR-008)
      const registroExistente = await request.tenantPrisma.registroIdempotencia.findUnique({
        where: {
          operacao_id_chave: {
            operacao_id: session.operacaoId,
            chave: chaveNormalizada
          }
        }
      });

      if (registroExistente) {
        // Retorna a resposta previamente computada sem reexecutar mutações
        return reply
          .status(registroExistente.status_code)
          .type('application/json')
          .send(JSON.parse(registroExistente.resposta_json));
      }

      // 3. Validação da Compra
      const compra = await request.tenantPrisma.compraMarca.findUnique({
        where: { id: id.trim() },
        include: {
          marca: true,
          itens: {
            include: {
              produto: true,
              cliente: true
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
            'A compra informada não foi localizada nesta operação.'
          )
        );
      }

      if (compra.status === 'CONFERIDA') {
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(
            400,
            'COMPRA_JA_CONFERIDA',
            'Compra Já Conferida',
            'Esta compra já foi totalmente conferida anteriormente.'
          )
        );
      }

      if (compra.status === 'CANCELADA') {
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(
            400,
            'COMPRA_CANCELADA',
            'Compra Cancelada',
            'Não é possível realizar conferência em compra cancelada.'
          )
        );
      }

      const { itens_conferidos } = request.body || {};
      if (!Array.isArray(itens_conferidos) || itens_conferidos.length === 0) {
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(
            400,
            'ITENS_OBRIGATORIOS',
            'Itens de Conferência Obrigatórios',
            'Informe ao menos um item conferido na caixa.'
          )
        );
      }

      // 4. Validação de cada item conferido. Linhas repetidas do mesmo item
      // são somadas antes de conferir o saldo (senão duas linhas furam o teto).
      const mapaItensCompra = new Map(compra.itens.map((it) => [it.id, it]));
      const agregados = new Map<string, { quantidade: number; destinacao?: string; cliente_id?: string | null; item_conta_id?: string | null }>();
      for (const itemInput of itens_conferidos) {
        if (!itemInput || typeof itemInput.item_compra_id !== 'string' || !itemInput.item_compra_id.trim()) {
          return reply.status(400).type('application/problem+json').send(
            createProblemDetails(
              400,
              'ITEM_INVALIDO',
              'Item Inválido',
              'Cada item de conferência deve indicar o item_compra_id.'
            )
          );
        }
        const chave = itemInput.item_compra_id.trim();
        const atual = agregados.get(chave) ?? { quantidade: 0 };
        atual.quantidade += itemInput.quantidade;
        atual.destinacao = atual.destinacao ?? itemInput.destinacao;
        atual.cliente_id = atual.cliente_id ?? itemInput.cliente_id;
        atual.item_conta_id = atual.item_conta_id ?? itemInput.item_conta_id;
        agregados.set(chave, atual);
      }

      const itensValidados: Array<{
        itemCompra: typeof compra.itens[0];
        quantidadeConferida: number;
        destinacao: 'CLIENTE' | 'PRONTA_ENTREGA';
        clienteId: string | null;
        itemContaId: string | null;
        encomendaId: string | null;
      }> = [];
      const conferidoPorItemConta = new Map<string, number>();

      for (const [itemCompraId, itemInput] of agregados) {
        const itemCompra = mapaItensCompra.get(itemCompraId);
        if (!itemCompra) {
          return reply.status(404).type('application/problem+json').send(
            createProblemDetails(
              404,
              'ITEM_COMPRA_NAO_ENCONTRADO',
              'Item Não Pertence a esta Compra',
              `O item ${itemCompraId} não pertence à compra informada.`
            )
          );
        }

        const qtd = itemInput.quantidade;
        if (!Number.isInteger(qtd) || qtd <= 0) {
          return reply.status(400).type('application/problem+json').send(
            createProblemDetails(
              400,
              'QUANTIDADE_INVALIDA',
              'Quantidade Inválida',
              `A quantidade conferida para o produto "${itemCompra.produto.nome}" deve ser um número inteiro maior que zero.`
            )
          );
        }

        // Conferência respeita a falta já registrada: unidade cancelada por
        // falta não pode ser conferida depois (issue #16, P0).
        const falta = itemCompra.quantidade_cancelada_falta || 0;
        const pendente = itemCompra.quantidade - itemCompra.quantidade_recebida - falta;
        if (qtd > pendente) {
          return reply.status(400).type('application/problem+json').send(
            createProblemDetails(
              400,
              'EXCEDENTE_NAO_PERMITIDO',
              'Quantidade Excedente Não Permitida',
              `Não é permitido conferir ${qtd} un para "${itemCompra.produto.nome}". O saldo pendente da compra é de apenas ${pendente} un` +
                (falta > 0 ? ` (${falta} un já foram canceladas por falta da marca).` : '.')
            )
          );
        }

        const destinacaoFinal = (itemInput.destinacao || itemCompra.destinacao) as string;
        if (destinacaoFinal !== 'CLIENTE' && destinacaoFinal !== 'PRONTA_ENTREGA') {
          return reply.status(400).type('application/problem+json').send(
            createProblemDetails(
              400,
              'DESTINACAO_INVALIDA',
              'Destinação Inválida',
              'A destinação deve ser obrigatoriamente "CLIENTE" ou "PRONTA_ENTREGA".'
            )
          );
        }

        let clienteIdFinal: string | null = null;
        let itemContaIdFinal: string | null = null;
        let encomendaIdFinal: string | null = itemCompra.encomenda_id ?? null;

        if (destinacaoFinal === 'CLIENTE') {
          clienteIdFinal = itemInput.cliente_id?.trim() || itemCompra.cliente_id;
          itemContaIdFinal = itemInput.item_conta_id?.trim() || itemCompra.item_conta_id;

          if (itemCompra.cliente_id && clienteIdFinal !== itemCompra.cliente_id) {
            return reply.status(400).type('application/problem+json').send(
              createProblemDetails(
                400,
                'VINCULO_INCOMPATIVEL',
                'Vínculo Incompatível',
                `O item de "${itemCompra.produto.nome}" já está vinculado a outra cliente neste pedido.`
              )
            );
          }
          if (itemCompra.item_conta_id && itemContaIdFinal !== itemCompra.item_conta_id) {
            return reply.status(400).type('application/problem+json').send(
              createProblemDetails(
                400,
                'VINCULO_INCOMPATIVEL',
                'Vínculo Incompatível',
                `O item de "${itemCompra.produto.nome}" já está vinculado a outra encomenda neste pedido.`
              )
            );
          }
          if (!clienteIdFinal) {
            return reply.status(400).type('application/problem+json').send(
              createProblemDetails(
                400,
                'CLIENTE_OBRIGATORIO',
                'Cliente Obrigatório para Vínculo',
                `O item do produto "${itemCompra.produto.nome}" com destinação CLIENTE exige a identificação nominal de uma cliente.`
              )
            );
          }
          const cliente = await request.tenantPrisma.cliente.findUnique({ where: { id: clienteIdFinal } });
          if (!cliente) {
            return reply.status(404).type('application/problem+json').send(
              createProblemDetails(
                404,
                'CLIENTE_NAO_ENCONTRADA',
                'Cliente Não Encontrada',
                'A cliente vinculada não foi encontrada nesta operação.'
              )
            );
          }

          if (itemContaIdFinal) {
            const itemConta = await request.tenantPrisma.itemConta.findUnique({
              where: { id: itemContaIdFinal },
              include: { conta: true }
            });
            if (!itemConta) {
              return reply.status(404).type('application/problem+json').send(
                createProblemDetails(
                  404,
                  'ITEM_CONTA_NAO_ENCONTRADO',
                  'Item da Encomenda Não Encontrado',
                  'O item de conta vinculado não foi encontrado nesta operação.'
                )
              );
            }
            if (itemConta.produto_id !== itemCompra.produto_id || itemConta.conta.cliente_id !== clienteIdFinal) {
              return reply.status(400).type('application/problem+json').send(
                createProblemDetails(
                  400,
                  'VINCULO_INCOMPATIVEL',
                  'Vínculo Incompatível',
                  'O item vinculado é de outro produto ou de outra cliente.'
                )
              );
            }
            if (itemConta.status_entrega !== 'AGUARDANDO_FABRICA') {
              return reply.status(409).type('application/problem+json').send(
                createProblemDetails(
                  409,
                  'ITEM_NAO_AGUARDANDO_MARCA',
                  'Item Não Está Aguardando a Marca',
                  `O item de "${itemCompra.produto.nome}" não está aguardando a marca (situação atual: ${itemConta.status_entrega}).`
                )
              );
            }
            const jaConferidoNesteLote = conferidoPorItemConta.get(itemConta.id) ?? 0;
            if (jaConferidoNesteLote + qtd > itemConta.quantidade) {
              return reply.status(409).type('application/problem+json').send(
                createProblemDetails(
                  409,
                  'QUANTIDADE_EXCEDE_PENDENCIA',
                  'Quantidade Excede a Pendência',
                  `A encomenda só aguarda ${itemConta.quantidade} un de "${itemCompra.produto.nome}"; não dá para reservar ${jaConferidoNesteLote + qtd} un para a cliente.`
                )
              );
            }
            conferidoPorItemConta.set(itemConta.id, jaConferidoNesteLote + qtd);
            encomendaIdFinal = itemConta.encomenda_id ?? encomendaIdFinal;
          }
        }

        itensValidados.push({
          itemCompra,
          quantidadeConferida: qtd,
          destinacao: destinacaoFinal as 'CLIENTE' | 'PRONTA_ENTREGA',
          clienteId: clienteIdFinal,
          itemContaId: itemContaIdFinal,
          encomendaId: encomendaIdFinal
        });
      }

      // 5. Transação Atômica de Atualização de Estoque, Compra e Idempotência (AD-3, AD-7, NFR-001)
      const resultadoConferencia = await (request.tenantPrisma as any).$transaction(async (tx: any) => {
        const movimentacoesRegistradas: any[] = [];
        const itensAtualizados: any[] = [];

        for (const validado of itensValidados) {
          const { itemCompra, quantidadeConferida, destinacao, clienteId, itemContaId } = validado;

          // A. Atualiza quantidade_recebida no ItemCompraMarca
          const itemAtualizado = await tx.itemCompraMarca.update({
            where: { id: itemCompra.id },
            data: {
              quantidade_recebida: { increment: quantidadeConferida }
            }
          });
          itensAtualizados.push(itemAtualizado);

          // B. Obter ou Criar EstoqueItem (Invariante AD-3: Presentes = Reservados + ProntaEntrega)
          await travarEstoque(tx, session.operacaoId, itemCompra.produto_id);
          let estoque = await tx.estoqueItem.findUnique({
            where: {
              operacao_id_produto_id: {
                operacao_id: session.operacaoId,
                produto_id: itemCompra.produto_id
              }
            }
          });

          if (!estoque) {
            estoque = await tx.estoqueItem.create({
              data: {
                id: gerarUuidV7(),
                operacao_id: session.operacaoId,
                produto_id: itemCompra.produto_id,
                presentes: 0,
                reservados: 0,
                pronta_entrega: 0
              }
            });
          }

          const presentesAnterior = estoque.presentes;
          const reservadosAnterior = estoque.reservados;
          const prontaEntregaAnterior = estoque.pronta_entrega;

          // Entrada física de frascos na mesa/estante: presentes sempre soma a quantidade conferida
          const presentesPosterior = presentesAnterior + quantidadeConferida;
          let reservadosPosterior = reservadosAnterior;
          let prontaEntregaPosterior = prontaEntregaAnterior;

          if (destinacao === 'CLIENTE' && clienteId) {
            // Reserva física nominal para cliente (FR-022, Story 3.2):
            // O frasco está presente mas reservado para a dona
            reservadosPosterior = reservadosAnterior + quantidadeConferida;

            // Só o que chegou fica reservado/cobrável/entregável: parcial
            // divide a linha do ItemConta (1 reservada + restante aguardando).
            if (itemContaId) {
              const itemContaAtual = await tx.itemConta.findUnique({ where: { id: itemContaId } });
              if (!itemContaAtual || itemContaAtual.status_entrega !== 'AGUARDANDO_FABRICA' || quantidadeConferida > itemContaAtual.quantidade) {
                throw new DomainError(
                  createProblemDetails(
                    409,
                    'ITEM_NAO_AGUARDANDO_MARCA',
                    'Item Não Está Aguardando a Marca',
                    'O item vinculado mudou de situação e não pode ser reservado nesta conferência.'
                  )
                );
              }
              await separarQuantidadeItemConta(tx, itemContaAtual, quantidadeConferida, 'RESERVADO_PRESENTE');
            }
          } else {
            // Destinação pronta-entrega: frasco disponível livremente para venda
            prontaEntregaPosterior = prontaEntregaAnterior + quantidadeConferida;
          }

          // Checagem estrita da invariante física AD-3
          if (presentesPosterior !== reservadosPosterior + prontaEntregaPosterior) {
            throw new Error(
              `Violação de Invariante de Estoque (AD-3): Presentes (${presentesPosterior}) != Reservados (${reservadosPosterior}) + ProntaEntrega (${prontaEntregaPosterior})`
            );
          }

          // Atualiza registro no estoque
          await tx.estoqueItem.update({
            where: { id: estoque.id },
            data: {
              presentes: presentesPosterior,
              reservados: reservadosPosterior,
              pronta_entrega: prontaEntregaPosterior
            }
          });

          // Registra movimentação de estoque
          const mov = await tx.movimentacaoEstoque.create({
            data: {
              id: gerarUuidV7(),
              operacao_id: session.operacaoId,
              produto_id: itemCompra.produto_id,
              estoque_item_id: estoque.id,
              tipo: 'ENTRADA_COMPRA_MARCA',
              quantidade: quantidadeConferida,
              presentes_anterior: presentesAnterior,
              presentes_posterior: presentesPosterior,
              reservados_anterior: reservadosAnterior,
              reservados_posterior: reservadosPosterior,
              pronta_entrega_anterior: prontaEntregaAnterior,
              pronta_entrega_posterior: prontaEntregaPosterior,
              compra_id: compra.id,
              operador_id: session.operadorId,
              operador_nome: session.operadorNome,
              detalhes: JSON.stringify({
                produto_nome: itemCompra.produto.nome,
                destinacao,
                cliente_id: clienteId,
                compra_id: compra.id
              })
            }
          });
          movimentacoesRegistradas.push(mov);
        }

        // C. Atualiza status geral da CompraMarca
        const itensTotais = await tx.itemCompraMarca.findMany({
          where: { compra_id: compra.id }
        });
        const todosRecebidos = itensTotais.every(
          (it: any) => (it.quantidade_recebida + (it.quantidade_cancelada_falta || 0)) >= it.quantidade
        );
        const novoStatusCompra = todosRecebidos ? 'CONFERIDA' : 'CONFERENCIA_EM_ANDAMENTO';

        const compraAtualizada = await tx.compraMarca.update({
          where: { id: compra.id },
          data: { status: novoStatusCompra }
        });

        // Status das encomendas avança: pedido feito → parcialmente recebido/recebido.
        await recalcularStatusEncomendas(
          tx,
          itensValidados.map((v) => v.encomendaId)
        );

        // D. Registro de Auditoria nominal (NFR-003, AD-1)
        await tx.registroAuditoria.create({
          data: {
            id: gerarUuidV7(),
            operacao_id: session.operacaoId,
            operador_id: session.operadorId,
            operador_nome: session.operadorNome,
            acao: 'CONFERIR_COMPRA_MARCA',
            detalhes: JSON.stringify({
              compra_id: compra.id,
              marca_id: compra.marca_id,
              marca_nome: compra.marca.nome,
              novo_status: novoStatusCompra,
              total_itens_conferidos: itensValidados.reduce((acc, i) => acc + i.quantidadeConferida, 0),
              idempotency_key: chaveNormalizada
            })
          }
        });

        // E. Resposta a ser retornada e cacheada
        const respostaPayload = {
          compra_id: compraAtualizada.id,
          status_compra: compraAtualizada.status,
          total_itens_conferidos_neste_lote: itensValidados.reduce(
            (acc, i) => acc + i.quantidadeConferida,
            0
          ),
          conferencia_concluida: todosRecebidos,
          itens_conferidos: itensValidados.map((v) => ({
            item_compra_id: v.itemCompra.id,
            produto_id: v.itemCompra.produto_id,
            produto_nome: v.itemCompra.produto.nome,
            quantidade_conferida: v.quantidadeConferida,
            destinacao: v.destinacao,
            cliente_id: v.clienteId
          }))
        };

        // F. Salvar Registro de Idempotência (AD-7)
        await tx.registroIdempotencia.create({
          data: {
            id: gerarUuidV7(),
            operacao_id: session.operacaoId,
            chave: chaveNormalizada,
            recurso: 'CONFERENCIA_COMPRA',
            status_code: 200,
            resposta_json: JSON.stringify(respostaPayload)
          }
        });

        return respostaPayload;
      });

      return reply.status(200).send(resultadoConferencia);
    }
  );
};
