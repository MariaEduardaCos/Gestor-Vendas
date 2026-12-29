import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { gerarUuidV7 } from '@consultorasync/core';
import { limparOperacoes } from './helpers.js';

/**
 * Ordem da Maria (29/12/2026): custo estimado calculado para QUALQUER produto
 * adicionado, do manual ao automático. Estimativa = preço x (1 - percentual
 * da marca), identificada como estimada. Custo real de documento e custo
 * manual nunca são sobrescritos por estimativa. Sem marca/percentual/preço:
 * aviso honesto e custo desconhecido, nunca zero silencioso.
 * Só dados fictícios, banco de teste descartável.
 */
describe('Custo estimado em todos os caminhos de entrada de produto', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const operacao = gerarUuidV7();
  const operador = gerarUuidV7();
  let token: string;
  const auth = () => ({ authorization: `Bearer ${token}` });
  const CHAVE_REF = 'marca custo todos caminhos';

  const criarMarcaDb = (nome: string, percentual: number | null) =>
    prisma.marca.create({ data: { id: gerarUuidV7(), operacao_id: operacao, nome, percentual_padrao: percentual } });
  const criarProdutoDb = (dados: Record<string, unknown>) =>
    prisma.produto.create({
      data: {
        id: gerarUuidV7(), operacao_id: operacao, nome: 'Produto Fictício', preco_venda_centavos: 10000,
        custo_centavos: null, proveniencia_custo: 'DESCONHECIDO', ...dados
      } as never
    });

  beforeAll(async () => {
    await prisma.produtoReferencia.deleteMany({ where: { marca_chave: CHAVE_REF } });
    await prisma.operacao.create({ data: { id: operacao, nome: 'Operação Custo Todos Caminhos' } });
    await prisma.operador.create({ data: { id: operador, operacao_id: operacao, nome: 'Revendedora Teste' } });
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: operacao, operador_id: operador } });
    token = login.json().token;
  });

  afterAll(async () => {
    await limparOperacoes(prisma, [operacao]);
    await prisma.produtoReferencia.deleteMany({ where: { marca_chave: CHAVE_REF } });
    await app.close();
    await prisma.$disconnect();
  });

  it('cadastro manual novo: marca conhecida sem percentual usa o de referência (Natura 20%)', async () => {
    const marca = await criarMarcaDb('Natura', null);
    const res = await app.inject({
      method: 'POST', url: '/api/produtos', headers: auth(),
      payload: { nome: 'Manual Natura Fictício', marca_id: marca.id, preco_venda_centavos: 10000 }
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      custo_centavos: 8000, proveniencia_custo: 'ESTIMADO_PERCENTUAL',
      marca_percentual_padrao: 20, custo_estimado_percentual: 20, aviso_custo: null
    });
  });

  it('cadastro manual sem marca: custo desconhecido com aviso honesto, nunca zero', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/produtos', headers: auth(),
      payload: { nome: 'Manual Sem Marca Fictício', preco_venda_centavos: 10000 }
    });
    expect(res.statusCode).toBe(201);
    const corpo = res.json();
    expect(corpo.custo_centavos).toBeNull();
    expect(corpo.proveniencia_custo).toBe('DESCONHECIDO');
    expect(corpo.custo_formatado).toBe('Desconhecido');
    expect(corpo.aviso_custo).toMatch(/sem marca/i);
  });

  it('cadastro manual: marca desconhecida sem percentual avisa e não inventa percentual', async () => {
    const marca = await criarMarcaDb('Marca Inventada Teste', null);
    const res = await app.inject({
      method: 'POST', url: '/api/produtos', headers: auth(),
      payload: { nome: 'Manual Marca Sem Percentual', marca_id: marca.id, preco_venda_centavos: 10000 }
    });
    expect(res.json().custo_centavos).toBeNull();
    expect(res.json().aviso_custo).toMatch(/percentual/i);
  });

  it('cadastro manual com custo manual: estimativa não sobrescreve', async () => {
    const marca = await criarMarcaDb('Marca Manual Teste', 30);
    const res = await app.inject({
      method: 'POST', url: '/api/produtos', headers: auth(),
      payload: { nome: 'Manual Com Custo Dela', marca_id: marca.id, preco_venda_centavos: 10000, custo_manual_centavos: 5555 }
    });
    expect(res.json()).toMatchObject({ custo_centavos: 5555, proveniencia_custo: 'INFORMADO_MANUAL', aviso_custo: null });
  });

  it('editar produto existente sem custo calcula a estimativa mesmo sem trocar de marca', async () => {
    const marca = await criarMarcaDb('Marca Edicao Teste', 30);
    const produto = await criarProdutoDb({ marca_id: marca.id, nome: 'Existente Sem Custo' });
    const res = await app.inject({
      method: 'PUT', url: `/api/produtos/${produto.id}`, headers: auth(),
      payload: { nome: 'Existente Sem Custo Editado', preco_venda_centavos: 10000, recalcular_custo_por_marca: true }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ custo_centavos: 7000, proveniencia_custo: 'ESTIMADO_PERCENTUAL', custo_estimado_percentual: 30 });
  });

  it('editar produto com custo real de documento (INFORMADO) preserva, sem estimar por cima', async () => {
    const marca = await criarMarcaDb('Marca Documento Teste', 30);
    const produto = await criarProdutoDb({
      marca_id: marca.id, nome: 'Existente Custo Documento', custo_centavos: 6100, proveniencia_custo: 'INFORMADO'
    });
    const res = await app.inject({
      method: 'PUT', url: `/api/produtos/${produto.id}`, headers: auth(),
      payload: { marca_id: marca.id, nome: 'Existente Custo Documento', preco_venda_centavos: 12000, recalcular_custo_por_marca: true }
    });
    expect(res.json()).toMatchObject({ custo_centavos: 6100, proveniencia_custo: 'INFORMADO' });
  });

  it('catálogo virtual: produto novo de marca conhecida já na conta sem percentual nasce estimado', async () => {
    const marca = await criarMarcaDb('Eudora', null);
    const ref = await prisma.produtoReferencia.create({
      data: {
        id: gerarUuidV7(), marca_chave: 'eudora', marca_nome: 'Eudora', chave: `nome:produto eudora ficticio ${operacao}|`,
        nome: 'Produto Eudora Fictício', codigo_revista: '91001', preco_sugerido_centavos: 10000,
        ciclo: 'Ciclo Teste', origem: 'OFICIAL'
      }
    });
    try {
      const res = await app.inject({ method: 'POST', url: `/api/catalogo/sugestoes/${ref.id}/usar`, headers: auth() });
      expect(res.statusCode).toBe(201);
      // Eudora referência 20%: 10000 -> 8000 estimado.
      expect(res.json()).toMatchObject({ custo_centavos: 8000, proveniencia_custo: 'ESTIMADO_PERCENTUAL', marca_percentual_padrao: 20 });
      const marcaDepois = await prisma.marca.findUniqueOrThrow({ where: { id: marca.id } });
      expect(marcaDepois.percentual_padrao).toBe(20);
    } finally {
      await prisma.produtoReferencia.deleteMany({ where: { id: ref.id } });
    }
  });

  it('encomenda de produto sem custo congela a estimativa e grava no produto', async () => {
    const marca = await criarMarcaDb('Marca Encomenda Teste', 30);
    const produto = await criarProdutoDb({ marca_id: marca.id, nome: 'Encomendado Sem Custo' });
    const cliente = await prisma.cliente.create({ data: { id: gerarUuidV7(), operacao_id: operacao, nome: 'Cliente Fictícia' } });
    const res = await app.inject({
      method: 'POST', url: '/api/encomendas', headers: auth(),
      payload: { cliente_id: cliente.id, itens: [{ produto_id: produto.id, quantidade: 1 }] }
    });
    expect(res.statusCode).toBe(201);
    const item = await prisma.itemConta.findFirstOrThrow({ where: { operacao_id: operacao, produto_id: produto.id } });
    expect(item).toMatchObject({ custo_unitario_centavos: 7000, origem_custo: 'ESTIMADO_PERCENTUAL' });
    const depois = await prisma.produto.findUniqueOrThrow({ where: { id: produto.id } });
    expect(depois).toMatchObject({ custo_centavos: 7000, proveniencia_custo: 'ESTIMADO_PERCENTUAL' });
  });

  it('reserva de pronta-entrega de produto sem custo usa a estimativa', async () => {
    const marca = await criarMarcaDb('Marca Reserva Teste', 25);
    const produto = await criarProdutoDb({ marca_id: marca.id, nome: 'Reservado Sem Custo' });
    await prisma.estoqueItem.create({
      data: { id: gerarUuidV7(), operacao_id: operacao, produto_id: produto.id, presentes: 2, reservados: 0, pronta_entrega: 2 }
    });
    const cliente = await prisma.cliente.create({ data: { id: gerarUuidV7(), operacao_id: operacao, nome: 'Cliente Reserva' } });
    const res = await app.inject({
      method: 'POST', url: '/api/vendas', headers: auth(),
      payload: { cliente_id: cliente.id, itens: [{ produto_id: produto.id, quantidade: 1, entrega_imediata: false }] }
    });
    expect(res.statusCode).toBe(201);
    const item = await prisma.itemConta.findFirstOrThrow({ where: { operacao_id: operacao, produto_id: produto.id } });
    expect(item).toMatchObject({ custo_unitario_centavos: 7500, origem_custo: 'ESTIMADO_PERCENTUAL', status_entrega: 'RESERVADO_PRESENTE' });
  });

  it('entrada manual no estoque sem custo informado grava lote e produto com a estimativa', async () => {
    const marca = await criarMarcaDb('Marca Entrada Teste', 30);
    const produto = await criarProdutoDb({ marca_id: marca.id, nome: 'Entrada Sem Custo' });
    const res = await app.inject({
      method: 'POST', url: `/api/estoque/${produto.id}/entrada`, headers: auth(), payload: { quantidade: 2 }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ custo_unitario_centavos: 7000, proveniencia_custo: 'ESTIMADO_PERCENTUAL', custo_estimado_percentual: 30, aviso_custo: null });
    const lote = await prisma.estoqueLote.findFirstOrThrow({ where: { operacao_id: operacao, produto_id: produto.id } });
    expect(lote.custo_unitario_centavos).toBe(7000);
    const depois = await prisma.produto.findUniqueOrThrow({ where: { id: produto.id } });
    expect(depois).toMatchObject({ custo_centavos: 7000, proveniencia_custo: 'ESTIMADO_PERCENTUAL' });
  });

  it('entrada no estoque sem marca/percentual: lote sem custo e aviso honesto, sem zero', async () => {
    const produto = await criarProdutoDb({ nome: 'Entrada Sem Marca' });
    const res = await app.inject({
      method: 'POST', url: `/api/estoque/${produto.id}/entrada`, headers: auth(), payload: { quantidade: 1 }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().custo_unitario_centavos).toBeNull();
    expect(res.json().aviso_custo).toMatch(/sem marca|percentual/i);
    const lote = await prisma.estoqueLote.findFirstOrThrow({ where: { operacao_id: operacao, produto_id: produto.id } });
    expect(lote.custo_unitario_centavos).toBeNull();
  });

  it('estoque inicial de produto sem custo grava a estimativa no produto', async () => {
    const marca = await criarMarcaDb('Marca Inicial Teste', 40);
    const produto = await criarProdutoDb({ marca_id: marca.id, nome: 'Inicial Sem Custo' });
    const res = await app.inject({
      method: 'POST', url: '/api/estoque/inicial', headers: auth(), payload: { produto_id: produto.id, quantidade: 3 }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ custo_centavos: 6000, proveniencia_custo: 'ESTIMADO_PERCENTUAL' });
  });

  it('compra manual à marca: produto sem custo e marca conhecida sem percentual estima pela referência', async () => {
    const marca = await criarMarcaDb('Avon', null);
    const produto = await criarProdutoDb({ marca_id: marca.id, nome: 'Compra Manual Sem Custo' });
    const res = await app.inject({
      method: 'POST', url: '/api/compras-marca', headers: auth(),
      payload: { marca_id: marca.id, itens: [{ produto_id: produto.id, destinacao: 'PRONTA_ENTREGA', quantidade: 1 }] }
    });
    expect(res.statusCode).toBe(201);
    const item = await prisma.itemCompraMarca.findFirstOrThrow({ where: { operacao_id: operacao, produto_id: produto.id } });
    // Avon referência inicial 20%: 10000 -> 8000.
    expect(item).toMatchObject({ custo_unitario_centavos: 8000, origem_custo: 'ESTIMADO_PERCENTUAL' });
    const depois = await prisma.produto.findUniqueOrThrow({ where: { id: produto.id } });
    expect(depois).toMatchObject({ custo_centavos: 8000, proveniencia_custo: 'ESTIMADO_PERCENTUAL' });
  });

  const confirmarNfe = (marcaId: string, itens: unknown[], chave: string) =>
    app.inject({
      method: 'POST', url: '/api/nfe/confirmar', headers: auth(),
      payload: { chave_acesso: chave, numero_nota: '1', marca_id: marcaId, criar_boletos: false, itens }
    });

  it('NF-e/DANFE sem custo real no documento: produto novo nasce com estimativa identificada', async () => {
    const marca = await criarMarcaDb('Marca Nfe Estimada', 30);
    const res = await confirmarNfe(marca.id, [{
      descricao: 'Produto NF-e Sem Custo Fictício', codigo_produto: '92001', quantidade: 1,
      custo_real_unitario_centavos: 0, preco_venda_centavos: 10000, produto_id: null
    }], '35261200111222000199550010000993011123456789');
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ itens_custo_estimado: 1, itens_sem_custo: 0 });
    const produto = await prisma.produto.findFirstOrThrow({ where: { operacao_id: operacao, nome: 'Produto NF-e Sem Custo Fictício' } });
    expect(produto).toMatchObject({ custo_centavos: 7000, proveniencia_custo: 'ESTIMADO_PERCENTUAL' });
    const item = await prisma.itemCompraMarca.findFirstOrThrow({ where: { operacao_id: operacao, produto_id: produto.id } });
    expect(item).toMatchObject({ custo_unitario_centavos: 7000, origem_custo: 'ESTIMADO_PERCENTUAL' });
  });

  it('NF-e sem custo real não apaga custo manual existente', async () => {
    const marca = await criarMarcaDb('Marca Nfe Manual', 30);
    const produto = await criarProdutoDb({
      marca_id: marca.id, nome: 'NF-e Existente Manual', custo_centavos: 5555, proveniencia_custo: 'INFORMADO_MANUAL'
    });
    const res = await confirmarNfe(marca.id, [{
      descricao: 'NF-e Existente Manual', quantidade: 1, custo_real_unitario_centavos: 0, produto_id: produto.id
    }], '35261200111222000199550010000993021123456789');
    expect(res.statusCode).toBe(201);
    const depois = await prisma.produto.findUniqueOrThrow({ where: { id: produto.id } });
    expect(depois).toMatchObject({ custo_centavos: 5555, proveniencia_custo: 'INFORMADO_MANUAL' });
    const item = await prisma.itemCompraMarca.findFirstOrThrow({ where: { operacao_id: operacao, produto_id: produto.id } });
    expect(item).toMatchObject({ custo_unitario_centavos: 5555, origem_custo: 'INFORMADO_MANUAL' });
  });

  it('NF-e sem custo real e sem percentual: custo desconhecido com aviso, nunca zero', async () => {
    const marca = await criarMarcaDb('Marca Nfe Sem Percentual', null);
    const res = await confirmarNfe(marca.id, [{
      descricao: 'Produto NF-e Sem Percentual', quantidade: 1,
      custo_real_unitario_centavos: 0, preco_venda_centavos: 10000, produto_id: null
    }], '35261200111222000199550010000993031123456789');
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ itens_custo_estimado: 0, itens_sem_custo: 1 });
    expect(res.json().aviso_custo).toMatch(/percentual|desconhecido/i);
    const produto = await prisma.produto.findFirstOrThrow({ where: { operacao_id: operacao, nome: 'Produto NF-e Sem Percentual' } });
    expect(produto).toMatchObject({ custo_centavos: null, proveniencia_custo: 'DESCONHECIDO' });
    const item = await prisma.itemCompraMarca.findFirstOrThrow({ where: { operacao_id: operacao, produto_id: produto.id } });
    expect(item).toMatchObject({ custo_unitario_centavos: null, origem_custo: 'DESCONHECIDO' });
  });

  it('NF-e brinde com custo real zero continua zero informado, sem estimar', async () => {
    const marca = await criarMarcaDb('Marca Nfe Brinde', 30);
    const res = await confirmarNfe(marca.id, [{
      descricao: 'Brinde NF-e Fictício', quantidade: 1, custo_real_unitario_centavos: 0,
      preco_venda_centavos: 10000, produto_id: null, brinde: true
    }], '35261200111222000199550010000993041123456789');
    expect(res.statusCode).toBe(201);
    const produto = await prisma.produto.findFirstOrThrow({ where: { operacao_id: operacao, nome: 'Brinde NF-e Fictício' } });
    expect(produto).toMatchObject({ custo_centavos: 0, proveniencia_custo: 'INFORMADO' });
  });

  it('ajustar percentual da marca não sobrescreve custo real de documento', async () => {
    const marca = await criarMarcaDb('Marca Ajuste Teste', 30);
    const produto = await criarProdutoDb({
      marca_id: marca.id, nome: 'Ajuste Custo Documento', custo_centavos: 6100, proveniencia_custo: 'INFORMADO'
    });
    const estimado = await criarProdutoDb({
      marca_id: marca.id, nome: 'Ajuste Estimado', custo_centavos: 7000, proveniencia_custo: 'ESTIMADO_PERCENTUAL'
    });
    const res = await app.inject({
      method: 'PUT', url: `/api/marcas/${marca.id}`, headers: auth(),
      payload: { nome: 'Marca Ajuste Teste', percentual_padrao: 40 }
    });
    expect(res.statusCode).toBe(200);
    expect(await prisma.produto.findUniqueOrThrow({ where: { id: produto.id } }))
      .toMatchObject({ custo_centavos: 6100, proveniencia_custo: 'INFORMADO' });
    expect(await prisma.produto.findUniqueOrThrow({ where: { id: estimado.id } }))
      .toMatchObject({ custo_centavos: 6000, proveniencia_custo: 'ESTIMADO_PERCENTUAL' });
  });
});
