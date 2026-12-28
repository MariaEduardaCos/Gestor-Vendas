import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSessao } from './SessaoContext';
import { SeletorClienteModal } from './SeletorClienteModal';
import { ClienteDrawer } from '../components/ClienteDrawer';
import { EncomendaModal } from '../components/EncomendaModal';
import { CompraMarcaModal } from '../components/CompraMarcaModal';
import { VendaModal } from '../components/VendaModal';
import { formatarReais } from '../lib/api';
import type { ClienteDTO } from '../types/cliente';

type ClienteRef = { id: string; nome: string };

interface AcoesContextValue {
  novaCliente: () => void;
  abrirFicha: (clienteId: string) => void;
  novaEncomenda: (cliente?: ClienteRef) => void;
  novaVenda: (cliente?: ClienteRef) => void;
  novoPedidoMarca: () => void;
  editarPedidoMarca: (compraId: string) => void;
  conferirCaixa: (compraId?: string) => void;
  avisar: (mensagem: string) => void;
}

const AcoesContext = createContext<AcoesContextValue | null>(null);

/**
 * Centraliza os formulários de operação (cliente, encomenda, venda, pedido, conferência)
 * para que possam ser abertos de qualquer página, no computador ou no celular.
 */
export function AcoesProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { token, notificarAlteracao } = useSessao();
  const tk = token ?? undefined;

  const [aviso, setAviso] = useState<string | null>(null);
  const [drawerCliente, setDrawerCliente] = useState(false);
  const [encomendaCliente, setEncomendaCliente] = useState<ClienteRef | null>(null);
  const [seletorEncomenda, setSeletorEncomenda] = useState(false);
  const [venda, setVenda] = useState<{ cliente: ClienteRef | null } | null>(null);
  const [pedidoMarca, setPedidoMarca] = useState(false);
  const [compraEditandoId, setCompraEditandoId] = useState<string | null>(null);
  // De onde o cadastro rápido foi aberto, para devolver a cliente nova ao fluxo certo.
  const [aposCadastro, setAposCadastro] = useState<'venda' | 'encomenda' | null>(null);
  const [clienteNovoVenda, setClienteNovoVenda] = useState<ClienteRef | null>(null);

  const avisar = useCallback((mensagem: string) => {
    setAviso(mensagem);
    window.setTimeout(() => setAviso((atual) => (atual === mensagem ? null : atual)), 5000);
  }, []);

  const alterou = (mensagem?: string) => {
    notificarAlteracao();
    if (mensagem) avisar(mensagem);
  };

  const novaEncomenda = useCallback((cliente?: ClienteRef) => {
    if (cliente) setEncomendaCliente(cliente);
    else setSeletorEncomenda(true);
  }, []);

  const valor: AcoesContextValue = {
    novaCliente: () => setDrawerCliente(true),
    abrirFicha: (id) => navigate(`/clientes/${id}`),
    novaEncomenda,
    novaVenda: (cliente) => {
      setClienteNovoVenda(null);
      setVenda({ cliente: cliente ?? null });
    },
    novoPedidoMarca: () => {
      setCompraEditandoId(null);
      setPedidoMarca(true);
    },
    editarPedidoMarca: (compraId) => {
      setCompraEditandoId(compraId);
      setPedidoMarca(true);
    },
    conferirCaixa: (compraId) => navigate(compraId ? `/pedidos/${compraId}/conferencia` : '/pedidos/conferencia'),
    avisar
  };

  return (
    <AcoesContext.Provider value={valor}>
      {children}

      {aviso && (
        <div
          role="status"
          className="fixed z-[70] left-4 right-4 bottom-24 lg:bottom-6 lg:left-auto lg:right-6 lg:max-w-sm bg-ink-primary text-ink-inverse rounded-lg px-4 py-3 shadow-xl flex items-start gap-3 animate-fade-in"
        >
          <span className="flex-1 text-body-md">{aviso}</span>
          <button type="button" onClick={() => setAviso(null)} aria-label="Fechar aviso" className="font-bold">
            ✕
          </button>
        </div>
      )}

      {seletorEncomenda && (
        <SeletorClienteModal
          titulo="Encomenda para qual cliente?"
          onClose={() => setSeletorEncomenda(false)}
          onNovaCliente={() => {
            setSeletorEncomenda(false);
            setAposCadastro('encomenda');
            setDrawerCliente(true);
          }}
          onEscolher={(c) => {
            setSeletorEncomenda(false);
            setEncomendaCliente({ id: c.id, nome: c.nome });
          }}
        />
      )}

      <EncomendaModal
        isOpen={!!encomendaCliente}
        cliente={encomendaCliente}
        sessionToken={tk}
        onClose={() => setEncomendaCliente(null)}
        onEncomendaCriada={(enc) =>
          alterou(`Encomenda anotada para ${enc.cliente_nome}. Total: ${enc.valor_total_formatado}`)
        }
      />

      <VendaModal
        isOpen={!!venda}
        clientePreSelecionado={venda?.cliente ?? null}
        sessionToken={tk}
        onClose={() => setVenda(null)}
        clienteNovo={clienteNovoVenda}
        onAbrirGavetaCliente={() => {
          setAposCadastro('venda');
          setDrawerCliente(true);
        }}
        onVendaConcluida={(r) =>
          alterou(`Venda confirmada para ${r.conta.cliente_nome}. Total: ${formatarReais(r.conta.valor_total)}`)
        }
      />

      <CompraMarcaModal
        isOpen={pedidoMarca}
        compraIdParaEditar={compraEditandoId}
        sessionToken={tk}
        onClose={() => {
          setPedidoMarca(false);
          setCompraEditandoId(null);
        }}
        onCompraRegistrada={(c) =>
          alterou(
            compraEditandoId
              ? `Pedido à ${c.marca_nome} atualizado (${c.quantidade_total_itens} itens).`
              : `Pedido à ${c.marca_nome} registrado com ${c.quantidade_total_itens} itens.`
          )
        }
      />
      {/* Por último: o cadastro rápido abre por cima da venda ou da encomenda em andamento. */}
      <ClienteDrawer
        isOpen={drawerCliente}
        onClose={() => {
          setDrawerCliente(false);
          setAposCadastro(null);
        }}
        sessionToken={tk}
        onClienteCriado={(c: ClienteDTO) => {
          const ref = { id: c.id, nome: c.nome };
          if (aposCadastro === 'venda') setClienteNovoVenda(ref);
          if (aposCadastro === 'encomenda') setEncomendaCliente(ref);
          alterou(`Cliente ${c.nome} cadastrada.`);
        }}
      />
    </AcoesContext.Provider>
  );
}

export function useAcoes() {
  const ctx = useContext(AcoesContext);
  if (!ctx) throw new Error('useAcoes fora do AcoesProvider');
  return ctx;
}
