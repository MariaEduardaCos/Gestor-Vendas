import { useEffect, useState } from 'react';
import { useSessao } from '../SessaoContext';
import { apiFetch, formatarReais } from '../../lib/api';
import { FotoProduto } from '../../components/FotoProduto';
import type { ProdutoDTO, SugestaoCatalogoDTO, SugestoesCatalogoDTO } from '../../types/produto';

const POR_PAGINA = 30;

interface Props {
  /** Recebe o produto da conta: criado agora a partir do catálogo ou o que ela já tinha. */
  onEscolher: (produto: ProdutoDTO) => void;
  /** Mostra só esta marca (ex.: pedido à marca). Sem ela, todas as marcas da conta, com filtro. */
  marcaId?: string;
  /** Altura da lista com rolagem. */
  classeLista?: string;
  autoFocus?: boolean;
  /** Avisa o termo buscado (ex.: pré-preencher o código no cadastro manual). */
  onTermoChange?: (termo: string) => void;
}

/**
 * Catálogo virtual: a campanha atual das marcas da revendedora, na ordem da vitrine, pronta
 * para usar sem nenhuma sincronização. Nada é copiado para a conta até ela tocar num item.
 */
export function CatalogoSugestoes({ onEscolher, marcaId, classeLista = 'max-h-72', autoFocus, onTermoChange }: Props) {
  const { token } = useSessao();
  const [termo, setTermo] = useState('');
  const [termoAplicado, setTermoAplicado] = useState('');
  const [marcaFiltro, setMarcaFiltro] = useState<string | null>(null);
  const [resposta, setResposta] = useState<SugestoesCatalogoDTO | null>(null);
  const [itens, setItens] = useState<SugestaoCatalogoDTO[]>([]);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [usando, setUsando] = useState<string | null>(null);

  // Espera a pessoa parar de digitar antes de buscar
  useEffect(() => {
    const t = setTimeout(() => setTermoAplicado(termo.trim()), 300);
    return () => clearTimeout(t);
  }, [termo]);

  const marcaConsulta = marcaId ?? marcaFiltro;

  const caminho = (pagina: number) => {
    const p = new URLSearchParams({ pagina: String(pagina), limite: String(POR_PAGINA) });
    if (termoAplicado) p.set('q', termoAplicado);
    if (marcaConsulta) p.set('marca_id', marcaConsulta);
    return `/catalogo/sugestoes?${p.toString()}`;
  };

  useEffect(() => {
    if (!token) return;
    let ativo = true;
    setCarregando(true);
    setErro(null);
    apiFetch<SugestoesCatalogoDTO>(caminho(1), token)
      .then((r) => {
        if (!ativo) return;
        setResposta(r);
        setItens(r.itens);
      })
      .catch((e: Error) => ativo && setErro(e.message))
      .finally(() => ativo && setCarregando(false));
    return () => {
      ativo = false;
    };
    // caminho() depende só destes valores
  }, [token, termoAplicado, marcaConsulta]);

  const verMais = async () => {
    if (!resposta) return;
    setCarregando(true);
    try {
      const r = await apiFetch<SugestoesCatalogoDTO>(caminho(resposta.pagina + 1), token);
      setResposta(r);
      setItens((atuais) => [...atuais, ...r.itens]);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  };

  const usar = async (s: SugestaoCatalogoDTO) => {
    setUsando(s.referencia_id);
    setErro(null);
    try {
      const produto = await apiFetch<ProdutoDTO>(`/catalogo/sugestoes/${s.referencia_id}/usar`, token, { method: 'POST' });
      setItens((atuais) => atuais.map((i) => (i.referencia_id === s.referencia_id ? { ...i, produto_id: produto.id } : i)));
      onEscolher(produto);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setUsando(null);
    }
  };

  const marcasComCatalogo = (resposta?.marcas ?? []).filter((m) => m.produtos > 0);
  const semMarcas = resposta !== null && resposta.marcas.length === 0;
  const semCatalogo = resposta !== null && !semMarcas && marcasComCatalogo.length === 0;

  return (
    <div className="flex flex-col gap-2">
      <input
        type="search"
        value={termo}
        onChange={(e) => {
          setTermo(e.target.value);
          onTermoChange?.(e.target.value.trim());
        }}
        autoFocus={autoFocus}
        placeholder="Nome ou código do produto"
        aria-label="Buscar no catálogo das suas marcas"
        className="w-full min-h-touch-target px-3 border border-border-strong rounded-md text-body-md bg-surface-raised focus:outline-none focus:ring-2 focus:ring-brand-primary"
      />

      {!marcaId && marcasComCatalogo.length > 1 && (
        <div className="flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Filtrar por marca">
          {[null, ...marcasComCatalogo].map((m) => {
            const id = m?.id ?? null;
            return (
              <button
                key={id ?? 'todas'}
                type="button"
                onClick={() => setMarcaFiltro(id)}
                aria-pressed={marcaFiltro === id}
                className={`whitespace-nowrap min-h-[36px] px-3 rounded-full text-meta font-semibold border ${
                  marcaFiltro === id ? 'bg-ink-primary text-ink-inverse border-ink-primary' : 'border-border-strong text-ink-secondary'
                }`}
              >
                {m?.nome ?? 'Todas as marcas'}
              </button>
            );
          })}
        </div>
      )}

      {erro && (
        <p role="alert" className="p-2 rounded-md bg-status-alert-bg text-status-alert text-meta">
          {erro}
        </p>
      )}

      {semMarcas ? (
        <p className="p-3 rounded-lg bg-surface-sunken text-center text-meta text-ink-secondary">
          Você ainda não escolheu as marcas que revende. Adicione em <strong>Marcas e catálogos</strong> para ver o catálogo
          da campanha pronto aqui.
        </p>
      ) : semCatalogo ? (
        <p className="p-3 rounded-lg bg-surface-sunken text-center text-meta text-ink-secondary">
          Suas marcas ainda não têm catálogo pronto. Cadastre o produto à mão: ele passa a ajudar as outras revendedoras.
        </p>
      ) : (
        <>
          {resposta && (
            <span className="text-meta text-ink-muted px-1" aria-live="polite">
              {termoAplicado
                ? `${resposta.total} ${resposta.total === 1 ? 'produto encontrado' : 'produtos encontrados'} no catálogo`
                : `${resposta.total} produtos no catálogo da campanha`}
            </span>
          )}
          {(resposta?.seus_produtos?.length ?? 0) > 0 && (
            <div className="rounded-md border border-border-hairline bg-surface-sunken p-2">
              <p className="text-meta font-semibold text-ink-primary px-1 pb-1">Já está no seu estoque</p>
              <ul className="flex flex-col divide-y divide-border-hairline" aria-label="Produtos que você já tem">
                {resposta!.seus_produtos!.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => onEscolher(p)}
                      className="w-full text-left min-h-touch-target py-2 px-1 flex items-center gap-3 hover:bg-surface-raised rounded-md"
                    >
                      <FotoProduto url={p.imagem_url} nome={p.nome} />
                      <span className="flex-1 min-w-0">
                        <span className="block text-body-md font-semibold text-ink-primary line-clamp-2">
                          {p.nome}
                          {p.variante ? ` — ${p.variante}` : ''}
                        </span>
                        <span className="block text-meta text-ink-secondary truncate">
                          {[p.marca_nome, p.codigo_revista && `Cód. ${p.codigo_revista}`].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <span className="shrink-0 text-meta font-semibold text-status-available">Já é seu</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <ul className={`${classeLista} overflow-y-auto flex flex-col divide-y divide-border-hairline pr-1`} aria-label="Catálogo das suas marcas">
            {itens.map((s) => (
              <li key={s.referencia_id}>
                <button
                  type="button"
                  onClick={() => usar(s)}
                  disabled={usando !== null}
                  className="w-full text-left min-h-touch-target py-2 px-1 flex items-center gap-3 hover:bg-surface-sunken rounded-md disabled:opacity-60"
                >
                  <FotoProduto url={s.imagem_url} nome={s.nome} />
                  <span className="flex-1 min-w-0">
                    <span className="block text-body-md font-semibold text-ink-primary line-clamp-2">
                      {s.nome}
                      {s.variante ? ` — ${s.variante}` : ''}
                    </span>
                    <span className="block text-meta text-ink-secondary truncate">
                      {[s.marca_nome, s.codigo_revista && `Cód. ${s.codigo_revista}`].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className="shrink-0 flex flex-col items-end gap-0.5">
                    <span className="text-meta font-semibold tabular-nums text-ink-primary">{formatarReais(s.preco_sugerido_centavos)}</span>
                    {usando === s.referencia_id ? (
                      <span className="text-meta text-ink-muted">Abrindo…</span>
                    ) : s.produto_id ? (
                      <span className="text-meta font-semibold text-status-available">Já é seu</span>
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
            {!carregando && resposta && itens.length === 0 && (resposta.seus_produtos?.length ?? 0) === 0 && (
              <li className="p-3 text-center text-meta text-ink-secondary">
                {termoAplicado
                  ? `Nada no catálogo nem no seu estoque com "${termoAplicado}". Você pode criar o produto manualmente — o código buscado já vai preenchido.`
                  : 'Nenhum produto no catálogo.'}
              </li>
            )}
            {resposta?.tem_mais && (
              <li className="pt-2">
                <button
                  type="button"
                  onClick={verMais}
                  disabled={carregando}
                  className="w-full min-h-touch-target rounded-md border border-border-strong text-label-strong font-semibold text-ink-secondary hover:bg-surface-sunken disabled:opacity-60"
                >
                  {carregando ? 'Carregando…' : 'Ver mais produtos'}
                </button>
              </li>
            )}
          </ul>
          {carregando && !resposta && <p className="p-3 text-center text-meta text-ink-secondary">Carregando catálogo…</p>}
        </>
      )}
    </div>
  );
}
