/**
 * Validade por lote (FR-050, FR-051) — BASE PARA MODIFICAÇÃO.
 *
 * Regras combinadas com a Duda (18/12/2026):
 * - Cada entrada de mercadoria vira um LOTE, com quantidade e validade próprias.
 *   O mesmo produto pode ter lotes com datas diferentes.
 * - A revendedora digita a validade como dia/mês/ano (DD/MM/AAAA). Gravamos AAAA-MM-DD,
 *   como as outras datas do sistema.
 * - Validade é opcional. Lote sem data NÃO é tratado como "sem risco": ele aparece
 *   separado, como "sem validade", para conferir.
 * - Vencido = a partir do dia SEGUINTE à data da validade, no fuso da operação
 *   (use hojeNoFuso() de cobranca.ts para obter "hoje").
 * - Aviso com 7 dias de antecedência (configurável, FR-050).
 * - Saída do estoque pelo lote que vence primeiro (FEFO). Lote vencido não sai em venda
 *   nem entrega; só em baixa de perda.
 * - Cartão "Validades" na tela Hoje: vencidos sempre aparecem até a baixa. Os que vencem
 *   em até 7 dias aparecem até a revendedora tocar em "Já vi"; depois voltam uma única vez,
 *   no dia em que vencem.
 * - A cliente não recebe lembrete de validade. Na venda/reserva aparece um aviso quando o
 *   lote que vai sair vence em até 7 dias.
 *
 * - Lotes sem data saem por último (depois de todos os lotes com data), por ordem de entrada
 *   (decisão da Duda em 18/12/2026).
 * - Saldo que já existia antes da validade vira um lote "SALDO_ANTERIOR", sem data
 *   (veja reconciliarLotes()).
 */

export const DIAS_AVISO_VALIDADE_PADRAO = 7;

export type SituacaoValidade = 'SEM_DATA' | 'VENCIDO' | 'VENCE_EM_BREVE' | 'OK';

export interface LoteValidade {
  id: string;
  produto_id: string;
  quantidade: number;
  /** AAAA-MM-DD ou null quando a embalagem não tem validade. */
  validade: string | null;
  /** Dia da entrada do lote, AAAA-MM-DD. Desempata a ordem de saída. */
  entrada_em: string;
  /** Dia em que a revendedora tocou em "Já vi" no cartão Validades, AAAA-MM-DD. */
  visto_em?: string | null;
}

const DATA_BR = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

function isoValida(data: string): boolean {
  if (!DATA_ISO.test(data)) return false;
  const d = new Date(`${data}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === data;
}

/** "15/08/2027" → "2027-08-15". Devolve null se a data não existir (ex.: 31/02/2027). */
export function dataBrParaIso(texto: string): string | null {
  const m = DATA_BR.exec(texto.trim());
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  return isoValida(iso) ? iso : null;
}

/** "2027-08-15" → "15/08/2027" (dia/mês/ano completo, como a Duda pediu). */
export function dataIsoParaBr(iso: string): string {
  const [ano, mes, dia] = iso.split('-');
  return `${dia}/${mes}/${ano}`;
}

/** Dias de "hoje" até a validade. Negativo = já venceu. */
export function diasAteValidade(validade: string, hoje: string): number {
  const ms = Date.parse(`${validade}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

export function situacaoValidade(
  validade: string | null,
  hoje: string,
  diasAviso = DIAS_AVISO_VALIDADE_PADRAO
): SituacaoValidade {
  if (!validade) return 'SEM_DATA';
  const dias = diasAteValidade(validade, hoje);
  if (dias < 0) return 'VENCIDO';
  if (dias <= diasAviso) return 'VENCE_EM_BREVE';
  return 'OK';
}

/** Ordem de saída (FEFO): validade mais próxima primeiro; sem data por último; empate pela entrada mais antiga. */
export function ordenarLotesParaSaida<T extends LoteValidade>(lotes: T[]): T[] {
  return [...lotes].sort((a, b) => {
    if (a.validade !== b.validade) {
      if (a.validade === null) return 1;
      if (b.validade === null) return -1;
      return a.validade < b.validade ? -1 : 1;
    }
    return a.entrada_em < b.entrada_em ? -1 : a.entrada_em > b.entrada_em ? 1 : 0;
  });
}

export interface RetiradaDeLote {
  lote_id: string;
  quantidade: number;
  validade: string | null;
}

export interface PlanoDeSaida {
  retiradas: RetiradaDeLote[];
  /** Unidades pedidas que não cabem nos lotes que ainda podem ser vendidos. */
  faltam: number;
  /** Unidades presentes mas vencidas, que ficaram de fora. */
  vencidas_fora: number;
  /** Aviso para a tela de venda/reserva, ou null. */
  aviso: { validade: string; dias: number } | null;
}

/**
 * Decide de quais lotes sai uma venda/reserva/entrega: FEFO, pulando lotes vencidos.
 * O aviso usa a validade mais próxima entre os lotes escolhidos, se vencer em até `diasAviso`.
 */
export function planejarSaida(
  lotes: LoteValidade[],
  quantidade: number,
  hoje: string,
  diasAviso = DIAS_AVISO_VALIDADE_PADRAO
): PlanoDeSaida {
  if (!Number.isInteger(quantidade) || quantidade <= 0) {
    throw new Error('A quantidade da saída deve ser um número inteiro positivo.');
  }
  let restante = quantidade;
  let vencidasFora = 0;
  const retiradas: RetiradaDeLote[] = [];
  for (const lote of ordenarLotesParaSaida(lotes)) {
    if (lote.quantidade <= 0) continue;
    if (situacaoValidade(lote.validade, hoje, diasAviso) === 'VENCIDO') {
      vencidasFora += lote.quantidade;
      continue;
    }
    if (restante === 0) continue;
    const tirar = Math.min(restante, lote.quantidade);
    retiradas.push({ lote_id: lote.id, quantidade: tirar, validade: lote.validade });
    restante -= tirar;
  }
  const comData = retiradas.filter((r): r is RetiradaDeLote & { validade: string } => r.validade !== null);
  const maisProxima = comData.length ? comData[0].validade : null;
  const dias = maisProxima ? diasAteValidade(maisProxima, hoje) : null;
  return {
    retiradas,
    faltam: restante,
    vencidas_fora: vencidasFora,
    aviso: maisProxima !== null && dias !== null && dias <= diasAviso ? { validade: maisProxima, dias } : null
  };
}

export interface ItemCartaoValidades {
  lote_id: string;
  produto_id: string;
  quantidade: number;
  validade: string;
  dias: number;
  situacao: 'VENCIDO' | 'VENCE_EM_BREVE';
}

export interface CartaoValidades {
  vencidos: ItemCartaoValidades[];
  vencem_em_breve: ItemCartaoValidades[];
  /** Lotes vistos que ainda vão voltar no dia em que vencem. */
  vistos_aguardando: number;
  /** Lotes com quantidade e sem data de validade, para conferir. */
  sem_data: number;
}

/**
 * Monta o cartão "Validades" da tela Hoje. Calculado ao abrir a tela
 * (não há tarefa agendada no servidor gratuito).
 */
export function montarCartaoValidades(
  lotes: LoteValidade[],
  hoje: string,
  diasAviso = DIAS_AVISO_VALIDADE_PADRAO
): CartaoValidades {
  const cartao: CartaoValidades = { vencidos: [], vencem_em_breve: [], vistos_aguardando: 0, sem_data: 0 };
  for (const lote of ordenarLotesParaSaida(lotes)) {
    if (lote.quantidade <= 0) continue;
    const situacao = situacaoValidade(lote.validade, hoje, diasAviso);
    if (situacao === 'SEM_DATA') {
      cartao.sem_data += 1;
      continue;
    }
    if (situacao === 'OK') continue;
    const item: ItemCartaoValidades = {
      lote_id: lote.id,
      produto_id: lote.produto_id,
      quantidade: lote.quantidade,
      validade: lote.validade!,
      dias: diasAteValidade(lote.validade!, hoje),
      situacao
    };
    if (situacao === 'VENCIDO') {
      cartao.vencidos.push(item);
      continue;
    }
    const visto = Boolean(lote.visto_em);
    const venceHoje = item.dias === 0;
    // "Já vi" esconde o lote, que volta uma vez no dia em que vence
    // (a não ser que ele tenha sido visto nesse mesmo dia).
    if (!visto || (venceHoje && lote.visto_em !== hoje)) {
      cartao.vencem_em_breve.push(item);
    } else {
      cartao.vistos_aguardando += 1;
    }
  }
  return cartao;
}

/** Texto curto para a linha do cartão e para o aviso na venda. */
export function descreverValidade(validade: string, hoje: string): string {
  const dias = diasAteValidade(validade, hoje);
  const data = dataIsoParaBr(validade);
  if (dias < 0) return `venceu em ${data}`;
  if (dias === 0) return `vence hoje, ${data}`;
  if (dias === 1) return `vence amanhã, ${data}`;
  return `vence em ${data} (em ${dias} dias)`;
}

/** Id usado para o saldo que ainda não tem lote gravado (estoque de antes da validade). */
export const LOTE_SALDO_ANTERIOR = 'SALDO_ANTERIOR';

/** Unidades presentes em lotes vencidos. */
export function unidadesVencidas(
  lotes: LoteValidade[],
  hoje: string,
  diasAviso = DIAS_AVISO_VALIDADE_PADRAO
): number {
  return lotes
    .filter((l) => l.quantidade > 0 && situacaoValidade(l.validade, hoje, diasAviso) === 'VENCIDO')
    .reduce((soma, l) => soma + l.quantidade, 0);
}

export interface ReconciliacaoLotes {
  /** Unidades presentes que não estão em nenhum lote: viram um lote sem data (SALDO_ANTERIOR). */
  saldo_sem_lote: number;
  /** Lotes que perderam unidades porque o estoque saiu por outro caminho (venda, ajuste, entrega). */
  ajustes: Array<{ lote_id: string; quantidade: number }>;
  /** Lotes como ficam depois da reconciliação (inclui o lote virtual SALDO_ANTERIOR, se houver). */
  lotes: LoteValidade[];
}

/**
 * Faz a soma dos lotes bater com EstoqueItem.presentes.
 * - Se sobrar estoque sem lote, ele vira um lote sem data (não é "sem risco": aparece para conferir).
 * - Se os lotes somarem mais do que há na estante, as unidades que saíram são tiradas
 *   pela ordem de saída (FEFO), primeiro dos lotes que ainda podem ser vendidos e só depois dos vencidos.
 */
export function reconciliarLotes(
  lotes: LoteValidade[],
  presentes: number,
  hoje: string,
  produtoId?: string,
  diasAviso = DIAS_AVISO_VALIDADE_PADRAO
): ReconciliacaoLotes {
  if (!Number.isInteger(presentes) || presentes < 0) {
    throw new Error('A quantidade presente deve ser um número inteiro maior ou igual a zero.');
  }
  const copia = lotes.filter((l) => l.quantidade > 0).map((l) => ({ ...l }));
  const soma = copia.reduce((s, l) => s + l.quantidade, 0);
  const ajustes: Array<{ lote_id: string; quantidade: number }> = [];

  if (soma < presentes) {
    const saldo = presentes - soma;
    copia.push({
      id: LOTE_SALDO_ANTERIOR,
      produto_id: produtoId ?? copia[0]?.produto_id ?? '',
      quantidade: saldo,
      validade: null,
      entrada_em: '0000-00-00'
    });
    return { saldo_sem_lote: saldo, ajustes, lotes: copia };
  }

  let excesso = soma - presentes;
  const ordem = ordenarLotesParaSaida(copia);
  const vendaveis = ordem.filter((l) => situacaoValidade(l.validade, hoje, diasAviso) !== 'VENCIDO');
  const vencidos = ordem.filter((l) => situacaoValidade(l.validade, hoje, diasAviso) === 'VENCIDO');
  for (const lote of [...vendaveis, ...vencidos]) {
    if (excesso === 0) break;
    const tirar = Math.min(excesso, lote.quantidade);
    lote.quantidade -= tirar;
    excesso -= tirar;
    ajustes.push({ lote_id: lote.id, quantidade: lote.quantidade });
  }
  return { saldo_sem_lote: 0, ajustes, lotes: copia.filter((l) => l.quantidade > 0) };
}

/**
 * Quantas unidades da pronta-entrega podem sair numa venda, sem contar as vencidas (FR-051).
 * As vencidas que estão reservadas já estão fora da pronta-entrega.
 */
export function prontaEntregaVendavel(prontaEntrega: number, reservados: number, vencidas: number): number {
  const vencidasNaProntaEntrega = Math.max(0, vencidas - reservados);
  return Math.max(0, prontaEntrega - vencidasNaProntaEntrega);
}
