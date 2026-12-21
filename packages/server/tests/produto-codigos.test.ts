import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { limparOperacoes } from './helpers.js';
import { gerarUuidV7, interpretarTextoCatalogo } from '@consultorasync/core';
import { carregarCatalogoOficial } from '../src/services/catalogo-oficial.js';

/**
 * Issues #17/#18: múltiplos códigos + vínculo aprendido.
 * Caso Siàge: produto do catálogo só com código da revista (55676), sem EAN.
 * Bipar a embalagem não acha; vincular uma vez; bipar de novo acha direto.
 * (EANs abaixo são fictícios, com dígito verificador válido.)
 */
const EAN_SIAGE = '7891234567895';
const EAN_OUTRO = '7899876543215';
const MARCA = 'Marca Codigos Aprendidos Teste';

describe('Vínculo aprendido de códigos (#17/#18)', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const operacaoA = gerarUuidV7();
  const operacaoB = gerarUuidV7();
  const operadorA = gerarUuidV7();
  const operadorB = gerarUuidV7();
  let tokenA: string;
  let tokenB: string;
  let marcaId: string;
  let siageId: string;

  const auth = (t = tokenA) => ({ authorization: `Bearer ${t}` });
  const get = (url: string, t = tokenA) => app.inject({ method: 'GET', url, headers: auth(t) });
  const post = (url: string, payload: unknown, t = tokenA) => app.inject({ method: 'POST', url, headers: auth(t), payload: payload as object });

  beforeAll(async () => {
    await prisma.operacao.createMany({ data: [{ id: operacaoA, nome: 'Op Códigos A' }, { id: operacaoB, nome: 'Op Códigos B' }] });
    await prisma.operador.createMany({
      data: [
        { id: operadorA, operacao_id: operacaoA, nome: 'Revendedora A' },
        { id: operadorB, operacao_id: operacaoB, nome: 'Revendedora B' }
      ]
    });
    tokenA = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: operacaoA, operador_id: operadorA } })).json().token;
    tokenB = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: operacaoB, operador_id: operadorB } })).json().token;
    marcaId = (await post('/api/marcas', { nome: MARCA, percentual_padrao: 15 })).json().id;

    // Catálogo do ciclo como o inicial: só código da revista, nenhum EAN.
    const carga = await post(`/api/marcas/${marcaId}/catalogo`, {
      ciclo: 'Ciclo 1',
      itens: [
        { codigoBarras: null, codigoRevista: '55676', nome: 'Refil Máscara Capilar Siàge Cica-Therapy', variante: '250g', precoVendaCentavos: 5990 },
        { codigoBarras: null, codigoRevista: '55677', nome: 'Condicionador Siàge Cica-Therapy', variante: '200ml', precoVendaCentavos: 5490 }
      ]
    });
    expect(carga.statusCode).toBe(200);
    const produtos = (await get(`/api/produtos?marca_id=${marcaId}`)).json();
    siageId = produtos.find((p: { codigo_revista: string }) => p.codigo_revista === '55676').id;
  });

  afterAll(async () => {
    await limparOperacoes(prisma, [operacaoA, operacaoB]);
    await prisma.produtoReferencia.deleteMany({ where: { marca_chave: 'marca codigos aprendidos teste' } });
    await prisma.$disconnect();
  });

  it('caso Siàge: bipar EAN desconhecido não acha, vincular ensina, bipar de novo acha direto', async () => {
    expect((await get(`/api/produtos/por-codigo/${EAN_SIAGE}`)).json()).toEqual([]);
    expect((await get(`/api/produtos/codigo/${EAN_SIAGE}`)).statusCode).toBe(404);
    // pelo código da revista ela já achava
    expect((await get('/api/produtos/por-codigo/55676')).json()).toHaveLength(1);

    const vinculo = await post(`/api/produtos/${siageId}/codigos`, { codigo: EAN_SIAGE, fonte: 'VINCULO_BIPAGEM' });
    expect(vinculo.statusCode).toBe(201);
    expect(vinculo.json()).toMatchObject({
      criado: true,
      codigo: { tipo: 'EAN', valor: EAN_SIAGE },
      produto: { id: siageId, codigo_barras: EAN_SIAGE, codigo_revista: '55676' }
    });

    // bipar de novo (inclusive GTIN-14 com zero à esquerda) acha direto, com os dois códigos
    for (const codigo of [EAN_SIAGE, `0${EAN_SIAGE}`]) {
      const achados = (await get(`/api/produtos/por-codigo/${codigo}`)).json();
      expect(achados).toHaveLength(1);
      expect(achados[0].id).toBe(siageId);
      expect(achados[0].codigos.map((c: { tipo: string; valor: string }) => `${c.tipo}:${c.valor}`).sort()).toEqual([
        `EAN:${EAN_SIAGE}`,
        'REVISTA:55676'
      ]);
    }
    // busca por texto também acha pelo EAN aprendido e pelo código da revista
    expect((await get(`/api/produtos?busca=${EAN_SIAGE}`)).json().map((p: { id: string }) => p.id)).toEqual([siageId]);
    expect((await get('/api/produtos?busca=55676')).json().map((p: { id: string }) => p.id)).toEqual([siageId]);

    // vincular de novo é idempotente
    const deNovo = await post(`/api/produtos/${siageId}/codigos`, { codigo: EAN_SIAGE });
    expect(deNovo.statusCode).toBe(200);
    expect(deNovo.json().criado).toBe(false);
  });

  it('conflito: EAN já vinculado a outro produto da operação é recusado com erro claro', async () => {
    const produtos = (await get(`/api/produtos?marca_id=${marcaId}`)).json();
    const condicionador = produtos.find((p: { codigo_revista: string }) => p.codigo_revista === '55677');
    const conflito = await post(`/api/produtos/${condicionador.id}/codigos`, { codigo: EAN_SIAGE });
    expect(conflito.statusCode).toBe(409);
    expect(conflito.json().detail).toMatch(/já está vinculado a "Refil Máscara Capilar Siàge/);
    // forma equivalente (GTIN-14) também conflita
    expect((await post(`/api/produtos/${condicionador.id}/codigos`, { codigo: `0${EAN_SIAGE}` })).statusCode).toBe(409);
    // dígito verificador errado é recusado antes de vincular
    const errado = await post(`/api/produtos/${condicionador.id}/codigos`, { codigo: '7891234567896' });
    expect(errado.statusCode).toBe(400);
    expect(errado.json().detail).toMatch(/dígito verificador/);
  });

  it('isolamento: outra operação não vê o vínculo, não vincula no produto alheio e pode ter o mesmo EAN', async () => {
    expect((await get(`/api/produtos/por-codigo/${EAN_SIAGE}`, tokenB)).json()).toEqual([]);
    expect((await post(`/api/produtos/${siageId}/codigos`, { codigo: EAN_OUTRO }, tokenB)).statusCode).toBe(404);
    expect((await get(`/api/produtos/${siageId}/codigos`, tokenB)).statusCode).toBe(404);

    const dela = await post('/api/produtos', { nome: 'Máscara da outra revendedora', codigo_barras: EAN_SIAGE, preco_venda_centavos: 6000 }, tokenB);
    expect(dela.statusCode).toBe(201);
    expect((await get(`/api/produtos/por-codigo/${EAN_SIAGE}`, tokenB)).json()).toHaveLength(1);
    // e a operação A continua vendo só o dela
    expect((await get(`/api/produtos/por-codigo/${EAN_SIAGE}`)).json()).toHaveLength(1);
  });

  it('recarga de catálogo (ciclo novo, sem EAN) nunca apaga o EAN aprendido', async () => {
    const recarga = await post(`/api/marcas/${marcaId}/catalogo`, {
      ciclo: 'Ciclo 2',
      itens: [
        { codigoBarras: null, codigoRevista: '55676', nome: 'Refil Máscara Capilar Siàge Cica-Therapy', variante: '250g', precoVendaCentavos: 6290 },
        { codigoBarras: null, codigoRevista: '55677', nome: 'Condicionador Siàge Cica-Therapy', variante: '200ml', precoVendaCentavos: 5490 }
      ]
    });
    expect(recarga.statusCode).toBe(200);
    const achados = (await get(`/api/produtos/por-codigo/${EAN_SIAGE}`)).json();
    expect(achados).toHaveLength(1);
    expect(achados[0]).toMatchObject({ id: siageId, codigo_barras: EAN_SIAGE, preco_venda_centavos: 6290 });
  });

  it('carga oficial: recarga sem EAN não apaga EAN conhecido e carga com EAN não duplica a referência', async () => {
    const lista = (t: string) => interpretarTextoCatalogo(t).linhas;
    // nasce só com revista (como o catálogo inicial)
    await carregarCatalogoOficial(prisma, MARCA, 'Ciclo 1', lista('55676;Refil Máscara Capilar Siàge Cica-Therapy;250g;59,90'));
    // carga futura traz o EAN: enriquece a mesma referência
    const comEan = await carregarCatalogoOficial(prisma, MARCA, 'Ciclo 2', lista(`55676;${EAN_SIAGE};Refil Máscara Capilar Siàge Cica-Therapy;250g;62,90`));
    expect(comEan).toMatchObject({ criados: 0, atualizados: 1 });
    // recarga seguinte sem EAN: não apaga
    await carregarCatalogoOficial(prisma, MARCA, 'Ciclo 3', lista('55676;Refil Máscara Capilar Siàge Cica-Therapy;250g;64,90'));
    const refs = await prisma.produtoReferencia.findMany({ where: { marca_chave: 'marca codigos aprendidos teste' } });
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ codigo_barras: EAN_SIAGE, codigo_revista: '55676', ciclo: 'Ciclo 3' });
  });

  it('desfazer vínculo: código volta a ser desconhecido e o espelho é limpo', async () => {
    const codigos = (await get(`/api/produtos/${siageId}/codigos`)).json();
    const ean = codigos.find((c: { tipo: string }) => c.tipo === 'EAN');
    const removido = await app.inject({ method: 'DELETE', url: `/api/produtos/${siageId}/codigos/${ean.id}`, headers: auth() });
    expect(removido.statusCode).toBe(200);
    expect(removido.json().produto).toMatchObject({ codigo_barras: null, codigo_revista: '55676' });
    expect((await get(`/api/produtos/por-codigo/${EAN_SIAGE}`)).json()).toEqual([]);
    // código da revista continua achando
    expect((await get('/api/produtos/por-codigo/55676')).json()).toHaveLength(1);
    // desfazer de novo: 404 claro
    expect((await app.inject({ method: 'DELETE', url: `/api/produtos/${siageId}/codigos/${ean.id}`, headers: auth() })).statusCode).toBe(404);
  });

  it('SKU da marca e código interno vinculam e são achados digitados', async () => {
    const vinculo = await post(`/api/produtos/${siageId}/codigos`, { codigo: 'bot-sku-991', tipo: 'SKU_MARCA' });
    expect(vinculo.statusCode).toBe(201);
    expect(vinculo.json().codigo).toMatchObject({ tipo: 'SKU_MARCA', valor: 'BOT-SKU-991' });
    const achados = (await get('/api/produtos/por-codigo/bot-sku-991')).json();
    expect(achados.map((p: { id: string }) => p.id)).toEqual([siageId]);
  });

  it('conferência da caixa: item pendente traz os códigos e o vínculo na caixa ensina o EAN', async () => {
    // produto novo só com revista, pedido à marca para pronta-entrega
    const produto = (await post('/api/produtos', { nome: 'Óleo Siàge', marca_id: marcaId, codigo_revista: '55700', preco_venda_centavos: 7990 })).json();
    const compra = (await post('/api/compras-marca', {
      marca_id: marcaId,
      numero_pedido: 'PED-CODIGOS-1',
      itens: [{ produto_id: produto.id, destinacao: 'PRONTA_ENTREGA', quantidade: 2 }]
    })).json();
    expect(compra.id).toBeTruthy();

    const antes = (await get(`/api/compras-marca/${compra.id}/conferencia`)).json();
    expect(antes.itens[0]).toMatchObject({ produto_id: produto.id, codigo_barras: null, codigo_revista: '55700', quantidade_pendente: 2 });
    expect(antes.itens[0].codigos).toEqual([expect.objectContaining({ tipo: 'REVISTA', valor: '55700' })]);

    // bipou a embalagem, não casou, tocou no pendente: vincula (fonte conferência) e confere 1
    const vinculo = await post(`/api/produtos/${produto.id}/codigos`, { codigo: EAN_OUTRO, fonte: 'CONFERENCIA_CAIXA' });
    expect(vinculo.statusCode).toBe(201);
    const conferencia = await post(`/api/compras-marca/${compra.id}/conferencia`, {
      idempotency_key: gerarUuidV7(),
      itens_conferidos: [{ item_compra_id: antes.itens[0].item_compra_id, quantidade: 1, destinacao: 'PRONTA_ENTREGA' }]
    });
    expect(conferencia.statusCode).toBe(200);

    const depois = (await get(`/api/compras-marca/${compra.id}/conferencia`)).json();
    expect(depois.itens[0].quantidade_pendente).toBe(1);
    expect(depois.itens[0].codigos.map((c: { tipo: string; valor: string; fonte: string }) => `${c.tipo}:${c.valor}:${c.fonte}`).sort()).toEqual([
      `EAN:${EAN_OUTRO}:CONFERENCIA_CAIXA`,
      'REVISTA:55700:CADASTRO'
    ]);
    // e o EAN aprendido acha o produto direto na bipagem seguinte
    expect((await get(`/api/produtos/por-codigo/${EAN_OUTRO}`)).json().map((p: { id: string }) => p.id)).toEqual([produto.id]);
  });
});
