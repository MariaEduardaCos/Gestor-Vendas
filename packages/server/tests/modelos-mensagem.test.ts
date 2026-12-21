import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { limparOperacoes } from './helpers.js';
import { MODELOS_PADRAO_MENSAGEM, gerarUuidV7 } from '@consultorasync/core';

describe('Modelos de mensagem de WhatsApp', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const operacaoA = gerarUuidV7();
  const operacaoB = gerarUuidV7();
  const operadorA = gerarUuidV7();
  const operadorB = gerarUuidV7();
  let tokenA: string;
  let tokenB: string;

  const auth = (t: string) => ({ authorization: `Bearer ${t}` });
  const listar = async (token: string) => {
    const res = await app.inject({ method: 'GET', url: '/api/modelos-mensagem', headers: auth(token) });
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  };

  beforeAll(async () => {
    await prisma.operacao.createMany({
      data: [
        { id: operacaoA, nome: 'Beleza da Sônia' },
        { id: operacaoB, nome: 'Revenda da Bia' }
      ]
    });
    await prisma.operador.createMany({
      data: [
        { id: operadorA, operacao_id: operacaoA, nome: 'Sônia' },
        { id: operadorB, operacao_id: operacaoB, nome: 'Bia' }
      ]
    });
    tokenA = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: operacaoA, operador_id: operadorA } })).json().token;
    tokenB = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: operacaoB, operador_id: operadorB } })).json().token;
  });

  afterAll(async () => {
    await limparOperacoes(prisma, [operacaoA, operacaoB]);
    await prisma.$disconnect();
  });

  it('padrões nascem sem ela digitar, com o nome da revenda para {{revendedora}}', async () => {
    const { revendedora, modelos } = await listar(tokenA);
    expect(revendedora).toBe('Beleza da Sônia');
    expect(modelos).toHaveLength(MODELOS_PADRAO_MENSAGEM.length);
    expect(modelos.map((m: any) => m.chave)).toEqual(MODELOS_PADRAO_MENSAGEM.map((m) => m.chave));
    expect(modelos.every((m: any) => m.padrao && !m.editado)).toBe(true);

    // Segunda leitura não duplica os padrões.
    const deNovo = await listar(tokenA);
    expect(deNovo.modelos).toHaveLength(MODELOS_PADRAO_MENSAGEM.length);
    expect(deNovo.modelos.map((m: any) => m.id)).toEqual(modelos.map((m: any) => m.id));
  });

  it('editar um padrão salva a versão dela; restaurar volta ao original', async () => {
    const { modelos } = await listar(tokenA);
    const cobranca = modelos.find((m: any) => m.chave === 'cobranca-vencida');

    const editado = await app.inject({
      method: 'PUT',
      url: `/api/modelos-mensagem/${cobranca.id}`,
      headers: auth(tokenA),
      payload: { titulo: 'Minha cobrança', quando: 'Do meu jeito', texto: 'Oi, {{cliente}}! Lembra dos {{valor}}? Me chama para combinarmos.' }
    });
    expect(editado.statusCode, editado.body).toBe(200);
    expect(editado.json()).toMatchObject({ titulo: 'Minha cobrança', padrao: true, editado: true, categoria: 'COBRANCA_VENCIDA' });

    // A versão dela continua lá na leitura seguinte (não é sobrescrita pela semeadura).
    const depois = await listar(tokenA);
    expect(depois.modelos.find((m: any) => m.id === cobranca.id).titulo).toBe('Minha cobrança');

    const restaurado = await app.inject({
      method: 'POST',
      url: `/api/modelos-mensagem/${cobranca.id}/restaurar`,
      headers: auth(tokenA)
    });
    expect(restaurado.statusCode, restaurado.body).toBe(200);
    const original = MODELOS_PADRAO_MENSAGEM.find((m) => m.chave === 'cobranca-vencida')!;
    expect(restaurado.json()).toMatchObject({ titulo: original.titulo, texto: original.texto, editado: false });
  });

  it('modelo padrão não se exclui', async () => {
    const { modelos } = await listar(tokenA);
    const res = await app.inject({ method: 'DELETE', url: `/api/modelos-mensagem/${modelos[0].id}`, headers: auth(tokenA) });
    expect(res.statusCode).toBe(400);
    expect((await listar(tokenA)).modelos).toHaveLength(MODELOS_PADRAO_MENSAGEM.length);
  });

  it('cria, edita e exclui modelo próprio', async () => {
    const criado = await app.inject({
      method: 'POST',
      url: '/api/modelos-mensagem',
      headers: auth(tokenA),
      payload: { titulo: 'Aniversário da cliente', categoria: 'GERAL', texto: 'Oi, {{cliente}}! Parabéns pelo seu dia! Separei um mimo para você aqui na {{revendedora}}.' }
    });
    expect(criado.statusCode, criado.body).toBe(201);
    expect(criado.json()).toMatchObject({ chave: null, padrao: false, editado: false });
    const id = criado.json().id;

    const editado = await app.inject({
      method: 'PUT',
      url: `/api/modelos-mensagem/${id}`,
      headers: auth(tokenA),
      payload: { titulo: 'Aniversário', categoria: 'PRONTA_ENTREGA', texto: 'Oi, {{cliente}}! Parabéns! Tenho {{itens}} para pronta-entrega.' }
    });
    expect(editado.json()).toMatchObject({ titulo: 'Aniversário', categoria: 'PRONTA_ENTREGA' });

    // Modelo próprio não tem padrão para restaurar.
    const restaurar = await app.inject({ method: 'POST', url: `/api/modelos-mensagem/${id}/restaurar`, headers: auth(tokenA) });
    expect(restaurar.statusCode).toBe(400);

    const excluido = await app.inject({ method: 'DELETE', url: `/api/modelos-mensagem/${id}`, headers: auth(tokenA) });
    expect(excluido.statusCode).toBe(200);
    expect((await listar(tokenA)).modelos.some((m: any) => m.id === id)).toBe(false);
  });

  it('recusa variável desconhecida e texto inválido', async () => {
    const typo = await app.inject({
      method: 'POST',
      url: '/api/modelos-mensagem',
      headers: auth(tokenA),
      payload: { titulo: 'Com erro', texto: 'Oi, {{cliente}}! São {{valorr}}.' }
    });
    expect(typo.statusCode).toBe(400);
    expect(typo.json().detail).toContain('{{valorr}}');

    const curto = await app.inject({
      method: 'POST',
      url: '/api/modelos-mensagem',
      headers: auth(tokenA),
      payload: { titulo: 'X', texto: 'oi' }
    });
    expect(curto.statusCode).toBe(400);

    const categoriaRuim = await app.inject({
      method: 'POST',
      url: '/api/modelos-mensagem',
      headers: auth(tokenA),
      payload: { titulo: 'Categoria errada', categoria: 'SPAM', texto: 'Oi, {{cliente}}! Tudo bem?' }
    });
    expect(categoriaRuim.statusCode).toBe(400);
  });

  it('isolamento: modelo de outra operação não lista e responde 404', async () => {
    const criadoA = await app.inject({
      method: 'POST',
      url: '/api/modelos-mensagem',
      headers: auth(tokenA),
      payload: { titulo: 'Só da Sônia', texto: 'Oi, {{cliente}}! Mensagem só da operação A.' }
    });
    const idA = criadoA.json().id;
    const padraoA = (await listar(tokenA)).modelos[0];

    const listaB = await listar(tokenB);
    expect(listaB.revendedora).toBe('Revenda da Bia');
    expect(listaB.modelos.some((m: any) => m.id === idA)).toBe(false);
    expect(listaB.modelos.some((m: any) => m.id === padraoA.id)).toBe(false);
    // B tem os próprios padrões, com ids diferentes.
    expect(listaB.modelos).toHaveLength(MODELOS_PADRAO_MENSAGEM.length);

    for (const [method, url, payload] of [
      ['GET', `/api/modelos-mensagem/${idA}`, undefined],
      ['PUT', `/api/modelos-mensagem/${idA}`, { titulo: 'Invadido', texto: 'Oi, {{cliente}}! Texto invadido.' }],
      ['DELETE', `/api/modelos-mensagem/${idA}`, undefined],
      ['POST', `/api/modelos-mensagem/${padraoA.id}/restaurar`, undefined]
    ] as const) {
      const res = await app.inject({ method, url, headers: auth(tokenB), payload });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }

    // E o modelo da A continua intacto.
    const aindaA = await app.inject({ method: 'GET', url: `/api/modelos-mensagem/${idA}`, headers: auth(tokenA) });
    expect(aindaA.json().titulo).toBe('Só da Sônia');
  });

  it('sem sessão, não lista', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/modelos-mensagem' });
    expect(res.statusCode).toBe(401);
  });

  it('cópia completa inclui os modelos da operação', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/exportar/copia.json', headers: auth(tokenA) });
    expect(res.statusCode).toBe(200);
    const copia = res.json();
    expect(copia.dados.modelos_mensagem.length).toBeGreaterThanOrEqual(MODELOS_PADRAO_MENSAGEM.length);
    expect(copia.dados.modelos_mensagem.every((m: any) => m.operacao_id === operacaoA)).toBe(true);
  });
});
