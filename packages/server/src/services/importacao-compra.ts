import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  createProblemDetails,
  documentoCompraDeNotaFiscal,
  gerarUuidV7,
  parsearTextoDanfePdf,
  parsearTextoExtratoBoticario,
  parsearXmlNfe,
  sugerirCasamentoItemNfe,
  sugerirMarcaPorEmitente
} from '@consultorasync/core';
import { recalcularStatusEncomendas } from './encomenda-status.js';
import { receberCompraPorDocumento } from './recebimento-compra.js';

export interface PreviaNfeBody {
  xml?: string;
  texto_pdf?: string;
}

interface ItemConfirmacaoNfe {
  descricao: string;
  codigo_produto?: string | null;
  ean?: string | null;
  quantidade: number;
  custo_real_unitario_centavos: number;
  preco_venda_centavos?: number | null;
  produto_id?: string | null;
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
export async function previaImportacaoNfe(
  request: FastifyRequest<{ Body: PreviaNfeBody }>,
  reply: FastifyReply
) {
const session = request.session!;
const db = request.tenantPrisma!;
const xml = request.body?.xml;
const textoPdf = request.body?.texto_pdf;

if ((!xml || typeof xml !== 'string') && (!textoPdf || typeof textoPdf !== 'string')) {
  return reply
    .status(400)
    .type('application/problem+json')
    .send(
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
  return reply
    .status(413)
    .type('application/problem+json')
    .send(createProblemDetails(413, 'ARQUIVO_MUITO_GRANDE', 'Arquivo muito grande', 'O arquivo excede o limite de 2 MB.'));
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

  // Sugestão de preço de venda caso vire produto novo (usando percentual da marca sugerida ou 30%)
  const pct = marcaSugerida?.percentual_padrao ?? 30;
  const fator = pct > 0 && pct < 95 ? 1 - pct / 100 : 0.7;
  const precoVendaSugerido =
    produtoSugerido?.preco_venda_centavos ?? Math.round(item.custo_real_unitario_centavos / fator);

  return {
    ...item,
    sugestao_produto_id: sugestao?.produto_id ?? null,
    sugestao_confianca: sugestao?.confianca ?? null,
    sugestao_motivo: sugestao?.motivo ?? null,
    preco_venda_sugerido_centavos: precoVendaSugerido,
    encomendas_aguardando: sugestao ? (encomendasPorProduto.get(sugestao.produto_id) ?? 0) : 0
  };
});

return reply.send({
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
  });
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

let resultado;
try {
  resultado = await fastify.prisma.$transaction(async (tx) => {
    let produtosCriados = 0;
    let codigosAprendidos = 0;
    let itensVinculadosClientes = 0;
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

  const pctMarca = marca.percentual_padrao ?? 30;
  const fatorMarca = pctMarca > 0 && pctMarca < 95 ? 1 - pctMarca / 100 : 0.7;

  for (const item of body.itens) {
    const qtd = Math.max(1, Math.round(Number(item.quantidade) || 1));
    const custoUnit = Math.max(0, Math.round(Number(item.custo_real_unitario_centavos) || 0));
    const eanLimpo = item.ean ? item.ean.replace(/\D/g, '') : null;
    const codProdLimpo = item.codigo_produto ? item.codigo_produto.trim() : null;
    const ehCodigoRevista = codProdLimpo ? /^\d{3,7}$/.test(codProdLimpo) : false;

    let produtoId = item.produto_id ?? null;

    if (produtoId) {
      const existente = await tx.produto.findFirst({
        where: { id: produtoId, operacao_id: session.operacaoId }
      });
      if (!existente) {
        produtoId = null;
      } else {
        await tx.produto.update({
          where: { id: existente.id },
          data: {
            custo_centavos: custoUnit,
            proveniencia_custo: 'INFORMADO',
            ...(eanLimpo && !existente.codigo_barras ? { codigo_barras: eanLimpo } : {}),
            ...(ehCodigoRevista && !existente.codigo_revista ? { codigo_revista: codProdLimpo } : {})
          }
        });
      }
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
        const precoVenda =
          item.preco_venda_centavos && item.preco_venda_centavos > 0
            ? Math.round(item.preco_venda_centavos)
            : Math.max(custoUnit, Math.round(custoUnit / fatorMarca));

        await tx.produto.create({
          data: {
            id: produtoId,
            operacao_id: session.operacaoId,
            marca_id: marca.id,
            nome: item.descricao.trim().slice(0, 180) || 'Produto da NF-e',
            codigo_barras: eanLimpo,
            codigo_revista: ehCodigoRevista ? codProdLimpo : null,
            preco_venda_centavos: precoVenda,
            custo_centavos: custoUnit,
            proveniencia_custo: 'INFORMADO'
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
          origem_custo: 'INFORMADO'
        }
      });

      // EC-04: só sobrescreve o custo do ItemConta inteiro quando atende 100% da quantidade pedida
      if (alocado === ic.quantidade) {
        await tx.itemConta.update({
          where: { id: ic.id },
          data: {
            custo_unitario_centavos: custoUnit,
            origem_custo: 'INFORMADO'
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
          origem_custo: 'INFORMADO'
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
    status_compra: 'CONFERIDA'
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
export async function previaImportacaoExtrato(
  request: FastifyRequest<{ Body: PreviaExtratoBody }>,
  reply: FastifyReply
) {
  const session = request.session!;
  const db = request.tenantPrisma!;
  const textoPdf = request.body?.texto_pdf;
  if (!textoPdf || typeof textoPdf !== 'string') {
    return reply
      .status(400)
      .type('application/problem+json')
      .send(createProblemDetails(400, 'ARQUIVO_OBRIGATORIO', 'Extrato não enviado', 'Selecione o PDF do extrato de pedido.'));
  }
  if (Buffer.byteLength(textoPdf, 'utf8') > MAX_XML_BYTES) {
    return reply
      .status(413)
      .type('application/problem+json')
      .send(createProblemDetails(413, 'ARQUIVO_MUITO_GRANDE', 'Arquivo muito grande', 'O arquivo excede o limite de 2 MB.'));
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
    marcas.find((m) => marcasGrupo.some((g) => m.nome.toLowerCase().includes(g))) ?? null;

  const itens = extrato.itens_detalhe.map((item) => {
    const sugestao = sugerirCasamentoItemNfe(
      { ean: null, codigo_produto: item.codigo_revista ?? '', descricao: item.descricao },
      produtos
    );
    const produtoSugerido = sugestao ? produtos.find((prod) => prod.id === sugestao.produto_id) : null;
    return {
      ...item,
      codigo_produto: item.codigo_revista,
      ean: null,
      sugestao_produto_id: sugestao?.produto_id ?? null,
      sugestao_confianca: sugestao?.confianca ?? null,
      sugestao_motivo: sugestao?.motivo ?? null,
      preco_venda_sugerido_centavos:
        produtoSugerido?.preco_venda_centavos ?? item.preco_revenda_centavos ?? item.custo_real_unitario_centavos,
      encomendas_aguardando: sugestao ? (encomendasPorProduto.get(sugestao.produto_id) ?? 0) : 0
    };
  });

  return reply.send({
    origem: 'EXTRATO_BOTICARIO',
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
  });
}
