import type { NotaFiscalParseada } from './nfe.js';

/**
 * Documento de compra normalizado: formato único que qualquer documento da
 * marca produz antes de virar compra (NF-e XML, DANFE em PDF e, em breve,
 * extrato de pedido). O documento da marca é a fonte da verdade da compra:
 * o custo real do item prevalece sobre qualquer estimativa por percentual.
 */
export type OrigemDocumentoCompra = 'NFE_XML' | 'DANFE_PDF' | 'EXTRATO_BOTICARIO';

export interface ItemDocumentoCompra {
  numero_item: number;
  codigo_revista: string | null;
  codigo_barras: string | null;
  descricao: string;
  quantidade: number;
  /** Custo real unitário em centavos, já com desconto/rateios do documento. */
  custo_real_unitario_centavos: number;
  preco_revenda_centavos: number | null;
  brinde: boolean;
}

export interface ParcelaDocumentoCompra {
  numero: string;
  vencimento: string; // AAAA-MM-DD
  valor_centavos: number;
}

export interface DocumentoCompra {
  origem: OrigemDocumentoCompra;
  /** Identificador de idempotência: chave NF-e (44 dígitos) ou nº do pedido. */
  identificador: string;
  emitente_nome: string;
  data: string; // AAAA-MM-DD
  ciclo: string | null;
  itens: ItemDocumentoCompra[];
  parcelas: ParcelaDocumentoCompra[];
  total_produtos_centavos: number;
  valor_total_centavos: number;
}

/** Adaptador NF-e/DANFE → documento normalizado, sem alterar valores. */
export function documentoCompraDeNotaFiscal(
  nota: NotaFiscalParseada,
  origem: Extract<OrigemDocumentoCompra, 'NFE_XML' | 'DANFE_PDF'>
): DocumentoCompra {
  return {
    origem,
    identificador: nota.chave_acesso,
    emitente_nome: nota.emitente_nome,
    data: nota.data_emissao,
    ciclo: null,
    itens: nota.itens.map((item) => ({
      numero_item: item.numero_item,
      codigo_revista: /^\d{3,7}$/.test(item.codigo_produto.trim()) ? item.codigo_produto.trim() : null,
      codigo_barras: item.ean,
      descricao: item.descricao,
      quantidade: item.quantidade,
      custo_real_unitario_centavos: item.custo_real_unitario_centavos,
      preco_revenda_centavos: null,
      brinde: item.custo_real_unitario_centavos === 0
    })),
    parcelas: nota.duplicatas.map((d) => ({ numero: d.numero, vencimento: d.vencimento, valor_centavos: d.valor_centavos })),
    total_produtos_centavos: nota.total_produtos_centavos,
    valor_total_centavos: nota.valor_total_nota_centavos
  };
}
