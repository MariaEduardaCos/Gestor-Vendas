import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient, type Prisma } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { limparOperacoes } from './helpers.js';
import { gerarUuidV7 } from '@consultorasync/core';

describe('Catálogo virtual: sugestões das marcas da conta e produto criado só ao usar', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const operacaoA = gerarUuidV7();
  const operacaoB = gerarUuidV7();
  const operadorA = gerarUuidV7();
  const operadorB = gerarUuidV7();
  let tokenA: string;
  let tokenB: string;
  let marcaPrincipalId: string;
  let marcaComunidadeId: string;

  const PRINCIPAL = { nome: 'Marca Virtual Teste', chave: 'marca virtual teste' };
  const COMUNIDADE = { nome: 'Outra Marca Virtual', chave: 'outra marca virtual' };
  const FORA = { nome: 'Marca Fora Teste', chave: 'marca fora teste' };
  const CHAVES = [PRINCIPAL.chave, COMUNIDADE.chave, FORA.chave];

  const auth = (t: string) => ({ authorization: `Bearer ${t}` });
  const sugestoes = async (token: string, query = '') =>
    app.inject({ method: 'GET', url: `/api/catalogo/sugestoes${query}`, headers: auth(token) });
  const nomes = (corpo: { itens: Array<{ nome: string }> }) => corpo.itens.map((i) => i.nome);
  const refId = async (nome: string) => (await prisma.produtoReferencia.findFirstOrThrow({ where: { nome, marca_chave: { in: CHAVES } } })).id;

  beforeAll(async () => {
    await prisma.produtoReferencia.deleteMany({ where: { marca_chave: { in: CHAVES } } });
    await prisma.operacao.createMany({ data: [{ id: operacaoA, nome: 'Operação Virtual A' }, { id: operacaoB, nome: 'Operação Virtual B' }] });
    await prisma.operador.createMany({
      data: [
        { id: operadorA, operacao_id: operacaoA, nome: 'Revendedora A' },
        { id: operadorB, operacao_id: operacaoB, nome: 'Revendedora B' }
      ]
    });
    tokenA = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: operacaoA, operador_id: operadorA } })).json().token;
    tokenB = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: operacaoB, operador_id: operadorB } })).json().token;

    marcaPrincipalId = (await app.inject({ method: 'POST', url: '/api/marcas', headers: auth(tokenA), payload: { nome: PRINCIPAL.nome } })).json().id;
    marcaComunidadeId = (await app.inject({ method: 'POST', url: '/api/marcas', headers: auth(tokenA), payload: { nome: COMUNIDADE.nome } })).json().id;

    type DadosRef = Omit<Prisma.ProdutoReferenciaCreateManyInput, 'id' | 'marca_chave' | 'marca_nome'>;
    const ref = (marca: { nome: string; chave: string }, dados: DadosRef): Prisma.ProdutoReferenciaCreateManyInput => ({
      id: gerarUuidV7(),
      marca_chave: marca.chave,
      marca_nome: marca.nome,
      ...dados
    });

    // Campanha oficial anterior: não deve aparecer
    await prisma.produtoReferencia.create({
      data: ref(PRINCIPAL, {
        chave: 'nome:produto antigo|', nome: 'Produto Antigo', preco_sugerido_centavos: 999, ciclo: 'Ciclo A',
        origem: 'OFICIAL', posicao: 1, atualizado_em: new Date('2026-01-01T00:00:00Z')
      })
    });
    // Campanha oficial atual, gravada fora da ordem da vitrine
    await prisma.produtoReferencia.createMany({
      data: [
        ref(PRINCIPAL, { chave: 'nome:sabonete verde|', nome: 'Sabonete Verde', codigo_revista: '33333', preco_sugerido_centavos: 3490, ciclo: 'Ciclo B', origem: 'OFICIAL', posicao: 3 }),
        ref(PRINCIPAL, { chave: 'cod:7891033000011', nome: 'Perfume Azul', codigo_barras: '7891033000011', codigo_revista: '11111', imagem_url: 'https://exemplo.com/azul.jpg', preco_sugerido_centavos: 14991, ciclo: 'Ciclo B', origem: 'OFICIAL', posicao: 1 }),
        ref(PRINCIPAL, { chave: 'nome:hidratante rosa|400ml', nome: 'Hidratante Rosa', variante: '400ml', codigo_revista: '22222', preco_sugerido_centavos: 5990, ciclo: 'Ciclo B', origem: 'OFICIAL', posicao: 2 }),
        // Marca sem carga oficial: vale o que as revendedoras compartilharam
        ref(COMUNIDADE, { chave: 'nome:batom coral|', nome: 'Batom Coral', preco_sugerido_centavos: 2990, ciclo: 'Ciclo X', origem: 'COMUNIDADE', posicao: null }),
        // Marca que a conta não revende
        ref(FORA, { chave: 'nome:creme fora|', nome: 'Creme Fora', codigo_revista: '44444', preco_sugerido_centavos: 4500, ciclo: 'Ciclo B', origem: 'OFICIAL', posicao: 1 })
      ]
    });
  });

  afterAll(async () => {
    await limparOperacoes(prisma, [operacaoA, operacaoB]);
    await prisma.produtoReferencia.deleteMany({ where: { marca_chave: { in: CHAVES } } });
    await prisma.$disconnect();
  });

  it('lista a campanha atual das marcas da conta, na ordem da vitrine, sem copiar nada', async () => {
    const res = await sugestoes(tokenA);
    expect(res.statusCode).toBe(200);
    const corpo = res.json();
    expect(nomes(corpo)).toEqual(['Perfume Azul', 'Hidratante Rosa', 'Sabonete Verde', 'Batom Coral']);
    expect(corpo.total).toBe(4);
    expect(corpo.marcas).toEqual(
      expect.arrayContaining([
        { id: marcaPrincipalId, nome: PRINCIPAL.nome, produtos: 3 },
        { id: marcaComunidadeId, nome: COMUNIDADE.nome, produtos: 1 }
      ])
    );
    expect(corpo.itens[0]).toMatchObject({
      marca_id: marcaPrincipalId,
      codigo_revista: '11111',
      preco_sugerido_centavos: 14991,
      imagem_url: 'https://exemplo.com/azul.jpg',
      oficial: true,
      produto_id: null
    });
    expect(await prisma.produto.count({ where: { operacao_id: operacaoA } })).toBe(0);
  });

  it('busca por palavras do nome, código da revista e código de barras em qualquer forma', async () => {
    expect(nomes((await sugestoes(tokenA, '?q=rosa')).json())).toEqual(['Hidratante Rosa']);
    expect(nomes((await sugestoes(tokenA, '?q=azul%20perfume')).json())).toEqual(['Perfume Azul']);
    expect(nomes((await sugestoes(tokenA, '?q=22222')).json())).toEqual(['Hidratante Rosa']);
    expect(nomes((await sugestoes(tokenA, '?q=07891033000011')).json())).toEqual(['Perfume Azul']);
    expect(nomes((await sugestoes(tokenA, '?q=creme')).json())).toEqual([]);
  });

  it('pagina e filtra por marca; marca de outra conta dá 404', async () => {
    const p1 = (await sugestoes(tokenA, '?limite=2')).json();
    expect(nomes(p1)).toEqual(['Perfume Azul', 'Hidratante Rosa']);
    expect(p1.tem_mais).toBe(true);
    const p2 = (await sugestoes(tokenA, '?limite=2&pagina=2')).json();
    expect(nomes(p2)).toEqual(['Sabonete Verde', 'Batom Coral']);
    expect(p2.tem_mais).toBe(false);

    expect(nomes((await sugestoes(tokenA, `?marca_id=${marcaComunidadeId}`)).json())).toEqual(['Batom Coral']);
    expect((await sugestoes(tokenB, `?marca_id=${marcaPrincipalId}`)).statusCode).toBe(404);
  });

  it('conta sem marcas não vê catálogo nenhum', async () => {
    const corpo = (await sugestoes(tokenB)).json();
    expect(corpo).toMatchObject({ itens: [], total: 0, marcas: [] });
  });

  it('usar cria o produto com foto, códigos e preço da campanha; usar de novo devolve o mesmo', async () => {
    const id = await refId('Perfume Azul');
    const primeiro = await app.inject({ method: 'POST', url: `/api/catalogo/sugestoes/${id}/usar`, headers: auth(tokenA) });
    expect(primeiro.statusCode).toBe(201);
    expect(primeiro.json()).toMatchObject({
      marca_id: marcaPrincipalId,
      marca_nome: PRINCIPAL.nome,
      nome: 'Perfume Azul',
      codigo_barras: '7891033000011',
      codigo_revista: '11111',
      imagem_url: 'https://exemplo.com/azul.jpg',
      preco_venda_centavos: 14991,
      estoque: { presentes: 0, reservados: 0, pronta_entrega: 0 }
    });

    const segundo = await app.inject({ method: 'POST', url: `/api/catalogo/sugestoes/${id}/usar`, headers: auth(tokenA) });
    expect(segundo.statusCode).toBe(200);
    expect(segundo.json().id).toBe(primeiro.json().id);
    expect(await prisma.produto.count({ where: { operacao_id: operacaoA } })).toBe(1);

    const lista = (await sugestoes(tokenA, '?q=azul')).json();
    expect(lista.itens[0].produto_id).toBe(primeiro.json().id);
  });

  it('reconhece produto que ela já tinha cadastrado à mão (mesmo código da revista)', async () => {
    const manual = (
      await app.inject({
        method: 'POST',
        url: '/api/produtos',
        headers: auth(tokenA),
        payload: { marca_id: marcaPrincipalId, nome: 'Sabonete que eu cadastrei', codigo_revista: '33333', preco_venda_centavos: 3000 }
      })
    ).json();
    const res = await app.inject({ method: 'POST', url: `/api/catalogo/sugestoes/${await refId('Sabonete Verde')}/usar`, headers: auth(tokenA) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: manual.id, preco_venda_centavos: 3000 });
  });

  it('produto de marca que a conta ainda não tem adiciona a marca', async () => {
    const res = await app.inject({ method: 'POST', url: `/api/catalogo/sugestoes/${await refId('Creme Fora')}/usar`, headers: auth(tokenA) });
    expect(res.statusCode).toBe(201);
    const marca = await prisma.marca.findFirstOrThrow({ where: { operacao_id: operacaoA, nome: FORA.nome } });
    expect(res.json().marca_id).toBe(marca.id);
  });

  it('buscar código de produto que já está na conta mostra em seus_produtos, mesmo fora da campanha atual', async () => {
    // Cenário do print da Maria: produto com cód. 77147 já no estoque dela,
    // mas fora do catálogo da campanha atual — a busca dizia "nada no catálogo".
    const manual = (
      await app.inject({
        method: 'POST',
        url: '/api/produtos',
        headers: auth(tokenA),
        payload: { marca_id: marcaPrincipalId, nome: 'Tônico Facial Probióticos Botik', codigo_revista: '77147', preco_venda_centavos: 8990 }
      })
    ).json();
    expect(manual.codigo_revista).toBe('77147');

    const corpo = (await sugestoes(tokenA, '?q=77147')).json();
    expect(corpo.itens).toEqual([]);
    expect(corpo.seus_produtos).toHaveLength(1);
    expect(corpo.seus_produtos[0]).toMatchObject({ id: manual.id, nome: 'Tônico Facial Probióticos Botik', codigo_revista: '77147' });

    // Outra conta não vê o produto dela.
    const daOutra = (await sugestoes(tokenB, '?q=77147')).json();
    expect(daOutra.seus_produtos ?? []).toEqual([]);
  });

  it('buscar código exato encontra referência de ciclo anterior, fora da campanha atual', async () => {
    await prisma.produtoReferencia.create({
      data: {
        id: gerarUuidV7(), marca_chave: PRINCIPAL.chave, marca_nome: PRINCIPAL.nome,
        chave: 'nome:produto ciclo velho|', nome: 'Produto Ciclo Velho', codigo_revista: '77148',
        preco_sugerido_centavos: 4990, ciclo: 'Ciclo A', origem: 'OFICIAL', posicao: 9,
        atualizado_em: new Date('2026-01-01T00:00:00Z')
      }
    });
    // Na vitrine (sem busca) ele não aparece; buscando o código, aparece.
    expect(nomes((await sugestoes(tokenA)).json())).not.toContain('Produto Ciclo Velho');
    expect(nomes((await sugestoes(tokenA, '?q=77148')).json())).toEqual(['Produto Ciclo Velho']);
  });

  it('criar manualmente com o código buscado guarda o código e a busca seguinte encontra', async () => {
    const criado = (
      await app.inject({
        method: 'POST',
        url: '/api/produtos',
        headers: auth(tokenA),
        payload: { marca_id: marcaPrincipalId, nome: 'Produto Manual Código', codigo_revista: '77149', preco_venda_centavos: 5990 }
      })
    ).json();
    expect(criado.codigo_revista).toBe('77149');
    expect(criado.codigos).toEqual(expect.arrayContaining([expect.objectContaining({ tipo: 'REVISTA', valor: '77149' })]));

    const corpo = (await sugestoes(tokenA, '?q=77149')).json();
    expect(corpo.seus_produtos.map((p: { id: string }) => p.id)).toEqual([criado.id]);
  });

  it('cada conta tem o seu produto; item inexistente dá 404', async () => {
    const id = await refId('Perfume Azul');
    const daA = await prisma.produto.findFirstOrThrow({ where: { operacao_id: operacaoA, codigo_revista: '11111' } });
    const res = await app.inject({ method: 'POST', url: `/api/catalogo/sugestoes/${id}/usar`, headers: auth(tokenB) });
    expect(res.statusCode).toBe(201);
    expect(res.json().id).not.toBe(daA.id);
    expect(res.json().operacao_id).toBe(operacaoB);

    const inexistente = await app.inject({ method: 'POST', url: `/api/catalogo/sugestoes/${gerarUuidV7()}/usar`, headers: auth(tokenB) });
    expect(inexistente.statusCode).toBe(404);
  });
});
