import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AdicionarEstoqueModal } from '../src/components/AdicionarEstoqueModal';

/**
 * Issue #43: ao adicionar ao estoque um produto vindo do catálogo, o custo
 * estimado (percentual da marca sobre o preço de revista) já aparece
 * preenchido e identificado como estimativa.
 */
describe('Adicionar ao estoque: custo estimado já preenchido (#43)', () => {
  const base = {
    id: 'produto-teste',
    nome: 'Perfume Teste',
    variante: null,
    imagem_url: null,
    marca_nome: 'Marca Teste'
  };

  it('sem custo gravado, estima pelo percentual da marca sobre o preço de revista', () => {
    const html = renderToStaticMarkup(
      <AdicionarEstoqueModal
        isOpen
        produto={{ ...base, custo_centavos: null, preco_venda_centavos: 10000, marca_percentual_padrao: 30 }}
        onClose={() => {}}
        onAdicionado={() => {}}
      />
    );
    expect(html).toContain('value="70,00"');
    expect(html).toContain('estimado');
    expect(html).toContain('30%');
  });

  it('com custo estimado gravado, mostra o valor e avisa que é estimativa', () => {
    const html = renderToStaticMarkup(
      <AdicionarEstoqueModal
        isOpen
        produto={{ ...base, custo_centavos: 7000, proveniencia_custo: 'ESTIMADO_PERCENTUAL', preco_venda_centavos: 10000, marca_percentual_padrao: 30 }}
        onClose={() => {}}
        onAdicionado={() => {}}
      />
    );
    expect(html).toContain('value="70,00"');
    expect(html).toContain('estimado');
  });

  it('custo manual aparece como valor dela, sem selo de estimativa', () => {
    const html = renderToStaticMarkup(
      <AdicionarEstoqueModal
        isOpen
        produto={{ ...base, custo_centavos: 5555, proveniencia_custo: 'INFORMADO_MANUAL', preco_venda_centavos: 8000, marca_percentual_padrao: 30 }}
        onClose={() => {}}
        onAdicionado={() => {}}
      />
    );
    expect(html).toContain('value="55,55"');
    expect(html).not.toContain('Custo estimado');
  });

  it('sem marca/percentual, avisa custo desconhecido em vez de zero silencioso', () => {
    const html = renderToStaticMarkup(
      <AdicionarEstoqueModal
        isOpen
        produto={{ ...base, marca_nome: null, custo_centavos: null, preco_venda_centavos: 10000, marca_percentual_padrao: null }}
        onClose={() => {}}
        onAdicionado={() => {}}
      />
    );
    expect(html).toContain('Custo desconhecido');
    expect(html).toContain('sem marca');
    expect(html).not.toContain('value="0,00"');
  });
});
