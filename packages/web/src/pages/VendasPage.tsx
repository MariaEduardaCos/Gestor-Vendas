import { useState } from 'react';
import { PackageCheck } from 'lucide-react';
import { apiFetch, useApiGet, formatarReais, formatarData } from '../lib/api';
import { useAcoes } from '../app/AcoesContext';
import { useSessao } from '../app/SessaoContext';
import { Botao, CabecalhoPagina, Cartao, EstadoCarregamento, Filtros, Situacao, Tabela } from '../layout/ui';
import { Button } from '../components/ui/button';
import { ConfirmDialog } from '../components/ui/confirm-dialog';
import { resumoItens, type ContaListagem } from '../types/gestao';
import { BotaoMensagem } from '../app/mensagens/BotaoMensagem';
import { valoresCobrancaConta, valoresItens } from '../app/mensagens/modelos';

type Filtro = 'entregar' | 'todas';

export function VendasPage() {
  const acoes = useAcoes();
  const { token, notificarAlteracao } = useSessao();
  const [filtro, setFiltro] = useState<Filtro>('entregar');
  const { dados, carregando, erro, recarregar } = useApiGet<ContaListagem[]>('/vendas');
  const [contaParaEntregar, setContaParaEntregar] = useState<ContaListagem | null>(null);
  const [entregando, setEntregando] = useState(false);

  const lista = (dados ?? []).filter((c) =>
    filtro === 'todas' ? true : c.itens.some((i) => i.status_entrega === 'RESERVADO_PRESENTE')
  );

  const confirmarEntrega = async () => {
    if (!contaParaEntregar) return;
    setEntregando(true);
    try {
      await apiFetch(`/contas/${contaParaEntregar.id}/entregar-tudo`, token, { method: 'POST' });
      notificarAlteracao();
      acoes.avisar(`Entrega confirmada para ${contaParaEntregar.cliente.nome}.`);
      setContaParaEntregar(null);
    } catch (e) {
      acoes.avisar(e instanceof Error ? e.message : 'Não foi possível confirmar a entrega.');
    } finally {
      setEntregando(false);
    }
  };

  return (
    <>
      <CabecalhoPagina
        titulo="Vendas e entregas"
        descricao="Vendas de pronta-entrega e encomendas. Confirme a entrega direto na lista ou abra a ficha da cliente."
        acoes={<Botao onClick={() => acoes.novaVenda()}>+ Nova venda</Botao>}
      />
      <div className="mb-4">
        <Filtros<Filtro>
          valor={filtro}
          onChange={setFiltro}
          opcoes={[
            { valor: 'entregar', rotulo: 'Para entregar' },
            { valor: 'todas', rotulo: 'Todas as vendas' }
          ]}
        />
      </div>
      <Cartao>
        <EstadoCarregamento
          aoTentarNovamente={recarregar}
          carregando={carregando}
          erro={erro}
          vazio={lista.length === 0}
          mensagemVazio={filtro === 'entregar' ? 'Nada separado aguardando entrega.' : 'Nenhuma venda registrada.'}
        >
          <Tabela
            linhas={lista}
            chave={(c) => c.id}
            onLinha={(c) => acoes.abrirFicha(c.cliente_id)}
            colunas={[
              { titulo: 'Cliente', render: (c) => c.cliente.nome },
              { titulo: 'Produtos', render: (c) => <span className="text-ink-secondary">{resumoItens(c.itens)}</span> },
              { titulo: 'Data', render: (c) => formatarData(c.criado_em), soComputador: true },
              { titulo: 'Tipo', render: (c) => (c.encomenda_id ? 'Encomenda' : 'Pronta-entrega'), soComputador: true },
              { titulo: 'Total', alinhar: 'direita', render: (c) => formatarReais(c.valor_total) },
              { titulo: 'Entrega', render: (c) => <Situacao codigo={c.status_entrega} /> },
              {
                titulo: 'Mensagem',
                render: (c) => {
                  const separados = c.itens.filter((i) => i.status_entrega === 'RESERVADO_PRESENTE');
                  return (
                    <BotaoMensagem
                      cliente={c.cliente}
                      valores={{
                        ...valoresCobrancaConta(c.cobranca),
                        itens: valoresItens(separados.length ? separados : c.itens),
                        valor: formatarReais(c.valor_total)
                      }}
                      categoriaSugerida={separados.length ? 'ENCOMENDA_PRONTA' : 'GERAL'}
                      rotulo={separados.length ? 'Avisar que chegou' : 'Mensagem'}
                      variante="compacto"
                    />
                  );
                }
              },
              {
                titulo: 'Ação',
                alinhar: 'direita',
                render: (c) =>
                  c.itens.some((i) => i.status_entrega === 'RESERVADO_PRESENTE') ? (
                    <Button
                      size="sm"
                      variant="success"
                      onClick={(e) => {
                        e.stopPropagation();
                        setContaParaEntregar(c);
                      }}
                    >
                      <PackageCheck className="h-4 w-4" />
                      Entregar
                    </Button>
                  ) : null
              }
            ]}
          />
        </EstadoCarregamento>
      </Cartao>

      <ConfirmDialog
        open={!!contaParaEntregar}
        titulo={`Confirmar entrega para ${contaParaEntregar?.cliente.nome ?? ''}?`}
        descricao="Todos os itens separados desta compra serão marcados como entregues e baixados do estoque físico."
        rotuloConfirmar="Sim, confirmar entrega"
        carregando={entregando}
        onConfirmar={() => void confirmarEntrega()}
        onCancelar={() => setContaParaEntregar(null)}
      />
    </>
  );
}
