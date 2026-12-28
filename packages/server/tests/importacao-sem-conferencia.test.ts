import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { gerarUuidV7 } from '@consultorasync/core';
import { limparOperacoes } from './helpers.js';

/**
 * Issue #31: importação por documento dispensa conferência de caixa.
 * Confirmar entra direto no estoque/reserva; divergência é exceção depois.
 */
describe('Importação sem conferência de caixa (Issue #31)', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const operacoesCriadas: string[] = [];

  beforeAll(async () => {
    await app.ready();
  });

  afterAll(async () => {
    await limparOperacoes(prisma, operacoesCriadas);
    await app.close();
    await prisma.$disconnect();
  });

  it('confirma direto para estoque/reserva e registra divergência como exceção', async () => {
    const operacaoId = gerarUuidV7();
    const operadorId = gerarUuidV7();
    operacoesCriadas.push(operacaoId);
    await prisma.operacao.create({ data: { id: operacaoId, nome: 'Op Sem Conferencia' } });
    await prisma.operador.create({
      data: { id: operadorId, operacao_id: operacaoId, nome: 'Revendedora', ativo: true }
    });
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { operacao_id: operacaoId, operador_id: operadorId }
    });
    const token = login.json().token as string;
    const headers = { Authorization: `Bearer ${token}` };
    const marca = await app.inject({
      method: 'POST',
      url: '/api/marcas',
      headers,
      payload: { nome: 'Natura', percentual_padrao: 30 }
    });
    const marcaId = marca.json().id as string;

    const clienteId = gerarUuidV7();
    const produtoId = gerarUuidV7();
    const encomendaId = gerarUuidV7();
    const contaId = gerarUuidV7();
    const itemContaId = gerarUuidV7();
    await prisma.cliente.create({ data: { id: clienteId, operacao_id: operacaoId, nome: 'Cliente Teste' } });
    await prisma.produto.create({
      data: {
        id: produtoId,
        operacao_id: operacaoId,
        marca_id: marcaId,
        nome: 'Hidratante Teste',
        codigo_revista: '55958',
        preco_venda_centavos: 5990,
        custo_centavos: 4193,
        proveniencia_custo: 'ESTIMADO_PERCENTUAL'
      }
    });
    await prisma.encomenda.create({
      data: { id: encomendaId, operacao_id: operacaoId, cliente_id: clienteId, status: 'AGUARDANDO_FABRICA' }
    });
    await prisma.conta.create({
      data: { id: contaId, operacao_id: operacaoId, cliente_id: clienteId, encomenda_id: encomendaId, valor_total: 5990 }
    });
    await prisma.itemConta.create({
      data: {
        id: itemContaId,
        operacao_id: operacaoId,
        conta_id: contaId,
        encomenda_id: encomendaId,
        produto_id: produtoId,
        quantidade: 1,
        preco_unitario_centavos: 5990,
        custo_unitario_centavos: 4193,
        origem_custo: 'ESTIMADO_PERCENTUAL',
        status_entrega: 'AGUARDANDO_FABRICA'
      }
    });

    const confirmar = await app.inject({
      method: 'POST',
      url: '/api/nfe/confirmar',
      headers,
      payload: {
        chave_acesso: '35261200111222000199550010000993331123456789',
        numero_nota: '99333',
        data_emissao: '2026-12-28',
        marca_id: marcaId,
        criar_boletos: false,
        itens: [
          {
            descricao: 'HIDRATANTE TESTE',
            codigo_produto: '55958',
            quantidade: 3,
            custo_real_unitario_centavos: 3850,
            produto_id: produtoId
          }
        ]
      }
    });
    expect(confirmar.statusCode).toBe(201);
    const conf = confirmar.json();
    expect(conf.status_compra).toBe('CONFERIDA');
    expect(conf.itens_recebidos).toBe(3);

    const compra = await prisma.compraMarca.findUnique({ where: { id: conf.compra_id }, include: { itens: true } });
    expect(compra?.status).toBe('CONFERIDA');
    expect(compra?.itens.reduce((s, i) => s + i.quantidade_recebida, 0)).toBe(3);

    // Estoque imediato: 1 reservado para a cliente + 2 pronta-entrega
    const estoque = await prisma.estoqueItem.findUnique({
      where: { operacao_id_produto_id: { operacao_id: operacaoId, produto_id: produtoId } }
    });
    expect(estoque).toMatchObject({ presentes: 3, reservados: 1, pronta_entrega: 2 });

    const itemConta = await prisma.itemConta.findUnique({ where: { id: itemContaId } });
    expect(itemConta?.status_entrega).toBe('RESERVADO_PRESENTE');

    // Divergência: faltou 1 unidade de pronta-entrega
    const itemPronta = compra!.itens.find((i) => i.destinacao === 'PRONTA_ENTREGA')!;
    const divergencia = await app.inject({
      method: 'POST',
      url: `/api/compras-marca/${conf.compra_id}/divergencia`,
      headers,
      payload: {
        itens: [{ item_compra_id: itemPronta.id, quantidade: 1, motivo: 'FALTANTE' }],
        observacoes: 'Veio 1 a menos na caixa'
      }
    });
    expect(divergencia.statusCode).toBe(200);
    expect(divergencia.json()).toMatchObject({ status_compra: 'CONFERENCIA_EM_ANDAMENTO', total_divergente: 1 });

    const estoqueDepois = await prisma.estoqueItem.findUnique({
      where: { operacao_id_produto_id: { operacao_id: operacaoId, produto_id: produtoId } }
    });
    expect(estoqueDepois).toMatchObject({ presentes: 2, reservados: 1, pronta_entrega: 1 });

    const auditoria = await prisma.registroAuditoria.findFirst({
      where: { operacao_id: operacaoId, acao: 'DIVERGENCIA_COMPRA_MARCA' }
    });
    expect(auditoria).not.toBeNull();

    // Divergência maior que o recebido é recusada
    const invalida = await app.inject({
      method: 'POST',
      url: `/api/compras-marca/${conf.compra_id}/divergencia`,
      headers,
      payload: { itens: [{ item_compra_id: itemPronta.id, quantidade: 99, motivo: 'FALTANTE' }] }
    });
    expect(invalida.statusCode).toBe(400);
  });
});
