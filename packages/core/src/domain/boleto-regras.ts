/**
 * Regras de negócio dos boletos que as marcas emitem para a revendedora.
 * Documento de referência: "Regras dos boletos das marcas no ConsultoraSync" (18/12/2026).
 *
 * - Estados: ABERTO, PAGO, CANCELADO e SUBSTITUIDO. Só ABERTO e PAGO entram nos totais.
 * - Vencido: aberto depois do primeiro dia útil a partir do vencimento (sábado e domingo
 *   passam para segunda; feriados ficam de fora).
 * - Repetido: mesma linha digitável é bloqueio; mesma marca, valor e vencimento sem linha é aviso.
 * - Pagamento: sempre do boleto inteiro. A diferença entre o pago e o valor do boleto tem motivo;
 *   juros e multa viram encargo, que não reduz o ganho das vendas.
 * - Cobertura do pedido: estimativa do que as clientes já pagaram dos itens daquele pedido.
 */
import { lerCodigoBoleto } from './boleto.js';

export type StatusBoleto = 'ABERTO' | 'PAGO' | 'CANCELADO' | 'SUBSTITUIDO';

export const STATUS_NOS_TOTAIS: readonly StatusBoleto[] = ['ABERTO', 'PAGO'];

export function entraNosTotais(status: StatusBoleto): boolean {
  return STATUS_NOS_TOTAIS.includes(status);
}

// ---------------------------------------------------------------------------
// Transições de estado
// ---------------------------------------------------------------------------

export type AcaoBoleto = 'PAGAR' | 'REABRIR' | 'CANCELAR' | 'SUBSTITUIR' | 'EDITAR' | 'EXCLUIR';

const PERMITIDAS: Record<StatusBoleto, readonly AcaoBoleto[]> = {
  ABERTO: ['PAGAR', 'CANCELAR', 'SUBSTITUIR', 'EDITAR', 'EXCLUIR'],
  PAGO: ['REABRIR'],
  CANCELADO: [],
  SUBSTITUIDO: []
};

const MOTIVO_BLOQUEIO: Record<StatusBoleto, string> = {
  ABERTO: '',
  PAGO: 'Este boleto já está pago. Para mudar alguma coisa, reabra com uma justificativa.',
  CANCELADO: 'Este boleto foi cancelado e fica só no histórico.',
  SUBSTITUIDO: 'Este boleto foi substituído e fica só no histórico. Use o boleto novo.'
};

export type ResultadoRegra = { ok: true } | { ok: false; motivo: string };

/** Diz se a ação pode ser feita no boleto neste estado. Marcar pago um boleto já pago é tratado pela rota (não muda nada). */
export function podeExecutar(status: StatusBoleto, acao: AcaoBoleto): ResultadoRegra {
  return PERMITIDAS[status].includes(acao) ? { ok: true } : { ok: false, motivo: MOTIVO_BLOQUEIO[status] };
}

/** Reabrir, cancelar e substituir pedem um motivo de pelo menos 5 letras. */
export function validarMotivo(motivo: string | null | undefined): ResultadoRegra {
  const texto = (motivo ?? '').trim();
  return texto.length >= 5 && texto.length <= 300
    ? { ok: true }
    : { ok: false, motivo: 'Escreva o motivo em poucas palavras (de 5 a 300 letras).' };
}

// ---------------------------------------------------------------------------
// Vencimento
// ---------------------------------------------------------------------------

export type SituacaoVencimento =
  | { situacao: 'EM_DIA'; diasParaVencer: number }
  | { situacao: 'VENCE_HOJE' }
  | { situacao: 'VENCIDO'; diasDeAtraso: number };

const DIA_MS = 24 * 60 * 60 * 1000;
const paraMs = (data: string) => Date.parse(`${data.slice(0, 10)}T00:00:00Z`);
const paraData = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Último dia em que o banco aceita o boleto sem encargos: o próprio vencimento ou a segunda seguinte. */
export function ultimoDiaSemEncargos(vencimento: string): string {
  const ms = paraMs(vencimento);
  const diaSemana = new Date(ms).getUTCDay(); // 0 domingo, 6 sábado
  if (diaSemana === 6) return paraData(ms + 2 * DIA_MS);
  if (diaSemana === 0) return paraData(ms + DIA_MS);
  return paraData(ms);
}

/**
 * Situação de um boleto aberto em relação a hoje (AAAA-MM-DD no fuso de Brasília).
 * Boleto pago, cancelado ou substituído não tem situação de vencimento: a tela não deve chamar.
 */
export function situacaoVencimento(vencimento: string, hoje: string): SituacaoVencimento {
  const limite = paraMs(ultimoDiaSemEncargos(vencimento));
  const agora = paraMs(hoje);
  if (agora === limite) return { situacao: 'VENCE_HOJE' };
  if (agora < limite) return { situacao: 'EM_DIA', diasParaVencer: Math.round((limite - agora) / DIA_MS) };
  return { situacao: 'VENCIDO', diasDeAtraso: Math.round((agora - limite) / DIA_MS) };
}

// ---------------------------------------------------------------------------
// Boleto repetido
// ---------------------------------------------------------------------------

export interface BoletoComparavel {
  id: string;
  status: StatusBoleto;
  linha_digitavel: string | null;
  marca_id: string | null;
  valor_centavos: number;
  /** AAAA-MM-DD */
  vencimento: string;
}

export type ResultadoRepetido =
  | { tipo: 'NENHUM' }
  /** Mesma linha digitável: o app recusa e mostra o boleto que já existe. */
  | { tipo: 'MESMA_LINHA'; existenteId: string }
  /** Sem linha, mesma marca, valor e vencimento: o app avisa e deixa salvar se ela confirmar. */
  | { tipo: 'PARECIDO'; existenteId: string };

const soNumeros = (linha: string | null | undefined) => (linha ?? '').replace(/\D/g, '');

/** Procura um boleto igual entre os já lançados. Cancelados e substituídos não contam. */
export function procurarRepetido(novo: Omit<BoletoComparavel, 'id' | 'status'>, existentes: BoletoComparavel[]): ResultadoRepetido {
  const ativos = existentes.filter((b) => entraNosTotais(b.status));
  const linha = soNumeros(novo.linha_digitavel);
  if (linha) {
    const igual = ativos.find((b) => soNumeros(b.linha_digitavel) === linha);
    if (igual) return { tipo: 'MESMA_LINHA', existenteId: igual.id };
  }
  const parecido = ativos.find(
    (b) =>
      (!linha || !soNumeros(b.linha_digitavel)) &&
      b.marca_id === novo.marca_id &&
      b.valor_centavos === novo.valor_centavos &&
      b.vencimento.slice(0, 10) === novo.vencimento.slice(0, 10)
  );
  return parecido ? { tipo: 'PARECIDO', existenteId: parecido.id } : { tipo: 'NENHUM' };
}

// ---------------------------------------------------------------------------
// Pagamento
// ---------------------------------------------------------------------------

export type MotivoDiferenca = 'JUROS_MULTA' | 'DESCONTO' | 'OUTRO';

export interface PagamentoBoleto {
  valor_pago_centavos: number;
  /** Juros e multa pagos além do valor do boleto. Não reduz o ganho das vendas. */
  encargos_centavos: number;
  /** Desconto dado pela marca (valor pago menor). */
  desconto_centavos: number;
  motivo_diferenca: MotivoDiferenca | null;
}

/**
 * Confere o pagamento do boleto inteiro. Sem diferença, não pede motivo.
 * Valor pago maior pede JUROS_MULTA ou OUTRO; menor pede DESCONTO ou OUTRO.
 */
export function registrarPagamento(
  valorBoletoCentavos: number,
  valorPagoCentavos: number | null | undefined,
  motivo: MotivoDiferenca | null | undefined
): { ok: true; pagamento: PagamentoBoleto } | { ok: false; motivo: string } {
  const pago = valorPagoCentavos ?? valorBoletoCentavos;
  if (!Number.isInteger(pago) || pago <= 0) return { ok: false, motivo: 'Informe o valor que você pagou.' };
  const diferenca = pago - valorBoletoCentavos;
  if (diferenca === 0) {
    return { ok: true, pagamento: { valor_pago_centavos: pago, encargos_centavos: 0, desconto_centavos: 0, motivo_diferenca: null } };
  }
  if (diferenca > 0 && motivo !== 'JUROS_MULTA' && motivo !== 'OUTRO') {
    return { ok: false, motivo: 'Você pagou mais que o boleto. Diga se foi por juros e multa ou outro motivo.' };
  }
  if (diferenca < 0 && motivo !== 'DESCONTO' && motivo !== 'OUTRO') {
    return {
      ok: false,
      motivo: 'Você pagou menos que o boleto. Se a marca dividiu a dívida, use "Substituir" e lance os boletos novos.'
    };
  }
  return {
    ok: true,
    pagamento: {
      valor_pago_centavos: pago,
      encargos_centavos: diferenca > 0 && motivo === 'JUROS_MULTA' ? diferenca : 0,
      desconto_centavos: diferenca < 0 && motivo === 'DESCONTO' ? -diferenca : 0,
      motivo_diferenca: motivo ?? null
    }
  };
}

/** A data do pagamento pode ser anterior a hoje, mas não futura. */
export function validarDataPagamento(data: string | null | undefined, hoje: string): { ok: true; data: string } | { ok: false; motivo: string } {
  const valor = (data ?? hoje).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor) || Number.isNaN(paraMs(valor))) return { ok: false, motivo: 'Informe a data do pagamento.' };
  if (valor > hoje) return { ok: false, motivo: 'A data do pagamento não pode ser depois de hoje.' };
  return { ok: true, data: valor };
}

// ---------------------------------------------------------------------------
// Substituição (segunda via ou renegociação)
// ---------------------------------------------------------------------------

export type MotivoSubstituicao = 'SEGUNDA_VIA' | 'RENEGOCIACAO';

export interface NovoBoletoSubstituto {
  valor_centavos: number;
  vencimento: string;
}

/** Segunda via tem exatamente um boleto novo; renegociação tem um ou mais (até 12). */
export function validarSubstituicao(motivo: MotivoSubstituicao, novos: NovoBoletoSubstituto[]): ResultadoRegra {
  if (novos.length === 0) return { ok: false, motivo: 'Lance pelo menos um boleto novo.' };
  if (motivo === 'SEGUNDA_VIA' && novos.length !== 1) return { ok: false, motivo: 'A segunda via substitui o boleto por um único boleto novo.' };
  if (novos.length > 12) return { ok: false, motivo: 'Lance no máximo 12 boletos novos.' };
  if (novos.some((n) => !Number.isInteger(n.valor_centavos) || n.valor_centavos <= 0)) return { ok: false, motivo: 'Informe o valor de cada boleto novo.' };
  if (novos.some((n) => !/^\d{4}-\d{2}-\d{2}/.test(n.vencimento))) return { ok: false, motivo: 'Informe o vencimento de cada boleto novo.' };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Leitura do PDF do boleto
// ---------------------------------------------------------------------------

/**
 * Acha a linha digitável no texto tirado de um PDF de boleto. Junta números separados por
 * pontos e espaços e devolve a primeira sequência que passa na conferência dos dígitos.
 * O texto vem do PDF no navegador (por exemplo com pdfjs-dist); PDF escaneado como imagem não tem texto.
 */
export function acharLinhaNoTexto(texto: string, hoje: string): string | null {
  const candidatos = texto.match(/\d[\d.\s-]{42,70}\d/g) ?? [];
  for (const trecho of candidatos) {
    const numeros = trecho.replace(/\D/g, '');
    // Um trecho pode juntar a linha com outros números; tenta cada janela de 47 e 48.
    // O código de barras (44) não entra: sem os dígitos de cada campo, uma janela qualquer
    // passa na conferência por acaso cerca de 1 vez em 10.
    for (const tamanho of [47, 48]) {
      for (let i = 0; i + tamanho <= numeros.length; i++) {
        const lido = lerCodigoBoleto(numeros.slice(i, i + tamanho), hoje);
        if (lido.ok) return lido.boleto.linhaDigitavel;
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Cobertura do pedido (estimativa)
// ---------------------------------------------------------------------------

export interface ItemDoPedidoNaConta {
  conta_id: string;
  /** Valor de venda dos itens deste pedido que estão na conta (preço × quantidade, sem os que faltaram). */
  valor_centavos: number;
}

export interface ContaResumo {
  id: string;
  valor_total: number;
  total_pago: number;
}

/**
 * Estimativa de quanto as clientes já pagaram dos itens deste pedido. Cada conta entra na
 * proporção dos itens do pedido dentro dela, então uma conta com itens de dois pedidos entra
 * nas duas coberturas, cada uma pela sua parte, sem contar o mesmo valor duas vezes.
 * Nada é atribuído de fato ao boleto: é só para mostrar, sempre rotulado como estimativa.
 */
export function estimarCobertura(itens: ItemDoPedidoNaConta[], contas: ContaResumo[]): { vendido_centavos: number; recebido_estimado_centavos: number } {
  const porConta = new Map<string, number>();
  for (const item of itens) porConta.set(item.conta_id, (porConta.get(item.conta_id) ?? 0) + item.valor_centavos);
  let vendido = 0;
  let recebido = 0;
  for (const [contaId, valorPedido] of porConta) {
    const conta = contas.find((c) => c.id === contaId);
    vendido += valorPedido;
    if (!conta || conta.valor_total <= 0) continue;
    const proporcional = Math.floor((Math.min(conta.total_pago, conta.valor_total) * valorPedido) / conta.valor_total);
    recebido += Math.min(proporcional, valorPedido);
  }
  return { vendido_centavos: vendido, recebido_estimado_centavos: recebido };
}
