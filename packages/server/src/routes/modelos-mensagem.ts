import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  CATEGORIAS_MODELO_MENSAGEM,
  MODELOS_PADRAO_MENSAGEM,
  createProblemDetails,
  gerarUuidV7,
  modeloPadraoPorChave,
  variaveisDesconhecidas,
  type CategoriaModeloMensagem
} from '@consultorasync/core';
import { validar } from '../lib/validacao.js';

/**
 * Modelos de mensagem de WhatsApp da operação.
 *
 * - Os padrões do sistema (core) são semeados na primeira leitura: a
 *   revendedora nunca precisa digitar para começar.
 * - Editar um padrão grava a versão dela na mesma linha (chave continua);
 *   "restaurar padrão" volta ao texto do core. Padrão não se exclui.
 * - Modelo criado por ela (chave nula) pode ser editado e excluído.
 * - Tudo passa pelo tenantPrisma: modelo de outra operação é 404.
 * - Nada aqui envia mensagem. O app só abre a conversa do WhatsApp com o
 *   texto pronto (wa.me) ou copia o texto; quem envia é ela.
 */

const MAX_MODELOS_POR_OPERACAO = 60;

const schemaModelo = z.object({
  titulo: z.string().trim().min(2, 'dê um título ao modelo').max(80),
  quando: z.string().trim().max(120).nullable().optional(),
  categoria: z
    .enum(CATEGORIAS_MODELO_MENSAGEM.map((c) => c.codigo) as [CategoriaModeloMensagem, ...CategoriaModeloMensagem[]])
    .optional(),
  texto: z.string().trim().min(5, 'escreva o texto da mensagem').max(1000)
});

interface LinhaModelo {
  id: string;
  chave: string | null;
  categoria: string;
  titulo: string;
  quando: string | null;
  texto: string;
  ordem: number;
  criado_em: Date;
  atualizado_em: Date;
}

function paraResposta(m: LinhaModelo) {
  const padrao = modeloPadraoPorChave(m.chave);
  return {
    id: m.id,
    chave: m.chave,
    categoria: m.categoria,
    titulo: m.titulo,
    quando: m.quando,
    texto: m.texto,
    ordem: m.ordem,
    padrao: padrao !== null,
    /** true quando ela já editou o padrão (a tela oferece "restaurar"). */
    editado: padrao !== null && (m.titulo !== padrao.titulo || m.texto !== padrao.texto || (m.quando ?? '') !== padrao.quando),
    criado_em: m.criado_em.toISOString(),
    atualizado_em: m.atualizado_em.toISOString()
  };
}

function naoEncontrado(reply: FastifyReply) {
  return reply
    .status(404)
    .type('application/problem+json')
    .send(createProblemDetails(404, 'NOT_FOUND', 'Modelo Não Encontrado', 'O modelo não existe ou não pertence a esta operação.'));
}

function problema(reply: FastifyReply, status: number, codigo: string, titulo: string, detalhe: string) {
  return reply.status(status).type('application/problem+json').send(createProblemDetails(status, codigo, titulo, detalhe));
}

/** Variável com erro de digitação não entra: ela sairia da mensagem sem aviso. */
function conferirVariaveis(texto: string, reply: FastifyReply): boolean {
  const desconhecidas = variaveisDesconhecidas(texto);
  if (desconhecidas.length === 0) return true;
  problema(
    reply,
    400,
    'VARIAVEL_DESCONHECIDA',
    'Variável não reconhecida',
    `Não reconhecemos ${desconhecidas.map((v) => `{{${v}}}`).join(', ')}. Use {{cliente}}, {{valor}}, {{vencimento}}, {{itens}}, {{saldo}} ou {{revendedora}}.`
  );
  return false;
}

async function auditar(request: FastifyRequest, acao: string, detalhes: string) {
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

/** Semeia os padrões que ainda faltam (operação nova ou padrão novo em versão futura). */
async function semearPadroes(request: FastifyRequest) {
  const session = request.session!;
  await request.tenantPrisma.modeloMensagem.createMany({
    data: MODELOS_PADRAO_MENSAGEM.map((m, i) => ({
      id: gerarUuidV7(),
      operacao_id: session.operacaoId,
      chave: m.chave,
      categoria: m.categoria,
      titulo: m.titulo,
      quando: m.quando,
      texto: m.texto,
      ordem: i
    })),
    skipDuplicates: true
  });
}

export const modelosMensagemRoutes: FastifyPluginAsync = async (fastify) => {
  // GET /api/modelos-mensagem — lista da operação (semeia os padrões) + nome da revenda
  fastify.get('/api/modelos-mensagem', { preHandler: fastify.requireSession }, async (request) => {
    await semearPadroes(request);
    const [modelos, operacao] = await Promise.all([
      request.tenantPrisma.modeloMensagem.findMany({ orderBy: [{ ordem: 'asc' }, { criado_em: 'asc' }] }),
      request.tenantPrisma.operacao.findFirst({ select: { nome: true } })
    ]);
    return {
      // Para a variável {{revendedora}}: nome da revenda, com o nome de quem
      // está conectada como reserva se a operação não tiver nome útil.
      revendedora: operacao?.nome?.trim() || request.session!.operadorNome,
      modelos: modelos.map(paraResposta)
    };
  });

  // GET /api/modelos-mensagem/:id
  fastify.get<{ Params: { id: string } }>(
    '/api/modelos-mensagem/:id',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const modelo = await request.tenantPrisma.modeloMensagem.findUnique({ where: { id: request.params.id } });
      if (!modelo) return naoEncontrado(reply);
      return paraResposta(modelo);
    }
  );

  // POST /api/modelos-mensagem — modelo próprio da revendedora
  fastify.post('/api/modelos-mensagem', { preHandler: fastify.requireSession }, async (request, reply) => {
    const corpo = validar(schemaModelo, request.body, reply);
    if (!corpo) return;
    if (!conferirVariaveis(corpo.texto, reply)) return;

    await semearPadroes(request);
    const total = await request.tenantPrisma.modeloMensagem.count();
    if (total >= MAX_MODELOS_POR_OPERACAO) {
      return problema(reply, 400, 'LIMITE_MODELOS', 'Muitos modelos', `O limite é de ${MAX_MODELOS_POR_OPERACAO} modelos por revenda. Exclua um modelo próprio para criar outro.`);
    }

    const session = request.session!;
    const modelo = await request.tenantPrisma.modeloMensagem.create({
      data: {
        id: gerarUuidV7(),
        operacao_id: session.operacaoId,
        chave: null,
        categoria: corpo.categoria ?? 'GERAL',
        titulo: corpo.titulo,
        quando: corpo.quando?.trim() || null,
        texto: corpo.texto,
        ordem: 100 + total
      }
    });
    await auditar(request, 'CRIAR_MODELO_MENSAGEM', `Modelo de mensagem criado: ${modelo.titulo} (ID: ${modelo.id})`);
    return reply.status(201).send(paraResposta(modelo));
  });

  // PUT /api/modelos-mensagem/:id — editar (padrão editado vira a versão dela)
  fastify.put<{ Params: { id: string } }>(
    '/api/modelos-mensagem/:id',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const corpo = validar(schemaModelo, request.body, reply);
      if (!corpo) return;
      if (!conferirVariaveis(corpo.texto, reply)) return;

      const existente = await request.tenantPrisma.modeloMensagem.findUnique({ where: { id: request.params.id } });
      if (!existente) return naoEncontrado(reply);

      const atualizado = await request.tenantPrisma.modeloMensagem.update({
        where: { id: existente.id },
        data: {
          titulo: corpo.titulo,
          quando: corpo.quando?.trim() || null,
          texto: corpo.texto,
          // Categoria de padrão é fixa (é o que liga o modelo à tela certa);
          // modelo próprio pode mudar de categoria.
          categoria: existente.chave ? existente.categoria : (corpo.categoria ?? existente.categoria)
        }
      });
      await auditar(request, 'EDITAR_MODELO_MENSAGEM', `Modelo de mensagem editado: ${atualizado.titulo} (ID: ${atualizado.id})`);
      return paraResposta(atualizado);
    }
  );

  // POST /api/modelos-mensagem/:id/restaurar — padrão volta ao texto do sistema
  fastify.post<{ Params: { id: string } }>(
    '/api/modelos-mensagem/:id/restaurar',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const existente = await request.tenantPrisma.modeloMensagem.findUnique({ where: { id: request.params.id } });
      if (!existente) return naoEncontrado(reply);
      const padrao = modeloPadraoPorChave(existente.chave);
      if (!padrao) {
        return problema(reply, 400, 'MODELO_SEM_PADRAO', 'Modelo próprio', 'Este modelo foi criado por você e não tem texto padrão para restaurar.');
      }
      const restaurado = await request.tenantPrisma.modeloMensagem.update({
        where: { id: existente.id },
        data: { titulo: padrao.titulo, quando: padrao.quando, texto: padrao.texto, categoria: padrao.categoria }
      });
      await auditar(request, 'RESTAURAR_MODELO_MENSAGEM', `Modelo padrão restaurado: ${restaurado.titulo} (ID: ${restaurado.id})`);
      return paraResposta(restaurado);
    }
  );

  // DELETE /api/modelos-mensagem/:id — só modelo próprio; padrão se restaura
  fastify.delete<{ Params: { id: string } }>(
    '/api/modelos-mensagem/:id',
    { preHandler: fastify.requireSession },
    async (request, reply) => {
      const existente = await request.tenantPrisma.modeloMensagem.findUnique({ where: { id: request.params.id } });
      if (!existente) return naoEncontrado(reply);
      if (existente.chave) {
        return problema(
          reply,
          400,
          'MODELO_PADRAO_NAO_EXCLUI',
          'Modelo padrão',
          'Modelo padrão não se exclui: edite o texto do seu jeito ou restaure o original.'
        );
      }
      await request.tenantPrisma.modeloMensagem.delete({ where: { id: existente.id } });
      await auditar(request, 'EXCLUIR_MODELO_MENSAGEM', `Modelo de mensagem excluído: ${existente.titulo} (ID: ${existente.id})`);
      return { id: existente.id, sucesso: true };
    }
  );
};
