import type { Prisma, PrismaClient, ProdutoReferencia } from '@prisma/client';
import { chaveMarca, chaveProdutoCatalogo, chavesCandidatasCatalogo, chavesMarca, gerarUuidV7, variantesCodigoBarras, type LinhaCatalogo } from '@consultorasync/core';

export interface ResumoCargaOficial {
  marca: string;
  ciclo: string;
  criados: number;
  atualizados: number;
  total: number;
}

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Acha a referência que já existe para esta linha, por qualquer identidade que
 * ela já tenha tido: chave atual ou antiga (inclusive a derivada do EAN),
 * código da revista ou código de barras em forma equivalente. É o que impede
 * duplicar a referência quando uma carga futura traz o EAN de um item que
 * nasceu só com código da revista (#17/#18).
 */
export async function acharReferenciaExistente(
  db: Db,
  marcaChave: string,
  linha: Pick<LinhaCatalogo, 'codigoBarras' | 'codigoRevista' | 'nome' | 'variante'>
): Promise<ProdutoReferencia | null> {
  const candidatas = await db.produtoReferencia.findMany({
    where: {
      // Alias unificado (issue #47): referência gravada com o nome antigo
      // ("o.u.i paris") é achada e atualizada, não duplicada na chave nova.
      marca_chave: { in: chavesMarca(marcaChave) },
      OR: [
        { chave: { in: chavesCandidatasCatalogo(linha) } },
        ...(linha.codigoRevista ? [{ codigo_revista: linha.codigoRevista }] : []),
        ...(linha.codigoBarras ? [{ codigo_barras: { in: variantesCodigoBarras(linha.codigoBarras) } }] : [])
      ]
    },
    orderBy: [{ atualizado_em: 'desc' }, { id: 'asc' }]
  });
  // Código da revista diferente é outro produto (variante), mesmo com o mesmo
  // EAN na fonte: casar pelo EAN aqui fundiria variantes e perderia uma delas
  // (aconteceu com Mary Kay/Hinode, cujas lojas repetem EAN entre variantes).
  const compativeis = candidatas.filter(
    (r) => !linha.codigoRevista || !r.codigo_revista || r.codigo_revista === linha.codigoRevista
  );
  if (compativeis.length === 0) return null;
  // Prefere quem casa pelo código da revista (identidade da campanha), depois pelo EAN.
  return (
    compativeis.find((r) => linha.codigoRevista && r.codigo_revista === linha.codigoRevista) ??
    compativeis.find((r) => linha.codigoBarras && r.codigo_barras && variantesCodigoBarras(linha.codigoBarras).includes(r.codigo_barras)) ??
    compativeis[0]
  );
}

/**
 * Carga oficial da campanha de uma marca no catálogo de referência (vale para todas as
 * revendedoras). Feita pela administração do sistema, uma vez por ciclo.
 * Guarda só dados de revista: códigos, nome, variante, preço e foto.
 *
 * Recarga nunca apaga código: codigo_barras/codigo_revista/imagem_url usam
 * coalesce (linha sem o dado mantém o que já estava, inclusive EAN aprendido
 * ou contribuído), e a identidade (chave) da referência existente não muda.
 */
export async function carregarCatalogoOficial(
  db: PrismaClient,
  marcaNome: string,
  ciclo: string,
  linhas: Array<LinhaCatalogo & { imagemUrl?: string | null }>
): Promise<ResumoCargaOficial> {
  const marca = marcaNome.trim();
  const cicloLimpo = ciclo.trim();
  if (!marca) throw new Error('Informe a marca.');
  if (!cicloLimpo) throw new Error('Informe o ciclo ou campanha.');
  if (linhas.length === 0) throw new Error('A lista não tem nenhum produto.');

  const marcaChave = chaveMarca(marca);
  let criados = 0;
  let atualizados = 0;

  await db.$transaction(async (tx) => {
    for (const [indice, l] of linhas.entries()) {
      const existente = await acharReferenciaExistente(tx, marcaChave, l);
      const dados = {
        marca_nome: marca,
        nome: l.nome,
        variante: l.variante,
        // Coalesce: carga sem EAN (o caso de todo o catálogo inicial) não apaga o EAN conhecido.
        codigo_barras: l.codigoBarras ?? existente?.codigo_barras ?? null,
        codigo_revista: l.codigoRevista ?? existente?.codigo_revista ?? null,
        imagem_url: l.imagemUrl ?? existente?.imagem_url ?? null,
        preco_sugerido_centavos: l.precoVendaCentavos,
        ciclo: cicloLimpo,
        origem: 'OFICIAL',
        posicao: indice + 1
      };
      if (existente) {
        await tx.produtoReferencia.update({ where: { id: existente.id }, data: dados });
        atualizados++;
      } else {
        await tx.produtoReferencia.create({ data: { id: gerarUuidV7(), marca_chave: marcaChave, chave: chaveProdutoCatalogo(l), ...dados } });
        criados++;
      }
    }
    // Banco remoto: mil produtos levam mais que os 5 segundos padrão de uma transação.
  }, { timeout: 180_000, maxWait: 15_000 });

  return { marca, ciclo: cicloLimpo, criados, atualizados, total: linhas.length };
}
