import { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { hojeNoFuso } from '@consultorasync/core';
import { useApiGet, formatarReais, formatarData } from '../lib/api';
import { useAcoes } from '../app/AcoesContext';
import { BotaoCobrar, BotaoVencimento, DescricaoVencimento } from '../app/cobranca/acoes';
import { useSessao } from '../app/SessaoContext';
import { ReciboModal } from '../components/ReciboModal';
import { CabecalhoPagina, Cartao, EstadoCarregamento, Filtros, Indicador, Situacao } from '../layout/ui';
import { DataTable } from '../components/ui/data-table';
import type { ContaListagem } from '../types/gestao';
import type { AlvoRecibo } from '../types/recibo';

type Filtro = 'atrasadas' | 'semana' | 'abertas' | 'sem_vencimento' | 'quitadas' | 'todas';

function emDias(dias: number): string {
  const d = new Date(`${hojeNoFuso()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export function ContasPage() {
  const acoes = useAcoes();
  const { token } = useSessao();
  const [reciboAlvo, setReciboAlvo] = useState<AlvoRecibo | null>(null);
  const [filtro, setFiltro] = useState<Filtro>('abertas');
  const { dados, carregando, erro , recarregar } = useApiGet<ContaListagem[]>('/vendas');

  const todas = dados ?? [];
  const abertas = todas.filter((c) => c.cobranca.saldo_centavos > 0);
  const atrasadas = abertas.filter((c) => c.cobranca.situacao === 'ATRASADA');
  const limiteSemana = emDias(7);
  const vencemNaSemana = abertas.filter(
    (c) => c.cobranca.situacao === 'EM_DIA' && c.cobranca.proximo_vencimento && c.cobranca.proximo_vencimento <= limiteSemana
  );

  const porFiltro: Record<Filtro, ContaListagem[]> = {
    atrasadas: [...atrasadas].sort((a, b) => b.cobranca.dias_atraso - a.cobranca.dias_atraso),
    semana: [...vencemNaSemana].sort((a, b) => (a.cobranca.proximo_vencimento ?? '').localeCompare(b.cobranca.proximo_vencimento ?? '')),
    abertas: [...abertas].sort((a, b) => a.criado_em.localeCompare(b.criado_em)),
    sem_vencimento: abertas.filter((c) => c.cobranca.situacao === 'SEM_VENCIMENTO'),
    quitadas: todas.filter((c) => c.cobranca.saldo_centavos === 0),
    todas
  };
  const lista = porFiltro[filtro];

  const soma = (l: ContaListagem[], f: (c: ContaListagem) => number) => l.reduce((s, c) => s + f(c), 0);

  const colunas = useMemo<ColumnDef<ContaListagem, unknown>[]>(
    () => [
      {
        id: 'cliente',
        accessorFn: (c) => c.cliente.nome,
        header: 'Cliente',
        cell: ({ row }) => <span className="font-semibold text-ink-primary">{row.original.cliente.nome}</span>
      },
      {
        accessorKey: 'criado_em',
        header: 'Compra em',
        cell: ({ row }) => <span className="text-ink-secondary">{formatarData(row.original.criado_em)}</span>
      },
      {
        accessorKey: 'valor_total',
        header: 'Total',
        meta: { align: 'right' },
        cell: ({ row }) => <span className="text-ink-secondary">{formatarReais(row.original.valor_total)}</span>
      },
      {
        id: 'saldo',
        accessorFn: (c) => c.cobranca.saldo_centavos,
        header: 'Falta receber',
        meta: { align: 'right' },
        cell: ({ row }) => (
          <span className={row.original.cobranca.saldo_centavos > 0 ? 'font-bold text-ink-primary' : 'text-ink-muted'}>
            {formatarReais(row.original.cobranca.saldo_centavos)}
          </span>
        )
      },
      {
        id: 'vencimento',
        accessorFn: (c) => c.cobranca.proximo_vencimento ?? '9999-99-99',
        header: 'Vencimento',
        cell: ({ row }) => (
          <span>
            <DescricaoVencimento cobranca={row.original.cobranca} />
            {row.original.cobranca.parcelas.length > 1 && (
              <span className="text-ink-muted"> · {row.original.cobranca.parcelas.length}x</span>
            )}
          </span>
        )
      },
      {
        accessorKey: 'status',
        header: 'Pagamento',
        enableSorting: false,
        cell: ({ row }) => <Situacao codigo={row.original.status} />
      },
      {
        id: 'acoes',
        header: 'Ações',
        enableSorting: false,
        meta: { align: 'right' },
        cell: ({ row }) => {
          const c = row.original;
          if (c.total_pago <= 0 && c.cobranca.saldo_centavos <= 0) return null;
          return (
            <span className="inline-flex gap-1 justify-end">
              {c.total_pago > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setReciboAlvo({ contaId: c.id });
                  }}
                  className="whitespace-nowrap px-2 min-h-[36px] rounded-md text-meta font-semibold border border-border-strong text-ink-primary hover:bg-surface-sunken"
                  aria-label={`Gerar recibo da conta de ${c.cliente.nome}`}
                >
                  Recibo
                </button>
              )}
              {c.cobranca.saldo_centavos > 0 && (
                <>
                  <BotaoVencimento conta={c} />
                  <BotaoCobrar conta={c} compacto />
                </>
              )}
            </span>
          );
        }
      }
    ],
    []
  );

  return (
    <>
      <CabecalhoPagina
        titulo="Contas a receber"
        descricao="Cada compra da cliente gera uma conta. Defina o vencimento para saber quem está atrasada e cobre pelo WhatsApp."
      />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
        <Indicador
          rotulo="Atrasado"
          valor={formatarReais(soma(atrasadas, (c) => c.cobranca.valor_vencido_centavos))}
          detalhe={`${atrasadas.length} conta(s)`}
          tom={atrasadas.length ? 'alerta' : 'ok'}
          onClick={() => setFiltro('atrasadas')}
        />
        <Indicador
          rotulo="Vence em 7 dias"
          valor={formatarReais(soma(vencemNaSemana, (c) => c.cobranca.saldo_centavos))}
          detalhe={`${vencemNaSemana.length} conta(s)`}
          tom="reservado"
          onClick={() => setFiltro('semana')}
        />
        <Indicador
          rotulo="Total a receber"
          valor={formatarReais(soma(abertas, (c) => c.cobranca.saldo_centavos))}
          detalhe={`${abertas.length} conta(s) em aberto`}
          onClick={() => setFiltro('abertas')}
        />
        <Indicador
          rotulo="Sem vencimento"
          valor={porFiltro.sem_vencimento.length}
          detalhe="defina uma data para acompanhar"
          onClick={() => setFiltro('sem_vencimento')}
        />
      </div>
      <div className="mb-4">
        <Filtros<Filtro>
          valor={filtro}
          onChange={setFiltro}
          opcoes={[
            { valor: 'atrasadas', rotulo: `Atrasadas (${atrasadas.length})` },
            { valor: 'semana', rotulo: 'Vencem esta semana' },
            { valor: 'abertas', rotulo: 'Em aberto' },
            { valor: 'sem_vencimento', rotulo: 'Sem vencimento' },
            { valor: 'quitadas', rotulo: 'Quitadas' },
            { valor: 'todas', rotulo: 'Todas' }
          ]}
        />
      </div>
      <Cartao>
        <EstadoCarregamento aoTentarNovamente={recarregar}
          carregando={carregando}
          erro={erro}
          vazio={lista.length === 0}
          mensagemVazio={filtro === 'atrasadas' ? 'Nenhuma conta atrasada.' : 'Nenhuma conta nesta situação.'}
        >
          <DataTable
            data={lista}
            columns={colunas}
            getRowId={(c) => c.id}
            onRowClick={(c) => acoes.abrirFicha(c.cliente_id)}
            renderMobileCard={(c) => (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink-primary">{c.cliente.nome}</span>
                  <span className={`tabular-nums ${c.cobranca.saldo_centavos > 0 ? 'font-bold' : 'text-ink-muted'}`}>
                    {formatarReais(c.cobranca.saldo_centavos)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-meta text-ink-secondary">
                  <span>
                    <DescricaoVencimento cobranca={c.cobranca} />
                    {c.cobranca.parcelas.length > 1 && ` · ${c.cobranca.parcelas.length}x`}
                  </span>
                  <Situacao codigo={c.status} />
                </div>
                {(c.total_pago > 0 || c.cobranca.saldo_centavos > 0) && (
                  <div className="flex flex-wrap gap-1.5 pt-1" onClick={(e) => e.stopPropagation()}>
                    {c.total_pago > 0 && (
                      <button
                        type="button"
                        onClick={() => setReciboAlvo({ contaId: c.id })}
                        className="whitespace-nowrap px-2 min-h-[36px] rounded-md text-meta font-semibold border border-border-strong text-ink-primary hover:bg-surface-sunken"
                        aria-label={`Gerar recibo da conta de ${c.cliente.nome}`}
                      >
                        Recibo
                      </button>
                    )}
                    {c.cobranca.saldo_centavos > 0 && (
                      <>
                        <BotaoVencimento conta={c} />
                        <BotaoCobrar conta={c} compacto />
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          />
        </EstadoCarregamento>
      </Cartao>
      <ReciboModal alvo={reciboAlvo} onClose={() => setReciboAlvo(null)} sessionToken={token ?? undefined} />
    </>
  );
}
