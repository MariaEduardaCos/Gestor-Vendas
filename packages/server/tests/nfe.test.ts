import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { gerarUuidV7 } from '@consultorasync/core';
import { limparOperacoes } from './helpers.js';

const XML_NFE_EXEMPLO = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">
  <NFe>
    <infNFe Id="NFe35261200111222000199550010000991111123456789" versao="4.00">
      <ide>
        <nNF>99111</nNF>
        <serie>1</serie>
        <dhEmi>2026-12-27T10:00:00-03:00</dhEmi>
      </ide>
      <emit>
        <CNPJ>71673990000177</CNPJ>
        <xNome>NATURA COSMETICOS S/A</xNome>
        <xFant>NATURA</xFant>
      </emit>
      <det nItem="1">
        <prod>
          <cProd>55958</cProd>
          <cEAN>7899563201142</cEAN>
          <xProd>HIDRATANTE TODODIA ALGODAO 400ML</xProd>
          <qCom>2.0000</qCom>
          <vUnCom>35.00</vUnCom>
          <vProd>70.00</vProd>
        </prod>
      </det>
      <det nItem="2">
        <prod>
          <cProd>88100</cProd>
          <cEAN>7899563288101</cEAN>
          <xProd>SABONETE LIQUIDO ERVA DOCE</xProd>
          <qCom>1.0000</qCom>
          <vUnCom>30.00</vUnCom>
          <vProd>30.00</vProd>
        </prod>
      </det>
      <total>
        <ICMSTot>
          <vProd>100.00</vProd>
          <vFrete>10.00</vFrete>
          <vDesc>0.00</vDesc>
          <vOutro>0.00</vOutro>
          <vNF>110.00</vNF>
        </ICMSTot>
      </total>
      <cobr>
        <dup>
          <nDup>001</nDup>
          <dVenc>2027-01-20</dVenc>
          <vDup>110.00</vDup>
        </dup>
      </cobr>
    </infNFe>
  </NFe>
</nfeProc>`;

/**
 * Testes de integração da Issue #21 (Importação de NF-e PDF/XML):
 * - Prévia de XML e DANFE PDF com sugestão de marca e casamento de produtos
 * - Confirmação gravando custo real, aprendendo EAN em ProdutoCodigo, vinculando encomenda FIFO e criando boletos
 * - Idempotência (reimportar a mesma chave não duplica compra, estoque nem boletos)
 * - Deduplicação de produto repetido em 2 linhas <det> do mesmo lote (EC-02)
 * - Isolamento multi-operação
 */
describe('Importação de NF-e (Issue #21)', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const operacoesCriadas: string[] = [];

  async function criarOperacao(nome: string) {
    const operacaoId = gerarUuidV7();
    const operadorId = gerarUuidV7();
    operacoesCriadas.push(operacaoId);

    await prisma.operacao.create({ data: { id: operacaoId, nome } });
    await prisma.operador.create({
      data: { id: operadorId, operacao_id: operacaoId, nome: 'Revendedora', ativo: true }
    });

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { operacao_id: operacaoId, operador_id: operadorId }
    });
    const token = login.json().token as string;

    const resMarca = await app.inject({
      method: 'POST',
      url: '/api/marcas',
      headers: { Authorization: `Bearer ${token}` },
      payload: { nome: 'Natura', percentual_padrao: 30 }
    });
    const marcaId = resMarca.json().id as string;

    return { operacaoId, token, marcaId };
  }

  beforeAll(async () => {
    await app.ready();
  });

  afterAll(async () => {
    await limparOperacoes(prisma, operacoesCriadas);
    await app.close();
    await prisma.$disconnect();
  });

  it('gera prévia do XML, confirma com custo real, aprende EAN, vincula encomenda FIFO, cria boleto e garante idempotência', async () => {
    const { operacaoId, token, marcaId } = await criarOperacao('Op NFe Principal');

    // Cria cliente + produto existente + encomenda aguardando 1 unidade
    const clienteId = gerarUuidV7();
    const produtoExistenteId = gerarUuidV7();
    const encomendaId = gerarUuidV7();
    const contaId = gerarUuidV7();
    const itemContaId = gerarUuidV7();

    await prisma.cliente.create({ data: { id: clienteId, operacao_id: operacaoId, nome: 'Ana Paula' } });
    await prisma.produto.create({
      data: {
        id: produtoExistenteId,
        operacao_id: operacaoId,
        marca_id: marcaId,
        nome: 'Hidratante Tododia Algodão',
        variante: '400ml',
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
        produto_id: produtoExistenteId,
        quantidade: 1,
        preco_unitario_centavos: 5990,
        custo_unitario_centavos: 4193,
        origem_custo: 'ESTIMADO_PERCENTUAL',
        status_entrega: 'AGUARDANDO_FABRICA'
      }
    });

    // 1. Prévia
    const resPrevia = await app.inject({
      method: 'POST',
      url: '/api/nfe/previa',
      headers: { Authorization: `Bearer ${token}` },
      payload: { xml: XML_NFE_EXEMPLO }
    });
    expect(resPrevia.statusCode).toBe(200);
    const previa = resPrevia.json();
    expect(previa.origem).toBe('XML');
    expect(previa.ja_importada).toBe(false);
    expect(previa.marca_sugerida_id).toBe(marcaId);
    expect(previa.itens).toHaveLength(2);
    expect(previa.itens[0].sugestao_produto_id).toBe(produtoExistenteId);
    expect(previa.itens[0].encomendas_aguardando).toBe(1);
    // Frete R$ 10 rateado: 70% (R$ 7) no item 1 -> (7000+700)/2 = 3850 centavos
    expect(previa.itens[0].custo_real_unitario_centavos).toBe(3850);

    // 2. Confirmação
    const payloadConfirmar = {
      chave_acesso: previa.nota.chave_acesso,
      numero_nota: previa.nota.numero,
      data_emissao: previa.nota.data_emissao,
      marca_id: marcaId,
      criar_boletos: true,
      duplicatas: previa.nota.duplicatas,
      itens: [
        {
          descricao: previa.itens[0].descricao,
          codigo_produto: previa.itens[0].codigo_produto,
          ean: previa.itens[0].ean,
          quantidade: previa.itens[0].quantidade,
          custo_real_unitario_centavos: previa.itens[0].custo_real_unitario_centavos,
          produto_id: produtoExistenteId
        },
        {
          descricao: previa.itens[1].descricao,
          codigo_produto: previa.itens[1].codigo_produto,
          ean: previa.itens[1].ean,
          quantidade: previa.itens[1].quantidade,
          custo_real_unitario_centavos: previa.itens[1].custo_real_unitario_centavos,
          preco_venda_centavos: 4990,
          produto_id: null
        }
      ]
    };

    const resConfirmar = await app.inject({
      method: 'POST',
      url: '/api/nfe/confirmar',
      headers: { Authorization: `Bearer ${token}` },
      payload: payloadConfirmar
    });
    expect(resConfirmar.statusCode).toBe(201);
    const conf = resConfirmar.json();
    expect(conf.ja_importada).toBe(false);
    expect(conf.produtos_criados).toBe(1);
    expect(conf.codigos_aprendidos).toBeGreaterThanOrEqual(2);
    expect(conf.itens_vinculados_clientes).toBe(1);
    expect(conf.boletos_criados).toBe(1);

    // Verifica custo real atualizado no produto e no ItemConta
    const prodAtualizado = await prisma.produto.findUnique({ where: { id: produtoExistenteId } });
    expect(prodAtualizado?.custo_centavos).toBe(3850);
    expect(prodAtualizado?.proveniencia_custo).toBe('INFORMADO');
    expect(prodAtualizado?.codigo_barras).toBe('7899563201142');

    const itemContaAtualizado = await prisma.itemConta.findUnique({ where: { id: itemContaId } });
    expect(itemContaAtualizado?.custo_unitario_centavos).toBe(3850);
    expect(itemContaAtualizado?.origem_custo).toBe('INFORMADO');

    // Verifica EAN aprendido em ProdutoCodigo
    const codEan = await prisma.produtoCodigo.findFirst({
      where: { operacao_id: operacaoId, tipo: 'EAN', valor: '7899563201142' }
    });
    expect(codEan?.fonte).toBe('NFE');

    // 3. Reimportar mesma NF-e (idempotência) não duplica nada
    const resReimport = await app.inject({
      method: 'POST',
      url: '/api/nfe/confirmar',
      headers: { Authorization: `Bearer ${token}` },
      payload: payloadConfirmar
    });
    expect(resReimport.statusCode).toBe(200);
    expect(resReimport.json().ja_importada).toBe(true);
    expect(resReimport.json().compra_id).toBe(conf.compra_id);

    const totalCompras = await prisma.compraMarca.count({ where: { operacao_id: operacaoId } });
    const totalBoletos = await prisma.boleto.count({ where: { operacao_id: operacaoId } });
    expect(totalCompras).toBe(1);
    expect(totalBoletos).toBe(1);
  });

  it('deduplica produto repetido em 2 linhas da mesma NF-e (EC-02) e respeita isolamento entre operações', async () => {
    const opA = await criarOperacao('Op NFe A');
    const opB = await criarOperacao('Op NFe B');

    const chave = '35261200111222000199550010000992221123456789';
    const resA = await app.inject({
      method: 'POST',
      url: '/api/nfe/confirmar',
      headers: { Authorization: `Bearer ${opA.token}` },
      payload: {
        chave_acesso: chave,
        numero_nota: '99222',
        data_emissao: '2026-12-27',
        marca_id: opA.marcaId,
        criar_boletos: false,
        itens: [
          {
            descricao: 'CREME MAOS CASTANHA',
            codigo_produto: '12345',
            ean: '7899563212345',
            quantidade: 2,
            custo_real_unitario_centavos: 2000,
            preco_venda_centavos: 3500,
            produto_id: null
          },
          {
            descricao: 'CREME MAOS CASTANHA',
            codigo_produto: '12345',
            ean: '7899563212345',
            quantidade: 1,
            custo_real_unitario_centavos: 1500,
            preco_venda_centavos: 3500,
            produto_id: null
          }
        ]
      }
    });
    expect(resA.statusCode).toBe(201);
    expect(resA.json().produtos_criados).toBe(1);

    // Outra operação (Op B) pode importar a mesma chave sem colisão de tenant
    const resB = await app.inject({
      method: 'POST',
      url: '/api/nfe/confirmar',
      headers: { Authorization: `Bearer ${opB.token}` },
      payload: {
        chave_acesso: chave,
        numero_nota: '99222',
        data_emissao: '2026-12-27',
        marca_id: opB.marcaId,
        criar_boletos: false,
        itens: [
          {
            descricao: 'CREME MAOS CASTANHA',
            codigo_produto: '12345',
            ean: '7899563212345',
            quantidade: 1,
            custo_real_unitario_centavos: 2000,
            preco_venda_centavos: 3500,
            produto_id: null
          }
        ]
      }
    });
    expect(resB.statusCode).toBe(201);
    expect(resB.json().ja_importada).toBe(false);
  });
});
