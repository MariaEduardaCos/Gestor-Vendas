import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { gerarUuidV7 } from '@consultorasync/core';
import { limparOperacoes } from './helpers.js';

/**
 * Issue #16 (Bloco C — P1/P2):
 * - Pedido mínimo da marca (POST/PUT/GET /api/marcas)
 * - Editar pedido à marca (PATCH /api/compras-marca/:id) antes da conferência e bloqueio após conferência
 * - Cancelar pedido à marca (POST /api/compras-marca/:id/cancelar) devolvendo encomendas às pendências
 */
describe('Fechar pedido com a marca — Bloco C issue #16', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const operacoesCriadas: string[] = [];

  interface Cenario {
    operacaoId: string;
    token: string;
    marcaId: string;
    clienteId: string;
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
    const token = login.json().token;

    const resMarca = await app.inject({
      method: 'POST',
      url: '/api/marcas',
      headers: { Authorization: `Bearer ${token}` },
      payload: { nome: 'O Boticário', percentual_padrao: 30, pedido_minimo_centavos: 20000 }
    });
    expect(resMarca.statusCode).toBe(201);
    const marcaId = resMarca.json().id;

    const clienteId = gerarUuidV7();
    await prisma.cliente.create({ data: { id: clienteId, operacao_id: operacaoId, nome: 'Carla Mendes' } });

    const produtoId = gerarUuidV7();
    await prisma.produto.create({
      data: {
        id: produtoId,
        operacao_id: operacaoId,
        marca_id: marcaId,
        nome: 'Malbec Colônia',
        preco_venda_centavos: 18000,
        custo_centavos: 12600,
        proveniencia_custo: 'TABELA_ORIGINAL'
      }
    });

    return { operacaoId, token, marcaId, clienteId, produtoId };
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
    return { encomendaId: dados.id, itemContaId: dados.itens[0].id };
  }

  beforeAll(async () => {
    await app.ready();
  });

  afterAll(async () => {
    await limparOperacoes(prisma, operacoesCriadas);
    await app.close();
    await prisma.$disconnect();
  });

  it('persiste e atualiza pedido_minimo_centavos na marca e expõe nas pendências/pedidos', async () => {
    const c = await criarCenario('Bloco C — mínimo da marca');
    const enc = await encomendar(c, 1);

    const resMarcas = await app.inject({ method: 'GET', url: '/api/marcas', headers: auth(c) });
    expect(resMarcas.statusCode).toBe(200);
    expect(resMarcas.json()[0].pedido_minimo_centavos).toBe(20000);

    const resPut = await app.inject({
      method: 'PUT',
      url: `/api/marcas/${c.marcaId}`,
      headers: auth(c),
      payload: { nome: 'O Boticário', percentual_padrao: 30, pedido_minimo_centavos: 25000 }
    });
    expect(resPut.statusCode).toBe(200);
    expect(resPut.json().pedido_minimo_centavos).toBe(25000);

    const resPend = await app.inject({
      method: 'GET',
      url: `/api/compras-marca/pendencias?marca_id=${c.marcaId}`,
      headers: auth(c)
    });
    expect(resPend.statusCode).toBe(200);
    expect(resPend.json().pendencias[0]).toMatchObject({
      item_conta_id: enc.itemContaId,
      preco_venda_centavos: 18000,
      custo_unitario_centavos: 12600
    });
  });

  it('edita itens e metadados de pedido aberto e recalcula status das encomendas', async () => {
    const c = await criarCenario('Bloco C — editar pedido');
    const enc1 = await encomendar(c, 1);
    const enc2 = await encomendar(c, 2);

    const resCriar = await app.inject({
      method: 'POST',
      url: '/api/compras-marca',
      headers: auth(c),
      payload: {
        marca_id: c.marcaId,
        numero_pedido: 'PED-1',
        itens: [
          {
            produto_id: c.produtoId,
            destinacao: 'CLIENTE',
            quantidade: 1,
            cliente_id: c.clienteId,
            encomenda_id: enc1.encomendaId,
            item_conta_id: enc1.itemContaId
          }
        ]
      }
    });
    expect(resCriar.statusCode).toBe(201);
    const compraId = resCriar.json().id;

    // Troca enc1 por enc2 + pronta-entrega e atualiza numero_pedido
    const resPatch = await app.inject({
      method: 'PATCH',
      url: `/api/compras-marca/${compraId}`,
      headers: auth(c),
      payload: {
        numero_pedido: 'PED-1-REV',
        observacoes: 'Ciclo 16',
        itens: [
          {
            produto_id: c.produtoId,
            destinacao: 'CLIENTE',
            quantidade: 2,
            cliente_id: c.clienteId,
            encomenda_id: enc2.encomendaId,
            item_conta_id: enc2.itemContaId
          },
          {
            produto_id: c.produtoId,
            destinacao: 'PRONTA_ENTREGA',
            quantidade: 1
          }
        ]
      }
    });
    expect(resPatch.statusCode).toBe(200);
    const editado = resPatch.json();
    expect(editado.numero_pedido).toBe('PED-1-REV');
    expect(editado.observacoes).toBe('Ciclo 16');
    expect(editado.quantidade_total_itens).toBe(3);
    expect(editado.quantidade_itens_clientes).toBe(2);
    expect(editado.quantidade_itens_pronta_entrega).toBe(1);

    // enc1 voltou para AGUARDANDO_FABRICA; enc2 avançou para PEDIDO_FEITO
    const enc1Db = await prisma.encomenda.findUnique({ where: { id: enc1.encomendaId } });
    const enc2Db = await prisma.encomenda.findUnique({ where: { id: enc2.encomendaId } });
    expect(enc1Db?.status).toBe('AGUARDANDO_FABRICA');
    expect(enc2Db?.status).toBe('PEDIDO_FEITO');
  });

  it('cancela pedido aberto e devolve encomendas para pendências, mas bloqueia após conferência', async () => {
    const c = await criarCenario('Bloco C — cancelar pedido');
    const enc = await encomendar(c, 2);

    const resCriar = await app.inject({
      method: 'POST',
      url: '/api/compras-marca',
      headers: auth(c),
      payload: {
        marca_id: c.marcaId,
        itens: [
          {
            produto_id: c.produtoId,
            destinacao: 'CLIENTE',
            quantidade: 2,
            cliente_id: c.clienteId,
            encomenda_id: enc.encomendaId,
            item_conta_id: enc.itemContaId
          }
        ]
      }
    });
    expect(resCriar.statusCode).toBe(201);
    const compraId = resCriar.json().id;

    // Cancela o pedido
    const resCancelar = await app.inject({
      method: 'POST',
      url: `/api/compras-marca/${compraId}/cancelar`,
      headers: auth(c),
      payload: { motivo: 'Troca de ciclo' }
    });
    expect(resCancelar.statusCode).toBe(200);
    expect(resCancelar.json()).toMatchObject({ id: compraId, status: 'CANCELADA', encomendas_liberadas: 1 });

    // Encomenda volta para AGUARDANDO_FABRICA e reaparece em /pendencias
    const encDb = await prisma.encomenda.findUnique({ where: { id: enc.encomendaId } });
    expect(encDb?.status).toBe('AGUARDANDO_FABRICA');

    const resPend = await app.inject({
      method: 'GET',
      url: `/api/compras-marca/pendencias?marca_id=${c.marcaId}`,
      headers: auth(c)
    });
    expect(resPend.json().pendencias).toHaveLength(1);
    expect(resPend.json().pendencias[0].quantidade).toBe(2);

    // Novo pedido + conferência parcial -> bloqueia cancelamento e edição de itens, mas permite editar observação
    const resNovo = await app.inject({
      method: 'POST',
      url: '/api/compras-marca',
      headers: auth(c),
      payload: {
        marca_id: c.marcaId,
        itens: [
          {
            produto_id: c.produtoId,
            destinacao: 'CLIENTE',
            quantidade: 2,
            cliente_id: c.clienteId,
            encomenda_id: enc.encomendaId,
            item_conta_id: enc.itemContaId
          }
        ]
      }
    });
    const compra2 = resNovo.json();
    const itemCompraId = compra2.itens[0].id;

    const resConf = await app.inject({
      method: 'POST',
      url: `/api/compras-marca/${compra2.id}/conferencia`,
      headers: auth(c),
      payload: {
        idempotency_key: `conf-${compra2.id}`,
        itens_conferidos: [{ item_compra_id: itemCompraId, quantidade: 1 }]
      }
    });
    expect(resConf.statusCode).toBe(200);

    const resCancBloq = await app.inject({
      method: 'POST',
      url: `/api/compras-marca/${compra2.id}/cancelar`,
      headers: auth(c),
      payload: {}
    });
    expect(resCancBloq.statusCode).toBe(409);

    const resEditItensBloq = await app.inject({
      method: 'PATCH',
      url: `/api/compras-marca/${compra2.id}`,
      headers: auth(c),
      payload: { itens: [{ produto_id: c.produtoId, destinacao: 'PRONTA_ENTREGA', quantidade: 1 }] }
    });
    expect(resEditItensBloq.statusCode).toBe(409);

    const resEditMeta = await app.inject({
      method: 'PATCH',
      url: `/api/compras-marca/${compra2.id}`,
      headers: auth(c),
      payload: { numero_pedido: 'NF-999' }
    });
    expect(resEditMeta.statusCode).toBe(200);
    expect(resEditMeta.json().numero_pedido).toBe('NF-999');
  });
});
