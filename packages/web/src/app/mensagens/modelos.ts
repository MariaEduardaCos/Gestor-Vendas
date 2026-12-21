import {
  MODELOS_PADRAO_MENSAGEM,
  formatarDataMensagem,
  montarTextoItens,
  type CategoriaModeloMensagem,
  type ItemFilaCobranca,
  type ResumoCobranca,
  type ValoresMensagem
} from '@consultorasync/core';
import { formatarReais } from '../../lib/api';

/** Modelo como vem da API (GET /api/modelos-mensagem). */
export interface ModeloMensagemApi {
  id: string;
  chave: string | null;
  categoria: CategoriaModeloMensagem;
  titulo: string;
  quando: string | null;
  texto: string;
  ordem: number;
  padrao: boolean;
  editado: boolean;
}

export interface RespostaModelos {
  revendedora: string;
  modelos: ModeloMensagemApi[];
}

/**
 * Reserva sem conexão/servidor: os padrões do sistema, para a cobrança não
 * travar. Edições dela só aparecem quando a API responde.
 */
export const MODELOS_RESERVA: RespostaModelos = {
  revendedora: '',
  modelos: MODELOS_PADRAO_MENSAGEM.map((m, i) => ({
    id: `padrao-${m.chave}`,
    chave: m.chave,
    categoria: m.categoria,
    titulo: m.titulo,
    quando: m.quando,
    texto: m.texto,
    ordem: i,
    padrao: true,
    editado: false
  }))
};

/** Sugeridos primeiro (categoria da tela), depois os demais na ordem salva. */
export function ordenarParaTela(
  modelos: ModeloMensagemApi[],
  categoriaSugerida?: CategoriaModeloMensagem
): ModeloMensagemApi[] {
  if (!categoriaSugerida) return modelos;
  return [...modelos].sort((a, b) => {
    const pa = a.categoria === categoriaSugerida ? 0 : 1;
    const pb = b.categoria === categoriaSugerida ? 0 : 1;
    return pa - pb || a.ordem - b.ordem;
  });
}

/**
 * Valores da cobrança de uma conta: {{valor}} é o que está vencido (ou o
 * saldo, se nada venceu), {{vencimento}} a data dessa parcela e {{saldo}}
 * tudo que falta receber. Valores vêm dos snapshots da conta (centavos).
 */
export function valoresCobrancaConta(cobranca: ResumoCobranca): ValoresMensagem {
  const vencida = cobranca.parcelas.find((p) => p.situacao === 'VENCIDA');
  const proxima = cobranca.parcelas.find((p) => p.situacao !== 'PAGA');
  const valorCentavos = cobranca.situacao === 'ATRASADA' ? cobranca.valor_vencido_centavos : cobranca.saldo_centavos;
  return {
    valor: valorCentavos > 0 ? formatarReais(valorCentavos) : '',
    vencimento: formatarDataMensagem(vencida?.vencimento ?? cobranca.proximo_vencimento ?? proxima?.vencimento),
    saldo: formatarReais(cobranca.saldo_centavos)
  };
}

export function categoriaCobrancaConta(cobranca: ResumoCobranca): CategoriaModeloMensagem {
  return cobranca.situacao === 'ATRASADA' ? 'COBRANCA_VENCIDA' : 'LEMBRETE_VENCIMENTO';
}

/** Valores da fila de cobrança do dia (soma das contas da cliente). */
export function valoresFilaCobranca(item: ItemFilaCobranca): ValoresMensagem {
  const valorCentavos =
    item.motivo === 'ATRASADA'
      ? item.valor_vencido_centavos + item.valor_vence_hoje_centavos
      : item.motivo === 'VENCE_HOJE'
        ? item.valor_vence_hoje_centavos
        : item.valor_em_breve_centavos;
  return {
    valor: valorCentavos > 0 ? formatarReais(valorCentavos) : '',
    vencimento: formatarDataMensagem(item.vencido_desde ?? item.proximo_vencimento),
    saldo: formatarReais(item.saldo_centavos)
  };
}

export function categoriaFilaCobranca(item: ItemFilaCobranca): CategoriaModeloMensagem {
  return item.motivo === 'ATRASADA' ? 'COBRANCA_VENCIDA' : 'LEMBRETE_VENCIMENTO';
}

/** {{itens}} a partir dos itens da conta/encomenda, sem os cancelados. */
export function valoresItens(
  itens: Array<{ quantidade: number; status_entrega?: string; produto?: { nome: string }; produto_nome?: string }>
): string {
  return montarTextoItens(
    itens
      .filter((i) => !(i.status_entrega ?? '').startsWith('CANCELADO'))
      .map((i) => ({ quantidade: i.quantidade, nome: i.produto?.nome ?? i.produto_nome ?? '' }))
  );
}
