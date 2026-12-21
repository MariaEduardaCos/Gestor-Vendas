import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import type { PrismaClient } from '@prisma/client';

/**
 * Pesquisa online de um produto pelo código de barras, para quando ele não está no nosso banco.
 *
 * Fontes, na ordem (usa as que estiverem configuradas e para na primeira que achar):
 *   1. Cosmos Bluesoft  — nome, marca, preço médio e foto. Exige COSMOS_TOKEN (conta gratuita).
 *   2. SI5 Global       — nome, marca e foto (sem preço). Exige SI5_TOKEN (conta gratuita).
 *   3. Open Beauty Facts — nome, marca e foto (sem preço). Aberta, sem conta.
 *
 * Só o código de barras sai do servidor; nenhum dado da revendedora ou das clientes.
 * O resultado fica guardado (ConsultaCodigoOnline) para não gastar o limite diário das fontes.
 *
 * Cache negativo honesto (#17): "não encontrado" só vale 24 h quando uma fonte
 * configurada com token (Cosmos/SI5) respondeu vazio sem falhas. Se só a fonte
 * aberta respondeu, ou alguma fonte configurada falhou, o "não encontrado"
 * vale poucos minutos — configurar o token depois não fica envenenado por um dia.
 * Sem token, a busca continua só com a Open Beauty Facts, mas avisa que está
 * limitada em vez de fingir que pesquisou nas bases fortes.
 */

export interface ProdutoOnline {
  nome: string;
  marca_nome: string | null;
  preco_medio_centavos: number | null;
  imagem_url: string | null;
  fonte: string;
}

export interface ResultadoConsultaOnline {
  encontrado: boolean;
  produto: ProdutoOnline | null;
  /** Veio do que já estava guardado, sem consultar as fontes de novo. */
  do_cache: boolean;
  /** Fontes que responderam nesta consulta (vazio quando veio do cache). */
  fontes_consultadas: string[];
  /** true quando nenhuma fonte com token está configurada (só a aberta, se ligada). */
  busca_limitada: boolean;
  /** Aviso honesto para a tela (busca limitada, fonte que falhou); null se nada a avisar. */
  aviso: string | null;
}

/** Log de status por fonte: só nome da fonte e resultado, nunca token nem dado da revendedora. */
export type LogConsultaOnline = (mensagem: string, dados: Record<string, unknown>) => void;

export class FontesIndisponiveis extends Error {}

export type Buscador = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ status: number; ok: boolean; json: () => Promise<unknown> }>;

type Ambiente = Record<string, string | undefined>;

const CHAVES_DO_ARQUIVO = ['COSMOS_TOKEN', 'SI5_TOKEN', 'CONSULTA_ONLINE', 'OPEN_BEAUTY_FACTS'] as const;
let doArquivo: Ambiente | null = null;

/** Variáveis do ambiente; os tokens das fontes também podem ficar no arquivo .env do servidor. */
export function ambienteConsultaOnline(): Ambiente {
  if (!doArquivo) {
    doArquivo = {};
    try {
      const lido = parseEnv(readFileSync('.env', 'utf-8')) as Ambiente;
      for (const chave of CHAVES_DO_ARQUIVO) if (lido[chave]) doArquivo[chave] = lido[chave];
    } catch {
      /* sem arquivo .env */
    }
  }
  return { ...doArquivo, ...process.env };
}

const VALIDADE_ACHADO_MS = 30 * 24 * 3600 * 1000;
const VALIDADE_NAO_ACHADO_MS = 24 * 3600 * 1000;
/** "Não encontrado" sem fonte confiável: vale só isto, para não envenenar a busca. */
const VALIDADE_NAO_ACHADO_LIMITADO_MS = 30 * 60 * 1000;
const ESPERA_MS = 6000;
const AGENTE = 'revenda-app/1.0';

const texto = (v: unknown, max = 200): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/** Só aceita endereço https curto (a foto é exibida direto da fonte). */
export function imagemSegura(v: unknown): string | null {
  const url = texto(v, 500);
  if (!url) return null;
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

const reaisParaCentavos = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
};

/** confiavel = fonte com token configurado (Cosmos/SI5); a aberta tem cobertura fraca. */
type Fonte = { nome: string; confiavel: boolean; buscar: (codigo: string, buscador: Buscador) => Promise<ProdutoOnline | null> };

/** null = a fonte respondeu que não conhece o código; erro = fonte fora do ar ou no limite. */
function fontesAtivas(env: Ambiente): Fonte[] {
  if (env.CONSULTA_ONLINE === '0') return [];
  const fontes: Fonte[] = [];
  const sinal = () => AbortSignal.timeout(ESPERA_MS);

  if (env.COSMOS_TOKEN) {
    fontes.push({
      nome: 'Cosmos Bluesoft',
      confiavel: true,
      buscar: async (codigo, buscador) => {
        const r = await buscador(`https://api.cosmos.bluesoft.com.br/gtins/${codigo}.json`, {
          headers: { 'X-Cosmos-Token': env.COSMOS_TOKEN!, 'User-Agent': 'Cosmos-API-Request', Accept: 'application/json' },
          signal: sinal()
        });
        if (r.status === 404) return null;
        if (!r.ok) throw new Error(`Cosmos respondeu ${r.status}`);
        const d = (await r.json()) as { description?: unknown; avg_price?: unknown; thumbnail?: unknown; brand?: { name?: unknown } | null };
        const nome = texto(d.description);
        if (!nome) return null;
        return {
          nome,
          marca_nome: texto(d.brand?.name, 80),
          preco_medio_centavos: reaisParaCentavos(d.avg_price),
          imagem_url: imagemSegura(d.thumbnail),
          fonte: 'Cosmos Bluesoft'
        };
      }
    });
  }

  if (env.SI5_TOKEN) {
    fontes.push({
      nome: 'SI5 Global',
      confiavel: true,
      buscar: async (codigo, buscador) => {
        const r = await buscador(`https://global.si5.com.br/api/produtos/${codigo}`, {
          headers: { Authorization: `Bearer ${env.SI5_TOKEN}`, Accept: 'application/json' },
          signal: sinal()
        });
        if (r.status === 404) return null;
        if (!r.ok) throw new Error(`SI5 respondeu ${r.status}`);
        const bruto = (await r.json()) as Record<string, unknown>;
        const d = (bruto.data && typeof bruto.data === 'object' ? bruto.data : bruto) as Record<string, unknown>;
        const nome = texto(d.produto);
        if (!nome) return null;
        return {
          nome,
          marca_nome: texto(d.marca, 80),
          preco_medio_centavos: reaisParaCentavos(d.preco_medio),
          imagem_url: imagemSegura(d.imagem_url),
          fonte: 'SI5 Global'
        };
      }
    });
  }

  if (env.OPEN_BEAUTY_FACTS !== '0') {
    fontes.push({
      nome: 'Open Beauty Facts',
      confiavel: false,
      buscar: async (codigo, buscador) => {
        const r = await buscador(
          `https://world.openbeautyfacts.org/api/v2/product/${codigo}.json?fields=product_name,product_name_pt,brands,image_url`,
          { headers: { 'User-Agent': AGENTE, Accept: 'application/json' }, signal: sinal() }
        );
        if (r.status === 404) return null;
        if (!r.ok) throw new Error(`Open Beauty Facts respondeu ${r.status}`);
        const d = (await r.json()) as { status?: unknown; product?: Record<string, unknown> };
        const nome = texto(d.product?.product_name_pt) ?? texto(d.product?.product_name);
        if (d.status !== 1 || !nome) return null;
        return {
          nome,
          marca_nome: texto(d.product?.brands, 80)?.split(',').pop()?.trim() ?? null,
          preco_medio_centavos: null,
          imagem_url: imagemSegura(d.product?.image_url),
          fonte: 'Open Beauty Facts'
        };
      }
    });
  }

  return fontes;
}

export function consultaOnlineDisponivel(env: Ambiente = ambienteConsultaOnline()): boolean {
  return fontesAtivas(env).length > 0;
}

export interface EstadoConsultaOnline {
  /** Alguma fonte responde (com token ou só a aberta). */
  disponivel: boolean;
  /** Cosmos e/ou SI5 configurados no servidor. */
  fontes_com_token: string[];
  /** Sem token: a busca externa não está configurada por completo. */
  busca_limitada: boolean;
  aviso: string | null;
}

export const AVISO_SEM_TOKEN =
  'A busca externa forte não está configurada neste servidor (faltam COSMOS_TOKEN e/ou SI5_TOKEN no Render). ' +
  'Só a base aberta Open Beauty Facts foi consultada, que conhece poucos produtos de venda direta no Brasil. ' +
  'Se o produto já está no seu cadastro, vincule o código a ele em vez de cadastrar de novo.';

export function estadoConsultaOnline(env: Ambiente = ambienteConsultaOnline()): EstadoConsultaOnline {
  const fontes = fontesAtivas(env);
  const comToken = fontes.filter((f) => f.confiavel).map((f) => f.nome);
  const limitada = comToken.length === 0;
  return {
    disponivel: fontes.length > 0,
    fontes_com_token: comToken,
    busca_limitada: limitada,
    aviso: limitada && fontes.length > 0 ? AVISO_SEM_TOKEN : null
  };
}

export async function consultarCodigoOnline(
  db: PrismaClient,
  codigo: string,
  opcoes: { buscador: Buscador; env?: Ambiente; agora?: Date; log?: LogConsultaOnline }
): Promise<ResultadoConsultaOnline> {
  const agora = opcoes.agora ?? new Date();
  const env = opcoes.env ?? ambienteConsultaOnline();
  const estado = estadoConsultaOnline(env);
  const log: LogConsultaOnline = opcoes.log ?? ((mensagem, dados) => console.info(mensagem, dados));

  const guardado = await db.consultaCodigoOnline.findUnique({ where: { codigo_barras: codigo } });
  if (guardado) {
    const idade = agora.getTime() - guardado.consultado_em.getTime();
    const validade = guardado.encontrado
      ? VALIDADE_ACHADO_MS
      : guardado.cache_valido_ate
        ? guardado.cache_valido_ate.getTime() - guardado.consultado_em.getTime()
        : VALIDADE_NAO_ACHADO_MS;
    if (idade < validade) {
      return {
        encontrado: guardado.encontrado,
        do_cache: true,
        fontes_consultadas: [],
        busca_limitada: estado.busca_limitada,
        aviso: guardado.encontrado ? null : estado.aviso,
        produto: guardado.encontrado
          ? {
              nome: guardado.nome!,
              marca_nome: guardado.marca_nome,
              preco_medio_centavos: guardado.preco_medio_centavos,
              imagem_url: guardado.imagem_url,
              fonte: guardado.fonte ?? 'pesquisa online'
            }
          : null
      };
    }
  }

  const fontes = fontesAtivas(env);
  if (fontes.length === 0) {
    throw new FontesIndisponiveis(
      env.CONSULTA_ONLINE === '0'
        ? 'A pesquisa online está desligada neste servidor (CONSULTA_ONLINE=0).'
        : 'A busca externa não está configurada neste servidor: faltam COSMOS_TOKEN e/ou SI5_TOKEN (e a base aberta está desligada). Vincule o código a um produto já cadastrado ou cadastre à mão.'
    );
  }

  let achado: ProdutoOnline | null = null;
  const responderam: string[] = [];
  const falharam: string[] = [];
  let confiavelRespondeuVazio = false;
  let confiavelFalhou = false;
  for (const fonte of fontes) {
    try {
      const produto = await fonte.buscar(codigo, opcoes.buscador);
      responderam.push(fonte.nome);
      log('consulta-online: fonte respondeu', { fonte: fonte.nome, resultado: produto ? 'achou' : 'vazio' });
      if (produto) {
        achado = produto;
        break;
      }
      if (fonte.confiavel) confiavelRespondeuVazio = true;
    } catch (e) {
      falharam.push(fonte.nome);
      if (fonte.confiavel) confiavelFalhou = true;
      // Só o status/erro genérico: nunca token, URL com credencial ou dado da operação.
      log('consulta-online: fonte falhou', { fonte: fonte.nome, resultado: 'erro', detalhe: e instanceof Error ? e.message : 'erro desconhecido' });
    }
  }

  // Nenhuma fonte respondeu: não guarda "não encontrado", para poder tentar de novo depois.
  if (!achado && responderam.length === 0) throw new FontesIndisponiveis('As fontes de pesquisa não responderam agora. Tente de novo mais tarde.');

  // Cache negativo de 24 h só com fonte confiável vazia e sem falha de confiável.
  // Caso contrário (só a aberta, ou confiável fora do ar), validade curta.
  const negativoConfiavel = !achado && confiavelRespondeuVazio && !confiavelFalhou;
  const dados = {
    encontrado: !!achado,
    nome: achado?.nome ?? null,
    marca_nome: achado?.marca_nome ?? null,
    preco_medio_centavos: achado?.preco_medio_centavos ?? null,
    imagem_url: achado?.imagem_url ?? null,
    fonte: achado?.fonte ?? null,
    consultado_em: agora,
    cache_valido_ate: achado ? null : new Date(agora.getTime() + (negativoConfiavel ? VALIDADE_NAO_ACHADO_MS : VALIDADE_NAO_ACHADO_LIMITADO_MS))
  };
  await db.consultaCodigoOnline.upsert({ where: { codigo_barras: codigo }, create: { codigo_barras: codigo, ...dados }, update: dados });

  const avisos = [
    estado.aviso,
    falharam.length ? `Não foi possível consultar: ${falharam.join(', ')}. O resultado pode estar incompleto.` : null
  ].filter(Boolean);

  return {
    encontrado: !!achado,
    produto: achado,
    do_cache: false,
    fontes_consultadas: responderam,
    busca_limitada: estado.busca_limitada,
    aviso: avisos.length ? avisos.join(' ') : null
  };
}
