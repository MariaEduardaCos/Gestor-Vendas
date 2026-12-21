import { z } from 'zod';
import type { FastifyReply } from 'fastify';
import { createProblemDetails } from '@consultorasync/core';

/**
 * Validação de entrada com schema (zod). Tipo errado vira 400 com mensagem
 * clara, em vez de 500 ou comportamento estranho mais adiante.
 * Retorna os dados validados ou null (resposta 400 já enviada).
 */
export function validar<T>(schema: z.ZodType<T>, dados: unknown, reply: FastifyReply): T | null {
  const resultado = schema.safeParse(dados ?? {});
  if (resultado.success) return resultado.data;
  const detalhe = resultado.error.issues
    .map((i) => `${i.path.join('.') || 'corpo'}: ${i.message}`)
    .join('; ');
  reply
    .status(400)
    .type('application/problem+json')
    .send(createProblemDetails(400, 'DADOS_INVALIDOS', 'Dados inválidos', detalhe));
  return null;
}

const textoCurto = z.string().max(200);
const pin = z.string().max(16);

export const schemaCadastro = z.object({
  nome_negocio: textoCurto.optional(),
  nome: textoCurto.optional(),
  usuario: textoCurto.optional(),
  pin: pin.optional(),
  marcas_iniciais: z.array(z.string().max(100)).max(20).optional()
});

export const schemaEntrar = z.object({
  usuario: textoCurto.optional(),
  pin: pin.optional()
});

export const schemaLoginLegado = z.object({
  operacao_id: textoCurto.optional(),
  operador_id: textoCurto.optional(),
  pin: pin.optional()
});

export const schemaAcesso = z.object({
  usuario: textoCurto.optional(),
  pin_atual: pin.optional(),
  pin_novo: pin.optional()
});

/**
 * Paginação opcional das listagens: ?limite=&deslocamento=
 * Sem parâmetros, devolve até o teto (comportamento atual para uma operação);
 * com parâmetros, pagina de verdade. Valores inválidos caem no padrão.
 */
export function lerPaginacao(query: Record<string, unknown>, teto = 1000): { take: number; skip: number } {
  const limiteBruto = Number(query.limite);
  const deslocamentoBruto = Number(query.deslocamento);
  const take =
    Number.isInteger(limiteBruto) && limiteBruto > 0 ? Math.min(limiteBruto, teto) : teto;
  const skip = Number.isInteger(deslocamentoBruto) && deslocamentoBruto > 0 ? deslocamentoBruto : 0;
  return { take, skip };
}
