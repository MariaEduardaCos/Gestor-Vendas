import type { Prisma, PrismaClient, ProdutoReferencia } from '@prisma/client';
import {
  Produto,
  acharProdutoDaLinha,
  chaveMarca,
  chavesMarca,
  classificarCodigo,
  gerarUuidV7,
  nomeCanonicoMarca,
  percentualSugeridoMarca,
  variantesCodigoBarras
} from '@consultorasync/core';
import { imagemSegura } from './consulta-online.js';
import { produtoParaDTO } from './produto-dto.js';
import { ehCustoRealOuManual, percentualEfetivoMarca } from './custo-produto.js';
import { ErroCodigoProduto, normalizarCodigoProduto, registrarCodigo, sincronizarCodigosDoEspelho } from './produto-codigos.js';

/**
 * Catálogo virtual: a revendedora navega pelo catálogo da campanha das marcas que revende
 * sem que nada seja copiado para a conta dela. O produto só passa a existir na conta
 * (materializado) quando ela o usa: adiciona estoque, encomenda ou pede à marca.
 * Assim o catálogo está sempre na campanha atual, sem nenhuma sincronização.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export const LIMITE_SUGESTOES_PADRAO = 30;
export const LIMITE_SUGESTOES_MAXIMO = 60;

// Prioridade máxima da foto do catálogo sobre upload próprio (#29).
import { fotoDoCiclo } from './foto-catalogo-prioridade.js';

interface MarcaDaConta {
  id: string;
  nome: string;
  /** Chave canônica da marca (alias unificado, issue #47); ProdutoReferencia.marca_chave pode ter a forma antiga. */
  chave: string;
  /** Todas as marcas da conta com esta chave (duplicada antiga "O.U.i" + "O.U.i Paris" não duplica produto). */
  ids: string[];
}

interface ProdutoCandidato {
  id: string;
  marcaId: string | null;
  nome: string;
  variante: string | null;
  codigoBarras: string | null;
  codigoRevista: string | null;
  codigos: Array<{ tipo: 'EAN' | 'REVISTA' | 'SKU_MARCA' | 'INTERNO'; valor: string }>;
}

export class ReferenciaNaoEncontrada extends Error {
  constructor() {
    super('Este produto não está mais no catálogo.');
  }
}

/** Marcas da conta, uma por nome normalizado (é por ele que o catálogo é ligado à marca). */
async function marcasDaConta(db: Db, operacaoId: string): Promise<MarcaDaConta[]> {
  const marcas = await db.marca.findMany({
    where: { operacao_id: operacaoId },
    select: { id: true, nome: true },
    orderBy: [{ criado_em: 'asc' }, { id: 'asc' }]
  });
  const porChave = new Map<string, MarcaDaConta>();
  for (const m of marcas) {
    const chave = chaveMarca(m.nome);
    if (!chave) continue;
    const existente = porChave.get(chave);
    if (existente) existente.ids.push(m.id);
    else porChave.set(chave, { id: m.id, nome: m.nome, chave, ids: [m.id] });
  }
  return [...porChave.values()];
}

/**
 * Parte do catálogo da marca que vale agora (mesma regra de referenciasDaCampanhaAtual):
 * a campanha oficial mais recente; sem carga oficial, o que as revendedoras compartilharam.
 */
async function filtroCampanhaAtual(db: Db, marcaChave: string): Promise<Prisma.ProdutoReferenciaWhereInput> {
  // Aceita referência gravada com alias antigo ("o.u.i paris") e com a chave canônica (issue #47).
  const chaves = { in: chavesMarca(marcaChave) };
  const oficial = await db.produtoReferencia.findFirst({
    where: { marca_chave: chaves, origem: 'OFICIAL' },
    orderBy: { atualizado_em: 'desc' },
    select: { ciclo: true }
  });
  return oficial ? { marca_chave: chaves, origem: 'OFICIAL', ciclo: oficial.ciclo } : { marca_chave: chaves };
}

/** Busca por código de barras, código da revista ou palavras do nome/variante (todas precisam aparecer). */
function filtroBusca(termo: string): Prisma.ProdutoReferenciaWhereInput | null {
  const c = classificarCodigo(termo);
  if (c.tipo === 'BARRAS') return { codigo_barras: { in: variantesCodigoBarras(c.valor) } };
  if (c.tipo === 'REVISTA') return { OR: [{ codigo_revista: c.valor }, { nome: { contains: c.valor } }] };
  const palavras = c.valor.split(/\s+/).filter(Boolean).slice(0, 6);
  if (palavras.length === 0) return null;
  return {
    AND: palavras.map((p) => ({
      OR: [
        { nome: { contains: p, mode: 'insensitive' as const } },
        { variante: { contains: p, mode: 'insensitive' as const } }
      ]
    }))
  };
}

/** Produtos da conta que podem corresponder a estes itens do catálogo (filtro largo; a regra fina é acharProdutoDaLinha). */
async function produtosCandidatos(
  db: Db,
  operacaoId: string,
  marcaIds: string[],
  refs: ProdutoReferencia[]
): Promise<ProdutoCandidato[]> {
  if (refs.length === 0 || marcaIds.length === 0) return [];
  const barras = refs.flatMap((r) => (r.codigo_barras ? variantesCodigoBarras(r.codigo_barras) : []));
  const revistas = refs.flatMap((r) => (r.codigo_revista ? [r.codigo_revista] : []));
  const produtos = await db.produto.findMany({
    where: {
      operacao_id: operacaoId,
      marca_id: { in: marcaIds },
      OR: [
        ...(barras.length ? [{ codigo_barras: { in: barras } }] : []),
        ...(revistas.length ? [{ codigo_revista: { in: revistas } }] : []),
        // Código aprendido na bipagem/conferência também reconhece o produto.
        ...(barras.length ? [{ codigos: { some: { operacao_id: operacaoId, tipo: 'EAN', valor: { in: barras } } } }] : []),
        ...(revistas.length ? [{ codigos: { some: { operacao_id: operacaoId, tipo: 'REVISTA', valor: { in: revistas } } } }] : []),
        { nome: { in: refs.map((r) => r.nome), mode: 'insensitive' as const } }
      ]
    },
    select: { id: true, marca_id: true, nome: true, variante: true, codigo_barras: true, codigo_revista: true, codigos: { select: { tipo: true, valor: true } } }
  });
  return produtos.map((p) => ({
    id: p.id,
    marcaId: p.marca_id,
    nome: p.nome,
    variante: p.variante,
    codigoBarras: p.codigo_barras,
    codigoRevista: p.codigo_revista,
    codigos: p.codigos as ProdutoCandidato['codigos']
  }));
}

const linhaDaReferencia = (r: ProdutoReferencia) => ({
  codigoBarras: r.codigo_barras,
  codigoRevista: r.codigo_revista,
  nome: r.nome,
  variante: r.variante
});

export interface OpcoesSugestoes {
  /** Nome, código de barras ou código da revista. */
  q?: string;
  /** Só uma marca da conta. */
  marcaId?: string;
  pagina?: number;
  limite?: number;
}

/**
 * Catálogo da campanha atual das marcas da conta, na ordem da vitrine de cada marca.
 * Cada item diz se a revendedora já tem o produto (produto_id). Devolve null se a marca
 * pedida não for desta conta.
 */
export async function listarSugestoes(db: PrismaClient, operacaoId: string, opcoes: OpcoesSugestoes) {
  const pagina = Math.max(1, Math.floor(opcoes.pagina ?? 1) || 1);
  const limite = Math.min(LIMITE_SUGESTOES_MAXIMO, Math.max(1, Math.floor(opcoes.limite ?? LIMITE_SUGESTOES_PADRAO) || LIMITE_SUGESTOES_PADRAO));

  const todas = await marcasDaConta(db, operacaoId);
  if (opcoes.marcaId && !todas.some((m) => m.ids.includes(opcoes.marcaId!))) return null;

  const porMarca = await Promise.all(
    todas.map(async (marca) => {
      const filtro = await filtroCampanhaAtual(db, marca.chave);
      return { marca, filtro, produtos: await db.produtoReferencia.count({ where: filtro }) };
    })
  );
  const marcas = porMarca.map((m) => ({ id: m.marca.id, nome: m.marca.nome, produtos: m.produtos }));

  const escolhidas = porMarca.filter((m) => m.produtos > 0 && (!opcoes.marcaId || m.marca.ids.includes(opcoes.marcaId)));

  // Produtos que ela já tem na conta e casam com a busca (código ou nome): a tela
  // precisa mostrar "já está no seu estoque" em vez de "nada no catálogo" quando o
  // código existe na conta mas não está na campanha atual do catálogo de referência.
  const termo = opcoes.q?.trim() ?? '';
  const seusProdutos = termo ? await buscarProdutosDaConta(db, operacaoId, termo, opcoes.marcaId) : [];

  if (escolhidas.length === 0) return { itens: [], seus_produtos: seusProdutos, total: 0, pagina, limite, tem_mais: false, marcas };

  const busca = termo ? filtroBusca(termo) : null;
  // Busca por código exato procura em todos os ciclos, não só na campanha atual:
  // código da revista de ciclo anterior continua identificando o produto.
  const buscaPorCodigo = termo ? classificarCodigo(termo).tipo !== 'TEXTO' : false;
  const filtroMarcas: Prisma.ProdutoReferenciaWhereInput = buscaPorCodigo
    ? { marca_chave: { in: escolhidas.flatMap((m) => chavesMarca(m.marca.chave)) } }
    : { OR: escolhidas.map((m) => m.filtro) };
  const where: Prisma.ProdutoReferenciaWhereInput = {
    AND: [filtroMarcas, ...(busca ? [busca] : [])]
  };

  const [total, refs] = await Promise.all([
    db.produtoReferencia.count({ where }),
    db.produtoReferencia.findMany({
      where,
      // Vitrine das marcas intercalada (1º de cada marca, depois o 2º...), como na revista
      orderBy: [{ posicao: { sort: 'asc', nulls: 'last' } }, { nome: 'asc' }, { id: 'asc' }],
      skip: (pagina - 1) * limite,
      take: limite
    })
  ]);

  const marcaPorChave = new Map(todas.map((m) => [m.chave, m]));
  const candidatos = await produtosCandidatos(db, operacaoId, todas.flatMap((m) => m.ids), refs);

  const itens = refs.map((r) => {
    const marca = marcaPorChave.get(chaveMarca(r.marca_chave))!;
    const produto = acharProdutoDaLinha(
      candidatos.filter((p) => p.marcaId !== null && marca.ids.includes(p.marcaId)),
      linhaDaReferencia(r)
    );
    return {
      referencia_id: r.id,
      marca_id: marca.id,
      marca_nome: marca.nome,
      nome: r.nome,
      variante: r.variante,
      codigo_barras: r.codigo_barras,
      codigo_revista: r.codigo_revista,
      imagem_url: imagemSegura(r.imagem_url),
      preco_sugerido_centavos: r.preco_sugerido_centavos,
      ciclo: r.ciclo,
      oficial: r.origem === 'OFICIAL',
      produto_id: produto?.id ?? null
    };
  });

  return { itens, seus_produtos: seusProdutos, total, pagina, limite, tem_mais: pagina * limite < total, marcas };
}

/** Produtos da própria conta que casam com o termo: qualquer código guardado ou o nome. */
async function buscarProdutosDaConta(db: Db, operacaoId: string, termo: string, marcaId?: string) {
  const c = classificarCodigo(termo);
  const porCodigo: Prisma.ProdutoWhereInput[] =
    c.tipo === 'BARRAS'
      ? [
          { codigo_barras: { in: variantesCodigoBarras(c.valor) } },
          { codigos: { some: { operacao_id: operacaoId, tipo: 'EAN', valor: { in: variantesCodigoBarras(c.valor) } } } }
        ]
      : c.tipo === 'REVISTA'
        ? [
            { codigo_revista: c.valor },
            { codigos: { some: { operacao_id: operacaoId, tipo: 'REVISTA', valor: c.valor } } }
          ]
        : [
            { codigos: { some: { operacao_id: operacaoId, valor: { equals: c.valor, mode: 'insensitive' as const } } } },
            { nome: { contains: c.valor, mode: 'insensitive' as const } },
            { variante: { contains: c.valor, mode: 'insensitive' as const } }
          ];
  const produtos = await db.produto.findMany({
    where: {
      operacao_id: operacaoId,
      ...(marcaId ? { marca_id: marcaId } : {}),
      OR: porCodigo
    },
    include: { marca: true, itens_estoque: true, codigos: true },
    orderBy: [{ nome: 'asc' }, { id: 'asc' }],
    take: 10
  });
  return produtos.map((p) => produtoParaDTO(p));
}

export interface SessaoUso {
  operacaoId: string;
  operadorId: string;
  operadorNome: string;
}

/**
 * Traz um item do catálogo para a conta: devolve o produto que ela já tem (mesmo código de
 * barras, código da revista ou nome e variante) ou cadastra um novo com foto, códigos e o preço
 * da campanha. Se a marca ainda não estiver na conta, ela é adicionada. Chamar de novo é seguro.
 */
/** Guarda o código bipado no produto usado; conflito com outro produto não barra o uso. */
async function aprenderCodigoBipado(
  tx: Prisma.TransactionClient,
  operacaoId: string,
  produtoId: string,
  codigo: { tipo: 'EAN' | 'REVISTA' | 'SKU_MARCA' | 'INTERNO'; valor: string } | null
): Promise<boolean> {
  if (!codigo) return false;
  try {
    await registrarCodigo(tx as unknown as PrismaClient, {
      operacaoId, produtoId, tipo: codigo.tipo, valor: codigo.valor, fonte: 'VINCULO_BIPAGEM'
    });
    return true;
  } catch (e) {
    // EAN já vinculado a outro produto da operação: o uso da sugestão continua,
    // mas o código segue apontando para o produto antigo (busca não fica ambígua).
    if (e instanceof ErroCodigoProduto && e.status === 409) return false;
    throw e;
  }
}

export async function usarReferencia(db: PrismaClient, sessao: SessaoUso, referenciaId: string, codigoBipado?: string | null) {
  // Código que ela bipou/digitou para chegar aqui (ex.: EAN da embalagem).
  // A referência do catálogo costuma vir sem EAN; sem guardar o código bipado,
  // o produto entra na conta mas continua não sendo achado pela embalagem.
  const codigoParaAprender = codigoBipado?.trim() ? normalizarCodigoProduto(null, codigoBipado) : null;
  const ref = await db.produtoReferencia.findUnique({ where: { id: referenciaId } });
  if (!ref) throw new ReferenciaNaoEncontrada();

  return db.$transaction(async (tx) => {
    const daConta = (await marcasDaConta(tx, sessao.operacaoId)).find((m) => m.chave === chaveMarca(ref.marca_chave));
    const marca =
      (daConta && (await tx.marca.findFirst({ where: { id: daConta.id, operacao_id: sessao.operacaoId } }))) ||
      (await tx.marca.create({
        // Marca conhecida já nasce com o percentual de referência dela (issues #32/#43):
        // sem isso o produto do catálogo entrava sem custo estimado.
        // Nome canônico (issue #47): referência "O.U.i Paris" cria a marca "O.U.i", já com o percentual dela.
        data: { id: gerarUuidV7(), operacao_id: sessao.operacaoId, nome: nomeCanonicoMarca(ref.marca_nome), percentual_padrao: percentualSugeridoMarca(ref.marca_nome) }
      }));
    const marcaNova = !daConta;

    const existente = acharProdutoDaLinha(
      await produtosCandidatos(tx, sessao.operacaoId, daConta?.ids ?? [marca.id], [ref]),
      linhaDaReferencia(ref)
    );
    if (existente) {
      // Enriquece com os códigos da referência que faltarem (só adiciona; o
      // EAN aprendido na bipagem/conferência nunca é apagado aqui).
      await sincronizarCodigosDoEspelho(
        tx as unknown as PrismaClient,
        sessao.operacaoId,
        { id: existente.id, codigo_barras: ref.codigo_barras, codigo_revista: ref.codigo_revista },
        'CATALOGO'
      );
      // Foto do catálogo tem prioridade máxima sobre upload próprio (#29):
      // o upload fica preservado em imagem_anterior_url. Foto aprendida é mantida.
      const atualFoto = await tx.produto.findFirst({ where: { id: existente.id, operacao_id: sessao.operacaoId } });
      if (
        atualFoto &&
        imagemSegura(ref.imagem_url) &&
        (!atualFoto.imagem_url || atualFoto.imagem_url === imagemSegura(ref.imagem_url) || atualFoto.imagem_origem === 'UPLOAD')
      ) {
        await tx.produto.updateMany({
          where: { id: atualFoto.id, operacao_id: sessao.operacaoId },
          data: fotoDoCiclo(atualFoto, imagemSegura(ref.imagem_url))
        });
      }
      const codigoVinculado = await aprenderCodigoBipado(tx, sessao.operacaoId, existente.id, codigoParaAprender);
      // Custo estimado acompanha a comissão atual da marca (issue #43): produto que ela já
      // tinha sem custo (ou com estimativa velha) ganha a estimativa ao ser usado do catálogo.
      // Custo informado manualmente nunca é sobrescrito.
      const atual = await tx.produto.findFirst({ where: { id: existente.id, operacao_id: sessao.operacaoId } });
      if (atual && !ehCustoRealOuManual(atual.proveniencia_custo)) {
        const percentual = percentualEfetivoMarca(marca);
        if (percentual !== null) {
          if (marca.percentual_padrao === null) {
            await tx.marca.updateMany({ where: { id: marca.id, operacao_id: sessao.operacaoId }, data: { percentual_padrao: percentual } });
          }
          const { custoCentavos, provenienciaCusto } = Produto.calcularCusto(atual.preco_venda_centavos, { percentualDescontoMarca: percentual });
          if (custoCentavos !== atual.custo_centavos || provenienciaCusto !== atual.proveniencia_custo) {
            await tx.produto.updateMany({
              where: { id: atual.id, operacao_id: sessao.operacaoId },
              data: { custo_centavos: custoCentavos, proveniencia_custo: provenienciaCusto }
            });
          }
        }
      }
      const produto = await tx.produto.findFirst({
        where: { id: existente.id, operacao_id: sessao.operacaoId },
        include: { marca: true, itens_estoque: true, codigos: true }
      });
      return { produto: produtoParaDTO(produto!), criado: false, codigoVinculado };
    }

    const percentualNovo = percentualEfetivoMarca(marca);
    if (marca.percentual_padrao === null && percentualNovo !== null) {
      await tx.marca.updateMany({ where: { id: marca.id, operacao_id: sessao.operacaoId }, data: { percentual_padrao: percentualNovo } });
      marca.percentual_padrao = percentualNovo;
    }
    const dominio = new Produto({
      operacaoId: sessao.operacaoId,
      marcaId: marca.id,
      nome: ref.nome,
      variante: ref.variante,
      codigoBarras: ref.codigo_barras,
      codigoRevista: ref.codigo_revista,
      precoVendaCentavos: ref.preco_sugerido_centavos,
      percentualDescontoMarca: percentualNovo
    });
    const produto = await tx.produto.create({
      data: {
        id: dominio.id,
        operacao_id: sessao.operacaoId,
        marca_id: marca.id,
        nome: dominio.nome,
        variante: dominio.variante,
        codigo_barras: dominio.codigoBarras,
        codigo_revista: dominio.codigoRevista,
        imagem_url: imagemSegura(ref.imagem_url),
        imagem_origem: imagemSegura(ref.imagem_url) ? 'CATALOGO' : null,
        preco_venda_centavos: dominio.precoVendaCentavos,
        custo_centavos: dominio.custoCentavos,
        proveniencia_custo: dominio.provenienciaCusto,
        ciclo_catalogo: ref.ciclo
      },
      include: { marca: true, itens_estoque: true }
    });
    await sincronizarCodigosDoEspelho(
      tx as unknown as PrismaClient,
      sessao.operacaoId,
      { id: produto.id, codigo_barras: produto.codigo_barras, codigo_revista: produto.codigo_revista },
      'CATALOGO'
    );

    const codigoVinculado = await aprenderCodigoBipado(tx, sessao.operacaoId, produto.id, codigoParaAprender);

    await tx.registroAuditoria.create({
      data: {
        id: gerarUuidV7(),
        operacao_id: sessao.operacaoId,
        operador_id: sessao.operadorId,
        operador_nome: sessao.operadorNome,
        acao: 'CADASTRAR_PRODUTO',
        detalhes: `Produto do catálogo ${ref.ciclo} da marca ${marca.nome}${marcaNova ? ' (marca adicionada à conta)' : ''}: ${produto.nome}${produto.variante ? ` (${produto.variante})` : ''} - Preço: ${dominio.precoVendaFormatado} (ID: ${produto.id})`,
        criado_em: new Date()
      }
    });

    const codigos = await tx.produtoCodigo.findMany({ where: { operacao_id: sessao.operacaoId, produto_id: produto.id } });
    const produtoFinal = await tx.produto.findFirst({ where: { id: produto.id, operacao_id: sessao.operacaoId }, include: { marca: true, itens_estoque: true, codigos: true } });
    return { produto: produtoParaDTO(produtoFinal ?? { ...produto, codigos }), criado: true, codigoVinculado };
  });
}
