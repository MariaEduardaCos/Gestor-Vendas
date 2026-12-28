import { formatarReais } from '../lib/api';
import { EspelhoPedido } from './EspelhoPedido';
import { FotoProduto } from './FotoProduto';
import { CatalogoSugestoes } from '../app/catalogo/CatalogoSugestoes';
import { useCompraMarcaModal } from './compra-marca/useCompraMarcaModal';
import { ResumoEspelhoColuna } from './compra-marca/ResumoEspelhoColuna';

interface CompraMarcaModalProps {
  isOpen: boolean;
  /** Quando informado, abre o modal em modo edição (PATCH /api/compras-marca/:id). */
  compraIdParaEditar?: string | null;
  sessionToken?: string;
  apiBaseUrl?: string;
  onClose: () => void;
  onCompraRegistrada: (compra: any) => void;
}

export function CompraMarcaModal({
  isOpen,
  compraIdParaEditar = null,
  sessionToken,
  apiBaseUrl = '/api',
  onClose,
  onCompraRegistrada
}: CompraMarcaModalProps) {
  const {
    modoEdicao,
    marcas,
    marcaAtual,
    marcaSelecionadaId,
    setMarcaSelecionadaId,
    numeroPedido,
    setNumeroPedido,
    observacoes,
    setObservacoes,
    pendencias,
    carregandoPendencias,
    setProdutosMarca,
    itensProntaEntrega,
    produtoBusca,
    setProdutoBusca,
    verCatalogo,
    setVerCatalogo,
    salvando,
    erro,
    compraSucesso,
    itensClientesSelecionados,
    linhasEspelho,
    totalItensPedido,
    resumoComercial,
    produtosFiltrados,
    togglePendencia,
    toggleTodasPendencias,
    handleAdicionarProntaEntrega,
    handleAlterarQtdProntaEntrega,
    handleConfirmarCompra
  } = useCompraMarcaModal({
    isOpen,
    compraIdParaEditar,
    sessionToken,
    apiBaseUrl,
    onClose,
    onCompraRegistrada
  });

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-sm animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="compra-marca-title"
    >
      <div className="bg-surface-raised border border-border-hairline rounded-xl w-full max-w-6xl max-h-[94vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Cabeçalho */}
        <div className="p-4 border-b border-border-hairline bg-surface-base flex items-center justify-between sticky top-0 z-10 gap-3">
          <div>
            <h2 id="compra-marca-title" className="text-title-lg font-bold text-ink-primary flex items-center gap-2">
              <span>{modoEdicao ? '✏️' : '🛒'}</span>
              <span>{modoEdicao ? `Editar Pedido · ${marcaAtual?.nome ?? 'Marca'}` : 'Fechar Pedido com a Marca'}</span>
            </h2>
            <p className="text-meta text-ink-secondary">
              Organiza encomendas, pronta-entrega, mínimo/margem e gera o espelho para digitar no portal da marca.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={salvando}
            className="min-h-touch-target min-w-touch-target flex items-center justify-center text-ink-secondary hover:text-ink-primary rounded-lg text-title-lg"
            aria-label="Fechar janela"
          >
            ✕
          </button>
        </div>

        {/* Corpo do Modal */}
        <div className="p-4 overflow-y-auto flex-1 flex flex-col gap-4">
          {erro && (
            <div className="p-3 bg-status-danger-bg border border-status-danger text-status-danger rounded-lg text-body-md font-medium">
              ⚠️ {erro}
            </div>
          )}

          {/* Tela de Sucesso com Espelho Final */}
          {compraSucesso ? (
            <div className="flex flex-col gap-4 animate-fade-in max-w-3xl mx-auto w-full">
              <div className="p-4 bg-status-available-bg border border-status-available text-status-available rounded-lg">
                <h3 className="text-title-md font-bold mb-1">
                  ✅ {modoEdicao ? 'Pedido Atualizado com Sucesso!' : 'Pedido Registrado com Sucesso!'}
                </h3>
                <p className="text-body-md">
                  Marca: <strong>{compraSucesso.marca_nome}</strong> · Total:{' '}
                  <strong>{compraSucesso.quantidade_total_itens}</strong> itens ({compraSucesso.quantidade_itens_clientes}{' '}
                  para clientes, {compraSucesso.quantidade_itens_pronta_entrega} pronta-entrega).
                </p>
                <p className="text-body-sm font-semibold mt-1">
                  Custo Estimado: {compraSucesso.custo_total_estimado_formatado}
                </p>
              </div>

              <div className="bg-surface-sunken p-4 rounded-lg border border-border-hairline">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-title-md font-bold text-ink-primary">
                    📋 Espelho Consolidado para Digitação
                  </h4>
                  <span className="text-meta bg-brand-primary text-ink-inverse font-bold px-2 py-1 rounded">
                    Site da Marca
                  </span>
                </div>

                <EspelhoPedido
                  linhas={compraSucesso.espelho_produtos ?? []}
                  nomeArquivo={`pedido-${String(compraSucesso.marca_nome ?? 'marca')
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, '-')}${compraSucesso.numero_pedido ? `-${compraSucesso.numero_pedido}` : ''}`}
                />
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-touch-target px-6 bg-brand-primary hover:bg-brand-hover text-ink-inverse font-bold text-label-strong rounded-lg shadow-md transition-colors"
                >
                  Concluir e Voltar
                </button>
              </div>
            </div>
          ) : (
            <>
              {!modoEdicao && (
                <div className="flex flex-col gap-2">
                  <label className="text-label-strong text-ink-primary font-semibold">Marca do pedido</label>
                  <div className="flex flex-wrap gap-2">
                    {marcas.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setMarcaSelecionadaId(m.id)}
                        className={`min-h-[44px] px-3 py-1.5 rounded-lg border text-label-strong font-bold transition-all text-left flex flex-col justify-center ${
                          marcaSelecionadaId === m.id
                            ? 'border-brand-primary bg-brand-subtle text-brand-primary shadow-sm'
                            : 'border-border-hairline bg-surface-raised text-ink-secondary hover:bg-surface-sunken'
                        }`}
                      >
                        <span>{m.nome}</span>
                        <span className="text-meta font-normal text-ink-muted">
                          {m.percentual_padrao !== null ? `Comissão ${m.percentual_padrao}%` : 'Sem comissão padrão'}
                          {m.pedido_minimo_centavos ? ` · Mín. ${formatarReais(m.pedido_minimo_centavos)}` : ''}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Workspace em 3 colunas no desktop (empilha no celular) */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
                {/* COLUNA 1: Pendências de Clientes */}
                <section className="flex flex-col gap-2.5 p-3 rounded-xl border border-border-hairline bg-surface-base">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-label-strong font-bold text-ink-primary">1. Encomendas de clientes</h3>
                      <p className="text-meta text-ink-muted">
                        {itensClientesSelecionados.length} de {pendencias.length} marcada(s)
                      </p>
                    </div>
                    {pendencias.length > 0 && (
                      <button
                        type="button"
                        onClick={() => toggleTodasPendencias(itensClientesSelecionados.length < pendencias.length)}
                        className="text-meta font-semibold text-brand-primary hover:underline px-2 py-1"
                      >
                        {itensClientesSelecionados.length < pendencias.length ? 'Marcar todas' : 'Desmarcar'}
                      </button>
                    )}
                  </div>

                  {carregandoPendencias ? (
                    <p className="text-meta text-ink-muted p-3 bg-surface-sunken rounded-lg">
                      Carregando encomendas pendentes...
                    </p>
                  ) : pendencias.length === 0 ? (
                    <p className="text-body-sm text-ink-muted p-3 bg-surface-sunken rounded-lg italic">
                      Nenhuma encomenda aguardando a marca para {marcaAtual?.nome || 'esta marca'}. Você pode montar um
                      pedido só de pronta-entrega na coluna ao lado.
                    </p>
                  ) : (
                    <div className="border border-border-hairline rounded-lg divide-y divide-border-hairline max-h-[420px] overflow-y-auto bg-surface-raised">
                      {pendencias.map((item, idx) => (
                        <label
                          key={item.item_conta_id}
                          className={`min-h-touch-target p-2.5 flex items-center justify-between gap-2 cursor-pointer hover:bg-surface-sunken transition-colors ${
                            item.selecionado ? 'bg-brand-subtle/30' : ''
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={item.selecionado}
                              onChange={() => togglePendencia(idx)}
                              className="w-5 h-5 shrink-0 accent-brand-primary cursor-pointer"
                            />
                            <FotoProduto url={item.imagem_url} tamanho="sm" />
                            <div className="min-w-0">
                              <p className="text-body-sm font-bold text-ink-primary truncate">
                                {item.produto_nome}
                                {item.variante && <span className="text-ink-muted font-normal"> ({item.variante})</span>}
                              </p>
                              <p className="text-meta text-ink-secondary">
                                Cód: {item.codigo_revista || item.codigo_barras || 'sem código'}
                              </p>
                              <p className="text-meta text-brand-primary font-semibold truncate">👤 {item.cliente_nome}</p>
                              {Boolean(item.quantidade_ja_pedida && item.quantidade_ja_pedida > 0) && (
                                <p className="text-meta text-ink-muted">
                                  {item.quantidade_ja_pedida} un já pedidas; entra só o restante.
                                </p>
                              )}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="text-label-strong font-bold text-ink-primary bg-surface-sunken px-2 py-0.5 rounded block">
                              {item.quantidade} un
                            </span>
                            {item.custo_unitario_centavos != null && (
                              <span className="text-meta text-ink-muted tabular-nums">
                                {formatarReais(item.custo_unitario_centavos * item.quantidade)}
                              </span>
                            )}
                          </div>
                        </label>
                      ))}
                    </div>
                  )}
                </section>

                {/* COLUNA 2: Pronta-Entrega & Catálogo */}
                <section className="flex flex-col gap-2.5 p-3 rounded-xl border border-border-hairline bg-surface-base">
                  <div>
                    <h3 className="text-label-strong font-bold text-ink-primary">2. Pronta-entrega & catálogo</h3>
                    <p className="text-meta text-ink-muted">Complete o pedido ou atinja o mínimo da marca.</p>
                  </div>

                  <input
                    type="text"
                    placeholder="Buscar produto por nome ou código..."
                    value={produtoBusca}
                    onChange={(e) => setProdutoBusca(e.target.value)}
                    className="min-h-[42px] px-3 border border-border-hairline rounded-lg text-body-sm bg-surface-raised focus:outline-brand-primary"
                  />

                  {produtoBusca.trim() && (
                    <div className="border border-border-hairline rounded-lg divide-y divide-border-hairline max-h-44 overflow-y-auto bg-surface-raised shadow-sm">
                      {produtosFiltrados.length === 0 ? (
                        <p className="p-2.5 text-meta text-ink-muted">Nenhum produto encontrado nesta marca.</p>
                      ) : (
                        produtosFiltrados.map((prod) => (
                          <div
                            key={prod.id}
                            className="p-2 flex items-center justify-between gap-2 hover:bg-surface-sunken"
                          >
                            <div className="min-w-0">
                              <p className="text-body-sm font-medium text-ink-primary truncate">{prod.nome}</p>
                              <p className="text-meta text-ink-muted">
                                {prod.custo_centavos != null ? `Custo ${formatarReais(prod.custo_centavos)}` : 'Sem custo'} ·
                                Venda {formatarReais(prod.preco_venda_centavos)}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleAdicionarProntaEntrega(prod)}
                              className="min-h-[36px] px-2.5 bg-brand-primary text-ink-inverse text-meta font-bold rounded-md hover:bg-brand-hover shrink-0"
                            >
                              + Adicionar
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {verCatalogo ? (
                    <div className="border border-border-hairline rounded-lg p-2 bg-surface-raised">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-meta font-semibold text-ink-secondary">Catálogo · toque para adicionar</span>
                        <button
                          type="button"
                          onClick={() => setVerCatalogo(false)}
                          className="min-h-[32px] px-2 text-meta font-semibold text-ink-secondary"
                        >
                          Fechar
                        </button>
                      </div>
                      <CatalogoSugestoes
                        marcaId={marcaSelecionadaId}
                        classeLista="max-h-52"
                        onEscolher={(prod) => {
                          setProdutosMarca((atuais) => (atuais.some((p) => p.id === prod.id) ? atuais : [...atuais, prod]));
                          handleAdicionarProntaEntrega(prod);
                        }}
                      />
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setVerCatalogo(true)}
                      disabled={!marcaSelecionadaId}
                      className="min-h-[42px] rounded-md border border-dashed border-brand-primary text-brand-primary text-meta font-semibold hover:bg-brand-subtle disabled:opacity-50"
                    >
                      Escolher no catálogo da campanha
                    </button>
                  )}

                  {itensProntaEntrega.length > 0 && (
                    <div className="bg-surface-sunken p-2 rounded-lg border border-border-hairline flex flex-col gap-1.5 max-h-60 overflow-y-auto">
                      <span className="text-meta font-semibold text-ink-secondary">
                        Selecionados para pronta-entrega ({itensProntaEntrega.reduce((s, i) => s + i.quantidade, 0)} un)
                      </span>
                      {itensProntaEntrega.map((pe) => (
                        <div
                          key={pe.produto.id}
                          className="flex items-center justify-between gap-2 bg-surface-raised p-2 rounded border border-border-hairline text-body-sm"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <FotoProduto url={pe.produto.imagem_url} tamanho="sm" />
                            <div className="min-w-0">
                              <p className="font-bold text-ink-primary truncate">{pe.produto.nome}</p>
                              <p className="text-meta text-ink-secondary">
                                Cód: {pe.produto.codigo_revista || pe.produto.codigo_barras || 'sem código'}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleAlterarQtdProntaEntrega(pe.produto.id, -1)}
                              className="w-8 h-8 rounded bg-surface-sunken text-ink-primary font-bold flex items-center justify-center hover:bg-border-hairline"
                            >
                              -
                            </button>
                            <span className="font-extrabold text-body-sm px-1 tabular-nums">{pe.quantidade}</span>
                            <button
                              type="button"
                              onClick={() => handleAlterarQtdProntaEntrega(pe.produto.id, 1)}
                              className="w-8 h-8 rounded bg-surface-sunken text-ink-primary font-bold flex items-center justify-center hover:bg-border-hairline"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* COLUNA 3: Resumo Comercial & Espelho ao Vivo */}
                <ResumoEspelhoColuna
                  totalItensPedido={totalItensPedido}
                  resumoComercial={resumoComercial}
                  linhasEspelho={linhasEspelho}
                  numeroPedido={numeroPedido}
                  observacoes={observacoes}
                  onChangeNumeroPedido={setNumeroPedido}
                  onChangeObservacoes={setObservacoes}
                />
              </div>
            </>
          )}
        </div>

        {/* Rodapé com Ações */}
        {!compraSucesso && (
          <div className="p-4 border-t border-border-hairline bg-surface-base flex items-center justify-between sticky bottom-0 z-10 gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={salvando}
              className="min-h-touch-target px-4 border border-border-hairline text-ink-secondary font-semibold text-label-strong rounded-lg hover:bg-surface-sunken transition-colors"
            >
              Cancelar
            </button>

            <button
              type="button"
              onClick={handleConfirmarCompra}
              disabled={salvando || totalItensPedido === 0}
              className={`min-h-touch-target px-6 rounded-lg font-bold text-label-strong text-ink-inverse shadow-md transition-all flex items-center gap-2 ${
                salvando || totalItensPedido === 0
                  ? 'bg-ink-muted cursor-not-allowed opacity-60'
                  : 'bg-brand-primary hover:bg-brand-hover'
              }`}
            >
              {salvando ? (
                <>
                  <span className="w-4 h-4 border-2 border-ink-inverse border-t-transparent rounded-full animate-spin" />
                  {modoEdicao ? 'Salvando alterações...' : 'Salvando pedido...'}
                </>
              ) : (
                <>
                  <span>{modoEdicao ? '💾' : '🛒'}</span>
                  {modoEdicao
                    ? `Salvar Alterações (${totalItensPedido} un)`
                    : `Confirmar Pedido à Marca (${totalItensPedido} un)`}
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
