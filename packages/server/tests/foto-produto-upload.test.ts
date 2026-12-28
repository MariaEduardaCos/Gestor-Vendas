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
  let produtoId: string;
  const auth = () => ({ authorization: `Bearer ${token}` });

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
    const produto = await prisma.produto.create({
      data: {
        id: gerarUuidV7(), operacao_id: operacao, nome: 'Produto Sem Foto da Loja',
        preco_venda_centavos: 5000, imagem_url: 'https://catalogo.example/foto.jpg', imagem_origem: 'CATALOGO'
      }
    });
    produtoId = produto.id;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    await limparOperacoes(prisma, [operacao]);
    await prisma.$disconnect();
  });

  it('envia a foto, guarda origem UPLOAD e caminho isolado por operação', async () => {
    const r = await app.inject({
      method: 'POST', url: `/api/produtos/${produtoId}/foto`, headers: auth(),
      payload: { tipo: 'image/png', imagem_base64: PNG_1PX }
    });
    expect(r.statusCode).toBe(200);
    const corpo = r.json();
    expect(corpo.imagem_origem).toBe('UPLOAD');
    expect(corpo.imagem_url).toContain(`/storage/v1/object/public/fotos-produtos/${operacao}/${produtoId}/foto-`);
    expect(chamadas.some((c) => c.metodo === 'POST' && c.url.includes('/storage/v1/object/fotos-produtos/'))).toBe(true);
  });

  it('recusa arquivo que não é imagem e foto grande demais, sem quebrar o produto', async () => {
    const invalida = await app.inject({
      method: 'POST', url: `/api/produtos/${produtoId}/foto`, headers: auth(),
      payload: { tipo: 'image/png', imagem_base64: Buffer.from('não é imagem').toString('base64') }
    });
    expect(invalida.statusCode).toBe(400);
    const grande = await app.inject({
      method: 'POST', url: `/api/produtos/${produtoId}/foto`, headers: auth(),
      payload: { tipo: 'image/png', imagem_base64: Buffer.alloc(400 * 1024, 1).toString('base64') }
    });
    expect(grande.statusCode).toBe(400);
  });

  it('remover o upload apaga o arquivo e restaura a foto do catálogo', async () => {
    const r = await app.inject({ method: 'DELETE', url: `/api/produtos/${produtoId}/foto`, headers: auth() });
    expect(r.statusCode).toBe(200);
    expect(r.json().imagem_url).toBe('https://catalogo.example/foto.jpg');
    expect(r.json().imagem_origem).toBe('CATALOGO');
    expect(chamadas.some((c) => c.metodo === 'DELETE')).toBe(true);
  });

  it('sem configuração do Supabase, avisa honestamente e não quebra', async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const r = await app.inject({
      method: 'POST', url: `/api/produtos/${produtoId}/foto`, headers: auth(),
      payload: { tipo: 'image/png', imagem_base64: PNG_1PX }
    });
    expect(r.statusCode).toBe(503);
    expect(r.json().detail).toContain('não foi configurado');
  });
});
