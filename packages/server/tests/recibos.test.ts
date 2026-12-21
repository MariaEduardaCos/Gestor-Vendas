import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { limparOperacoes } from './helpers.js';
import { gerarUuidV7 } from '@consultorasync/core';

/**
 * Recibo de pagamento: parcial, quitação, desconto (total menor que a soma dos
 * snapshots), conta inteira, estornado sem recibo e isolamento por operação.
 */
describe('Recibos de pagamento da cliente', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const operacaoA = gerarUuidV7();
  const operacaoB = gerarUuidV7();
  const operadorA = gerarUuidV7();
  const operadorB = gerarUuidV7();
  let tokenA: string;
  let tokenB: string;
  let contaId: string;
  let contaSemPagamentoId: string;
  let pagamento1Id: string;
  let pagamento2Id: string;
  let pagamentoEstornadoId: string;

  const auth = (t: string) => ({ authorization: `Bearer ${t}` });
  const reciboPagamento = (conta: string, pagamento: string, token = tokenA) =>
    app.inject({ method: 'GET', url: `/api/contas/${conta}/pagamentos/${pagamento}/recibo`, headers: auth(token) });
  const reciboConta = (conta: string, token = tokenA) =>
    app.inject({ method: 'GET', url: `/api/contas/${conta}/recibo`, headers: auth(token) });

  beforeAll(async () => {
    await prisma.operacao.createMany({
      data: [
        { id: operacaoA, nome: 'Beleza da Duda Recibos' },
        { id: operacaoB, nome: 'Outra Operação Recibos' }
      ]
    });
    await prisma.operador.createMany({
      data: [
        { id: operadorA, operacao_id: operacaoA, nome: 'Duda' },
        { id: operadorB, operacao_id: operacaoB, nome: 'Outra' }
      ]
    });
    tokenA = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: operacaoA, operador_id: operadorA } })).json().token;
    tokenB = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: operacaoB, operador_id: operadorB } })).json().token;

    const cliente = await prisma.cliente.create({
      data: { id: gerarUuidV7(), operacao_id: operacaoA, nome: 'Maria Clara Souza', telefone: '64999990001' }
    });
    // Preço atual do produto é outro de propósito: o recibo usa o snapshot do item.
    const perfume = await prisma.produto.create({
      data: { id: gerarUuidV7(), operacao_id: operacaoA, nome: 'Perfume Floral', preco_venda_centavos: 15000 }
    });
    const hidratante = await prisma.produto.create({
      data: { id: gerarUuidV7(), operacao_id: operacaoA, nome: 'Hidratante', variante: '200 ml', preco_venda_centavos: 4000 }
    });

    // Itens somam R$ 200, total da conta R$ 180: desconto de R$ 20.
    const conta = await prisma.conta.create({
      data: {
        id: gerarUuidV7(),
        operacao_id: operacaoA,
        cliente_id: cliente.id,
        valor_total: 18000,
        total_pago: 18000,
        status: 'QUITADA'
      }
    });
    contaId = conta.id;
    await prisma.itemConta.createMany({
      data: [
        {
          id: gerarUuidV7(), operacao_id: operacaoA, conta_id: contaId, produto_id: perfume.id,
          quantidade: 1, preco_unitario_centavos: 12000, status_entrega: 'ENTREGUE'
        },
        {
          id: gerarUuidV7(), operacao_id: operacaoA, conta_id: contaId, produto_id: hidratante.id,
          quantidade: 2, preco_unitario_centavos: 4000, status_entrega: 'ENTREGUE'
        }
      ]
    });

    const pagamento = (valor: number, forma: string, dia: string, status = 'CONFIRMADO') =>
      prisma.pagamentoConta.create({
        data: {
          id: gerarUuidV7(),
          operacao_id: operacaoA,
          conta_id: contaId,
          valor_pago_centavos: valor,
          valor_liquido_centavos: valor,
          forma_pagamento: forma,
          data_pagamento: new Date(dia),
          criado_em: new Date(dia),
          status,
          operador_id: operadorA,
          operador_nome: 'Duda'
        }
      });
    pagamento1Id = (await pagamento(9000, 'PIX', '2026-12-20T15:00:00.000Z')).id;
    pagamento2Id = (await pagamento(9000, 'DINHEIRO', '2026-12-21T15:00:00.000Z')).id;
    pagamentoEstornadoId = (await pagamento(1000, 'PIX', '2026-12-19T15:00:00.000Z', 'ESTORNADO')).id;

    const semPagamento = await prisma.conta.create({
      data: { id: gerarUuidV7(), operacao_id: operacaoA, cliente_id: cliente.id, valor_total: 5000, total_pago: 0, status: 'ABERTA' }
    });
    contaSemPagamentoId = semPagamento.id;
  });

  afterAll(async () => {
    await limparOperacoes(prisma, [operacaoA, operacaoB]);
    await app.close();
    await prisma.$disconnect();
  });

  it('recibo do pagamento parcial: desconto, saldo restante e texto de WhatsApp', async () => {
    const res = await reciboPagamento(contaId, pagamento1Id);
    expect(res.statusCode).toBe(200);
    const r = res.json();
    expect(r).toMatchObject({
      tipo: 'PAGAMENTO',
      operacao_nome: 'Beleza da Duda Recibos',
      cliente_nome: 'Maria Clara Souza',
      cliente_telefone: '64999990001',
      subtotal_centavos: 20000,
      desconto_centavos: 2000,
      total_centavos: 18000,
      valor_pago_centavos: 9000,
      total_pago_centavos: 9000,
      saldo_restante_centavos: 9000,
      quitada: false,
      formas_pagamento: ['Pix'],
      data_formatada: '20/12/2026'
    });
    expect(r.numero).toMatch(/^REC-[0-9A-Z]{8}$/);
    expect(r.itens[0]).toMatchObject({ nome: 'Perfume Floral', preco_unitario_centavos: 12000 });
    expect(r.mensagem_whatsapp).toContain('não é nota fiscal');
    expect(r.mensagem_whatsapp).not.toContain('64999990001');
  });

  it('recibo do pagamento que quita e recibo da conta inteira', async () => {
    const quitacao = (await reciboPagamento(contaId, pagamento2Id)).json();
    expect(quitacao).toMatchObject({ quitada: true, saldo_restante_centavos: 0, total_pago_centavos: 18000, formas_pagamento: ['Dinheiro'] });

    const res = await reciboConta(contaId);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      tipo: 'CONTA',
      valor_pago_centavos: 18000,
      quitada: true,
      formas_pagamento: ['Pix', 'Dinheiro']
    });
    expect(res.json().numero).toMatch(/^REC-C-[0-9A-Z]{8}$/);
  });

  it('pagamento estornado e conta sem pagamento não geram recibo', async () => {
    const estornado = await reciboPagamento(contaId, pagamentoEstornadoId);
    expect(estornado.statusCode).toBe(400);
    expect(estornado.json().code).toBe('PAGAMENTO_ESTORNADO');

    const semPagamento = await reciboConta(contaSemPagamentoId);
    expect(semPagamento.statusCode).toBe(400);
    expect(semPagamento.json().code).toBe('SEM_PAGAMENTO');
  });

  it('isolamento: outra operação recebe 404; sem sessão, 401', async () => {
    expect((await reciboPagamento(contaId, pagamento1Id, tokenB)).statusCode).toBe(404);
    expect((await reciboConta(contaId, tokenB)).statusCode).toBe(404);
    const semSessao = await app.inject({ method: 'GET', url: `/api/contas/${contaId}/recibo` });
    expect(semSessao.statusCode).toBe(401);
  });

  it('pagamento que não é desta conta é 404', async () => {
    expect((await reciboPagamento(contaSemPagamentoId, pagamento1Id)).statusCode).toBe(404);
  });
});
