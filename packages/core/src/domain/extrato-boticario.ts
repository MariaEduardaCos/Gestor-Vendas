import { DomainError, createProblemDetails } from '../errors/problem-details.js';
import type { DocumentoCompra, ItemDocumentoCompra, ParcelaDocumentoCompra } from './documento-compra.js';

/**
 * Leitor do extrato de pedido do Grupo Boticário em PDF (issue #28).
 * Formato observado em extrato real de 28/12/2026 (documento não vai ao
 * repositório; fixture de teste é fictícia): cabeçalho com número do pedido,
 * data e ciclo; seção "ITENS ENTREGUES DO PEDIDO" com código da revista,
 * quantidade, nome abreviado (continuação na linha seguinte), preço de
 * tabela, praticado, revenda, valor a pagar (custo real), lucro e operação
 * (Venda/Brinde); totais; e plano de pagamento com parcelas.
 * A seção de produtos promocionados é ignorada para não duplicar itens.
 */
export interface ExtratoBoticarioParseado extends DocumentoCompra {
  numero_pedido: string;
  lucro_sugerido_centavos: number | null;
  itens_detalhe: Array<
    ItemDocumentoCompra & {
      preco_tabela_centavos: number;
      preco_praticado_centavos: number;
      valor_a_pagar_centavos: number;
      lucro_centavos: number;
    }
  >;
}

function centavosBr(raw: string): number {
  const limpo = raw.trim().replace(/\./g, '').replace(',', '.');
  const n = Number(limpo);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
}

function dataBrParaIso(raw: string | null | undefined): string | null {
  const m = raw?.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

const RE_ITEM =
  /^(\d{3,7})\s+(\d{1,4})\s+(.+?)\s+(\d{1,3}(?:\.\d{3})*,\d{2})\s+(\d{1,3}(?:\.\d{3})*,\d{2})\s+(\d{1,3}(?:\.\d{3})*,\d{2})\s+(\d{1,3}(?:\.\d{3})*,\d{2})\s+(\d{1,3}(?:\.\d{3})*,\d{2})\s+(Venda|Brinde)\b/i;

export function parsearTextoExtratoBoticario(texto: string): ExtratoBoticarioParseado {
  if (!texto || texto.trim().length < 80 || !/EXTRATO\s+DE\s+PEDIDO/i.test(texto)) {
    throw new DomainError(
      createProblemDetails(
        400,
        'EXTRATO_INVALIDO',
        'Extrato não reconhecido',
        'Este arquivo não parece ser o extrato de pedido do Grupo Boticário em PDF com texto selecionável.'
      )
    );
  }

  const linhas = texto
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const pedidoMatch =
    texto.match(/PEDIDO\s*N[º°o.]?\s*[:.]?\s*([\d.]{5,})/i) ??
    texto.match(/PEDIDO\s*N[º°o.]?[^\n]*\n\s*([\d.]{5,})/i);
  const numeroPedido = pedidoMatch ? pedidoMatch[1].replace(/\D/g, '') : '';
  if (!numeroPedido) {
    throw new DomainError(
      createProblemDetails(400, 'EXTRATO_SEM_PEDIDO', 'Número do pedido não encontrado', 'Não encontramos o número do pedido neste extrato.')
    );
  }

  const dataMatch = texto.match(/DATA\s+DO\s+PEDIDO[^\n]*\n[^\d\n]*[\d.]+\s+(\d{2}\/\d{2}\/\d{4})/i) ?? texto.match(/DATA\s+DO\s+PEDIDO[^\d]{0,40}(\d{2}\/\d{2}\/\d{4})/i);
  const data = dataBrParaIso(dataMatch?.[1]) ?? new Date().toISOString().slice(0, 10);
  const cicloMatch = texto.match(/CICLO\s+DO\s+PEDIDO[^\n]*\n[^\n]*?\d{2}\/\d{2}\/\d{4}\s+(\d{1,2}\/\d{4})/i) ?? texto.match(/CICLO\s+DO\s+PEDIDO[^\d]{0,40}(\d{1,2}\/\d{4})/i);
  const ciclo = cicloMatch ? cicloMatch[1] : null;

  const inicioItens = linhas.findIndex((l) => /ITENS\s+ENTREGUES/i.test(l));
  const fimItens = linhas.findIndex((l, i) => i > inicioItens && /^TOTAL\b/i.test(l));
  const trechoItens = inicioItens >= 0 ? linhas.slice(inicioItens + 1, fimItens > inicioItens ? fimItens : undefined) : linhas;

  type ItemDetalhe = ExtratoBoticarioParseado['itens_detalhe'][number];
  const itens: ItemDetalhe[] = [];
  let ultimo: ItemDetalhe | null = null;

  for (const linha of trechoItens) {
    const m = linha.match(RE_ITEM);
    if (m) {
      const [, codigo, qtdRaw, descricao, tabela, praticado, revenda, aPagar, lucro, operacao] = m;
      const quantidade = Math.max(1, Number(qtdRaw) || 1);
      const valorAPagar = centavosBr(aPagar);
      // Brinde é a operação do extrato; venda com a pagar zero é documento sem
      // custo real (estima pelo percentual), não brinde de custo zero.
      const brinde = /brinde/i.test(operacao);
      ultimo = {
        numero_item: itens.length + 1,
        codigo_revista: codigo,
        codigo_barras: null,
        descricao: descricao.trim(),
        quantidade,
        custo_real_unitario_centavos: brinde ? 0 : Math.round(valorAPagar / quantidade),
        preco_revenda_centavos: Math.round(centavosBr(revenda) / quantidade),
        brinde,
        preco_tabela_centavos: centavosBr(tabela),
        preco_praticado_centavos: centavosBr(praticado),
        valor_a_pagar_centavos: valorAPagar,
        lucro_centavos: centavosBr(lucro)
      };
      itens.push(ultimo);
      continue;
    }
    // Continuação da descrição abreviada (ex.: volume na linha seguinte),
    // ignorando cabeçalhos e a palavra solta da operação do brinde.
    if (
      ultimo &&
      linha.length >= 2 &&
      linha.length <= 60 &&
      /[A-Za-zÀ-ÿ]/.test(linha) &&
      !/^(C[ÓO]D\.?|QTD\.?|PRODUTO|TOTAL|AJUSTES|Revendedor|Consumidor)$/i.test(linha) &&
      !/\d{1,3}(?:\.\d{3})*,\d{2}/.test(linha)
    ) {
      ultimo.descricao = `${ultimo.descricao} ${linha}`.trim();
    } else if (!RE_ITEM.test(linha)) {
      // Linha estranha encerra a continuação do item anterior.
      if (/^(TOTAL|AJUSTES|VALOR|PLANO|PRODUTOS\s+PROMOCIONADOS)/i.test(linha)) ultimo = null;
    }
  }

  if (itens.length === 0) {
    throw new DomainError(
      createProblemDetails(
        400,
        'EXTRATO_SEM_ITENS',
        'Itens do extrato não encontrados',
        'Encontramos o extrato, mas não conseguimos ler a tabela de itens entregues. O layout pode ter mudado.'
      )
    );
  }

  const totalMatch = texto.match(/TOTAL\s+A\s+PAGAR\s*\(BOLETO\)[^\d]{0,30}(\d{1,3}(?:\.\d{3})*,\d{2})/i);
  const totalProdutosMatch = texto.match(/VALOR\s+TOTAL\s+DOS\s+PRODUTOS[^\d]{0,30}(\d{1,3}(?:\.\d{3})*,\d{2})/i);
  const lucroMatch = texto.match(/LUCRO\s+SUGERIDO(?!\s*\()[^\d]{0,30}(\d{1,3}(?:\.\d{3})*,\d{2})/i);
  const somaAPagar = itens.reduce((s, i) => s + i.valor_a_pagar_centavos, 0);

  // Parcelas do plano de pagamento: linha com nº, documento, vencimento e valores.
  const parcelas: ParcelaDocumentoCompra[] = [];
  const idxPlano = linhas.findIndex((l) => /PLANO\s+DE\s+PAGAMENTO/i.test(l));
  if (idxPlano >= 0) {
    for (const linha of linhas.slice(idxPlano + 1)) {
      if (/PRODUTOS\s+PROMOCIONADOS/i.test(linha)) break;
      const m = linha.match(/^(\d{1,2})\s+([\d.]{5,})\s+(\d{2}\/\d{2}\/\d{4})\s+(\d{1,3}(?:\.\d{3})*,\d{2})\s+(\d{1,3}(?:\.\d{3})*,\d{2})/);
      if (!m) continue;
      const vencimento = dataBrParaIso(m[3]);
      const valor = centavosBr(m[5]);
      if (vencimento && valor > 0) {
        parcelas.push({ numero: m[1].padStart(3, '0'), vencimento, valor_centavos: valor });
      }
    }
  }

  return {
    origem: 'EXTRATO_BOTICARIO',
    identificador: numeroPedido,
    numero_pedido: numeroPedido,
    emitente_nome: 'Grupo Boticário',
    data,
    ciclo,
    itens: itens.map(({ preco_tabela_centavos: _t, preco_praticado_centavos: _p, valor_a_pagar_centavos: _a, lucro_centavos: _l, ...item }) => item),
    itens_detalhe: itens,
    parcelas,
    total_produtos_centavos: totalProdutosMatch ? centavosBr(totalProdutosMatch[1]) : somaAPagar,
    valor_total_centavos: totalMatch ? centavosBr(totalMatch[1]) : somaAPagar,
    lucro_sugerido_centavos: lucroMatch ? centavosBr(lucroMatch[1]) : null
  };
}
