import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { gerarUuidV7 } from '@consultorasync/core';
import { buildApp } from '../src/app.js';
import { limparOperacoes } from './helpers.js';
import { carregarCatalogoOficial } from '../src/services/catalogo-oficial.js';
import { criarMarcasIniciais, marcasIniciaisDisponiveis } from '../src/services/marcas-iniciais.js';

/**
 * Issue #47: "O.U.i Paris" (nome gravado pelo catálogo oficial) e "O.U.i"
 * (MARCAS_CONHECIDAS) são a mesma marca. O percentual de referência tem que
 * pré-carregar, as sugestões têm que casar nos dois sentidos e nada pode
 * duplicar (marca nem referência) nem sumir (dado gravado com o nome antigo).
 */
describe('Alias de marca O.U.i Paris × O.U.i (#47)', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const operacaoA = gerarUuidV7(); // já tem a marca "O.U.i"
  const operacaoB = gerarUuidV7(); // não tem a marca
  const operadorA = gerarUuidV7();
  const operadorB = gerarUuidV7();
  let tokenA: string;
  let tokenB: string;
  let marcaOuiId: string;
  let referenciaId: string;

  const CHAVES = ['o.u.i', 'o.u.i paris'];
  const NOME_REF = 'Perfume Alias Teste #47';
  const auth = (t: string) => ({ authorization: `Bearer ${t}` });

  beforeAll(async () => {
    await prisma.produtoReferencia.deleteMany({ where: { marca_chave: { in: CHAVES }, nome: NOME_REF } });
    await prisma.operacao.createMany({
      data: [
        { id: operacaoA, nome: 'Operação Alias A' },
        { id: operacaoB, nome: 'Operação Alias B' }
      ]
    });
    await prisma.operador.createMany({
      data: [
        { id: operadorA, operacao_id: operacaoA, nome: 'Revendedora Alias A' },
        { id: operadorB, operacao_id: operacaoB, nome: 'Revendedora Alias B' }
      ]
    });
    tokenA = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: operacaoA, operador_id: operadorA } })).json().token;
    tokenB = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: operacaoB, operador_id: operadorB } })).json().token;

    // Referência como o catálogo oficial grava hoje: marca "O.U.i Paris".
    referenciaId = gerarUuidV7();
    await prisma.produtoReferencia.create({
      data: {
        id: referenciaId,
        marca_chave: 'o.u.i paris',
        marca_nome: 'O.U.i Paris',
        chave: 'rev:99147',
        nome: NOME_REF,
        codigo_revista: '99147',
        preco_sugerido_centavos: 10000,
        ciclo: 'Ciclo Alias Teste',
        origem: 'OFICIAL',
        posicao: 1
      }
    });
  });

  afterAll(async () => {
    await limparOperacoes(prisma, [operacaoA, operacaoB]);
    await prisma.produtoReferencia.deleteMany({ where: { marca_chave: { in: CHAVES }, nome: NOME_REF } });
    await prisma.$disconnect();
  });

  it('criar a marca "O.U.i Paris" pré-carrega o percentual de referência (30%)', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/marcas', headers: auth(tokenA), payload: { nome: 'O.U.i' } });
    expect(res.statusCode).toBe(201);
    marcaOuiId = res.json().id;
    const marca = await prisma.marca.findUniqueOrThrow({ where: { id: marcaOuiId } });
    expect(marca.percentual_padrao).toBe(30);
  });

  it('sugestões da marca "O.U.i" enxergam a referência gravada "O.U.i Paris"', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/catalogo/sugestoes?marca_id=${marcaOuiId}`, headers: auth(tokenA) });
    expect(res.statusCode).toBe(200);
    const itens = res.json().itens as Array<{ referencia_id: string; marca_id: string }>;
    expect(itens.some((i) => i.referencia_id === referenciaId && i.marca_id === marcaOuiId)).toBe(true);
  });

  it('usar a referência não cria outra marca e o custo estimado usa os 30%', async () => {
    const res = await app.inject({ method: 'POST', url: `/api/catalogo/sugestoes/${referenciaId}/usar`, headers: auth(tokenA) });
    expect([200, 201]).toContain(res.statusCode);
    const marcas = await prisma.marca.findMany({ where: { operacao_id: operacaoA } });
    expect(marcas).toHaveLength(1);
    expect(marcas[0].id).toBe(marcaOuiId);
    const produto = await prisma.produto.findFirstOrThrow({ where: { operacao_id: operacaoA, nome: NOME_REF } });
    expect(produto.marca_id).toBe(marcaOuiId);
    expect(produto.custo_centavos).toBe(7000);
  });

  it('conta sem a marca: usar a referência cria "O.U.i" (nome canônico) com percentual', async () => {
    const res = await app.inject({ method: 'POST', url: `/api/catalogo/sugestoes/${referenciaId}/usar`, headers: auth(tokenB) });
    expect(res.statusCode).toBe(201);
    const marcas = await prisma.marca.findMany({ where: { operacao_id: operacaoB } });
    expect(marcas).toHaveLength(1);
    expect(marcas[0].nome).toBe('O.U.i');
    expect(marcas[0].percentual_padrao).toBe(30);
  });

  it('carga oficial "O.U.i Paris" atualiza a referência antiga sem duplicar; item novo grava a chave canônica', async () => {
    const resumo = await carregarCatalogoOficial(prisma, 'O.U.i Paris', 'Ciclo Alias Teste 2', [
      { codigoBarras: null, codigoRevista: '99147', nome: NOME_REF, variante: null, precoVendaCentavos: 11000 },
      { codigoBarras: null, codigoRevista: '99148', nome: NOME_REF, variante: '50ml', precoVendaCentavos: 9000 }
    ]);
    expect(resumo.atualizados).toBe(1);
    expect(resumo.criados).toBe(1);
    const refs = await prisma.produtoReferencia.findMany({ where: { marca_chave: { in: CHAVES }, nome: NOME_REF } });
    expect(refs).toHaveLength(2);
    const antiga = refs.find((r) => r.id === referenciaId)!;
    expect(antiga.preco_sugerido_centavos).toBe(11000);
    const nova = refs.find((r) => r.codigo_revista === '99148')!;
    expect(nova.marca_chave).toBe('o.u.i');
  });

  it('marcas iniciais: escolher "O.U.i" casa com o catálogo "O.U.i Paris" e nasce com percentual', async () => {
    const disponiveis = await marcasIniciaisDisponiveis(prisma);
    expect(disponiveis.some((m) => m.marca === 'O.U.i Paris' || m.marca === 'O.U.i')).toBe(true);
    const operacaoC = gerarUuidV7();
    await prisma.operacao.create({ data: { id: operacaoC, nome: 'Operação Alias C' } });
    try {
      const criadas = await criarMarcasIniciais(prisma, operacaoC, ['O.U.i']);
      expect(criadas).toEqual(['O.U.i']);
      const marca = await prisma.marca.findFirstOrThrow({ where: { operacao_id: operacaoC } });
      expect(marca.percentual_padrao).toBe(30);
    } finally {
      await limparOperacoes(prisma, [operacaoC]);
    }
  });
});
