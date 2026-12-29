import { imagemSegura } from './consulta-online.js';

/**
 * Busca de imagem do produto na web pelo nome (issue #30, ADR 0002).
 *
 * Fontes gratuitas, sem chave e sem cartão (decisão da Maria em 29/12/2026:
 * nada de custo; a Brave Search API foi descartada por exigir cartão):
 *   1. Foto oficial pelo código da revista (#45) — o CDN público da própria
 *      marca, pelo número que a revendedora já digita: Natura
 *      (`NATBRA-<código>_1.jpg`) e Grupo Boticário (gbmedia, o CDN da Minha
 *      Loja Digital). Só entra candidata que responder imagem de verdade.
 *      A base fechada de terceiros (ex.: Revendi/estoqueproprio) NÃO é usada.
 *   2. Open Beauty Facts — busca por nome; cobertura de venda direta
 *      brasileira é ~zero (reproduzido em 29/12/2026), mas quando acha, é
 *      foto de produto de verdade.
 *   3. Openverse — imagens com licença aberta, acesso anônimo com limite
 *      baixo (429 frequente). Complemento: foto genérica é comum, por isso
 *      a confirmação humana é obrigatória.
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
export interface ContextoBuscaImagem {
  nome: string;
  marcaNome: string | null;
  codigoRevista: string | null;
}

export interface FonteImagemWeb {
  nome: string;
  buscar: (termo: string, contexto?: ContextoBuscaImagem) => Promise<CandidataImagem[]>;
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


const semAcento = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Marcas com foto oficial endereçável pelo código da revista no CDN público. */
function urlsFotoOficial(marcaNome: string | null, codigo: string): { fonte: string; urls: string[] } | null {
  const marca = semAcento(marcaNome ?? '');
  if (marca.includes('natura')) {
    return {
      fonte: 'Loja oficial Natura (pelo código da revista)',
      urls: [1, 2].map(
        (n) =>
          `https://production.na01.natura.com/dw/image/v2/BFKR_PRD/on/demandware.static/-/Sites-natura-br-storefront-catalog/default/Produtos/NATBRA-${codigo}_${n}.jpg`
      )
    };
  }
  if (/boticario|eudora|quem disse|berenice|o\.u\.i|oui paris/.test(marca)) {
    return {
      fonte: 'Loja oficial Grupo Boticário (pelo código da revista)',
      // O gbmedia nomeia a foto principal Slide<N> sem número previsível
      // (77147 = Slide12, 81480 = Slide1); só as que existem viram candidata.
      urls: Array.from(
        { length: 12 },
        (_, i) =>
          `https://cdn.gbmedia.com.br/images/f_auto,fl_progressive,q_auto:good/v1/imagens/products/B${codigo}/Slide${i + 1}.JPG?channel=vd`
      )
    };
  }
  return null;
}

/**
 * Foto oficial pelo código da revista (#45): monta o endereço no CDN público
 * da marca e só devolve o que responder imagem de verdade. Sem código, sem
 * marca conhecida ou sem foto no CDN, devolve vazio (não é erro).
 */
export function fonteFotoOficialPorCodigo(buscar: typeof fetch = fetch): FonteImagemWeb {
  return {
    nome: 'Foto oficial da marca',
    buscar: async (_termo, contexto) => {
      const codigo = (contexto?.codigoRevista ?? '').replace(/\D/g, '');
      if (!/^\d{4,6}$/.test(codigo)) return [];
      const oficial = urlsFotoOficial(contexto?.marcaNome ?? null, codigo);
      if (!oficial) return [];
      const achadas = await Promise.all(
        oficial.urls.map(async (url) => {
          try {
            const r = await buscar(url, {
              headers: { 'User-Agent': AGENTE },
              signal: AbortSignal.timeout(ESPERA_MS)
            });
            const tipo = r.headers.get('content-type') ?? '';
            await r.body?.cancel().catch(() => undefined);
            return r.ok && tipo.startsWith('image/') ? url : null;
          } catch {
            return null;
          }
        })
      );
      return achadas
        .filter((url): url is string => Boolean(url))
        .slice(0, 4)
        .map((url) => ({
          url,
          miniatura_url: null,
          titulo: `Foto oficial do código ${codigo}`,
          fonte: oficial.fonte
        }));
    }
  };
}

/** Sem configuração nenhuma: a busca está sempre disponível. */
export function fontesPadrao(): FonteImagemWeb[] {
  return [fonteFotoOficialPorCodigo(), fonteOpenBeautyFacts(), fonteOpenverse()];
}

const cache = new Map<string, { em: number; candidatas: CandidataImagem[]; aviso: string | null }>();
const VALIDADE_CACHE_MS = 24 * 3600 * 1000;

export async function buscarImagensProduto(
  nome: string,
  marcaNome: string | null,
  fontes: FonteImagemWeb[] = fontesPadrao(),
  codigoRevista: string | null = null
): Promise<ResultadoBuscaImagem> {
  const termo = [marcaNome, nome].filter(Boolean).join(' ').trim();
  if (!termo) {
    return { disponivel: false, candidatas: [], aviso: 'Informe o nome do produto para buscar a foto.', do_cache: false };
  }

  const chaveCache = `${termo.toLowerCase()}|${(codigoRevista ?? '').replace(/\D/g, '')}`;
  const guardado = cache.get(chaveCache);
  if (guardado && Date.now() - guardado.em < VALIDADE_CACHE_MS) {
    return { disponivel: true, candidatas: guardado.candidatas, aviso: guardado.aviso, do_cache: true };
  }

  const contexto: ContextoBuscaImagem = { nome, marcaNome, codigoRevista };
  const respostas = await Promise.allSettled(fontes.map((f) => f.buscar(termo, contexto)));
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
      ? codigoRevista?.trim()
        ? 'Nenhuma foto encontrada para este produto. Confira o nome e o código da revista, ou envie a foto do produto.'
        : 'Nenhuma foto encontrada pelo nome. Se o produto tem código da revista (Natura/Grupo Boticário), informe o código e busque de novo — a foto oficial vem por ele. Ou envie a foto do produto.'
      : null,
    // Com foto oficial já achada, fonte complementar fora do ar não é aviso.
    falharam.length && !candidatas.some((c) => c.fonte.includes('oficial'))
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
    // GET (não HEAD): o CDN gbmedia responde HEAD de forma inconsistente.
    const r = await buscar(segura, { headers: { 'User-Agent': AGENTE }, signal: AbortSignal.timeout(ESPERA_MS), redirect: 'follow' });
    await r.body?.cancel().catch(() => undefined);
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
