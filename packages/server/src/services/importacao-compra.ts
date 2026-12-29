import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  createProblemDetails,
  detectarTipoDocumentoCompra,
  documentoCompraDeNotaFiscal,
  DomainError,
  escolherReferenciaCatalogo,
  gerarUuidV7,
  limparNomeAbreviadoDocumento,
  normalizarTexto,
  parsearTextoDanfePdf,
  parsearTextoExtratoBoticario,
  parsearXmlNfe,
  sugerirCasamentoItemNfe,
  sugerirMarcaPorEmitente,
  type OrigemDocumentoCompra
} from '@consultorasync/core';
import { recalcularStatusEncomendas } from './encomenda-status.js';
import { receberCompraPorDocumento } from './recebimento-compra.js';
import { avisoSemCusto, ehCustoRealOuManual, estimarCusto, percentualEfetivoMarca } from './custo-produto.js';

export interface PreviaNfeBody {
  xml?: string;
  texto_pdf?: string;
}

interface ItemConfirmacaoNfe {
  descricao: string;
  codigo_produto?: string | null;
  ean?: string | null;
  quantidade: number;
  custo_real_unitario_centavos?: number | null;
  preco_venda_centavos?: number | null;
  produto_id?: string | null;
  /** Brinde/bonificação: custo real zero do documento, não estimar. */
  brinde?: boolean;
}

interface DuplicataConfirmacaoNfe {
  numero: string;
  vencimento: string; // AAAA-MM-DD
  valor_centavos: number;
}

export interface ConfirmarNfeBody {
  chave_acesso: string;
  numero_nota?: string | null;
  data_emissao?: string | null;
  marca_id: string;
  observacoes?: string | null;
  criar_boletos?: boolean;
  duplicatas?: DuplicataConfirmacaoNfe[];
  itens: ItemConfirmacaoNfe[];
}

const MAX_XML_BYTES = 2 * 1024 * 1024; // 2 MB


/**
 * Serviço único de importação de documento de compra (PR0 da refatoração
 * #28-#32). Comportamento idêntico ao da rota original de NF-e: prévia em
 * memória, idempotência pela chave, casamento de produtos, confirmação com
 * custo real, códigos aprendidos, vínculo com encomendas e boletos.
 * O extrato de pedido (#28) entrará como segundo adaptador deste serviço.
 */
async function montarPreviaNfe(request: FastifyRequest<{ Body: PreviaNfeBody }>) {
const session = request.session!;
const db = request.tenantPrisma!;
const xml = request.body?.xml;
const textoPdf = request.body?.texto_pdf;

if ((!xml || typeof xml !== 'string') && (!textoPdf || typeof textoPdf !== 'string')) {
  throw new DomainError(
    createProblemDetails(
      400,
      'ARQUIVO_OBRIGATORIO',
      'Nota fiscal não enviada',
      'Selecione o arquivo PDF (DANFE) ou XML da NF-e.'
    )
  );
}

const bruto = xml ?? textoPdf ?? '';
if (Buffer.byteLength(bruto, 'utf8') > MAX_XML_BYTES) {
  throw new DomainError(
    createProblemDetails(413, 'ARQUIVO_MUITO_GRANDE', 'Arquivo muito grande', 'O arquivo excede o limite de 2 MB.')
  );
}

// Parse puro em memória (nem XML nem texto do PDF são persistidos no servidor)
const origem: 'XML' | 'PDF' = xml ? 'XML' : 'PDF';
const nota = xml ? parsearXmlNfe(xml) : parsearTextoDanfePdf(textoPdf!);

// Verifica idempotência pela chave de acesso na operação atual
const documento = documentoCompraDeNotaFiscal(nota, origem === 'XML' ? 'NFE_XML' : 'DANFE_PDF');
const chaveIdemp = `nfe:${documento.identificador}`;
const jaImportado = await db.registroIdempotencia.findUnique({
  where: {
    operacao_id_chave: {
      operacao_id: session.operacaoId,
      chave: chaveIdemp
    }
  }
});

let compraExistenteId: string | null = null;
if (jaImportado) {
  try {
    const parsed = JSON.parse(jaImportado.resposta_json);
    compraExistenteId = parsed?.compra_id ?? null;
  } catch {
    compraExistenteId = null;
  }
}

const [marcas, produtos, itensAguardando] = await Promise.all([
  db.marca.findMany({ orderBy: { nome: 'asc' } }),
  db.produto.findMany({
    include: { codigos: true },
    orderBy: { nome: 'asc' }
  }),
  db.itemConta.findMany({
    where: { status_entrega: 'AGUARDANDO_FABRICA' },
    select: { produto_id: true, quantidade: true }
  })
]);

const encomendasPorProduto = new Map<string, number>();
for (const it of itensAguardando) {
  encomendasPorProduto.set(it.produto_id, (encomendasPorProduto.get(it.produto_id) ?? 0) + it.quantidade);
}

const marcaSugeridaId = sugerirMarcaPorEmitente(nota.emitente_nome, nota.emitente_fantasia, marcas);
const marcaSugerida = marcas.find((m) => m.id === marcaSugeridaId) ?? null;

const itensComSugestao = nota.itens.map((item) => {
  const sugestao = sugerirCasamentoItemNfe(item, produtos);
  const produtoSugerido = sugestao ? produtos.find((p) => p.id === sugestao.produto_id) : null;

  // Preço sugerido só de custo real + percentual da marca (sem genérico
  // inventado). Sem custo real, prévia mostra estimativa ou aviso honesto.
  const pct = percentualEfetivoMarca(marcaSugerida);
  const temCustoReal = item.custo_real_unitario_centavos > 0;
  const precoVendaSugerido =
    produtoSugerido?.preco_venda_centavos ??
    (temCustoReal && pct !== null && pct > 0 && pct < 95
      ? Math.round(item.custo_real_unitario_centavos / (1 - pct / 100))
      : temCustoReal
        ? item.custo_real_unitario_centavos
        : 0);
  const estimativaPrevia = temCustoReal ? null : estimarCusto(precoVendaSugerido, marcaSugerida);

  return {
    ...item,
    descricao_original: item.descricao,
    nome_exibicao: item.descricao,
    nome_catalogo: null,
    origem_nome: 'DOCUMENTO' as const,
    nome_abreviado_sem_casamento: false,
    sugestao_produto_id: sugestao?.produto_id ?? null,
    sugestao_confianca: sugestao?.confianca ?? null,
    sugestao_motivo: sugestao?.motivo ?? null,
    preco_venda_sugerido_centavos: precoVendaSugerido,
    brinde: false,
    custo_estimado_centavos: estimativaPrevia?.custo_centavos ?? null,
    custo_estimado_percentual: estimativaPrevia?.percentual ?? null,
    aviso_custo: temCustoReal
      ? null
      : estimativaPrevia
        ? `Sem custo real no documento: custo estimado pela sua comissão de ${String(estimativaPrevia.percentual).replace('.', ',')}% sobre o preço de venda.`
        : avisoSemCusto({ marca: marcaSugerida, precoCentavos: precoVendaSugerido }),
    encomendas_aguardando: sugestao ? (encomendasPorProduto.get(sugestao.produto_id) ?? 0) : 0
  };
});

return {
  origem,
  ja_importada: Boolean(jaImportado),
  compra_existente_id: compraExistenteId,
  nota: {
    chave_acesso: nota.chave_acesso,
    numero: nota.numero,
    serie: nota.serie,
    data_emissao: nota.data_emissao,
    emitente_nome: nota.emitente_nome,
    emitente_fantasia: nota.emitente_fantasia,
    total_produtos_centavos: nota.total_produtos_centavos,
    frete_centavos: nota.frete_centavos,
    desconto_centavos: nota.desconto_centavos,
    outras_despesas_centavos: nota.outras_despesas_centavos,
    valor_total_nota_centavos: nota.valor_total_nota_centavos,
    duplicatas: nota.duplicatas
  },
  marca_sugerida_id: marcaSugeridaId,
  marcas: marcas.map((m) => ({
    id: m.id,
    nome: m.nome,
    percentual_padrao: m.percentual_padrao
  })),
  produtos: produtos.map((p) => ({
    id: p.id,
    nome: p.nome,
    variante: p.variante,
    marca_id: p.marca_id,
    codigo_barras: p.codigo_barras,
    codigo_revista: p.codigo_revista,
    preco_venda_centavos: p.preco_venda_centavos,
    encomendas_aguardando: encomendasPorProduto.get(p.id) ?? 0
  })),
  itens: itensComSugestao
};
}

export async function previaImportacaoNfe(
  request: FastifyRequest<{ Body: PreviaNfeBody }>,
  reply: FastifyReply
) {
  return reply.send(await montarPreviaNfe(request));
}

interface DocumentoConfirmacao {
  chaveIdemp: string;
  numeroPedido: string | null;
  obsDocumento: string;
  origemRecebimento: string;
  fonteCodigo: string;
  acaoAuditoria: string;
  rotuloDocumento: string;
  recursoIdemp: string;
}

async function confirmarDocumentoCompra(
  fastify: FastifyInstance,
  request: FastifyRequest<{ Body: ConfirmarNfeBody }>,
  reply: FastifyReply,
  doc: DocumentoConfirmacao
) {
const session = request.session!;
const db = request.tenantPrisma!;
const body = request.body;

if (!body.marca_id) {
  return reply
    .status(400)
    .type('application/problem+json')
    .send(createProblemDetails(400, 'MARCA_OBRIGATORIA', 'Marca obrigatória', 'Escolha a marca correspondente a este documento.'));
}

if (!Array.isArray(body.itens) || body.itens.length === 0) {
  return reply
    .status(400)
    .type('application/problem+json')
    .send(createProblemDetails(400, 'ITENS_OBRIGATORIOS', 'Sem itens', 'O documento precisa ter pelo menos um item.'));
}

const chaveIdemp = doc.chaveIdemp;
const registroExistente = await db.registroIdempotencia.findUnique({
  where: {
    operacao_id_chave: {
      operacao_id: session.operacaoId,
      chave: chaveIdemp
    }
  }
});

if (registroExistente) {
  const respostaAnterior = JSON.parse(registroExistente.resposta_json);
  return reply.status(200).send({
    ...respostaAnterior,
    ja_importada: true
  });
}

const marca = await db.marca.findFirst({ where: { id: body.marca_id } });
if (!marca) {
  return reply
    .status(404)
    .type('application/problem+json')
    .send(createProblemDetails(404, 'MARCA_NAO_ENCONTRADA', 'Marca não encontrada', 'A marca escolhida não pertence a esta operação.'));
}

const semPreco = body.itens.find(
  (item) =>
    !item.brinde &&
    !item.produto_id &&
    !(item.preco_venda_centavos && item.preco_venda_centavos > 0) &&
    !(item.custo_real_unitario_centavos && item.custo_real_unitario_centavos > 0)
);
if (semPreco) {
  return reply
    .status(400)
    .type('application/problem+json')
    .send(
      createProblemDetails(
        400,
        'PRECO_OBRIGATORIO_SEM_CUSTO',
        'Preço de venda obrigatório',
        `O item "${semPreco.descricao}" veio sem custo real no documento e sem preço de venda: informe o preço na prévia para estimar o custo pelo percentual da marca, ou cadastre o produto antes.`
      )
    );
}

let resultado;
try {
  resultado = await fastify.prisma.$transaction(async (tx) => {
    let produtosCriados = 0;
    let codigosAprendidos = 0;
    let itensVinculadosClientes = 0;
    let itensCustoEstimado = 0;
    let itensSemCusto = 0;
    const encomendasAfetadas = new Set<string>();
    // EC-02: evita duplicar produto quando a mesma NF-e traz o mesmo item em 2 linhas <det>
    const criadosNoLote = new Map<string, string>();

  const compraId = gerarUuidV7();
  const dataPedido =
    body.data_emissao && /^\d{4}-\d{2}-\d{2}/.test(body.data_emissao)
      ? new Date(`${body.data_emissao.slice(0, 10)}T12:00:00.000Z`)
      : new Date();

  const numeroPedido = doc.numeroPedido;
  const obs = [body.observacoes?.trim(), doc.obsDocumento].filter(Boolean).join(' · ');

  await tx.compraMarca.create({
    data: {
      id: compraId,
      operacao_id: session.operacaoId,
      marca_id: marca.id,
      numero_pedido: numeroPedido,
      observacoes: obs,
      status: 'PEDIDO_REGISTRADO',
      pagamento_marca: body.criar_boletos && (body.duplicatas?.length ?? 0) > 0 ? 'BOLETO' : 'OUTRO',
      data_pedido: dataPedido
    }
  });

  const pctMarca = percentualEfetivoMarca(marca);

  for (const item of body.itens) {
    const qtd = Math.max(1, Math.round(Number(item.quantidade) || 1));
    // Custo real do documento: brinde é zero de verdade; zero/ausente sem
    // brinde é "documento sem custo" e cai na estimativa (nunca zero silencioso).
    const custoRealUnitario = item.brinde
      ? 0
      : item.custo_real_unitario_centavos && item.custo_real_unitario_centavos > 0
        ? Math.round(item.custo_real_unitario_centavos)
        : null;
    const eanLimpo = item.ean ? item.ean.replace(/\D/g, '') : null;
    const codProdLimpo = item.codigo_produto ? item.codigo_produto.trim() : null;
    const ehCodigoRevista = codProdLimpo ? /^\d{3,7}$/.test(codProdLimpo) : false;

    let produtoId = item.produto_id ?? null;
    const existente = produtoId
      ? await tx.produto.findFirst({ where: { id: produtoId, operacao_id: session.operacaoId } })
      : null;
    if (produtoId && !existente) produtoId = null;

    const precoVendaNovo =
      item.preco_venda_centavos && item.preco_venda_centavos > 0
        ? Math.round(item.preco_venda_centavos)
        : custoRealUnitario && custoRealUnitario > 0 && pctMarca !== null && pctMarca > 0 && pctMarca < 95
          ? Math.round(custoRealUnitario / (1 - pctMarca / 100))
          : (custoRealUnitario ?? 0);

    // Resolve o custo: real do documento > manual/real já gravado >
    // estimativa pelo percentual da marca > desconhecido honesto.
    let custoUnit: number | null;
    let origemCusto: string;
    if (custoRealUnitario !== null) {
      custoUnit = custoRealUnitario;
      origemCusto = 'INFORMADO';
    } else if (existente && existente.custo_centavos !== null && ehCustoRealOuManual(existente.proveniencia_custo)) {
      custoUnit = existente.custo_centavos;
      origemCusto = existente.proveniencia_custo;
    } else {
      const estimativa = estimarCusto(existente?.preco_venda_centavos ?? precoVendaNovo, marca);
      if (estimativa) {
        custoUnit = estimativa.custo_centavos;
        origemCusto = estimativa.proveniencia_custo;
        itensCustoEstimado += 1;
      } else {
        custoUnit = null;
        origemCusto = 'DESCONHECIDO';
        itensSemCusto += 1;
      }
    }

    if (existente && produtoId) {
      await tx.produto.update({
        where: { id: existente.id },
        data: {
          ...(custoRealUnitario !== null || !ehCustoRealOuManual(existente.proveniencia_custo)
            ? { custo_centavos: custoUnit, proveniencia_custo: origemCusto }
            : {}),
          ...(eanLimpo && !existente.codigo_barras ? { codigo_barras: eanLimpo } : {}),
          ...(ehCodigoRevista && !existente.codigo_revista ? { codigo_revista: codProdLimpo } : {})
        }
      });
    }

    if (!produtoId) {
      const chaveLote = eanLimpo
        ? `ean:${eanLimpo}`
        : `desc:${(codProdLimpo ?? '').toUpperCase()}|${item.descricao.trim().toUpperCase()}`;
      const jaCriadoNoLote = criadosNoLote.get(chaveLote);

      if (jaCriadoNoLote) {
        produtoId = jaCriadoNoLote;
      } else {
        produtoId = gerarUuidV7();
        await tx.produto.create({
          data: {
            id: produtoId,
            operacao_id: session.operacaoId,
            marca_id: marca.id,
            nome: item.descricao.trim().slice(0, 180) || 'Produto da NF-e',
            codigo_barras: eanLimpo,
            codigo_revista: ehCodigoRevista ? codProdLimpo : null,
            preco_venda_centavos: precoVendaNovo,
            custo_centavos: custoUnit,
            proveniencia_custo: origemCusto
          }
        });
        criadosNoLote.set(chaveLote, produtoId);
        produtosCriados += 1;
      }
    }

    // Aprende códigos (EAN e SKU/Revista) em ProdutoCodigo (issues #17/#18)
    if (eanLimpo && eanLimpo.length >= 8) {
      const chaveUnicaEan = `EAN:${eanLimpo}`;
      const jaTemEan = await tx.produtoCodigo.findFirst({
        where: { operacao_id: session.operacaoId, chave_unica: chaveUnicaEan }
      });
      if (!jaTemEan) {
        await tx.produtoCodigo.create({
          data: {
            id: gerarUuidV7(),
            operacao_id: session.operacaoId,
            produto_id: produtoId,
            tipo: 'EAN',
            valor: eanLimpo,
            chave_unica: chaveUnicaEan,
            fonte: doc.fonteCodigo
          }
        });
        codigosAprendidos += 1;
      }
    }

    if (codProdLimpo && codProdLimpo.length >= 2) {
      const tipoCod = ehCodigoRevista ? 'REVISTA' : 'SKU_MARCA';
      const valorCod = ehCodigoRevista ? codProdLimpo : codProdLimpo.toUpperCase();
      const jaTemCod = await tx.produtoCodigo.findFirst({
        where: {
          operacao_id: session.operacaoId,
          produto_id: produtoId,
          tipo: tipoCod,
          valor: valorCod
        }
      });
      if (!jaTemCod) {
        await tx.produtoCodigo.create({
          data: {
            id: gerarUuidV7(),
            operacao_id: session.operacaoId,
            produto_id: produtoId,
            tipo: tipoCod,
            valor: valorCod,
            chave_unica: null,
            fonte: doc.fonteCodigo
          }
        });
        codigosAprendidos += 1;
      }
    }

    // Vincula automaticamente às encomendas pendentes desse produto (FIFO)
    let restante = qtd;
    const pendentes = await tx.itemConta.findMany({
      where: {
        operacao_id: session.operacaoId,
        produto_id: produtoId,
        status_entrega: 'AGUARDANDO_FABRICA'
      },
      include: { conta: { select: { cliente_id: true } } },
      orderBy: { criado_em: 'asc' }
    });

    for (const ic of pendentes) {
      if (restante <= 0) break;
      // Calcula quanto já está comprometido em outras compras abertas
      const vinculos = await tx.itemCompraMarca.findMany({
        where: {
          operacao_id: session.operacaoId,
          item_conta_id: ic.id,
          compra: { status: { not: 'CANCELADA' } }
        }
      });
      const jaComprometido = vinculos.reduce(
        (s, v) => s + Math.max(0, v.quantidade - v.quantidade_recebida - (v.quantidade_cancelada_falta || 0)),
        0
      );
      const livreParaVincular = Math.max(0, ic.quantidade - jaComprometido);
      if (livreParaVincular <= 0) continue;

      const alocado = Math.min(restante, livreParaVincular);
      restante -= alocado;
      itensVinculadosClientes += alocado;

      await tx.itemCompraMarca.create({
        data: {
          id: gerarUuidV7(),
          operacao_id: session.operacaoId,
          compra_id: compraId,
          produto_id: produtoId,
          destinacao: 'CLIENTE',
          quantidade: alocado,
          cliente_id: ic.conta.cliente_id,
          encomenda_id: ic.encomenda_id,
          item_conta_id: ic.id,
          custo_unitario_centavos: custoUnit,
          origem_custo: origemCusto
        }
      });

      // EC-04: só sobrescreve o custo do ItemConta inteiro quando atende 100% da quantidade pedida
      if (alocado === ic.quantidade) {
        await tx.itemConta.update({
          where: { id: ic.id },
          data: {
            custo_unitario_centavos: custoUnit,
            origem_custo: origemCusto
          }
        });
      }

      if (ic.encomenda_id) encomendasAfetadas.add(ic.encomenda_id);
    }

    // O restante vai para pronta-entrega
    if (restante > 0) {
      await tx.itemCompraMarca.create({
        data: {
          id: gerarUuidV7(),
          operacao_id: session.operacaoId,
          compra_id: compraId,
          produto_id: produtoId,
          destinacao: 'PRONTA_ENTREGA',
          quantidade: restante,
          custo_unitario_centavos: custoUnit,
          origem_custo: origemCusto
        }
      });
    }
  }

  if (encomendasAfetadas.size > 0) {
    await recalcularStatusEncomendas(tx, [...encomendasAfetadas]);
  }

  // Issue #31: documento da marca dispensa conferência de caixa — a compra
  // entra recebida, com estoque e reserva imediatos. Divergência é exceção
  // registrada depois (POST /api/compras-marca/:id/divergencia).
  const recebimento = await receberCompraPorDocumento(tx, session, compraId, doc.origemRecebimento);

  // Cria boletos sugeridos a partir das duplicatas da NF-e
  let boletosCriados = 0;
  if (body.criar_boletos && Array.isArray(body.duplicatas) && body.duplicatas.length > 0) {
    for (const dup of body.duplicatas) {
      if (!dup.vencimento || !/^\d{4}-\d{2}-\d{2}/.test(dup.vencimento) || dup.valor_centavos <= 0) continue;
      await tx.boleto.create({
        data: {
          id: gerarUuidV7(),
          operacao_id: session.operacaoId,
          marca_id: marca.id,
          compra_id: compraId,
          descricao: `${marca.nome} · ${numeroPedido || doc.rotuloDocumento}${body.duplicatas.length > 1 ? ` (${dup.numero})` : ''}`,
          valor_centavos: Math.round(dup.valor_centavos),
          vencimento: new Date(`${dup.vencimento.slice(0, 10)}T12:00:00.000Z`),
          status: 'ABERTO'
        }
      });
      boletosCriados += 1;
    }
  }

  const resposta = {
    compra_id: compraId,
    ja_importada: false,
    produtos_criados: produtosCriados,
    codigos_aprendidos: codigosAprendidos,
    itens_vinculados_clientes: itensVinculadosClientes,
    boletos_criados: boletosCriados,
    itens_recebidos: recebimento.itensRecebidos,
    status_compra: 'CONFERIDA',
    itens_custo_estimado: itensCustoEstimado,
    itens_sem_custo: itensSemCusto,
    aviso_custo:
      itensSemCusto > 0
        ? `Item(ns) sem custo real no documento ficaram com custo desconhecido: ${avisoSemCusto({ marca, precoCentavos: percentualEfetivoMarca(marca) === null ? 1 : 0 })}`
        : itensCustoEstimado > 0
          ? 'Item(ns) sem custo real no documento entraram com custo estimado pelo percentual da marca.'
          : null
  };

  await tx.registroAuditoria.create({
    data: {
      id: gerarUuidV7(),
      operacao_id: session.operacaoId,
      operador_id: session.operadorId,
      operador_nome: session.operadorNome,
      acao: doc.acaoAuditoria,
      detalhes: `${doc.rotuloDocumento} ${numeroPedido ?? ''} (${marca.nome}): ${body.itens.length} item(ns), ${produtosCriados} novo(s), ${codigosAprendidos} código(s) aprendido(s), ${boletosCriados} boleto(s).`
    }
  });

  await tx.registroIdempotencia.create({
    data: {
      id: gerarUuidV7(),
      operacao_id: session.operacaoId,
      chave: chaveIdemp,
      recurso: 'nfe_importacao',
      status_code: 201,
      resposta_json: JSON.stringify(resposta)
    }
  });

  return resposta;
  });
} catch (err) {
  // EC-01: se duas requisições simultâneas baterem na chave única de idempotência (P2002),
  // devolve a importação já concluída com HTTP 200 sem duplicar dados.
  if ((err as { code?: string })?.code === 'P2002') {
    const existente = await db.registroIdempotencia.findUnique({
      where: {
        operacao_id_chave: {
          operacao_id: session.operacaoId,
          chave: chaveIdemp
        }
      }
    });
    if (existente) {
      return reply.status(200).send({
        ...JSON.parse(existente.resposta_json),
        ja_importada: true
      });
    }
  }
  throw err;
}

return reply.status(201).send(resultado);
}


export async function confirmarImportacaoNfe(
  fastify: FastifyInstance,
  request: FastifyRequest<{ Body: ConfirmarNfeBody }>,
  reply: FastifyReply
) {
  const chaveLimpa = (request.body?.chave_acesso ?? '').replace(/\D/g, '');
  if (chaveLimpa.length !== 44) {
    return reply
      .status(400)
      .type('application/problem+json')
      .send(createProblemDetails(400, 'CHAVE_INVALIDA', 'Chave da NF-e inválida', 'A chave de acesso deve ter 44 dígitos.'));
  }
  return confirmarDocumentoCompra(fastify, request, reply, {
    chaveIdemp: `nfe:${chaveLimpa}`,
    numeroPedido: request.body.numero_nota ? `NF ${request.body.numero_nota}` : null,
    obsDocumento: `Importada via NF-e (chave ...${chaveLimpa.slice(-8)})`,
    origemRecebimento: 'NFE',
    fonteCodigo: 'NFE',
    acaoAuditoria: 'IMPORTACAO_NFE',
    rotuloDocumento: 'NF-e',
    recursoIdemp: 'nfe_importacao'
  });
}

export interface ConfirmarExtratoBody extends Omit<ConfirmarNfeBody, 'chave_acesso'> {
  numero_pedido: string;
  ciclo?: string | null;
}

export async function confirmarImportacaoExtrato(
  fastify: FastifyInstance,
  request: FastifyRequest<{ Body: ConfirmarExtratoBody }>,
  reply: FastifyReply
) {
  const numeroPedido = (request.body?.numero_pedido ?? '').replace(/\D/g, '');
  if (!numeroPedido) {
    return reply
      .status(400)
      .type('application/problem+json')
      .send(createProblemDetails(400, 'PEDIDO_INVALIDO', 'Número do pedido inválido', 'O extrato precisa do número do pedido.'));
  }
  const adaptado = {
    ...request,
    body: { ...request.body, chave_acesso: '', numero_nota: null }
  } as FastifyRequest<{ Body: ConfirmarNfeBody }>;
  return confirmarDocumentoCompra(fastify, adaptado, reply, {
    chaveIdemp: `extrato-boticario:${numeroPedido}`,
    numeroPedido: `Pedido ${numeroPedido}`,
    obsDocumento: `Importada via extrato de pedido${request.body.ciclo ? ` (ciclo ${request.body.ciclo})` : ''}`,
    origemRecebimento: 'EXTRATO_BOTICARIO',
    fonteCodigo: 'EXTRATO',
    acaoAuditoria: 'IMPORTACAO_EXTRATO',
    rotuloDocumento: 'Extrato',
    recursoIdemp: 'extrato_importacao'
  });
}


export interface PreviaExtratoBody {
  texto_pdf?: string;
}

/** Prévia do extrato de pedido (issue #28): parse em memória, idempotência
 * pelo número do pedido, casamento pelo código da revista e parcelas. */
async function montarPreviaExtrato(request: FastifyRequest<{ Body: PreviaExtratoBody }>) {
  const session = request.session!;
  const db = request.tenantPrisma!;
  const textoPdf = request.body?.texto_pdf;
  if (!textoPdf || typeof textoPdf !== 'string') {
    throw new DomainError(
      createProblemDetails(400, 'ARQUIVO_OBRIGATORIO', 'Extrato não enviado', 'Selecione o PDF do extrato de pedido.')
    );
  }
  if (Buffer.byteLength(textoPdf, 'utf8') > MAX_XML_BYTES) {
    throw new DomainError(
      createProblemDetails(413, 'ARQUIVO_MUITO_GRANDE', 'Arquivo muito grande', 'O arquivo excede o limite de 2 MB.')
    );
  }

  const extrato = parsearTextoExtratoBoticario(textoPdf);
  const jaImportado = await db.registroIdempotencia.findUnique({
    where: {
      operacao_id_chave: {
        operacao_id: session.operacaoId,
        chave: `extrato-boticario:${extrato.numero_pedido}`
      }
    }
  });
  let compraExistenteId: string | null = null;
  if (jaImportado) {
    try {
      compraExistenteId = JSON.parse(jaImportado.resposta_json)?.compra_id ?? null;
    } catch {
      compraExistenteId = null;
    }
  }

  const [marcas, produtos, itensAguardando] = await Promise.all([
    db.marca.findMany({ orderBy: { nome: 'asc' } }),
    db.produto.findMany({ include: { codigos: true }, orderBy: { nome: 'asc' } }),
    db.itemConta.findMany({
      where: { status_entrega: 'AGUARDANDO_FABRICA' },
      select: { produto_id: true, quantidade: true }
    })
  ]);
  const encomendasPorProduto = new Map<string, number>();
  for (const it of itensAguardando) {
    encomendasPorProduto.set(it.produto_id, (encomendasPorProduto.get(it.produto_id) ?? 0) + it.quantidade);
  }

  const marcasGrupo = ['o boticario', 'eudora', 'quem disse', 'o.u.i', 'oui'];
  const marcaSugerida =
    marcas.find((m) => marcasGrupo.some((g) => normalizarTexto(m.nome).includes(g))) ?? null;

  // Issue #44: o nome abreviado do extrato ("CJ SCH INSTANC...") não pode
  // virar nome de produto. Casa pelo código da revista com o catálogo de
  // referência das marcas do grupo e usa o nome completo; sem casamento,
  // nome limpo e sinalizado para a revendedora conferir/editar na prévia.
  const codigosRevista = [
    ...new Set(extrato.itens_detalhe.map((i) => i.codigo_revista).filter((c): c is string => Boolean(c)))
  ];
  const referencias =
    codigosRevista.length > 0
      ? await db.produtoReferencia.findMany({
          where: { codigo_revista: { in: codigosRevista } },
          orderBy: { atualizado_em: 'desc' }
        })
      : [];
  const chavesGrupo = new Set([
    'o boticario',
    'eudora',
    'quem disse, berenice?',
    'quem disse berenice',
    'o.u.i',
    'oui',
    ...(marcaSugerida ? [normalizarTexto(marcaSugerida.nome)] : [])
  ]);
  const nomeCatalogoPorCodigo = new Map<string, string>();
  for (const codigo of codigosRevista) {
    const candidatas = referencias.filter(
      (r) => r.codigo_revista === codigo && chavesGrupo.has(normalizarTexto(r.marca_chave))
    );
    const escolhida = escolherReferenciaCatalogo(candidatas, {
      marcaChavePreferida: marcaSugerida ? normalizarTexto(marcaSugerida.nome) : null,
      ciclo: extrato.ciclo
    });
    if (escolhida) {
      nomeCatalogoPorCodigo.set(
        codigo,
        escolhida.variante ? `${escolhida.nome} ${escolhida.variante}` : escolhida.nome
      );
    }
  }

  const itens = extrato.itens_detalhe.map((item) => {
    const sugestao = sugerirCasamentoItemNfe(
      { ean: null, codigo_produto: item.codigo_revista ?? '', descricao: item.descricao },
      produtos
    );
    const produtoSugerido = sugestao ? produtos.find((prod) => prod.id === sugestao.produto_id) : null;
    const nomeCatalogo = item.codigo_revista ? (nomeCatalogoPorCodigo.get(item.codigo_revista) ?? null) : null;
    const nomeProdutoCadastrado =
      sugestao?.motivo === 'CODIGO_PRODUTO' && produtoSugerido
        ? produtoSugerido.variante
          ? `${produtoSugerido.nome} ${produtoSugerido.variante}`
          : produtoSugerido.nome
        : null;
    const nomeExibicao = nomeProdutoCadastrado ?? nomeCatalogo ?? limparNomeAbreviadoDocumento(item.descricao);
    return {
      ...item,
      codigo_produto: item.codigo_revista,
      ean: null,
      descricao_original: item.descricao,
      nome_exibicao: nomeExibicao,
      nome_catalogo: nomeCatalogo,
      origem_nome: (nomeProdutoCadastrado
        ? 'PRODUTO_CADASTRADO'
        : nomeCatalogo
          ? 'CATALOGO'
          : 'EXTRATO_ABREVIADO') as 'PRODUTO_CADASTRADO' | 'CATALOGO' | 'EXTRATO_ABREVIADO',
      nome_abreviado_sem_casamento: !nomeProdutoCadastrado && !nomeCatalogo,
      sugestao_produto_id: sugestao?.produto_id ?? null,
      sugestao_confianca: sugestao?.confianca ?? null,
      sugestao_motivo: sugestao?.motivo ?? null,
      preco_venda_sugerido_centavos:
        produtoSugerido?.preco_venda_centavos ?? item.preco_revenda_centavos ?? item.custo_real_unitario_centavos,
      ...(() => {
        const precoBase = produtoSugerido?.preco_venda_centavos ?? item.preco_revenda_centavos ?? 0;
        const estimativa =
          item.brinde || item.custo_real_unitario_centavos > 0 ? null : estimarCusto(precoBase, marcaSugerida);
        return {
          custo_estimado_centavos: estimativa?.custo_centavos ?? null,
          custo_estimado_percentual: estimativa?.percentual ?? null,
          aviso_custo:
            item.brinde || item.custo_real_unitario_centavos > 0
              ? null
              : estimativa
                ? `Sem custo real no documento: custo estimado pela sua comissão de ${String(estimativa.percentual).replace('.', ',')}% sobre o preço de revenda.`
                : avisoSemCusto({ marca: marcaSugerida, precoCentavos: precoBase })
        };
      })(),
      encomendas_aguardando: sugestao ? (encomendasPorProduto.get(sugestao.produto_id) ?? 0) : 0
    };
  });

  return {
    origem: 'EXTRATO_BOTICARIO' as const,
    ja_importada: Boolean(jaImportado),
    compra_existente_id: compraExistenteId,
    extrato: {
      numero_pedido: extrato.numero_pedido,
      data_pedido: extrato.data,
      ciclo: extrato.ciclo,
      total_produtos_centavos: extrato.total_produtos_centavos,
      valor_total_centavos: extrato.valor_total_centavos,
      lucro_sugerido_centavos: extrato.lucro_sugerido_centavos,
      duplicatas: extrato.parcelas
    },
    marca_sugerida_id: marcaSugerida?.id ?? null,
    marcas: marcas.map((m) => ({ id: m.id, nome: m.nome, percentual_padrao: m.percentual_padrao })),
    produtos: produtos.map((prod) => ({
      id: prod.id,
      nome: prod.nome,
      variante: prod.variante,
      marca_id: prod.marca_id,
      codigo_barras: prod.codigo_barras,
      codigo_revista: prod.codigo_revista,
      preco_venda_centavos: prod.preco_venda_centavos,
      encomendas_aguardando: encomendasPorProduto.get(prod.id) ?? 0
    })),
    itens
  };
}

export async function previaImportacaoExtrato(
  request: FastifyRequest<{ Body: PreviaExtratoBody }>,
  reply: FastifyReply
) {
  return reply.send(await montarPreviaExtrato(request));
}

/**
 * Importação única "Importar documento da compra" (issue #40): a revendedora
 * escolhe um arquivo e o sistema detecta se é NF-e em XML, DANFE em PDF ou
 * extrato de pedido em PDF, devolvendo a mesma prévia editável. As rotas
 * antigas (/nfe, /extrato) seguem existindo por compatibilidade, mas a tela
 * usa só esta.
 */
export interface PreviaDocumentoCompraBody {
  xml?: string;
  texto_pdf?: string;
}

const ROTULO_DOCUMENTO: Record<OrigemDocumentoCompra, string> = {
  NFE_XML: 'NF-e (XML)',
  DANFE_PDF: 'NF-e (DANFE em PDF)',
  EXTRATO_BOTICARIO: 'Extrato de pedido (PDF)'
};

export async function previaImportacaoDocumentoCompra(
  request: FastifyRequest<{ Body: PreviaDocumentoCompraBody }>,
  reply: FastifyReply
) {
  const xml = typeof request.body?.xml === 'string' ? request.body.xml : undefined;
  const textoPdf = typeof request.body?.texto_pdf === 'string' ? request.body.texto_pdf : undefined;
  const tipo = detectarTipoDocumentoCompra({ xml, textoPdf });
  if (!tipo) {
    throw new DomainError(
      createProblemDetails(
        400,
        'DOCUMENTO_NAO_RECONHECIDO',
        'Documento não reconhecido',
        'Não reconhecemos este arquivo como documento da compra. Envie a NF-e em XML, o DANFE em PDF ou o extrato de pedido em PDF, do jeito que a marca libera no portal.'
      )
    );
  }

  if (tipo === 'EXTRATO_BOTICARIO') {
    const previa = await montarPreviaExtrato(request as FastifyRequest<{ Body: PreviaExtratoBody }>);
    return reply.send({
      tipo_documento: tipo,
      rotulo_documento: ROTULO_DOCUMENTO[tipo],
      ja_importada: previa.ja_importada,
      compra_existente_id: previa.compra_existente_id,
      documento: {
        numero_pedido: previa.extrato.numero_pedido,
        chave_acesso: null,
        numero_nota: null,
        ciclo: previa.extrato.ciclo,
        data: previa.extrato.data_pedido,
        emitente_nome: 'Grupo Boticário',
        total_produtos_centavos: previa.extrato.total_produtos_centavos,
        valor_total_centavos: previa.extrato.valor_total_centavos,
        lucro_sugerido_centavos: previa.extrato.lucro_sugerido_centavos,
        frete_centavos: null,
        desconto_centavos: null,
        duplicatas: previa.extrato.duplicatas
      },
      marca_sugerida_id: previa.marca_sugerida_id,
      marcas: previa.marcas,
      produtos: previa.produtos,
      itens: previa.itens
    });
  }

  const previa = await montarPreviaNfe(request as FastifyRequest<{ Body: PreviaNfeBody }>);
  return reply.send({
    tipo_documento: tipo,
    rotulo_documento: ROTULO_DOCUMENTO[tipo],
    ja_importada: previa.ja_importada,
    compra_existente_id: previa.compra_existente_id,
    documento: {
      numero_pedido: null,
      chave_acesso: previa.nota.chave_acesso,
      numero_nota: previa.nota.numero,
      ciclo: null,
      data: previa.nota.data_emissao,
      emitente_nome: previa.nota.emitente_fantasia ?? previa.nota.emitente_nome,
      total_produtos_centavos: previa.nota.total_produtos_centavos,
      valor_total_centavos: previa.nota.valor_total_nota_centavos,
      lucro_sugerido_centavos: null,
      frete_centavos: previa.nota.frete_centavos,
      desconto_centavos: previa.nota.desconto_centavos,
      duplicatas: previa.nota.duplicatas
    },
    marca_sugerida_id: previa.marca_sugerida_id,
    marcas: previa.marcas,
    produtos: previa.produtos,
    itens: previa.itens
  });
}

export interface ConfirmarDocumentoCompraBody extends Omit<ConfirmarNfeBody, 'chave_acesso'> {
  tipo_documento: OrigemDocumentoCompra;
  chave_acesso?: string;
  numero_pedido?: string;
  ciclo?: string | null;
}

export async function confirmarImportacaoDocumentoCompra(
  fastify: FastifyInstance,
  request: FastifyRequest<{ Body: ConfirmarDocumentoCompraBody }>,
  reply: FastifyReply
) {
  if (request.body?.tipo_documento === 'EXTRATO_BOTICARIO') {
    return confirmarImportacaoExtrato(
      fastify,
      request as FastifyRequest<{ Body: ConfirmarExtratoBody }>,
      reply
    );
  }
  if (request.body?.tipo_documento === 'NFE_XML' || request.body?.tipo_documento === 'DANFE_PDF') {
    return confirmarImportacaoNfe(fastify, request as FastifyRequest<{ Body: ConfirmarNfeBody }>, reply);
  }
  throw new DomainError(
    createProblemDetails(
      400,
      'DOCUMENTO_NAO_RECONHECIDO',
      'Documento não reconhecido',
      'Importe o documento de novo para o sistema reconhecer o tipo antes de confirmar.'
    )
  );
}
