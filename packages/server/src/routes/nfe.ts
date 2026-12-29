import type { FastifyPluginAsync } from 'fastify';
import {
  confirmarImportacaoDocumentoCompra,
  confirmarImportacaoExtrato,
  confirmarImportacaoNfe,
  previaImportacaoDocumentoCompra,
  previaImportacaoExtrato,
  previaImportacaoNfe,
  type ConfirmarDocumentoCompraBody,
  type ConfirmarExtratoBody,
  type ConfirmarNfeBody,
  type PreviaDocumentoCompraBody,
  type PreviaExtratoBody,
  type PreviaNfeBody
} from '../services/importacao-compra.js';

/**
 * Rotas de importação de documento da compra. A tela usa só a rota única
 * /api/documento-compra (issue #40), que detecta NF-e XML, DANFE PDF e
 * extrato PDF pelo arquivo; /api/nfe e /api/extrato ficam por
 * compatibilidade. A lógica vive no serviço único de importação.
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

  fastify.post<{ Body: PreviaDocumentoCompraBody }>('/api/documento-compra/previa', async (request, reply) =>
    previaImportacaoDocumentoCompra(request, reply)
  );

  fastify.post<{ Body: ConfirmarDocumentoCompraBody }>(
    '/api/documento-compra/confirmar',
    async (request, reply) => confirmarImportacaoDocumentoCompra(fastify, request, reply)
  );
};
