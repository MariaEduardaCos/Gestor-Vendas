import type { EstoqueItem, Marca, Produto as ProdutoDb, ProdutoCodigo } from '@prisma/client';
import { Centavos } from '@consultorasync/core';
import { infoCustoProduto } from './custo-produto.js';

/**
 * Situação do produto frente ao catálogo da marca: "fora do ciclo" quando veio de um catálogo
 * anterior e não apareceu no último carregado (produto cadastrado à mão não é marcado).
 */
export function infoCiclo(p: { ciclo_catalogo: string | null; marca?: { catalogo_ciclo: string | null } | null }) {
  const cicloMarca = p.marca?.catalogo_ciclo ?? null;
  return {
    ciclo_catalogo: p.ciclo_catalogo,
    fora_do_ciclo: !!(p.ciclo_catalogo && cicloMarca && p.ciclo_catalogo !== cicloMarca)
  };
}

/** Produto no formato que as telas recebem (o mesmo de GET /api/produtos). */
export function produtoParaDTO(p: ProdutoDb & { marca: Marca | null; itens_estoque?: EstoqueItem[]; codigos?: ProdutoCodigo[] }) {
  const estoqueItem = p.itens_estoque?.[0];
  return {
    id: p.id,
    operacao_id: p.operacao_id,
    marca_id: p.marca_id,
    marca_nome: p.marca?.nome ?? null,
    /** Comissão efetiva da marca (referência se ainda sem percentual), estimativa e aviso honesto. */
    ...infoCustoProduto(p, p.marca),
    nome: p.nome,
    variante: p.variante,
    codigo_barras: p.codigo_barras,
    codigo_revista: p.codigo_revista,
    // Todos os códigos conhecidos (aprendidos inclusive), quando a consulta os trouxe.
    ...(p.codigos
      ? { codigos: p.codigos.map((c) => ({ id: c.id, tipo: c.tipo, valor: c.valor, fonte: c.fonte, criado_em: c.criado_em.toISOString() })) }
      : {}),
    imagem_url: p.imagem_url,
    imagem_origem: p.imagem_origem ?? null,
    ...infoCiclo(p),
    preco_venda_centavos: p.preco_venda_centavos,
    preco_venda_formatado: Centavos.deInteiro(p.preco_venda_centavos).paraFormatado(),
    custo_centavos: p.custo_centavos,
    custo_formatado: p.custo_centavos !== null ? Centavos.deInteiro(p.custo_centavos).paraFormatado() : 'Desconhecido',
    proveniencia_custo: p.proveniencia_custo,
    estoque: {
      presentes: estoqueItem?.presentes ?? 0,
      reservados: estoqueItem?.reservados ?? 0,
      pronta_entrega: estoqueItem?.pronta_entrega ?? 0
    },
    criado_em: p.criado_em.toISOString(),
    atualizado_em: p.atualizado_em.toISOString()
  };
}
