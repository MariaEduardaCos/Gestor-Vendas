import { useState } from 'react';

/** Iniciais do produto para o placeholder (ex.: "Hidratante Algodão" -> "HA"). */
export function iniciaisProduto(nome?: string | null): string {
  const palavras = (nome ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  if (palavras.length === 0) return '?';
  if (palavras.length === 1) return palavras[0].slice(0, 2).toUpperCase();
  return (palavras[0][0] + palavras[1][0]).toUpperCase();
}

/**
 * Miniatura da foto do produto (issue #15). Sem foto ou com URL quebrada,
 * mostra placeholder com as iniciais no mesmo tamanho, para a lista não
 * "pular" nem exibir ícone de imagem quebrada.
 */
export function FotoProduto({
  url,
  nome,
  tamanho = 'md'
}: {
  url?: string | null;
  nome?: string | null;
  tamanho?: 'sm' | 'md';
}) {
  const lado = tamanho === 'sm' ? 'w-10 h-10' : 'w-12 h-12';
  // Guarda qual URL quebrou: se a URL mudar, a nova é tentada de novo.
  const [urlQuebrada, setUrlQuebrada] = useState<string | null>(null);
  const quebrou = url != null && urlQuebrada === url;

  if (!url || quebrou) {
    return (
      <div
        aria-hidden
        data-foto-placeholder
        className={`${lado} rounded-md bg-surface-sunken border border-border-hairline shrink-0 flex items-center justify-center text-meta font-bold text-ink-muted select-none`}
      >
        {iniciaisProduto(nome)}
      </div>
    );
  }
  // Destaque no produto: a foto oficial vem com muito fundo; o zoom leve com
  // recorte do excesso (overflow-hidden) aproxima a embalagem sem hospedar
  // imagem recortada nem custo de storage. object-contain continua valendo
  // para não cortar o produto.
  return (
    <span className={`${lado} rounded-md bg-white border border-border-hairline shrink-0 overflow-hidden inline-flex`}>
      <img
        src={url}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setUrlQuebrada(url)}
        className="w-full h-full object-contain scale-[1.18]"
      />
    </span>
  );
}
