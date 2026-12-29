import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { gerarUuidV7 } from '@consultorasync/core';
import { limparOperacoes } from './helpers.js';

// Fixture fictícia no formato do extrato real anonimizado (issue #28).
const EXTRATO_FICTICIO = `
Extrato de Pedido
PEDIDO Nº DATA DO PEDIDO CICLO DO PEDIDO MOD. COMERCIAL DATA DO EXTRATO
123.456.789 10/11/2026 16/2026 Online 21/12/2026
ITENS ENTREGUES DO PEDIDO
CÓD. QTD. PRODUTO R$ TABELA R$ PRATICADO R$ REVENDA R$ A PAGAR R$ LUCRO OPERAÇÃO
55958 1 SIAGE CONDICIONADOR 74,99 74,99 74,99 59,99 15,00 Venda
CICA THERAPY 400ML
58392 1 CJ DEM BOTI 60,90 0,00 0,00 0,00 0,00 Brinde
Revendedor
TOTAL 2 135,89 74,99 74,99 59,99 15,00
VALOR TOTAL DOS PRODUTOS 59,99
TOTAL A PAGAR (BOLETO) 59,99
LUCRO SUGERIDO 15,00
PLANO DE PAGAMENTO DO PEDIDO
PARCELA DOCTO Nº VCTO. CRÉDITO VALOR ORIGINAL SALDO TOTAL
1 111.222.333 11/12/2026 29,99 29,99 0,00
2 111.222.334 11/01/2027 30,00 30,00 30,00
PRODUTOS PROMOCIONADOS
55958 1 SIAGE CONDICIONADOR PROMO Desconto de 10%
`;

describe('Importação de extrato O Boticário (Issue #28)', () => {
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

  it('prévia casa pelo código da revista, confirma com custo real, brinde, parcelas e idempotência', async () => {
    const operacaoId = gerarUuidV7();
    const operadorId = gerarUuidV7();
    operacoesCriadas.push(operacaoId);
    await prisma.operacao.create({ data: { id: operacaoId, nome: 'Op Extrato' } });
    await prisma.operador.create({
      data: { id: operadorId, operacao_id: operacaoId, nome: 'Revendedora', ativo: true }
    });
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { operacao_id: operacaoId, operador_id: operadorId }
    });
    const headers = { Authorization: `Bearer ${login.json().token as string}` };
    const marca = await app.inject({
      method: 'POST',
      url: '/api/marcas',
      headers,
      payload: { nome: 'O Boticário', percentual_padrao: 15 }
    });
    const marcaId = marca.json().id as string;

    const produtoId = gerarUuidV7();
    await prisma.produto.create({
      data: {
        id: produtoId,
        operacao_id: operacaoId,
        marca_id: marcaId,
        nome: 'Siàge Condicionador Cica Therapy',
        variante: '400ml',
        codigo_revista: '55958',
        preco_venda_centavos: 7499,
        custo_centavos: 6374,
        proveniencia_custo: 'ESTIMADO_PERCENTUAL'
      }
    });

    const previaRes = await app.inject({
      method: 'POST',
      url: '/api/extrato/previa',
      headers,
      payload: { texto_pdf: EXTRATO_FICTICIO }
    });
    expect(previaRes.statusCode).toBe(200);
    const previa = previaRes.json();
    expect(previa.ja_importada).toBe(false);
    expect(previa.extrato.numero_pedido).toBe('123456789');
    expect(previa.extrato.ciclo).toBe('16/2026');
    expect(previa.itens).toHaveLength(2);
    expect(previa.itens[0].sugestao_produto_id).toBe(produtoId);
    expect(previa.itens[0].custo_real_unitario_centavos).toBe(5999);
    expect(previa.itens[1].brinde).toBe(true);
    expect(previa.extrato.duplicatas).toHaveLength(2);

    const payload = {
      numero_pedido: previa.extrato.numero_pedido,
      ciclo: previa.extrato.ciclo,
      data_emissao: previa.extrato.data_pedido,
      marca_id: marcaId,
      criar_boletos: true,
      duplicatas: previa.extrato.duplicatas,
      itens: previa.itens.map((i: any) => ({
        descricao: i.descricao,
        codigo_produto: i.codigo_produto,
        quantidade: i.quantidade,
        custo_real_unitario_centavos: i.custo_real_unitario_centavos,
        brinde: i.brinde ?? false,
        preco_venda_centavos: i.preco_venda_sugerido_centavos,
        produto_id: i.sugestao_produto_id
      }))
    };

    const confirmar = await app.inject({ method: 'POST', url: '/api/extrato/confirmar', headers, payload });
    expect(confirmar.statusCode).toBe(201);
    const conf = confirmar.json();
    expect(conf.status_compra).toBe('CONFERIDA');
    expect(conf.boletos_criados).toBe(2);
    expect(conf.itens_recebidos).toBe(2);

    const compra = await prisma.compraMarca.findUnique({ where: { id: conf.compra_id } });
    expect(compra?.numero_pedido).toBe('Pedido 123456789');

    const produto = await prisma.produto.findUnique({ where: { id: produtoId } });
    expect(produto?.custo_centavos).toBe(5999);
    expect(produto?.proveniencia_custo).toBe('INFORMADO');

    const estoque = await prisma.estoqueItem.findUnique({
      where: { operacao_id_produto_id: { operacao_id: operacaoId, produto_id: produtoId } }
    });
    expect(estoque).toMatchObject({ presentes: 1, pronta_entrega: 1 });

    const boletos = await prisma.boleto.findMany({ where: { operacao_id: operacaoId }, orderBy: { vencimento: 'asc' } });
    expect(boletos.map((b) => b.valor_centavos)).toEqual([2999, 3000]);

    // Reimportar o mesmo extrato não duplica compra nem boletos
    const reimport = await app.inject({ method: 'POST', url: '/api/extrato/confirmar', headers, payload });
    expect(reimport.statusCode).toBe(200);
    expect(reimport.json().ja_importada).toBe(true);
    expect(await prisma.compraMarca.count({ where: { operacao_id: operacaoId } })).toBe(1);
    expect(await prisma.boleto.count({ where: { operacao_id: operacaoId } })).toBe(2);
  });
});
