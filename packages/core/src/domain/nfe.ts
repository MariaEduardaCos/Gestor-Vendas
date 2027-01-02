import { DomainError, createProblemDetails } from '../errors/problem-details.js';
import { marcaConhecida } from './catalogo.js';

function normalizarTexto(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface ItemNfe {
  numero_item: number;
  codigo_produto: string;
  ean: string | null;
  descricao: string;
  quantidade: number;
  valor_unitario_centavos: number;
  valor_total_centavos: number;
  desconto_centavos: number;
  frete_rateado_centavos: number;
  /** Custo real unitário já considerando desconto do item e rateio proporcional do frete/despesas. */
  custo_real_unitario_centavos: number;
}

export interface DuplicataNfe {
  numero: string;
  vencimento: string; // AAAA-MM-DD
  valor_centavos: number;
}

export interface NotaFiscalParseada {
  chave_acesso: string; // 44 dígitos
  numero: string;
  serie: string;
  data_emissao: string; // AAAA-MM-DD
  emitente_nome: string;
  emitente_fantasia: string | null;
  emitente_cnpj: string | null;
  total_produtos_centavos: number;
  frete_centavos: number;
  desconto_centavos: number;
  outras_despesas_centavos: number;
  valor_total_nota_centavos: number;
  itens: ItemNfe[];
  duplicatas: DuplicataNfe[];
}

export interface ProdutoCandidatoNfe {
  id: string;
  nome: string;
  variante?: string | null;
  codigo_barras?: string | null;
  codigo_revista?: string | null;
  codigos?: Array<{ tipo: string; valor: string }>;
}

export interface SugestaoCasamentoNfe {
  produto_id: string;
  confianca: 'ALTA' | 'MEDIA';
  motivo: 'EAN' | 'CODIGO_PRODUTO' | 'NOME';
}

function decodificarEntidadesXml(texto: string): string {
  return texto
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .trim();
}

/** Extrai o conteúdo da primeira tag `<tag>...</tag>` (ignorando prefixos de namespace como `nfe:`). */
function extrairTag(xml: string, tag: string): string | null {
  const re = new RegExp(`<(?:[\\w-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${tag}>`, 'i');
  const m = xml.match(re);
  return m ? decodificarEntidadesXml(m[1]) : null;
}

/** Extrai todos os blocos completos `<tag ...>...</tag>`. */
function extrairBlocos(xml: string, tag: string): string[] {
  const re = new RegExp(`<(?:[\\w-]+:)?${tag}(?:\\s[^>]*)?>[\\s\\S]*?<\\/(?:[\\w-]+:)?${tag}>`, 'gi');
  return xml.match(re) ?? [];
}

function paraCentavos(valorStr: string | null): number {
  if (!valorStr) return 0;
  const n = Number(valorStr.trim().replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
}

function limparEan(raw: string | null): string | null {
  if (!raw) return null;
  const limpo = raw.trim().toUpperCase();
  if (!limpo || limpo === 'SEM GTIN') return null;
  const digitos = limpo.replace(/\D/g, '');
  if (digitos.length < 8 || digitos.length > 14) return null;
  if (/^0+$/.test(digitos)) return null;
  return digitos;
}

function extrairDataIso(raw: string | null): string {
  if (!raw) return new Date().toISOString().slice(0, 10);
  const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : new Date().toISOString().slice(0, 10);
}

function extrairChaveAcesso(xml: string, infNFeBloco: string): string {
  // 1. Atributo Id="NFe3526..." em <infNFe>
  const attrMatch = infNFeBloco.match(/Id\s*=\s*["'](?:NFe)?(\d{44})["']/i);
  if (attrMatch) return attrMatch[1];

  // 2. Tag <chNFe> dentro de <protNFe>
  const chNFe = extrairTag(xml, 'chNFe')?.replace(/\D/g, '');
  if (chNFe && chNFe.length === 44) return chNFe;

  throw new DomainError(
    createProblemDetails(
      400,
      'NFE_CHAVE_NAO_ENCONTRADA',
      'Chave da NF-e não encontrada',
      'Este arquivo não parece ser um XML válido de NF-e (chave de acesso de 44 dígitos ausente).'
    )
  );
}

/**
 * Faz o parse de um XML de NF-e (padrão SEFAZ 4.00/3.10) e calcula o custo real
 * unitário por item com rateio proporcional de frete, despesas acessórias e descontos.
 */
export function parsearXmlNfe(xml: string): NotaFiscalParseada {
  if (!xml || typeof xml !== 'string' || xml.trim().length < 50) {
    throw new DomainError(
      createProblemDetails(400, 'NFE_XML_VAZIO', 'XML inválido', 'Envie um arquivo XML de NF-e válido.')
    );
  }

  const infBlocos = extrairBlocos(xml, 'infNFe');
  if (infBlocos.length === 0) {
    throw new DomainError(
      createProblemDetails(
        400,
        'NFE_ESTRUTURA_INVALIDA',
        'Arquivo não é uma NF-e',
        'Não encontramos o bloco <infNFe> neste arquivo. Verifique se você selecionou o XML da nota fiscal.'
      )
    );
  }

  const infNFe = infBlocos[0];
  const chaveAcesso = extrairChaveAcesso(xml, infNFe);

  const ide = extrairBlocos(infNFe, 'ide')[0] ?? '';
  const emit = extrairBlocos(infNFe, 'emit')[0] ?? '';
  const icmsTot = extrairBlocos(infNFe, 'ICMSTot')[0] ?? '';
  const detBlocos = extrairBlocos(infNFe, 'det');

  if (detBlocos.length === 0) {
    throw new DomainError(
      createProblemDetails(400, 'NFE_SEM_ITENS', 'Nota sem itens', 'Nenhum produto (<det>) foi encontrado nesta NF-e.')
    );
  }

  const numero = extrairTag(ide, 'nNF') ?? '';
  const serie = extrairTag(ide, 'serie') ?? '1';
  const dataEmissao = extrairDataIso(extrairTag(ide, 'dhEmi') ?? extrairTag(ide, 'dEmi'));

  const emitenteNome = extrairTag(emit, 'xNome') ?? 'Emitente não informado';
  const emitenteFantasia = extrairTag(emit, 'xFant');
  const emitenteCnpj = extrairTag(emit, 'CNPJ')?.replace(/\D/g, '') ?? null;

  const totalProdutosCentavos = paraCentavos(extrairTag(icmsTot, 'vProd'));
  const freteCentavos = paraCentavos(extrairTag(icmsTot, 'vFrete'));
  const descontoNotaCentavos = paraCentavos(extrairTag(icmsTot, 'vDesc'));
  const outrasDespesasCentavos = paraCentavos(extrairTag(icmsTot, 'vOutro'));
  const valorTotalNotaCentavos = paraCentavos(extrairTag(icmsTot, 'vNF'));

  // Extrai itens brutos
  const itensBrutos = detBlocos.map((det, idx) => {
    const nItemMatch = det.match(/nItem\s*=\s*["'](\d+)["']/i);
    const numeroItem = nItemMatch ? Number(nItemMatch[1]) : idx + 1;
    const prod = extrairBlocos(det, 'prod')[0] ?? det;

    const codigoProduto = extrairTag(prod, 'cProd') ?? '';
    const ean = limparEan(extrairTag(prod, 'cEAN')) ?? limparEan(extrairTag(prod, 'cEANTrib'));
    const descricao = extrairTag(prod, 'xProd') ?? `Item ${numeroItem}`;
    const qComRaw = Number((extrairTag(prod, 'qCom') ?? '1').replace(',', '.'));
    const quantidade = Number.isFinite(qComRaw) && qComRaw > 0 ? Math.max(1, Math.round(qComRaw)) : 1;
    const valorTotalItem = paraCentavos(extrairTag(prod, 'vProd'));
    const valorUnitRaw = paraCentavos(extrairTag(prod, 'vUnCom'));
    const valorUnitario = valorUnitRaw > 0 ? valorUnitRaw : Math.round(valorTotalItem / quantidade);
    const descontoItem = paraCentavos(extrairTag(prod, 'vDesc'));
    const freteItemDireto = paraCentavos(extrairTag(prod, 'vFrete'));
    const outroItemDireto = paraCentavos(extrairTag(prod, 'vOutro'));

    return {
      numeroItem,
      codigoProduto,
      ean,
      descricao,
      quantidade,
      valorUnitario,
      valorTotalItem: valorTotalItem > 0 ? valorTotalItem : valorUnitario * quantidade,
      descontoItem,
      acrescimoDireto: freteItemDireto + outroItemDireto
    };
  });

  // Rateio proporcional do frete + outras despesas quando não veio discriminado item a item
  const somaProdutos = itensBrutos.reduce((s, i) => s + i.valorTotalItem, 0) || totalProdutosCentavos || 1;
  const somaAcrescimosDiretos = itensBrutos.reduce((s, i) => s + i.acrescimoDireto, 0);
  const acrescimoTotalNota = freteCentavos + outrasDespesasCentavos;
  const usarRateioProporcional = somaAcrescimosDiretos === 0 && acrescimoTotalNota > 0;

  let acrescimoRestante = acrescimoTotalNota;
  const itens: ItemNfe[] = itensBrutos.map((it, idx) => {
    let freteRateado = it.acrescimoDireto;
    if (usarRateioProporcional) {
      if (idx === itensBrutos.length - 1) {
        freteRateado = Math.max(0, acrescimoRestante);
      } else {
        freteRateado = Math.round((acrescimoTotalNota * it.valorTotalItem) / somaProdutos);
        acrescimoRestante -= freteRateado;
      }
    }

    const custoTotalItem = Math.max(0, it.valorTotalItem - it.descontoItem + freteRateado);
    const custoRealUnitario = Math.round(custoTotalItem / it.quantidade);

    return {
      numero_item: it.numeroItem,
      codigo_produto: it.codigoProduto,
      ean: it.ean,
      descricao: it.descricao,
      quantidade: it.quantidade,
      valor_unitario_centavos: it.valorUnitario,
      valor_total_centavos: it.valorTotalItem,
      desconto_centavos: it.descontoItem,
      frete_rateado_centavos: freteRateado,
      custo_real_unitario_centavos: custoRealUnitario
    };
  });

  // Duplicatas / boletos (<cobr><dup>)
  const dupBlocos = extrairBlocos(infNFe, 'dup');
  const duplicatas: DuplicataNfe[] = dupBlocos
    .map((dup, idx) => {
      const nDup = extrairTag(dup, 'nDup') ?? String(idx + 1).padStart(3, '0');
      const dVenc = extrairTag(dup, 'dVenc');
      const vDup = paraCentavos(extrairTag(dup, 'vDup'));
      if (!dVenc || vDup <= 0) return null;
      return {
        numero: nDup,
        vencimento: extrairDataIso(dVenc),
        valor_centavos: vDup
      };
    })
    .filter((d): d is DuplicataNfe => d !== null);

  return {
    chave_acesso: chaveAcesso,
    numero,
    serie,
    data_emissao: dataEmissao,
    emitente_nome: emitenteNome,
    emitente_fantasia: emitenteFantasia,
    emitente_cnpj: emitenteCnpj,
    total_produtos_centavos: totalProdutosCentavos || somaProdutos,
    frete_centavos: freteCentavos,
    desconto_centavos: descontoNotaCentavos,
    outras_despesas_centavos: outrasDespesasCentavos,
    valor_total_nota_centavos: valorTotalNotaCentavos || Math.max(0, somaProdutos - descontoNotaCentavos + acrescimoTotalNota),
    itens,
    duplicatas
  };
}

/**
 * Sugere qual produto já cadastrado corresponde a um item da NF-e:
 * 1) Match exato por EAN (alta confiança)
 * 2) Match exato por código de produto/revista/SKU (alta confiança)
 * 3) Similaridade por palavras significativas do nome (média confiança)
 */
export function sugerirCasamentoItemNfe(
  item: Pick<ItemNfe, 'ean' | 'codigo_produto' | 'descricao'>,
  produtos: ProdutoCandidatoNfe[]
): SugestaoCasamentoNfe | null {
  if (produtos.length === 0) return null;

  // 1. EAN exato
  if (item.ean) {
    const eanLimpo = item.ean.replace(/\D/g, '');
    const porEan = produtos.find((p) => {
      if (p.codigo_barras && p.codigo_barras.replace(/\D/g, '') === eanLimpo) return true;
      return (p.codigos ?? []).some((c) => c.tipo === 'EAN' && c.valor.replace(/\D/g, '') === eanLimpo);
    });
    if (porEan) return { produto_id: porEan.id, confianca: 'ALTA', motivo: 'EAN' };
  }

  // 2. Código do produto / revista / SKU
  if (item.codigo_produto) {
    const codNorm = item.codigo_produto.trim().toUpperCase();
    const codNum = codNorm.replace(/\D/g, '');
    const porCodigo = produtos.find((p) => {
      if (p.codigo_revista && (p.codigo_revista.trim().toUpperCase() === codNorm || (codNum && p.codigo_revista.replace(/\D/g, '') === codNum))) {
        return true;
      }
      return (p.codigos ?? []).some(
        (c) => c.valor.trim().toUpperCase() === codNorm || (codNum.length >= 3 && c.valor.replace(/\D/g, '') === codNum)
      );
    });
    if (porCodigo) return { produto_id: porCodigo.id, confianca: 'ALTA', motivo: 'CODIGO_PRODUTO' };
  }

  // 3. Similaridade textual (tokens >= 3 letras)
  const tokensItem = new Set(
    normalizarTexto(item.descricao)
      .split(/\s+/)
      .filter((t) => t.length >= 3)
  );
  if (tokensItem.size === 0) return null;

  let melhor: { id: string; score: number } | null = null;
  for (const p of produtos) {
    const textoProd = normalizarTexto(`${p.nome} ${p.variante ?? ''}`);
    const tokensProd = new Set(textoProd.split(/\s+/).filter((t) => t.length >= 3));
    if (tokensProd.size === 0) continue;

    let intersecao = 0;
    for (const t of tokensItem) {
      if (tokensProd.has(t)) intersecao += 1;
    }
    const score = intersecao / Math.max(tokensItem.size, tokensProd.size);
    if (score >= 0.45 && (!melhor || score > melhor.score)) {
      melhor = { id: p.id, score };
    }
  }

  return melhor ? { produto_id: melhor.id, confianca: 'MEDIA', motivo: 'NOME' } : null;
}

/** Tenta adivinhar qual marca cadastrada corresponde ao emitente da NF-e. */
export function sugerirMarcaPorEmitente(
  emitenteNome: string,
  emitenteFantasia: string | null,
  marcas: Array<{ id: string; nome: string }>
): string | null {
  const texto = normalizarTexto(`${emitenteNome} ${emitenteFantasia ?? ''}`);
  if (!texto) return null;

  for (const m of marcas) {
    // Nome e alias da mesma marca (issue #47): emitente "O.U.I PARIS" casa com a
    // marca cadastrada "O.U.i", e emitente "O.U.I" casa com "O.U.i Paris".
    const conhecida = marcaConhecida(m.nome);
    const nomes = [m.nome, ...(conhecida ? [conhecida.nome, ...(conhecida.aliases ?? [])] : [])];
    for (const nome of nomes) {
      const nomeMarca = normalizarTexto(nome);
      if (!nomeMarca) continue;
      if (texto.includes(nomeMarca)) return m.id;
      // Remove artigos ("o boticario" -> "boticario")
      const principal = nomeMarca.replace(/^(o|a|os|as)\s+/, '');
      if (principal.length >= 4 && texto.includes(principal)) return m.id;
    }
  }
  return null;
}

function paraCentavosBr(raw: string | null | undefined): number {
  if (!raw) return 0;
  const limpo = raw.trim().replace(/\s+/g, '');
  if (!limpo || limpo.startsWith('-')) return 0;

  const semMilhar = limpo.includes(',') ? limpo.replace(/\./g, '') : limpo;
  const partes = semMilhar.split(',');
  if (partes.length <= 2 && /^\d+$/.test(partes[0]) && (!partes[1] || /^\d+$/.test(partes[1]))) {
    const inteiro = Number(partes[0]);
    const frac = partes[1] ?? '';
    const centavosBase = Number(frac.slice(0, 2).padEnd(2, '0'));
    const terceiroDigito = frac.length >= 3 ? Number(frac[2]) : 0;
    const total = inteiro * 100 + centavosBase + (terceiroDigito >= 5 ? 1 : 0);
    return Number.isSafeInteger(total) && total >= 0 ? total : 0;
  }

  const n = Number(limpo.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
}

function parsearQuantidadeBr(raw: string): number {
  const limpo = raw.trim();
  const normalizado = limpo.includes(',') ? limpo.replace(/\./g, '').replace(',', '.') : limpo;
  const n = Number(normalizado);
  return Number.isFinite(n) && n > 0 ? Math.max(1, Math.round(n)) : 1;
}

function dataBrParaIso(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = raw.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

/**
 * Faz o parse do texto extraído de um DANFE em PDF (gerado pelos portais das marcas).
 * Usa a estrutura oficial da Receita Federal: chave de 44 dígitos, número/série,
 * totais (produtos, frete, desconto, nota), tabela de itens (código, descrição,
 * NCM 8 dígitos, CST junto ou separado em origem+CST, CFOP 4 dígitos, unidade,
 * quantidade, valor unitário com 2+ casas decimais e valor total) e duplicatas.
 */
export function parsearTextoDanfePdf(texto: string): NotaFiscalParseada {
  if (!texto || typeof texto !== 'string' || texto.trim().length < 40) {
    throw new DomainError(
      createProblemDetails(
        400,
        'NFE_PDF_SEM_TEXTO',
        'PDF sem texto legível',
        'Este PDF parece ser uma foto/imagem sem texto selecionável. Use o PDF original baixado do site da marca ou o arquivo XML.'
      )
    );
  }

  // 1. Chave de acesso (44 dígitos, geralmente em grupos de 4 separados por espaço)
  const chaveMatch = texto.match(/(?:\d{4}[\s.-]?){10}\d{4}/);
  const chaveAcesso = chaveMatch ? chaveMatch[0].replace(/\D/g, '') : '';
  if (chaveAcesso.length !== 44) {
    throw new DomainError(
      createProblemDetails(
        400,
        'NFE_CHAVE_NAO_ENCONTRADA',
        'Chave da NF-e não encontrada no PDF',
        'Não encontramos a chave de acesso de 44 dígitos neste PDF. Verifique se o arquivo é realmente o DANFE (nota fiscal) da marca.'
      )
    );
  }

  const linhas = texto
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  // 2. Número e série (da nota ou extraídos diretamente da chave de 44 dígitos: posições 22..25 série, 25..34 número)
  const serieDaChave = String(Number(chaveAcesso.slice(22, 25)) || 1);
  const numeroDaChave = String(Number(chaveAcesso.slice(25, 34)) || '');
  const numMatch = texto.match(/N[º°o.]?\s*[:.]?\s*0*(\d{1,9})/i);
  const numero = numMatch ? numMatch[1] : numeroDaChave;
  const serieMatch = texto.match(/S[ÉE]RIE\s*[:.]?\s*0*(\d{1,3})/i);
  const serie = serieMatch ? serieMatch[1] : serieDaChave;

  // 3. Data de emissão
  const emiMatch = texto.match(/DATA\s+DA\s+EMISS[ÃA]O[^\d]{0,20}(\d{2}\/\d{2}\/\d{4})/i) ?? texto.match(/(\d{2}\/\d{2}\/\d{4})/);
  const dataEmissao = dataBrParaIso(emiMatch?.[1]) ?? new Date().toISOString().slice(0, 10);

  // 4. Emitente (procura razão social típica com S/A, S.A., LTDA ou primeira linha substantiva do DANFE)
  const linhaEmitente =
    linhas.find((l) => /\b(S\/A|S\.A\.|LTDA|COSMETIC|COSM[ÉE]TIC|PERFUM|BELEZA|NATURA|BOTICARIO|BOTIC[ÁA]RIO|EUDORA|AVON|JEQUITI|MARY KAY|HINODE)\b/i.test(l) && !/DESTINAT[ÁA]RIO|DANFE|CHAVE DE ACESSO/i.test(l)) ??
    linhas[0] ??
    'Emitente da NF-e';
  const emitenteNome = linhaEmitente.slice(0, 120);
  const cnpjMatch = texto.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/);
  const emitenteCnpj = cnpjMatch ? cnpjMatch[0].replace(/\D/g, '') : null;

  // 5. Totais do DANFE
  const buscarValorApos = (padrao: RegExp): number => {
    const m = texto.match(padrao);
    return m ? paraCentavosBr(m[1]) : 0;
  };
  const totalProdutosCentavos = buscarValorApos(/VALOR\s+TOTAL\s+DOS\s+PRODUTOS[^\d]{0,30}(\d{1,3}(?:\.\d{3})*,\d{2})/i);
  const freteCentavos = buscarValorApos(/VALOR\s+DO\s+FRETE[^\d]{0,30}(\d{1,3}(?:\.\d{3})*,\d{2})/i);
  const descontoNotaCentavos = buscarValorApos(/VALOR\s+DO\s+DESCONTO[^\d]{0,30}(\d{1,3}(?:\.\d{3})*,\d{2})/i);
  const outrasDespesasCentavos = buscarValorApos(/OUTRAS\s+DESPESAS[^\d]{0,30}(\d{1,3}(?:\.\d{3})*,\d{2})/i);
  const valorTotalNotaCentavos = buscarValorApos(/VALOR\s+TOTAL\s+DA\s+NOTA[^\d]{0,30}(\d{1,3}(?:\.\d{3})*,\d{2})/i);

  // 6. Itens da tabela de produtos do DANFE:
  // Padrão: <cProd> <descricao> <NCM 8 digitos> <CST 3-4 digitos ou "0 60"> <CFOP 4 digitos> <UN> <QTD> <V.UNIT 2+ casas> <V.TOTAL>
  const regexLinhaProduto =
    /^([A-Za-z0-9._-]{2,20})\s+(.+?)\s+(\d{8})\s+(?:\d\s+\d{2,3}|\d{3,4})\s+(\d{4})\s+([A-Za-z]{1,6})\s+(\d{1,3}(?:\.\d{3})*(?:,\d+)?|\d+(?:[.,]\d+)?)\s+(\d{1,3}(?:\.\d{3})*,\d{2,})\s+(\d{1,3}(?:\.\d{3})*,\d{2,})/;

  const regexFimOuCabecalhoTabela =
    /^(?:DADOS\s+ADICIONAIS|INFORMA[ÇC][ÕO]ES\s+COMPLEMENTARES|C[ÁA]LCULO\s+DO\s+(?:ISSQN|IMPOSTO)|RESERVADO\s+AO\s+FISCO|DANFE\b|DOCUMENTO\s+AUXILIAR|CHAVE\s+DE\s+ACESSO|DADOS\s+DOS\s+PRODUTOS|C[ÓO]D(?:IGO)?\.?\s*(?:DO\s+)?PROD|DESCRI[ÇC][ÃA]O\s+DO\s+PROD|FATURA|DUPLICATA|TRANSPORTADOR|DESTINAT[ÁA]RIO|VALOR\s+TOTAL|BASE\s+DE\s+C[ÁA]LCULO|PROTOCOLO\s+DE\s+AUTORIZA|P[ÁA]GINA\s+\d|FOLHA\s+\d|CONTINUA[ÇC][ÃA]O\b|CONTINUA\s+NA\s+PR[ÓO]XIMA)/i;

  const ehContinuacaoDescricao = (linha: string): boolean => {
    if (linha.length < 2 || linha.length > 80) return false;
    if (regexFimOuCabecalhoTabela.test(linha)) return false;
    if (!/[A-Za-zÀ-ÿ]/.test(linha)) return false;
    if (/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/.test(linha)) return false;
    if (/(?:\d{4}[\s.-]?){10}\d{4}/.test(linha)) return false;
    if (/\b(?:VALOR\s+APROX|TRIB(?:UTOS)?\s+APROX|ICMS\s+RETIDO|PROCON|DOCUMENTO\s+EMITIDO|NCM\/SH|CFOP)\b/i.test(linha)) {
      return false;
    }
    return true;
  };

  type ItemBrutoDanfe = {
    numeroItem: number;
    codigoProduto: string;
    ean: string | null;
    descricao: string;
    quantidade: number;
    valorUnitario: number;
    valorTotalItem: number;
  };

  const itensBrutos: ItemBrutoDanfe[] = [];
  let ultimoItem: ItemBrutoDanfe | null = null;

  for (const linha of linhas) {
    const m = linha.match(regexLinhaProduto);
    if (m) {
      const [, cProd, descRaw, , , , qtdRaw, vUnitRaw, vTotalRaw] = m;
      const quantidade = parsearQuantidadeBr(qtdRaw);
      const valorUnitario = paraCentavosBr(vUnitRaw);
      const valorTotalItem = paraCentavosBr(vTotalRaw) || valorUnitario * quantidade;

      // Se houver EAN (13 dígitos) na descrição ou código
      const eanNaDesc = descRaw.match(/\b(\d{13})\b/);
      const ean = limparEan(eanNaDesc?.[1] ?? (cProd.length === 13 ? cProd : null));

      ultimoItem = {
        numeroItem: itensBrutos.length + 1,
        codigoProduto: cProd.trim(),
        ean,
        descricao: descRaw.trim(),
        quantidade,
        valorUnitario: valorUnitario > 0 ? valorUnitario : Math.round(valorTotalItem / quantidade),
        valorTotalItem
      };
      itensBrutos.push(ultimoItem);
      continue;
    }

    if (ultimoItem) {
      if (regexFimOuCabecalhoTabela.test(linha)) {
        ultimoItem = null;
      } else if (ehContinuacaoDescricao(linha)) {
        ultimoItem.descricao = `${ultimoItem.descricao} ${linha}`.trim();
        if (!ultimoItem.ean) {
          const eanNaCont = linha.match(/\b(\d{13})\b/);
          if (eanNaCont) ultimoItem.ean = limparEan(eanNaCont[1]);
        }
      } else {
        ultimoItem = null;
      }
    }
  }

  if (itensBrutos.length === 0) {
    throw new DomainError(
      createProblemDetails(
        400,
        'NFE_PDF_SEM_ITENS',
        'Não conseguimos ler a tabela de produtos deste PDF',
        'Encontramos a chave da nota, mas o layout da tabela de produtos deste PDF não segue o padrão DANFE esperado. Se puder, envie o arquivo XML da nota.'
      )
    );
  }

  // Rateio proporcional de frete + outras despesas e desconto da nota
  const somaProdutos = itensBrutos.reduce((s, i) => s + i.valorTotalItem, 0) || totalProdutosCentavos || 1;
  const acrescimoTotalNota = freteCentavos + outrasDespesasCentavos;
  let acrescimoRestante = acrescimoTotalNota;
  let descontoRestante = descontoNotaCentavos;

  const itens: ItemNfe[] = itensBrutos.map((it, idx) => {
    let freteRateado = 0;
    let descRateado = 0;
    if (acrescimoTotalNota > 0) {
      if (idx === itensBrutos.length - 1) {
        freteRateado = Math.max(0, acrescimoRestante);
      } else {
        freteRateado = Math.round((acrescimoTotalNota * it.valorTotalItem) / somaProdutos);
        acrescimoRestante -= freteRateado;
      }
    }
    if (descontoNotaCentavos > 0) {
      if (idx === itensBrutos.length - 1) {
        descRateado = Math.max(0, descontoRestante);
      } else {
        descRateado = Math.round((descontoNotaCentavos * it.valorTotalItem) / somaProdutos);
        descontoRestante -= descRateado;
      }
    }
    const custoTotalItem = Math.max(0, it.valorTotalItem - descRateado + freteRateado);
    const custoRealUnitario = Math.round(custoTotalItem / it.quantidade);

    return {
      numero_item: it.numeroItem,
      codigo_produto: it.codigoProduto,
      ean: it.ean,
      descricao: it.descricao,
      quantidade: it.quantidade,
      valor_unitario_centavos: it.valorUnitario,
      valor_total_centavos: it.valorTotalItem,
      desconto_centavos: descRateado,
      frete_rateado_centavos: freteRateado,
      custo_real_unitario_centavos: custoRealUnitario
    };
  });

  // 7. Duplicatas na seção FATURA / DUPLICATA
  const duplicatas: DuplicataNfe[] = [];
  const idxFatura = texto.search(/FATURA|DUPLICATA/i);
  if (idxFatura >= 0) {
    const trecho = texto.slice(idxFatura, idxFatura + 800);
    const reDup = /(\d{2}\/\d{2}\/\d{4})\s+(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})/g;
    let m: RegExpExecArray | null;
    while ((m = reDup.exec(trecho)) !== null) {
      const venc = dataBrParaIso(m[1]);
      const val = paraCentavosBr(m[2]);
      if (venc && val > 0) {
        duplicatas.push({
          numero: String(duplicatas.length + 1).padStart(3, '0'),
          vencimento: venc,
          valor_centavos: val
        });
      }
    }
  }

  return {
    chave_acesso: chaveAcesso,
    numero,
    serie,
    data_emissao: dataEmissao,
    emitente_nome: emitenteNome,
    emitente_fantasia: null,
    emitente_cnpj: emitenteCnpj,
    total_produtos_centavos: totalProdutosCentavos || somaProdutos,
    frete_centavos: freteCentavos,
    desconto_centavos: descontoNotaCentavos,
    outras_despesas_centavos: outrasDespesasCentavos,
    valor_total_nota_centavos:
      valorTotalNotaCentavos || Math.max(0, somaProdutos - descontoNotaCentavos + acrescimoTotalNota),
    itens,
    duplicatas
  };
}
