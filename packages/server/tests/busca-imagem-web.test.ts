import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { limparOperacoes } from './helpers.js';
import { gerarUuidV7 } from '@consultorasync/core';
import {
  buscarImagensProduto,
  fonteOpenBeautyFacts,
  fonteOpenverse,
  fonteFotoOficialPorCodigo,
  validarImagemConfirmada,
  type FonteImagemWeb
} from '../src/services/busca-imagem-web.js';

const fonteFalsa = (nome: string, candidatas: Array<{ url: string }>): FonteImagemWeb => ({
  nome,
  buscar: async () =>
    candidatas.map((c) => ({ url: c.url, miniatura_url: null, titulo: nome, fonte: nome }))
});

const fonteFora = (nome: string): FonteImagemWeb => ({
  nome,
  buscar: async () => {
    throw new Error(`${nome} fora do ar`);
  }
});

describe('busca de imagem na web (Issue #30)', () => {
  it('junta candidatas das duas fontes, só https, deduplicadas, e usa cache de 24h', async () => {
    let chamadas = 0;
    const obf: FonteImagemWeb = {
      nome: 'Open Beauty Facts',
      buscar: async () => {
        chamadas += 1;
        return [
          { url: 'https://exemplo.com/foto1.jpg', miniatura_url: null, titulo: 'Foto 1', fonte: 'Open Beauty Facts' },
          { url: 'http://exemplo.com/insegura.jpg', miniatura_url: null, titulo: 'Http', fonte: 'Open Beauty Facts' }
        ];
      }
    };
    const openverse = fonteFalsa('Openverse', [
      { url: 'https://exemplo.com/foto1.jpg' },
      { url: 'https://exemplo.com/foto2.jpg' }
    ]);

    const r1 = await buscarImagensProduto('Produto Cache Teste', 'Marca', [obf, openverse]);
    const r2 = await buscarImagensProduto('Produto Cache Teste', 'Marca', [obf, openverse]);

    expect(r1.disponivel).toBe(true);
    expect(r1.candidatas.map((c) => c.url)).toEqual(['https://exemplo.com/foto1.jpg', 'https://exemplo.com/foto2.jpg']);
    expect(r1.candidatas.map((c) => c.fonte)).toEqual(['Open Beauty Facts', 'Openverse']);
    expect(r1.aviso).toBeNull();
    expect(r2.do_cache).toBe(true);
    expect(chamadas).toBe(1);
  });

  it('uma fonte fora do ar mantém a outra e avisa que pode estar incompleto', async () => {
    const r = await buscarImagensProduto('Produto Fonte Fora Teste', null, [
      fonteFora('Open Beauty Facts'),
      fonteFalsa('Openverse', [{ url: 'https://exemplo.com/achada.jpg' }])
    ]);
    expect(r.disponivel).toBe(true);
    expect(r.candidatas).toHaveLength(1);
    expect(r.aviso).toContain('Open Beauty Facts');
    expect(r.aviso).toContain('incompleto');
  });

  it('sem resultado nas duas fontes avisa honestamente, sem candidatas', async () => {
    const r = await buscarImagensProduto('Produto Sem Foto Teste', 'Marca', [
      fonteFalsa('Open Beauty Facts', []),
      fonteFalsa('Openverse', [])
    ]);
    expect(r.disponivel).toBe(true);
    expect(r.candidatas).toEqual([]);
    expect(r.aviso).toContain('Nenhuma foto encontrada');
  });

  it('todas as fontes fora: indisponível com aviso, sem guardar em cache', async () => {
    const fontes = [fonteFora('Open Beauty Facts'), fonteFora('Openverse')];
    const r1 = await buscarImagensProduto('Produto Tudo Fora Teste', null, fontes);
    const r2 = await buscarImagensProduto('Produto Tudo Fora Teste', null, fontes);
    expect(r1.disponivel).toBe(false);
    expect(r1.aviso).toContain('falhou');
    expect(r2.do_cache).toBe(false);
  });

  it('adaptadores chamam as fontes gratuitas sem chave, só com nome+marca e User-Agent do app', async () => {
    const urls: string[] = [];
    const agentes: Array<string | undefined> = [];
    const fetchFalso = (async (url: string, init?: { headers?: Record<string, string> }) => {
      urls.push(String(url));
      agentes.push(init?.headers?.['User-Agent']);
      const corpo = String(url).includes('openbeautyfacts')
        ? {
            products: [
              { product_name: 'Hidratante X', brands: 'Marca Y', image_front_url: 'https://images.exemplo.com/frente.jpg' },
              { product_name: 'Sem foto', brands: 'Marca Y' }
            ]
          }
        : {
            results: [
              { url: 'https://live.exemplo.com/foto.jpg', thumbnail: 'https://live.exemplo.com/mini.jpg', title: 'Foto aberta' },
              { url: 'http://live.exemplo.com/http.jpg', title: 'Http' }
            ]
          };
      return new Response(JSON.stringify(corpo), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    const obf = await fonteOpenBeautyFacts(fetchFalso).buscar('Marca Y Hidratante X');
    const openverse = await fonteOpenverse(fetchFalso).buscar('Marca Y Hidratante X');

    expect(obf).toEqual([
      { url: 'https://images.exemplo.com/frente.jpg', miniatura_url: null, titulo: 'Hidratante X — Marca Y', fonte: 'Open Beauty Facts' }
    ]);
    expect(openverse).toEqual([
      { url: 'https://live.exemplo.com/foto.jpg', miniatura_url: 'https://live.exemplo.com/mini.jpg', titulo: 'Foto aberta', fonte: 'Openverse' }
    ]);
    expect(urls[0]).toContain('world.openbeautyfacts.org/cgi/search.pl');
    expect(urls[0]).toContain('search_terms=Marca+Y+Hidratante+X');
    expect(urls[1]).toContain('api.openverse.org/v1/images/');
    expect(urls[1]).toContain('license_type=commercial');
    expect(agentes.every((a) => a?.startsWith('ConsultoraSync/'))).toBe(true);
    expect(urls.join(' ')).not.toMatch(/api_key|token|BRAVE/i);
  });

  it('foto oficial pelo código da revista: Natura e Grupo Boticário, só o que existe (#45)', async () => {
    const existentes = new Set([
      'https://production.na01.natura.com/dw/image/v2/BFKR_PRD/on/demandware.static/-/Sites-natura-br-storefront-catalog/default/Produtos/NATBRA-23037_1.jpg',
      'https://cdn.gbmedia.com.br/images/f_auto,fl_progressive,q_auto:good/v1/imagens/products/B77147/Slide12.JPG?channel=vd'
    ]);
    const fetchFalso = (async (url: string) =>
      existentes.has(String(url))
        ? new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg' } })
        : new Response(null, { status: 502, headers: { 'content-type': 'text/html' } })) as typeof fetch;
    const fonte = fonteFotoOficialPorCodigo(fetchFalso);

    const natura = await fonte.buscar('Natura Tododia', { nome: 'Tododia Algodão', marcaNome: 'Natura', codigoRevista: '23037' });
    expect(natura).toHaveLength(1);
    expect(natura[0].url).toContain('NATBRA-23037_1.jpg');
    expect(natura[0].fonte).toContain('Natura');

    const botik = await fonte.buscar('O Boticário Botik', { nome: 'Tônico Botik', marcaNome: 'O Boticário', codigoRevista: '77147' });
    expect(botik).toHaveLength(1);
    expect(botik[0].url).toContain('B77147/Slide12.JPG');

    // Sem código ou marca sem CDN oficial conhecido: vazio, sem erro.
    expect(await fonte.buscar('X', { nome: 'X', marcaNome: 'Natura', codigoRevista: null })).toEqual([]);
    expect(await fonte.buscar('X', { nome: 'X', marcaNome: 'Avon', codigoRevista: '12345' })).toEqual([]);
  });

  it('sem resultado e sem código da revista, o aviso orienta informar o código (#45)', async () => {
    const r = await buscarImagensProduto('Produto Sem Codigo Teste', 'O Boticário', [
      fonteFalsa('Foto oficial da marca', []),
      fonteFalsa('Open Beauty Facts', [])
    ]);
    expect(r.candidatas).toEqual([]);
    expect(r.aviso).toContain('código da revista');
  });

  it('valida foto confirmada: https e content-type de imagem', async () => {
    const okFetch = async () =>
      new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': '1000' } });
    expect(await validarImagemConfirmada('https://exemplo.com/foto.jpg', okFetch as typeof fetch)).toEqual({
      ok: true,
      url: 'https://exemplo.com/foto.jpg'
    });
    const htmlFetch = async () => new Response(null, { status: 200, headers: { 'content-type': 'text/html' } });
    const invalida = await validarImagemConfirmada('https://exemplo.com/pagina', htmlFetch as typeof fetch);
    expect(invalida.ok).toBe(false);
    expect((await validarImagemConfirmada('http://exemplo.com/foto.jpg', okFetch as typeof fetch)).ok).toBe(false);
  });
});

describe('POST /api/produtos/:id/foto-web — prioridade da foto do catálogo (#30)', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const operacaoId = gerarUuidV7();
  const operadorId = gerarUuidV7();
  let token: string;
  let produtoComFotoId: string;
  let produtoSemFotoId: string;

  beforeAll(async () => {
    await prisma.operacao.create({ data: { id: operacaoId, nome: 'Revenda Foto Web' } });
    await prisma.operador.create({ data: { id: operadorId, operacao_id: operacaoId, nome: 'Maria Teste' } });
    token = (
      await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: operacaoId, operador_id: operadorId } })
    ).json().token;

    produtoComFotoId = gerarUuidV7();
    produtoSemFotoId = gerarUuidV7();
    await prisma.produto.createMany({
      data: [
        {
          id: produtoComFotoId,
          operacao_id: operacaoId,
          nome: 'Produto do Catálogo',
          imagem_url: 'https://catalogo.exemplo.com/foto-certa.jpg',
          preco_venda_centavos: 5000
        },
        {
          id: produtoSemFotoId,
          operacao_id: operacaoId,
          nome: 'Produto Sem Foto',
          imagem_url: null,
          preco_venda_centavos: 5000
        }
      ]
    });
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await limparOperacoes(prisma, [operacaoId]);
    await prisma.$disconnect();
  });

  const postFotoWeb = (produtoId: string, url: string) =>
    app.inject({
      method: 'POST',
      url: `/api/produtos/${produtoId}/foto-web`,
      headers: { authorization: `Bearer ${token}` },
      payload: { url }
    });

  it('recusa gravar foto da web sobre foto existente (409 FOTO_CATALOGO_PRIORITARIA) e não troca a foto', async () => {
    const res = await postFotoWeb(produtoComFotoId, 'https://exemplo.com/outra-foto.jpg');
    expect(res.statusCode, res.body).toBe(409);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.json().code).toBe('FOTO_CATALOGO_PRIORITARIA');

    const produto = await prisma.produto.findUnique({ where: { id: produtoComFotoId } });
    expect(produto?.imagem_url).toBe('https://catalogo.exemplo.com/foto-certa.jpg');
  });

  it('permite gravar foto da web confirmada em produto sem foto, com auditoria', async () => {
    vi.stubGlobal(
      'fetch',
      async () => new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': '1000' } })
    );
    try {
      const res = await postFotoWeb(produtoSemFotoId, 'https://exemplo.com/foto-confirmada.jpg');
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toEqual({ id: produtoSemFotoId, imagem_url: 'https://exemplo.com/foto-confirmada.jpg' });
    } finally {
      vi.unstubAllGlobals();
    }

    const produto = await prisma.produto.findUnique({ where: { id: produtoSemFotoId } });
    expect(produto?.imagem_url).toBe('https://exemplo.com/foto-confirmada.jpg');
    const auditoria = await prisma.registroAuditoria.findFirst({
      where: { operacao_id: operacaoId, acao: 'FOTO_WEB_CONFIRMADA' }
    });
    expect(auditoria).not.toBeNull();
  });
});
