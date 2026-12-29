import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FotoProduto, iniciaisProduto } from '../src/components/FotoProduto';

describe('issue #15: foto do produto com placeholder digno', () => {
  it('iniciais ignoram acento e usam as duas primeiras palavras', () => {
    expect(iniciaisProduto('Hidratante Algodão')).toBe('HA');
    expect(iniciaisProduto('Siàge')).toBe('SI');
    expect(iniciaisProduto('')).toBe('?');
    expect(iniciaisProduto(null)).toBe('?');
  });

  it('sem foto mostra placeholder com iniciais, sem img', () => {
    const html = renderToStaticMarkup(<FotoProduto url={null} nome="Hidratante Algodão" />);
    expect(html).toContain('data-foto-placeholder');
    expect(html).toContain('HA');
    expect(html).not.toContain('<img');
  });

  it('com foto renderiza a imagem preguiçosa', () => {
    const html = renderToStaticMarkup(<FotoProduto url="https://exemplo.invalid/foto.png" nome="Hidratante" />);
    expect(html).toContain('<img');
    expect(html).toContain('https://exemplo.invalid/foto.png');
    expect(html).toContain('loading="lazy"');
  });

  it('foto ganha destaque: zoom leve recortando o fundo excessivo, sem cortar o produto', () => {
    const html = renderToStaticMarkup(<FotoProduto url="https://exemplo.invalid/foto.png" nome="Hidratante" />);
    expect(html).toContain('overflow-hidden');
    expect(html).toContain('object-contain');
    expect(html).toContain('scale-[1.18]');
  });
});
