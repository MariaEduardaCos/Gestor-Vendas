import {
  Produto,
  gerarUuidV7,
  planejarImportacaoCatalogo,
  chaveMarca,
  chaveProdutoCatalogo,
  chavesMarca,
  type AcaoCatalogo,
  type LinhaCatalogo
} from '@consultorasync/core';
import type { PrismaClient } from '@prisma/client';
import type { TenantPrismaClient } from '../db/tenant-prisma.js';
import { imagemSegura } from './consulta-online.js';
import { acharReferenciaExistente } from './catalogo-oficial.js';
import { sincronizarCodigosDoEspelho } from './produto-codigos.js';
import { ehCustoRealOuManual, estimarCusto, percentualEfetivoMarca } from './custo-produto.js';

/**
 * Aplicação do catálogo de uma marca na conta da revendedora (manual ou automática, issue #32).
 *
 * A mesma aplicação serve aos dois caminhos para não divergirem:
 * - manual: lista colada/arquivo ou recarga de exceção, com prévia confirmada;
 * - automática: ao criar a marca com catálogo oficial/compartilhado disponível e
 *   quando um ciclo oficial novo entra (sincronização ao abrir a tela de marcas).
 *
 * Preserva sempre: percentual ajustado pela revendedora (nunca é tocado aqui),
 * códigos aprendidos (espelho + produto_codigos) e foto já existente no produto.
 * Custo informado manualmente é mantido; estimativa acompanha o percentual da marca.
 * Percentual é estimativa: custo real de documento (NF-e/extrato) prevalece.
 */

export interface ContextoCatalogo {
  operacaoId: string;
  operadorId: string;
  operadorNome: string;
}

export interface MarcaCatalogo {
  id: string;
  nome: string;
  percentual_padrao: number | null;
  catalogo_ciclo?: string | null;
}

export interface ResumoCatalogo {
  ciclo: string;
  novos: number;
  precos_alterados: number;
  sem_mudanca: number;
  fora_do_ciclo: number;
  fora_do_ciclo_nomes: string[];
  acoes: Array<{
    tipo: AcaoCatalogo['tipo'];
    nome: string;
    variante: string | null;
    codigo_barras: string | null;
    codigo_revista: string | null;
    preco_venda_centavos: number;
    preco_anterior_centavos: number | null;
  }>;
}

interface PlanoCatalogo {
  acoes: AcaoCatalogo[];
  existentes: Awaited<ReturnType<TenantPrismaClient['produto']['findMany']>>;
  resumo: Omit<ResumoCatalogo, 'ciclo'>;
}

/** Prévia: o que a lista mudaria nos produtos da marca, sem gravar nada. */
export async function planejarCatalogoMarca(db: TenantPrismaClient, marca: MarcaCatalogo, itens: LinhaCatalogo[]): Promise<PlanoCatalogo> {
  const existentes = await db.produto.findMany({ where: { marca_id: marca.id }, include: { codigos: { select: { tipo: true, valor: true } } } });
  const acoes = planejarImportacaoCatalogo(
    existentes.map((p) => ({
      id: p.id,
      nome: p.nome,
      variante: p.variante,
      codigoBarras: p.codigo_barras,
      codigoRevista: p.codigo_revista,
      codigos: (p as { codigos: Array<{ tipo: 'EAN' | 'REVISTA' | 'SKU_MARCA' | 'INTERNO'; valor: string }> }).codigos,
      precoVendaCentavos: p.preco_venda_centavos
    })),
    itens
  );

  // Produtos da marca que vieram de um catálogo e não aparecem neste: ficam "fora do ciclo".
  const tocados = new Set(acoes.flatMap((a) => (a.tipo === 'CRIAR' ? [] : [a.produtoId])));
  const foraDoCiclo = existentes.filter((p) => p.ciclo_catalogo && !tocados.has(p.id));

  return {
    acoes,
    existentes,
    resumo: {
      novos: acoes.filter((a) => a.tipo === 'CRIAR').length,
      precos_alterados: acoes.filter((a) => a.tipo === 'ATUALIZAR_PRECO').length,
      sem_mudanca: acoes.filter((a) => a.tipo === 'SEM_MUDANCA').length,
      fora_do_ciclo: foraDoCiclo.length,
      fora_do_ciclo_nomes: foraDoCiclo.slice(0, 20).map((p) => (p.variante ? `${p.nome} — ${p.variante}` : p.nome)),
      acoes: acoes.map((a) => ({
        tipo: a.tipo,
        nome: a.linha.nome,
        variante: a.linha.variante,
        codigo_barras: a.linha.codigoBarras,
        codigo_revista: a.linha.codigoRevista ?? null,
        preco_venda_centavos: a.linha.precoVendaCentavos,
        preco_anterior_centavos: a.tipo === 'ATUALIZAR_PRECO' ? a.precoAnteriorCentavos : null
      }))
    }
  };
}

/** Aplica a lista do ciclo nos produtos da marca, numa transação, com auditoria. */
export async function aplicarCatalogoMarca(
  db: TenantPrismaClient,
  ctx: ContextoCatalogo,
  marca: MarcaCatalogo,
  ciclo: string,
  itens: LinhaCatalogo[],
  opcoes: { compartilhar?: boolean; automatico?: boolean } = {}
): Promise<ResumoCatalogo> {
  const { acoes, existentes, resumo } = await planejarCatalogoMarca(db, marca, itens);
  const porId = new Map(existentes.map((p) => [p.id, p]));
  const agora = new Date();
  const compartilhar = opcoes.compartilhar ?? false;

  await db.$transaction(async (tx) => {
    for (const acao of acoes) {
      const { linha } = acao;
      if (acao.tipo === 'CRIAR') {
        const novo = new Produto({
          operacaoId: ctx.operacaoId,
          marcaId: marca.id,
          nome: linha.nome,
          variante: linha.variante,
          codigoBarras: linha.codigoBarras,
          codigoRevista: linha.codigoRevista,
          precoVendaCentavos: linha.precoVendaCentavos,
          percentualDescontoMarca: percentualEfetivoMarca(marca)
        });
        await tx.produto.create({
          data: {
            id: novo.id,
            operacao_id: ctx.operacaoId,
            marca_id: marca.id,
            nome: novo.nome,
            variante: novo.variante,
            codigo_barras: novo.codigoBarras,
            codigo_revista: novo.codigoRevista,
            imagem_url: imagemSegura(linha.imagemUrl),
            preco_venda_centavos: novo.precoVendaCentavos,
            custo_centavos: novo.custoCentavos,
            proveniencia_custo: novo.provenienciaCusto,
            ciclo_catalogo: ciclo
          }
        });
        await sincronizarCodigosDoEspelho(tx as unknown as PrismaClient, ctx.operacaoId, { id: novo.id, codigo_barras: novo.codigoBarras, codigo_revista: novo.codigoRevista }, 'CATALOGO');
        continue;
      }

      const atual = porId.get(acao.produtoId)!;
      if (acao.tipo === 'SEM_MUDANCA') {
        // Preço igual, mas a estimativa acompanha a comissão atual da marca (issue #43);
        // custo manual continua intocado.
        const estimativa = ehCustoRealOuManual(atual.proveniencia_custo)
          ? null
          : estimarCusto(atual.preco_venda_centavos, marca);
        await tx.produto.updateMany({
          where: { id: atual.id, operacao_id: ctx.operacaoId },
          data: {
            ...(estimativa ? { custo_centavos: estimativa.custo_centavos, proveniencia_custo: estimativa.proveniencia_custo } : {}),
            ciclo_catalogo: ciclo,
            codigo_barras: atual.codigo_barras ?? linha.codigoBarras,
            codigo_revista: linha.codigoRevista ?? atual.codigo_revista,
            imagem_url: atual.imagem_url ?? imagemSegura(linha.imagemUrl)
          }
        });
        await sincronizarCodigosDoEspelho(
          tx as unknown as PrismaClient,
          ctx.operacaoId,
          { id: atual.id, codigo_barras: linha.codigoBarras ?? atual.codigo_barras, codigo_revista: linha.codigoRevista ?? atual.codigo_revista },
          'CATALOGO'
        );
        continue;
      }

      // Preço novo: custo real/manual é mantido como está; estimativa é recalculada
      // pelo percentual efetivo da marca (referência se ela ainda não tem percentual).
      const preservarCusto = ehCustoRealOuManual(atual.proveniencia_custo) && atual.custo_centavos !== null;
      const atualizado = new Produto({
        id: atual.id,
        operacaoId: ctx.operacaoId,
        marcaId: marca.id,
        nome: atual.nome,
        variante: atual.variante,
        codigoBarras: atual.codigo_barras ?? linha.codigoBarras,
        precoVendaCentavos: linha.precoVendaCentavos,
        ...(preservarCusto
          ? { custoCentavos: atual.custo_centavos, provenienciaCusto: atual.proveniencia_custo as never }
          : { percentualDescontoMarca: percentualEfetivoMarca(marca) })
      });
      await tx.produto.updateMany({
        where: { id: atual.id, operacao_id: ctx.operacaoId },
        data: {
          preco_venda_centavos: atualizado.precoVendaCentavos,
          custo_centavos: atualizado.custoCentavos,
          proveniencia_custo: atualizado.provenienciaCusto,
          codigo_barras: atualizado.codigoBarras,
          codigo_revista: linha.codigoRevista ?? atual.codigo_revista,
          imagem_url: atual.imagem_url ?? imagemSegura(linha.imagemUrl),
          ciclo_catalogo: ciclo
        }
      });
      await sincronizarCodigosDoEspelho(
        tx as unknown as PrismaClient,
        ctx.operacaoId,
        { id: atual.id, codigo_barras: linha.codigoBarras ?? atual.codigo_barras, codigo_revista: linha.codigoRevista ?? atual.codigo_revista },
        'CATALOGO'
      );
    }

    await tx.marca.updateMany({
      where: { id: marca.id, operacao_id: ctx.operacaoId },
      data: { catalogo_ciclo: ciclo, catalogo_atualizado_em: agora }
    });

    if (compartilhar) {
      await contribuirCatalogoCompartilhado(tx as unknown as PrismaClient, marca.nome, ciclo, acoes.map((a) => a.linha));
    }

    await tx.registroAuditoria.create({
      data: {
        id: gerarUuidV7(),
        operacao_id: ctx.operacaoId,
        operador_id: ctx.operadorId,
        operador_nome: ctx.operadorNome,
        acao: opcoes.automatico ? 'CATALOGO_AUTOMATICO_MARCA' : 'IMPORTAR_CATALOGO_MARCA',
        detalhes: `Catálogo ${ciclo} da marca ${marca.nome}${opcoes.automatico ? ' (carregado automaticamente)' : ''}: ${resumo.novos} novos, ${resumo.precos_alterados} preços alterados, ${resumo.sem_mudanca} sem mudança${compartilhar ? ', compartilhado' : ''}.`,
        criado_em: agora
      }
    });
  });

  return { ciclo, ...resumo };
}

/**
 * Lista de referência que vale para a marca: se houver carga oficial, só os produtos da
 * campanha oficial mais recente; senão, tudo o que as revendedoras compartilharam.
 */
export function referenciasDaCampanhaAtual<T extends { origem: string; ciclo: string; atualizado_em: Date }>(refs: T[]): { itens: T[]; oficial: boolean } {
  const oficiais = refs.filter((r) => r.origem === 'OFICIAL');
  if (oficiais.length === 0) return { itens: refs, oficial: false };
  const cicloAtual = oficiais.reduce((m, r) => (r.atualizado_em > m.atualizado_em ? r : m)).ciclo;
  return { itens: oficiais.filter((r) => r.ciclo === cicloAtual), oficial: true };
}

export interface CatalogoDisponivel {
  ciclo: string;
  oficial: boolean;
  atualizado_em: string | null;
  itens: LinhaCatalogo[];
}

/** Catálogo oficial/compartilhado já disponível no servidor para a marca, ou null se não houver. */
export async function catalogoDisponivelParaMarca(db: TenantPrismaClient, marcaNome: string): Promise<CatalogoDisponivel | null> {
  // Tabela global: sem filtro de operação, só dados de revista.
  const refs = await db.produtoReferencia.findMany({
    // Alias unificado (issue #47): marca "O.U.i" enxerga o catálogo gravado "O.U.i Paris" e vice-versa.
    where: { marca_chave: { in: chavesMarca(marcaNome) } },
    orderBy: [{ nome: 'asc' }, { variante: 'asc' }]
  });
  const { itens: lista, oficial } = referenciasDaCampanhaAtual(refs);
  if (lista.length === 0) return null;
  const maisRecente = lista.reduce<(typeof refs)[number] | null>((m, r) => (!m || r.atualizado_em > m.atualizado_em ? r : m), null);
  return {
    ciclo: maisRecente?.ciclo ?? 'Catálogo compartilhado',
    oficial,
    atualizado_em: maisRecente?.atualizado_em.toISOString() ?? null,
    itens: lista.map((r) => ({
      imagemUrl: r.imagem_url,
      codigoBarras: r.codigo_barras,
      codigoRevista: r.codigo_revista,
      nome: r.nome,
      variante: r.variante,
      precoVendaCentavos: r.preco_sugerido_centavos
    }))
  };
}

/**
 * Carrega o catálogo disponível na marca sem clique extra (issue #32).
 * Sem catálogo oficial/compartilhado, devolve null e nada é prometido.
 * Se a marca já está nesse ciclo, não reaplica (recarga é exceção manual).
 */
export async function carregarCatalogoAutomatico(
  db: TenantPrismaClient,
  ctx: ContextoCatalogo,
  marca: MarcaCatalogo,
  opcoes: { somenteOficial?: boolean } = {}
): Promise<(ResumoCatalogo & { oficial: boolean }) | null> {
  const disponivel = await catalogoDisponivelParaMarca(db, marca.nome);
  if (!disponivel) return null;
  if (opcoes.somenteOficial && !disponivel.oficial) return null;
  if (marca.catalogo_ciclo && marca.catalogo_ciclo === disponivel.ciclo) return null;
  const resumo = await aplicarCatalogoMarca(db, ctx, marca, disponivel.ciclo, disponivel.itens, { automatico: true });
  return { ...resumo, oficial: disponivel.oficial };
}

/**
 * Catálogo entra sozinho, sem botão manual (issue #42): sincroniza as marcas da
 * operação cujo ciclo carregado difere do oficial disponível. Marca existente ainda
 * sem nenhum catálogo carregado também recebe o compartilhado disponível — sem isso
 * ela ficaria sem catálogo para sempre, já que a tela não tem mais carga manual.
 * Compartilhado não substitui um catálogo já carregado (não repricing silencioso da
 * comunidade); percentual e códigos/fotos aprendidos são preservados pela aplicação.
 */
export async function sincronizarCatalogosAutomaticos(
  db: TenantPrismaClient,
  ctx: ContextoCatalogo
): Promise<Array<{ marca_id: string; marca_nome: string; ciclo: string; novos: number; precos_alterados: number }>> {
  const marcas = await db.marca.findMany({ orderBy: { nome: 'asc' } });
  const atualizadas = [];
  for (const marca of marcas) {
    const resumo = await carregarCatalogoAutomatico(db, ctx, marca, { somenteOficial: marca.catalogo_ciclo !== null });
    if (resumo) {
      atualizadas.push({
        marca_id: marca.id,
        marca_nome: marca.nome,
        ciclo: resumo.ciclo,
        novos: resumo.novos,
        precos_alterados: resumo.precos_alterados
      });
    }
  }
  return atualizadas;
}

/**
 * Grava/atualiza a referência compartilhada da marca. Nunca leva dados da operação além do catálogo.
 * Dado da carga oficial não é sobrescrito por contribuição do mesmo ciclo (só ganha o código que faltar);
 * contribuição de um ciclo diferente passa a valer, até a próxima carga oficial.
 */
export async function contribuirCatalogoCompartilhado(db: PrismaClient, marcaNome: string, ciclo: string, linhas: LinhaCatalogo[]) {
  const marcaChave = chaveMarca(marcaNome);
  for (const l of linhas) {
    const chave = chaveProdutoCatalogo(l);
    // Mesma identidade estável da carga oficial: EAN novo enriquece, não duplica.
    const existente = await acharReferenciaExistente(db, marcaChave, l);
    if (!existente) {
      await db.produtoReferencia.create({
        data: {
          id: gerarUuidV7(),
          marca_chave: marcaChave,
          marca_nome: marcaNome,
          chave,
          nome: l.nome,
          variante: l.variante,
          codigo_barras: l.codigoBarras,
          codigo_revista: l.codigoRevista ?? null,
          preco_sugerido_centavos: l.precoVendaCentavos,
          ciclo
        }
      });
      continue;
    }
    const codigosQueFaltam = {
      ...(l.codigoRevista && !existente.codigo_revista ? { codigo_revista: l.codigoRevista } : {}),
      ...(l.codigoBarras && !existente.codigo_barras ? { codigo_barras: l.codigoBarras } : {})
    };
    if (existente.origem === 'OFICIAL' && existente.ciclo === ciclo) {
      await db.produtoReferencia.update({ where: { id: existente.id }, data: { ...codigosQueFaltam, contribuicoes: { increment: 1 } } });
      continue;
    }
    await db.produtoReferencia.update({
      where: { id: existente.id },
      data: {
        nome: l.nome,
        variante: l.variante,
        ...(l.codigoRevista ? { codigo_revista: l.codigoRevista } : {}),
        ...codigosQueFaltam,
        preco_sugerido_centavos: l.precoVendaCentavos,
        ciclo,
        origem: 'COMUNIDADE',
        contribuicoes: { increment: 1 }
      }
    });
  }
}
