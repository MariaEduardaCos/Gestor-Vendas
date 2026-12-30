import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { SessaoProvider, useSessao } from './app/SessaoContext';
import { AcoesProvider } from './app/AcoesContext';
import { AppShell } from './layout/AppShell';
import { LeitorRemotoMobileView } from './components/LeitorRemotoMobileView';
import { HojePage } from './pages/HojePage';
import { ClientesPage } from './pages/ClientesPage';
import { ClienteFichaPage } from './pages/cliente/ClienteFichaPage';
import { EncomendasPage } from './pages/EncomendasPage';
import { ContasPage } from './pages/ContasPage';
import { PedidosPage } from './pages/PedidosPage';
import { ConferenciaCaixaPage } from './pages/pedidos/ConferenciaCaixaPage';
import { ImportarDocumentoPage } from './pages/pedidos/ImportarDocumentoPage';
import { EstoquePage } from './pages/EstoquePage';
import { VendasPage } from './pages/VendasPage';
import { FinanceiroPage } from './pages/FinanceiroPage';
import { LeitorPage } from './pages/LeitorPage';
import { ConfiguracoesPage } from './pages/ConfiguracoesPage';
import { ModelosMensagemPage } from './pages/ModelosMensagemPage';
import { MarcasPage } from './pages/marcas/MarcasPage';
import { EntrarPage } from './pages/EntrarPage';

function tokenLeitorRemoto(): string | null {
  const params = new URLSearchParams(window.location.search);
  return params.get('leitor_token') || params.get('t');
}

export function App() {
  // Celular aberto pelo QR Code de pareamento: tela leve de leitor, sem login.
  const leitorToken = tokenLeitorRemoto();
  if (leitorToken) {
    return <LeitorRemotoMobileView token={leitorToken} onSair={() => (window.location.href = window.location.pathname)} />;
  }

  return (
    <SessaoProvider>
      <PortaoSessao />
    </SessaoProvider>
  );
}

/** Sem sessão válida, mostra a tela de entrada; com sessão, o painel. */
function PortaoSessao() {
  const { estado } = useSessao();
  if (estado === 'verificando') {
    return <div className="min-h-screen bg-surface-base flex items-center justify-center text-ink-secondary">Carregando…</div>;
  }
  if (estado === 'anonima') return <EntrarPage />;

  return (
    <BrowserRouter>
      <AcoesProvider>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<HojePage />} />
            <Route path="clientes" element={<ClientesPage />} />
            <Route path="clientes/:id" element={<ClienteFichaPage />} />
            <Route path="encomendas" element={<EncomendasPage />} />
            <Route path="contas" element={<ContasPage />} />
            <Route path="pedidos" element={<PedidosPage />} />
            <Route path="pedidos/importar-documento" element={<ImportarDocumentoPage />} />
            {/* Rotas antigas (issue #40): tudo cai na tela única de importação. */}
            <Route path="pedidos/importar-nfe" element={<Navigate to="/pedidos/importar-documento" replace />} />
            <Route path="pedidos/importar-extrato" element={<Navigate to="/pedidos/importar-documento" replace />} />
            <Route path="pedidos/conferencia" element={<ConferenciaCaixaPage />} />
            <Route path="pedidos/:id/conferencia" element={<ConferenciaCaixaPage />} />
            <Route path="estoque" element={<EstoquePage />} />
            <Route path="marcas" element={<MarcasPage />} />
            <Route path="vendas" element={<VendasPage />} />
            <Route path="financeiro" element={<FinanceiroPage />} />
            <Route path="leitor" element={<LeitorPage />} />
            <Route path="configuracoes" element={<ConfiguracoesPage />} />
            <Route path="modelos-mensagem" element={<ModelosMensagemPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </AcoesProvider>
    </BrowserRouter>
  );
}

export default App;
