/**
 * Upload de foto própria do produto (#29) no Supabase Storage, custo zero.
 *
 * Desenho para nunca encostar nos limites do plano Free (1 GB de arquivos,
 * 5 GB de egress/mês, sem cobrança de excedente — bate no limite e para):
 * - A foto chega já redimensionada/comprimida pelo navegador (maior lado
 *   ~600px, WebP/JPEG); aqui o servidor só valida tipo, tamanho e dimensões
 *   e recusa qualquer coisa grande. Miniatura de produto fica em dezenas de KB:
 *   1 GB guarda dezenas de milhares de fotos.
 * - Sem image transformations do Supabase (pagas/Pro): nenhum processamento lá.
 * - Cache HTTP longo (1 ano, nome único por foto) para economizar egress.
 * - Substituir/remover apaga o arquivo antigo: nada de lixo acumulando no bucket.
 * - Chave só no servidor (variável de ambiente). Sem configuração, o upload
 *   fica indisponível com aviso honesto e o resto do app funciona.
 */

export const FOTO_MAX_BYTES = 300 * 1024;
export const FOTO_MAX_LADO_PX = 1200;

export interface ConfigStorage {
  url: string;
  chave: string;
  bucket: string;
}

export function configStorage(env: Record<string, string | undefined> = process.env): ConfigStorage | null {
  const url = env.SUPABASE_URL?.replace(/\/+$/, '');
  const chave = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !chave) return null;
  return { url, chave, bucket: env.SUPABASE_STORAGE_BUCKET || 'fotos-produtos' };
}

export class FotoInvalida extends Error {}
export class StorageIndisponivel extends Error {}

const TIPOS: Record<string, { extensao: string; assinatura: (b: Buffer) => boolean }> = {
  'image/webp': {
    extensao: 'webp',
    assinatura: (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP'
  },
  'image/jpeg': { extensao: 'jpg', assinatura: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 },
  'image/png': {
    extensao: 'png',
    assinatura: (b) => b.length > 8 && b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG'
  }
};

/** Dimensões lidas do cabeçalho (sem decodificar a imagem). null = não deu para ler. */
export function dimensoesImagem(tipo: string, b: Buffer): { largura: number; altura: number } | null {
  try {
    if (tipo === 'image/png' && b.length >= 24) return { largura: b.readUInt32BE(16), altura: b.readUInt32BE(20) };
    if (tipo === 'image/webp' && b.length >= 30 && b.toString('ascii', 12, 16) === 'VP8X') {
      return { largura: 1 + b.readUIntLE(24, 3), altura: 1 + b.readUIntLE(27, 3) };
    }
    if (tipo === 'image/jpeg') {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) return null;
        const marcador = b[i + 1];
        const tamanho = b.readUInt16BE(i + 2);
        if (marcador >= 0xc0 && marcador <= 0xc3) return { altura: b.readUInt16BE(i + 5), largura: b.readUInt16BE(i + 7) };
        i += 2 + tamanho;
      }
    }
  } catch { /* cabeçalho ilegível */ }
  return null;
}

export function validarFoto(tipo: unknown, base64: unknown): { tipo: string; bytes: Buffer; extensao: string } {
  if (typeof tipo !== 'string' || !TIPOS[tipo]) throw new FotoInvalida('Formato de foto não aceito. Envie JPG, PNG ou WebP.');
  if (typeof base64 !== 'string' || !base64) throw new FotoInvalida('Foto não recebida.');
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length === 0 || bytes.length > FOTO_MAX_BYTES) {
    throw new FotoInvalida(`Foto grande demais (máximo ${Math.round(FOTO_MAX_BYTES / 1024)} KB depois de reduzir). Tente outra foto.`);
  }
  if (!TIPOS[tipo].assinatura(bytes)) throw new FotoInvalida('O arquivo enviado não é uma imagem válida.');
  const dim = dimensoesImagem(tipo, bytes);
  if (dim && (dim.largura > FOTO_MAX_LADO_PX || dim.altura > FOTO_MAX_LADO_PX)) {
    throw new FotoInvalida('Foto com dimensões grandes demais. Reduza antes de enviar.');
  }
  return { tipo, bytes, extensao: TIPOS[tipo].extensao };
}

type Buscador = typeof fetch;

async function chamarStorage(cfg: ConfigStorage, caminho: string, init: RequestInit, buscador: Buscador): Promise<Response> {
  const r = await buscador(`${cfg.url}/storage/v1/object/${cfg.bucket}/${caminho}`, {
    ...init,
    headers: { apikey: cfg.chave, Authorization: `Bearer ${cfg.chave}`, ...(init.headers ?? {}) }
  }).catch(() => { throw new StorageIndisponivel('Não foi possível falar com o armazenamento de fotos agora. Tente de novo em instantes.'); });
  if (!r.ok) throw new StorageIndisponivel('O armazenamento de fotos recusou o envio. Confira a configuração do Supabase.');
  return r;
}

/** Caminho isolado por operação: uma revendedora nunca alcança a foto de outra. */
export function caminhoFoto(operacaoId: string, produtoId: string, extensao: string, sufixo: string): string {
  return `${operacaoId}/${produtoId}/foto-${sufixo}.${extensao}`;
}

export function urlPublicaFoto(cfg: ConfigStorage, caminho: string): string {
  return `${cfg.url}/storage/v1/object/public/${cfg.bucket}/${caminho}`;
}

/** Extrai o caminho interno de uma URL pública deste bucket; null se for de outra origem. */
export function caminhoDaUrlPublica(cfg: ConfigStorage, url: string | null | undefined): string | null {
  if (!url) return null;
  const prefixo = `${cfg.url}/storage/v1/object/public/${cfg.bucket}/`;
  return url.startsWith(prefixo) ? url.slice(prefixo.length) : null;
}

export async function enviarFoto(cfg: ConfigStorage, caminho: string, tipo: string, bytes: Buffer, buscador: Buscador = fetch): Promise<string> {
  await chamarStorage(cfg, caminho, {
    method: 'POST',
    headers: { 'Content-Type': tipo, 'Cache-Control': 'public, max-age=31536000, immutable', 'x-upsert': 'false' },
    body: new Uint8Array(bytes)
  }, buscador);
  return urlPublicaFoto(cfg, caminho);
}

export async function apagarFoto(cfg: ConfigStorage, caminho: string, buscador: Buscador = fetch): Promise<void> {
  // Apagar é limpeza: se falhar, não desfaz a troca da foto no produto.
  await chamarStorage(cfg, caminho, { method: 'DELETE' }, buscador).catch(() => undefined);
}
