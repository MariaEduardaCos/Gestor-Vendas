import { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import {
  Centavos,
  createProblemDetails,
  formatarDataRecibo,
  mensagemReciboWhatsApp,
  montarReciboConta,
  montarReciboPagamento,
  type Recibo
} from '@consultorasync/core';

/**
 * Recibo de pagamento da cliente (pedido de 21/12/2026).
 *
 * Rota no servidor (e não montagem no web a partir da ficha) porque a ficha não
 * traz o nome da operação e o saldo "logo após aquele pagamento" precisa de
 * todos os pagamentos da conta em ordem — aqui isso sai de uma consulta só,
 * sempre pelo tenantPrisma: conta/pagamento de outra operação = 404.
 *
 * O cálculo em si é puro, no core (domain/recibo.ts). Valores vêm dos snapshots
 * dos itens da conta, nunca do preço atual do produto. Recibo de pagamento,
 * não nota fiscal: nenhum dado fiscal é gerado (a operação só tem nome).
 */

type Tenant = FastifyRequest['tenantPrisma'];

async function carregarConta(db: Tenant, contaId: string) {
  return db.conta.findUnique({
    where: { id: contaId },
    include: {
      cliente: true,
      itens: { include: { produto: true }, orderBy: { criado_em: 'asc' } },
      pagamentos: { orderBy: { criado_em: 'asc' } }
    }
  });
}

function respostaRecibo(recibo: Recibo, contaId: string) {
  const fmt = (c: number) => Centavos.deInteiro(c).paraFormatado();
  return {
    ...recibo,
    conta_id: contaId,
    data_formatada: formatarDataRecibo(recibo.data_pagamento),
    subtotal_formatado: fmt(recibo.subtotal_centavos),
    desconto_formatado: fmt(recibo.desconto_centavos),
    acrescimo_formatado: fmt(recibo.acrescimo_centavos),
    total_formatado: fmt(recibo.total_centavos),
    valor_pago_formatado: fmt(recibo.valor_pago_centavos),
    total_pago_formatado: fmt(recibo.total_pago_centavos),
    saldo_restante_formatado: fmt(recibo.saldo_restante_centavos),
    excedente_formatado: fmt(recibo.excedente_centavos),
    itens: recibo.itens.map((i) => ({
      ...i,
      preco_unitario_formatado: fmt(i.preco_unitario_centavos),
      subtotal_formatado: fmt(i.subtotal_centavos)
    })),
    // Texto pronto: o web só abre o WhatsApp com ele; nada é enviado sozinho.
    mensagem_whatsapp: mensagemReciboWhatsApp(recibo, fmt)
  };
}

function problema(reply: FastifyReply, status: number, codigo: string, titulo: string, detalhe: string) {
  return reply.status(status).type('application/problem+json').send(createProblemDetails(status, codigo, titulo, detalhe));
}

export const recibosRoutes: FastifyPluginAsync = async (fastify) => {
  async function montarBase(request: FastifyRequest, contaId: string) {
    const conta = await carregarConta(request.tenantPrisma, contaId);
    if (!conta) return null;
    const operacao = await request.tenantPrisma.operacao.findUnique({
      where: { id: request.session!.operacaoId }
    });
    return {
      conta,
      base: {
        operacaoNome: operacao?.nome ?? '',
        cliente: { nome: conta.cliente.nome, telefone: conta.cliente.telefone },
        conta: {
          id: conta.id,
          valor_total_centavos: conta.valor_total,
          itens: conta.itens.map((i: any) => ({
            nome: i.produto.nome,
            variante: i.produto.variante,
            quantidade: i.quantidade,
            preco_unitario_centavos: i.preco_unitario_centavos,
            status_entrega: i.status_entrega
          }))
        },
        pagamentos: conta.pagamentos.map((p: any) => ({
          id: p.id,
          valor_pago_centavos: p.valor_pago_centavos,
          forma_pagamento: p.forma_pagamento,
          data_pagamento: p.data_pagamento.toISOString(),
          criado_em: p.criado_em.toISOString(),
          status: p.status
        }))
      }
    };
  }

  // GET /api/contas/:id/pagamentos/:pagamentoId/recibo — recibo de um pagamento
  fastify.get<{ Params: { id: string; pagamentoId: string } }>(
    '/api/contas/:id/pagamentos/:pagamentoId/recibo',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { id, pagamentoId } = request.params;
      const carregado = await montarBase(request, id);
      if (!carregado) {
        return problema(reply, 404, 'NOT_FOUND', 'Conta Não Encontrada', 'A conta solicitada não foi localizada.');
      }
      const pagamento = carregado.base.pagamentos.find((p) => p.id === pagamentoId);
      if (!pagamento) {
        return problema(reply, 404, 'NOT_FOUND', 'Pagamento Não Encontrado', 'O pagamento solicitado não foi localizado nesta conta.');
      }
      if (pagamento.status === 'ESTORNADO') {
        return problema(reply, 400, 'PAGAMENTO_ESTORNADO', 'Pagamento Estornado', 'Pagamento estornado não gera recibo.');
      }
      const recibo = montarReciboPagamento({ ...carregado.base, pagamentoId });
      return reply.status(200).send(respostaRecibo(recibo, id));
    }
  );

  // GET /api/contas/:id/recibo — recibo da conta inteira (tudo que já foi recebido)
  fastify.get<{ Params: { id: string } }>(
    '/api/contas/:id/recibo',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const { id } = request.params;
      const carregado = await montarBase(request, id);
      if (!carregado) {
        return problema(reply, 404, 'NOT_FOUND', 'Conta Não Encontrada', 'A conta solicitada não foi localizada.');
      }
      if (!carregado.base.pagamentos.some((p) => p.status === 'CONFIRMADO')) {
        return problema(reply, 400, 'SEM_PAGAMENTO', 'Sem Pagamento', 'Esta conta ainda não tem pagamento para gerar recibo.');
      }
      const recibo = montarReciboConta(carregado.base);
      return reply.status(200).send(respostaRecibo(recibo, id));
    }
  );
};
