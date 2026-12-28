import { describe, expect, it } from 'vitest';
import { buscarImagensProduto, validarImagemConfirmada } from '../src/services/busca-imagem-web.js';

describe('busca de imagem na web (Issue #30)', () => {
  it('sem fonte configurada responde indisponível com aviso honesto', async () => {
    const r = await buscarImagensProduto('Hidratante Teste', 'Marca Teste', null);
    expect(r.disponivel).toBe(false);
    expect(r.candidatas).toEqual([]);
    expect(r.aviso).toContain('não está configurada');
  });

  it('retorna candidatas https deduplicadas e usa cache', async () => {
    let chamadas = 0;
    const buscador = async () => {
      chamadas += 1;
      return [
        { url: 'https://exemplo.com/foto1.jpg', thumbnail: { src: 'https://exemplo.com/mini1.jpg' }, title: 'Foto 1', source: 'exemplo.com' },
        { url: 'https://exemplo.com/foto1.jpg', title: 'Duplicada' },
        { url: 'http://exemplo.com/insegura.jpg', title: 'Http' }
      ];
    };
    const r1 = await buscarImagensProduto('Produto Cache Teste', 'Marca', buscador);
    const r2 = await buscarImagensProduto('Produto Cache Teste', 'Marca', buscador);
    expect(r1.candidatas).toHaveLength(1);
    expect(r1.candidatas[0].url).toBe('https://exemplo.com/foto1.jpg');
    expect(r2.do_cache).toBe(true);
    expect(chamadas).toBe(1);
  });

  it('falha da fonte mantém placeholder com aviso', async () => {
    const r = await buscarImagensProduto('Produto Falha Teste', null, async () => {
      throw new Error('fora do ar');
    });
    expect(r.disponivel).toBe(false);
    expect(r.aviso).toContain('falhou');
  });

  it('valida foto confirmada: https e content-type de imagem', async () => {
    const okFetch = async () =>
      new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': '1000' } });
    expect(await validarImagemConfirmada('https://exemplo.com/foto.jpg', okFetch as typeof fetch)).toEqual({
      ok: true,
      url: 'https://exemplo.com/foto.jpg'
    });
    const htmlFetch = async () =>
      new Response(null, { status: 200, headers: { 'content-type': 'text/html' } });
    const invalida = await validarImagemConfirmada('https://exemplo.com/pagina', htmlFetch as typeof fetch);
    expect(invalida.ok).toBe(false);
    expect((await validarImagemConfirmada('http://exemplo.com/foto.jpg', okFetch as typeof fetch)).ok).toBe(false);
  });
});
