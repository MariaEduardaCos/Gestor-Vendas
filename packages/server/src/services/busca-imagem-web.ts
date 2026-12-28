import { imagemSegura } from './consulta-online.js';

/**
 * Busca de imagem do produto na web pelo nome (issue #30, ADR 0002).
 * Fonte oficial atrás de abstração; sem chave, indisponível com aviso honesto.
 * Só nome + marca saem do servidor. Nada é aplicado sem confirmação humana.
 */
export interface CandidataImagem {
  url: string;
  miniatura_url: string | null;
  titulo: string | null;
  fonte: string;
}

export interface ResultadoBuscaImagem {
  disponivel: boolean;
  candidatas: CandidataImagem[];
  aviso: string | null;
  do_cache: boolean;
}

export type BuscadorImagemWeb = (
  termo: string
) => Promise<Array<{ url?: unknown; thumbnail?: { src?: unknown }; title?: unknown; source?: unknown }>>;

const cache = new Map<string, { em: number; candidatas: CandidataImagem[] }>();
const VALIDADE_CACHE_MS = 24 * 3600 * 1000;

export function buscadorBrave(env: Record<string, string | undefined> = process.env): BuscadorImagemWeb | null {
  const chave = env.BRAVE_SEARCH_API_KEY;
  if (!chave) return null;
  return async (termo) => {
    const url = `https://api.search.brave.com/res/v1/images/search?q=${encodeURIComponent(termo)}&count=8&safesearch=strict`;
    const r = await fetch(url, {
      headers: { 'X-Subscription-Token': chave, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000)
    });
    if (!r.ok) throw new Error(`Brave respondeu ${r.status}`);
    const dados = (await r.json()) as { results?: unknown[] };
    return Array.isArray(dados.results) ? (dados.results as never[]) : [];
  };
}

export async function buscarImagensProduto(
  nome: string,
  marcaNome: string | null,
  buscador: BuscadorImagemWeb | null = buscadorBrave()
): Promise<ResultadoBuscaImagem> {
  const termo = [marcaNome, nome].filter(Boolean).join(' ').trim();
  if (!termo) return { disponivel: false, candidatas: [], aviso: 'Informe o nome do produto para buscar a foto.', do_cache: false };
  if (!buscador) {
    return {
      disponivel: false,
      candidatas: [],
      aviso: 'A busca de foto na web ainda não está configurada neste servidor. Você pode enviar a foto do produto ou seguir sem foto.',
      do_cache: false
    };
  }

  const chaveCache = termo.toLowerCase();
  const guardado = cache.get(chaveCache);
  if (guardado && Date.now() - guardado.em < VALIDADE_CACHE_MS) {
    return { disponivel: true, candidatas: guardado.candidatas, aviso: null, do_cache: true };
  }

  let brutos;
  try {
    brutos = await buscador(termo);
  } catch {
    return {
      disponivel: false,
      candidatas: [],
      aviso: 'A busca de foto na web falhou agora. Tente de novo mais tarde ou envie a foto do produto.',
      do_cache: false
    };
  }

  const candidatas: CandidataImagem[] = [];
  for (const bruto of brutos) {
    const url = imagemSegura((bruto as { properties?: { url?: unknown } }).properties?.url ?? bruto.url);
    if (!url || candidatas.some((c) => c.url === url)) continue;
    candidatas.push({
      url,
      miniatura_url: imagemSegura(bruto.thumbnail?.src),
      titulo: typeof bruto.title === 'string' ? bruto.title.slice(0, 160) : null,
      fonte: typeof bruto.source === 'string' ? bruto.source.slice(0, 80) : 'web'
    });
    if (candidatas.length >= 8) break;
  }

  cache.set(chaveCache, { em: Date.now(), candidatas });
  return {
    disponivel: true,
    candidatas,
    aviso: candidatas.length === 0 ? 'Nenhuma foto encontrada para este produto. Confira o nome ou envie a foto.' : null,
    do_cache: false
  };
}

/** Valida a foto confirmada antes de gravar: https, imagem de verdade e tamanho são. */
export async function validarImagemConfirmada(
  url: string,
  buscar: typeof fetch = fetch
): Promise<{ ok: true; url: string } | { ok: false; motivo: string }> {
  const segura = imagemSegura(url);
  if (!segura) return { ok: false, motivo: 'O endereço da foto precisa ser https válido.' };
  try {
    const r = await buscar(segura, { method: 'HEAD', signal: AbortSignal.timeout(8000), redirect: 'follow' });
    if (!r.ok) return { ok: false, motivo: 'A foto escolhida não abriu na origem. Escolha outra.' };
    const tipo = r.headers.get('content-type') ?? '';
    if (!tipo.startsWith('image/')) return { ok: false, motivo: 'O endereço escolhido não é uma imagem.' };
    const tamanho = Number(r.headers.get('content-length') ?? 0);
    if (tamanho > 8 * 1024 * 1024) return { ok: false, motivo: 'A foto escolhida é grande demais.' };
    return { ok: true, url: segura };
  } catch {
    return { ok: false, motivo: 'Não foi possível conferir a foto escolhida agora. Tente outra.' };
  }
}
