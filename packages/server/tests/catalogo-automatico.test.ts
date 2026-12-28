import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { limparOperacoes } from './helpers.js';
import { gerarUuidV7, normalizarTexto } from '@consultorasync/core';
import { carregarCatalogoOficial } from '../src/services/catalogo-oficial.js';

/**
 * Issue #32: percentual real pré-carregado por marca/nível e catálogo carregado
 * automaticamente ao selecionar a marca; ciclo oficial novo entra sozinho
 * preservando percentual ajustado, códigos e fotos aprendidos.
 * Dados fictícios; referências globais semeadas só para este teste e removidas no fim.
 */
describe('#32 percentual de referência e catálogo automático', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const operacaoA = gerarUuidV7();
  const operacaoB = gerarUuidV7();
  const operadorA = gerarUuidV7();
  const operadorB = gerarUuidV7();
  let tokenA: string;
  let tokenB: string;

  const auth = (t: string) => ({ authorization: `Bearer ${t}` });
  const MARCA_OFICIAL = 'Marca Fictícia Oficial';
  const MARCA_COMUNIDADE = 'Marca Fictícia Comunidade';
  const chaves = [MARCA_OFICIAL, MARCA_COMUNIDADE].map(normalizarTexto);

  const referencia = (marca: string, ciclo: string, origem: string, item: Record<string, unknown>) => ({
    id: gerarUuidV7(),
    marca_chave: normalizarTexto(marca),
    marca_nome: marca,
    ciclo,
    origem,
    variante: null,
    codigo_barras: null,
    codigo_revista: null,
    imagem_url: null,
    ...item
  });

  beforeAll(async () => {
    await prisma.produtoReferencia.deleteMany({ where: { marca_chave: { in: chaves } } });
    await prisma.operacao.createMany({ data: [{ id: operacaoA, nome: 'Operação #32 A' }, { id: operacaoB, nome: 'Operação #32 B' }] });
    await prisma.operador.createMany({
      data: [
        { id: operadorA, operacao_id: operacaoA, nome: 'Revendedora #32 A' },
        { id: operadorB, operacao_id: operacaoB, nome: 'Revendedora #32 B' }
      ]
    });
    tokenA = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: operacaoA, operador_id: operadorA } })).json().token;
    tokenB = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: operacaoB, operador_id: operadorB } })).json().token;

    // Carga oficial do ciclo 1, pelo mesmo caminho da administração do sistema.
    await carregarCatalogoOficial(prisma, MARCA_OFICIAL, 'Ciclo 1/2027 (fictício)', [
      { codigoBarras: null, codigoRevista: '10001', nome: 'Creme Fictício', variante: null, imagemUrl: 'https://exemplo.invalid/creme-ciclo1.jpg', precoVendaCentavos: 10000 },
      { codigoBarras: null, codigoRevista: '10002', nome: 'Sabonete Fictício', variante: null, precoVendaCentavos: 2000 }
    ]);
    await prisma.produtoReferencia.create({
      data: referencia(MARCA_COMUNIDADE, 'Ciclo comunidade A (fictício)', 'COMUNIDADE', {
        chave: 'rev:20001', nome: 'Batom Fictício', codigo_revista: '20001', preco_sugerido_centavos: 3000
      })
    });
  });

  afterAll(async () => {
    await limparOperacoes(prisma, [operacaoA, operacaoB]);
    await prisma.produtoReferencia.deleteMany({ where: { marca_chave: { in: chaves } } });
    await prisma.$disconnect();
  });

  it('percentual exibido/salvo é o de referência da marca e do nível, não 30% genérico', async () => {
    const casos: Array<[Record<string, unknown>, number]> = [
      [{ nome: 'Natura', nivel: 'Ouro' }, 32],
      [{ nome: 'Avon', nivel: 'Prata' }, 35],
      [{ nome: 'Natura' }, 20],
      [{ nome: 'O Boticário' }, 15],
      [{ nome: 'Eudora' }, 20],
      [{ nome: 'Tupperware' }, 26.5],
      [{ nome: 'DeMillus' }, 24.9]
    ];
    for (const [payload, esperado] of casos) {
      const res = await app.inject({ method: 'POST', url: '/api/marcas', headers: auth(tokenB), payload });
      expect(res.statusCode).toBe(201);
      expect(res.json().percentual_padrao).toBe(esperado);
    }
  });

  it('percentual informado/ajustado pela revendedora nunca é sobrescrito pela referência', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/marcas', headers: auth(tokenB),
      payload: { nome: 'Mary Kay', percentual_padrao: 41 }
    });
    expect(res.json().percentual_padrao).toBe(41);
  });

  it('selecionar e salvar marca com catálogo oficial já deixa o catálogo carregado, sem clique extra', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/marcas', headers: auth(tokenA),
      payload: { nome: MARCA_OFICIAL, percentual_padrao: 33 }
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      percentual_padrao: 33,
      catalogo_ciclo: 'Ciclo 1/2027 (fictício)',
      catalogo_automatico: { carregado: true, oficial: true, novos: 2 }
    });

    const marcas = (await app.inject({ method: 'GET', url: '/api/marcas', headers: auth(tokenA) })).json();
    const marca = marcas.find((m: any) => m.nome === MARCA_OFICIAL);
    expect(marca).toMatchObject({ catalogo_ciclo: 'Ciclo 1/2027 (fictício)', quantidade_produtos: 2 });

    // Custo estimado usa o percentual ajustado dela (33%), não o de referência.
    const creme = await prisma.produto.findFirst({ where: { operacao_id: operacaoA, codigo_revista: '10001' } });
    expect(creme).toMatchObject({ preco_venda_centavos: 10000, custo_centavos: 6700, proveniencia_custo: 'ESTIMADO_PERCENTUAL' });
  });

  it('marca com catálogo compartilhado também carrega na criação', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/marcas', headers: auth(tokenA),
      payload: { nome: MARCA_COMUNIDADE, percentual_padrao: 30 }
    });
    expect(res.json()).toMatchObject({ catalogo_automatico: { carregado: true, oficial: false, novos: 1 } });
    expect(await prisma.produto.count({ where: { operacao_id: operacaoA, nome: 'Batom Fictício' } })).toBe(1);
  });

  it('marca sem catálogo oficial/compartilhado não promete carregamento automático', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/marcas', headers: auth(tokenA),
      payload: { nome: 'Marca Fictícia Sem Catálogo' }
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ percentual_padrao: null, catalogo_ciclo: null, catalogo_automatico: null });
    const marca = await prisma.marca.findFirst({ where: { operacao_id: operacaoA, nome: 'Marca Fictícia Sem Catálogo' } });
    expect(await prisma.produto.count({ where: { marca_id: marca!.id } })).toBe(0);
  });

  it('novo ciclo oficial entra sozinho preservando percentual ajustado, código e foto aprendidos', async () => {
    const marca = await prisma.marca.findFirst({ where: { operacao_id: operacaoA, nome: MARCA_OFICIAL } });
    const creme = await prisma.produto.findFirst({ where: { operacao_id: operacaoA, codigo_revista: '10001' } });

    // Ela ajusta o percentual e o produto aprende EAN (bipagem) e foto própria.
    await app.inject({
      method: 'PUT', url: `/api/marcas/${marca!.id}`, headers: auth(tokenA),
      payload: { nome: MARCA_OFICIAL, percentual_padrao: 36 }
    });
    await prisma.produto.update({
      where: { id: creme!.id },
      data: { codigo_barras: '7890000000017', imagem_url: 'https://exemplo.invalid/foto-aprendida.jpg' }
    });
    await prisma.produtoCodigo.create({
      data: {
        id: gerarUuidV7(), operacao_id: operacaoA, produto_id: creme!.id,
        tipo: 'EAN', valor: '7890000000017', chave_unica: 'EAN:7890000000017', fonte: 'VINCULO_BIPAGEM'
      }
    });

    // Ciclo oficial novo (carga da administração): preço do creme muda (com outra foto) e entra produto novo.
    await carregarCatalogoOficial(prisma, MARCA_OFICIAL, 'Ciclo 2/2027 (fictício)', [
      { codigoBarras: null, codigoRevista: '10001', nome: 'Creme Fictício', variante: null, imagemUrl: 'https://exemplo.invalid/creme-ciclo2.jpg', precoVendaCentavos: 12000 },
      { codigoBarras: null, codigoRevista: '10003', nome: 'Perfume Fictício', variante: null, precoVendaCentavos: 15000 }
    ]);

    const sync = await app.inject({ method: 'POST', url: '/api/marcas/catalogo-automatico/sincronizar', headers: auth(tokenA) });
    expect(sync.statusCode).toBe(200);
    expect(sync.json().atualizadas).toEqual([
      expect.objectContaining({ marca_nome: MARCA_OFICIAL, ciclo: 'Ciclo 2/2027 (fictício)', novos: 1, precos_alterados: 1 })
    ]);

    const marcaDepois = await prisma.marca.findUnique({ where: { id: marca!.id } });
    expect(marcaDepois).toMatchObject({ percentual_padrao: 36, catalogo_ciclo: 'Ciclo 2/2027 (fictício)' });

    const cremeDepois = await prisma.produto.findUnique({ where: { id: creme!.id } });
    expect(cremeDepois).toMatchObject({
      preco_venda_centavos: 12000,
      // Estimativa recalculada com o percentual ajustado dela (36%), preservado.
      custo_centavos: 7680,
      codigo_barras: '7890000000017',
      imagem_url: 'https://exemplo.invalid/foto-aprendida.jpg',
      ciclo_catalogo: 'Ciclo 2/2027 (fictício)'
    });
    expect(await prisma.produtoCodigo.count({ where: { produto_id: creme!.id, tipo: 'EAN', valor: '7890000000017' } })).toBe(1);

    // Sincronizar de novo não reaplica o mesmo ciclo.
    const sync2 = await app.inject({ method: 'POST', url: '/api/marcas/catalogo-automatico/sincronizar', headers: auth(tokenA) });
    expect(sync2.json().atualizadas).toEqual([]);
  });

  it('ciclo novo só de comunidade não entra sozinho em marca existente; outra operação não é afetada', async () => {
    await prisma.produtoReferencia.create({
      data: referencia(MARCA_COMUNIDADE, 'Ciclo comunidade B (fictício)', 'COMUNIDADE', {
        chave: 'rev:20002', nome: 'Gloss Fictício', codigo_revista: '20002', preco_sugerido_centavos: 2500
      })
    });
    const sync = await app.inject({ method: 'POST', url: '/api/marcas/catalogo-automatico/sincronizar', headers: auth(tokenA) });
    expect(sync.json().atualizadas).toEqual([]);
    expect(await prisma.produto.count({ where: { operacao_id: operacaoA, nome: 'Gloss Fictício' } })).toBe(0);

    const syncB = await app.inject({ method: 'POST', url: '/api/marcas/catalogo-automatico/sincronizar', headers: auth(tokenB) });
    expect(syncB.json().atualizadas).toEqual([]);
  });
});
