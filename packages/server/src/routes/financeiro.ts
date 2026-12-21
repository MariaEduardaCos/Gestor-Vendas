import type { FastifyPluginAsync } from 'fastify';
import {
  calcularCobertura,
  calcularGanhoConta,
  createProblemDetails,
  resumirGanho,
  type JanelaCobertura,
  type StatusBoleto
} from '@consultorasync/core';

/**
 * Financeiro do diferencial:
 * - GET /api/financeiro/cobertura (issue #9): boletos das marcas x
 *   recebimentos previstos das clientes, por janela de 7/14 dias ou mês.
 * - GET /api/financeiro/ganho (issue #10): ganho realizado proporcional
 *   ao recebido, por período das vendas.
 *
 * Isolamento: tudo sai do tenantPrisma da sessão (só a própria operação).
 * Linha digitável: a tela mostra mascarada; o valor completo só vai para
 * o botão copiar da própria revendedora (mesmo padrão de GET /api/boletos)
 * e nunca é logado.
 */

const hojeLocal = () => new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10); // Brasília

/** Mascara a linha digitável para exibição: só os últimos 4 números aparecem. */
export function mascararLinha(linha: string | null): string | null {
  if (!linha) return null;
  const numeros = linha.replace(/\D/g, '');
  return `•••• •••• •••• •••• ${numeros.slice(-4)}`;
}

const invalido = (detalhe: string) => createProblemDetails(400, 'BAD_REQUEST', 'Dados Inválidos', detalhe);

export const financeiroRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/api/financeiro/cobertura', { preHandler: fastify.requireSession }, async (request, reply) => {
    const query = request.query as Record<string, string | undefined>;
    const janelaBruta = query.janela ?? '7';
    const janela: JanelaCobertura | null =
      janelaBruta === '7' ? 7 : janelaBruta === '14' ? 14 : janelaBruta === 'mes' ? 'MES' : null;
    if (!janela) return reply.status(400).type('application/problem+json').send(invalido('Janela deve ser 7, 14 ou mes.'));

    const caixa = Number(query.caixa_centavos ?? 0);
    if (!Number.isInteger(caixa) || caixa < 0 || caixa > 100_000_000) {
      return reply.status(400).type('application/problem+json').send(invalido('Informe o caixa em centavos, sem valor negativo.'));
    }
    const incluirVencidos = query.incluir_vencidos !== 'false';
    const hoje = hojeLocal();

    const [boletos, contas] = await Promise.all([
      request.tenantPrisma.boleto.findMany({
        where: { status: 'ABERTO' },
        include: { marca: true },
        orderBy: { vencimento: 'asc' }
      }) as Promise<any[]>,
      request.tenantPrisma.conta.findMany({
        where: { status: { notIn: ['QUITADA', 'CANCELADA'] } },
        include: { cliente: true, parcelas: { orderBy: { numero: 'asc' } } }
      }) as Promise<any[]>
    ]);

    const resultado = calcularCobertura({
      hoje,
      janela,
      caixa_centavos: caixa,
      incluir_vencidos: incluirVencidos,
      boletos: boletos.map((b) => ({
        id: b.id,
        descricao: b.descricao,
        marca_nome: b.marca?.nome ?? null,
        valor_centavos: b.valor_centavos,
        vencimento: b.vencimento.toISOString().slice(0, 10),
        status: b.status as StatusBoleto,
        manual: !b.linha_digitavel
      })),
      contas: contas
        .filter((c) => !String(c.status).startsWith('CANCEL'))
        .map((c) => ({
          id: c.id,
          cliente_nome: c.cliente.nome,
          cliente_telefone: c.cliente.telefone ?? null,
          valor_total: c.valor_total,
          total_pago: c.total_pago,
          vencimentos: c.parcelas.map((p: any) => p.vencimento)
        }))
    });

    const linhaPorId = new Map(boletos.map((b) => [b.id, b.linha_digitavel as string | null]));
    const comLinha = <T extends { id: string }>(b: T) => ({
      ...b,
      linha_mascarada: mascararLinha(linhaPorId.get(b.id) ?? null),
      linha_digitavel: linhaPorId.get(b.id) ?? null
    });

    return reply.send({
      ...resultado,
      boletos_vencidos: resultado.boletos_vencidos.map(comLinha),
      boletos_na_janela: resultado.boletos_na_janela.map(comLinha),
      proximo_boleto: resultado.proximo_boleto ? comLinha(resultado.proximo_boleto) : null,
      aviso:
        resultado.cobre || !resultado.proximo_boleto
          ? null
          : `Faltam ${(resultado.falta_centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} ` +
            `para o boleto ${resultado.proximo_boleto.marca_nome ? `da ${resultado.proximo_boleto.marca_nome} ` : ''}` +
            `que vence em ${resultado.proximo_boleto.dias_para_vencer} dia(s), se as clientes pagarem o combinado.`
    });
  });

  fastify.get('/api/financeiro/ganho', { preHandler: fastify.requireSession }, async (request, reply) => {
    const query = request.query as Record<string, string | undefined>;
    const periodo = query.periodo ?? 'mes';
    if (!['semana', 'mes', 'tudo'].includes(periodo)) {
      return reply.status(400).type('application/problem+json').send(invalido('Período deve ser semana, mes ou tudo.'));
    }
    const hoje = hojeLocal();
    const desde =
      periodo === 'tudo'
        ? null
        : periodo === 'mes'
          ? new Date(`${hoje.slice(0, 8)}01T03:00:00.000Z`)
          : new Date(Date.now() - 7 * 86_400_000);

    const contas = (await request.tenantPrisma.conta.findMany({
      where: desde ? { criado_em: { gte: desde } } : {},
      include: { cliente: true, itens: true },
      orderBy: { criado_em: 'desc' }
    })) as any[];
    const ativas = contas.filter((c) => !String(c.status).startsWith('CANCEL'));

    const paraGanho = (c: any) => ({
      valor_total: c.valor_total,
      total_pago: c.total_pago,
      itens: c.itens.map((i: any) => ({
        quantidade: i.quantidade,
        preco_unitario_centavos: i.preco_unitario_centavos,
        custo_unitario_centavos: i.custo_unitario_centavos,
        origem_custo: i.origem_custo,
        status_entrega: i.status_entrega
      }))
    });

    return reply.send({
      periodo,
      resumo: resumirGanho(ativas.map(paraGanho)),
      contas: ativas.map((c) => ({
        id: c.id,
        cliente_nome: c.cliente.nome,
        criado_em: c.criado_em.toISOString(),
        status: c.status,
        ganho: calcularGanhoConta(paraGanho(c))
      }))
    });
  });
};
