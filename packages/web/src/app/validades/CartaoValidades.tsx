import { useState } from 'react';
import { descreverValidade } from '@consultorasync/core';
import { apiFetch, useApiGet } from '../../lib/api';
import { useSessao } from '../SessaoContext';
import { useAcoes } from '../AcoesContext';

/**
 * Cartão "Validades" da tela Hoje (FR-050, FR-051).
 * Vencidos ficam até a baixa de perda ("Dar baixa"). Os que vencem em até 7 dias saem com "Já vi"
 * e voltam uma vez no dia em que vencem.
 */
interface ItemValidade {
  lote_id: string;
  produto_id: string;
  produto_nome: string;
  quantidade: number;
  validade: string;
  validade_br: string;
  dias: number;
  situacao: 'VENCIDO' | 'VENCE_EM_BREVE';
}

interface RespostaValidades {
  hoje: string;
  dias_aviso: number;
  vencidos: ItemValidade[];
  vencem_em_breve: ItemValidade[];
  vistos_aguardando: number;
  sem_data: number;
}

export function CartaoValidades({ onVerEstoque }: { onVerEstoque: () => void }) {
  const { token, notificarAlteracao } = useSessao();
  const { avisar } = useAcoes();
  const { dados, carregando } = useApiGet<RespostaValidades>('/validades');
  const [marcando, setMarcando] = useState<string | null>(null);

  const vencidos = dados?.vencidos ?? [];
  const proximos = dados?.vencem_em_breve ?? [];
  const total = vencidos.length + proximos.length;

  const darBaixa = async (item: ItemValidade) => {
    const ok = window.confirm(
      `Dar baixa em ${item.quantidade} unidade(s) de ${item.produto_nome}, vencidas em ${item.validade_br}? Elas saem da estante como perda, sem mexer em nenhuma conta.`
    );
    if (!ok) return;
    setMarcando(item.lote_id);
    try {
      await apiFetch(`/validades/lotes/${item.lote_id}/baixa`, token, { method: 'POST' });
      notificarAlteracao();
    } catch (e) {
      avisar((e as Error).message);
    } finally {
      setMarcando(null);
    }
  };

  const jaVi = async (item: ItemValidade) => {
    setMarcando(item.lote_id);
    try {
      await apiFetch(`/validades/lotes/${item.lote_id}/visto`, token, { method: 'POST' });
      notificarAlteracao();
    } catch (e) {
      avisar((e as Error).message);
    } finally {
      setMarcando(null);
    }
  };

  // Sem nada para mostrar, o cartão some para não ocupar a tela Hoje.
  if (!carregando && dados && total === 0 && dados.sem_data === 0) return null;

  return (
    <section className="bg-surface-raised border border-border-hairline rounded-lg">
      <div className="px-4 pt-4 pb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-title-md font-bold flex-1">Validades</h3>
        {total > 0 && (
          <span className="text-meta text-ink-secondary tabular-nums">
            {total} lote{total === 1 ? '' : 's'} pede{total === 1 ? '' : 'm'} atenção
          </span>
        )}
        <button type="button" onClick={onVerEstoque} className="text-meta font-semibold text-brand-primary min-h-[36px]">
          Ver estoque
        </button>
      </div>

      {carregando && !dados ? (
        <p className="px-4 pb-5 pt-2 text-body-md text-ink-secondary">Carregando…</p>
      ) : (
        <ul className="divide-y divide-border-hairline">
          {vencidos.map((item) => (
            <li key={item.lote_id} className="px-4 py-3 flex items-center gap-3">
              <span className="flex-1 min-w-0 flex flex-col gap-1">
                <span className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold">{item.produto_nome}</span>
                  <span className="inline-block px-2 py-0.5 rounded text-meta font-semibold bg-status-danger-bg text-status-danger">Vencido</span>
                </span>
                <span className="text-meta text-ink-secondary">
                  {item.quantidade} un. · {descreverValidade(item.validade, dados!.hoje)}
                </span>
              </span>
              <button
                type="button"
                disabled={marcando === item.lote_id}
                onClick={() => darBaixa(item)}
                className="min-h-touch-target px-4 rounded-md border border-status-danger text-status-danger font-semibold shrink-0 disabled:opacity-60"
              >
                Dar baixa
              </button>
            </li>
          ))}
          {proximos.map((item) => (
            <li key={item.lote_id} className="px-4 py-3 flex items-center gap-3">
              <span className="flex-1 min-w-0 flex flex-col">
                <span className="font-semibold">{item.produto_nome}</span>
                <span className="text-meta text-ink-secondary">
                  {item.quantidade} un. · {descreverValidade(item.validade, dados!.hoje)}
                </span>
              </span>
              <button
                type="button"
                disabled={marcando === item.lote_id}
                onClick={() => jaVi(item)}
                className="min-h-touch-target px-4 rounded-md border border-border-strong font-semibold shrink-0 disabled:opacity-60"
              >
                Já vi
              </button>
            </li>
          ))}
        </ul>
      )}

      {dados && (dados.vistos_aguardando > 0 || dados.sem_data > 0) && (
        <p className="px-4 pb-4 pt-2 text-meta text-ink-secondary">
          {dados.vistos_aguardando > 0 && `${dados.vistos_aguardando} visto(s) voltam no dia em que vencem. `}
          {dados.sem_data > 0 && `${dados.sem_data} lote(s) sem data de validade para conferir.`}
        </p>
      )}
    </section>
  );
}
