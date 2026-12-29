import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { gerarUuidV7, parsearTextoExtratoBoticario } from '@consultorasync/core';
import { limparOperacoes } from './helpers.js';

/**
 * Ordem da Maria (29/12/2026): documento de compra (NF-e XML, DANFE PDF ou
 * extrato PDF) sem custo real não grava zero silencioso — estima pelo
 * percentual da marca sobre o preço, identificado como estimativa. Brinde
 * de verdade (operação Brinde no extrato) continua custo real zero. Custo
 * manual/real já gravado nunca é apagado por documento sem custo.
 * Só dados fictícios.
 */
describe('Custo estimado na importação de documento sem custo real', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const operacao = gerarUuidV7();
  const operador = gerarUuidV7();
  let token: string;
  const auth = () => ({ authorization: `Bearer ${token}` });

  const criarMarcaDb = (nome: string, percentual: number | null) =>
    prisma.marca.create({ data: { id: gerarUuidV7(), operacao_id: operacao, nome, percentual_padrao: percentual } });

  beforeAll(async () => {
    await prisma.operacao.create({ data: { id: operacao, nome: 'Operação Custo Importação' } });
    await prisma.operador.create({ data: { id: operador, operacao_id: operacao, nome: 'Revendedora Teste' } });
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { operacao_id: operacao, operador_id: operador } });
    token = login.json().token;
  });

  afterAll(async () => {
    await limparOperacoes(prisma, [operacao]);
    await app.close();
    await prisma.$disconnect();
  });

  const confirmarDocumento = (marcaId: string, itens: unknown[], numeroPedido: string) =>
    app.inject({
      method: 'POST', url: '/api/documento-compra/confirmar', headers: auth(),
      payload: {
        tipo_documento: 'EXTRATO_BOTICARIO', numero_pedido: numeroPedido, marca_id: marcaId,
        criar_boletos: false, duplicatas: [], itens
      }
    });

  it('extrato: item de venda com a pagar zero não é brinde; confirmação estima pelo percentual', async () => {
    const extrato = parsearTextoExtratoBoticario(`
Extrato de Pedido
PEDIDO Nº DATA DO PEDIDO CICLO DO PEDIDO MOD. COMERCIAL DATA DO EXTRATO
555.444.333 10/11/2026 16/2026 Online 21/12/2026
ITENS ENTREGUES DO PEDIDO
CÓD. QTD. PRODUTO R$ TABELA R$ PRATICADO R$ REVENDA R$ A PAGAR R$ LUCRO OPERAÇÃO
55958 1 PRODUTO FICTICIO 100,00 100,00 100,00 0,00 0,00 Venda
TOTAL 1 100,00 100,00 100,00 0,00 0,00
TOTAL A PAGAR (BOLETO) 0,00
`);
    expect(extrato.itens[0]).toMatchObject({ brinde: false, custo_real_unitario_centavos: 0, preco_revenda_centavos: 10000 });

    const marca = await criarMarcaDb('Marca Extrato Estimada', 15);
    const res = await confirmarDocumento(marca.id, [{
      descricao: 'Produto Extrato Sem Custo', codigo_produto: '93001', quantidade: 1,
      custo_real_unitario_centavos: 0, preco_venda_centavos: 10000, produto_id: null, brinde: false
    }], '555444333');
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ itens_custo_estimado: 1, itens_sem_custo: 0 });
    const produto = await prisma.produto.findFirstOrThrow({ where: { operacao_id: operacao, nome: 'Produto Extrato Sem Custo' } });
    expect(produto).toMatchObject({ custo_centavos: 8500, proveniencia_custo: 'ESTIMADO_PERCENTUAL' });
    const item = await prisma.itemCompraMarca.findFirstOrThrow({ where: { operacao_id: operacao, produto_id: produto.id } });
    expect(item).toMatchObject({ custo_unitario_centavos: 8500, origem_custo: 'ESTIMADO_PERCENTUAL' });
  });

  it('extrato: brinde de verdade continua custo real zero informado', async () => {
    const marca = await criarMarcaDb('Marca Extrato Brinde', 15);
    const res = await confirmarDocumento(marca.id, [{
      descricao: 'Brinde Extrato Fictício', codigo_produto: '93002', quantidade: 1,
      custo_real_unitario_centavos: 0, preco_venda_centavos: 6000, produto_id: null, brinde: true
    }], '555444334');
    expect(res.statusCode).toBe(201);
    const produto = await prisma.produto.findFirstOrThrow({ where: { operacao_id: operacao, nome: 'Brinde Extrato Fictício' } });
    expect(produto).toMatchObject({ custo_centavos: 0, proveniencia_custo: 'INFORMADO' });
  });

  it('documento sem custo não apaga custo manual existente', async () => {
    const marca = await criarMarcaDb('Marca Documento Manual', 30);
    const produto = await prisma.produto.create({
      data: {
        id: gerarUuidV7(), operacao_id: operacao, marca_id: marca.id, nome: 'Existente Manual Documento',
        preco_venda_centavos: 10000, custo_centavos: 5555, proveniencia_custo: 'INFORMADO_MANUAL'
      }
    });
    const res = await confirmarDocumento(marca.id, [{
      descricao: 'Existente Manual Documento', quantidade: 1,
      custo_real_unitario_centavos: 0, produto_id: produto.id, brinde: false
    }], '555444335');
    expect(res.statusCode).toBe(201);
    expect(await prisma.produto.findUniqueOrThrow({ where: { id: produto.id } }))
      .toMatchObject({ custo_centavos: 5555, proveniencia_custo: 'INFORMADO_MANUAL' });
    const item = await prisma.itemCompraMarca.findFirstOrThrow({ where: { operacao_id: operacao, produto_id: produto.id } });
    expect(item).toMatchObject({ custo_unitario_centavos: 5555, origem_custo: 'INFORMADO_MANUAL' });
  });

  it('documento sem custo e marca sem percentual: desconhecido com aviso, nunca zero', async () => {
    const marca = await criarMarcaDb('Marca Documento Sem Percentual', null);
    const res = await confirmarDocumento(marca.id, [{
      descricao: 'Produto Documento Sem Percentual', quantidade: 1,
      custo_real_unitario_centavos: 0, preco_venda_centavos: 10000, produto_id: null, brinde: false
    }], '555444336');
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ itens_custo_estimado: 0, itens_sem_custo: 1 });
    expect(res.json().aviso_custo).toMatch(/percentual|desconhecido/i);
    const produto = await prisma.produto.findFirstOrThrow({ where: { operacao_id: operacao, nome: 'Produto Documento Sem Percentual' } });
    expect(produto).toMatchObject({ custo_centavos: null, proveniencia_custo: 'DESCONHECIDO' });
    const item = await prisma.itemCompraMarca.findFirstOrThrow({ where: { operacao_id: operacao, produto_id: produto.id } });
    expect(item).toMatchObject({ custo_unitario_centavos: null, origem_custo: 'DESCONHECIDO' });
  });

  it('NF-e sem custo real: prévia mostra estimativa identificada, não brinde nem zero', async () => {
    const marca = await criarMarcaDb('Natura', 30);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe"><NFe>
<infNFe Id="NFe35261200111222000199550010000994011123456789" versao="4.00">
<ide><nNF>99401</nNF><serie>1</serie><dhEmi>2026-12-27T10:00:00-03:00</dhEmi></ide>
<emit><CNPJ>71673990000177</CNPJ><xNome>NATURA COSMETICOS S/A</xNome><xFant>NATURA</xFant></emit>
<det nItem="1"><prod><cProd>94001</cProd><xProd>PRODUTO SEM CUSTO FICTICIO</xProd><qCom>1.0000</qCom><vUnCom>0.00</vUnCom><vProd>0.00</vProd></prod></det>
<total><ICMSTot><vProd>0.00</vProd><vNF>0.00</vNF></ICMSTot></total>
</infNFe></NFe></nfeProc>`;
    const previaRes = await app.inject({
      method: 'POST', url: '/api/documento-compra/previa', headers: auth(), payload: { xml }
    });
    expect(previaRes.statusCode).toBe(200);
    const item = previaRes.json().itens[0];
    expect(item.brinde).toBe(false);
    expect(item.custo_real_unitario_centavos).toBe(0);
    expect(item.aviso_custo).toMatch(/sem custo real|desconhecido|preço/i);
    expect(marca.percentual_padrao).toBe(30);
  });
});
