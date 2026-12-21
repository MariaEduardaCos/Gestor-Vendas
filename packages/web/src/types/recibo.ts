import type { Recibo } from '@consultorasync/core';

/** Resposta das rotas de recibo: o recibo do core + valores formatados e o texto pronto. */
export interface ReciboDTO extends Omit<Recibo, 'itens'> {
  conta_id: string;
  data_formatada: string;
  subtotal_formatado: string;
  desconto_formatado: string;
  acrescimo_formatado: string;
  total_formatado: string;
  valor_pago_formatado: string;
  total_pago_formatado: string;
  saldo_restante_formatado: string;
  excedente_formatado: string;
  mensagem_whatsapp: string;
  itens: Array<
    Recibo['itens'][number] & {
      preco_unitario_formatado: string;
      subtotal_formatado: string;
    }
  >;
}

/** O que gerar: um pagamento específico, ou a conta inteira (sem pagamentoId). */
export interface AlvoRecibo {
  contaId: string;
  pagamentoId?: string;
}

/** Rota da API que monta o recibo deste alvo. */
export function caminhoRecibo(alvo: AlvoRecibo, apiBaseUrl = '/api'): string {
  return alvo.pagamentoId
    ? `${apiBaseUrl}/contas/${alvo.contaId}/pagamentos/${alvo.pagamentoId}/recibo`
    : `${apiBaseUrl}/contas/${alvo.contaId}/recibo`;
}
