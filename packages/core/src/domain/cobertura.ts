/**
 * Tela de cobertura (issue #9): o que vai entrar das clientes cobre o que
 * vai vencer nas marcas?
 *
 * Regras:
 * - Boleto/fatura ABERTO vencendo na janela entra no "a pagar". Boleto já
 *   vencido e não pago entra na conta POR PADRÃO (decisão registrada na
 *   issue #9) e aparece separado, no topo: escondê-lo faria a tela dizer
 *   "cobre" havendo dívida atrasada. O interruptor de simulação pode tirar
 *   os vencidos da conta, mas eles continuam listados.
 * - Fatura manual (sem linha digitável) entra igual a boleto bancário:
 *   aqui os dois são o mesmo registro, só muda ter linha ou não.
 * - A receber previsto = parcelas das contas com vencimento dentro da
 *   janela, ainda não pagas. É previsão pelo combinado, não garantia.
 * - Conta vencida sem pagar NÃO entra no previsto: vai para a lista de
 *   cobrança, separada. Conta sem data combinada também fica separada,
 *   porque não dá para prever quando entra.
 * - Caixa é o dinheiro que ela já tem em mãos. O sistema não sabe quanto
 *   do recebido ainda está com ela (pode ter gasto fora do sistema), por
 *   isso o caixa é informado por ela. Como ponto de partida editável,
 *   sugerimos recebido líquido − boletos já pagos − devoluções em
 *   dinheiro (sugerirCaixa): é SUGESTÃO identificada como tal, nunca fato,
 *   e valor informado por ela nunca é sobrescrito. Sem essa sugestão, o
 *   campo vazio valia zero e a tela dizia "faltam R$ 270" para quem já
 *   tinha recebido R$ 870 da encomenda do boleto (feedback de 21/12/2026).
 */
import { calcularCobranca, type ResumoCobranca } from './cobranca.js';
import { situacaoVencimento, type StatusBoleto } from './boleto-regras.js';

export type JanelaCobertura = 7 | 14 | 'MES';

export interface BoletoCobertura {
  id: string;
  descricao: string;
  marca_nome: string | null;
  valor_centavos: number;
  /** AAAA-MM-DD */
  vencimento: string;
  status: StatusBoleto;
  /** true quando é fatura lançada à mão (sem linha digitável). */
  manual: boolean;
}

export interface ContaCobertura {
  id: string;
  cliente_nome: string;
  cliente_telefone: string | null;
  valor_total: number;
  total_pago: number;
  /** Datas combinadas (AAAA-MM-DD); vazio = sem data combinada. */
  vencimentos: string[];
}

export interface EntradaCobertura {
  /** AAAA-MM-DD no fuso de Brasília. */
  hoje: string;
  janela: JanelaCobertura;
  caixa_centavos: number;
  /** Padrão true (decisão da issue #9). false = simulação sem os vencidos. */
  incluir_vencidos?: boolean;
  boletos: BoletoCobertura[];
  contas: ContaCobertura[];
}

export interface BoletoNaCobertura extends BoletoCobertura {
  vencido: boolean;
  dias_de_atraso: number;
  dias_para_vencer: number;
}

export interface RecebimentoPrevisto {
  conta_id: string;
  cliente_nome: string;
  vencimento: string;
  valor_centavos: number;
}

export interface ContaVencidaCobertura {
  conta_id: string;
  cliente_nome: string;
  cliente_telefone: string | null;
  valor_vencido_centavos: number;
  dias_atraso: number;
  cobranca: ResumoCobranca;
}

export interface ResultadoCobertura {
  hoje: string;
  /** Último dia da janela (AAAA-MM-DD), inclusive. */
  ate: string;
  janela: JanelaCobertura;
  caixa_centavos: number;
  /** Boletos vencidos em aberto, sempre listados (entram na conta salvo simulação). */
  boletos_vencidos: BoletoNaCobertura[];
  total_vencido_centavos: number;
  incluir_vencidos: boolean;
  /** Boletos que vencem dentro da janela (sem os já vencidos). */
  boletos_na_janela: BoletoNaCobertura[];
  /** A pagar considerado na conta: janela + vencidos (se incluídos). */
  total_a_pagar_centavos: number;
  recebimentos_previstos: RecebimentoPrevisto[];
  total_a_receber_previsto_centavos: number;
  /** Contas vencidas sem pagar: fora do previsto, para cobrar. */
  contas_vencidas: ContaVencidaCobertura[];
  total_vencido_clientes_centavos: number;
  /** Saldo de contas sem data combinada: fora do previsto. */
  total_sem_data_centavos: number;
  /** caixa + previsto − a pagar. */
  saldo_centavos: number;
  cobre: boolean;
  /** Quanto falta (se não cobre) ou sobra (se cobre), sempre >= 0. */
  falta_centavos: number;
  sobra_centavos: number;
  /** Próximo boleto a vencer dentro da janela, para o aviso antecipado. */
  proximo_boleto: BoletoNaCobertura | null;
}

const DIA_MS = 86_400_000;
const paraMs = (data: string) => Date.parse(`${data.slice(0, 10)}T00:00:00Z`);
const paraData = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Último dia da janela: hoje + (dias − 1), ou o fim do mês corrente. */
export function fimDaJanela(hoje: string, janela: JanelaCobertura): string {
  if (janela === 'MES') {
    const [ano, mes] = hoje.split('-').map(Number);
    return paraData(Date.UTC(ano, mes, 0));
  }
  return paraData(paraMs(hoje) + (janela - 1) * DIA_MS);
}

export function calcularCobertura(entrada: EntradaCobertura): ResultadoCobertura {
  const { hoje, janela } = entrada;
  const ate = fimDaJanela(hoje, janela);
  const incluirVencidos = entrada.incluir_vencidos !== false;
  const caixa = Math.max(0, Math.trunc(entrada.caixa_centavos || 0));

  const abertos: BoletoNaCobertura[] = entrada.boletos
    .filter((b) => b.status === 'ABERTO')
    .map((b) => {
      const s = situacaoVencimento(b.vencimento, hoje);
      return {
        ...b,
        vencido: s.situacao === 'VENCIDO',
        dias_de_atraso: s.situacao === 'VENCIDO' ? s.diasDeAtraso : 0,
        dias_para_vencer: s.situacao === 'EM_DIA' ? s.diasParaVencer : 0
      };
    })
    .sort((a, b) => a.vencimento.localeCompare(b.vencimento));

  const boletosVencidos = abertos.filter((b) => b.vencido);
  const boletosNaJanela = abertos.filter((b) => !b.vencido && b.vencimento.slice(0, 10) <= ate);
  const totalVencido = boletosVencidos.reduce((t, b) => t + b.valor_centavos, 0);
  const totalAPagar =
    boletosNaJanela.reduce((t, b) => t + b.valor_centavos, 0) + (incluirVencidos ? totalVencido : 0);

  const previstos: RecebimentoPrevisto[] = [];
  const contasVencidas: ContaVencidaCobertura[] = [];
  let totalSemData = 0;

  for (const conta of entrada.contas) {
    const saldo = Math.max(0, conta.valor_total - conta.total_pago);
    if (saldo === 0) continue;
    if (conta.vencimentos.length === 0) {
      totalSemData += saldo;
      continue;
    }
    const cobranca = calcularCobranca(conta, conta.vencimentos, hoje);
    for (const parcela of cobranca.parcelas) {
      const emAberto = parcela.valor_centavos - parcela.pago_centavos;
      if (emAberto <= 0) continue;
      // Parcela vencida não é recebimento previsto; parcela futura dentro
      // da janela é previsão pelo combinado.
      if (parcela.vencimento >= hoje && parcela.vencimento <= ate) {
        previstos.push({
          conta_id: conta.id,
          cliente_nome: conta.cliente_nome,
          vencimento: parcela.vencimento,
          valor_centavos: emAberto
        });
      }
    }
    if (cobranca.valor_vencido_centavos > 0) {
      contasVencidas.push({
        conta_id: conta.id,
        cliente_nome: conta.cliente_nome,
        cliente_telefone: conta.cliente_telefone,
        valor_vencido_centavos: cobranca.valor_vencido_centavos,
        dias_atraso: cobranca.dias_atraso,
        cobranca
      });
    }
  }

  previstos.sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  contasVencidas.sort((a, b) => b.dias_atraso - a.dias_atraso);

  const totalPrevisto = previstos.reduce((t, p) => t + p.valor_centavos, 0);
  const saldo = caixa + totalPrevisto - totalAPagar;

  return {
    hoje,
    ate,
    janela,
    caixa_centavos: caixa,
    boletos_vencidos: boletosVencidos,
    total_vencido_centavos: totalVencido,
    incluir_vencidos: incluirVencidos,
    boletos_na_janela: boletosNaJanela,
    total_a_pagar_centavos: totalAPagar,
    recebimentos_previstos: previstos,
    total_a_receber_previsto_centavos: totalPrevisto,
    contas_vencidas: contasVencidas,
    total_vencido_clientes_centavos: contasVencidas.reduce((t, c) => t + c.valor_vencido_centavos, 0),
    total_sem_data_centavos: totalSemData,
    saldo_centavos: saldo,
    cobre: saldo >= 0,
    falta_centavos: saldo < 0 ? -saldo : 0,
    sobra_centavos: saldo > 0 ? saldo : 0,
    proximo_boleto: boletosNaJanela[0] ?? null
  };
}

export interface EntradaSugestaoCaixa {
  /** Total recebido líquido das clientes (já descontadas as taxas de maquininha). */
  recebido_liquido_centavos: number;
  /** Total já pago às marcas em boletos/faturas (valor efetivamente pago). */
  boletos_pagos_centavos: number;
  /** Devoluções em dinheiro/Pix já feitas às clientes. */
  devolvido_centavos?: number;
}

export interface SugestaoCaixa {
  /** Valor sugerido para o campo de caixa, sempre >= 0. É sugestão, não fato. */
  valor_centavos: number;
  recebido_liquido_centavos: number;
  boletos_pagos_centavos: number;
  devolvido_centavos: number;
  /** recebido − boletos pagos − devolvido, sem piso: pode ser negativa. */
  diferenca_centavos: number;
  /** true quando a diferença deu negativa (pagou mais do que recebeu no sistema). */
  negativa: boolean;
}

/**
 * Sugestão de caixa inicial: o que entrou líquido das clientes menos o que
 * já saiu para as marcas (e devoluções). Não sabe de gastos fora do
 * sistema nem de dinheiro que entrou por fora — por isso é só ponto de
 * partida editável. Diferença negativa sugere 0, sem esconder o sinal:
 * a tela explica que, pelo registrado, ela já pagou mais do que recebeu.
 */
export function sugerirCaixa(entrada: EntradaSugestaoCaixa): SugestaoCaixa {
  const naoNegativo = (v: number | undefined) => Math.max(0, Math.trunc(v || 0));
  const recebido = naoNegativo(entrada.recebido_liquido_centavos);
  const boletosPagos = naoNegativo(entrada.boletos_pagos_centavos);
  const devolvido = naoNegativo(entrada.devolvido_centavos);
  const diferenca = recebido - boletosPagos - devolvido;
  return {
    valor_centavos: Math.max(0, diferenca),
    recebido_liquido_centavos: recebido,
    boletos_pagos_centavos: boletosPagos,
    devolvido_centavos: devolvido,
    diferenca_centavos: diferenca,
    negativa: diferenca < 0
  };
}
