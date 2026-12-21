import { useState } from 'react';
import { useApiGet, formatarReais, formatarData } from '../lib/api';
import { useAcoes } from '../app/AcoesContext';
import { Botao, CabecalhoPagina, Cartao, EstadoCarregamento, Filtros, Situacao, Tabela } from '../layout/ui';
import { resumoItens, type EncomendaListagem } from '../types/gestao';
import { BotaoMensagem } from '../app/mensagens/BotaoMensagem';
import { valoresItens } from '../app/mensagens/modelos';

type Filtro = 'abertas' | 'aguardando' | 'separadas' | 'todas';

// A situação é a gravada no servidor (avança com o fluxo: aguardando →
// pedido feito → chegou em parte → pronto p/ entregar → entregue).
function situacaoEncomenda(e: EncomendaListagem): string {
  return e.status || 'AGUARDANDO_FABRICA';
}

export function EncomendasPage() {
  const acoes = useAcoes();
  const [filtro, setFiltro] = useState<Filtro>('abertas');
  const { dados, carregando, erro , recarregar } = useApiGet<EncomendaListagem[]>('/encomendas');

  const lista = (dados ?? []).filter((e) => {
    const s = situacaoEncomenda(e);
    if (filtro === 'aguardando') return s === 'AGUARDANDO_FABRICA' || s === 'PEDIDO_FEITO';
    if (filtro === 'separadas') return s === 'RECEBIDO' || s === 'PARCIALMENTE_RECEBIDO';
    if (filtro === 'abertas') return s !== 'ENTREGUE' && s !== 'CANCELADO';
    return true;
  });

  return (
    <>
      <CabecalhoPagina
        titulo="Encomendas"
        descricao="Pedidos das clientes, do anotado até a entrega."
        acoes={
          <>
            <Botao variante="secundario" onClick={acoes.novoPedidoMarca}>Fechar pedido com a marca</Botao>
            <Botao onClick={() => acoes.novaEncomenda()}>+ Anotar encomenda</Botao>
          </>
        }
      />
      <div className="mb-4">
        <Filtros<Filtro>
          valor={filtro}
          onChange={setFiltro}
          opcoes={[
            { valor: 'abertas', rotulo: 'Em andamento' },
            { valor: 'aguardando', rotulo: 'Aguardando a marca' },
            { valor: 'separadas', rotulo: 'Prontas p/ entregar' },
            { valor: 'todas', rotulo: 'Todas' }
          ]}
        />
      </div>
      <Cartao>
        <EstadoCarregamento aoTentarNovamente={recarregar} carregando={carregando} erro={erro} vazio={lista.length === 0} mensagemVazio="Nenhuma encomenda nesta situação.">
          <Tabela
            linhas={lista}
            chave={(e) => e.id}
            onLinha={(e) => acoes.abrirFicha(e.cliente_id)}
            colunas={[
              { titulo: 'Cliente', render: (e) => e.cliente_nome },
              { titulo: 'Produtos', render: (e) => <span className="text-ink-secondary">{resumoItens(e.itens)}</span> },
              { titulo: 'Anotada em', render: (e) => formatarData(e.criado_em), soComputador: true },
              { titulo: 'Valor', alinhar: 'direita', render: (e) => formatarReais(e.valor_total_centavos) },
              { titulo: 'Situação', render: (e) => <Situacao codigo={situacaoEncomenda(e)} /> },
              {
                titulo: 'Mensagem',
                render: (e) => {
                  const situacao = situacaoEncomenda(e);
                  return (
                    <BotaoMensagem
                      cliente={{ nome: e.cliente_nome, telefone: e.cliente_telefone }}
                      valores={{
                        itens: valoresItens(e.itens),
                        valor: formatarReais(e.valor_total_centavos),
                        saldo: e.conta ? formatarReais(Math.max(0, e.conta.valor_total - e.conta.total_pago)) : ''
                      }}
                      categoriaSugerida={
                        situacao === 'DISPONIVEL_RETIRADA' || situacao === 'PARCIALMENTE_ENTREGUE'
                          ? 'ENCOMENDA_PRONTA'
                          : situacao === 'AGUARDANDO_FABRICA'
                            ? 'CONFIRMACAO_ENCOMENDA'
                            : 'GERAL'
                      }
                      rotulo={situacao === 'DISPONIVEL_RETIRADA' ? 'Avisar que chegou' : 'Mensagem'}
                      variante="compacto"
                    />
                  );
                }
              }
            ]}
          />
        </EstadoCarregamento>
      </Cartao>
    </>
  );
}
