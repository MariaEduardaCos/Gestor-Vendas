import type { PrismaClient } from '@prisma/client';
import { chaveMarca, gerarUuidV7, nomeCanonicoMarca, percentualSugeridoMarca } from '@consultorasync/core';

export interface MarcaInicialDisponivel {
  marca: string;
  /** Produtos da campanha oficial atual (o catálogo que ela verá pronto). */
  produtos: number;
}

/** Marcas com catálogo oficial, que podem ser escolhidas no cadastro (as com mais produtos primeiro). */
export async function marcasIniciaisDisponiveis(db: PrismaClient): Promise<MarcaInicialDisponivel[]> {
  const grupos = await db.produtoReferencia.groupBy({
    by: ['marca_chave', 'ciclo'],
    where: { origem: 'OFICIAL' },
    _count: { _all: true },
    _max: { atualizado_em: true, marca_nome: true }
  });
  // Por marca (chave canônica, alias unificado — issue #47), vale a campanha
  // oficial carregada por último; mesmo ciclo gravado nas duas chaves soma.
  const atual = new Map<string, (typeof grupos)[number]>();
  for (const g of grupos) {
    const chave = chaveMarca(g.marca_chave);
    const anterior = atual.get(chave);
    if (!anterior || (g._max.atualizado_em?.getTime() ?? 0) > (anterior._max.atualizado_em?.getTime() ?? 0)) {
      atual.set(chave, anterior && anterior.ciclo === g.ciclo
        ? { ...g, _count: { _all: anterior._count._all + g._count._all } }
        : g);
    } else if (anterior.ciclo === g.ciclo) {
      atual.set(chave, { ...anterior, _count: { _all: anterior._count._all + g._count._all } });
    }
  }
  return [...atual.values()]
    .map((g) => ({ marca: g._max.marca_nome ?? g.marca_chave, produtos: g._count._all }))
    .sort((a, b) => b.produtos - a.produtos || a.marca.localeCompare(b.marca, 'pt-BR'));
}

/**
 * Cadastra na conta nova as marcas escolhidas que têm catálogo oficial. Nenhum produto é
 * copiado: o catálogo da campanha aparece como sugestão (catálogo virtual) e o produto só
 * entra na conta quando ela o usa. O percentual entra com o de referência inicial da marca
 * (issue #32), editável depois na tela de marcas. Devolve os nomes das marcas criadas.
 */
export async function criarMarcasIniciais(db: PrismaClient, operacaoId: string, marcasEscolhidas: string[]): Promise<string[]> {
  // Escolha "O.U.i" casa com o catálogo gravado "O.U.i Paris" (issue #47) e a
  // marca nasce com o nome canônico e o percentual de referência dela.
  const disponiveis = new Map((await marcasIniciaisDisponiveis(db)).map((m) => [chaveMarca(m.marca), m.marca]));
  const nomes = [...new Set(marcasEscolhidas.map((m) => chaveMarca(m)))]
    .map((chave) => disponiveis.get(chave))
    .filter((nome): nome is string => !!nome)
    .map((nome) => nomeCanonicoMarca(nome));
  if (nomes.length > 0) {
    await db.marca.createMany({
      data: nomes.map((nome) => ({ id: gerarUuidV7(), operacao_id: operacaoId, nome, percentual_padrao: percentualSugeridoMarca(nome) }))
    });
  }
  return nomes;
}
