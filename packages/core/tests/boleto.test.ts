import { describe, it, expect } from 'vitest';
import { lerCodigoBoleto, dataDoFatorVencimento, dvModulo10, formatarLinhaDigitavel } from '../src/domain/boleto.js';

const HOJE = '2026-12-17';
// Boleto Itaú de exemplo, muito usado em documentação: R$ 260,00, fator 9123.
const LINHA_ITAU = '34191.79001 01043.510047 91020.150008 5 91230000026000';
const BARRAS_ITAU = '34195912300000260001790001043510049102015000';

/** Monta uma conta de consumo válida (tipo de valor 6: valor em reais, DV módulo 10). */
function contaDeConsumo(valorCentavos: number): { barras: string; linha: string } {
  const semDv = `836${String(valorCentavos).padStart(11, '0')}${'0138'}${'1'.repeat(25)}`;
  const barras = semDv.slice(0, 3) + dvModulo10(semDv) + semDv.slice(3);
  const linha = [0, 1, 2, 3].map((i) => barras.slice(i * 11, i * 11 + 11)).map((b) => b + dvModulo10(b)).join('');
  return { barras, linha };
}

describe('lerCodigoBoleto: boleto bancário', () => {
  it('lê a linha digitável: banco, valor, vencimento e código de barras', () => {
    const r = lerCodigoBoleto(LINHA_ITAU, HOJE);
    expect(r).toEqual({
      ok: true,
      boleto: {
        tipo: 'BANCARIO',
        codigoBarras: BARRAS_ITAU,
        linhaDigitavel: LINHA_ITAU.replace(/\D/g, ''),
        bancoCodigo: '341',
        bancoNome: 'Itaú',
        valorCentavos: 26000,
        vencimento: '2022-09-29'
      }
    });
  });

  it('o código de barras lido pela câmera dá a mesma linha digitável', () => {
    const r = lerCodigoBoleto(BARRAS_ITAU, HOJE);
    expect(r.ok && r.boleto.linhaDigitavel).toBe(LINHA_ITAU.replace(/\D/g, ''));
  });

  it('recusa linha ou código com um número trocado', () => {
    expect(lerCodigoBoleto(LINHA_ITAU.replace('79001', '79002'), HOJE).ok).toBe(false);
    expect(lerCodigoBoleto(BARRAS_ITAU.slice(0, 20) + '9' + BARRAS_ITAU.slice(21), HOJE).ok).toBe(false);
    expect(lerCodigoBoleto('12345', HOJE)).toEqual({ ok: false, motivo: expect.stringContaining('47 ou 48') });
  });
});

describe('dataDoFatorVencimento: o fator recomeçou em 1000 no dia 22/02/2025', () => {
  it('usa a data mais próxima de hoje', () => {
    expect(dataDoFatorVencimento(1000, '2026-12-17')).toBe('2025-02-22');
    expect(dataDoFatorVencimento(1000, '2001-01-01')).toBe('2000-07-03');
    expect(dataDoFatorVencimento(9999, '2025-01-01')).toBe('2025-02-21');
    expect(dataDoFatorVencimento(1663, '2026-12-17')).toBe('2026-12-17');
  });

  it('fator zero: boleto sem vencimento', () => {
    expect(dataDoFatorVencimento(0, HOJE)).toBeNull();
  });
});

describe('lerCodigoBoleto: conta de consumo e tributo (começa com 8)', () => {
  it('lê o valor, sem banco nem vencimento, pela linha ou pelo código de barras', () => {
    const { barras, linha } = contaDeConsumo(15990);
    for (const entrada of [barras, linha]) {
      const r = lerCodigoBoleto(entrada, HOJE);
      expect(r).toMatchObject({ ok: true, boleto: { tipo: 'ARRECADACAO', codigoBarras: barras, linhaDigitavel: linha, valorCentavos: 15990, vencimento: null, bancoCodigo: null } });
    }
  });

  it('recusa bloco com dígito errado', () => {
    const { linha } = contaDeConsumo(15990);
    const errada = linha.slice(0, 11) + ((Number(linha[11]) + 1) % 10) + linha.slice(12);
    expect(lerCodigoBoleto(errada, HOJE).ok).toBe(false);
  });
});

describe('formatarLinhaDigitavel', () => {
  it('põe a pontuação do boleto', () => {
    expect(formatarLinhaDigitavel(LINHA_ITAU.replace(/\D/g, ''))).toBe(LINHA_ITAU);
    expect(formatarLinhaDigitavel(contaDeConsumo(100).linha)).toMatch(/^\d{11}-\d( \d{11}-\d){3}$/);
  });
});
