import type { NotaFiscalParseada } from './nfe.js';
import { chaveMarca } from './catalogo.js';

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

/**
 * Detecta o tipo do documento da compra pelo conteúdo do arquivo (issue #40):
 * a revendedora escolhe um único arquivo e o sistema descobre se é NF-e em
 * XML, DANFE em PDF ou extrato de pedido em PDF. Retorna null quando não
 * reconhece — nesse caso nada é lançado e a tela explica o que aceita.
 */
export function detectarTipoDocumentoCompra(entrada: {
  xml?: string | null;
  textoPdf?: string | null;
}): OrigemDocumentoCompra | null {
  const xml = entrada.xml?.trim();
  if (xml) {
    return /<infNFe[\s>]|<nfeProc[\s>]|<NFe[\s>]/.test(xml) ? 'NFE_XML' : null;
  }
  const texto = entrada.textoPdf ?? '';
  if (!texto.trim()) return null;
  if (/EXTRATO\s+DE\s+PEDIDO/i.test(texto)) return 'EXTRATO_BOTICARIO';
  const temChave44 = /(?:\d{4}[\s.-]?){10}\d{4}/.test(texto);
  if (temChave44 || /\bDANFE\b/i.test(texto)) return 'DANFE_PDF';
  return null;
}

const PALAVRAS_MENORES = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'para', 'com', 'em', 'a', 'o']);

/**
 * Nome limpo a partir da descrição abreviada do extrato (issue #44), usado só
 * quando o código da revista não casa com o catálogo: tira o "grito" em caixa
 * alta e espaços extras, preservando volumes (3x7ml, 400ml) e barras. Não
 * inventa expansão de abreviatura — a prévia sinaliza e deixa editar.
 */
export function limparNomeAbreviadoDocumento(descricao: string): string {
  const palavras = (descricao ?? '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  return palavras
    .map((palavra, indice) => {
      // Volume/medida (400ML, 3X7ML, 75G): mantém número e unidade em minúsculas.
      if (/^\d/.test(palavra)) return palavra.toLowerCase().replace(/(\d)x(\d)/g, '$1x$2');
      return palavra
        .split('/')
        .map((parte) => {
          if (!parte) return parte;
          const minuscula = parte.toLowerCase();
          if (indice > 0 && PALAVRAS_MENORES.has(minuscula)) return minuscula;
          return minuscula.charAt(0).toUpperCase() + minuscula.slice(1);
        })
        .join('/');
    })
    .join(' ');
}

export interface ReferenciaCatalogoCandidata {
  id: string;
  marca_chave: string;
  nome: string;
  variante: string | null;
  origem: string;
  ciclo: string;
}

/**
 * Escolhe a referência do catálogo para um código da revista do extrato
 * (issue #44). O mesmo código pode existir em mais de uma marca do grupo:
 * prefere a marca sugerida do pedido, depois o ciclo do extrato e a carga
 * oficial. Se restarem nomes completos diferentes sem critério que desempate,
 * retorna null (ambíguo) para a prévia sinalizar em vez de chutar um nome.
 */
export function escolherReferenciaCatalogo<T extends ReferenciaCatalogoCandidata>(
  candidatas: T[],
  preferencias: { marcaChavePreferida: string | null; ciclo: string | null }
): T | null {
  if (candidatas.length === 0) return null;
  let pool = candidatas;
  if (preferencias.marcaChavePreferida) {
    // Alias unificado (issue #47): referência gravada "o.u.i paris" casa com a marca "O.U.i" e vice-versa.
    const daMarca = pool.filter((c) => chaveMarca(c.marca_chave) === chaveMarca(preferencias.marcaChavePreferida));
    if (daMarca.length > 0) pool = daMarca;
  }
  if (preferencias.ciclo) {
    const doCiclo = pool.filter((c) => c.ciclo === preferencias.ciclo);
    if (doCiclo.length > 0) pool = doCiclo;
  }
  const oficiais = pool.filter((c) => c.origem === 'OFICIAL');
  if (oficiais.length > 0) pool = oficiais;
  const nomes = new Set(pool.map((c) => `${c.nome.trim().toLowerCase()}|${(c.variante ?? '').trim().toLowerCase()}`));
  if (nomes.size > 1) return null;
  return pool[0];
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
      // NF-e/DANFE sem custo real não é brinde: estima pelo percentual ou avisa.
      brinde: false
    })),
    parcelas: nota.duplicatas.map((d) => ({ numero: d.numero, vencimento: d.vencimento, valor_centavos: d.valor_centavos })),
    total_produtos_centavos: nota.total_produtos_centavos,
    valor_total_centavos: nota.valor_total_nota_centavos
  };
}
