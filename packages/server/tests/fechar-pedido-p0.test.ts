import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { gerarUuidV7 } from '@consultorasync/core';
import { limparOperacoes } from './helpers.js';

/**
 * Issue #16 (P0): fechar pedido com a marca sem quebrar a confiança.
 * Regressões: duplicidade, vínculo não validado, sem idempotência,
 * conferência ignorando falta, parcialidade e status nunca gravado.
 */
describe('Fechar pedido com a marca — P0 issue #16', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const operacoesCriadas: string[] = [];

  interface Cenario {
    operacaoId: string;
    token: string;
    marcaId: string;
    clienteId: string;
    outraClienteId: string;
    produtoId: string;
  }

  async function criarCenario(nome: string): Promise<Cenario> {
    const operacaoId = gerarUuidV7();
    const operadorId = gerarUuidV7();
    operacoesCriadas.push(operacaoId);
    await prisma.operacao.create({ data: { id: operacaoId, nome } });
    await prisma.operador.create({
      data: { id: operadorId, operacao_id: operacaoId, nome: 'Revendedora', ativo: true }
    });
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { operacao_id: operacaoId, operador_id: operadorId }
    });
    const marcaId = gerarUuidV7();
    await prisma.marca.create({
      data: { id: marcaId, operacao_id: operacaoId, nome: 'Natura', percentual_padrao: 30 }
    });
    const clienteId = gerarUuidV7();
    const outraClienteId = gerarUuidV7();
    await prisma.cliente.create({ data: { id: clienteId, operacao_id: operacaoId, nome: 'Ana Silva' } });
    await prisma.cliente.create({ data: { id: outraClienteId, operacao_id: operacaoId, nome: 'Bia Santos' } });
    const produtoId = gerarUuidV7();
    await prisma.produto.create({
      data: {
        id: produtoId,
        operacao_id: operacaoId,
        marca_id: marcaId,
        nome: 'Hidratante Tododia',
        preco_venda_centavos: 10000,
        custo_centavos: 7000,
        proveniencia_custo: 'TABELA_ORIGINAL'
      }
    });
    return { operacaoId, token: login.json().token, marcaId, clienteId, outraClienteId, produtoId };
  }

  const auth = (c: Cenario) => ({ Authorization: `Bearer ${c.token}` });

  async function encomendar(c: Cenario, quantidade: number) {
    const resp = await app.inject({
      method: 'POST',
      url: '/api/encomendas',
      headers: auth(c),
      payload: { cliente_id: c.clienteId, itens: [{ produto_id: c.produtoId, quantidade }] }
    });
    expect(resp.statusCode).toBe(201);
    const dados = resp.json();
    return { encomendaId: dados.id, contaId: dados.conta.id, itemContaId: dados.itens[0].id };
  }

  function fecharPedido(c: Cenario, itens: any[], chave?: string) {
    return app.inject({
      method: 'POST',
      url: '/api/compras-marca',
      headers: auth(c),
      payload: { marca_id: c.marcaId, idempotency_key: chave, itens }
    });
  }

  const itemCliente = (c: Cenario, enc: { encomendaId: string; itemContaId: string }, quantidade: number) => ({
    produto_id: c.produtoId,
    destinacao: 'CLIENTE',
    quantidade,
    cliente_id: c.clienteId,
    encomenda_id: enc.encomendaId,
    item_conta_id: enc.itemContaId
  });

  async function statusEncomenda(c: Cenario, encomendaId: string) {
    const resp = await app.inject({ method: 'GET', url: `/api/encomendas/${encomendaId}`, headers: auth(c) });
    expect(resp.statusCode).toBe(200);
    return resp.json();
  }

  async function pendencias(c: Cenario) {
    const resp = await app.inject({
      method: 'GET',
      url: `/api/compras-marca/pendencias?marca_id=${c.marcaId}`,
      headers: auth(c)
    });
    expect(resp.statusCode).toBe(200);
    return resp.json().pendencias;
  }

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await limparOperacoes(prisma, operacoesCriadas);
    await prisma.$disconnect();
  });

  it('fechar duas vezes não duplica: pendência some, retry idempotente e segundo fechamento é recusado', async () => {
    const c = await criarCenario('P0 duplicidade');
    const enc = await encomendar(c, 3);

    expect((await statusEncomenda(c, enc.encomendaId)).status).toBe('AGUARDANDO_FABRICA');
    const antes = await pendencias(c);
    expect(antes).toHaveLength(1);
    expect(antes[0].quantidade).toBe(3);

    const primeira = await fecharPedido(c, [itemCliente(c, enc, 3)], 'chave-fechamento-1');
    expect(primeira.statusCode).toBe(201);
    const compraId = primeira.json().id;

    // Status gravado no servidor avança e o item sai das pendências.
    expect((await statusEncomenda(c, enc.encomendaId)).status).toBe('PEDIDO_FEITO');
    expect(await pendencias(c)).toHaveLength(0);

    // Retry com a mesma chave (rede/clique duplo): mesma compra, sem duplicar.
    const retry = await fecharPedido(c, [itemCliente(c, enc, 3)], 'chave-fechamento-1');
    expect(retry.statusCode).toBe(201);
    expect(retry.json().id).toBe(compraId);

    // Fechamento novo do mesmo item: recusado, já está em pedido aberto.
    const duplicado = await fecharPedido(c, [itemCliente(c, enc, 3)], 'chave-fechamento-2');
    expect(duplicado.statusCode).toBe(409);
    expect(duplicado.json().code).toBe('QUANTIDADE_EXCEDE_PENDENCIA');

    const compras = await prisma.compraMarca.findMany({ where: { operacao_id: c.operacaoId } });
    expect(compras).toHaveLength(1);
  });

  it('pedido parcial: pendência mostra só o restante e status só vira pedido feito ao completar', async () => {
    const c = await criarCenario('P0 pedido parcial');
    const enc = await encomendar(c, 3);

    const primeira = await fecharPedido(c, [itemCliente(c, enc, 2)]);
    expect(primeira.statusCode).toBe(201);
    expect((await statusEncomenda(c, enc.encomendaId)).status).toBe('AGUARDANDO_FABRICA');

    const restantes = await pendencias(c);
    expect(restantes).toHaveLength(1);
    expect(restantes[0].quantidade).toBe(1);
    expect(restantes[0].quantidade_ja_pedida).toBe(2);

    const segunda = await fecharPedido(c, [itemCliente(c, enc, 1)]);
    expect(segunda.statusCode).toBe(201);
    expect(await pendencias(c)).toHaveLength(0);
    expect((await statusEncomenda(c, enc.encomendaId)).status).toBe('PEDIDO_FEITO');
  });

  it('vínculo é validado na API: existência, cliente, quantidade, estado e isolamento', async () => {
    const c = await criarCenario('P0 vínculo');
    const enc = await encomendar(c, 3);

    // item_conta_id inexistente
    let resp = await fecharPedido(c, [
      { ...itemCliente(c, enc, 1), item_conta_id: gerarUuidV7() }
    ]);
    expect(resp.statusCode).toBe(404);
    expect(resp.json().code).toBe('ITEM_CONTA_NAO_ENCONTRADO');

    // outra cliente
    resp = await fecharPedido(c, [{ ...itemCliente(c, enc, 1), cliente_id: c.outraClienteId }]);
    expect(resp.statusCode).toBe(400);
    expect(resp.json().code).toBe('VINCULO_INCOMPATIVEL');

    // quantidade além do encomendado
    resp = await fecharPedido(c, [itemCliente(c, enc, 4)]);
    expect(resp.statusCode).toBe(409);
    expect(resp.json().code).toBe('QUANTIDADE_EXCEDE_PENDENCIA');

    // encomenda sem item_conta_id não confere quantidade: recusado
    resp = await fecharPedido(c, [
      {
        produto_id: c.produtoId,
        destinacao: 'CLIENTE',
        quantidade: 1,
        cliente_id: c.clienteId,
        encomenda_id: enc.encomendaId
      }
    ]);
    expect(resp.statusCode).toBe(400);
    expect(resp.json().code).toBe('VINCULO_INCOMPLETO');

    // pronta-entrega com vínculo de encomenda: recusado
    resp = await fecharPedido(c, [
      {
        produto_id: c.produtoId,
        destinacao: 'PRONTA_ENTREGA',
        quantidade: 1,
        encomenda_id: enc.encomendaId,
        item_conta_id: enc.itemContaId
      }
    ]);
    expect(resp.statusCode).toBe(400);
    expect(resp.json().code).toBe('DESTINACAO_INVALIDA');

    // isolamento: outra operação não enxerga o item da encomenda
    const outra = await criarCenario('P0 vínculo outra operação');
    resp = await fecharPedido(outra, [
      {
        produto_id: outra.produtoId,
        destinacao: 'CLIENTE',
        quantidade: 1,
        cliente_id: outra.clienteId,
        encomenda_id: enc.encomendaId,
        item_conta_id: enc.itemContaId
      }
    ]);
    expect(resp.statusCode).toBe(404);
    expect(resp.json().code).toBe('ITEM_CONTA_NAO_ENCONTRADO');
  });

  it('chegou 1 de 3: só 1 fica reservado/cobrável/entregável e o status avança até entregue', async () => {
    const c = await criarCenario('P0 parcialidade');
    const enc = await encomendar(c, 3);
    const compra = await fecharPedido(c, [itemCliente(c, enc, 3)]);
    expect(compra.statusCode).toBe(201);
    const compraId = compra.json().id;
    const itemCompraId = compra.json().itens[0].id;

    const conferencia = await app.inject({
      method: 'POST',
      url: `/api/compras-marca/${compraId}/conferencia`,
      headers: auth(c),
      payload: {
        idempotency_key: 'conf-parcial-1',
        itens_conferidos: [{ item_compra_id: itemCompraId, quantidade: 1 }]
      }
    });
    expect(conferencia.statusCode).toBe(200);
    expect(conferencia.json().conferencia_concluida).toBe(false);

    // Linhas do item: 1 reservada + 2 aguardando, mesmo snapshot.
    const itensConta = await prisma.itemConta.findMany({ where: { encomenda_id: enc.encomendaId } });
    const porStatus = Object.fromEntries(itensConta.map((i) => [i.status_entrega, i]));
    expect(porStatus.RESERVADO_PRESENTE.quantidade).toBe(1);
    expect(porStatus.AGUARDANDO_FABRICA.quantidade).toBe(2);
    expect(porStatus.RESERVADO_PRESENTE.preco_unitario_centavos).toBe(10000);
    expect(porStatus.RESERVADO_PRESENTE.custo_unitario_centavos).toBe(7000);

    // Saldo cobrável só da unidade que chegou.
    const contaResp = await app.inject({ method: 'GET', url: `/api/contas/${enc.contaId}`, headers: auth(c) });
    expect(contaResp.json().valor_total).toBe(30000);
    expect(contaResp.json().saldo_cobravel_hoje).toBe(10000);
    expect((await statusEncomenda(c, enc.encomendaId)).status).toBe('PARCIALMENTE_RECEBIDO');

    const estoque = await prisma.estoqueItem.findFirst({ where: { operacao_id: c.operacaoId } });
    expect(estoque).toMatchObject({ presentes: 1, reservados: 1, pronta_entrega: 0 });

    // Entregar o que ainda aguarda a marca é recusado; o reservado entrega.
    const entregarAguardando = await app.inject({
      method: 'POST',
      url: `/api/contas/${enc.contaId}/itens/${porStatus.AGUARDANDO_FABRICA.id}/entregar`,
      headers: auth(c)
    });
    expect(entregarAguardando.statusCode).toBe(400);

    const entregar = await app.inject({
      method: 'POST',
      url: `/api/contas/${enc.contaId}/itens/${porStatus.RESERVADO_PRESENTE.id}/entregar`,
      headers: auth(c)
    });
    expect(entregar.statusCode).toBe(200);
    expect((await statusEncomenda(c, enc.encomendaId)).status).toBe('PARCIALMENTE_RECEBIDO');

    // Chega o restante: recebido; entrega tudo: entregue.
    const conferencia2 = await app.inject({
      method: 'POST',
      url: `/api/compras-marca/${compraId}/conferencia`,
      headers: auth(c),
      payload: {
        idempotency_key: 'conf-parcial-2',
        itens_conferidos: [{ item_compra_id: itemCompraId, quantidade: 2 }]
      }
    });
    expect(conferencia2.statusCode).toBe(200);
    expect(conferencia2.json().conferencia_concluida).toBe(true);
    expect((await statusEncomenda(c, enc.encomendaId)).status).toBe('RECEBIDO');

    const entregarTudo = await app.inject({
      method: 'POST',
      url: `/api/contas/${enc.contaId}/entregar-tudo`,
      headers: auth(c)
    });
    expect(entregarTudo.statusCode).toBe(200);
    expect((await statusEncomenda(c, enc.encomendaId)).status).toBe('ENTREGUE');
  });

  it('falta parcial não cancela o item inteiro e conferência respeita a falta registrada', async () => {
    const c = await criarCenario('P0 falta parcial');
    const enc = await encomendar(c, 3);
    const compra = await fecharPedido(c, [itemCliente(c, enc, 3)]);
    const compraId = compra.json().id;
    const itemCompraId = compra.json().itens[0].id;

    const falta = await app.inject({
      method: 'POST',
      url: `/api/compras-marca/${compraId}/falta-fabrica`,
      headers: auth(c),
      payload: { idempotency_key: 'falta-1', item_compra_id: itemCompraId, quantidade_em_falta: 2 }
    });
    expect(falta.statusCode).toBe(200);
    expect(falta.json().ajuste_conta_cliente.valor_novo_centavos).toBe(10000);

    const itensConta = await prisma.itemConta.findMany({ where: { encomenda_id: enc.encomendaId } });
    const porStatus = Object.fromEntries(itensConta.map((i) => [i.status_entrega, i]));
    expect(porStatus.AGUARDANDO_FABRICA.quantidade).toBe(1);
    expect(porStatus.CANCELADO_FALTA_FABRICA.quantidade).toBe(2);

    // Nada cobrável ainda: a unidade que sobrou não chegou, as em falta saíram da conta.
    const contaResp = await app.inject({ method: 'GET', url: `/api/contas/${enc.contaId}`, headers: auth(c) });
    expect(contaResp.json().valor_total).toBe(10000);
    expect(contaResp.json().saldo_cobravel_hoje).toBe(0);

    // Conferir além do que ainda pode chegar (incl. unidade em falta) é recusado.
    const conferenciaExcedente = await app.inject({
      method: 'POST',
      url: `/api/compras-marca/${compraId}/conferencia`,
      headers: auth(c),
      payload: {
        idempotency_key: 'conf-falta-excedente',
        itens_conferidos: [{ item_compra_id: itemCompraId, quantidade: 2 }]
      }
    });
    expect(conferenciaExcedente.statusCode).toBe(400);
    expect(conferenciaExcedente.json().code).toBe('EXCEDENTE_NAO_PERMITIDO');

    const conferencia = await app.inject({
      method: 'POST',
      url: `/api/compras-marca/${compraId}/conferencia`,
      headers: auth(c),
      payload: {
        idempotency_key: 'conf-falta-1',
        itens_conferidos: [{ item_compra_id: itemCompraId, quantidade: 1 }]
      }
    });
    expect(conferencia.statusCode).toBe(200);
    expect(conferencia.json().conferencia_concluida).toBe(true);
    expect((await statusEncomenda(c, enc.encomendaId)).status).toBe('RECEBIDO');

    // Ganho proporcional só da unidade que existe: vendeu 100, custo 70, metade paga → 15.
    await prisma.conta.update({
      where: { id: enc.contaId },
      data: { total_pago: 5000, status: 'PARCIALMENTE_PAGA' }
    });
    const ganhoResp = await app.inject({
      method: 'GET',
      url: '/api/financeiro/ganho?periodo=tudo',
      headers: auth(c)
    });
    expect(ganhoResp.statusCode).toBe(200);
    const contaGanho = ganhoResp.json().contas.find((x: any) => x.id === enc.contaId);
    expect(contaGanho.ganho).toMatchObject({
      calculado: true,
      custo_total_centavos: 7000,
      ganho_total_centavos: 3000,
      ganho_realizado_centavos: 1500
    });
  });
});
