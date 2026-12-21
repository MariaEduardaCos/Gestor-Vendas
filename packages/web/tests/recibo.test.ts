import { describe, it, expect } from 'vitest';
import { caminhoRecibo } from '../src/types/recibo';

describe('recibo: caminho da API', () => {
  it('pagamento específico e conta inteira', () => {
    expect(caminhoRecibo({ contaId: 'c1', pagamentoId: 'p1' })).toBe('/api/contas/c1/pagamentos/p1/recibo');
    expect(caminhoRecibo({ contaId: 'c1' })).toBe('/api/contas/c1/recibo');
    expect(caminhoRecibo({ contaId: 'c1' }, '/api')).toBe('/api/contas/c1/recibo');
  });
});
