/**
 * Leitura do código de um boleto: o código de barras (44 números, o que a câmera lê) ou a
 * linha digitável (47 números no boleto bancário, 48 em conta de consumo e tributo).
 * Confere os dígitos verificadores e extrai banco, valor e vencimento, para a revendedora
 * não precisar digitar nada.
 *
 * Boleto bancário (código de barras, posições a partir de 0):
 *   0-2 banco · 3 moeda · 4 DV geral · 5-8 fator de vencimento · 9-18 valor em centavos · 19-43 campo livre
 * Linha digitável bancária: campo 1 (banco, moeda e 5 do campo livre + DV), campo 2 (10 + DV),
 *   campo 3 (10 + DV), campo 4 (DV geral) e campo 5 (fator + valor).
 * Arrecadação (começa com 8): 0 produto · 1 segmento · 2 tipo de valor · 3 DV geral · 4-14 valor.
 *   A linha tem 4 blocos de 11 números, cada um com seu DV. Não traz vencimento padronizado.
 *
 * Fator de vencimento: dias desde 07/10/1997. Chegou a 9999 em 21/02/2025 e recomeçou em 1000
 * no dia 22/02/2025, então o mesmo fator aponta para duas datas: vale a mais próxima de hoje.
 */

export type TipoBoleto = 'BANCARIO' | 'ARRECADACAO';

export interface BoletoLido {
  tipo: TipoBoleto;
  /** 44 números. */
  codigoBarras: string;
  /** 47 (bancário) ou 48 (arrecadação) números, sem pontos nem espaços. */
  linhaDigitavel: string;
  /** Código do banco (só no bancário). */
  bancoCodigo: string | null;
  bancoNome: string | null;
  /** null quando o boleto não traz valor (valor em aberto). */
  valorCentavos: number | null;
  /** AAAA-MM-DD; null quando o boleto não traz vencimento. */
  vencimento: string | null;
}

export type ResultadoLeituraBoleto = { ok: true; boleto: BoletoLido } | { ok: false; motivo: string };

const BANCOS: Record<string, string> = {
  '001': 'Banco do Brasil',
  '033': 'Santander',
  '041': 'Banrisul',
  '070': 'BRB',
  '077': 'Inter',
  '104': 'Caixa',
  '208': 'BTG Pactual',
  '212': 'Original',
  '237': 'Bradesco',
  '260': 'Nubank',
  '290': 'PagBank',
  '323': 'Mercado Pago',
  '336': 'C6 Bank',
  '341': 'Itaú',
  '389': 'Mercantil',
  '422': 'Safra',
  '633': 'Rendimento',
  '655': 'Votorantim',
  '745': 'Citibank',
  '748': 'Sicredi',
  '756': 'Sicoob'
};

const DIA_MS = 24 * 60 * 60 * 1000;
const BASE_FATOR_ANTIGO = Date.UTC(1997, 9, 7); // fator 0
const BASE_FATOR_NOVO = Date.UTC(2025, 1, 22); // fator 1000 depois do reinício

/** Módulo 10 (pesos 2 e 1 a partir da direita), usado nos campos da linha digitável. */
export function dvModulo10(numeros: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = numeros.length - 1; i >= 0; i--) {
    const p = Number(numeros[i]) * peso;
    soma += p > 9 ? p - 9 : p;
    peso = peso === 2 ? 1 : 2;
  }
  return (10 - (soma % 10)) % 10;
}

function somaModulo11(numeros: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = numeros.length - 1; i >= 0; i--) {
    soma += Number(numeros[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  return soma;
}

/** DV geral do boleto bancário: 0, 10 e 11 viram 1. */
function dvGeralBancario(numeros: string): number {
  const dv = 11 - (somaModulo11(numeros) % 11);
  return dv === 0 || dv === 10 || dv === 11 ? 1 : dv;
}

/** Módulo 11 da arrecadação: resto 0 ou 1 dá DV 0. */
function dvModulo11Arrecadacao(numeros: string): number {
  const resto = somaModulo11(numeros) % 11;
  return resto === 0 || resto === 1 ? 0 : 11 - resto;
}

const paraData = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Data do fator de vencimento (a mais próxima da data de referência); null para fator 0. */
export function dataDoFatorVencimento(fator: number, hoje: string): string | null {
  if (!Number.isInteger(fator) || fator <= 0) return null;
  const referencia = Date.parse(`${hoje}T00:00:00Z`);
  const candidatas = [BASE_FATOR_ANTIGO + fator * DIA_MS];
  if (fator >= 1000) candidatas.push(BASE_FATOR_NOVO + (fator - 1000) * DIA_MS);
  const maisProxima = candidatas.reduce((a, b) => (Math.abs(b - referencia) < Math.abs(a - referencia) ? b : a));
  return paraData(maisProxima);
}

function lerBancario(codigo: string, hoje: string): ResultadoLeituraBoleto {
  const dv = Number(codigo[4]);
  if (dvGeralBancario(codigo.slice(0, 4) + codigo.slice(5)) !== dv) {
    return { ok: false, motivo: 'O código do boleto não confere (dígito verificador). Leia ou digite de novo.' };
  }
  const banco = codigo.slice(0, 3);
  const livre = codigo.slice(19);
  const campo1 = codigo.slice(0, 4) + livre.slice(0, 5);
  const campo2 = livre.slice(5, 15);
  const campo3 = livre.slice(15, 25);
  const linha =
    campo1 + dvModulo10(campo1) + campo2 + dvModulo10(campo2) + campo3 + dvModulo10(campo3) + codigo[4] + codigo.slice(5, 19);
  const valor = Number(codigo.slice(9, 19));
  return {
    ok: true,
    boleto: {
      tipo: 'BANCARIO',
      codigoBarras: codigo,
      linhaDigitavel: linha,
      bancoCodigo: banco,
      bancoNome: BANCOS[banco] ?? null,
      valorCentavos: valor > 0 ? valor : null,
      vencimento: dataDoFatorVencimento(Number(codigo.slice(5, 9)), hoje)
    }
  };
}

function lerArrecadacao(codigo: string): ResultadoLeituraBoleto {
  const tipoValor = codigo[2];
  if (!['6', '7', '8', '9'].includes(tipoValor)) {
    return { ok: false, motivo: 'Este código não parece ser de um boleto. Confira e tente de novo.' };
  }
  const modulo10 = tipoValor === '6' || tipoValor === '7';
  const dv = modulo10 ? dvModulo10 : dvModulo11Arrecadacao;
  if (dv(codigo.slice(0, 3) + codigo.slice(4)) !== Number(codigo[3])) {
    return { ok: false, motivo: 'O código do boleto não confere (dígito verificador). Leia ou digite de novo.' };
  }
  let linha = '';
  for (let i = 0; i < 4; i++) {
    const bloco = codigo.slice(i * 11, i * 11 + 11);
    linha += bloco + dv(bloco);
  }
  // 6 e 8: valor efetivo em reais; 7 e 9: valor de referência (não é o que se paga)
  const valor = Number(codigo.slice(4, 15));
  return {
    ok: true,
    boleto: {
      tipo: 'ARRECADACAO',
      codigoBarras: codigo,
      linhaDigitavel: linha,
      bancoCodigo: null,
      bancoNome: null,
      valorCentavos: (tipoValor === '6' || tipoValor === '8') && valor > 0 ? valor : null,
      vencimento: null
    }
  };
}

/**
 * Lê o que veio da câmera ou foi colado/digitado (pontos, espaços e traços são ignorados).
 * @param hoje AAAA-MM-DD, para escolher a data do fator de vencimento.
 */
export function lerCodigoBoleto(entrada: string | null | undefined, hoje: string): ResultadoLeituraBoleto {
  const n = (entrada ?? '').replace(/\D/g, '');

  if (n.length === 44) return n[0] === '8' ? lerArrecadacao(n) : lerBancario(n, hoje);

  if (n.length === 47) {
    const campos: Array<[string, string]> = [
      [n.slice(0, 9), n[9]],
      [n.slice(10, 20), n[20]],
      [n.slice(21, 31), n[31]]
    ];
    if (campos.some(([dados, dv]) => dvModulo10(dados) !== Number(dv))) {
      return { ok: false, motivo: 'A linha digitável tem um número errado. Confira e tente de novo.' };
    }
    const codigo = n.slice(0, 4) + n[32] + n.slice(33, 47) + n.slice(4, 9) + n.slice(10, 20) + n.slice(21, 31);
    return lerBancario(codigo, hoje);
  }

  if (n.length === 48 && n[0] === '8') {
    const blocos = [0, 1, 2, 3].map((i) => n.slice(i * 12, i * 12 + 12));
    const codigo = blocos.map((b) => b.slice(0, 11)).join('');
    const lido = lerArrecadacao(codigo);
    if (!lido.ok) return lido;
    if (lido.boleto.linhaDigitavel !== n) {
      return { ok: false, motivo: 'A linha digitável tem um número errado. Confira e tente de novo.' };
    }
    return lido;
  }

  return { ok: false, motivo: 'O código do boleto tem 47 ou 48 números (44 no código de barras).' };
}

/** Linha digitável com a pontuação que aparece no boleto. */
export function formatarLinhaDigitavel(linha: string): string {
  const n = linha.replace(/\D/g, '');
  if (n.length === 47) {
    return `${n.slice(0, 5)}.${n.slice(5, 10)} ${n.slice(10, 15)}.${n.slice(15, 21)} ${n.slice(21, 26)}.${n.slice(26, 32)} ${n[32]} ${n.slice(33)}`;
  }
  if (n.length === 48) {
    return [0, 1, 2, 3].map((i) => `${n.slice(i * 12, i * 12 + 11)}-${n[i * 12 + 11]}`).join(' ');
  }
  return linha;
}
