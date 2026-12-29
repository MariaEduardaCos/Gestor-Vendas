import type { FastifyPluginAsync } from 'fastify';
import { comprasConsultasRoutes } from './compras/consultas.js';
import { comprasCriarRoutes } from './compras/criar.js';
import { comprasConferenciaRoutes } from './compras/conferencia.js';
import { comprasFaltaFabricaRoutes } from './compras/falta-fabrica.js';
import { comprasEdicaoCancelamentoRoutes } from './compras/edicao-cancelamento.js';
import { comprasDivergenciaRoutes } from './compras/divergencia.js';

export const comprasRoutes: FastifyPluginAsync = async (fastify) => {
  await fastify.register(comprasConsultasRoutes);
  await fastify.register(comprasCriarRoutes);
  await fastify.register(comprasConferenciaRoutes);
  await fastify.register(comprasFaltaFabricaRoutes);
  await fastify.register(comprasEdicaoCancelamentoRoutes);
  await fastify.register(comprasDivergenciaRoutes);
};
