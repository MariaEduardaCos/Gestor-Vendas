import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PrismaClient } from '@prisma/client';
import { chaveMarca, chaveProdutoCatalogo, chavesMarca, normalizarTexto, type LinhaCatalogo } from '@consultorasync/core';
import { carregarCatalogoOficial } from './catalogo-oficial.js';

/**
 * Listas oficiais guardadas no repositório, com o nome da campanha que aparece
 * nas telas. A ordem importa: arquivos antigos primeiro, para produto que saiu
 * do ciclo novo continuar existindo como referência de ciclo anterior; o ciclo
 * novo é carregado depois e vira a campanha atual da marca.
 */
const ARQUIVOS: Array<{ arquivo: string; ciclo: string; ciclosPorMarca?: Record<string, string> }> = [
  { arquivo: 'boticario-2026-11-loja-digital.json', ciclo: 'Novembro/2026 (loja digital)' },
  { arquivo: 'natura-2026-11-site.json', ciclo: 'Novembro/2026 (site Natura)' },
  {
    arquivo: 'grupo-boticario-2026-12-29.json',
    ciclo: 'Dezembro/2026 (loja digital)',
    ciclosPorMarca: { 'O Boticário': 'Ciclo 01/2027 (revista)' }
  },
  { arquivo: 'natura-avon-2026-12-29.json', ciclo: 'Dezembro/2026 (loja oficial)' },
  { arquivo: 'outras-marcas-2026-12-29.json', ciclo: 'Dezembro/2026 (loja oficial, sem ciclo)' }
];

interface ItemArquivo extends LinhaCatalogo {
  marca: string;
}

/**
 * Carrega os catálogos oficiais do repositório: num banco novo (primeiro deploy)
 * entram todos; num banco já carregado, entra só o ciclo que a marca ainda não
 * tem, para a atualização de catálogo chegar também a quem já usa o sistema.
 * A carga oficial preserva códigos/foto aprendidos (coalesce) e nunca apaga
 * produto que saiu do ciclo — ele fica como referência do ciclo anterior.
 */
/**
 * Referências oficiais já carregadas em banco em uso que estavam na marca
 * errada (issue #41): a base da loja digital do Grupo Boticário trazia o
 * estojo Floratta (linha do O Boticário, código 90806) dentro de Quem Disse,
 * Berenice?. Corrigir só o arquivo não tira a referência de quem já carregou
 * o ciclo antigo — ela continuaria achável pela busca por código. Apaga só a
 * referência OFICIAL errada; produto já materializado na conta da revendedora
 * não é tocado. Idempotente: roda a cada subida e não acha nada depois.
 */
const REFERENCIAS_OFICIAIS_ERRADAS = [
  { marcaChave: chaveMarca('Quem Disse, Berenice?'), codigoRevista: '90806', trechoNome: 'Floratta' }
];

async function corrigirReferenciasOficiaisErradas(db: PrismaClient, log: (msg: string) => void): Promise<void> {
  for (const errada of REFERENCIAS_OFICIAIS_ERRADAS) {
    const r = await db.produtoReferencia.deleteMany({
      where: {
        marca_chave: errada.marcaChave,
        origem: 'OFICIAL',
        codigo_revista: errada.codigoRevista,
        nome: { contains: errada.trechoNome, mode: 'insensitive' }
      }
    });
    if (r.count > 0) log(`Catálogo inicial: removida referência oficial na marca errada (${errada.codigoRevista} ${errada.trechoNome})`);
  }
}

export async function carregarCatalogosIniciais(db: PrismaClient, log: (msg: string) => void): Promise<void> {
  await corrigirReferenciasOficiaisErradas(db, log);
  const pasta = process.env.CATALOGOS_DIR ||
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../analise-replica/catalogos');

  for (const { arquivo, ciclo, ciclosPorMarca } of ARQUIVOS) {
    const caminho = path.join(pasta, arquivo);
    if (!existsSync(caminho)) {
      log(`Catálogo inicial não encontrado: ${caminho}`);
      continue;
    }
    const itens: ItemArquivo[] = JSON.parse(readFileSync(caminho, 'utf-8'));
    // Agrupa pela chave canônica da marca (alias unificado, issue #47: arquivo com
    // "O.U.i Paris" e outro com "O.U.i" são a mesma carga) e descarta repetidos.
    const porMarca = new Map<string, { marca: string; linhas: Map<string, ItemArquivo> }>();
    for (const item of itens) {
      const grupo = porMarca.get(chaveMarca(item.marca)) ?? { marca: item.marca, linhas: new Map<string, ItemArquivo>() };
      grupo.linhas.set(normalizarTexto(chaveProdutoCatalogo(item)), item);
      porMarca.set(chaveMarca(item.marca), grupo);
    }
    for (const { marca, linhas } of porMarca.values()) {
      const cicloMarca = ciclosPorMarca?.[marca] ?? ciclo;
      // Ciclo já carregado para esta marca → nada a fazer (não sobrescreve
      // cargas manuais feitas depois com o mesmo nome de ciclo).
      const jaCarregado = await db.produtoReferencia.count({
        // Aceita a chave gravada com alias antigo ("o.u.i paris"): ciclo já
        // carregado não recarrega nem duplica na chave canônica (issue #47).
        where: { marca_chave: { in: chavesMarca(marca) }, origem: 'OFICIAL', ciclo: cicloMarca, posicao: { not: null } }
      });
      if (jaCarregado > 0) continue;
      // Retry com espera crescente: banco ainda subindo no primeiro deploy não
      // pode deixar a tela sem catálogo em silêncio (issue #4).
      let ultimoErro: unknown;
      for (let tentativa = 1; tentativa <= 3; tentativa++) {
        try {
          const r = await carregarCatalogoOficial(db, marca, cicloMarca, [...linhas.values()]);
          log(`Catálogo inicial: ${r.marca} · ${r.ciclo}: ${r.total} produtos`);
          ultimoErro = undefined;
          break;
        } catch (e) {
          ultimoErro = e;
          log(`Falha ao carregar catálogo inicial de ${marca} (tentativa ${tentativa}/3): ${(e as Error).message}`);
          if (tentativa < 3) await new Promise((r) => setTimeout(r, tentativa * 2000));
        }
      }
      if (ultimoErro) throw ultimoErro;
    }
  }
}
