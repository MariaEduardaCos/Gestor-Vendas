/**
 * Ganho realizado (issue #10): quanto ela já ganhou do que já recebeu.
 *
 * - Em cada conta, a fração já paga do preço carrega a mesma fração do
 *   ganho (preço menos custo). Pagamento parcial, desconto, cancelamento
 *   e devolução recalculam sem duplicar, porque o cálculo parte sempre
 *   do estado atual da conta (valor_total, total_pago, itens ativos).
 * - Sem custo conhecido em algum item ativo, o ganho da conta fica
 *   NÃO CALCULADO — nunca inventar margem. Custo estimado pelo
 *   percentual da marca entra, mas marcado como estimativa.
 * - Preço de catálogo não comprova custo: só custo_unitario registrado
 *   no item conta, com a origem dele.
 * - Baixa de perda por validade não entra aqui: perda é separada e não
 *   vira ganho negativo escondido (encargos de boleto também não).
 */
import { statusItemCancelado, type OrigemCustoItem } from './encomenda.js';

export interface ItemGanho {
  quantidade: number;
  preco_unitario_centavos: number;
  custo_unitario_centavos: number | null;
  origem_custo: OrigemCustoItem | string;
  status_entrega: string;
}

export interface ContaGanho {
  id: string;
  cliente_nome: string;
  valor_total: number;
  total_pago: number;
  criado_em: string;
  itens: ItemGanho[];
}

export type GanhoConta =
  | {
      calculado: true;
      /** true quando algum custo veio de percentual estimado da marca. */
      estimativa: boolean;
      vendido_centavos: number;
      recebido_centavos: number;
      custo_total_centavos: number;
      /**
       * Parte do recebido que é custo da mercadoria (recebido − ganho
       * realizado): a decomposição que a tela mostra para ficar claro que
       * ganho não é o valor recebido, é o que sobra depois de pagar a marca.
       */
      custo_realizado_centavos: number;
      /** De onde veio o custo dos itens ativos (para rotular na tela). */
      origens_custo: string[];
      ganho_total_centavos: number;
      ganho_realizado_centavos: number;
      ganho_preso_centavos: number;
    }
  | {
      calculado: false;
      vendido_centavos: number;
      recebido_centavos: number;
      /** Valor de venda dos itens sem custo conhecido. */
      valor_sem_custo_centavos: number;
    };

export function calcularGanhoConta(conta: Pick<ContaGanho, 'valor_total' | 'total_pago' | 'itens'>): GanhoConta {
  const vendido = Math.max(0, conta.valor_total);
  const recebido = Math.max(0, Math.min(conta.total_pago, vendido));
  const ativos = conta.itens.filter((i) => !statusItemCancelado(i.status_entrega));

  let custoTotal = 0;
  let valorSemCusto = 0;
  let estimativa = false;
  const origens = new Set<string>();
  for (const item of ativos) {
    if (item.custo_unitario_centavos === null || item.origem_custo === 'DESCONHECIDO') {
      valorSemCusto += item.quantidade * item.preco_unitario_centavos;
    } else {
      custoTotal += item.quantidade * item.custo_unitario_centavos;
      origens.add(item.origem_custo);
      if (item.origem_custo === 'ESTIMADO_PERCENTUAL') estimativa = true;
    }
  }

  // Sem itens ativos (conta zerada/cancelada) não há ganho a calcular.
  if (ativos.length === 0 || valorSemCusto > 0) {
    return { calculado: false, vendido_centavos: vendido, recebido_centavos: recebido, valor_sem_custo_centavos: valorSemCusto };
  }

  // Desconto já está no valor_total: ganho total = preço final − custo.
  const ganhoTotal = vendido - custoTotal;
  const realizado = vendido === 0 ? 0 : Math.round((ganhoTotal * recebido) / vendido);
  return {
    calculado: true,
    estimativa,
    vendido_centavos: vendido,
    recebido_centavos: recebido,
    custo_total_centavos: custoTotal,
    custo_realizado_centavos: recebido - realizado,
    origens_custo: [...origens],
    ganho_total_centavos: ganhoTotal,
    ganho_realizado_centavos: realizado,
    ganho_preso_centavos: ganhoTotal - realizado
  };
}

export interface ResumoGanho {
  vendido_centavos: number;
  recebido_centavos: number;
  a_receber_centavos: number;
  /** Só das contas com custo conhecido/estimado. */
  ganho_realizado_centavos: number;
  ganho_preso_centavos: number;
  /** Parte do ganho realizado que veio de custo estimado (rotular na tela). */
  ganho_realizado_estimado_centavos: number;
  /**
   * Decomposição do recebido das contas calculadas: recebido_calculado =
   * custo_realizado + ganho_realizado. É o que a tela mostra ("de R$ 870
   * recebidos, ~R$ 609 é custo da mercadoria e R$ 261 é seu ganho").
   */
  recebido_calculado_centavos: number;
  custo_realizado_centavos: number;
  /** Parte do custo realizado que veio de percentual estimado da marca. */
  custo_realizado_estimado_centavos: number;
  /** Origens do custo das contas calculadas (para rotular na tela). */
  origens_custo: string[];
  contas_calculadas: number;
  contas_sem_custo: number;
  valor_sem_custo_centavos: number;
}

export function resumirGanho(contas: Array<Pick<ContaGanho, 'valor_total' | 'total_pago' | 'itens'>>): ResumoGanho {
  const resumo: ResumoGanho = {
    vendido_centavos: 0,
    recebido_centavos: 0,
    a_receber_centavos: 0,
    ganho_realizado_centavos: 0,
    ganho_preso_centavos: 0,
    ganho_realizado_estimado_centavos: 0,
    recebido_calculado_centavos: 0,
    custo_realizado_centavos: 0,
    custo_realizado_estimado_centavos: 0,
    origens_custo: [],
    contas_calculadas: 0,
    contas_sem_custo: 0,
    valor_sem_custo_centavos: 0
  };
  const origens = new Set<string>();
  for (const conta of contas) {
    const ganho = calcularGanhoConta(conta);
    resumo.vendido_centavos += ganho.vendido_centavos;
    resumo.recebido_centavos += ganho.recebido_centavos;
    resumo.a_receber_centavos += Math.max(0, ganho.vendido_centavos - ganho.recebido_centavos);
    if (ganho.calculado) {
      resumo.contas_calculadas += 1;
      resumo.ganho_realizado_centavos += ganho.ganho_realizado_centavos;
      resumo.ganho_preso_centavos += ganho.ganho_preso_centavos;
      resumo.recebido_calculado_centavos += ganho.recebido_centavos;
      resumo.custo_realizado_centavos += ganho.custo_realizado_centavos;
      for (const origem of ganho.origens_custo) origens.add(origem);
      if (ganho.estimativa) {
        resumo.ganho_realizado_estimado_centavos += ganho.ganho_realizado_centavos;
        resumo.custo_realizado_estimado_centavos += ganho.custo_realizado_centavos;
      }
    } else if (ganho.vendido_centavos > 0) {
      resumo.contas_sem_custo += 1;
      resumo.valor_sem_custo_centavos += ganho.valor_sem_custo_centavos;
    }
  }
  resumo.origens_custo = [...origens];
  return resumo;
}
