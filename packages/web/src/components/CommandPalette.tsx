import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileCode2, PackageCheck, Plus, Search, ShoppingBag, User, Users } from 'lucide-react';
import { useSessao } from '../app/SessaoContext';
import { useAcoes } from '../app/AcoesContext';
import { apiFetch } from '../lib/api';
import { Dialog, DialogContent, DialogTitle } from './ui/dialog';
import type { ClienteDTO } from '../types/cliente';

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const navigate = useNavigate();
  const { token } = useSessao();
  const acoes = useAcoes();
  const [busca, setBusca] = useState('');
  const [clientes, setClientes] = useState<ClienteDTO[]>([]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) {
      setBusca('');
      return;
    }
    let ativo = true;
    apiFetch<ClienteDTO[]>('/clientes', token)
      .then((lista) => {
        if (ativo && Array.isArray(lista)) setClientes(lista);
      })
      .catch(() => undefined);
    return () => {
      ativo = false;
    };
  }, [open, token]);

  const termo = busca.trim().toLowerCase();

  const clientesFiltrados = useMemo(
    () =>
      clientes
        .filter(
          (c) =>
            !termo ||
            c.nome.toLowerCase().includes(termo) ||
            (c.telefone ?? '').includes(termo) ||
            (c.telefone_formatado ?? '').includes(termo)
        )
        .slice(0, 6),
    [clientes, termo]
  );

  const acoesRapidas = useMemo(
    () =>
      [
        {
          id: 'nova-venda',
          rotulo: 'Nova venda de pronta-entrega',
          icone: ShoppingBag,
          executar: () => acoes.novaVenda()
        },
        {
          id: 'nova-encomenda',
          rotulo: 'Anotar encomenda de cliente',
          icone: Plus,
          executar: () => acoes.novaEncomenda()
        },
        {
          id: 'importar-nfe',
          rotulo: 'Importar NF-e da marca (PDF ou XML)',
          icone: FileCode2,
          executar: () => navigate('/pedidos/importar-nfe')
        },
        {
          id: 'importar-extrato',
          rotulo: 'Importar extrato de pedido O Boticário (PDF)',
          icone: FileCode2,
          executar: () => navigate('/pedidos/importar-extrato')
        },
        {
          id: 'conferir-caixa',
          rotulo: 'Conferir caixa da marca',
          icone: PackageCheck,
          executar: () => acoes.conferirCaixa()
        },
        {
          id: 'nova-cliente',
          rotulo: 'Cadastrar nova cliente',
          icone: Users,
          executar: () => acoes.novaCliente()
        }
      ].filter((a) => !termo || a.rotulo.toLowerCase().includes(termo)),
    [acoes, termo]
  );

  const executar = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="p-0 max-w-lg overflow-hidden top-[20%] translate-y-0" aria-label="Busca rápida">
        <DialogTitle className="sr-only">Busca rápida</DialogTitle>
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-border-hairline pr-12">
          <Search className="h-4 w-4 text-ink-muted shrink-0" />
          <input
            type="text"
            autoFocus
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Ir para cliente ou ação rápida..."
            className="w-full bg-transparent text-body-md text-ink-primary placeholder:text-ink-muted focus:outline-none"
          />
        </div>

        <div className="max-h-80 overflow-y-auto p-2 flex flex-col gap-3">
          {acoesRapidas.length > 0 && (
            <div>
              <p className="px-2.5 py-1 text-meta uppercase tracking-wide text-ink-muted">Ações rápidas</p>
              <div className="flex flex-col gap-0.5">
                {acoesRapidas.map((a) => {
                  const Icon = a.icone;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => executar(a.executar)}
                      className="w-full text-left px-3 py-2.5 rounded-md hover:bg-brand-subtle hover:text-brand-primary flex items-center gap-2.5 text-body-md font-medium text-ink-primary transition-colors"
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{a.rotulo}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {clientesFiltrados.length > 0 && (
            <div>
              <p className="px-2.5 py-1 text-meta uppercase tracking-wide text-ink-muted">Clientes</p>
              <div className="flex flex-col gap-0.5">
                {clientesFiltrados.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => executar(() => navigate(`/clientes/${c.id}`))}
                    className="w-full text-left px-3 py-2.5 rounded-md hover:bg-surface-sunken flex items-center justify-between gap-2 text-body-md transition-colors"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <User className="h-4 w-4 text-ink-muted shrink-0" />
                      <span className="font-medium text-ink-primary truncate">{c.nome}</span>
                    </span>
                    <span className="text-meta text-ink-muted tabular-nums shrink-0">
                      {c.telefone_formatado || c.telefone || ''}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {acoesRapidas.length === 0 && clientesFiltrados.length === 0 && (
            <p className="py-6 text-center text-body-md text-ink-muted">Nenhum resultado encontrado.</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
