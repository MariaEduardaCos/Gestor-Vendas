import { useEffect, useState } from 'react';
import { FotoProduto } from './FotoProduto';
import { apiFetch, formatarReais } from '../lib/api';
import { dataBrParaIso, percentualSugeridoMarca } from '@consultorasync/core';

export interface ProdutoParaEstoque {
  id: string;
  nome: string;
  variante?: string | null;
  imagem_url?: string | null;
  marca_nome?: string | null;
  custo_centavos?: number | null;
  /** Preço de revista e comissão da marca: estimam o custo na hora se ele ainda não estiver gravado (issue #43). */
  preco_venda_centavos?: number | null;
  marca_percentual_padrao?: number | null;
  proveniencia_custo?: string | null;
}

interface Props {
  isOpen: boolean;
  produto: ProdutoParaEstoque | null;
  /** Quantas ela já tem em casa, para mostrar o "fica com". */
  presentesAtuais?: number;
  sessionToken?: string;
  onClose: () => void;
  onAdicionado: () => void;
}

function centavosParaTexto(c: number | null | undefined): string {
  return c === null || c === undefined ? '' : (c / 100).toFixed(2).replace('.', ',');
}

function textoParaCentavos(t: string): number | null | 'invalido' {
  const limpo = t.trim().replace(/\s|R\$/g, '');
  if (limpo === '') return null;
  const numero = Number(limpo.replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(numero) || numero < 0) return 'invalido';
  return Math.round(numero * 100);
}

/** Somar unidades que chegaram: comprou fora do pedido, ganhou, achou na gaveta. */
/**
 * Custo que abre preenchido: o gravado no produto ou, se ainda não houver,
 * a estimativa pelo percentual da marca sobre o preço de revista (issue #43).
 */
function custoInicialDe(produto: ProdutoParaEstoque | null): { centavos: number | null; estimado: boolean; percentual: number | null } {
  if (!produto) return { centavos: null, estimado: false, percentual: null };
  const percentual = produto.marca_percentual_padrao ?? percentualSugeridoMarca(produto.marca_nome);
  if (produto.custo_centavos !== null && produto.custo_centavos !== undefined) {
    return { centavos: produto.custo_centavos, estimado: produto.proveniencia_custo === 'ESTIMADO_PERCENTUAL', percentual };
  }
  if (produto.preco_venda_centavos && produto.preco_venda_centavos > 0 && percentual !== null) {
    return { centavos: Math.round(produto.preco_venda_centavos * (1 - percentual / 100)), estimado: true, percentual };
  }
  return { centavos: null, estimado: false, percentual };
}

export function AdicionarEstoqueModal({ isOpen, produto, presentesAtuais = 0, sessionToken, onClose, onAdicionado }: Props) {
  const [quantidade, setQuantidade] = useState(1);
  const [custo, setCusto] = useState(() => centavosParaTexto(custoInicialDe(produto).centavos));
  const [validade, setValidade] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && produto) {
      setQuantidade(1);
      setCusto(centavosParaTexto(custoInicialDe(produto).centavos));
      setValidade('');
      setErro(null);
    }
  }, [isOpen, produto]);

  useEffect(() => {
    if (!isOpen) return;
    const aoTeclar = (e: KeyboardEvent) => e.key === 'Escape' && !salvando && onClose();
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, [isOpen, onClose, salvando]);

  if (!isOpen || !produto) return null;

  const custoCentavos = textoParaCentavos(custo);
  const custoInvalido = custoCentavos === 'invalido';
  const quantidadeValida = Number.isInteger(quantidade) && quantidade >= 1 && quantidade <= 9999;
  // Validade do lote em dia/mês/ano; vazio = embalagem sem validade.
  const validadeInvalida = validade.trim() !== '' && dataBrParaIso(validade) === null;
  const total = typeof custoCentavos === 'number' && quantidadeValida ? custoCentavos * quantidade : null;

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quantidadeValida || custoInvalido || validadeInvalida) return;
    setSalvando(true);
    setErro(null);
    try {
      // Salvar sem mexer na estimativa não a transforma em custo manual (issue #43):
      // só grava como custo dela o valor que ela realmente alterou.
      const custoMudou = typeof custoCentavos === 'number' && custoCentavos !== custoInicialDe(produto).centavos;
      await apiFetch(`/estoque/${produto.id}/entrada`, sessionToken ?? null, {
        method: 'POST',
        body: JSON.stringify({
          quantidade,
          custo_unitario_centavos: custoMudou ? custoCentavos : undefined,
          validade: validade.trim() || undefined
        })
      });
      onAdicionado();
      onClose();
    } catch (err: any) {
      setErro(err.message || 'Não deu para adicionar agora. Tente de novo.');
    } finally {
      setSalvando(false);
    }
  };

  const inicial = custoInicialDe(produto);
  const nome = `${produto.nome}${produto.variante ? ` — ${produto.variante}` : ''}`;
  const botaoQtd =
    'w-12 h-12 min-w-[48px] rounded-md bg-surface-base border-2 border-border-strong hover:bg-surface-sunken disabled:opacity-40 text-2xl font-bold text-ink-primary flex items-center justify-center';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="adicionar-estoque-titulo"
    >
      <form
        onSubmit={salvar}
        className="bg-surface-raised border border-border-hairline rounded-t-xl sm:rounded-lg w-full sm:max-w-md shadow-xl p-5 flex flex-col gap-5"
      >
        <div className="flex items-start gap-3">
          <FotoProduto url={produto.imagem_url} nome={produto.nome} />
          <div className="flex-1 min-w-0">
            <h2 id="adicionar-estoque-titulo" className="text-title-md font-bold text-ink-primary">
              Adicionar ao estoque
            </h2>
            <p className="text-body-md text-ink-secondary truncate" title={nome}>{nome}</p>
            {produto.marca_nome && <p className="text-meta text-ink-muted">{produto.marca_nome}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={salvando}
            className="w-10 h-10 flex items-center justify-center rounded-md text-ink-secondary hover:bg-surface-sunken"
            aria-label="Fechar"
          >
            ✕
          </button>
        </div>

        <div className="flex flex-col items-center gap-2">
          <label htmlFor="qtd-adicionar" className="text-label-strong text-ink-primary">Quantas chegaram?</label>
          <div className="flex items-center gap-3">
            <button
              type="button"
              className={botaoQtd}
              onClick={() => setQuantidade((q) => Math.max(1, q - 1))}
              disabled={quantidade <= 1}
              aria-label="Uma a menos"
            >
              −
            </button>
            <input
              id="qtd-adicionar"
              type="number"
              inputMode="numeric"
              min={1}
              max={9999}
              step={1}
              value={Number.isNaN(quantidade) ? '' : quantidade}
              onChange={(e) => setQuantidade(e.target.value === '' ? NaN : Math.trunc(Number(e.target.value)))}
              className="w-24 h-12 text-center text-display font-bold text-ink-primary border-2 border-brand-primary rounded-md bg-surface-raised focus:outline-none focus:ring-2 focus:ring-brand-primary"
            />
            <button
              type="button"
              className={botaoQtd}
              onClick={() => setQuantidade((q) => (Number.isNaN(q) ? 1 : Math.min(9999, q + 1)))}
              aria-label="Uma a mais"
            >
              +
            </button>
          </div>
          <p className="text-meta text-ink-muted">
            Você tem {presentesAtuais} em casa
            {quantidadeValida && <> · fica com <strong className="text-ink-primary">{presentesAtuais + quantidade}</strong></>}
          </p>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="custo-adicionar" className="text-label-strong text-ink-secondary">
            Quanto pagou em cada uma? <span className="font-normal text-ink-muted">(opcional)</span>
          </label>
          <div className="flex items-center gap-2">
            <span className="text-body-md text-ink-secondary">R$</span>
            <input
              id="custo-adicionar"
              type="text"
              inputMode="decimal"
              value={custo}
              onChange={(e) => setCusto(e.target.value)}
              placeholder="0,00"
              className="flex-1 min-h-touch-target px-3 border border-border-strong rounded-md bg-surface-base text-body-md"
            />
          </div>
          {custoInvalido ? (
            <p className="text-meta text-status-alert">Digite só o valor, por exemplo 25,90.</p>
          ) : (
            <>
              {inicial.centavos === null && custoCentavos === null && (
                <p className="text-meta text-status-alert">
                  Custo desconhecido: {produto.marca_nome ? `a marca ${produto.marca_nome} está sem percentual definido` : 'produto sem marca'}, então não dá para estimar o custo pelo percentual. Informe quanto pagou ou defina o percentual da marca — não será gravado como R$ 0,00.
                </p>
              )}
              {inicial.estimado && inicial.centavos !== null && custoCentavos === inicial.centavos && (
                <p className="text-meta text-ink-muted">
                  Custo estimado{inicial.percentual !== null ? ` pela sua comissão de ${String(inicial.percentual).replace('.', ',')}%` : ''} sobre o preço de revista — ajuste se pagou outro valor.
                </p>
              )}
              {total !== null && quantidade > 1 && <p className="text-meta text-ink-muted">Total: {formatarReais(total)}</p>}
            </>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="validade-adicionar" className="text-label-strong text-ink-secondary">
            Validade (dia/mês/ano) <span className="font-normal text-ink-muted">(opcional)</span>
          </label>
          <input
            id="validade-adicionar"
            type="text"
            inputMode="numeric"
            value={validade}
            onChange={(e) => setValidade(e.target.value)}
            placeholder="15/08/2027"
            className="min-h-touch-target px-3 border border-border-strong rounded-md bg-surface-base text-body-md"
          />
          {validadeInvalida ? (
            <p className="text-meta text-status-alert">Digite a data completa, por exemplo 15/08/2027.</p>
          ) : (
            validade.trim() === '' && <p className="text-meta text-ink-muted">Sem data, o lote fica marcado como sem validade.</p>
          )}
        </div>

        {erro && (
          <p className="p-3 bg-status-alert-bg border border-status-alert text-status-alert rounded-md text-body-md" role="alert">
            {erro}
          </p>
        )}

        <button
          type="submit"
          disabled={salvando || !quantidadeValida || custoInvalido || validadeInvalida}
          className="w-full min-h-touch-target px-6 py-3 rounded-md bg-brand-primary hover:bg-brand-hover text-ink-inverse font-bold disabled:opacity-50"
        >
          {salvando
            ? 'Adicionando…'
            : quantidadeValida
              ? `Adicionar ${quantidade} ${quantidade === 1 ? 'unidade' : 'unidades'}`
              : 'Adicionar'}
        </button>
      </form>
    </div>
  );
}
