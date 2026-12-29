import { imagemSegura } from './consulta-online.js';

/**
 * Busca de imagem do produto na web pelo nome (issue #30, ADR 0002).
 *
 * Fontes gratuitas, sem chave e sem cartão (decisão da Maria em 29/12/2026:
 * nada de custo; a Brave Search API foi descartada por exigir cartão):
 *   1. Open Beauty Facts — busca por nome; a mesma base aberta já usada na
 *      consulta por código de barras. Cobertura de cosméticos brasileiros é
 *      fraca, mas quando acha, é foto de produto de verdade.
 *   2. Openverse — imagens com licença aberta, acesso anônimo com limite
 *      baixo (~20/min, 200/dia). Complemento: foto genérica é comum, por
 *      isso a confirmação humana é obrigatória.
 *
 * Só nome + marca saem do servidor. Nada é aplicado sem confirmação humana.
 * Uma fonte fora do ar não derruba a outra; o aviso diz o que aconteceu.
 * Foto do catálogo tem prioridade máxima: esta busca só serve para produto
 * sem foto (a rota de gravar recusa produto que já tem imagem_url).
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

/** Uma fonte de candidatas: devolve o que achou; erro = fonte fora do ar/no limite. */
export interface FonteImagemWeb {
  nome: string;
  buscar: (termo: string) => Promise<CandidataImagem[]>;
}

const AGENTE = 'ConsultoraSync/1.0 (busca de foto de produto pelo nome)';
const ESPERA_MS = 8000;
const MAX_CANDIDATAS = 12;

const texto = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

async function buscarJson(buscar: typeof fetch, url: string, fonte: string): Promise<Record<string, unknown>> {
  const r = await buscar(url, {
    headers: { 'User-Agent': AGENTE, Accept: 'application/json' },
    signal: AbortSignal.timeout(ESPERA_MS)
  });
  if (!r.ok) throw new Error(`${fonte} respondeu ${r.status}`);
  return (await r.json()) as Record<string, unknown>;
}

/** Open Beauty Facts: busca por nome+marca, foto frontal do produto. */
export function fonteOpenBeautyFacts(buscar: typeof fetch = fetch): FonteImagemWeb {
  return {
    nome: 'Open Beauty Facts',
    buscar: async (termo) => {
      const params = new URLSearchParams({
        search_terms: termo,
        search_simple: '1',
        action: 'process',
        json: '1',
        fields: 'product_name,brands,image_front_url,image_url,url',
        page_size: '12'
      });
      const dados = await buscarJson(buscar, `https://world.openbeautyfacts.org/cgi/search.pl?${params}`, 'Open Beauty Facts');
      const produtos = Array.isArray(dados.products) ? dados.products : [];
      const candidatas: CandidataImagem[] = [];
      for (const bruto of produtos as Array<Record<string, unknown>>) {
        const url = imagemSegura(bruto.image_front_url) ?? imagemSegura(bruto.image_url);
        if (!url) continue;
        const titulo = [texto(bruto.product_name, 120), texto(bruto.brands, 60)].filter(Boolean).join(' — ');
        candidatas.push({ url, miniatura_url: null, titulo: titulo || null, fonte: 'Open Beauty Facts' });
      }
      return candidatas;
    }
  };
}

/** Openverse: imagens de licença aberta, anônimo (limite ~20/min, 200/dia). */
export function fonteOpenverse(buscar: typeof fetch = fetch): FonteImagemWeb {
  return {
    nome: 'Openverse',
    buscar: async (termo) => {
      const params = new URLSearchParams({ q: termo, page_size: '20', license_type: 'commercial' });
      const dados = await buscarJson(buscar, `https://api.openverse.org/v1/images/?${params}`, 'Openverse');
      const resultados = Array.isArray(dados.results) ? dados.results : [];
      const candidatas: CandidataImagem[] = [];
      for (const bruto of resultados as Array<Record<string, unknown>>) {
        const url = imagemSegura(bruto.url);
        if (!url) continue;
        candidatas.push({
          url,
          miniatura_url: imagemSegura(bruto.thumbnail),
          titulo: texto(bruto.title, 160),
          fonte: 'Openverse'
        });
      }
      return candidatas;
    }
  };
}

/** Sem configuração nenhuma: a busca está sempre disponível. */
export function fontesPadrao(): FonteImagemWeb[] {
  return [fonteOpenBeautyFacts(), fonteOpenverse()];
}

const cache = new Map<string, { em: number; candidatas: CandidataImagem[]; aviso: string | null }>();
const VALIDADE_CACHE_MS = 24 * 3600 * 1000;

export async function buscarImagensProduto(
  nome: string,
  marcaNome: string | null,
  fontes: FonteImagemWeb[] = fontesPadrao()
): Promise<ResultadoBuscaImagem> {
  const termo = [marcaNome, nome].filter(Boolean).join(' ').trim();
  if (!termo) {
    return { disponivel: false, candidatas: [], aviso: 'Informe o nome do produto para buscar a foto.', do_cache: false };
  }

  const chaveCache = termo.toLowerCase();
  const guardado = cache.get(chaveCache);
  if (guardado && Date.now() - guardado.em < VALIDADE_CACHE_MS) {
    return { disponivel: true, candidatas: guardado.candidatas, aviso: guardado.aviso, do_cache: true };
  }

  const respostas = await Promise.allSettled(fontes.map((f) => f.buscar(termo)));
  const falharam = fontes.filter((_, i) => respostas[i].status === 'rejected').map((f) => f.nome);

  // Nenhuma fonte respondeu: não guarda em cache, para poder tentar de novo.
  if (falharam.length === fontes.length) {
    return {
      disponivel: false,
      candidatas: [],
      aviso: 'A busca de foto na web falhou agora. Tente de novo mais tarde ou envie a foto do produto.',
      do_cache: false
    };
  }

  const candidatas: CandidataImagem[] = [];
  for (const resposta of respostas) {
    if (resposta.status !== 'fulfilled') continue;
    for (const candidata of resposta.value) {
      const url = imagemSegura(candidata.url);
      if (!url || candidatas.some((c) => c.url === url)) continue;
      candidatas.push({ ...candidata, url, miniatura_url: imagemSegura(candidata.miniatura_url) });
      if (candidatas.length >= MAX_CANDIDATAS) break;
    }
    if (candidatas.length >= MAX_CANDIDATAS) break;
  }

  const avisos = [
    candidatas.length === 0
      ? 'Nenhuma foto encontrada para este produto nas fontes gratuitas. Confira o nome ou envie a foto do produto.'
      : null,
    falharam.length
      ? `Uma fonte de foto (${falharam.join(', ')}) não respondeu agora; o resultado pode estar incompleto.`
      : null
  ].filter(Boolean);
  const aviso = avisos.length ? avisos.join(' ') : null;

  // Com fonte fora do ar, não guarda: a próxima tentativa pode achar mais.
  if (falharam.length === 0) cache.set(chaveCache, { em: Date.now(), candidatas, aviso });

  return { disponivel: true, candidatas, aviso, do_cache: false };
}

/** Valida a foto confirmada antes de gravar: https, imagem de verdade e tamanho são. */
export async function validarImagemConfirmada(
  url: string,
  buscar: typeof fetch = fetch
): Promise<{ ok: true; url: string } | { ok: false; motivo: string }> {
  const segura = imagemSegura(url);
  if (!segura) return { ok: false, motivo: 'O endereço da foto precisa ser https válido.' };
  try {
    const r = await buscar(segura, { method: 'HEAD', signal: AbortSignal.timeout(ESPERA_MS), redirect: 'follow' });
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
