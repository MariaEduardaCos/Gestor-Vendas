import { useState } from 'react';

/** Reduz a foto no navegador antes de enviar: maior lado 600px, WebP/JPEG ~80%.
 *  Miniatura de produto fica em dezenas de KB — é o que mantém o storage gratuito. */
async function reduzirFoto(arquivo: File): Promise<{ tipo: string; imagem_base64: string }> {
  const bitmap = await createImageBitmap(arquivo);
  const escala = Math.min(1, 600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * escala));
  canvas.height = Math.max(1, Math.round(bitmap.height * escala));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/webp', 0.8))
    ?? await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.8));
  if (!blob) throw new Error('Não foi possível preparar a foto. Tente outra imagem.');
  const base64 = await new Promise<string>((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(String(leitor.result).split(',')[1] ?? '');
    leitor.onerror = reject;
    leitor.readAsDataURL(blob);
  });
  return { tipo: blob.type, imagem_base64: base64 };
}

interface FotoUploadProdutoProps {
  /** Produto já salvo; sem ele, o upload só aparece depois de salvar. */
  produtoId: string | null;
  imagemUrl: string | null;
  imagemOrigem: string | null;
  sessionToken?: string | null;
  onFotoEnviada: (imagemUrl: string, imagemOrigem: string | null) => void;
  onErro: (mensagem: string | null) => void;
}

/**
 * Upload de foto própria (#29, custo zero). Foto do catálogo tem prioridade
 * máxima: o envio só aparece quando o produto não tem foto, ou para trocar o
 * próprio upload. Com foto do catálogo/web, quem explica é o bloco da foto.
 */
export function FotoUploadProduto({ produtoId, imagemUrl, imagemOrigem, sessionToken, onFotoEnviada, onErro }: FotoUploadProdutoProps) {
  const [enviandoFoto, setEnviandoFoto] = useState(false);

  if (!produtoId) {
    return <p className="text-meta text-ink-secondary">Salve o produto para poder enviar a sua foto.</p>;
  }
  if (imagemUrl && imagemOrigem !== 'UPLOAD') return null;

  return (
    <label className="text-meta font-semibold text-brand-primary underline min-h-[36px] flex items-center cursor-pointer">
      {enviandoFoto ? 'Enviando foto…' : imagemOrigem === 'UPLOAD' ? 'Trocar minha foto' : 'Enviar foto do produto'}
      <input
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        disabled={enviandoFoto}
        onChange={async (e) => {
          const arquivo = e.target.files?.[0];
          e.target.value = '';
          if (!arquivo) return;
          setEnviandoFoto(true);
          onErro(null);
          try {
            const foto = await reduzirFoto(arquivo);
            const res = await fetch(`/api/produtos/${produtoId}/foto`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}) },
              body: JSON.stringify(foto)
            });
            const dados = await res.json().catch(() => null);
            if (!res.ok) throw new Error(dados?.detail ?? 'Não foi possível enviar a foto.');
            onFotoEnviada(dados.imagem_url, dados.imagem_origem);
          } catch (err) {
            onErro((err as Error).message);
          } finally {
            setEnviandoFoto(false);
          }
        }}
      />
    </label>
  );
}
