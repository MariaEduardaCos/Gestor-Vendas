import type { FastifyPluginAsync } from 'fastify';
import {
  confirmarImportacaoExtrato,
  confirmarImportacaoNfe,
  previaImportacaoExtrato,
  previaImportacaoNfe,
  type ConfirmarExtratoBody,
  type ConfirmarNfeBody,
  type PreviaExtratoBody,
  type PreviaNfeBody
} from '../services/importacao-compra.js';

/**
 * Rotas de importação de NF-e (issue #21). A lógica vive no serviço único de
 * importação de documento de compra; aqui só o registro das rotas.
 */
export const nfeRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook('preHandler', fastify.requireSession);

  fastify.post<{ Body: PreviaNfeBody }>('/api/nfe/previa', async (request, reply) =>
    previaImportacaoNfe(request, reply)
  );

  fastify.post<{ Body: ConfirmarNfeBody }>('/api/nfe/confirmar', async (request, reply) =>
    confirmarImportacaoNfe(fastify, request, reply)
  );

  fastify.post<{ Body: PreviaExtratoBody }>('/api/extrato/previa', async (request, reply) =>
    previaImportacaoExtrato(request, reply)
  );

  fastify.post<{ Body: ConfirmarExtratoBody }>('/api/extrato/confirmar', async (request, reply) =>
    confirmarImportacaoExtrato(fastify, request, reply)
  );
};
