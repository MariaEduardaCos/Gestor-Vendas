import { useState } from 'react';
import { useApiGet } from '../lib/api';
import { useSessao } from '../app/SessaoContext';
import { Botao, CabecalhoPagina, Cartao, EstadoCarregamento, Filtros } from '../layout/ui';
import { ProdutosView } from '../components/ProdutosView';
import { FotoProduto } from '../components/FotoProduto';
import { NovoProdutoModal } from '../components/NovoProdutoModal';
import { ProdutoModal } from '../components/ProdutoModal';
import { AdicionarEstoqueModal, type ProdutoParaEstoque } from '../components/AdicionarEstoqueModal';
import { EstoqueInicialModal } from '../components/EstoqueInicialModal';
import { MarcasModal } from '../components/MarcasModal';
import type { EstoqueLinha } from '../types/gestao';
import { filtrarEstoque, temMovimentoAtual } from './estoque/filtros';

type Aba = 'quantidades' | 'catalogo';

function Contador({ valor, rotulo, cor }: { valor: number; rotulo: string; cor: string }) {
  return (
    <div className="flex flex-col items-center min-w-[64px]">
      <span className={`text-title-md tabular-nums font-bold ${valor === 0 ? 'text-ink-muted' : cor}`}>{valor}</span>
      <span className="text-[11px] leading-tight text-ink-secondary text-center">{rotulo}</span>
    </div>
  );
}

function paraProduto(e: EstoqueLinha): ProdutoParaEstoque {
  return {
    id: e.produto_id,
    nome: e.produto_nome,
    variante: e.produto_variante,
    imagem_url: e.produto_imagem_url,
    marca_nome: e.marca_nome,
    custo_centavos: e.produto_custo_centavos,
    preco_venda_centavos: e.produto_preco_venda_centavos,
    marca_percentual_padrao: e.marca_percentual_padrao,
    proveniencia_custo: e.produto_proveniencia_custo
  };
}

export function EstoquePage() {
  const { token, versaoDados, notificarAlteracao } = useSessao();
  const [aba, setAba] = useState<Aba>('quantidades');
  const [busca, setBusca] = useState('');
  const [mostrarZerados, setMostrarZerados] = useState(false);
  const { dados, carregando, erro , recarregar } = useApiGet<EstoqueLinha[]>('/estoque');

  const [escolhendoProduto, setEscolhendoProduto] = useState(false);
  const [cadastroManual, setCadastroManual] = useState(false);
  const [codigoManual, setCodigoManual] = useState('');
  const [paraAdicionar, setParaAdicionar] = useState<ProdutoParaEstoque | null>(null);
  const [paraCorrigir, setParaCorrigir] = useState<EstoqueLinha | null>(null);
  const [gerenciandoMarcas, setGerenciandoMarcas] = useState(false);

  const termo = busca.trim().toLowerCase();
  // Issue #22: zerado é histórico; fora da lista padrão, acessível pelo filtro.
  const { lista, totalZerados } = filtrarEstoque(dados ?? [], busca, mostrarZerados);
  const presentesDe = (produtoId: string) => dados?.find((e) => e.produto_id === produtoId)?.presentes ?? 0;

  return (
    <>
      <CabecalhoPagina
        titulo="Estoque e produtos"
        descricao="Quanto você tem em casa, quanto já é de clientes e o que está para chegar."
        acoes={
          <>
            <Botao variante="secundario" onClick={() => setGerenciandoMarcas(true)}>
              Gerenciar marcas
            </Botao>
            <Botao onClick={() => setEscolhendoProduto(true)}>+ Adicionar ao estoque</Botao>
          </>
        }
      />
      <div className="mb-4">
        <Filtros<Aba>
          valor={aba}
          onChange={setAba}
          opcoes={[
            { valor: 'quantidades', rotulo: 'O que tenho' },
            { valor: 'catalogo', rotulo: 'Catálogo, preços e marcas' }
          ]}
        />
      </div>

      {aba === 'catalogo' ? (
        <ProdutosView sessionToken={token ?? undefined} refreshTrigger={versaoDados} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 mb-4">
            <input
              type="search"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar por nome, marca ou código"
              className="w-full md:max-w-md min-h-touch-target px-3 rounded-md border border-border-strong bg-surface-raised text-body-md"
            />
            {totalZerados > 0 && (
              <label className="inline-flex items-center gap-2 text-body-md text-ink-secondary cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={mostrarZerados}
                  onChange={(e) => setMostrarZerados(e.target.checked)}
                  className="w-4 h-4 accent-brand-primary"
                />
                Mostrar zerados ({totalZerados})
              </label>
            )}
          </div>
          <Cartao className="overflow-hidden">
            <EstadoCarregamento aoTentarNovamente={recarregar}
              carregando={carregando}
              erro={erro}
              vazio={lista.length === 0}
              mensagemVazio={
                termo
                  ? 'Nenhum produto com esse nome no seu estoque atual. Se ele já acabou, marque "Mostrar zerados" para ver o histórico.'
                  : totalZerados > 0 && !mostrarZerados
                    ? `Nenhum produto em casa ou a chegar. Há ${totalZerados} produto(s) zerado(s) no histórico: marque "Mostrar zerados" para vê-los.`
                    : 'Seu estoque está vazio. Toque em "+ Adicionar ao estoque" e escolha o produto no catálogo da sua marca.'
              }
            >
              <ul className="divide-y divide-border-hairline">
                {lista.map((e) => (
                  <li key={e.id} className="p-3 md:p-4 flex flex-col xl:flex-row xl:items-center gap-3">
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      <FotoProduto url={e.produto_imagem_url} nome={e.produto_nome} />
                      <div className="min-w-0">
                        <p className="font-semibold text-ink-primary truncate">
                          {e.produto_nome}
                          {e.produto_variante && <span className="font-normal text-ink-secondary"> — {e.produto_variante}</span>}
                        </p>
                        <p className="text-meta text-ink-muted truncate">
                          {[e.marca_nome, e.produto_codigo_revista && `cód. ${e.produto_codigo_revista}`].filter(Boolean).join(' · ') || '—'}
                          {!temMovimentoAtual(e) && (
                            <span className="ml-2 px-1.5 py-0.5 rounded bg-surface-sunken border border-border-hairline font-semibold">
                              sem estoque
                            </span>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between xl:justify-end gap-1 md:gap-3">
                      <Contador valor={e.presentes} rotulo="em casa" cor="text-ink-primary" />
                      <Contador valor={e.reservados} rotulo="de clientes" cor="text-status-reserved" />
                      <Contador valor={e.pronta_entrega} rotulo="livres" cor="text-status-available" />
                      <Contador valor={e.aguardando_fabrica} rotulo="a chegar" cor="text-status-waiting" />
                    </div>

                    <div className="flex flex-wrap gap-2 xl:w-auto shrink-0">
                      <button
                        type="button"
                        onClick={() => setParaAdicionar(paraProduto(e))}
                        className="flex-1 sm:flex-none min-h-touch-target px-3 rounded-md bg-brand-primary hover:bg-brand-hover text-ink-inverse text-label-strong whitespace-nowrap"
                        aria-label={`Adicionar unidades de ${e.produto_nome}`}
                      >
                        + Unidades
                      </button>
                      <button
                        type="button"
                        onClick={() => setParaCorrigir(e)}
                        className="flex-1 sm:flex-none min-h-touch-target px-3 rounded-md border border-border-strong bg-surface-raised hover:bg-surface-sunken text-ink-primary text-label-strong whitespace-nowrap"
                      >
                        Corrigir
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </EstadoCarregamento>
          </Cartao>
        </>
      )}

      <NovoProdutoModal
        isOpen={escolhendoProduto}
        onClose={() => setEscolhendoProduto(false)}
        onEscolhido={(produto) => {
          setEscolhendoProduto(false);
          setParaAdicionar({
            id: produto.id,
            nome: produto.nome,
            variante: produto.variante,
            imagem_url: produto.imagem_url,
            marca_nome: produto.marca_nome,
            custo_centavos: produto.custo_centavos,
            preco_venda_centavos: produto.preco_venda_centavos,
            marca_percentual_padrao: produto.marca_percentual_padrao,
            proveniencia_custo: produto.proveniencia_custo
          });
        }}
        onCriarManual={(termo) => {
          setEscolhendoProduto(false);
          setCodigoManual(termo);
          setCadastroManual(true);
        }}
      />

      <ProdutoModal
        isOpen={cadastroManual}
        produtoParaEditar={null}
        codigoPrePreenchido={codigoManual || undefined}
        onClose={() => setCadastroManual(false)}
        sessionToken={token ?? undefined}
        onProdutoSalvo={(produto) => {
          setCadastroManual(false);
          notificarAlteracao();
          if (produto) {
            setParaAdicionar({
              id: produto.id,
              nome: produto.nome,
              variante: produto.variante,
              imagem_url: produto.imagem_url,
              marca_nome: produto.marca_nome,
              custo_centavos: produto.custo_centavos,
              preco_venda_centavos: produto.preco_venda_centavos,
              marca_percentual_padrao: produto.marca_percentual_padrao,
              proveniencia_custo: produto.proveniencia_custo
            });
          }
        }}
      />

      <AdicionarEstoqueModal
        isOpen={paraAdicionar !== null}
        produto={paraAdicionar}
        presentesAtuais={paraAdicionar ? presentesDe(paraAdicionar.id) : 0}
        sessionToken={token ?? undefined}
        onClose={() => setParaAdicionar(null)}
        onAdicionado={notificarAlteracao}
      />

      <MarcasModal
        isOpen={gerenciandoMarcas}
        onClose={() => setGerenciandoMarcas(false)}
        sessionToken={token ?? undefined}
        onMarcasAtualizadas={notificarAlteracao}
      />

      <EstoqueInicialModal
        isOpen={paraCorrigir !== null}
        produto={paraCorrigir ? { id: paraCorrigir.produto_id, nome: paraCorrigir.produto_nome, variante: paraCorrigir.produto_variante } : null}
        estoqueAtual={paraCorrigir}
        onClose={() => setParaCorrigir(null)}
        onEstoqueAtualizado={notificarAlteracao}
        sessionToken={token ?? undefined}
      />
    </>
  );
}
