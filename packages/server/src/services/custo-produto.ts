import { Produto } from '@consultorasync/core';

/**
 * Regra única do custo estimado (ordem da Maria, 29/12/2026): qualquer
 * produto adicionado — manual, catálogo, encomenda/reserva, estoque ou
 * documento sem custo real — nasce/é usado com custo estimado =
 * preço x (1 - percentual da marca), identificado como estimativa.
 * Custo real de documento e custo manual nunca são sobrescritos por
 * estimativa. Sem marca, percentual ou preço: custo desconhecido com
 * aviso honesto, nunca zero silencioso nem percentual genérico inventado.
 */

export interface MarcaParaCusto {
  nome?: string | null;
  percentual_padrao?: number | null;
}

/** Percentual da conta; marca conhecida ainda sem percentual usa o de referência dela. */
export function percentualEfetivoMarca(marca: MarcaParaCusto | null | undefined): number | null {
  if (!marca) return null;
  // Nesta branch (pilha de importação) o percentual de referência por marca
  // ainda não existe no core — ele entra no merge com o PR #34, cuja versão
  // deste arquivo soma percentualSugeridoMarca aqui. Até lá, só o percentual
  // gravado na conta; sem ele, aviso honesto em vez de genérico inventado.
  return marca.percentual_padrao ?? null;
}

/** Proveniências que são custo de verdade (documento/tabela/manual): estimativa não toca. */
export function ehCustoRealOuManual(proveniencia: string | null | undefined): boolean {
  return proveniencia === 'INFORMADO_MANUAL' || proveniencia === 'INFORMADO' || proveniencia === 'TABELA_ORIGINAL';
}

export interface CustoEstimado {
  custo_centavos: number;
  proveniencia_custo: 'ESTIMADO_PERCENTUAL';
  percentual: number;
}

/** Estimativa sobre o preço, ou null quando falta preço ou percentual (sem inventar). */
export function estimarCusto(
  precoCentavos: number | null | undefined,
  marca: MarcaParaCusto | null | undefined
): CustoEstimado | null {
  const percentual = percentualEfetivoMarca(marca);
  if (!precoCentavos || precoCentavos <= 0 || percentual === null) return null;
  const { custoCentavos, provenienciaCusto } = Produto.calcularCusto(precoCentavos, {
    percentualDescontoMarca: percentual
  });
  if (custoCentavos === null) return null;
  return { custo_centavos: custoCentavos, proveniencia_custo: provenienciaCusto as 'ESTIMADO_PERCENTUAL', percentual };
}

/** Por que não deu para estimar, em linguagem da tela (nunca zero silencioso). */
export function avisoSemCusto(opcoes: {
  marca?: MarcaParaCusto | null;
  precoCentavos?: number | null;
}): string {
  if (!opcoes.precoCentavos || opcoes.precoCentavos <= 0) {
    return 'Custo desconhecido: sem preço de venda não dá para estimar o custo pelo percentual da marca. Informe o preço ou o custo.';
  }
  if (!opcoes.marca) {
    return 'Custo desconhecido: produto sem marca, então não há percentual para estimar o custo. Escolha a marca ou informe o custo.';
  }
  return `Custo desconhecido: a marca ${opcoes.marca.nome ?? ''} está sem percentual definido, então não dá para estimar o custo. Defina o percentual da marca ou informe o custo.`;
}

/** Campos de custo que as telas recebem junto do produto. */
export function infoCustoProduto(
  produto: { custo_centavos: number | null; proveniencia_custo: string; preco_venda_centavos: number },
  marca: MarcaParaCusto | null | undefined
) {
  const percentual = percentualEfetivoMarca(marca);
  return {
    marca_percentual_padrao: percentual,
    custo_estimado_percentual: produto.proveniencia_custo === 'ESTIMADO_PERCENTUAL' ? percentual : null,
    aviso_custo:
      produto.custo_centavos === null
        ? avisoSemCusto({ marca: marca ?? null, precoCentavos: produto.preco_venda_centavos })
        : null
  };
}
