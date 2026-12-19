import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { limparOperacoes } from './helpers.js';
import { gerarUuidV7 } from '@consultorasync/core';

describe('Boletos da marca no financeiro', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const [opA, opB, operadorA, operadorB, marcaId] = [gerarUuidV7(), gerarUuidV7(), gerarUuidV7(), gerarUuidV7(), gerarUuidV7()];
  let tokenA: string;
  let tokenB: string;
  const auth = (t: string) => ({ authorization: `Bearer ${t}` });
  const LINHA = '34191.79001 01043.510047 91020.150008 5 91230000026000';
  const LINHA_LIMPA = LINHA.replace(/[\s.]/g, '');

  const criar = (payload: object, token = tokenA) => app.inject({ method: 'POST', url: '/api/boletos', headers: auth(token), payload });
  const acao = (id: string, nome: string, payload: object = {}, token = tokenA) =>
    app.inject({ method: 'POST', url: `/api/boletos/${id}/${nome}`, headers: auth(token), payload });
  const listar = async () => (await app.inject({ method: 'GET', url: '/api/boletos', headers: auth(tokenA) })).json();
  const excluir = (id: string) => app.inject({ method: 'DELETE', url: `/api/boletos/${id}`, headers: auth(tokenA) });

  beforeAll(async () => {
    for (const [op, operador] of [[opA, operadorA], [opB, operadorB]]) {
      await prisma.operacao.create({ data: { id: op, nome: 'Op Boletos' } });
      await prisma.operador.create({ data: { id: operador, operacao_id: op, nome: 'Revendedora' } });
    }
    await prisma.marca.create({ data: { id: marcaId, operacao_id: opA, nome: 'Marca Boleto' } });
    const login = async (op: string, operador: string) =>
      (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: op, operador_id: operador } })).json().token;
    tokenA = await login(opA, operadorA);
    tokenB = await login(opB, operadorB);
  });

  afterAll(async () => {
    await limparOperacoes(prisma, [opA, opB]);
    await prisma.$disconnect();
  });

  it('adiciona, lista com totais, paga com data, reabre com motivo e exclui', async () => {
    const criado = await criar({ descricao: 'Pedido ciclo 17', valor_centavos: 26000, vencimento: '2020-01-10', linha_digitavel: LINHA, marca_id: marcaId });
    expect(criado.statusCode).toBe(201);
    const boleto = criado.json();
    expect(boleto).toMatchObject({ descricao: 'Pedido ciclo 17', valor_centavos: 26000, vencimento: '2020-01-10', status: 'ABERTO', vencido: true, marca_nome: 'Marca Boleto' });
    expect(boleto.situacao_vencimento.situacao).toBe('VENCIDO');
    expect(boleto.linha_digitavel).toBe(LINHA_LIMPA);

    const futuro = (await criar({ descricao: 'Futuro', valor_centavos: 1000, vencimento: '2999-12-31', marca_id: marcaId })).json();
    const lista = await listar();
    expect(lista.boletos).toHaveLength(2);
    expect(lista).toMatchObject({ total_aberto_centavos: 27000, total_vencido_centavos: 26000, total_pago_centavos: 0 });

    const pago = await acao(boleto.id, 'pagar', { data_pagamento: '2020-01-09' });
    expect(pago.json()).toMatchObject({ status: 'PAGO', vencido: false, valor_pago_centavos: 26000, encargos_centavos: 0 });
    expect(pago.json().pago_em.slice(0, 10)).toBe('2020-01-09');
    expect(await listar()).toMatchObject({ total_aberto_centavos: 1000, total_vencido_centavos: 0, total_pago_centavos: 26000 });

    // Pago não se edita nem se exclui; marcar pago de novo não duplica nada
    expect((await app.inject({ method: 'PUT', url: `/api/boletos/${boleto.id}`, headers: auth(tokenA), payload: { valor_centavos: 1 } })).statusCode).toBe(409);
    expect((await excluir(boleto.id)).statusCode).toBe(409);
    expect((await acao(boleto.id, 'pagar')).json().pago_em.slice(0, 10)).toBe('2020-01-09');

    expect((await acao(boleto.id, 'reabrir')).statusCode).toBe(400);
    const reaberto = (await acao(boleto.id, 'reabrir', { motivo: 'Marquei o boleto errado' })).json();
    expect(reaberto).toMatchObject({ status: 'ABERTO', pago_em: null, valor_pago_centavos: null, motivo_status: 'Marquei o boleto errado' });

    expect((await excluir(boleto.id)).statusCode).toBe(200);
    expect((await excluir(futuro.id)).statusCode).toBe(200);
    expect((await listar()).boletos).toHaveLength(0);

    const historico = await prisma.registroAuditoria.findMany({ where: { operacao_id: opA, acao: { contains: 'BOLETO' } } });
    expect(historico.map((h) => h.acao)).toEqual(expect.arrayContaining(['ADICIONAR_BOLETO', 'PAGAR_BOLETO', 'REABRIR_BOLETO', 'EXCLUIR_BOLETO']));
  });

  it('pagamento com juros entra como encargo; valor menor sem motivo é recusado', async () => {
    const b = (await criar({ descricao: 'Com juros', valor_centavos: 10000, vencimento: '2026-01-05', marca_id: marcaId })).json();
    expect((await acao(b.id, 'pagar', { valor_pago_centavos: 10350 })).statusCode).toBe(400);
    expect((await acao(b.id, 'pagar', { valor_pago_centavos: 9000 })).statusCode).toBe(400);
    expect((await acao(b.id, 'pagar', { data_pagamento: '2999-01-01' })).statusCode).toBe(400);
    const pago = (await acao(b.id, 'pagar', { valor_pago_centavos: 10350, motivo_diferenca: 'JUROS_MULTA', data_pagamento: '2026-01-08' })).json();
    expect(pago).toMatchObject({ status: 'PAGO', valor_pago_centavos: 10350, encargos_centavos: 350, motivo_diferenca: 'JUROS_MULTA' });
    expect(await listar()).toMatchObject({ total_pago_centavos: 10350, total_encargos_centavos: 350 });
    await acao(b.id, 'reabrir', { motivo: 'Limpar o teste' });
    await excluir(b.id);
  });

  it('cancelado sai dos totais, fica no histórico e não aceita outras ações', async () => {
    const b = (await criar({ descricao: 'Vai ser cancelado', valor_centavos: 5000, vencimento: '2030-01-01', marca_id: marcaId })).json();
    expect((await acao(b.id, 'cancelar')).statusCode).toBe(400);
    const cancelado = (await acao(b.id, 'cancelar', { motivo: 'A marca anulou o pedido' })).json();
    expect(cancelado).toMatchObject({ status: 'CANCELADO', motivo_status: 'A marca anulou o pedido', situacao_vencimento: null });
    const lista = await listar();
    expect(lista.boletos.map((x: any) => x.id)).toContain(b.id);
    expect(lista.total_aberto_centavos).toBe(0);
    expect((await acao(b.id, 'pagar')).statusCode).toBe(409);
    expect((await excluir(b.id)).statusCode).toBe(409);
  });

  it('renegociação troca um boleto por parcelas novas ligadas a ele', async () => {
    const b = (await criar({ descricao: 'Pedido 900', valor_centavos: 30000, vencimento: '2026-11-10', marca_id: marcaId })).json();
    const r = await acao(b.id, 'substituir', {
      tipo: 'RENEGOCIACAO',
      motivo: 'Marca dividiu em três',
      novos: [
        { valor_centavos: 10000, vencimento: '2027-01-10' },
        { valor_centavos: 10000, vencimento: '2027-02-10' },
        { valor_centavos: 10000, vencimento: '2027-03-10' }
      ]
    });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ status: 'SUBSTITUIDO' });
    expect(r.json().substitutos).toHaveLength(3);
    const lista = await listar();
    const novos = lista.boletos.filter((x: any) => x.substitui?.id === b.id);
    expect(novos.map((x: any) => x.descricao).sort()).toEqual(['Pedido 900 (1/3)', 'Pedido 900 (2/3)', 'Pedido 900 (3/3)']);
    expect(novos.every((x: any) => x.marca_id === marcaId && x.status === 'ABERTO')).toBe(true);
    expect(lista.total_aberto_centavos).toBe(30000);

    // Segunda via aceita só um boleto novo
    const segunda = await acao(novos[0].id, 'substituir', { tipo: 'SEGUNDA_VIA', motivo: 'Vencimento novo', novos: [{ valor_centavos: 1, vencimento: '2027-01-20' }, { valor_centavos: 1, vencimento: '2027-01-21' }] });
    expect(segunda.statusCode).toBe(400);
    for (const x of novos) await acao(x.id, 'cancelar', { motivo: 'Limpar o teste' });
  });

  it('o mesmo boleto não entra duas vezes; um parecido pede confirmação', async () => {
    const primeiro = (await criar({ descricao: 'Original', valor_centavos: 26000, vencimento: '2030-01-10', linha_digitavel: LINHA, marca_id: marcaId })).json();
    const repetido = await criar({ descricao: 'De novo', valor_centavos: 26000, vencimento: '2030-01-10', linha_digitavel: LINHA, marca_id: marcaId });
    expect(repetido.statusCode).toBe(409);
    expect(repetido.json()).toMatchObject({ existente_id: primeiro.id });

    const parecido = await criar({ descricao: 'Sem linha', valor_centavos: 26000, vencimento: '2030-01-10', marca_id: marcaId });
    expect(parecido.statusCode).toBe(409);
    const confirmado = await criar({ descricao: 'Sem linha', valor_centavos: 26000, vencimento: '2030-01-10', marca_id: marcaId, confirmar_parecido: true });
    expect(confirmado.statusCode).toBe(201);
    await excluir(primeiro.id);
    await excluir(confirmado.json().id);
  });

  it('código de barras lido pela câmera é guardado como linha digitável', async () => {
    const criado = await criar({ descricao: 'Escaneado', valor_centavos: 26000, vencimento: '2030-01-10', marca_id: marcaId, linha_digitavel: '34195912300000260001790001043510049102015000' });
    expect(criado.statusCode).toBe(201);
    expect(criado.json().linha_digitavel).toBe(LINHA_LIMPA);
    await excluir(criado.json().id);
  });

  it('acha a linha digitável no texto do PDF', async () => {
    const texto = `Banco Itaú\nBeneficiário: Marca\n${LINHA}\nVencimento 10/01/2030`;
    const r = await app.inject({ method: 'POST', url: '/api/boletos/ler-pdf', headers: auth(tokenA), payload: { texto } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ linhaDigitavel: LINHA_LIMPA });
    const sem = await app.inject({ method: 'POST', url: '/api/boletos/ler-pdf', headers: auth(tokenA), payload: { texto: 'nota fiscal 123' } });
    expect(sem.statusCode).toBe(422);
  });

  it('mostra cobertura estimada, itens em falta e pedidos sem boleto', async () => {
    const [clienteId, produtoId, contaId, itemContaId, compraId, compraSemBoleto] = Array.from({ length: 6 }, gerarUuidV7);
    await prisma.cliente.create({ data: { id: clienteId, operacao_id: opA, nome: 'Ana' } });
    await prisma.produto.create({ data: { id: produtoId, operacao_id: opA, marca_id: marcaId, nome: 'Batom', preco_venda_centavos: 5000 } });
    // Conta de 100,00 (2 batons), metade paga
    await prisma.conta.create({ data: { id: contaId, operacao_id: opA, cliente_id: clienteId, valor_total: 10000, total_pago: 5000 } });
    await prisma.itemConta.create({ data: { id: itemContaId, operacao_id: opA, conta_id: contaId, produto_id: produtoId, quantidade: 2, preco_unitario_centavos: 5000 } });
    await prisma.compraMarca.create({ data: { id: compraId, operacao_id: opA, marca_id: marcaId, numero_pedido: 'P-77', status: 'CONFERIDA' } });
    // Um dos dois batons não veio da fábrica
    await prisma.itemCompraMarca.create({
      data: { id: gerarUuidV7(), operacao_id: opA, compra_id: compraId, produto_id: produtoId, destinacao: 'CLIENTE', quantidade: 2, quantidade_cancelada_falta: 1, item_conta_id: itemContaId }
    });
    await prisma.compraMarca.create({ data: { id: compraSemBoleto, operacao_id: opA, marca_id: marcaId, numero_pedido: 'P-78', status: 'CONFERIDA' } });

    // Boleto sem marca, mas com pedido: a marca vem do pedido
    const b = (await criar({ descricao: 'Boleto P-77', valor_centavos: 3000, vencimento: '2030-02-01', compra_id: compraId })).json();
    expect(b).toMatchObject({ marca_id: marcaId, compra_numero_pedido: 'P-77', itens_em_falta: 1 });

    const lista = await listar();
    const doPedido = lista.boletos.find((x: any) => x.id === b.id);
    expect(doPedido.cobertura_estimada).toEqual({ vendido_centavos: 5000, recebido_estimado_centavos: 2500 });
    expect(lista.pedidos_sem_boleto.map((p: any) => p.numero_pedido)).toEqual(['P-78']);

    // Pedido pago por outro meio sai da lista de pedidos sem boleto
    await app.inject({ method: 'PUT', url: `/api/compras-marca/${compraSemBoleto}/pagamento-marca`, headers: auth(tokenA), payload: { pagamento_marca: 'OUTRO' } });
    expect((await listar()).pedidos_sem_boleto).toHaveLength(0);
    await excluir(b.id);
  });

  it('recusa dados inválidos', async () => {
    const tentar = async (payload: object) => (await criar(payload)).statusCode;
    expect(await tentar({ descricao: '', valor_centavos: 1000, vencimento: '2030-01-01', marca_id: marcaId })).toBe(400);
    expect(await tentar({ descricao: 'Ok', valor_centavos: 0, vencimento: '2030-01-01', marca_id: marcaId })).toBe(400);
    expect(await tentar({ descricao: 'Ok', valor_centavos: 1000, vencimento: 'amanhã', marca_id: marcaId })).toBe(400);
    expect(await tentar({ descricao: 'Ok', valor_centavos: 1000, vencimento: '2030-01-01', marca_id: marcaId, linha_digitavel: '12345' })).toBe(400);
    // Um número trocado na linha: o dígito verificador não confere
    expect(await tentar({ descricao: 'Ok', valor_centavos: 1000, vencimento: '2030-01-01', marca_id: marcaId, linha_digitavel: LINHA.replace('79001', '79002') })).toBe(400);
    expect(await tentar({ descricao: 'Ok', valor_centavos: 1000, vencimento: '2030-01-01', marca_id: gerarUuidV7() })).toBe(400);
    // Sem marca e sem pedido
    expect(await tentar({ descricao: 'Ok', valor_centavos: 1000, vencimento: '2030-01-01' })).toBe(400);
  });

  it('outra operação não vê nem altera o boleto', async () => {
    const boleto = (await criar({ descricao: 'Privado', valor_centavos: 500, vencimento: '2030-01-01', marca_id: marcaId })).json();
    expect((await app.inject({ method: 'GET', url: '/api/boletos', headers: auth(tokenB) })).json().boletos).toHaveLength(0);
    expect((await acao(boleto.id, 'pagar', {}, tokenB)).statusCode).toBe(404);
    expect((await acao(boleto.id, 'cancelar', { motivo: 'Tentativa' }, tokenB)).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/boletos/${boleto.id}`, headers: auth(tokenB) })).statusCode).toBe(404);
    expect((await criar({ descricao: 'X', valor_centavos: 500, vencimento: '2030-01-01', marca_id: marcaId }, tokenB)).statusCode).toBe(400);
  });
});
