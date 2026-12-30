/**
 * Catálogo de marca (revista do ciclo): leitura de uma lista colada ou de planilha
 * e planejamento da atualização dos produtos da marca.
 *
 * Regras:
 * - O produto é reconhecido pelo código de barras, depois pelo código da revista e, sem
 *   nenhum dos dois, por nome + variante
 *   (sem diferenciar maiúsculas, acentos e espaços extras).
 * - Produto novo é criado; produto existente com preço diferente tem o preço atualizado
 *   somente após a confirmação da prévia. Vendas e encomendas já registradas mantêm o
 *   preço congelado no item da conta.
 * - Produtos que não aparecem no novo catálogo continuam cadastrados (podem ter estoque),
 *   mas ficam com o ciclo antigo e aparecem como "fora do ciclo atual".
 */

import { classificarCodigo, variantesCodigoBarras, type CodigoDoProduto } from './codigo-produto.js';

export interface LinhaCatalogo {
  codigoBarras: string | null;
  /** Código impresso na revista do ciclo (3 a 7 números). */
  codigoRevista?: string | null;
  /** Endereço da foto, quando a lista vem do catálogo de referência. */
  imagemUrl?: string | null;
  nome: string;
  variante: string | null;
  precoVendaCentavos: number;
}

export interface ErroLinhaCatalogo {
  linha: number;
  conteudo: string;
  motivo: string;
}

export interface ProdutoCatalogoExistente {
  id: string;
  nome: string;
  variante: string | null;
  codigoBarras: string | null;
  codigoRevista?: string | null;
  /** Códigos adicionais conhecidos (ex.: EAN aprendido na bipagem/conferência). */
  codigos?: CodigoDoProduto[];
  precoVendaCentavos: number;
}

export type AcaoCatalogo =
  | { tipo: 'CRIAR'; linha: LinhaCatalogo }
  | { tipo: 'ATUALIZAR_PRECO'; linha: LinhaCatalogo; produtoId: string; precoAnteriorCentavos: number }
  | { tipo: 'SEM_MUDANCA'; linha: LinhaCatalogo; produtoId: string };

export interface NivelMarcaConhecida {
  nome: string;
  percentual: number;
}

export interface MarcaConhecida {
  nome: string;
  /** Outros nomes da mesma marca (ex.: o catálogo grava "O.U.i Paris" e a marca é "O.U.i", issue #47). */
  aliases?: ReadonlyArray<string>;
  /** Percentual de referência inicial (primeiro nível, quando há níveis). Só estimativa de custo. */
  percentualSugerido: number;
  /** Níveis/segmentação com percentual próprio, quando a marca trabalha assim. */
  niveis?: ReadonlyArray<NivelMarcaConhecida>;
  /** true quando o valor veio de fonte secundária e ainda precisa de confirmação da revendedora. */
  referenciaAConfirmar?: boolean;
  fonte: string;
}

/**
 * Marcas de venda direta oferecidas para a revendedora escolher, com o percentual
 * de referência de cada uma (issue #32). Não existe percentual único por marca:
 * Natura/Avon variam pelo nível do Plano de Crescimento e o Grupo Boticário
 * divulga a lucratividade inicial por marca, que sobe por segmentação/campanha.
 * O percentual é só estimativa de custo quando não há documento; importou
 * NF-e/extrato, vale o custo real do item. Ajuste manual da revendedora nunca
 * é sobrescrito por esta tabela.
 *
 * Pesquisa de 28/12/2026 (registrada na issue #32):
 * - Grupo Boticário (inicial): https://revendedores.grupoboticario.com.br/termos-de-uso
 * - Natura/Avon por nível: https://comunidadenaturaeavon.com.br/blog/chegou-a-hora-de-evoluir-no-plano-de-crescimento
 * - Jequiti 30% fixo (blog institucional); Tupperware 26,5% (guia oficial do novo consultor);
 *   DeMillus 24,9% padrão (fontes secundárias); Mary Kay ~40% e Hinode 30% (afiliado),
 *   sem página oficial aberta — marcados como referência a confirmar.
 */
export const MARCAS_CONHECIDAS: ReadonlyArray<MarcaConhecida> = [
  {
    nome: 'Natura',
    percentualSugerido: 20,
    niveis: [
      { nome: 'Semente', percentual: 20 },
      { nome: 'Bronze', percentual: 30 },
      { nome: 'Prata', percentual: 30 },
      { nome: 'Ouro', percentual: 32 },
      { nome: 'Diamante', percentual: 35 }
    ],
    fonte: 'Comunidade Natura e Avon, Plano de Crescimento (28/12/2026)'
  },
  {
    nome: 'Avon',
    percentualSugerido: 20,
    niveis: [
      { nome: 'Semente', percentual: 20 },
      { nome: 'Bronze', percentual: 30 },
      { nome: 'Prata', percentual: 35 },
      { nome: 'Ouro', percentual: 38 },
      { nome: 'Diamante', percentual: 38 }
    ],
    fonte: 'Comunidade Natura e Avon, Plano de Crescimento (28/12/2026)'
  },
  { nome: 'O Boticário', percentualSugerido: 15, fonte: 'Grupo Boticário, lucratividade inicial de revendedor (28/12/2026)' },
  { nome: 'Eudora', percentualSugerido: 20, fonte: 'Grupo Boticário, lucratividade inicial de revendedor (28/12/2026)' },
  { nome: 'Quem Disse, Berenice?', percentualSugerido: 15, fonte: 'Grupo Boticário, lucratividade inicial de revendedor (28/12/2026)' },
  {
    nome: 'O.U.i',
    aliases: ['O.U.i Paris'],
    percentualSugerido: 30,
    fonte: 'Grupo Boticário, lucratividade inicial de revendedor (28/12/2026)'
  },
  { nome: 'Jequiti', percentualSugerido: 30, fonte: 'Jequiti, blog institucional (28/12/2026)' },
  { nome: 'Mary Kay', percentualSugerido: 40, referenciaAConfirmar: true, fonte: 'Fontes secundárias, sem página oficial aberta (28/12/2026)' },
  { nome: 'Hinode', percentualSugerido: 30, referenciaAConfirmar: true, fonte: 'Programa de afiliado; consultor varia por plano (28/12/2026)' },
  { nome: 'Tupperware', percentualSugerido: 26.5, fonte: 'Tupperware, guia oficial do novo consultor (28/12/2026)' },
  { nome: 'DeMillus', percentualSugerido: 24.9, fonte: 'Fontes secundárias, percentual padrão (28/12/2026)' }
];

/** Alias normalizado → chave canônica da marca; e canônica → todas as formas já graváveis. */
const CHAVE_CANONICA_POR_ALIAS = new Map<string, string>();
const FORMAS_POR_CHAVE_CANONICA = new Map<string, string[]>();
for (const marca of MARCAS_CONHECIDAS) {
  const canonica = normalizarTexto(marca.nome);
  const formas = [canonica, ...(marca.aliases ?? []).map((a) => normalizarTexto(a))];
  FORMAS_POR_CHAVE_CANONICA.set(canonica, [...new Set(formas)]);
  for (const forma of formas) CHAVE_CANONICA_POR_ALIAS.set(forma, canonica);
}

/**
 * Chave canônica da marca para comparação e para gravar `marca_chave` novo:
 * nome normalizado (sem maiúsculas/acentos) com alias unificado — "O.U.i Paris"
 * e "O.U.i" têm a mesma chave "o.u.i" (issue #47). Todo casamento de marca por
 * nome passa por aqui, nunca por `normalizarTexto` direto.
 */
export function chaveMarca(nome: string | null | undefined): string {
  const normalizado = normalizarTexto(nome);
  return CHAVE_CANONICA_POR_ALIAS.get(normalizado) ?? normalizado;
}

/**
 * Todas as chaves que a marca pode ter gravadas (canônica + alias antigos),
 * para leitura casar com dado existente gravado com qualquer um dos nomes —
 * ex.: referência antiga com `marca_chave = "o.u.i paris"` continua achável.
 * Escrita nova usa só `chaveMarca`.
 */
export function chavesMarca(nome: string | null | undefined): string[] {
  const canonica = chaveMarca(nome);
  return FORMAS_POR_CHAVE_CANONICA.get(canonica) ?? [canonica];
}

/** Nome de exibição canônico: o da marca conhecida quando o nome/alias casa; senão, o nome como veio. */
export function nomeCanonicoMarca(nome: string | null | undefined): string {
  return marcaConhecida(nome)?.nome ?? (nome ?? '').trim();
}

/** Marca conhecida pelo nome ou alias (sem diferenciar maiúsculas/acentos), ou null. */
export function marcaConhecida(nome: string | null | undefined): MarcaConhecida | null {
  const chave = chaveMarca(nome);
  return MARCAS_CONHECIDAS.find((m) => chaveMarca(m.nome) === chave) ?? null;
}

/**
 * Percentual de referência da marca (e do nível, quando informado e conhecido).
 * Marca desconhecida ou nível desconhecido: null/inicial, nunca um genérico inventado.
 */
export function percentualSugeridoMarca(nome: string | null | undefined, nivel?: string | null): number | null {
  const marca = marcaConhecida(nome);
  if (!marca) return null;
  if (nivel && marca.niveis) {
    const encontrado = marca.niveis.find((n) => normalizarTexto(n.nome) === normalizarTexto(nivel));
    if (encontrado) return encontrado.percentual;
  }
  return marca.percentualSugerido;
}

export function normalizarTexto(texto: string | null | undefined): string {
  return (texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** "59,90", "R$ 1.299,90", "59.90" ou "60" → centavos. Retorna null se não for preço válido (> 0). */
export function converterPrecoParaCentavos(valor: string): number | null {
  let s = valor.replace(/r\$/i, '').replace(/\s/g, '');
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const ultimaVirgula = s.lastIndexOf(',');
  const ultimoPonto = s.lastIndexOf('.');
  if (ultimaVirgula > ultimoPonto) {
    s = s.replace(/\./g, '').replace(',', '.'); // formato brasileiro 1.299,90
  } else if (ultimoPonto > -1 && s.length - ultimoPonto - 1 !== 2) {
    s = s.replace(/\./g, ''); // ponto como milhar: 1.299
  } else {
    s = s.replace(/,/g, '');
  }
  const numero = Number(s);
  if (!Number.isFinite(numero) || numero <= 0) return null;
  return Math.round(numero * 100);
}

/**
 * Lê uma linha por produto, colunas separadas por ";" ou tabulação (como ao copiar de planilha).
 * O código pode ser o da revista (3 a 7 números) ou o de barras (8 a 14 números):
 *   código revista ; código de barras ; nome ; variante ; preço    (5 colunas)
 *   código ; nome ; variante ; preço                              (4 colunas)
 *   código ; nome ; preço   ou   nome ; variante ; preço           (3 colunas)
 *   nome ; preço                                                  (2 colunas)
 * Linhas vazias e cabeçalho são ignorados.
 */
export function interpretarTextoCatalogo(texto: string): { linhas: LinhaCatalogo[]; erros: ErroLinhaCatalogo[] } {
  const linhas: LinhaCatalogo[] = [];
  const erros: ErroLinhaCatalogo[] = [];

  texto.split(/\r?\n/).forEach((bruta, indice) => {
    const conteudo = bruta.trim();
    if (!conteudo) return;
    const partes = conteudo.split(/\t|;/).map((p) => p.trim());
    const preco = converterPrecoParaCentavos(partes[partes.length - 1] ?? '');
    const erro = (motivo: string) => erros.push({ linha: indice + 1, conteudo, motivo });

    if (preco === null) {
      const ehCabecalho = linhas.length === 0 && erros.length === 0 && /pre[cç]o|valor/i.test(conteudo);
      if (!ehCabecalho) erro('Preço ausente ou inválido na última coluna.');
      return;
    }

    let codigos: string[] = [];
    let nome = '';
    let variante: string | null = null;
    if (partes.length >= 5) {
      [codigos, nome, variante] = [[partes[0], partes[1]], partes[2], partes[3] || null];
    } else if (partes.length === 4) {
      [codigos, nome, variante] = [[partes[0]], partes[1], partes[2] || null];
    } else if (partes.length === 3) {
      if (classificarCodigo(partes[0]).tipo !== 'TEXTO') [codigos, nome] = [[partes[0]], partes[1]];
      else [nome, variante] = [partes[0], partes[1] || null];
    } else if (partes.length === 2) {
      nome = partes[0];
    }

    if (!nome) {
      erro('Nome do produto ausente.');
      return;
    }

    let codigoBarras: string | null = null;
    let codigoRevista: string | null = null;
    for (const bruto of codigos) {
      if (!bruto) continue;
      const c = classificarCodigo(bruto);
      if (c.tipo === 'BARRAS' && !codigoBarras) codigoBarras = c.valor;
      else if (c.tipo === 'REVISTA' && !codigoRevista) codigoRevista = c.valor;
      else {
        erro(`Código "${bruto}" inválido: use o da revista (3 a 7 números) ou o de barras (8 a 14 números).`);
        return;
      }
    }
    linhas.push({ codigoBarras, codigoRevista, nome, variante, precoVendaCentavos: preco });
  });

  return { linhas, erros };
}

const chaveNome = (nome: string, variante: string | null) => `${normalizarTexto(nome)}|${normalizarTexto(variante)}`;

/** Decide, para cada linha do catálogo, se o produto será criado, terá o preço atualizado ou ficará igual. */
export function planejarImportacaoCatalogo(existentes: ProdutoCatalogoExistente[], linhas: LinhaCatalogo[]): AcaoCatalogo[] {
  const porCodigo = new Map<string, ProdutoCatalogoExistente>();
  const porRevista = new Map<string, ProdutoCatalogoExistente>();
  const porNome = new Map<string, ProdutoCatalogoExistente>();
  for (const p of existentes) {
    // Espelho + códigos aprendidos: recarga reconhece o produto por qualquer um deles.
    const eans = [p.codigoBarras, ...(p.codigos ?? []).filter((k) => k.tipo === 'EAN').map((k) => k.valor)];
    for (const ean of eans) if (ean) for (const forma of variantesCodigoBarras(ean)) if (!porCodigo.has(forma)) porCodigo.set(forma, p);
    const revistas = [p.codigoRevista, ...(p.codigos ?? []).filter((k) => k.tipo === 'REVISTA').map((k) => k.valor)];
    for (const revista of revistas) if (revista && !porRevista.has(revista)) porRevista.set(revista, p);
    porNome.set(chaveNome(p.nome, p.variante), p);
  }

  // Linhas repetidas no mesmo catálogo: vale a última.
  const unicas = new Map<string, LinhaCatalogo>();
  for (const l of linhas) {
    const chave = l.codigoBarras ? `cod:${l.codigoBarras}` : l.codigoRevista ? `rev:${l.codigoRevista}` : chaveNome(l.nome, l.variante);
    unicas.set(chave, l);
  }

  return [...unicas.values()].map((linha): AcaoCatalogo => {
    const produto =
      (linha.codigoBarras && porCodigo.get(linha.codigoBarras)) ||
      (linha.codigoRevista && porRevista.get(linha.codigoRevista)) ||
      porNome.get(chaveNome(linha.nome, linha.variante));
    if (!produto) return { tipo: 'CRIAR', linha };
    if (produto.precoVendaCentavos !== linha.precoVendaCentavos) {
      return { tipo: 'ATUALIZAR_PRECO', linha, produtoId: produto.id, precoAnteriorCentavos: produto.precoVendaCentavos };
    }
    return { tipo: 'SEM_MUDANCA', linha, produtoId: produto.id };
  });
}

/**
 * Chave estável do produto no catálogo compartilhado. Nunca deriva só do EAN
 * quando há código da revista: se uma carga futura trouxer o EAN de um item
 * que já existia, ele enriquece a mesma referência em vez de duplicá-la.
 * Ordem: código da revista, nome|variante, e só então o código de barras.
 */
export function chaveProdutoCatalogo(linha: Pick<LinhaCatalogo, 'codigoBarras' | 'codigoRevista' | 'nome' | 'variante'>): string {
  if (linha.codigoRevista) return `rev:${linha.codigoRevista}`;
  if (linha.nome?.trim()) return `nome:${chaveNome(linha.nome, linha.variante)}`;
  return linha.codigoBarras ? `cod:${linha.codigoBarras}` : `nome:${chaveNome(linha.nome, linha.variante)}`;
}

/**
 * Todas as chaves que uma linha pode ter tido em cargas anteriores (identidade
 * antiga derivada do EAN inclusive), para achar a referência existente antes
 * de criar outra. Quem procura deve tentar também codigo_revista/codigo_barras.
 */
export function chavesCandidatasCatalogo(linha: Pick<LinhaCatalogo, 'codigoBarras' | 'codigoRevista' | 'nome' | 'variante'>): string[] {
  const chaves = new Set<string>([chaveProdutoCatalogo(linha), `nome:${chaveNome(linha.nome, linha.variante)}`]);
  if (linha.codigoRevista) chaves.add(`rev:${linha.codigoRevista}`);
  if (linha.codigoBarras) for (const forma of variantesCodigoBarras(linha.codigoBarras)) chaves.add(`cod:${forma}`);
  return [...chaves];
}

/**
 * Produto já cadastrado que corresponde a um item do catálogo, pela mesma regra da importação:
 * código de barras (em qualquer forma equivalente), depois código da revista e, por último,
 * nome + variante normalizados. Sem correspondência, devolve null.
 */
export function acharProdutoDaLinha<T extends Omit<ProdutoCatalogoExistente, 'precoVendaCentavos'>>(
  existentes: T[],
  linha: Pick<LinhaCatalogo, 'codigoBarras' | 'codigoRevista' | 'nome' | 'variante'>
): T | null {
  if (linha.codigoBarras) {
    const formas = variantesCodigoBarras(linha.codigoBarras);
    const porCodigo = existentes.find(
      (p) => (!!p.codigoBarras && formas.includes(p.codigoBarras)) || (p.codigos ?? []).some((k) => k.tipo === 'EAN' && formas.includes(k.valor))
    );
    if (porCodigo) return porCodigo;
  }
  if (linha.codigoRevista) {
    const porRevista = existentes.find(
      (p) => p.codigoRevista === linha.codigoRevista || (p.codigos ?? []).some((k) => k.tipo === 'REVISTA' && k.valor === linha.codigoRevista)
    );
    if (porRevista) return porRevista;
  }
  const chave = chaveNome(linha.nome, linha.variante);
  return existentes.find((p) => chaveNome(p.nome, p.variante) === chave) ?? null;
}
