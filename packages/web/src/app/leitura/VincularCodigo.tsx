import { useEffect, useRef, useState } from 'react';
import { normalizarTexto } from '@consultorasync/core';
import { apiFetch, formatarReais } from '../../lib/api';
import type { ProdutoDTO } from '../../types/produto';

interface Props {
  /** Código bipado que nenhum produto conhece ainda. */
  codigo: string;
  token: string | null;
  /** Produtos já carregados pela tela (busca imediata, sem rede). */
  produtosLocais?: ProdutoDTO[];
  fonte?: 'VINCULO_BIPAGEM' | 'CONFERENCIA_CAIXA';
  /** Produto já vinculado e recarregado (com o código aprendido). */
  onVinculado: (produto: ProdutoDTO, vinculo: { produtoId: string; codigoId: string; nome: string }) => void;
}

interface RespostaVinculo {
  codigo: { id: string; tipo: string; valor: string };
  criado: boolean;
  produto: { id: string; nome: string };
}

const MAX_RESULTADOS = 8;
const rotulo = (p: ProdutoDTO) => `${p.nome}${p.variante ? ` — ${p.variante}` : ''}`;

/**
 * "É este aqui?" (#17/#18): o código da embalagem não casa com nada porque o
 * catálogo veio só com código da revista. Em vez de cadastrar duplicado, a
 * revendedora procura o produto que já tem (nome ou código da revista) e
 * vincula o código a ele; da próxima bipagem ele é achado direto.
 */
export function VincularCodigo({ codigo, token, produtosLocais = [], fonte = 'VINCULO_BIPAGEM', onVinculado }: Props) {
  const [termo, setTermo] = useState('');
  const [resultados, setResultados] = useState<ProdutoDTO[]>([]);
  const [buscando, setBuscando] = useState(false);
  const [vinculandoId, setVinculandoId] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [vinculo, setVinculo] = useState<{ produtoId: string; codigoId: string; nome: string } | null>(null);
  const buscaSeq = useRef(0);

  useEffect(() => {
    setTermo('');
    setResultados([]);
    setErro(null);
    setVinculo(null);
  }, [codigo]);

  useEffect(() => {
    const t = termo.trim();
    if (t.length < 2) {
      setResultados([]);
      return;
    }
    const norm = normalizarTexto(t);
    const locais = produtosLocais.filter(
      (p) =>
        normalizarTexto(`${p.nome} ${p.variante ?? ''} ${p.marca_nome ?? ''}`).includes(norm) ||
        (p.codigo_revista ?? '').includes(t) ||
        (p.codigos ?? []).some((c) => c.valor.includes(t.toUpperCase()))
    );
    setResultados(locais.slice(0, MAX_RESULTADOS));

    // Também procura no servidor (produto pode não estar carregado nesta tela).
    const seq = ++buscaSeq.current;
    setBuscando(true);
    const timer = setTimeout(() => {
      apiFetch<ProdutoDTO[]>(`/produtos?busca=${encodeURIComponent(t)}`, token)
        .then((lista) => {
          if (buscaSeq.current !== seq) return;
          const porId = new Map<string, ProdutoDTO>();
          for (const p of [...locais, ...lista]) porId.set(p.id, p);
          setResultados([...porId.values()].slice(0, MAX_RESULTADOS));
        })
        .catch(() => undefined)
        .finally(() => buscaSeq.current === seq && setBuscando(false));
    }, 300);
    return () => clearTimeout(timer);
    // produtosLocais muda a cada render da tela mãe; a busca vale pelo termo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [termo, token]);

  const vincular = async (produto: ProdutoDTO) => {
    setVinculandoId(produto.id);
    setErro(null);
    try {
      const r = await apiFetch<RespostaVinculo>(`/produtos/${produto.id}/codigos`, token, {
        method: 'POST',
        body: JSON.stringify({ codigo, fonte })
      });
      setVinculo({ produtoId: produto.id, codigoId: r.codigo.id, nome: rotulo(produto) });
      // Recarrega pelo código: DTO completo (estoque + códigos) e prova de que agora acha direto.
      const lista = await apiFetch<ProdutoDTO[]>(`/produtos/por-codigo/${encodeURIComponent(codigo)}`, token).catch(() => []);
      onVinculado(lista.find((p) => p.id === produto.id) ?? { ...produto, codigo_barras: produto.codigo_barras ?? codigo }, { produtoId: produto.id, codigoId: r.codigo.id, nome: rotulo(produto) });
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setVinculandoId(null);
    }
  };

  const desfazer = async () => {
    if (!vinculo) return;
    try {
      await apiFetch(`/produtos/${vinculo.produtoId}/codigos/${vinculo.codigoId}`, token, { method: 'DELETE' });
      setVinculo(null);
      setErro('Vínculo desfeito. O código voltou a ser desconhecido.');
    } catch (e) {
      setErro((e as Error).message);
    }
  };

  if (vinculo) {
    return (
      <div role="status" className="p-2 rounded-md bg-status-available-bg text-status-available text-meta flex flex-wrap items-center gap-2">
        <span className="flex-1 min-w-[180px]">
          Código <strong>{codigo}</strong> vinculado a <strong>{vinculo.nome}</strong>. Da próxima vez ele é achado direto.
        </span>
        <button type="button" onClick={desfazer} className="font-semibold underline min-h-[36px]">
          Desfazer vínculo
        </button>
      </div>
    );
  }

  return (
    <div className="p-3 rounded-md border border-brand-primary bg-surface-raised flex flex-col gap-2 text-left">
      <p className="text-meta font-semibold text-ink-primary">
        É um produto que você já tem? <span className="font-normal text-ink-secondary">O catálogo veio sem o código da embalagem; vincule uma vez e nunca mais pergunte.</span>
      </p>
      <input
        type="search"
        value={termo}
        onChange={(e) => setTermo(e.target.value)}
        placeholder="Buscar pelo nome ou código da revista (ex.: 55676)"
        aria-label="Buscar produto já cadastrado para vincular o código"
        className="w-full min-h-[44px] px-3 rounded-md border border-border-hairline bg-surface-base text-ink-primary"
      />
      {buscando && <p className="text-meta text-ink-muted">Buscando…</p>}
      {resultados.length > 0 && (
        <ul className="flex flex-col gap-1" aria-label="Produtos para vincular">
          {resultados.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                disabled={vinculandoId !== null}
                onClick={() => vincular(p)}
                className="w-full text-left min-h-[44px] px-3 py-2 rounded-md bg-surface-sunken border border-border-hairline hover:border-brand-primary flex items-center gap-2 disabled:opacity-60"
              >
                {p.imagem_url && (
                  <img src={p.imagem_url} alt="" loading="lazy" referrerPolicy="no-referrer" className="w-10 h-10 rounded object-contain bg-white border border-border-hairline shrink-0" />
                )}
                <span className="flex-1 min-w-0">
                  <span className="block font-semibold truncate">{rotulo(p)}</span>
                  <span className="block text-meta text-ink-muted truncate">
                    {[p.marca_nome, p.codigo_revista && `revista ${p.codigo_revista}`, p.codigo_barras && `EAN ${p.codigo_barras}`].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className="text-meta font-semibold tabular-nums">{formatarReais(p.preco_venda_centavos)}</span>
                <span className="text-meta font-semibold text-brand-primary">{vinculandoId === p.id ? 'Vinculando…' : 'É este'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {termo.trim().length >= 2 && !buscando && resultados.length === 0 && (
        <p className="text-meta text-ink-muted">Nenhum produto seu com “{termo.trim()}”. Confira o nome ou o código da revista.</p>
      )}
      {erro && (
        <p role="alert" className="text-meta text-status-danger">
          {erro}
        </p>
      )}
    </div>
  );
}
