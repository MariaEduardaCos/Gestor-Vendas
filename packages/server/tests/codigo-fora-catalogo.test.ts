import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { limparOperacoes } from './helpers.js';
import { gerarUuidV7 } from '@consultorasync/core';

const EAN1 = '7891234567895';
const EAN2 = '7899876543215';
const EAN3 = '7895554443334';

describe('Código de produto fora do catálogo fica salvo (bug reportado testando o PR #20)', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const operacao = gerarUuidV7();
  const operador = gerarUuidV7();
  let token: string;
  const auth = () => ({ authorization: `Bearer ${token}` });
  const get = (url: string) => app.inject({ method: 'GET', url, headers: auth() });
  const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: auth(), payload: payload as object });
  const put = (url: string, payload: unknown) => app.inject({ method: 'PUT', url, headers: auth(), payload: payload as object });

  beforeAll(async () => {
    await prisma.operacao.create({ data: { id: operacao, nome: 'Op Repro' } });
    await prisma.operador.create({ data: { id: operador, operacao_id: operacao, nome: 'Revendedora Repro' } });
    token = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: operacao, operador_id: operador } })).json().token;
  });
  afterAll(async () => {
    await limparOperacoes(prisma, [operacao]);
    await prisma.produtoReferencia.deleteMany({ where: { marca_chave: 'marca repro teste' } });
    await prisma.$disconnect();
  });

  it('A: cadastrar produto novo fora do catálogo com código de barras salva e acha depois', async () => {
    const criado = await post('/api/produtos', { nome: 'Produto Fora Catalogo A', preco_venda_centavos: 5000, codigo_barras: EAN1 });
    expect(criado.statusCode).toBe(201);
    const achado = await get(`/api/produtos/por-codigo/${EAN1}`);
    expect(achado.json().length).toBe(1);
  });

  it('C: editar produto existente adicionando código salva', async () => {
    const criado = await post('/api/produtos', { nome: 'Produto Sem Codigo C', preco_venda_centavos: 4000 });
    const id = criado.json().id;
    const editado = await put(`/api/produtos/${id}`, { nome: 'Produto Sem Codigo C', preco_venda_centavos: 4000, codigo_barras: EAN2, codigo_revista: null, marca_id: null, variante: null, imagem_url: null, recalcular_custo_por_marca: true });
    const achado = await get(`/api/produtos/por-codigo/${EAN2}`);
    expect(achado.json().length).toBe(1);
  });

  it('B: bipar EAN, usar sugestão do catálogo (referência sem EAN) guarda o EAN bipado', async () => {
    // Referência compartilhada só com código da revista, como o seed.
    const ref = await prisma.produtoReferencia.create({
      data: {
        id: gerarUuidV7(), marca_chave: 'marca repro teste', marca_nome: 'Marca Repro Teste', chave: 'produto sugestao b|100ml',
        nome: 'Produto Sugestao B', variante: '100ml', codigo_barras: null, codigo_revista: '77701',
        preco_sugerido_centavos: 6000, ciclo: 'Ciclo 1', origem: 'OFICIAL'
      }
    });
    const usado = await post(`/api/catalogo/sugestoes/${ref.id}/usar`, { codigo: EAN3 });
    // Como a tela faz hoje: nenhum código bipado é enviado junto.
    const achado = await get(`/api/produtos/por-codigo/${EAN3}`);
    expect(achado.json().length).toBe(1);
    expect(usado.json().codigo_barras).toBe(EAN3);

    // E sobrevive à recarga do catálogo da marca (ciclo novo, sem EAN).
    const marcaId = usado.json().marca_id;
    const recarga = await post(`/api/marcas/${marcaId}/catalogo`, {
      ciclo: 'Ciclo 2',
      itens: [{ codigoBarras: null, codigoRevista: '77701', nome: 'Produto Sugestao B', variante: '100ml', precoVendaCentavos: 6200 }]
    });
    expect(recarga.statusCode).toBe(200);
    const depois = await get(`/api/produtos/por-codigo/${EAN3}`);
    expect(depois.json().length).toBe(1);
  });

  it('D: vincular código a produto só da operação (fora do catálogo) salva', async () => {
    const criado = await post('/api/produtos', { nome: 'Produto So Da Operacao D', preco_venda_centavos: 3000 });
    const id = criado.json().id;
    const vinculo = await post(`/api/produtos/${id}/codigos`, { codigo: '7891112223332', fonte: 'VINCULO_BIPAGEM' });
    const achado = await get(`/api/produtos/por-codigo/7891112223332`);
    expect(achado.json().length).toBe(1);
  });

  it('gestão no cadastro: adicionar digitando, listar e remover código', async () => {
    const criado = await post('/api/produtos', { nome: 'Produto Gestao Codigos', preco_venda_centavos: 4500 });
    const id = criado.json().id;
    const add = await post(`/api/produtos/${id}/codigos`, { codigo: 'ABC-123', tipo: 'INTERNO', fonte: 'CADASTRO' });
    expect(add.statusCode).toBe(201);
    const lista = await get(`/api/produtos/${id}/codigos`);
    expect(lista.json().map((c: { valor: string }) => c.valor)).toContain('ABC-123');
    const achado = await get('/api/produtos/por-codigo/ABC-123');
    expect(achado.json().length).toBe(1);
    const codigoId = add.json().codigo.id;
    const removido = await app.inject({ method: 'DELETE', url: `/api/produtos/${id}/codigos/${codigoId}`, headers: auth() });
    expect(removido.statusCode).toBe(200);
    const depois = await get('/api/produtos/por-codigo/ABC-123');
    expect(depois.json().length).toBe(0);
  });
});
