import type { Prisma, PrismaClient, ProdutoCodigo } from '@prisma/client';
import {
  classificarCodigo,
  digitoVerificadorValido,
  gerarUuidV7,
  limparCodigoRevista,
  variantesCodigoBarras,
  type TipoCodigoProduto
} from '@consultorasync/core';

/**
 * Múltiplos códigos por produto e vínculo aprendido (issues #17/#18).
 *
 * O catálogo inicial veio só com código da revista, sem EAN: bipar a embalagem
 * nunca achava o produto. Agora o produto guarda todos os códigos conhecidos
 * (produto_codigos) e aprende o EAN quando a revendedora confirma "é este
 * aqui?" no leitor ou toca no item pendente na conferência da caixa.
 * `Produto.codigo_barras`/`codigo_revista` seguem como espelho do código
 * principal de cada tipo (telas e buscas antigas continuam valendo).
 *
 * Isolamento: tudo aqui filtra por operacao_id explicitamente, além da
 * extensão tenant. EAN e código interno são únicos na operação; código da
 * revista e SKU da marca se repetem entre marcas e podem listar >1 produto.
 */

export type { TipoCodigoProduto };
export type FonteCodigo = 'CADASTRO' | 'CATALOGO' | 'VINCULO_BIPAGEM' | 'CONFERENCIA_CAIXA' | 'BACKFILL';

type Db = PrismaClient | Prisma.TransactionClient;

export class ErroCodigoProduto extends Error {
  constructor(
    public status: number,
    public tipo: string,
    public titulo: string,
    mensagem: string
  ) {
    super(mensagem);
  }
}

const TIPOS: TipoCodigoProduto[] = ['EAN', 'REVISTA', 'SKU_MARCA', 'INTERNO'];

/** Normaliza e valida um código conforme o tipo. Lança ErroCodigoProduto (400) se inválido. */
export function normalizarCodigoProduto(tipoBruto: string | null | undefined, valorBruto: string | null | undefined): { tipo: TipoCodigoProduto; valor: string } {
  const bruto = (valorBruto ?? '').trim();
  if (!bruto) throw new ErroCodigoProduto(400, 'CODIGO_VAZIO', 'Código vazio', 'Informe o código que foi bipado ou digitado.');

  let tipo = (tipoBruto ?? '').trim().toUpperCase() as TipoCodigoProduto;
  if (!tipo) {
    const c = classificarCodigo(bruto);
    tipo = c.tipo === 'BARRAS' ? 'EAN' : c.tipo === 'REVISTA' ? 'REVISTA' : 'INTERNO';
  }
  if (!TIPOS.includes(tipo)) {
    throw new ErroCodigoProduto(400, 'TIPO_CODIGO_INVALIDO', 'Tipo de código inválido', 'O tipo deve ser EAN, REVISTA, SKU_MARCA ou INTERNO.');
  }

  if (tipo === 'EAN') {
    const c = classificarCodigo(bruto);
    if (c.tipo !== 'BARRAS') {
      throw new ErroCodigoProduto(400, 'EAN_INVALIDO', 'Código de barras inválido', 'O código de barras da embalagem tem de 8 a 14 números.');
    }
    if (![8, 12, 13, 14].includes(c.valor.length)) {
      throw new ErroCodigoProduto(400, 'EAN_INVALIDO', 'Código de barras inválido', 'Este código não tem o tamanho de um EAN/UPC/GTIN (8, 12, 13 ou 14 números). Confira a leitura.');
    }
    if (!digitoVerificadorValido(c.valor)) {
      throw new ErroCodigoProduto(400, 'EAN_DIGITO_INVALIDO', 'Código com erro', 'Este código de barras parece ter um número errado (dígito verificador). Confira a embalagem e tente de novo.');
    }
    return { tipo, valor: c.valor };
  }
  if (tipo === 'REVISTA') {
    const valor = limparCodigoRevista(bruto);
    if (!valor) throw new ErroCodigoProduto(400, 'REVISTA_INVALIDO', 'Código da revista inválido', 'O código da revista tem de 3 a 7 números.');
    return { tipo, valor };
  }
  // SKU da marca / código interno: texto curto, guardado em maiúsculas.
  const valor = bruto.replace(/\s+/g, ' ').toUpperCase();
  if (valor.length > 64 || [...valor].some((ch) => ch.charCodeAt(0) < 32)) {
    throw new ErroCodigoProduto(400, 'CODIGO_INVALIDO', 'Código inválido', 'Este código é longo demais ou tem caracteres inválidos.');
  }
  return { tipo, valor };
}

/** EAN e código interno são únicos na operação; revista/SKU se repetem entre marcas. */
export function chaveUnicaCodigo(tipo: TipoCodigoProduto, valor: string): string | null {
  return tipo === 'EAN' || tipo === 'INTERNO' ? `${tipo}:${valor}` : null;
}

/** Valores equivalentes a procurar para este código (variantes UPC/EAN/GTIN-14 no EAN). */
function valoresEquivalentes(tipo: TipoCodigoProduto, valor: string): string[] {
  return tipo === 'EAN' ? variantesCodigoBarras(valor) : [valor];
}

/** Filtro de produto_codigos para uma entrada bipada/digitada (null se não é código). */
export function filtroCodigosParaEntrada(entrada: string, operacaoId: string): Prisma.ProdutoCodigoWhereInput | null {
  const c = classificarCodigo(entrada);
  if (c.tipo === 'BARRAS') return { operacao_id: operacaoId, tipo: 'EAN', valor: { in: variantesCodigoBarras(c.valor) } };
  if (c.tipo === 'REVISTA') return { operacao_id: operacaoId, tipo: 'REVISTA', valor: c.valor };
  const texto = c.valor.trim().toUpperCase();
  if (!texto) return null;
  return { operacao_id: operacaoId, tipo: { in: ['SKU_MARCA', 'INTERNO'] }, valor: texto };
}

/**
 * Filtro de Produto para uma entrada bipada/digitada: espelho antigo OU
 * qualquer código guardado/aprendido. É a busca que o leitor e a conferência usam.
 */
export function filtroProdutoPorCodigo(entrada: string, operacaoId: string): Prisma.ProdutoWhereInput | null {
  const c = classificarCodigo(entrada);
  const codigos = filtroCodigosParaEntrada(entrada, operacaoId);
  if (!codigos) return null;
  if (c.tipo === 'BARRAS') {
    return { OR: [{ codigo_barras: { in: variantesCodigoBarras(c.valor) } }, { codigos: { some: codigos } }] };
  }
  if (c.tipo === 'REVISTA') {
    return { OR: [{ codigo_revista: c.valor }, { codigos: { some: codigos } }] };
  }
  return { codigos: { some: codigos } };
}

export function codigoParaDTO(c: ProdutoCodigo) {
  return { id: c.id, tipo: c.tipo, valor: c.valor, fonte: c.fonte, criado_em: c.criado_em.toISOString() };
}

interface RegistrarOpcoes {
  operacaoId: string;
  produtoId: string;
  tipo: TipoCodigoProduto;
  valor: string;
  fonte: FonteCodigo;
  /**
   * Cadastro/catálogo: se o EAN já estiver em outro produto (duplicidade
   * antiga), guarda sem chave única em vez de barrar — a busca lista os dois,
   * como hoje. No vínculo aprendido o padrão é barrar com erro claro.
   */
  permitirDuplicado?: boolean;
}

/**
 * Guarda um código para o produto (idempotente) e espelha em
 * codigo_barras/codigo_revista quando o espelho está vazio. Nunca apaga
 * código existente: recarga de catálogo só adiciona.
 */
export async function registrarCodigo(db: Db, op: RegistrarOpcoes): Promise<{ codigo: ProdutoCodigo; criado: boolean }> {
  const produto = await db.produto.findFirst({
    where: { id: op.produtoId, operacao_id: op.operacaoId },
    select: { id: true, nome: true, variante: true, codigo_barras: true, codigo_revista: true }
  });
  if (!produto) {
    throw new ErroCodigoProduto(404, 'PRODUTO_NAO_ENCONTRADO', 'Produto não encontrado', 'Este produto não existe ou não pertence a esta operação.');
  }

  const valores = valoresEquivalentes(op.tipo, op.valor);
  const existentes = await db.produtoCodigo.findMany({
    where: { operacao_id: op.operacaoId, tipo: op.tipo, valor: { in: valores } },
    include: { produto: { select: { id: true, nome: true, variante: true } } }
  });
  const doProprio = existentes.find((c) => c.produto_id === op.produtoId);
  if (doProprio) return { codigo: doProprio, criado: false };

  const unico = op.tipo === 'EAN' || op.tipo === 'INTERNO';
  let conflito = unico ? existentes.find((c) => c.produto_id !== op.produtoId) : undefined;
  let nomeConflito = conflito ? `${conflito.produto.nome}${conflito.produto.variante ? ` — ${conflito.produto.variante}` : ''}` : null;

  // Espelho legado ainda sem linha em produto_codigos (ex.: produto criado antes do backfill).
  if (unico && !conflito && op.tipo === 'EAN') {
    const legado = await db.produto.findFirst({
      where: { operacao_id: op.operacaoId, id: { not: op.produtoId }, codigo_barras: { in: valores } },
      select: { nome: true, variante: true }
    });
    if (legado) {
      conflito = existentes[0]; // só para marcar que há conflito
      nomeConflito = `${legado.nome}${legado.variante ? ` — ${legado.variante}` : ''}`;
    }
  }

  if (conflito && !op.permitirDuplicado) {
    throw new ErroCodigoProduto(
      409,
      'CODIGO_EM_OUTRO_PRODUTO',
      'Código já vinculado',
      `O código ${op.valor} já está vinculado a "${nomeConflito}". Se ele foi vinculado errado, desfaça o vínculo naquele produto antes de vincular aqui.`
    );
  }

  let codigo: ProdutoCodigo;
  try {
    codigo = await db.produtoCodigo.create({
      data: {
        id: gerarUuidV7(),
        operacao_id: op.operacaoId,
        produto_id: op.produtoId,
        tipo: op.tipo,
        valor: op.valor,
        chave_unica: conflito ? null : chaveUnicaCodigo(op.tipo, op.valor),
        fonte: op.fonte
      }
    });
  } catch (e) {
    // Corrida com outro vínculo do mesmo código: a chave única barra no banco.
    if ((e as { code?: string }).code === 'P2002' && !op.permitirDuplicado) {
      throw new ErroCodigoProduto(
        409,
        'CODIGO_EM_OUTRO_PRODUTO',
        'Código já vinculado',
        `O código ${op.valor} já está vinculado a outro produto desta operação.`
      );
    }
    throw e;
  }

  // Espelho do código principal: só preenche se estiver vazio (não troca o principal sozinho).
  if (op.tipo === 'EAN' && !produto.codigo_barras) {
    await db.produto.updateMany({ where: { id: op.produtoId, operacao_id: op.operacaoId }, data: { codigo_barras: op.valor } });
  } else if (op.tipo === 'REVISTA' && !produto.codigo_revista) {
    await db.produto.updateMany({ where: { id: op.produtoId, operacao_id: op.operacaoId }, data: { codigo_revista: op.valor } });
  }

  return { codigo, criado: true };
}

/**
 * Garante linhas em produto_codigos para os códigos do espelho (cadastro,
 * edição, materialização do catálogo, carga de ciclo). Só adiciona; nunca
 * remove código aprendido. Código fora do padrão vira INTERNO, como no backfill.
 */
export async function sincronizarCodigosDoEspelho(
  db: Db,
  operacaoId: string,
  produto: { id: string; codigo_barras?: string | null; codigo_revista?: string | null },
  fonte: FonteCodigo
): Promise<void> {
  const barras = produto.codigo_barras?.trim();
  if (barras) {
    const c = classificarCodigo(barras);
    if (c.tipo === 'BARRAS') {
      // Sem exigir dígito verificador aqui: é código já aceito no cadastro/catálogo.
      await registrarCodigo(db, { operacaoId, produtoId: produto.id, tipo: 'EAN', valor: c.valor, fonte, permitirDuplicado: true });
    } else {
      await registrarCodigo(db, { operacaoId, produtoId: produto.id, tipo: 'INTERNO', valor: barras.toUpperCase(), fonte, permitirDuplicado: true });
    }
  }
  const revista = produto.codigo_revista ? limparCodigoRevista(produto.codigo_revista) : null;
  if (revista) {
    await registrarCodigo(db, { operacaoId, produtoId: produto.id, tipo: 'REVISTA', valor: revista, fonte, permitirDuplicado: true });
  }
}

/** Desfaz um vínculo: apaga a linha e, se ela era o espelho, promove outro código do tipo (ou limpa). */
export async function removerCodigo(db: Db, operacaoId: string, produtoId: string, codigoId: string): Promise<ProdutoCodigo> {
  const codigo = await db.produtoCodigo.findFirst({ where: { id: codigoId, operacao_id: operacaoId, produto_id: produtoId } });
  if (!codigo) {
    throw new ErroCodigoProduto(404, 'CODIGO_NAO_ENCONTRADO', 'Código não encontrado', 'Este código não está vinculado a este produto nesta operação.');
  }
  await db.produtoCodigo.deleteMany({ where: { id: codigo.id, operacao_id: operacaoId } });

  if (codigo.tipo === 'EAN' || codigo.tipo === 'REVISTA') {
    const campo = codigo.tipo === 'EAN' ? 'codigo_barras' : 'codigo_revista';
    const produto = await db.produto.findFirst({ where: { id: produtoId, operacao_id: operacaoId }, select: { codigo_barras: true, codigo_revista: true } });
    if (produto && produto[campo] === codigo.valor) {
      const proximo = await db.produtoCodigo.findFirst({
        where: { operacao_id: operacaoId, produto_id: produtoId, tipo: codigo.tipo },
        orderBy: [{ criado_em: 'asc' }, { id: 'asc' }]
      });
      await db.produto.updateMany({
        where: { id: produtoId, operacao_id: operacaoId },
        data: { [campo]: proximo?.valor ?? null }
      });
    }
  }
  return codigo;
}
