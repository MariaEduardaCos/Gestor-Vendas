import { describe, expect, it } from 'vitest';
import {
  parsearTextoDanfePdf,
  parsearXmlNfe,
  sugerirCasamentoItemNfe,
  sugerirMarcaPorEmitente
} from '../src/domain/nfe.js';

const XML_NATURA_EXEMPLO = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">
  <NFe>
    <infNFe Id="NFe35261200111222000199550010000482101123456789" versao="4.00">
      <ide>
        <nNF>48210</nNF>
        <serie>1</serie>
        <dhEmi>2026-12-20T10:30:00-03:00</dhEmi>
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
          <cProd>77147</cProd>
          <cEAN>SEM GTIN</cEAN>
          <xProd>KAIAK FEMININO DESODORANTE COLONIA 100ML</xProd>
          <qCom>1.0000</qCom>
          <vUnCom>130.00</vUnCom>
          <vProd>130.00</vProd>
          <vDesc>10.00</vDesc>
        </prod>
      </det>
      <total>
        <ICMSTot>
          <vProd>200.00</vProd>
          <vFrete>20.00</vFrete>
          <vDesc>10.00</vDesc>
          <vOutro>0.00</vOutro>
          <vNF>210.00</vNF>
        </ICMSTot>
      </total>
      <cobr>
        <dup>
          <nDup>001</nDup>
          <dVenc>2027-01-15</dVenc>
          <vDup>210.00</vDup>
        </dup>
      </cobr>
    </infNFe>
  </NFe>
</nfeProc>`;

describe('Parser de NF-e (Issue #21)', () => {
  it('extrai cabeçalho, itens, EAN, SEM GTIN, duplicatas e rateia frete proporcionalmente', () => {
    const nota = parsearXmlNfe(XML_NATURA_EXEMPLO);

    expect(nota.chave_acesso).toBe('35261200111222000199550010000482101123456789');
    expect(nota.numero).toBe('48210');
    expect(nota.serie).toBe('1');
    expect(nota.data_emissao).toBe('2026-12-20');
    expect(nota.emitente_nome).toBe('NATURA COSMETICOS S/A');
    expect(nota.frete_centavos).toBe(2000);
    expect(nota.valor_total_nota_centavos).toBe(21000);
    expect(nota.itens).toHaveLength(2);

    // Item 1: 70/200 = 35% do frete de R$ 20 = R$ 7,00 (700 centavos) -> total 7700 / 2 = 3850 centavos
    expect(nota.itens[0].ean).toBe('7899563201142');
    expect(nota.itens[0].frete_rateado_centavos).toBe(700);
    expect(nota.itens[0].custo_real_unitario_centavos).toBe(3850);

    // Item 2: SEM GTIN -> null; 130/200 = 65% do frete = R$ 13,00 (1300) - desconto 1000 -> total 13300 / 1 = 13300
    expect(nota.itens[1].ean).toBeNull();
    expect(nota.itens[1].frete_rateado_centavos).toBe(1300);
    expect(nota.itens[1].custo_real_unitario_centavos).toBe(13300);

    // Duplicata
    expect(nota.duplicatas).toEqual([
      { numero: '001', vencimento: '2027-01-15', valor_centavos: 21000 }
    ]);
  });

  it('rejeita XML inválido ou sem bloco infNFe', () => {
    expect(() => parsearXmlNfe('<html/>')).toThrow();
    expect(() => parsearXmlNfe('')).toThrow();
  });

  it('sugere casamento por EAN, código de revista e similaridade de nome', () => {
    const produtos = [
      { id: 'p1', nome: 'Hidratante Tododia Algodão', variante: '400ml', codigo_barras: '7899563201142', codigo_revista: '55958' },
      { id: 'p2', nome: 'Kaiak Feminino Colônia', variante: '100ml', codigo_barras: null, codigo_revista: '77147' },
      { id: 'p3', nome: 'Floratta Red Desodorante Colônia', variante: '75ml', codigo_barras: null, codigo_revista: null }
    ];

    expect(
      sugerirCasamentoItemNfe({ ean: '7899563201142', codigo_produto: '999', descricao: 'Outro' }, produtos)
    ).toEqual({ produto_id: 'p1', confianca: 'ALTA', motivo: 'EAN' });

    expect(
      sugerirCasamentoItemNfe({ ean: null, codigo_produto: '77147', descricao: 'Qualquer' }, produtos)
    ).toEqual({ produto_id: 'p2', confianca: 'ALTA', motivo: 'CODIGO_PRODUTO' });

    expect(
      sugerirCasamentoItemNfe({ ean: null, codigo_produto: '00000', descricao: 'FLORATTA RED DESODORANTE COLONIA 75ML' }, produtos)
    ).toEqual({ produto_id: 'p3', confianca: 'MEDIA', motivo: 'NOME' });
  });

  it('sugere marca cadastrada a partir do emitente da NF-e', () => {
    const marcas = [
      { id: 'm1', nome: 'O Boticário' },
      { id: 'm2', nome: 'Natura' },
      { id: 'm3', nome: 'Eudora' }
    ];
    expect(sugerirMarcaPorEmitente('NATURA COSMETICOS S/A', 'NATURA', marcas)).toBe('m2');
    expect(sugerirMarcaPorEmitente('BOTICARIO PRODUTOS DE BELEZA LTDA', null, marcas)).toBe('m1');
  });

  it('extrai chave, itens, frete rateado e duplicatas de texto de DANFE em PDF', () => {
    const textoPdf = [
      'DANFE - DOCUMENTO AUXILIAR DA NOTA FISCAL ELETRONICA',
      'NATURA COSMETICOS S/A - CNPJ 71.673.990/0001-77',
      'N° 48210 SERIE 1 DATA DA EMISSAO 20/12/2026',
      'CHAVE DE ACESSO: 3526 1200 1112 2200 0199 5500 1000 0482 1011 2345 6789',
      'FATURA / DUPLICATA: 001 15/01/2027 210,00',
      'VALOR TOTAL DOS PRODUTOS 200,00 VALOR DO FRETE 20,00 VALOR DO DESCONTO 10,00 VALOR TOTAL DA NOTA 210,00',
      'DADOS DOS PRODUTOS / SERVICOS',
      '55958 HIDRATANTE TODODIA ALGODAO 400ML 33049910 000 5102 UN 2 35,00 70,00',
      '77147 KAIAK FEMININO COLONIA 100ML 33030020 000 5102 UN 1 130,00 130,00'
    ].join('\n');

    const nota = parsearTextoDanfePdf(textoPdf);
    expect(nota.chave_acesso).toBe('35261200111222000199550010000482101123456789');
    expect(nota.numero).toBe('48210');
    expect(nota.data_emissao).toBe('2026-12-20');
    expect(nota.frete_centavos).toBe(2000);
    expect(nota.itens).toHaveLength(2);
    expect(nota.itens[0].codigo_produto).toBe('55958');
    expect(nota.itens[0].quantidade).toBe(2);
    expect(nota.itens[0].frete_rateado_centavos).toBe(700);
    expect(nota.duplicatas).toEqual([{ numero: '001', vencimento: '2027-01-15', valor_centavos: 21000 }]);
  });

  it('rejeita PDF escaneado sem texto selecionável', () => {
    expect(() => parsearTextoDanfePdf('   ')).toThrow();
  });

  it('interpreta DANFE da loja com CST separado (0 60), valor unitário com 10 casas decimais e continuação de descrição (Issue #23)', () => {
    const textoDanfeLoja = [
      'DANFE - DOCUMENTO AUXILIAR DA NOTA FISCAL ELETRONICA',
      'BOTICARIO PRODUTOS DE BELEZA LTDA - CNPJ 11.222.333/0001-81',
      'N° 000123456 SERIE 2 DATA DA EMISSAO 27/12/2026',
      'CHAVE DE ACESSO: 4126 1211 2223 3300 0181 5500 2000 1234 5619 8765 4321',
      'VALOR TOTAL DOS PRODUTOS 504,47 VALOR DO FRETE 0,00 VALOR DO DESCONTO 0,00 VALOR TOTAL DA NOTA 504,47',
      'DADOS DOS PRODUTOS / SERVICOS',
      'CODIGO DESCRICAO DO PRODUTO NCM/SH CST CFOP UN QUANT VALOR UNIT VALOR TOTAL',
      '55958 SIAGE COND CICA THERAPY 33059000 0 60 5405 UN 1,000 59,9900000000 59,99 0,00 0,00',
      '400ml',
      '55959 SIAGE SHAMPOO CICA THERAPY 33051000 0 60 5405 UN 2,000 49,9900000000 99,98 0,00 0,00',
      '350ml',
      '71234 EUDORA KISS ME DESODORANTE COLONIA 33030020 0 60 5405 UN 1,000 84,9000000000 84,90 0,00 0,00',
      '50ml',
      '82410 NATIVA SPA LOCAO HIDRATANTE AMEIXA 33049910 0 60 5405 UN 1,000 69,9000000000 69,90 0,00 0,00',
      '400ml',
      '83102 MATCH MASCARA CAPILAR FONTE DE NUTRICAO 33059000 0 60 5405 UN 1,000 54,9000000000 54,90 0,00 0,00',
      '250g',
      '84511 CUIDE-SE BEM SABONETE LIQUIDO MORANGO 34013000 060 5405 UN 2,000 27,4500000000 54,90 0,00 0,00',
      '150ml',
      '85009 MALBEC DESODORANTE ANTITRANSPIRANTE 33072010 0 60 5405 UN 1,000 39,9000000000 39,90 0,00 0,00',
      '86220 INTENSE BATOM CREMOSO ROSA 33041000 0 60 5405 UN 2,000 19,9950000000 40,00 0,00 0,00',
      '3,6g',
      'DADOS ADICIONAIS',
      'INFORMACOES COMPLEMENTARES',
      'Documento ficticio anonimizado para teste de regressao'
    ].join('\n');

    const nota = parsearTextoDanfePdf(textoDanfeLoja);

    expect(nota.itens).toHaveLength(8);
    expect(nota.total_produtos_centavos).toBe(50447);
    expect(nota.valor_total_nota_centavos).toBe(50447);

    // Soma dos itens confere exatamente com o total da nota
    const somaItens = nota.itens.reduce((acc, it) => acc + it.valor_total_centavos, 0);
    expect(somaItens).toBe(nota.total_produtos_centavos);

    // Item 1: código 5 dígitos, continuação "400ml", 10 casas decimais
    expect(nota.itens[0]).toMatchObject({
      codigo_produto: '55958',
      descricao: 'SIAGE COND CICA THERAPY 400ml',
      quantidade: 1,
      valor_unitario_centavos: 5999,
      valor_total_centavos: 5999,
      custo_real_unitario_centavos: 5999
    });

    // Item 2: quantidade 2,000, continuação "350ml"
    expect(nota.itens[1]).toMatchObject({
      codigo_produto: '55959',
      descricao: 'SIAGE SHAMPOO CICA THERAPY 350ml',
      quantidade: 2,
      valor_unitario_centavos: 4999,
      valor_total_centavos: 9998,
      custo_real_unitario_centavos: 4999
    });

    // Item 6: CST junto (060) continua aceito junto com CST separado (0 60)
    expect(nota.itens[5]).toMatchObject({
      codigo_produto: '84511',
      descricao: 'CUIDE-SE BEM SABONETE LIQUIDO MORANGO 150ml',
      quantidade: 2,
      valor_unitario_centavos: 2745,
      valor_total_centavos: 5490
    });

    // Item 8: arredondamento exato de 19,9950000000 -> 2000 centavos e DADOS ADICIONAIS não vaza para descrição
    expect(nota.itens[7]).toMatchObject({
      codigo_produto: '86220',
      descricao: 'INTENSE BATOM CREMOSO ROSA 3,6g',
      quantidade: 2,
      valor_unitario_centavos: 2000,
      valor_total_centavos: 4000,
      custo_real_unitario_centavos: 2000
    });

    // Código de 5 dígitos preserva casamento com o catálogo
    const casamento = sugerirCasamentoItemNfe(nota.itens[0], [
      { id: 'prod-1', nome: 'Siàge Condicionador Cica Therapy', variante: '400ml', codigo_revista: '55958' }
    ]);
    expect(casamento).toEqual({ produto_id: 'prod-1', confianca: 'ALTA', motivo: 'CODIGO_PRODUTO' });
  });

  it('arredonda valores decimais longos sem erro de ponto flutuante (ex.: 1,0050000000 -> 101 centavos)', () => {
    const texto = [
      'DANFE - DOCUMENTO AUXILIAR DA NOTA FISCAL ELETRONICA',
      'EUDORA COSMETICOS LTDA - CNPJ 11.222.333/0001-81',
      'CHAVE DE ACESSO: 4126 1211 2223 3300 0181 5500 2000 1234 5619 8765 4321',
      'DADOS DOS PRODUTOS / SERVICOS',
      '12345 AMOSTRA TESTE 33059000 0 60 5405 UN 1,000 1,0050000000 1,01'
    ].join('\n');

    const nota = parsearTextoDanfePdf(texto);
    expect(nota.itens).toHaveLength(1);
    expect(nota.itens[0].valor_unitario_centavos).toBe(101);
    expect(nota.itens[0].valor_total_centavos).toBe(101);
  });
});

