import type { FastifyPluginAsync } from 'fastify';
import {
  gerarUuidV7,
  createProblemDetails,
  lerCodigoBoleto,
  acharLinhaNoTexto,
  podeExecutar,
  validarMotivo,
  situacaoVencimento,
  procurarRepetido,
  registrarPagamento,
  validarDataPagamento,
  validarSubstituicao,
  estimarCobertura,
  type AcaoBoleto,
  type MotivoDiferenca,
  type MotivoSubstituicao,
  type StatusBoleto
} from '@consultorasync/core';

/**
 * Boletos que as marcas emitem para a revendedora.
 * Regras: documento "Regras dos boletos das marcas no ConsultoraSync" (18/12/2026) e
 * packages/core/src/domain/boleto-regras.ts.
 */

interface BoletoBody {
  descricao?: string;
  valor_centavos?: number;
  vencimento?: string;
  linha_digitavel?: string | null;
  marca_id?: string | null;
  compra_id?: string | null;
  /** true quando ela viu o aviso "Parece repetido" e quer salvar assim mesmo. */
  confirmar_parecido?: boolean;
}

interface PagarBody {
  data_pagamento?: string;
  valor_pago_centavos?: number;
  motivo_diferenca?: MotivoDiferenca | null;
}

interface MotivoBody {
  motivo?: string;
}

interface SubstituirBody {
  motivo?: string;
  tipo?: MotivoSubstituicao;
  novos?: Array<{ valor_centavos: number; vencimento: string; linha_digitavel?: string | null }>;
}

/**
 * Linha digitável (47 ou 48 números) ou código de barras lido pela câmera (44), com ou sem pontos.
 * Confere os dígitos verificadores e guarda sempre a linha digitável, que é o que se cola no app do banco.
 */
function lerLinhaDigitavel(valor: unknown, hoje: string): { linha: string | null } | { erro: string } {
  if (valor === null || valor === undefined || String(valor).trim() === '') return { linha: null };
  const lido = lerCodigoBoleto(String(valor), hoje);
  return lido.ok ? { linha: lido.boleto.linhaDigitavel } : { erro: lido.motivo };
}

function lerVencimento(valor: unknown): Date | null {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(valor)) return null;
  // Meio-dia UTC: a data não muda de dia em nenhum fuso do Brasil.
  const d = new Date(`${valor.slice(0, 10)}T12:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

const dataIso = (d: Date) => d.toISOString().slice(0, 10);

const problema = (status: number, codigo: string, titulo: string, detalhe: string, extra: Record<string, unknown> = {}) => ({
  ...createProblemDetails(status, codigo, titulo, detalhe),
  ...extra
});
const invalido = (detalhe: string) => problema(400, 'BAD_REQUEST', 'Dados Inválidos', detalhe);
const naoEncontrado = () => problema(404, 'NOT_FOUND', 'Boleto Não Encontrado', 'O boleto não existe ou não pertence a esta operação.');
const naoPermitido = (detalhe: string) => problema(409, 'ACAO_NAO_PERMITIDA', 'Ação Não Permitida', detalhe);

export const boletosRoutes: FastifyPluginAsync = async (fastify) => {
  const hojeLocal = () => new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10); // horário de Brasília
  const incluir = {
    marca: true,
    compra: { include: { itens: true } },
    substitui: { select: { id: true, descricao: true } },
    substitutos: { select: { id: true, descricao: true } }
  } as const;

  const formatar = (b: any, hoje: string) => {
    const vencimento = dataIso(b.vencimento);
    const status = b.status as StatusBoleto;
    const situacao = status === 'ABERTO' ? situacaoVencimento(vencimento, hoje) : null;
    const itens = (b.compra?.itens ?? []) as Array<{ quantidade_cancelada_falta: number }>;
    return {
      id: b.id,
      descricao: b.descricao,
      valor_centavos: b.valor_centavos,
      vencimento,
      linha_digitavel: b.linha_digitavel,
      status,
      situacao_vencimento: situacao,
      vencido: situacao?.situacao === 'VENCIDO',
      pago_em: b.pago_em?.toISOString() ?? null,
      valor_pago_centavos: b.valor_pago_centavos,
      encargos_centavos: b.encargos_centavos,
      desconto_centavos: b.desconto_centavos,
      motivo_diferenca: b.motivo_diferenca,
      motivo_status: b.motivo_status,
      marca_id: b.marca_id,
      marca_nome: b.marca?.nome ?? null,
      compra_id: b.compra_id,
      compra_numero_pedido: b.compra?.numero_pedido ?? null,
      // Avisos para ela conferir com a marca; o app não muda o boleto sozinho
      pedido_cancelado: b.compra?.status === 'CANCELADA',
      itens_em_falta: itens.reduce((t, i) => t + (i.quantidade_cancelada_falta || 0), 0),
      substitui: b.substitui ?? null,
      substitutos: b.substitutos ?? [],
      criado_em: b.criado_em.toISOString()
    };
  };

  async function auditar(request: any, acao: string, detalhes: string) {
    const session = request.session!;
    await request.tenantPrisma.registroAuditoria.create({
      data: {
        id: gerarUuidV7(),
        operacao_id: session.operacaoId,
        operador_id: session.operadorId,
        operador_nome: session.operadorNome,
        acao,
        detalhes,
        criado_em: new Date()
      }
    });
  }

  async function carregar(request: any, id: string) {
    return request.tenantPrisma.boleto.findUnique({ where: { id }, include: incluir });
  }

  /** Confere se a ação pode ser feita no estado atual; responde 409 se não puder. */
  function checar(reply: any, status: string, acao: AcaoBoleto) {
    const r = podeExecutar(status as StatusBoleto, acao);
    if (!r.ok) {
      reply.status(409).type('application/problem+json').send(naoPermitido(r.motivo));
      return false;
    }
    return true;
  }

  async function validar(request: any, body: BoletoBody, parcial: boolean) {
    const dados: Record<string, unknown> = {};
    if (!parcial || body.descricao !== undefined) {
      const descricao = String(body.descricao ?? '').trim();
      if (descricao.length < 2 || descricao.length > 120) return { erro: 'Informe uma descrição de 2 a 120 letras.' };
      dados.descricao = descricao;
    }
    if (!parcial || body.valor_centavos !== undefined) {
      const v = body.valor_centavos;
      if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0 || v > 100_000_000) return { erro: 'Informe o valor do boleto.' };
      dados.valor_centavos = v;
    }
    if (!parcial || body.vencimento !== undefined) {
      const d = lerVencimento(body.vencimento);
      if (!d) return { erro: 'Informe a data de vencimento.' };
      dados.vencimento = d;
    }
    if (body.linha_digitavel !== undefined) {
      const lida = lerLinhaDigitavel(body.linha_digitavel, hojeLocal());
      if ('erro' in lida) return { erro: lida.erro };
      dados.linha_digitavel = lida.linha;
    }
    if (body.compra_id !== undefined) {
      if (body.compra_id) {
        const compra = await request.tenantPrisma.compraMarca.findUnique({ where: { id: String(body.compra_id) } });
        if (!compra) return { erro: 'O pedido informado não foi encontrado.' };
        dados.compra_id = compra.id;
        if (!body.marca_id) dados.marca_id = compra.marca_id;
      } else dados.compra_id = null;
    }
    if (body.marca_id !== undefined) {
      if (body.marca_id) {
        const marca = await request.tenantPrisma.marca.findUnique({ where: { id: String(body.marca_id) } });
        if (!marca) return { erro: 'A marca informada não foi encontrada.' };
        dados.marca_id = marca.id;
      } else if (!dados.marca_id) dados.marca_id = null;
    }
    return { dados };
  }

  /** Marca obrigatória em boleto sem pedido: os boletos multimarca precisam dizer de qual marca são. */
  function faltaMarca(final: { marca_id?: unknown; compra_id?: unknown }) {
    return !final.compra_id && !final.marca_id;
  }

  /** Procura repetido entre os boletos da operação; devolve a resposta de erro ou null. */
  async function checarRepetido(request: any, candidato: any, confirmarParecido: boolean, ignorarId?: string) {
    const existentes = (await request.tenantPrisma.boleto.findMany({
      where: ignorarId ? { NOT: { id: ignorarId } } : {},
      select: { id: true, status: true, linha_digitavel: true, marca_id: true, valor_centavos: true, vencimento: true }
    })) as any[];
    const r = procurarRepetido(
      {
        linha_digitavel: candidato.linha_digitavel ?? null,
        marca_id: candidato.marca_id ?? null,
        valor_centavos: candidato.valor_centavos,
        vencimento: dataIso(candidato.vencimento)
      },
      existentes.map((b) => ({ ...b, vencimento: dataIso(b.vencimento) }))
    );
    if (r.tipo === 'MESMA_LINHA') {
      return problema(409, 'BOLETO_REPETIDO', 'Boleto Repetido', 'Este boleto já foi lançado.', { existente_id: r.existenteId });
    }
    if (r.tipo === 'PARECIDO' && !confirmarParecido) {
      return problema(409, 'BOLETO_PARECIDO', 'Parece Repetido', 'Já existe um boleto da mesma marca, com o mesmo valor e vencimento. Salve de novo para confirmar.', {
        existente_id: r.existenteId
      });
    }
    return null;
  }

  /** Estimativa do que as clientes já pagaram dos itens de cada pedido. */
  async function coberturas(request: any, compraIds: string[]) {
    const resultado = new Map<string, { vendido_centavos: number; recebido_estimado_centavos: number }>();
    if (compraIds.length === 0) return resultado;
    const itensCompra = (await request.tenantPrisma.itemCompraMarca.findMany({
      where: { compra_id: { in: compraIds }, NOT: { item_conta_id: null } }
    })) as any[];
    const itensConta = (await request.tenantPrisma.itemConta.findMany({
      where: { id: { in: itensCompra.map((i) => i.item_conta_id) } },
      include: { conta: true }
    })) as any[];
    const porId = new Map(itensConta.map((i) => [i.id, i]));
    for (const compraId of compraIds) {
      const itens = itensCompra
        // Contas canceladas não entram: a cliente não vai pagar por elas
        .filter((i) => i.compra_id === compraId && porId.has(i.item_conta_id) && !String(porId.get(i.item_conta_id).conta.status).startsWith('CANCEL'))
        .map((i) => {
          const ic = porId.get(i.item_conta_id);
          const quantidade = Math.max(0, i.quantidade - (i.quantidade_cancelada_falta || 0));
          return { conta_id: ic.conta_id, valor_centavos: ic.preco_unitario_centavos * quantidade, conta: ic.conta };
        });
      const contas = [...new Map(itens.map((i) => [i.conta_id, i.conta])).values()]
        .map((c) => ({ id: c.id, valor_total: c.valor_total, total_pago: c.total_pago }));
      resultado.set(compraId, estimarCobertura(itens, contas));
    }
    return resultado;
  }

  // GET /api/boletos - Boletos da operação, totais, cobertura estimada e pedidos sem boleto
  fastify.get('/api/boletos', { preHandler: fastify.requireSession }, async (request, reply) => {
    const hoje = hojeLocal();
    const boletos = await request.tenantPrisma.boleto.findMany({ include: incluir, orderBy: [{ status: 'asc' }, { vencimento: 'asc' }] });
    const lista = boletos.map((b: any) => formatar(b, hoje));
    const abertos = lista.filter((b) => b.status === 'ABERTO');
    const pagos = lista.filter((b) => b.status === 'PAGO');

    const compraIds = [...new Set(lista.filter((b) => b.compra_id && (b.status === 'ABERTO' || b.status === 'PAGO')).map((b) => b.compra_id as string))];
    const cobertura = await coberturas(request, compraIds);

    const comBoleto = new Set(compraIds);
    const pedidosSemBoleto = (
      (await request.tenantPrisma.compraMarca.findMany({
        where: { status: 'CONFERIDA', pagamento_marca: 'BOLETO' },
        include: { marca: true },
        orderBy: { data_pedido: 'asc' }
      })) as any[]
    )
      .filter((c) => !comBoleto.has(c.id))
      .map((c) => ({ id: c.id, numero_pedido: c.numero_pedido, marca_nome: c.marca?.nome ?? null, data_pedido: c.data_pedido.toISOString() }));

    return reply.send({
      boletos: lista.map((b) => ({ ...b, cobertura_estimada: b.compra_id ? cobertura.get(b.compra_id) ?? null : null })),
      total_aberto_centavos: abertos.reduce((t, b) => t + b.valor_centavos, 0),
      total_vencido_centavos: abertos.filter((b) => b.vencido).reduce((t, b) => t + b.valor_centavos, 0),
      total_pago_centavos: pagos.reduce((t, b) => t + (b.valor_pago_centavos ?? b.valor_centavos), 0),
      total_encargos_centavos: pagos.reduce((t, b) => t + b.encargos_centavos, 0),
      pedidos_sem_boleto: pedidosSemBoleto
    });
  });

  // POST /api/boletos/ler-pdf - Acha a linha digitável no texto tirado do PDF (o navegador extrai o texto)
  fastify.post<{ Body: { texto?: string } }>('/api/boletos/ler-pdf', { preHandler: fastify.requireSession }, async (request, reply) => {
    const texto = String(request.body?.texto ?? '').slice(0, 200_000);
    const linha = acharLinhaNoTexto(texto, hojeLocal());
    if (!linha) {
      return reply
        .status(422)
        .type('application/problem+json')
        .send(problema(422, 'PDF_SEM_LINHA', 'Linha Não Encontrada', 'Não achei a linha digitável neste PDF. Se ele for uma foto do boleto, use a câmera.'));
    }
    const lido = lerCodigoBoleto(linha, hojeLocal());
    return reply.send(lido.ok ? lido.boleto : null);
  });

  // POST /api/boletos - Adicionar boleto
  fastify.post<{ Body: BoletoBody }>('/api/boletos', { preHandler: fastify.requireSession }, async (request, reply) => {
    const session = request.session!;
    const body = request.body || {};
    const v = await validar(request, body, false);
    if (v.erro) return reply.status(400).type('application/problem+json').send(invalido(v.erro));
    if (faltaMarca(v.dados!)) return reply.status(400).type('application/problem+json').send(invalido('Escolha a marca do boleto ou o pedido a que ele pertence.'));

    const repetido = await checarRepetido(request, v.dados, body.confirmar_parecido === true);
    if (repetido) return reply.status(409).type('application/problem+json').send(repetido);

    const boleto = await request.tenantPrisma.boleto.create({
      data: { id: gerarUuidV7(), operacao_id: session.operacaoId, ...(v.dados as any) },
      include: incluir
    });
    await auditar(
      request,
      'ADICIONAR_BOLETO',
      `Boleto "${boleto.descricao}" de ${boleto.valor_centavos} centavos, vence em ${dataIso(boleto.vencimento)} (ID: ${boleto.id})`
    );
    return reply.status(201).send(formatar(boleto, hojeLocal()));
  });

  // PUT /api/boletos/:id - Corrigir dados de um boleto aberto, com histórico
  fastify.put<{ Params: { id: string }; Body: BoletoBody }>('/api/boletos/:id', { preHandler: fastify.requireSession }, async (request, reply) => {
    const existente = await carregar(request, request.params.id);
    if (!existente) return reply.status(404).type('application/problem+json').send(naoEncontrado());
    if (!checar(reply, existente.status, 'EDITAR')) return;
    const body = request.body || {};
    const v = await validar(request, body, true);
    if (v.erro) return reply.status(400).type('application/problem+json').send(invalido(v.erro));
    const final = { ...existente, ...v.dados } as any;
    if (faltaMarca(final)) return reply.status(400).type('application/problem+json').send(invalido('Escolha a marca do boleto ou o pedido a que ele pertence.'));
    const repetido = await checarRepetido(request, final, body.confirmar_parecido === true, existente.id);
    if (repetido) return reply.status(409).type('application/problem+json').send(repetido);

    const boleto = await request.tenantPrisma.boleto.update({ where: { id: existente.id }, data: v.dados as any, include: incluir });
    const mudancas = Object.keys(v.dados!)
      .map((campo) => {
        const antes = (existente as any)[campo];
        const depois = (boleto as any)[campo];
        // Linha digitável nunca inteira na auditoria (sai na cópia JSON e na tela de auditoria).
        const fmt = (x: unknown) =>
          campo === 'linha_digitavel' && x
            ? `••••${String(x).replace(/\D/g, '').slice(-4)}`
            : x instanceof Date
              ? dataIso(x)
              : String(x ?? '—');
        return fmt(antes) === fmt(depois) ? null : `${campo}: ${fmt(antes)} → ${fmt(depois)}`;
      })
      .filter(Boolean);
    if (mudancas.length) await auditar(request, 'CORRIGIR_BOLETO', `Boleto "${boleto.descricao}" (ID: ${boleto.id}): ${mudancas.join('; ')}`);
    return reply.send(formatar(boleto, hojeLocal()));
  });

  // POST /api/boletos/:id/pagar - Marcar como pago, com data e valor pago
  fastify.post<{ Params: { id: string }; Body: PagarBody }>('/api/boletos/:id/pagar', { preHandler: fastify.requireSession }, async (request, reply) => {
    const existente = await carregar(request, request.params.id);
    if (!existente) return reply.status(404).type('application/problem+json').send(naoEncontrado());
    // Marcar pago de novo não muda nada (FR-043: não duplica a saída)
    if (existente.status === 'PAGO') return reply.send(formatar(existente, hojeLocal()));
    if (!checar(reply, existente.status, 'PAGAR')) return;

    const body = request.body || {};
    const data = validarDataPagamento(body.data_pagamento, hojeLocal());
    if (!data.ok) return reply.status(400).type('application/problem+json').send(invalido(data.motivo));
    const pagamento = registrarPagamento(existente.valor_centavos, body.valor_pago_centavos, body.motivo_diferenca);
    if (!pagamento.ok) return reply.status(400).type('application/problem+json').send(invalido(pagamento.motivo));

    const boleto = await request.tenantPrisma.boleto.update({
      where: { id: existente.id },
      data: { status: 'PAGO', pago_em: new Date(`${data.data}T12:00:00.000Z`), motivo_status: null, ...pagamento.pagamento },
      include: incluir
    });
    await auditar(
      request,
      'PAGAR_BOLETO',
      `Boleto "${boleto.descricao}" pago em ${data.data}, ${pagamento.pagamento.valor_pago_centavos} centavos` +
        (pagamento.pagamento.motivo_diferenca ? ` (diferença: ${pagamento.pagamento.motivo_diferenca})` : '') +
        ` (ID: ${boleto.id})`
    );
    return reply.send(formatar(boleto, hojeLocal()));
  });

  // POST /api/boletos/:id/reabrir - Desfazer pagamento marcado por engano, com justificativa
  fastify.post<{ Params: { id: string }; Body: MotivoBody }>('/api/boletos/:id/reabrir', { preHandler: fastify.requireSession }, async (request, reply) => {
    const existente = await carregar(request, request.params.id);
    if (!existente) return reply.status(404).type('application/problem+json').send(naoEncontrado());
    if (!checar(reply, existente.status, 'REABRIR')) return;
    const motivo = validarMotivo(request.body?.motivo);
    if (!motivo.ok) return reply.status(400).type('application/problem+json').send(invalido(motivo.motivo));

    const boleto = await request.tenantPrisma.boleto.update({
      where: { id: existente.id },
      data: {
        status: 'ABERTO',
        pago_em: null,
        valor_pago_centavos: null,
        encargos_centavos: 0,
        desconto_centavos: 0,
        motivo_diferenca: null,
        motivo_status: request.body!.motivo!.trim()
      },
      include: incluir
    });
    await auditar(request, 'REABRIR_BOLETO', `Boleto "${boleto.descricao}" reaberto: ${request.body!.motivo!.trim()} (ID: ${boleto.id})`);
    return reply.send(formatar(boleto, hojeLocal()));
  });

  // POST /api/boletos/:id/cancelar - A marca anulou a cobrança; o boleto fica no histórico
  fastify.post<{ Params: { id: string }; Body: MotivoBody }>('/api/boletos/:id/cancelar', { preHandler: fastify.requireSession }, async (request, reply) => {
    const existente = await carregar(request, request.params.id);
    if (!existente) return reply.status(404).type('application/problem+json').send(naoEncontrado());
    if (!checar(reply, existente.status, 'CANCELAR')) return;
    const motivo = validarMotivo(request.body?.motivo);
    if (!motivo.ok) return reply.status(400).type('application/problem+json').send(invalido(motivo.motivo));

    const boleto = await request.tenantPrisma.boleto.update({
      where: { id: existente.id },
      data: { status: 'CANCELADO', motivo_status: request.body!.motivo!.trim() },
      include: incluir
    });
    await auditar(request, 'CANCELAR_BOLETO', `Boleto "${boleto.descricao}" cancelado: ${request.body!.motivo!.trim()} (ID: ${boleto.id})`);
    return reply.send(formatar(boleto, hojeLocal()));
  });

  // POST /api/boletos/:id/substituir - Segunda via ou renegociação: o antigo sai dos totais e os novos entram
  fastify.post<{ Params: { id: string }; Body: SubstituirBody }>('/api/boletos/:id/substituir', { preHandler: fastify.requireSession }, async (request, reply) => {
    const session = request.session!;
    const existente = await carregar(request, request.params.id);
    if (!existente) return reply.status(404).type('application/problem+json').send(naoEncontrado());
    if (!checar(reply, existente.status, 'SUBSTITUIR')) return;

    const body = request.body || {};
    const tipo: MotivoSubstituicao = body.tipo === 'RENEGOCIACAO' ? 'RENEGOCIACAO' : 'SEGUNDA_VIA';
    const motivo = validarMotivo(body.motivo);
    if (!motivo.ok) return reply.status(400).type('application/problem+json').send(invalido(motivo.motivo));
    const novos = Array.isArray(body.novos) ? body.novos : [];
    const regra = validarSubstituicao(tipo, novos);
    if (!regra.ok) return reply.status(400).type('application/problem+json').send(invalido(regra.motivo));

    const hoje = hojeLocal();
    const dadosNovos = [];
    for (const [i, n] of novos.entries()) {
      const linha = lerLinhaDigitavel(n.linha_digitavel, hoje);
      if ('erro' in linha) return reply.status(400).type('application/problem+json').send(invalido(`Boleto novo ${i + 1}: ${linha.erro}`));
      dadosNovos.push({
        id: gerarUuidV7(),
        operacao_id: session.operacaoId,
        descricao: novos.length > 1 ? `${existente.descricao} (${i + 1}/${novos.length})` : `${existente.descricao} (2ª via)`,
        valor_centavos: n.valor_centavos,
        vencimento: lerVencimento(n.vencimento)!,
        linha_digitavel: linha.linha,
        marca_id: existente.marca_id,
        compra_id: existente.compra_id,
        substitui_id: existente.id
      });
    }

    await request.tenantPrisma.$transaction([
      request.tenantPrisma.boleto.update({
        where: { id: existente.id },
        data: { status: 'SUBSTITUIDO', motivo_status: `${tipo === 'RENEGOCIACAO' ? 'Renegociação' : 'Segunda via'}: ${body.motivo!.trim()}` }
      }),
      ...dadosNovos.map((d) => request.tenantPrisma.boleto.create({ data: d }))
    ]);
    await auditar(
      request,
      'SUBSTITUIR_BOLETO',
      `Boleto "${existente.descricao}" substituído por ${dadosNovos.length} boleto(s) (${tipo}): ${body.motivo!.trim()} (ID: ${existente.id})`
    );
    const atualizado = await carregar(request, existente.id);
    return reply.send(formatar(atualizado, hoje));
  });

  // DELETE /api/boletos/:id - Só para boleto aberto lançado por engano
  fastify.delete<{ Params: { id: string } }>('/api/boletos/:id', { preHandler: fastify.requireSession }, async (request, reply) => {
    const existente = await carregar(request, request.params.id);
    if (!existente) return reply.status(404).type('application/problem+json').send(naoEncontrado());
    if (!checar(reply, existente.status, 'EXCLUIR')) return;
    await request.tenantPrisma.boleto.delete({ where: { id: existente.id } });
    await auditar(request, 'EXCLUIR_BOLETO', `Boleto "${existente.descricao}" de ${existente.valor_centavos} centavos (ID: ${existente.id})`);
    return reply.send({ id: existente.id, sucesso: true });
  });

  // PUT /api/compras-marca/:id/pagamento-marca - "BOLETO" ou "OUTRO" (pago por cartão ou Pix direto à marca)
  fastify.put<{ Params: { id: string }; Body: { pagamento_marca?: string } }>(
    '/api/compras-marca/:id/pagamento-marca',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const valor = request.body?.pagamento_marca;
      if (valor !== 'BOLETO' && valor !== 'OUTRO') return reply.status(400).type('application/problem+json').send(invalido('Escolha BOLETO ou OUTRO.'));
      const compra = await request.tenantPrisma.compraMarca.findUnique({ where: { id: request.params.id } });
      if (!compra) return reply.status(404).type('application/problem+json').send(problema(404, 'NOT_FOUND', 'Pedido Não Encontrado', 'O pedido não existe ou não pertence a esta operação.'));
      await request.tenantPrisma.compraMarca.update({ where: { id: compra.id }, data: { pagamento_marca: valor } });
      await auditar(request, 'PAGAMENTO_MARCA_PEDIDO', `Pedido ${compra.numero_pedido ?? compra.id}: pagamento à marca ${valor}`);
      return reply.send({ id: compra.id, pagamento_marca: valor });
    }
  );
};
