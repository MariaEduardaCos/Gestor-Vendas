import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { gerarUuidV7 } from '@consultorasync/core';
import { limparOperacoes } from './helpers.js';

// Issues #40 (um único "Importar documento da compra") e #44 (nome abreviado
// do extrato casa pelo código da revista com o catálogo).
// Fixtures fictícias no formato anonimizado; nenhum documento real.
const EXTRATO_FICTICIO = `
Extrato de Pedido
PEDIDO Nº DATA DO PEDIDO CICLO DO PEDIDO MOD. COMERCIAL DATA DO EXTRATO
987.654.321 10/11/2026 16/2026 Online 21/12/2026
ITENS ENTREGUES DO PEDIDO
CÓD. QTD. PRODUTO R$ TABELA R$ PRATICADO R$ REVENDA R$ A PAGAR R$ LUCRO OPERAÇÃO
70001 1 CJ SCH INSTANC CR DES H CP PNK/PIT 3x7ml 89,90 89,90 89,90 71,92 17,98 Venda
70002 2 LOC HID CPO AMEI/NEG 350ml 139,80 139,80 139,80 111,84 27,96 Venda
TOTAL 3 229,70 229,70 229,70 183,76 45,94
VALOR TOTAL DOS PRODUTOS 183,76
TOTAL A PAGAR (BOLETO) 183,76
LUCRO SUGERIDO 45,94
PLANO DE PAGAMENTO DO PEDIDO
PARCELA DOCTO Nº VCTO. CRÉDITO VALOR ORIGINAL SALDO TOTAL
1 111.222.333 11/12/2026 183,76 183,76 183,76
`;

const XML_NFE_FICTICIO = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">
  <NFe><infNFe Id="NFe35261200111222000199550010000992221123456789" versao="4.00">
    <ide><nNF>99222</nNF><serie>1</serie><dhEmi>2026-12-27T10:00:00-03:00</dhEmi></ide>
    <emit><CNPJ>71673990000177</CNPJ><xNome>NATURA COSMETICOS S/A</xNome><xFant>NATURA</xFant></emit>
    <det nItem="1"><prod><cProd>88100</cProd><cEAN>7899563288101</cEAN><xProd>SABONETE LIQUIDO ERVA DOCE</xProd><qCom>1.0000</qCom><vUnCom>30.00</vUnCom><vProd>30.00</vProd></prod></det>
    <total><ICMSTot><vProd>30.00</vProd><vFrete>0.00</vFrete><vDesc>0.00</vDesc><vOutro>0.00</vOutro><vNF>30.00</vNF></ICMSTot></total>
  </infNFe></NFe>
</nfeProc>`;

describe('Importar documento da compra unificado (#40) + nome do catálogo (#44)', () => {
  const prisma = new PrismaClient();
  const app = buildApp({ prisma });
  const operacoesCriadas: string[] = [];
  const referenciasCriadas: string[] = [];

  beforeAll(async () => {
    await app.ready();
  });

  afterAll(async () => {
    await prisma.produtoReferencia.deleteMany({ where: { id: { in: referenciasCriadas } } });
    await limparOperacoes(prisma, operacoesCriadas);
    await app.close();
    await prisma.$disconnect();
  });

  it('detecta extrato, usa nome completo do catálogo pelo código e sinaliza item sem casamento', async () => {
    const operacaoId = gerarUuidV7();
    const operadorId = gerarUuidV7();
    operacoesCriadas.push(operacaoId);
    await prisma.operacao.create({ data: { id: operacaoId, nome: 'Op Documento Unificado' } });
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
      payload: { nome: 'O Boticário', percentual_padrao: 20 }
    });
    const marcaId = marca.json().id as string;

    // Catálogo de referência com o nome completo do código 70001 (fictício).
    const referenciaId = gerarUuidV7();
    referenciasCriadas.push(referenciaId);
    await prisma.produtoReferencia.create({
      data: {
        id: referenciaId,
        marca_chave: 'o boticario',
        marca_nome: 'O Boticário',
        chave: 'teste-70001-documento-unificado',
        nome: 'Conjunto Instância Creme Desodorante Hidratante Corporal Pink e Pitanga',
        variante: '3x7ml',
        codigo_revista: '70001',
        preco_sugerido_centavos: 8990,
        ciclo: '16/2026',
        origem: 'OFICIAL'
      }
    });

    const previaRes = await app.inject({
      method: 'POST',
      url: '/api/documento-compra/previa',
      headers,
      payload: { texto_pdf: EXTRATO_FICTICIO }
    });
    expect(previaRes.statusCode).toBe(200);
    const previa = previaRes.json();
    expect(previa.tipo_documento).toBe('EXTRATO_BOTICARIO');
    expect(previa.documento.numero_pedido).toBe('987654321');
    expect(previa.itens).toHaveLength(2);

    // #44: nome completo do catálogo, original preservado como referência.
    expect(previa.itens[0].nome_exibicao).toContain('Conjunto Instância');
    expect(previa.itens[0].nome_catalogo).toContain('Conjunto Instância');
    expect(previa.itens[0].origem_nome).toBe('CATALOGO');
    expect(previa.itens[0].nome_abreviado_sem_casamento).toBe(false);
    expect(previa.itens[0].descricao_original).toContain('CJ SCH INSTANC');

    // Sem casamento: nome limpo e sinalizado.
    expect(previa.itens[1].nome_catalogo).toBeNull();
    expect(previa.itens[1].origem_nome).toBe('EXTRATO_ABREVIADO');
    expect(previa.itens[1].nome_abreviado_sem_casamento).toBe(true);
    expect(previa.itens[1].nome_exibicao).toBe('Loc Hid Cpo Amei/Neg 350ml');

    // Confirmação unificada: produto novo nasce com o nome completo.
    const confirmar = await app.inject({
      method: 'POST',
      url: '/api/documento-compra/confirmar',
      headers,
      payload: {
        tipo_documento: previa.tipo_documento,
        numero_pedido: previa.documento.numero_pedido,
        ciclo: previa.documento.ciclo,
        data_emissao: previa.documento.data,
        marca_id: marcaId,
        criar_boletos: true,
        duplicatas: previa.documento.duplicatas,
        itens: previa.itens.map((i: any) => ({
          descricao: i.nome_exibicao,
          codigo_produto: i.codigo_produto,
          ean: i.ean,
          quantidade: i.quantidade,
          custo_real_unitario_centavos: i.custo_real_unitario_centavos,
          brinde: i.brinde ?? false,
          preco_venda_centavos: i.preco_venda_sugerido_centavos,
          produto_id: i.sugestao_produto_id
        }))
      }
    });
    expect(confirmar.statusCode).toBe(201);
    const produtoCriado = await prisma.produto.findFirst({
      where: { operacao_id: operacaoId, codigo_revista: '70001' }
    });
    expect(produtoCriado?.nome).toContain('Conjunto Instância');
    expect(produtoCriado?.nome).not.toContain('CJ SCH');
  });

  it('detecta NF-e XML na mesma prévia e recusa arquivo não reconhecido', async () => {
    const operacaoId = gerarUuidV7();
    const operadorId = gerarUuidV7();
    operacoesCriadas.push(operacaoId);
    await prisma.operacao.create({ data: { id: operacaoId, nome: 'Op Documento XML' } });
    await prisma.operador.create({
      data: { id: operadorId, operacao_id: operacaoId, nome: 'Revendedora', ativo: true }
    });
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { operacao_id: operacaoId, operador_id: operadorId }
    });
    const headers = { Authorization: `Bearer ${login.json().token as string}` };

    const previaRes = await app.inject({
      method: 'POST',
      url: '/api/documento-compra/previa',
      headers,
      payload: { xml: XML_NFE_FICTICIO }
    });
    expect(previaRes.statusCode).toBe(200);
    const previa = previaRes.json();
    expect(previa.tipo_documento).toBe('NFE_XML');
    expect(previa.documento.chave_acesso).toHaveLength(44);
    expect(previa.itens[0].nome_exibicao).toBe('SABONETE LIQUIDO ERVA DOCE');

    const estranho = await app.inject({
      method: 'POST',
      url: '/api/documento-compra/previa',
      headers,
      payload: { texto_pdf: 'documento qualquer que nao e da compra' }
    });
    expect(estranho.statusCode).toBe(400);
  });
});
