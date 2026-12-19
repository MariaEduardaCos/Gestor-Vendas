import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { limparOperacoes } from './helpers.js';
import { gerarUuidV7, hojeNoFuso } from '@consultorasync/core';

/** Data AAAA-MM-DD deslocada `dias` a partir de hoje (no fuso da operação). */
function diaRelativo(dias: number): string {
  const d = new Date(`${hojeNoFuso()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
const br = (iso: string) => iso.split('-').reverse().join('/');

describe('Validade por lote (FR-050, FR-051)', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const [op, operador, clienteId, produtoId, outraOp, outroOperador] = Array.from({ length: 6 }, () => gerarUuidV7());
  let token: string;
  let tokenOutra: string;
  const auth = (t = token) => ({ authorization: `Bearer ${t}` });
  const entrada = (quantidade: number, validade?: string) =>
    app.inject({ method: 'POST', url: `/api/estoque/${produtoId}/entrada`, headers: auth(), payload: { quantidade, validade } });
  const cartao = async () => (await app.inject({ method: 'GET', url: '/api/validades', headers: auth() })).json();
  const estoque = () => prisma.estoqueItem.findFirst({ where: { operacao_id: op, produto_id: produtoId } });
  const lotes = () => prisma.estoqueLote.findMany({ where: { operacao_id: op, produto_id: produtoId, quantidade: { gt: 0 } } });

  beforeAll(async () => {
    for (const [o, p] of [[op, operador], [outraOp, outroOperador]]) {
      await prisma.operacao.create({ data: { id: o, nome: 'Op Validade' } });
      await prisma.operador.create({ data: { id: p, operacao_id: o, nome: 'Revendedora' } });
    }
    await prisma.cliente.create({ data: { id: clienteId, operacao_id: op, nome: 'Cliente Validade' } });
    await prisma.produto.create({ data: { id: produtoId, operacao_id: op, nome: 'Hidratante Teste', preco_venda_centavos: 5000 } });
    // Saldo de antes da validade: 2 unidades sem lote.
    await prisma.estoqueItem.create({
      data: { id: gerarUuidV7(), operacao_id: op, produto_id: produtoId, presentes: 2, reservados: 0, pronta_entrega: 2 }
    });
    const login = async (o: string, p: string) =>
      (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: o, operador_id: p } })).json().token;
    token = await login(op, operador);
    tokenOutra = await login(outraOp, outroOperador);
  });

  afterAll(async () => {
    await limparOperacoes(prisma, [op, outraOp]);
    await prisma.$disconnect();
  });

  it('primeira entrada com validade guarda o saldo anterior como lote sem data', async () => {
    const res = await entrada(3, br(diaRelativo(5)));
    expect(res.statusCode).toBe(200);
    const todos = await lotes();
    expect(todos.map((l) => [l.origem, l.quantidade, l.validade]).sort()).toEqual(
      [['ENTRADA_MANUAL', 3, diaRelativo(5)], ['SALDO_ANTERIOR', 2, null]].sort()
    );
    const c = await cartao();
    expect(c.vencem_em_breve).toHaveLength(1);
    expect(c.vencem_em_breve[0]).toMatchObject({ quantidade: 3, produto_nome: 'Hidratante Teste', validade_br: br(diaRelativo(5)) });
    expect(c.sem_data).toBe(1);
  });

  it('recusa validade fora do formato dia/mês/ano', async () => {
    const res = await entrada(1, '2027-08-15');
    expect(res.statusCode).toBe(400);
    expect(res.json().code ?? res.json().type).toBeDefined();
  });

  it('aviso da venda mostra a validade do lote que vai sair primeiro', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/validades/aviso?produto_id=${produtoId}&quantidade=1`, headers: auth() });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ acompanhado: true, vencidas: 0, aviso: { validade: diaRelativo(5), dias: 5 } });
  });

  it('venda com entrega imediata tira do lote que vence primeiro', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/vendas',
      headers: auth(),
      payload: { cliente_id: clienteId, itens: [{ produto_id: produtoId, quantidade: 2, entrega_imediata: true }] }
    });
    expect(res.statusCode).toBe(201);
    const todos = await lotes();
    const datado = todos.find((l) => l.validade === diaRelativo(5));
    expect(datado?.quantidade).toBe(1);
    expect(todos.reduce((s, l) => s + l.quantidade, 0)).toBe((await estoque())!.presentes);
  });

  it('não vende unidade vencida e dá baixa de perda sem mexer em contas', async () => {
    // Um lote que venceu ontem.
    await entrada(2, br(diaRelativo(-1)));
    const vencido = (await lotes()).find((l) => l.validade === diaRelativo(-1))!;
    const antes = (await estoque())!;
    expect(antes.presentes).toBe(5);

    const c = await cartao();
    expect(c.vencidos.map((v: { lote_id: string }) => v.lote_id)).toContain(vencido.id);

    // 5 na estante, 2 vencidas: só 3 podem ser vendidas.
    const venda = await app.inject({
      method: 'POST',
      url: '/api/vendas',
      headers: auth(),
      payload: { cliente_id: clienteId, itens: [{ produto_id: produtoId, quantidade: 4, entrega_imediata: true }] }
    });
    expect(venda.statusCode).toBe(409);
    expect(venda.json().code ?? venda.json().title).toBeDefined();

    const contasAntes = await prisma.conta.count({ where: { operacao_id: op } });
    const baixa = await app.inject({ method: 'POST', url: `/api/validades/lotes/${vencido.id}/baixa`, headers: auth() });
    expect(baixa.statusCode).toBe(200);
    expect(baixa.json()).toMatchObject({ quantidade: 2, presentes: 3, pronta_entrega: 3 });
    expect(await prisma.conta.count({ where: { operacao_id: op } })).toBe(contasAntes);
    const mov = await prisma.movimentacaoEstoque.findFirst({ where: { operacao_id: op, tipo: 'BAIXA_VENCIDO' } });
    expect(mov).toMatchObject({ quantidade: 2, presentes_anterior: 5, presentes_posterior: 3 });
    expect((await cartao()).vencidos).toHaveLength(0);
  });

  it('não dá baixa de perda em lote que ainda não venceu', async () => {
    const datado = (await lotes()).find((l) => l.validade === diaRelativo(5))!;
    const res = await app.inject({ method: 'POST', url: `/api/validades/lotes/${datado.id}/baixa`, headers: auth() });
    expect(res.statusCode).toBe(409);
  });

  it('outra operação não enxerga nem dá baixa nos lotes', async () => {
    const datado = (await lotes()).find((l) => l.validade === diaRelativo(5))!;
    const res = await app.inject({ method: 'POST', url: `/api/validades/lotes/${datado.id}/baixa`, headers: auth(tokenOutra) });
    expect(res.statusCode).toBe(404);
    const c = (await app.inject({ method: 'GET', url: '/api/validades', headers: auth(tokenOutra) })).json();
    expect(c.vencem_em_breve).toHaveLength(0);
  });
});
