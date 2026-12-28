import type { FastifyPluginAsync } from 'fastify';
import {
  CompraMarca,
  ItemCompraMarca,
  gerarUuidV7,
  createProblemDetails,
  DomainError
} from '@consultorasync/core';
import { recalcularStatusEncomendas } from '../../services/encomenda-status.js';
import { separarQuantidadeItemConta } from './helpers.js';

export const comprasFaltaFabricaRoutes: FastifyPluginAsync = async (fastify) => {
  // POST /api/compras-marca/:id/falta-fabrica - Tratamento de falta definitiva da fábrica com ajuste contábil (FR-024, Refinamento Elicitação, AD-5, AD-7)
  fastify.post<{
    Params: { id: string };
    Body: {
      idempotency_key?: string;
      item_compra_id: string;
      quantidade_em_falta: number;
      motivo?: string;
    };
  }>(
    '/api/compras-marca/:id/falta-fabrica',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { id } = request.params;
      const session = request.session!;

      // 1. Idempotência (AD-7)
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
            'O registro de falta da fábrica exige o envio de uma chave de idempotência válida (AD-7).'
          )
        );
      }

      const chaveNormalizada = idempotencyKey.trim();

      // 2. Consulta de Idempotência prévia
      const registroExistente = await request.tenantPrisma.registroIdempotencia.findFirst({
        where: { chave: chaveNormalizada }
      });

      if (registroExistente) {
        return reply
          .status(registroExistente.status_code)
          .type('application/json')
          .send(JSON.parse(registroExistente.resposta_json));
      }

      // 3. Validação da Compra e Item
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

      if (compra.status === 'CANCELADA') {
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(
            400,
            'COMPRA_CANCELADA',
            'Compra Cancelada',
            'Não é possível registrar falta para compra cancelada.'
          )
        );
      }

      const { item_compra_id, quantidade_em_falta, motivo } = request.body || {};

      if (!item_compra_id || typeof item_compra_id !== 'string') {
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(
            400,
            'ITEM_OBRIGATORIO',
            'Item da Compra Obrigatório',
            'Informe o item_compra_id afetado pela falta de fábrica.'
          )
        );
      }

      const itemCompra = compra.itens.find((it) => it.id === item_compra_id.trim());
      if (!itemCompra) {
        return reply.status(404).type('application/problem+json').send(
          createProblemDetails(
            404,
            'ITEM_NAO_ENCONTRADO',
            'Item Não Encontrado na Compra',
            'O item informado não pertence a este registro de compra.'
          )
        );
      }

      if (!Number.isInteger(quantidade_em_falta) || quantidade_em_falta <= 0) {
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(
            400,
            'QUANTIDADE_INVALIDA',
            'Quantidade Inválida',
            'A quantidade em falta deve ser um número inteiro maior que zero.'
          )
        );
      }

      const faltaAtual = itemCompra.quantidade_cancelada_falta || 0;
      const pendenteReal = itemCompra.quantidade - itemCompra.quantidade_recebida - faltaAtual;

      if (quantidade_em_falta > pendenteReal) {
        return reply.status(400).type('application/problem+json').send(
          createProblemDetails(
            400,
            'FALTA_EXCEDE_PENDENCIA',
            'Quantidade de Falta Excede Pendência',
            `Não é possível cancelar ${quantidade_em_falta} un em falta para "${itemCompra.produto.nome}". O saldo pendente é de apenas ${pendenteReal} un.`
          )
        );
      }

      // 4. Transação Atômica: cancelamento de saldo, sem baixa de estoque (AD-3), ajuste de conta de cliente e emissão de obrigação contábil (AD-5, FR-024)
      const resultadoFalta = await (request.tenantPrisma as any).$transaction(async (tx: any) => {
        // A. Atualiza ItemCompraMarca
        await tx.itemCompraMarca.update({
          where: { id: itemCompra.id },
          data: {
            quantidade_cancelada_falta: { increment: quantidade_em_falta }
          }
        });

        let ajusteContaCliente: any = null;
        let obrigacaoContabil: any = null;
        let encomendaIdFalta: string | null = itemCompra.encomenda_id ?? null;

        // B. Se for encomenda de cliente, ajustar ItemConta e Conta
        if (itemCompra.item_conta_id) {
          const itemConta = await tx.itemConta.findUnique({
            where: { id: itemCompra.item_conta_id },
            include: { conta: true }
          });

          if (itemConta) {
            encomendaIdFalta = itemConta.encomenda_id ?? encomendaIdFalta;
            if (
              itemConta.status_entrega === 'ENTREGUE' ||
              itemConta.status_entrega === 'CANCELADO' ||
              itemConta.status_entrega === 'CANCELADO_FALTA_FABRICA' ||
              quantidade_em_falta > itemConta.quantidade
            ) {
              throw new DomainError(
                createProblemDetails(
                  409,
                  'FALTA_INCOMPATIVEL_COM_ITEM',
                  'Falta Incompatível com o Item',
                  'A quantidade em falta não cabe no que ainda aguarda a marca nesta encomenda.'
                )
              );
            }
            // Falta parcial não cancela o item inteiro: divide a linha e só a
            // quantidade que faltou vira CANCELADO_FALTA_FABRICA.
            await separarQuantidadeItemConta(tx, itemConta, quantidade_em_falta, 'CANCELADO_FALTA_FABRICA');

            // Valor do item cancelado a abater da conta
            const valorAbatimentoCentavos = itemConta.preco_unitario_centavos * quantidade_em_falta;
            const contaAtual = itemConta.conta;
            const novoValorTotalConta = Math.max(0, contaAtual.valor_total - valorAbatimentoCentavos);

            // Verifica se a conta já tinha pagamentos registrados que agora superam o novo valor total (AD-5, FR-024)
            let excedenteCentavos = 0;
            if (contaAtual.total_pago > novoValorTotalConta) {
              excedenteCentavos = contaAtual.total_pago - novoValorTotalConta;
              obrigacaoContabil = {
                tipo: 'ESTORNO_OU_CREDITO_PENDENTE',
                cliente_id: contaAtual.cliente_id,
                conta_id: contaAtual.id,
                excedente_centavos: excedenteCentavos,
                excedente_formatado: `R$ ${(excedenteCentavos / 100).toFixed(2).replace('.', ',')}`,
                motivo: motivo || 'Falta comunicada pela fábrica em produto encomendado e já pago.'
              };

              // Registrar auditoria de obrigação contábil
              await tx.registroAuditoria.create({
                data: {
                  id: gerarUuidV7(),
                  operacao_id: session.operacaoId,
                  operador_id: session.operadorId,
                  operador_nome: session.operadorNome,
                  acao: 'OBRIGACAO_CONTABIL_EXCEDENTE_FALTA',
                  detalhes: JSON.stringify(obrigacaoContabil)
                }
              });

              // Criar entidade ExcedentePendente para resolução transparente (FR-038, AD-5)
              await tx.excedentePendente.create({
                data: {
                  id: gerarUuidV7(),
                  operacao_id: session.operacaoId,
                  conta_id: contaAtual.id,
                  cliente_id: contaAtual.cliente_id,
                  valor_centavos: excedenteCentavos,
                  origem: 'FALTA_FABRICA',
                  status: 'PENDENTE',
                  operador_id: session.operadorId,
                  operador_nome: session.operadorNome,
                  criado_em: new Date()
                }
              });
            }

            // Atualiza a Conta
            const novoStatusConta =
              novoValorTotalConta === 0
                ? 'QUITADA'
                : contaAtual.total_pago >= novoValorTotalConta
                ? 'QUITADA'
                : contaAtual.total_pago > 0
                ? 'PARCIALMENTE_PAGA'
                : 'ABERTA';

            await tx.conta.update({
              where: { id: contaAtual.id },
              data: {
                valor_total: novoValorTotalConta,
                status: novoStatusConta
              }
            });

            ajusteContaCliente = {
              conta_id: contaAtual.id,
              cliente_id: contaAtual.cliente_id,
              valor_anterior_centavos: contaAtual.valor_total,
              valor_novo_centavos: novoValorTotalConta,
              abatimento_centavos: valorAbatimentoCentavos,
              excedente_centavos: excedenteCentavos
            };
          }
        }

        // C. Checar se a compra está totalmente concluída (todos os itens recebidos ou cancelados)
        const itensTotais = await tx.itemCompraMarca.findMany({
          where: { compra_id: compra.id }
        });
        const todosResolvidos = itensTotais.every(
          (it: any) => (it.quantidade_recebida + (it.quantidade_cancelada_falta || 0)) >= it.quantidade
        );
        const novoStatusCompra = todosResolvidos ? 'CONFERIDA' : 'CONFERENCIA_EM_ANDAMENTO';

        await tx.compraMarca.update({
          where: { id: compra.id },
          data: { status: novoStatusCompra }
        });

        await recalcularStatusEncomendas(tx, [encomendaIdFalta]);

        // D. Auditoria nominal
        await tx.registroAuditoria.create({
          data: {
            id: gerarUuidV7(),
            operacao_id: session.operacaoId,
            operador_id: session.operadorId,
            operador_nome: session.operadorNome,
            acao: 'REGISTRAR_FALTA_FABRICA',
            detalhes: JSON.stringify({
              compra_id: compra.id,
              item_compra_id: itemCompra.id,
              produto_nome: itemCompra.produto.nome,
              quantidade_cancelada_falta: quantidade_em_falta,
              motivo: motivo || 'Falta comunicada pela fábrica',
              novo_status_compra: novoStatusCompra,
              ajuste_conta_cliente: ajusteContaCliente,
              obrigacao_contabil: obrigacaoContabil
            })
          }
        });

        // E. Resposta a persistir no registro de idempotência
        const respostaPayload = {
          compra_id: compra.id,
          status_compra: novoStatusCompra,
          item_compra_id: itemCompra.id,
          produto_nome: itemCompra.produto.nome,
          quantidade_cancelada_falta: quantidade_em_falta,
          quantidade_total_falta_item: faltaAtual + quantidade_em_falta,
          conferencia_concluida: todosResolvidos,
          ajuste_conta_cliente: ajusteContaCliente,
          obrigacao_contabil: obrigacaoContabil
        };

        await tx.registroIdempotencia.create({
          data: {
            id: gerarUuidV7(),
            operacao_id: session.operacaoId,
            chave: chaveNormalizada,
            recurso: 'FALTA_FABRICA_COMPRA',
            status_code: 200,
            resposta_json: JSON.stringify(respostaPayload)
          }
        });

        return respostaPayload;
      });

      return reply.status(200).send(resultadoFalta);
    }
  );
};
