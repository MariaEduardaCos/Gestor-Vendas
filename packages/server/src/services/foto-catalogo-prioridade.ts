import { planejarImportacaoCatalogo, type LinhaCatalogo } from '@consultorasync/core';
import type { TenantPrismaClient } from '../db/tenant-prisma.js';
import { imagemSegura } from './consulta-online.js';
import { catalogoDisponivelParaMarca } from './catalogo-marca.js';

/**
 * Prioridade máxima da foto do catálogo (decisão da Maria, 29/12/2026; ADR 0003):
 * se a linha do ciclo traz imagem, ela volta a ser a exibida mesmo havendo upload
 * próprio — o upload não é apagado, fica preservado em imagem_anterior_url.
 * Sem imagem na linha, a foto atual (upload ou catálogo) fica como está.
 *
 * A aplicação do catálogo (manual ou automática, catalogo-marca.ts) preserva a
 * foto já existente no produto; por isso a prioridade é aplicada logo depois
 * dela, aqui, casando cada linha com imagem ao produto da marca.
 */
export function fotoDoCiclo(
  atual: { imagem_url: string | null; imagem_origem: string | null; imagem_anterior_url: string | null },
  imagemLinha: string | null
): { imagem_url: string | null; imagem_origem: string | null; imagem_anterior_url: string | null } {
  if (!imagemLinha) {
    return { imagem_url: atual.imagem_url, imagem_origem: atual.imagem_origem, imagem_anterior_url: atual.imagem_anterior_url };
  }
  return {
    imagem_url: imagemLinha,
    imagem_origem: 'CATALOGO',
    imagem_anterior_url: atual.imagem_origem === 'UPLOAD' ? atual.imagem_url : atual.imagem_anterior_url
  };
}

/**
 * Depois de aplicar o catálogo de uma marca: linha com imagem manda na foto
 * exibida (inclusive em produto recém-criado, que ganha origem CATALOGO) e o
 * upload próprio fica preservado em imagem_anterior_url.
 */
export async function aplicarPrioridadeFotoCatalogo(
  db: TenantPrismaClient,
  marcaId: string,
  itens: LinhaCatalogo[],
  opcoes: { preservarFotoAprendida?: boolean } = {}
): Promise<void> {
  if (!itens.some((it) => imagemSegura(it.imagemUrl))) return;
  const existentes = await db.produto.findMany({
    where: { marca_id: marcaId },
    include: { codigos: { select: { tipo: true, valor: true } } }
  });
  const acoes = planejarImportacaoCatalogo(
    existentes.map((p) => ({
      id: p.id,
      nome: p.nome,
      variante: p.variante,
      codigoBarras: p.codigo_barras,
      codigoRevista: p.codigo_revista,
      codigos: p.codigos as Array<{ tipo: 'EAN' | 'REVISTA' | 'SKU_MARCA' | 'INTERNO'; valor: string }>,
      precoVendaCentavos: p.preco_venda_centavos
    })),
    itens
  );
  const porId = new Map(existentes.map((p) => [p.id, p]));
  for (const acao of acoes) {
    const imagemLinha = imagemSegura(acao.linha.imagemUrl);
    if (!imagemLinha || acao.tipo === 'CRIAR') continue;
    const atual = porId.get(acao.produtoId)!;
    // No catálogo automático, foto já existente é preservada como a main já
    // fazia; a prioridade máxima vale sobre o upload próprio (#29).
    if (
      opcoes.preservarFotoAprendida &&
      atual.imagem_url &&
      atual.imagem_url !== imagemLinha &&
      atual.imagem_origem !== 'UPLOAD'
    ) {
      continue;
    }
    const foto = fotoDoCiclo(atual, imagemLinha);
    if (
      foto.imagem_url === atual.imagem_url &&
      foto.imagem_origem === atual.imagem_origem &&
      foto.imagem_anterior_url === atual.imagem_anterior_url
    ) {
      continue;
    }
    await db.produto.updateMany({ where: { id: atual.id }, data: foto });
    porId.set(atual.id, { ...atual, ...foto });
  }
}

/**
 * Catálogo automático (criação da marca e sincronização): a foto do ciclo
 * disponível também tem prioridade máxima sobre upload próprio. Só vale para
 * marca que já está no ciclo disponível — marca em ciclo antigo não é mexida
 * por aqui (quem troca o ciclo é a aplicação do catálogo).
 */
export async function aplicarPrioridadeFotoCatalogoAutomatico(db: TenantPrismaClient, marcaId?: string): Promise<void> {
  const marcas = await db.marca.findMany({ where: marcaId ? { id: marcaId } : {}, orderBy: { nome: 'asc' } });
  for (const marca of marcas) {
    if (!marca.catalogo_ciclo) continue;
    const disponivel = await catalogoDisponivelParaMarca(db, marca.nome);
    if (!disponivel || disponivel.ciclo !== marca.catalogo_ciclo) continue;
    await aplicarPrioridadeFotoCatalogo(db, marca.id, disponivel.itens, { preservarFotoAprendida: true });
  }
}

/**
 * Aplica a prioridade logo depois das rotas que gravam catálogo ou foto da
 * web, antes da resposta sair (hook onSend registrado no app): catálogo
 * manual, catálogo automático (criação da marca e sincronização) e foto da
 * web confirmada (que ganha origem WEB_NOME). As rotas em si não mudam.
 */
export async function prioridadeFotoCatalogoOnSend(
  request: {
    method: string;
    routeOptions?: { url?: string };
    params: unknown;
    body: unknown;
    tenantPrisma: TenantPrismaClient;
  },
  reply: { statusCode: number },
  payload: unknown
): Promise<unknown> {
  const rota = request.routeOptions?.url;
  if (request.method !== 'POST' || !request.tenantPrisma) return payload;
  const params = (request.params ?? {}) as { id?: string };
  const body = (request.body ?? {}) as { simular?: boolean; itens?: LinhaCatalogo[] };

  if (rota === '/api/marcas/:id/catalogo' && reply.statusCode === 200 && !body.simular && params.id && Array.isArray(body.itens)) {
    await aplicarPrioridadeFotoCatalogo(request.tenantPrisma, params.id, body.itens);
  } else if (rota === '/api/marcas/catalogo-automatico/sincronizar' && reply.statusCode === 200) {
    await aplicarPrioridadeFotoCatalogoAutomatico(request.tenantPrisma);
  } else if (rota === '/api/marcas' && reply.statusCode === 201 && typeof payload === 'string') {
    const dados = JSON.parse(payload) as { id?: string; catalogo_automatico?: { carregado?: boolean } | null };
    if (dados.id && dados.catalogo_automatico?.carregado) {
      await aplicarPrioridadeFotoCatalogoAutomatico(request.tenantPrisma, dados.id);
    }
  } else if (rota === '/api/produtos/:id/foto-web' && reply.statusCode === 200 && params.id) {
    await request.tenantPrisma.produto.updateMany({ where: { id: params.id }, data: { imagem_origem: 'WEB_NOME' } });
  }
  return payload;
}
