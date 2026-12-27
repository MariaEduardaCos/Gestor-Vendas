import { describe, it, expect } from 'vitest';
import { filtrarEstoque, temMovimentoAtual } from '../src/pages/estoque/filtros';
import type { EstoqueLinha } from '../src/types/gestao';

function linha(parcial: Partial<EstoqueLinha>): EstoqueLinha {
  return {
    id: 'e1',
    produto_id: 'p1',
    produto_nome: 'Hidratante',
    produto_variante: null,
    produto_codigo_barras: null,
    produto_codigo_revista: null,
    produto_imagem_url: null,
    marca_nome: 'Natura',
    presentes: 0,
    reservados: 0,
    pronta_entrega: 0,
    aguardando_fabrica: 0,
    ...parcial
  };
}

describe('issue #22: produto zerado fora da lista padrão de estoque', () => {
  it('zerado total não tem movimento atual', () => {
    expect(temMovimentoAtual(linha({}))).toBe(false);
  });

  it('só aguardando a marca continua visível', () => {
    expect(temMovimentoAtual(linha({ aguardando_fabrica: 2 }))).toBe(true);
  });

  it('só reservado ou só pronta-entrega continua visível', () => {
    expect(temMovimentoAtual(linha({ reservados: 1 }))).toBe(true);
    expect(temMovimentoAtual(linha({ pronta_entrega: 1 }))).toBe(true);
    expect(temMovimentoAtual(linha({ presentes: 3 }))).toBe(true);
  });

  it('inconsistência negativa aparece em vez de ser escondida', () => {
    expect(temMovimentoAtual(linha({ presentes: -1 }))).toBe(true);
  });

  it('lista padrão esconde zerados e conta quantos são; filtro traz de volta', () => {
    const linhas = [
      linha({ id: 'a', produto_nome: 'Acabou', presentes: 0 }),
      linha({ id: 'b', produto_nome: 'Tem', presentes: 2 }),
      linha({ id: 'c', produto_nome: 'A caminho', aguardando_fabrica: 1 })
    ];
    const padrao = filtrarEstoque(linhas, '', false);
    expect(padrao.lista.map((l) => l.id)).toEqual(['b', 'c']);
    expect(padrao.totalZerados).toBe(1);

    const comZerados = filtrarEstoque(linhas, '', true);
    expect(comZerados.lista.map((l) => l.id)).toEqual(['a', 'b', 'c']);
  });

  it('busca pelo nome do zerado só encontra com o filtro ligado', () => {
    const linhas = [linha({ id: 'a', produto_nome: 'Siàge Máscara' })];
    expect(filtrarEstoque(linhas, 'siàge', false).lista).toHaveLength(0);
    expect(filtrarEstoque(linhas, 'siàge', true).lista).toHaveLength(1);
  });
});
