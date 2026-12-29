import type { FastifyPluginAsync } from 'fastify';
import {
  createProblemDetails,
  gerarUuidV7,
  parsearTextoDanfePdf,
  parsearXmlNfe,
  sugerirCasamentoItemNfe,
  sugerirMarcaPorEmitente
} from '@consultorasync/core';
import { recalcularStatusEncomendas } from '../services/encomenda-status.js';
import { avisoSemCusto, ehCustoRealOuManual, estimarCusto, percentualEfetivoMarca } from '../services/custo-produto.js';

interface PreviaNfeBody {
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

interface ConfirmarNfeBody {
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
 * Importação de NF-e da marca (Issue #21):
 * - POST /api/nfe/previa: lê o XML em memória (não persiste o arquivo fiscal),
 *   verifica idempotência pela chave de 44 dígitos, sugere marca, casamento de
 *   produtos e mostra quantas encomendas de clientes estão aguardando cada item.
 * - POST /api/nfe/confirmar: grava compra com custo real, aprende códigos (EAN/SKU),
 *   vincula encomendas pendentes, pré-preenche a conferência e cria boletos sugeridos.
 */
export const nfeRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook('preHandler', fastify.requireSession);

  fastify.post<{ Body: PreviaNfeBody }>('/api/nfe/previa', async (request, reply) => {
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
    const chaveIdemp = `nfe:${nota.chave_acesso}`;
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

      // Preço sugerido só a partir de custo real + percentual efetivo da marca
      // (sem percentual genérico inventado). Sem custo real no documento, a
      // prévia já mostra a estimativa pelo percentual ou o aviso honesto.
      const pct = percentualEfetivoMarca(marcaSugerida);
      const temCustoReal = item.custo_real_unitario_centavos > 0;
      const precoVendaSugerido =
        produtoSugerido?.preco_venda_centavos ??
        (temCustoReal && pct !== null && pct > 0 && pct < 95
          ? Math.round(item.custo_real_unitario_centavos / (1 - pct / 100))
          : temCustoReal
            ? item.custo_real_unitario_centavos
            : 0);
      const estimativa = temCustoReal ? null : estimarCusto(precoVendaSugerido, marcaSugerida);

      return {
        ...item,
        brinde: false,
        sugestao_produto_id: sugestao?.produto_id ?? null,
        sugestao_confianca: sugestao?.confianca ?? null,
        sugestao_motivo: sugestao?.motivo ?? null,
        preco_venda_sugerido_centavos: precoVendaSugerido,
        custo_estimado_centavos: estimativa?.custo_centavos ?? null,
        custo_estimado_percentual: estimativa?.percentual ?? null,
        aviso_custo: temCustoReal
          ? null
          : estimativa
            ? `Sem custo real no documento: custo estimado pela sua comissão de ${String(estimativa.percentual).replace('.', ',')}% sobre o preço de venda.`
            : avisoSemCusto({ marca: marcaSugerida, precoCentavos: precoVendaSugerido }),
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
        percentual_padrao: percentualEfetivoMarca(m)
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
  });

  fastify.post<{ Body: ConfirmarNfeBody }>('/api/nfe/confirmar', async (request, reply) => {
    const session = request.session!;
    const db = request.tenantPrisma!;
    const body = request.body;

    const chaveLimpa = (body?.chave_acesso ?? '').replace(/\D/g, '');
    if (chaveLimpa.length !== 44) {
      return reply
        .status(400)
        .type('application/problem+json')
        .send(createProblemDetails(400, 'CHAVE_INVALIDA', 'Chave da NF-e inválida', 'A chave de acesso deve ter 44 dígitos.'));
    }

    if (!body.marca_id) {
      return reply
        .status(400)
        .type('application/problem+json')
        .send(createProblemDetails(400, 'MARCA_OBRIGATORIA', 'Marca obrigatória', 'Escolha a marca correspondente a esta NF-e.'));
    }

    if (!Array.isArray(body.itens) || body.itens.length === 0) {
      return reply
        .status(400)
        .type('application/problem+json')
        .send(createProblemDetails(400, 'ITENS_OBRIGATORIOS', 'Sem itens', 'A NF-e precisa ter pelo menos um item.'));
    }

    const chaveIdemp = `nfe:${chaveLimpa}`;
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

    // Produto novo sem custo real e sem preço: não dá para estimar nem cadastrar
    // com preço zero silencioso — pede o preço na prévia.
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

      const numeroPedido = body.numero_nota ? `NF ${body.numero_nota}` : null;
      const obs = [
        body.observacoes?.trim(),
        `Importada via NF-e (chave ...${chaveLimpa.slice(-8)})`
      ]
        .filter(Boolean)
        .join(' · ');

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

        // Resolve o custo do item/produto: real do documento > manual/real já
        // gravado > estimativa pelo percentual da marca > desconhecido honesto.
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
              // Sem custo real, estimativa/desconhecido nunca apaga manual/real gravado.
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
                fonte: 'NFE'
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
                fonte: 'NFE'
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
              descricao: `${marca.nome} · ${numeroPedido || 'NF-e'}${body.duplicatas.length > 1 ? ` (${dup.numero})` : ''}`,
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
          acao: 'IMPORTACAO_NFE',
          detalhes: `NF-e ${numeroPedido || chaveLimpa.slice(-8)} (${marca.nome}): ${body.itens.length} item(ns), ${produtosCriados} novo(s), ${codigosAprendidos} código(s) aprendido(s), ${boletosCriados} boleto(s).`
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
  });
};
