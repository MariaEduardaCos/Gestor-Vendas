/**
 * Recibo de pagamento da cliente (pedido de 21/12/2026).
 *
 * Recibo simples da revendedora: comprova que a cliente pagou (tudo ou parte)
 * de uma conta. NÃO é nota fiscal e não carrega dado fiscal nenhum — a operação
 * só tem nome cadastrado, então é só o nome que aparece.
 *
 * Regras:
 * - Valores vêm dos snapshots da conta (preço unitário gravado no item na venda),
 *   nunca do preço atual do produto.
 * - Item cancelado não entra. Item aguardando a marca entra marcado, porque faz
 *   parte do total da conta.
 * - A conta não tem campo de desconto: desconto é a diferença entre a soma dos
 *   itens ativos e o valor_total da conta (quando o total é menor). Se o total
 *   for maior que a soma, a diferença aparece como acréscimo, sem inventar motivo.
 * - Recibo de um pagamento específico mostra o saldo como ficou LOGO APÓS aquele
 *   pagamento (soma dos pagamentos confirmados até ele, na ordem em que foram
 *   registrados). Reimprimir depois de outro pagamento não muda o recibo antigo.
 *   Pagamento estornado não gera recibo.
 * - Recibo da conta inteira soma todos os pagamentos confirmados até agora.
 * - O número do recibo é derivado do id do pagamento (ou da conta): estável na
 *   reimpressão, sem prometer validade fiscal nem sequência oficial.
 */

export interface ItemReciboEntrada {
  nome: string;
  variante?: string | null;
  quantidade: number;
  /** Preço snapshot gravado no item da conta, em centavos. */
  preco_unitario_centavos: number;
  status_entrega?: string;
}

export interface PagamentoReciboEntrada {
  id: string;
  valor_pago_centavos: number;
  forma_pagamento: string;
  data_pagamento: string; // ISO
  criado_em: string; // ISO — ordem de registro
  status: string; // CONFIRMADO | ESTORNADO
}

export interface ContaReciboEntrada {
  id: string;
  valor_total_centavos: number;
  itens: ItemReciboEntrada[];
}

export interface ItemRecibo {
  nome: string;
  quantidade: number;
  preco_unitario_centavos: number;
  subtotal_centavos: number;
  /** Item ainda aguardando chegar da marca. */
  aguardando: boolean;
}

export interface Recibo {
  /** Identificação estável derivada do pagamento/conta (ex.: REC-1A2B3C4D). Sem validade fiscal. */
  numero: string;
  tipo: 'PAGAMENTO' | 'CONTA';
  operacao_nome: string;
  cliente_nome: string;
  cliente_telefone: string | null;
  itens: ItemRecibo[];
  subtotal_centavos: number;
  desconto_centavos: number;
  acrescimo_centavos: number;
  total_centavos: number;
  /** Valor recebido neste recibo (o pagamento, ou a soma da conta). */
  valor_pago_centavos: number;
  /** Total já recebido da conta até este recibo, inclusive. */
  total_pago_centavos: number;
  saldo_restante_centavos: number;
  /** Pago além do total (ex.: item cancelado depois de pago) — a devolver ou creditar. */
  excedente_centavos: number;
  quitada: boolean;
  /** Rótulos legíveis ("Pix", "Dinheiro"…), sem repetir. */
  formas_pagamento: string[];
  data_pagamento: string; // ISO
}

const FORMAS: Record<string, string> = {
  DINHEIRO: 'Dinheiro',
  PIX: 'Pix',
  CARTAO: 'Cartão',
  CREDITO_CARTEIRA: 'Crédito da cliente'
};

export function rotuloFormaPagamento(forma: string): string {
  return FORMAS[forma] ?? forma;
}

/** Número estável do recibo, derivado do id (UUID) do pagamento ou da conta. */
export function numeroRecibo(id: string, tipo: 'PAGAMENTO' | 'CONTA' = 'PAGAMENTO'): string {
  const limpo = id.replace(/[^0-9a-z]/gi, '').toUpperCase();
  const trecho = limpo.slice(-8).padStart(8, '0');
  return tipo === 'CONTA' ? `REC-C-${trecho}` : `REC-${trecho}`;
}

/** Data do pagamento em dd/mm/aaaa no horário de Brasília. */
export function formatarDataRecibo(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  }).format(d);
}

interface BaseRecibo {
  operacaoNome: string;
  cliente: { nome: string; telefone?: string | null };
  conta: ContaReciboEntrada;
  pagamentos: PagamentoReciboEntrada[];
}

function montarItens(conta: ContaReciboEntrada): { itens: ItemRecibo[]; subtotal: number } {
  const itens = conta.itens
    .filter((i) => i.status_entrega !== 'CANCELADO' && i.status_entrega !== 'CANCELADO_FALTA_FABRICA')
    .map((i) => {
      if (!Number.isInteger(i.quantidade) || i.quantidade <= 0) {
        throw new Error('Item do recibo com quantidade inválida.');
      }
      if (!Number.isInteger(i.preco_unitario_centavos) || i.preco_unitario_centavos < 0) {
        throw new Error('Item do recibo com preço inválido.');
      }
      const nome = i.variante?.trim() ? `${i.nome} — ${i.variante.trim()}` : i.nome;
      return {
        nome,
        quantidade: i.quantidade,
        preco_unitario_centavos: i.preco_unitario_centavos,
        subtotal_centavos: i.quantidade * i.preco_unitario_centavos,
        aguardando: i.status_entrega === 'AGUARDANDO_FABRICA'
      };
    });
  return { itens, subtotal: itens.reduce((s, i) => s + i.subtotal_centavos, 0) };
}

function ordenarPagamentos(pagamentos: PagamentoReciboEntrada[]): PagamentoReciboEntrada[] {
  return [...pagamentos].sort(
    (a, b) => a.criado_em.localeCompare(b.criado_em) || a.id.localeCompare(b.id)
  );
}

function fecharRecibo(
  base: BaseRecibo,
  tipo: Recibo['tipo'],
  numero: string,
  valorPago: number,
  totalPago: number,
  formas: string[],
  dataPagamento: string
): Recibo {
  if (!Number.isInteger(base.conta.valor_total_centavos) || base.conta.valor_total_centavos < 0) {
    throw new Error('Conta do recibo com valor total inválido.');
  }
  const { itens, subtotal } = montarItens(base.conta);
  const total = base.conta.valor_total_centavos;
  const saldo = Math.max(0, total - totalPago);
  return {
    numero,
    tipo,
    operacao_nome: base.operacaoNome,
    cliente_nome: base.cliente.nome,
    cliente_telefone: base.cliente.telefone ?? null,
    itens,
    subtotal_centavos: subtotal,
    desconto_centavos: Math.max(0, subtotal - total),
    acrescimo_centavos: Math.max(0, total - subtotal),
    total_centavos: total,
    valor_pago_centavos: valorPago,
    total_pago_centavos: totalPago,
    saldo_restante_centavos: saldo,
    excedente_centavos: Math.max(0, totalPago - total),
    quitada: saldo === 0,
    formas_pagamento: [...new Set(formas.map(rotuloFormaPagamento))],
    data_pagamento: dataPagamento
  };
}

/** Recibo de um pagamento específico, com o saldo de logo após ele. */
export function montarReciboPagamento(base: BaseRecibo & { pagamentoId: string }): Recibo {
  const ordenados = ordenarPagamentos(base.pagamentos);
  const alvo = ordenados.find((p) => p.id === base.pagamentoId);
  if (!alvo) throw new Error('Pagamento não encontrado nesta conta.');
  if (alvo.status === 'ESTORNADO') {
    throw new Error('Pagamento estornado não gera recibo.');
  }
  let totalPago = 0;
  for (const p of ordenados) {
    if (p.status === 'CONFIRMADO') totalPago += p.valor_pago_centavos;
    if (p.id === alvo.id) break;
  }
  return fecharRecibo(
    base,
    'PAGAMENTO',
    numeroRecibo(alvo.id),
    alvo.valor_pago_centavos,
    totalPago,
    [alvo.forma_pagamento],
    alvo.data_pagamento
  );
}

/** Recibo da conta inteira: soma tudo que já foi recebido dela. */
export function montarReciboConta(base: BaseRecibo): Recibo {
  const confirmados = ordenarPagamentos(base.pagamentos).filter((p) => p.status === 'CONFIRMADO');
  if (confirmados.length === 0) {
    throw new Error('Esta conta ainda não tem pagamento para gerar recibo.');
  }
  const totalPago = confirmados.reduce((s, p) => s + p.valor_pago_centavos, 0);
  const ultimo = confirmados[confirmados.length - 1];
  return fecharRecibo(
    base,
    'CONTA',
    numeroRecibo(base.conta.id, 'CONTA'),
    totalPago,
    totalPago,
    confirmados.map((p) => p.forma_pagamento),
    ultimo.data_pagamento
  );
}

/**
 * Texto do recibo pronto para o WhatsApp (só abre a conversa; nada é enviado
 * automaticamente — mesmo padrão da cobrança). Sem telefone, endereço ou
 * qualquer dado além do recibo em si.
 */
export function mensagemReciboWhatsApp(recibo: Recibo, formatarReais: (centavos: number) => string): string {
  const primeiroNome = recibo.cliente_nome.trim().split(/\s+/)[0];
  const linhas: string[] = [
    `Oi, ${primeiroNome}! Segue o recibo do seu pagamento:`,
    '',
    `*Recibo de pagamento* ${recibo.numero}`,
    recibo.operacao_nome,
    `Data: ${formatarDataRecibo(recibo.data_pagamento)}`,
    ''
  ];
  for (const item of recibo.itens) {
    const aguardando = item.aguardando ? ' (aguardando chegar)' : '';
    linhas.push(`• ${item.quantidade}x ${item.nome}${aguardando} — ${formatarReais(item.subtotal_centavos)}`);
  }
  if (recibo.itens.length > 0) linhas.push('');
  if (recibo.desconto_centavos > 0) {
    linhas.push(`Subtotal: ${formatarReais(recibo.subtotal_centavos)}`);
    linhas.push(`Desconto: -${formatarReais(recibo.desconto_centavos)}`);
  }
  if (recibo.acrescimo_centavos > 0) {
    linhas.push(`Subtotal: ${formatarReais(recibo.subtotal_centavos)}`);
    linhas.push(`Acréscimo: ${formatarReais(recibo.acrescimo_centavos)}`);
  }
  linhas.push(`Total da compra: ${formatarReais(recibo.total_centavos)}`);
  linhas.push(
    `*Valor pago: ${formatarReais(recibo.valor_pago_centavos)}* (${recibo.formas_pagamento.join(', ')})`
  );
  if (recibo.quitada) {
    linhas.push('Conta quitada. Obrigada!');
  } else {
    linhas.push(`Saldo restante: ${formatarReais(recibo.saldo_restante_centavos)}`);
  }
  if (recibo.excedente_centavos > 0) {
    linhas.push(`Valor pago a mais: ${formatarReais(recibo.excedente_centavos)} (a devolver ou deixar de crédito)`);
  }
  linhas.push('', 'Recibo de pagamento — não é nota fiscal.');
  return linhas.join('\n');
}
