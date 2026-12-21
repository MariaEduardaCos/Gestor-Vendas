import { describe, it, expect } from 'vitest';
import { formatarReais, formatarData, diasDesde } from '../src/lib/api';

describe('formatação das telas', () => {
  it('formata centavos em reais', () => {
    expect(formatarReais(123456)).toContain('1.234,56');
    expect(formatarReais(0)).toContain('0,00');
    expect(formatarReais(null)).toContain('0,00');
    expect(formatarReais(undefined)).toContain('0,00');
  });

  it('formata data curta e trata ausência', () => {
    expect(formatarData(null)).toBe('—');
    expect(formatarData(undefined)).toBe('—');
    expect(formatarData('2026-12-21T12:00:00.000Z')).toMatch(/21\/12\/26/);
    // Data sem hora é dia de calendário: não pode voltar um dia no fuso local.
    expect(formatarData('2026-12-21')).toBe('21/12/26');
    expect(formatarData('2026-12-27')).toBe('27/12/26');
  });

  it('conta dias desde uma data', () => {
    const ontem = new Date(Date.now() - 86_400_000).toISOString();
    expect(diasDesde(ontem)).toBe(1);
  });
});
