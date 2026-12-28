import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ColumnDef } from '@tanstack/react-table';
import { useApiGet, apiFetch, formatarReais, formatarData } from '../lib/api';
import { useSessao } from '../app/SessaoContext';
import { EspelhoPedido, type LinhaEspelho } from '../components/EspelhoPedido';
import { useAcoes } from '../app/AcoesContext';
import { Botao, CabecalhoPagina, Cartao, EstadoCarregamento, Filtros, Situacao } from '../layout/ui';
import { DataTable } from '../components/ui/data-table';
import { ConfirmDialog } from '../components/ui/confirm-dialog';
import type { CompraListagem } from '../types/gestao';

type Filtro = 'chegar' | 'conferidos' | 'cancelados' | 'todos';

export function PedidosPage() {
  const navigate = useNavigate();
  const { token, notificarAlteracao } = useSessao();
  const acoes = useAcoes();
  const [filtro, setFiltro] = useState<Filtro>('chegar');
  const { dados, carregando, erro, recarregar } = useApiGet<CompraListagem[]>('/compras-marca');
  const [espelhoDe, setEspelhoDe] = useState<CompraListagem | null>(null);
  const [cancelandoDe, setCancelandoDe] = useState<CompraListagem | null>(null);
  const [processandoCancelamento, setProcessandoCancelamento] = useState(false);

  const lista = (dados ?? []).filter((p) => {
    if (filtro === 'todos') return true;
    if (filtro === 'conferidos') return p.status === 'CONFERIDA';
    if (filtro === 'cancelados') return p.status === 'CANCELADA';
    return p.status !== 'CONFERIDA' && p.status !== 'CANCELADA';
  });

  const confirmarCancelamento = async () => {
    if (!cancelandoDe) return;
    setProcessandoCancelamento(true);
    try {
      await apiFetch(`/compras-marca/${cancelandoDe.id}/cancelar`, token, {
        method: 'POST',
        body: JSON.stringify({})
      });
      setCancelandoDe(null);
      notificarAlteracao();
      acoes.avisar('Pedido cancelado. As encomendas vinculadas voltaram para as pendências.');
    } catch (e) {
      acoes.avisar((e as Error).message || 'Não foi possível cancelar o pedido.');
    } finally {
      setProcessandoCancelamento(false);
    }
  };

  const colunas = useMemo<ColumnDef<CompraListagem, unknown>[]>(
    () => [
      {
        accessorKey: 'marca_nome',
        header: 'Marca',
        cell: ({ row }) => (
          <span className="font-semibold text-ink-primary">
            {row.original.marca_nome}
            {row.original.numero_pedido ? ` · nº ${row.original.numero_pedido}` : ''}
          </span>
        )
      },
      {
        accessorKey: 'data_pedido',
        header: 'Data do pedido',
        cell: ({ row }) => <span className="text-ink-secondary">{formatarData(row.original.data_pedido)}</span>
      },
      {
        accessorKey: 'quantidade_itens_clientes',
        header: 'Para clientes',
        meta: { align: 'right' }
      },
      {
        accessorKey: 'quantidade_itens_pronta_entrega',
        header: 'Pronta-entrega',
        meta: { align: 'right' }
      },
      {
        accessorKey: 'quantidade_total_itens',
        header: 'Itens',
        meta: { align: 'right' },
        cell: ({ row }) => <span className="font-semibold">{row.original.quantidade_total_itens}</span>
      },
      {
        accessorKey: 'custo_total_centavos',
        header: 'Custo',
        meta: { align: 'right' },
        cell: ({ row }) => formatarReais(row.original.custo_total_centavos)
      },
      {
        accessorKey: 'status',
        header: 'Situação',
        enableSorting: false,
        cell: ({ row }) => <Situacao codigo={row.original.status} />
      },
      {
        id: 'acoes',
        header: 'Ações',
        enableSorting: false,
        meta: { align: 'right' },
        cell: ({ row }) => {
          const p = row.original;
          const podeEditar = p.pode_editar_itens ?? p.status === 'PEDIDO_REGISTRADO';
          const podeCancelar = p.pode_cancelar ?? p.status === 'PEDIDO_REGISTRADO';
          return (
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setEspelhoDe(p);
                }}
                className="min-h-[38px] px-3 rounded-md border border-border-strong bg-surface-raised hover:bg-surface-sunken text-meta font-semibold text-ink-primary whitespace-nowrap"
              >
                Espelho
              </button>
              {podeEditar && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    acoes.editarPedidoMarca(p.id);
                  }}
                  className="min-h-[38px] px-3 rounded-md border border-brand-primary/40 bg-brand-subtle/40 hover:bg-brand-subtle text-meta font-semibold text-brand-primary whitespace-nowrap"
                >
                  Editar
                </button>
              )}
              {podeCancelar && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCancelandoDe(p);
                  }}
                  className="min-h-[38px] px-3 rounded-md border border-status-alert/40 bg-status-alert-bg/50 hover:bg-status-alert-bg text-meta font-semibold text-status-alert whitespace-nowrap"
                >
                  Cancelar
                </button>
              )}
            </div>
          );
        }
      }
    ],
    [acoes]
  );

  return (
    <>
      <CabecalhoPagina
        titulo="Pedidos às marcas"
        descricao="Junte as encomendas das clientes com a pronta-entrega e confira a caixa quando chegar."
        acoes={
          <>
            <Botao variante="secundario" onClick={() => navigate('/pedidos/importar-nfe')}>Importar NF-e (PDF/XML)</Botao>
            <Botao variante="secundario" onClick={() => navigate('/pedidos/importar-extrato')}>Importar extrato O Boticário</Botao>
            <Botao variante="secundario" onClick={() => acoes.conferirCaixa()}>Conferir caixa</Botao>
            <Botao onClick={acoes.novoPedidoMarca}>+ Novo pedido</Botao>
          </>
        }
      />
      <div className="mb-4">
        <Filtros<Filtro>
          valor={filtro}
          onChange={setFiltro}
          opcoes={[
            { valor: 'chegar', rotulo: 'A chegar' },
            { valor: 'conferidos', rotulo: 'Conferidos' },
            { valor: 'cancelados', rotulo: 'Cancelados' },
            { valor: 'todos', rotulo: 'Todos' }
          ]}
        />
      </div>
      <Cartao>
        <EstadoCarregamento aoTentarNovamente={recarregar} carregando={carregando} erro={erro} vazio={lista.length === 0} mensagemVazio="Nenhum pedido nesta situação.">
          <DataTable
            data={lista}
            columns={colunas}
            getRowId={(p) => p.id}
            initialSorting={[{ id: 'data_pedido', desc: true }]}
            onRowClick={(p) => {
              if (p.status !== 'CANCELADA') acoes.conferirCaixa(p.id);
            }}
            renderMobileCard={(p) => {
              const podeEditar = p.pode_editar_itens ?? p.status === 'PEDIDO_REGISTRADO';
              const podeCancelar = p.pode_cancelar ?? p.status === 'PEDIDO_REGISTRADO';
              return (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-ink-primary">
                      {p.marca_nome}
                      {p.numero_pedido ? ` · nº ${p.numero_pedido}` : ''}
                    </span>
                    <Situacao codigo={p.status} />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-meta text-ink-secondary">
                    <span>{formatarData(p.data_pedido)} · {p.quantidade_total_itens} itens · {formatarReais(p.custo_total_centavos)}</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEspelhoDe(p);
                        }}
                        className="px-2.5 min-h-[36px] rounded-md border border-border-strong text-ink-primary font-semibold"
                      >
                        Espelho
                      </button>
                      {podeEditar && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            acoes.editarPedidoMarca(p.id);
                          }}
                          className="px-2.5 min-h-[36px] rounded-md border border-brand-primary/40 text-brand-primary font-semibold"
                        >
                          Editar
                        </button>
                      )}
                      {podeCancelar && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCancelandoDe(p);
                          }}
                          className="px-2.5 min-h-[36px] rounded-md border border-status-alert/40 text-status-alert font-semibold"
                        >
                          Cancelar
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            }}
          />
        </EstadoCarregamento>
      </Cartao>
      {espelhoDe && <JanelaEspelho pedido={espelhoDe} onFechar={() => setEspelhoDe(null)} />}
      <ConfirmDialog
        open={Boolean(cancelandoDe)}
        titulo="Cancelar pedido à marca?"
        descricao={
          cancelandoDe
            ? `O pedido para ${cancelandoDe.marca_nome}${cancelandoDe.numero_pedido ? ` (nº ${cancelandoDe.numero_pedido})` : ''} será cancelado e as encomendas das clientes voltarão automaticamente para a lista de pendências.`
            : ''
        }
        rotuloConfirmar="Sim, cancelar pedido"
        destrutivo
        carregando={processandoCancelamento}
        onConfirmar={confirmarCancelamento}
        onCancelar={() => setCancelandoDe(null)}
      />
    </>
  );
}

function JanelaEspelho({ pedido, onFechar }: { pedido: CompraListagem; onFechar: () => void }) {
  const { token } = useSessao();
  const [linhas, setLinhas] = useState<LinhaEspelho[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    let ativo = true;
    apiFetch<{ espelho_produtos: LinhaEspelho[] }>(`/compras-marca/${pedido.id}`, token)
      .then((d) => ativo && setLinhas(d.espelho_produtos ?? []))
      .catch((e: Error) => ativo && setErro(e.message));
    return () => {
      ativo = false;
    };
  }, [pedido.id, token]);

  const arquivo = `pedido-${pedido.marca_nome.toLowerCase().replace(/[^a-z0-9]+/g, '-')}${pedido.numero_pedido ? `-${pedido.numero_pedido}` : ''}`;

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onFechar}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Espelho do pedido"
        onClick={(e) => e.stopPropagation()}
        className="bg-surface-raised w-full sm:max-w-2xl max-h-[90vh] rounded-t-xl sm:rounded-xl shadow-xl flex flex-col"
      >
        <div className="p-4 border-b border-border-hairline flex items-start justify-between gap-3">
          <div>
            <h2 className="text-title-md font-bold text-ink-primary">Espelho do pedido · {pedido.marca_nome}</h2>
            <p className="text-meta text-ink-secondary">
              {formatarData(pedido.data_pedido)}
              {pedido.numero_pedido ? ` · nº ${pedido.numero_pedido}` : ''} · {pedido.quantidade_total_itens} itens. Use o código e a quantidade para digitar no site da marca.
            </p>
          </div>
          <button type="button" onClick={onFechar} aria-label="Fechar" className="min-h-[44px] min-w-[44px] text-title-lg text-ink-secondary hover:text-ink-primary">
            ✕
          </button>
        </div>
        <div className="p-4 overflow-y-auto">
          {erro ? (
            <p className="p-3 rounded-md bg-status-alert-bg text-status-alert">{erro}</p>
          ) : linhas === null ? (
            <p className="text-ink-secondary">Carregando…</p>
          ) : (
            <EspelhoPedido linhas={linhas} nomeArquivo={arquivo} />
          )}
        </div>
      </div>
    </div>
  );
}
