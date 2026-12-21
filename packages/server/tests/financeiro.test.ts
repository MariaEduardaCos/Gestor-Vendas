import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { limparOperacoes } from './helpers.js';
import { gerarUuidV7 } from '@consultorasync/core';

/**
 * Cobertura (issue #9) e ganho realizado (issue #10) pela API, com
 * isolamento por operação: dados da operação B nunca entram na conta da A.
 */
describe('Financeiro: cobertura e ganho realizado', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const [opA, opB, operadorA, operadorB] = [gerarUuidV7(), gerarUuidV7(), gerarUuidV7(), gerarUuidV7()];
  let tokenA: string;
  let tokenB: string;
  const auth = (t: string) => ({ authorization: `Bearer ${t}` });
  const hoje = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const dia = (offset: number) => new Date(Date.parse(`${hoje}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
  const meioDia = (data: string) => new Date(`${data}T12:00:00.000Z`);

  async function semear(op: string, sufixo: string) {
    const marcaId = gerarUuidV7();
    const clienteId = gerarUuidV7();
    const produtoId = gerarUuidV7();
    const contaId = gerarUuidV7();
    await prisma.marca.create({ data: { id: marcaId, operacao_id: op, nome: `Marca ${sufixo}` } });
    await prisma.cliente.create({ data: { id: clienteId, operacao_id: op, nome: `Cliente ${sufixo}`, telefone: '64999990000' } });
    await prisma.produto.create({
      data: { id: produtoId, operacao_id: op, marca_id: marcaId, nome: 'Produto', preco_venda_centavos: 20000 }
    });
    // Conta de 410 vencendo em 2 dias (previsto) — metade do cenário da issue #9.
    await prisma.conta.create({
      data: { id: contaId, operacao_id: op, cliente_id: clienteId, valor_total: 41000, total_pago: 0, status: 'ABERTA' }
    });
    await prisma.parcelaConta.create({
      data: { id: gerarUuidV7(), operacao_id: op, conta_id: contaId, numero: 1, vencimento: dia(2) }
    });
    await prisma.itemConta.create({
      data: {
        id: gerarUuidV7(),
        operacao_id: op,
        conta_id: contaId,
        produto_id: produtoId,
        quantidade: 1,
        preco_unitario_centavos: 41000,
        custo_unitario_centavos: 26000,
        origem_custo: 'INFORMADO_MANUAL',
        status_entrega: 'ENTREGUE'
      }
    });
    // Boleto de 640 vencendo em 3 dias + fatura manual vencida de 185.
    await prisma.boleto.create({
      data: {
        id: gerarUuidV7(),
        operacao_id: op,
        marca_id: marcaId,
        descricao: 'Pedido do ciclo',
        valor_centavos: 64000,
        vencimento: meioDia(dia(3)),
        linha_digitavel: '34191790010104351004791020150008591230000026000',
        status: 'ABERTO'
      }
    });
    await prisma.boleto.create({
      data: {
        id: gerarUuidV7(),
        operacao_id: op,
        marca_id: marcaId,
        descricao: 'Fatura manual vencida',
        valor_centavos: 18500,
        vencimento: meioDia(dia(-10)),
        status: 'ABERTO'
      }
    });
    // Histórico para a sugestão de caixa: recebeu líquido 866,71 e já
    // pagou 565,00 de boleto às marcas (sugestão = 301,71).
    await prisma.pagamentoConta.create({
      data: {
        id: gerarUuidV7(),
        operacao_id: op,
        conta_id: contaId,
        valor_pago_centavos: 87006,
        taxa_cartao_centavos: 335,
        valor_liquido_centavos: 86671,
        forma_pagamento: 'PIX',
        status: 'CONFIRMADO',
        operador_id: gerarUuidV7(),
        operador_nome: 'Revendedora'
      }
    });
    await prisma.boleto.create({
      data: {
        id: gerarUuidV7(),
        operacao_id: op,
        marca_id: marcaId,
        descricao: 'Boleto já pago',
        valor_centavos: 56500,
        valor_pago_centavos: 56500,
        vencimento: meioDia(dia(-5)),
        pago_em: meioDia(dia(-5)),
        status: 'PAGO'
      }
    });
    return { contaId };
  }

  beforeAll(async () => {
    for (const [op, operador] of [
      [opA, operadorA],
      [opB, operadorB]
    ]) {
      await prisma.operacao.create({ data: { id: op, nome: 'Op Financeiro' } });
      await prisma.operador.create({ data: { id: operador, operacao_id: op, nome: 'Revendedora' } });
    }
    await semear(opA, 'A');
    await semear(opB, 'B');
    const login = async (op: string, operador: string) =>
      (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: op, operador_id: operador } })).json().token;
    tokenA = await login(opA, operadorA);
    tokenB = await login(opB, operadorB);
  });

  afterAll(async () => {
    await limparOperacoes(prisma, [opA, opB]);
    await prisma.$disconnect();
  });

  it('cobertura: caixa 230 + previsto 410 contra 640 + vencido 185 — faltam 185, sem vazar a operação B', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/financeiro/cobertura?janela=7&caixa_centavos=23000',
      headers: auth(tokenA)
    });
    expect(r.statusCode).toBe(200);
    const corpo = r.json();
    expect(corpo).toMatchObject({
      cobre: false,
      falta_centavos: 18500,
      total_a_pagar_centavos: 82500,
      total_a_receber_previsto_centavos: 41000,
      total_vencido_centavos: 18500
    });
    expect(corpo.boletos_vencidos).toHaveLength(1);
    expect(corpo.boletos_vencidos[0].manual).toBe(true);
    expect(corpo.boletos_na_janela[0].linha_mascarada).toContain('6000');
    expect(corpo.boletos_na_janela[0].linha_mascarada).not.toContain('34191');
  });

  it('cobertura em simulação sem vencidos cobre com sobra 0; janela inválida é 400', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/financeiro/cobertura?janela=7&caixa_centavos=23000&incluir_vencidos=false',
      headers: auth(tokenA)
    });
    expect(r.json()).toMatchObject({ cobre: true, sobra_centavos: 0 });
    const invalida = await app.inject({ method: 'GET', url: '/api/financeiro/cobertura?janela=90', headers: auth(tokenA) });
    expect(invalida.statusCode).toBe(400);
    const semSessao = await app.inject({ method: 'GET', url: '/api/financeiro/cobertura' });
    expect(semSessao.statusCode).toBe(401);
  });

  it('cobertura sem caixa informado usa a sugestão (recebido líquido − boletos pagos), identificada como sugestão', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/financeiro/cobertura?janela=7', headers: auth(tokenA) });
    expect(r.statusCode).toBe(200);
    const corpo = r.json();
    expect(corpo.caixa_origem).toBe('sugerido');
    expect(corpo.caixa_centavos).toBe(30171);
    expect(corpo.caixa_sugerido).toMatchObject({
      valor_centavos: 30171,
      recebido_liquido_centavos: 86671,
      boletos_pagos_centavos: 56500,
      negativa: false
    });
    // 301,71 de caixa sugerido + 410 previstos contra 825 a pagar.
    expect(corpo.falta_centavos).toBe(82500 - 30171 - 41000);
    expect(corpo.aviso).toContain('vence em 3 dias');
    expect(corpo.aviso).not.toContain('dia(s)');
  });

  it('caixa informado por ela (inclusive zero) nunca é sobrescrito pela sugestão', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/financeiro/cobertura?janela=7&caixa_centavos=0',
      headers: auth(tokenA)
    });
    const corpo = r.json();
    expect(corpo.caixa_origem).toBe('informado');
    expect(corpo.caixa_centavos).toBe(0);
    expect(corpo.caixa_sugerido.valor_centavos).toBe(30171);
    expect(corpo.falta_centavos).toBe(82500 - 41000);
  });

  it('ganho: conta de 410 com custo 260 e nada pago — realizado 0, preso 150', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/financeiro/ganho?periodo=tudo', headers: auth(tokenA) });
    expect(r.statusCode).toBe(200);
    const corpo = r.json();
    expect(corpo.resumo).toMatchObject({
      vendido_centavos: 41000,
      recebido_centavos: 0,
      ganho_realizado_centavos: 0,
      ganho_preso_centavos: 15000,
      contas_calculadas: 1,
      contas_sem_custo: 0,
      recebido_calculado_centavos: 0,
      custo_realizado_centavos: 0,
      origens_custo: ['INFORMADO_MANUAL']
    });
    expect(corpo.contas).toHaveLength(1);
    expect(corpo.contas[0].cliente_nome).toBe('Cliente A');
  });
});
