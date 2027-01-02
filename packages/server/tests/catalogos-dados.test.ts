import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Issue #41: a loja digital do Grupo Boticário é única e a coleta misturou
 * marcas — Floratta (O Boticário) caiu em Quem Disse, Berenice? com ciclo no
 * nome ("Estj Floratta Blue Reg/26", código 90806) e produto da QDB caiu no
 * O Boticário. Estes testes leem os arquivos de catálogo do repositório (sem
 * banco) e falham se produto de uma marca cair em outra ou se o nome voltar
 * com sufixo de ciclo/abreviação interna.
 */

interface Item {
  marca: string;
  codigoRevista: string | null;
  nome: string;
  precoVendaCentavos: number;
  imagemUrl: string | null;
}

const pasta = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../analise-replica/catalogos');
const ler = (arquivo: string): Item[] => JSON.parse(readFileSync(path.join(pasta, arquivo), 'utf-8'));

const NOVOS = ['grupo-boticario-2026-12-29.json', 'natura-avon-2026-12-29.json', 'outras-marcas-2026-12-29.json'];
const TODOS = [...NOVOS, 'boticario-2026-11-loja-digital.json', 'natura-2026-11-site.json'];

// Prefixo da URL da foto na CDN do grupo = marca dona (B/E/Q/Z).
const PREFIXO_MARCA: Record<string, string> = {
  B: 'O Boticário',
  E: 'Eudora',
  Q: 'Quem Disse, Berenice?',
  Z: 'O.U.i Paris'
};

describe('issue #41: catálogos do repositório sem marca errada nem ciclo no nome', () => {
  it('nenhum código de revista repetido entre marcas diferentes (arquivos novos)', () => {
    const porCodigo = new Map<string, Set<string>>();
    for (const arquivo of NOVOS) {
      for (const item of ler(arquivo)) {
        if (!item.codigoRevista) continue;
        const marcas = porCodigo.get(item.codigoRevista) ?? new Set<string>();
        marcas.add(item.marca);
        porCodigo.set(item.codigoRevista, marcas);
      }
    }
    const repetidos = [...porCodigo.entries()].filter(([, marcas]) => marcas.size > 1);
    expect(repetidos).toEqual([]);
  });

  it('foto do grupo confirma a marca: prefixo B/E/Q/Z é a marca dona', () => {
    const errados: string[] = [];
    for (const arquivo of TODOS) {
      for (const item of ler(arquivo)) {
        const m = /\/products?\/([BEQZ])\d{5}\//.exec(item.imagemUrl ?? '');
        if (!m) continue;
        const dona = PREFIXO_MARCA[m[1]];
        // Arquivo antigo grava "Quem disse, Berenice?" com d minúsculo.
        if (item.marca.toLowerCase() !== dona.toLowerCase()) {
          errados.push(`${arquivo}: ${item.codigoRevista} ${item.nome} em ${item.marca}, foto de ${dona}`);
        }
      }
    }
    expect(errados).toEqual([]);
  });

  it('linha conhecida fica na marca dona (Floratta ≠ QDB; QDB/Instamatte/Berê ≠ O Boticário)', () => {
    const errados: string[] = [];
    for (const arquivo of TODOS) {
      for (const item of ler(arquivo)) {
        if (/floratta/i.test(item.nome) && item.marca !== 'O Boticário') {
          errados.push(`${arquivo}: ${item.codigoRevista} ${item.nome} em ${item.marca}`);
        }
        if (/quem disse|\bqdb\b|instamatte|\bberê\b/i.test(item.nome) && item.marca === 'O Boticário') {
          errados.push(`${arquivo}: ${item.codigoRevista} ${item.nome} em ${item.marca}`);
        }
      }
    }
    expect(errados).toEqual([]);
  });

  it('nome sem sufixo de ciclo/campanha, sem preço dentro do nome e sem abreviação interna', () => {
    const errados: string[] = [];
    for (const arquivo of TODOS) {
      for (const item of ler(arquivo)) {
        if (/\s(reg|nat|cp|ciclo|rev)\/\d{2,4}$/i.test(item.nome)) errados.push(`${arquivo}: ${item.nome}`);
        if (/De R\$ [\d.,]+ Por R\$/i.test(item.nome)) errados.push(`${arquivo}: ${item.nome}`);
        if (/^(Comb|Ombo|Estj|Cj Flac)\b/i.test(item.nome)) errados.push(`${arquivo}: ${item.nome}`);
      }
    }
    expect(errados).toEqual([]);
  });

  it('arquivos novos: todo produto com foto e preço positivo (regra da Maria)', () => {
    const errados: string[] = [];
    for (const arquivo of NOVOS) {
      for (const item of ler(arquivo)) {
        if (!item.imagemUrl) errados.push(`${arquivo}: sem foto ${item.marca} ${item.codigoRevista} ${item.nome}`);
        if (!(item.precoVendaCentavos > 0)) errados.push(`${arquivo}: sem preço ${item.marca} ${item.codigoRevista} ${item.nome}`);
      }
    }
    expect(errados).toEqual([]);
  });

  it('regressão do print: 90806 Floratta só no O Boticário, com nome limpo', () => {
    const itens = NOVOS.flatMap(ler).filter((i) => i.codigoRevista === '90806');
    expect(itens).toHaveLength(1);
    expect(itens[0].marca).toBe('O Boticário');
    expect(itens[0].nome).toBe('Kit Presente Floratta Blue');
  });
});
