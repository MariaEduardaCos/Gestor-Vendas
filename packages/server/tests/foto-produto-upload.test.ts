import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { limparOperacoes } from './helpers.js';
import { gerarUuidV7 } from '@consultorasync/core';

// PNG 1x1 válido, fictício.
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

describe('Upload de foto própria do produto (#29, Supabase Storage custo zero)', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const operacao = gerarUuidV7();
  const chamadas: Array<{ url: string; metodo: string }> = [];
  let token: string;
  let produtoSemFotoId: string;
  let produtoCatalogoId: string;
  let produtoOrigemNulaId: string;
  let marcaId: string;
  let urlUpload = '';
  const auth = () => ({ authorization: `Bearer ${token}` });
  const enviar = (id: string) =>
    app.inject({ method: 'POST', url: `/api/produtos/${id}/foto`, headers: auth(), payload: { tipo: 'image/png', imagem_base64: PNG_1PX } });

  beforeAll(async () => {
    process.env.SUPABASE_URL = 'https://projeto-teste.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'chave-de-teste';
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      chamadas.push({ url: String(url), metodo: init?.method ?? 'GET' });
      return { ok: true, status: 200, json: async () => ({}) };
    });
    await prisma.operacao.create({ data: { id: operacao, nome: 'Op Foto' } });
    const operador = gerarUuidV7();
    await prisma.operador.create({ data: { id: operador, operacao_id: operacao, nome: 'Revendedora Foto', usuario: 'foto.teste' } });
    const { createSessionToken } = await import('../src/plugins/session.js');
    token = createSessionToken({ operacao_id: operacao, operador_id: operador, operador_nome: 'Revendedora Foto' });
    const marca = await prisma.marca.create({ data: { id: gerarUuidV7(), operacao_id: operacao, nome: 'Marca Foto Fictícia', percentual_padrao: 30 } });
    marcaId = marca.id;
    const criar = (nome: string, imagem_url: string | null, imagem_origem: string | null) =>
      prisma.produto.create({ data: { id: gerarUuidV7(), operacao_id: operacao, marca_id: marcaId, nome, preco_venda_centavos: 5000, imagem_url, imagem_origem } });
    produtoSemFotoId = (await criar('Produto Sem Foto da Loja', null, null)).id;
    produtoCatalogoId = (await criar('Produto Com Foto do Catálogo', 'https://catalogo.example/foto.jpg', 'CATALOGO')).id;
    produtoOrigemNulaId = (await criar('Produto Foto Origem Nula', 'https://online.example/foto.jpg', null)).id;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    await limparOperacoes(prisma, [operacao]);
    await prisma.$disconnect();
  });

  it('recusa upload sobre foto do catálogo (409) e sobre foto de origem nula, sem tocar no storage', async () => {
    for (const id of [produtoCatalogoId, produtoOrigemNulaId]) {
      const r = await enviar(id);
      expect(r.statusCode).toBe(409);
      expect(r.headers['content-type']).toContain('application/problem+json');
      expect(r.json().code).toBe('FOTO_CATALOGO_PRIORITARIA');
      expect(r.json().detail).toContain('já tem foto do catálogo');
    }
    expect(chamadas).toHaveLength(0);
    const catalogo = await prisma.produto.findUnique({ where: { id: produtoCatalogoId } });
    expect(catalogo).toMatchObject({ imagem_url: 'https://catalogo.example/foto.jpg', imagem_origem: 'CATALOGO' });
  });

  it('permite upload quando o produto não tem foto, com caminho isolado por operação', async () => {
    const r = await enviar(produtoSemFotoId);
    expect(r.statusCode).toBe(200);
    const corpo = r.json();
    expect(corpo.imagem_origem).toBe('UPLOAD');
    expect(corpo.imagem_url).toContain(`/storage/v1/object/public/fotos-produtos/${operacao}/${produtoSemFotoId}/foto-`);
    expect(chamadas.some((c) => c.metodo === 'POST' && c.url.includes('/storage/v1/object/fotos-produtos/'))).toBe(true);
    urlUpload = corpo.imagem_url;
  });

  it('permite substituir o próprio upload, apagando o arquivo antigo', async () => {
    const r = await enviar(produtoSemFotoId);
    expect(r.statusCode).toBe(200);
    expect(r.json().imagem_origem).toBe('UPLOAD');
    expect(r.json().imagem_url).not.toBe(urlUpload);
    expect(chamadas.some((c) => c.metodo === 'DELETE' && urlUpload.includes(c.url.split('/fotos-produtos/')[1]))).toBe(true);
    urlUpload = r.json().imagem_url;
  });

  it('recusa arquivo que não é imagem e foto grande demais, sem quebrar o produto', async () => {
    const invalida = await app.inject({
      method: 'POST', url: `/api/produtos/${produtoSemFotoId}/foto`, headers: auth(),
      payload: { tipo: 'image/png', imagem_base64: Buffer.from('não é imagem').toString('base64') }
    });
    expect(invalida.statusCode).toBe(400);
    const grande = await app.inject({
      method: 'POST', url: `/api/produtos/${produtoSemFotoId}/foto`, headers: auth(),
      payload: { tipo: 'image/png', imagem_base64: Buffer.alloc(400 * 1024, 1).toString('base64') }
    });
    expect(grande.statusCode).toBe(400);
  });

  it('atualização de ciclo sem imagem mantém o upload; com imagem, catálogo volta a exibir e preserva o upload', async () => {
    const semImagem = await app.inject({
      method: 'POST', url: `/api/marcas/${marcaId}/catalogo`, headers: auth(),
      payload: { ciclo: 'Ciclo 1/2027', itens: [{ nome: 'Produto Sem Foto da Loja', precoVendaCentavos: 5000 }] }
    });
    expect(semImagem.statusCode).toBe(200);
    let produto = await prisma.produto.findUnique({ where: { id: produtoSemFotoId } });
    expect(produto).toMatchObject({ imagem_url: urlUpload, imagem_origem: 'UPLOAD' });

    const comImagem = await app.inject({
      method: 'POST', url: `/api/marcas/${marcaId}/catalogo`, headers: auth(),
      payload: {
        ciclo: 'Ciclo 2/2027',
        itens: [
          { nome: 'Produto Sem Foto da Loja', precoVendaCentavos: 5000, imagemUrl: 'https://catalogo.example/nova.jpg' },
          { nome: 'Produto Novo do Catálogo', precoVendaCentavos: 6000, imagemUrl: 'https://catalogo.example/novo.jpg' }
        ]
      }
    });
    expect(comImagem.statusCode).toBe(200);
    produto = await prisma.produto.findUnique({ where: { id: produtoSemFotoId } });
    expect(produto).toMatchObject({
      imagem_url: 'https://catalogo.example/nova.jpg',
      imagem_origem: 'CATALOGO',
      imagem_anterior_url: urlUpload
    });
    const novo = await prisma.produto.findFirst({ where: { operacao_id: operacao, nome: 'Produto Novo do Catálogo' } });
    expect(novo).toMatchObject({ imagem_url: 'https://catalogo.example/novo.jpg', imagem_origem: 'CATALOGO' });
    expect((await enviar(produtoSemFotoId)).statusCode).toBe(409);
  });

  it('remover o upload preservado apaga o arquivo próprio e mantém a foto do catálogo', async () => {
    const antes = chamadas.length;
    const r = await app.inject({ method: 'DELETE', url: `/api/produtos/${produtoSemFotoId}/foto`, headers: auth() });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ imagem_url: 'https://catalogo.example/nova.jpg', imagem_origem: 'CATALOGO' });
    const produto = await prisma.produto.findUnique({ where: { id: produtoSemFotoId } });
    expect(produto?.imagem_anterior_url).toBeNull();
    expect(chamadas.slice(antes).some((c) => c.metodo === 'DELETE' && urlUpload.includes(c.url.split('/fotos-produtos/')[1]))).toBe(true);
  });

  it('sem configuração do Supabase, avisa honestamente e não quebra', async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const r = await enviar(produtoSemFotoId);
    expect(r.statusCode).toBe(503);
    expect(r.json().detail).toContain('não foi configurado');
  });
});
