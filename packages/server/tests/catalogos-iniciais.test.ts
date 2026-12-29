import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { carregarCatalogosIniciais } from '../src/services/catalogos-iniciais.js';
import { carregarCatalogoOficial } from '../src/services/catalogo-oficial.js';

const MARCA = 'Marca Loader Teste';
const CHAVE = 'marca loader teste';

const item = (codigoRevista: string, nome: string, precoVendaCentavos: number) => ({
  marca: MARCA,
  codigoRevista,
  codigoBarras: null,
  nome,
  variante: null,
  precoVendaCentavos,
  imagemUrl: `https://exemplo.com/${codigoRevista}.jpg`
});

describe('catálogos do repositório: ciclo novo chega a banco já carregado', () => {
  const prisma = new PrismaClient();
  const pasta = mkdtempSync(path.join(tmpdir(), 'catalogos-teste-'));
  const logs: string[] = [];
  const log = (m: string) => logs.push(m);

  beforeAll(async () => {
    await prisma.produtoReferencia.deleteMany({ where: { marca_chave: CHAVE } });
    // Ciclo antigo (arquivo de novembro) e ciclo novo (arquivo de dezembro).
    writeFileSync(path.join(pasta, 'boticario-2026-11-loja-digital.json'),
      JSON.stringify([item('11111', 'Produto Antigo', 1000), item('22222', 'Produto Que Saiu', 2000)]));
    writeFileSync(path.join(pasta, 'grupo-boticario-2026-12-29.json'),
      JSON.stringify([item('11111', 'Produto Antigo', 1500), item('33333', 'Produto Novo', 3000)]));
    process.env.CATALOGOS_DIR = pasta;
  });

  afterAll(async () => {
    delete process.env.CATALOGOS_DIR;
    rmSync(pasta, { recursive: true, force: true });
    await prisma.produtoReferencia.deleteMany({ where: { marca_chave: CHAVE } });
    await prisma.produtoReferencia.deleteMany({ where: { id: 'teste-issue41-floratta-qdb' } });
    await prisma.$disconnect();
  });

  it('carrega ciclo antigo e novo; quem saiu do ciclo continua como referência anterior', async () => {
    await carregarCatalogosIniciais(prisma, log);
    const refs = await prisma.produtoReferencia.findMany({ where: { marca_chave: CHAVE }, orderBy: { codigo_revista: 'asc' } });
    expect(refs.map((r) => [r.codigo_revista, r.ciclo, r.preco_sugerido_centavos])).toEqual([
      ['11111', 'Dezembro/2026 (loja digital)', 1500],
      ['22222', 'Novembro/2026 (loja digital)', 2000],
      ['33333', 'Dezembro/2026 (loja digital)', 3000]
    ]);
    expect(refs.every((r) => r.imagem_url)).toBe(true);
  });

  it('variantes com o mesmo EAN e códigos de revista diferentes não se fundem', async () => {
    const linha = (codigoRevista: string, nome: string) => ({
      codigoRevista, codigoBarras: '7891033000011', nome, variante: null,
      precoVendaCentavos: 5000, imagemUrl: 'https://exemplo.com/foto.jpg'
    });
    await carregarCatalogoOficial(prisma, MARCA, 'Ciclo Variantes', [
      linha('44444', 'Base Tom Claro'), linha('55555', 'Base Tom Escuro')
    ]);
    const refs = await prisma.produtoReferencia.findMany({
      where: { marca_chave: CHAVE, codigo_revista: { in: ['44444', '55555'] } }
    });
    expect(refs).toHaveLength(2);
  });

  it('issue #41: referência oficial na marca errada (Floratta na QDB) é removida na subida', async () => {
    await prisma.produtoReferencia.create({
      data: {
        id: 'teste-issue41-floratta-qdb',
        marca_chave: 'quem disse, berenice?',
        marca_nome: 'Quem Disse, Berenice?',
        chave: 'revista:90806',
        nome: 'Estj Floratta Blue Reg/26',
        codigo_revista: '90806',
        preco_sugerido_centavos: 9590,
        ciclo: 'Novembro/2026 (loja digital)',
        origem: 'OFICIAL',
        posicao: 1
      }
    });
    await carregarCatalogosIniciais(prisma, log);
    const ref = await prisma.produtoReferencia.findUnique({ where: { id: 'teste-issue41-floratta-qdb' } });
    expect(ref).toBeNull();
  });

  it('segunda subida não recarrega ciclo já carregado nem apaga EAN aprendido', async () => {
    await prisma.produtoReferencia.updateMany({
      where: { marca_chave: CHAVE, codigo_revista: '11111' },
      data: { codigo_barras: '7891033000011' }
    });
    // Arquivo muda depois de carregado: mesmo ciclo não é recarregado.
    writeFileSync(path.join(pasta, 'grupo-boticario-2026-12-29.json'),
      JSON.stringify([item('11111', 'Produto Antigo', 9999)]));
    await carregarCatalogosIniciais(prisma, log);
    const ref = await prisma.produtoReferencia.findFirstOrThrow({ where: { marca_chave: CHAVE, codigo_revista: '11111' } });
    expect(ref.preco_sugerido_centavos).toBe(1500);
    expect(ref.codigo_barras).toBe('7891033000011');
  });
});
