import { useEffect, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Plus, Search } from 'lucide-react';
import { useApiGet, formatarReais, formatarData } from '../lib/api';
import { useAcoes } from '../app/AcoesContext';
import { CabecalhoPagina, EstadoCarregamento, Filtros } from '../layout/ui';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { Card } from '../components/ui/card';
import { DataTable } from '../components/ui/data-table';
import { saldoConta, type ContaListagem } from '../types/gestao';
import type { ClienteDTO } from '../types/cliente';

type FiltroCliente = 'todas' | 'devendo' | 'credito';

interface LinhaCliente extends ClienteDTO {
  devendo: number;
  ultimaCompra: string | null;
  contasAbertas: number;
}

export function ClientesPage() {
  const acoes = useAcoes();
  const [busca, setBusca] = useState('');
  const [buscaAplicada, setBuscaAplicada] = useState('');
  const [filtro, setFiltro] = useState<FiltroCliente>('todas');

  useEffect(() => {
    const t = setTimeout(() => setBuscaAplicada(busca.trim()), 250);
    return () => clearTimeout(t);
  }, [busca]);

  const clientes = useApiGet<ClienteDTO[]>(`/clientes${buscaAplicada ? `?busca=${encodeURIComponent(buscaAplicada)}` : ''}`);
  const contas = useApiGet<ContaListagem[]>('/vendas');

  const linhas = useMemo<LinhaCliente[]>(() => {
    const mapa = new Map<string, { devendo: number; ultima: string | null; abertas: number }>();
    for (const c of contas.dados ?? []) {
      const atual = mapa.get(c.cliente_id) ?? { devendo: 0, ultima: null, abertas: 0 };
      const saldo = saldoConta(c);
      atual.devendo += saldo;
      if (saldo > 0) atual.abertas += 1;
      if (!atual.ultima || c.criado_em > atual.ultima) atual.ultima = c.criado_em;
      mapa.set(c.cliente_id, atual);
    }

    return (clientes.dados ?? [])
      .map((c) => {
        const resumo = mapa.get(c.id);
        return {
          ...c,
          devendo: resumo?.devendo ?? 0,
          ultimaCompra: resumo?.ultima ?? null,
          contasAbertas: resumo?.abertas ?? 0
        };
      })
      .filter((c) => {
        if (filtro === 'devendo') return c.devendo > 0;
        if (filtro === 'credito') return c.saldo_credito_centavos > 0;
        return true;
      });
  }, [clientes.dados, contas.dados, filtro]);

  const colunas = useMemo<ColumnDef<LinhaCliente, unknown>[]>(
    () => [
      {
        accessorKey: 'nome',
        header: 'Cliente',
        cell: ({ row }) => (
          <div>
            <p className="font-semibold text-ink-primary">{row.original.nome}</p>
            {row.original.endereco && (
              <p className="text-meta text-ink-muted truncate max-w-xs">{row.original.endereco}</p>
            )}
          </div>
        )
      },
      {
        accessorKey: 'telefone',
        header: 'WhatsApp',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="text-ink-secondary tabular-nums">
            {row.original.telefone_formatado || row.original.telefone || '—'}
          </span>
        )
      },
      {
        accessorKey: 'ultimaCompra',
        header: 'Última compra',
        cell: ({ row }) => (
          <span className="text-ink-secondary">
            {row.original.ultimaCompra ? formatarData(row.original.ultimaCompra) : '—'}
          </span>
        )
      },
      {
        accessorKey: 'saldo_credito_centavos',
        header: 'Crédito',
        meta: { align: 'right' },
        cell: ({ row }) =>
          row.original.saldo_credito_centavos > 0 ? (
            <Badge variant="available">{formatarReais(row.original.saldo_credito_centavos)}</Badge>
          ) : (
            <span className="text-ink-muted">—</span>
          )
      },
      {
        accessorKey: 'devendo',
        header: 'Deve',
        meta: { align: 'right' },
        cell: ({ row }) =>
          row.original.devendo > 0 ? (
            <span className="font-bold text-status-alert">{formatarReais(row.original.devendo)}</span>
          ) : (
            <span className="text-ink-muted">—</span>
          )
      },
      {
        id: 'acoes',
        header: '',
        enableSorting: false,
        meta: { align: 'right' },
        cell: ({ row }) => (
          <Button
            size="sm"
            variant="ghost"
            className="text-brand-primary hover:text-brand-hover"
            onClick={(e) => {
              e.stopPropagation();
              acoes.novaEncomenda({ id: row.original.id, nome: row.original.nome });
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            Encomenda
          </Button>
        )
      }
    ],
    [acoes]
  );

  return (
    <>
      <CabecalhoPagina
        titulo="Clientes"
        descricao="Cadastro, histórico de compras e quanto cada cliente deve."
        acoes={
          <Button onClick={acoes.novaCliente}>
            <Plus className="h-4 w-4" />
            Nova cliente
          </Button>
        }
      />

      <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <Filtros<FiltroCliente>
          valor={filtro}
          onChange={setFiltro}
          opcoes={[
            { valor: 'todas', rotulo: 'Todas' },
            { valor: 'devendo', rotulo: 'Com saldo em aberto' },
            { valor: 'credito', rotulo: 'Com crédito' }
          ]}
        />

        <div className="relative w-full sm:max-w-xs">
          <Search className="h-4 w-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar por nome ou telefone"
            className="w-full min-h-[44px] md:min-h-[40px] pl-9 pr-3 rounded-md border border-border-strong bg-surface-raised text-body-md focus:outline-none focus:ring-2 focus:ring-brand-primary"
          />
        </div>
      </div>

      <Card className="overflow-hidden">
        <EstadoCarregamento
          aoTentarNovamente={clientes.recarregar}
          carregando={clientes.carregando}
          erro={clientes.erro}
          vazio={linhas.length === 0}
          mensagemVazio={
            buscaAplicada
              ? `Nenhuma cliente encontrada para "${buscaAplicada}".`
              : filtro !== 'todas'
              ? 'Nenhuma cliente nesta situação.'
              : 'Nenhuma cliente cadastrada ainda.'
          }
        >
          <DataTable
            data={linhas}
            columns={colunas}
            getRowId={(c) => c.id}
            initialSorting={[{ id: 'devendo', desc: true }]}
            onRowClick={(c) => acoes.abrirFicha(c.id)}
            renderMobileCard={(c) => (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink-primary">{c.nome}</span>
                  {c.devendo > 0 ? (
                    <span className="font-bold text-status-alert tabular-nums">{formatarReais(c.devendo)}</span>
                  ) : (
                    <span className="text-meta text-ink-muted">Em dia</span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 text-meta text-ink-secondary">
                  <span>{c.telefone_formatado || c.telefone || 'Sem telefone'}</span>
                  {c.saldo_credito_centavos > 0 && (
                    <Badge variant="available">Crédito {formatarReais(c.saldo_credito_centavos)}</Badge>
                  )}
                </div>
              </div>
            )}
          />
        </EstadoCarregamento>
      </Card>
    </>
  );
}
