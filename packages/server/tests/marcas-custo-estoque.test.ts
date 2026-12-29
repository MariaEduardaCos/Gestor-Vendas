import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { limparOperacoes } from './helpers.js';
import { gerarUuidV7 } from '@consultorasync/core';

/**
 * Issues #42 e #43 (pedidos da Maria em 29/12/2026):
 * - catálogo compartilhado ainda não carregado entra sozinho na sincronização
 *   (a tela de marcas não tem mais botão manual de carregar);
 * - remover marca funciona mesmo com produtos do catálogo (ficam sem marca);
 * - custo estimado pelo percentual da marca já vem no produto do catálogo,
 *   inclusive quando a marca nasce agora ou o produto já existia sem custo;
 * - custo manual nunca é sobrescrito pela estimativa;
 * - a lista de estoque entrega custo/preço/percentual para o "+ Unidades"
 *   abrir com o custo preenchido.
 * Só dados fictícios.
 */
describe('Marcas sem botão manual e custo estimado ao adicionar ao estoque (#42/#43)', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const operacao = gerarUuidV7();
  const operador = gerarUuidV7();
  let token: string;
  const auth = () => ({ authorization: `Bearer ${token}` });

  const CHAVES = ['natura', 'marca compartilhada teste', 'marca custo teste'];

  beforeAll(async () => {
    await prisma.produtoReferencia.deleteMany({ where: { marca_chave: { in: CHAVES } } });
    await prisma.operacao.create({ data: { id: operacao, nome: 'Operação Custo Teste' } });
    await prisma.operador.create({ data: { id: operador, operacao_id: operacao, nome: 'Revendedora Teste' } });
    token = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: operacao, operador_id: operador } })).json().token;

    await prisma.produtoReferencia.createMany({
      data: [
        {
          id: gerarUuidV7(), marca_chave: 'natura', marca_nome: 'Natura', chave: 'nome:creme natura teste|',
          nome: 'Creme Natura Teste', codigo_revista: '90001', preco_sugerido_centavos: 10000,
          ciclo: 'Ciclo Teste', origem: 'OFICIAL'
        },
        {
          id: gerarUuidV7(), marca_chave: 'marca compartilhada teste', marca_nome: 'Marca Compartilhada Teste',
          chave: 'nome:batom compartilhado teste|', nome: 'Batom Compartilhado Teste', codigo_revista: '90002',
          preco_sugerido_centavos: 5000, ciclo: 'Ciclo Comunidade', origem: 'COMUNIDADE'
        },
        {
          id: gerarUuidV7(), marca_chave: 'marca custo teste', marca_nome: 'Marca Custo Teste',
          chave: 'nome:perfume custo teste|', nome: 'Perfume Custo Teste', codigo_revista: '90003',
          preco_sugerido_centavos: 10000, ciclo: 'Ciclo Teste', origem: 'OFICIAL'
        },
        {
          id: gerarUuidV7(), marca_chave: 'marca custo teste', marca_nome: 'Marca Custo Teste',
          chave: 'nome:oleo custo teste|', nome: 'Óleo Custo Teste', codigo_revista: '90004',
          preco_sugerido_centavos: 8000, ciclo: 'Ciclo Teste', origem: 'OFICIAL'
        }
      ]
    });
  });

  afterAll(async () => {
    await limparOperacoes(prisma, [operacao]);
    await prisma.produtoReferencia.deleteMany({ where: { marca_chave: { in: CHAVES } } });
    await prisma.$disconnect();
  });

  const refId = async (nome: string) => (await prisma.produtoReferencia.findFirstOrThrow({ where: { nome } })).id;
  const usar = async (nome: string) =>
    app.inject({ method: 'POST', url: `/api/catalogo/sugestoes/${await refId(nome)}/usar`, headers: auth() });

  it('produto do catálogo de marca conhecida fora da conta já nasce com custo estimado pelo percentual de referência', async () => {
    const res = await usar('Creme Natura Teste');
    expect(res.statusCode).toBe(201);
    // Natura inicial (Semente) = 20%: R$ 100,00 de revista → custo estimado R$ 80,00.
    expect(res.json()).toMatchObject({
      marca_nome: 'Natura',
      preco_venda_centavos: 10000,
      custo_centavos: 8000,
      proveniencia_custo: 'ESTIMADO_PERCENTUAL',
      marca_percentual_padrao: 20
    });
    const marca = await prisma.marca.findFirstOrThrow({ where: { operacao_id: operacao, nome: 'Natura' } });
    expect(marca.percentual_padrao).toBe(20);
  });

  it('produto que ela já tinha sem custo ganha a estimativa da comissão atual ao usar do catálogo; custo manual é preservado', async () => {
    const marca = await prisma.marca.create({
      data: { id: gerarUuidV7(), operacao_id: operacao, nome: 'Marca Custo Teste', percentual_padrao: 30 }
    });
    const semCusto = await prisma.produto.create({
      data: {
        id: gerarUuidV7(), operacao_id: operacao, marca_id: marca.id, nome: 'Perfume Custo Teste',
        codigo_revista: '90003', preco_venda_centavos: 10000, custo_centavos: null, proveniencia_custo: 'DESCONHECIDO'
      }
    });
    await prisma.produto.create({
      data: {
        id: gerarUuidV7(), operacao_id: operacao, marca_id: marca.id, nome: 'Óleo Custo Teste',
        codigo_revista: '90004', preco_venda_centavos: 8000, custo_centavos: 5555, proveniencia_custo: 'INFORMADO_MANUAL'
      }
    });

    const res = await usar('Perfume Custo Teste');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: semCusto.id, custo_centavos: 7000, proveniencia_custo: 'ESTIMADO_PERCENTUAL' });

    const manual = await usar('Óleo Custo Teste');
    expect(manual.json()).toMatchObject({ custo_centavos: 5555, proveniencia_custo: 'INFORMADO_MANUAL' });
  });

  it('sincronização carrega sozinha o catálogo compartilhado de marca existente ainda sem catálogo (sem botão manual)', async () => {
    // Marca criada direto no banco, como as de antes da carga automática: sem catálogo carregado.
    const marca = await prisma.marca.create({
      data: { id: gerarUuidV7(), operacao_id: operacao, nome: 'Marca Compartilhada Teste', percentual_padrao: 25 }
    });
    const res = await app.inject({ method: 'POST', url: '/api/marcas/catalogo-automatico/sincronizar', headers: auth() });
    expect(res.statusCode).toBe(200);
    expect(res.json().atualizadas).toEqual(
      expect.arrayContaining([expect.objectContaining({ marca_id: marca.id, ciclo: 'Ciclo Comunidade' })])
    );
    const produto = await prisma.produto.findFirstOrThrow({ where: { operacao_id: operacao, marca_id: marca.id } });
    // 25% sobre R$ 50,00 → custo estimado R$ 37,50 já na carga automática.
    expect(produto).toMatchObject({ nome: 'Batom Compartilhado Teste', custo_centavos: 3750, proveniencia_custo: 'ESTIMADO_PERCENTUAL' });

    // Sincronizar de novo não reaplica o mesmo ciclo.
    const deNovo = await app.inject({ method: 'POST', url: '/api/marcas/catalogo-automatico/sincronizar', headers: auth() });
    expect(deNovo.json().atualizadas).toEqual([]);
  });

  it('remover marca com produtos do catálogo funciona e os produtos ficam sem marca', async () => {
    const marca = await prisma.marca.findFirstOrThrow({ where: { operacao_id: operacao, nome: 'Marca Compartilhada Teste' } });
    const res = await app.inject({ method: 'DELETE', url: `/api/marcas/${marca.id}`, headers: auth() });
    expect(res.statusCode).toBe(200);
    const produto = await prisma.produto.findFirstOrThrow({ where: { operacao_id: operacao, nome: 'Batom Compartilhado Teste' } });
    expect(produto.marca_id).toBeNull();
  });

  it('lista de estoque entrega preço, custo e percentual da marca para o "+ Unidades" abrir preenchido', async () => {
    const produto = await prisma.produto.findFirstOrThrow({ where: { operacao_id: operacao, nome: 'Perfume Custo Teste' } });
    const entrada = await app.inject({
      method: 'POST', url: `/api/estoque/${produto.id}/entrada`, headers: auth(), payload: { quantidade: 2 }
    });
    expect(entrada.statusCode).toBe(200);

    const lista = await app.inject({ method: 'GET', url: '/api/estoque', headers: auth() });
    expect(lista.statusCode).toBe(200);
    const linha = lista.json().find((l: { produto_id: string }) => l.produto_id === produto.id);
    expect(linha).toMatchObject({
      produto_preco_venda_centavos: 10000,
      produto_custo_centavos: 7000,
      produto_proveniencia_custo: 'ESTIMADO_PERCENTUAL',
      marca_percentual_padrao: 30
    });
  });
});
