import { useState, useEffect, useRef } from 'react';
import { calcularResumoComercialPedido } from '@consultorasync/core';
import type { MarcaDTO, ProdutoDTO } from '../types/produto';
import { formatarReais } from '../lib/api';
import { EspelhoPedido, type LinhaEspelho } from './EspelhoPedido';
import { FotoProduto } from './FotoProduto';
import { CatalogoSugestoes } from '../app/catalogo/CatalogoSugestoes';

interface CompraMarcaModalProps {
  isOpen: boolean;
  /** Quando informado, abre o modal em modo edição (PATCH /api/compras-marca/:id). */
  compraIdParaEditar?: string | null;
  sessionToken?: string;
  apiBaseUrl?: string;
  onClose: () => void;
  onCompraRegistrada: (compra: any) => void;
}

interface ItemPendencia {
  item_conta_id: string;
  encomenda_id: string | null;
  cliente_id: string;
  cliente_nome: string;
  produto_id: string;
  produto_nome: string;
  variante: string | null;
  codigo_revista?: string | null;
  codigo_barras?: string | null;
  imagem_url?: string | null;
  marca_id: string;
  quantidade: number;
  quantidade_ja_pedida?: number;
  preco_venda_centavos?: number | null;
  custo_unitario_centavos: number | null;
  selecionado: boolean;
}

interface ItemProntaEntrega {
  produto: ProdutoDTO;
  quantidade: number;
}

export function CompraMarcaModal({
  isOpen,
  compraIdParaEditar = null,
  sessionToken,
  apiBaseUrl = '/api',
  onClose,
  onCompraRegistrada
}: CompraMarcaModalProps) {
  const modoEdicao = Boolean(compraIdParaEditar);
  const [marcas, setMarcas] = useState<MarcaDTO[]>([]);
  const [marcaSelecionadaId, setMarcaSelecionadaId] = useState<string>('');
  const [numeroPedido, setNumeroPedido] = useState('');
  const [observacoes, setObservacoes] = useState('');

  // Pendências de fábrica desta marca
  const [pendencias, setPendencias] = useState<ItemPendencia[]>([]);
  const [carregandoPendencias, setCarregandoPendencias] = useState(false);

  // Itens adicionais para pronta-entrega
  const [produtosMarca, setProdutosMarca] = useState<ProdutoDTO[]>([]);
  const [itensProntaEntrega, setItensProntaEntrega] = useState<ItemProntaEntrega[]>([]);
  const [produtoBusca, setProdutoBusca] = useState('');
  /** Mostrar o catálogo da campanha da marca (produtos que ela ainda não tem). */
  const [verCatalogo, setVerCatalogo] = useState(false);

  // Estados de envio e resultado
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [compraSucesso, setCompraSucesso] = useState<any | null>(null);
  // Chave de idempotência desta abertura do modal (modo criação)
  const chaveIdempotenciaRef = useRef<string>('');

  // Fechar com ESC
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen && !salvando) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, salvando, onClose]);

  // Carregar dados ao abrir
  useEffect(() => {
    if (!isOpen) return;
    chaveIdempotenciaRef.current =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `compra-${Date.now()}-${Math.random().toString(36).substring(2, 10)}`;
    setCompraSucesso(null);
    setErro(null);
    setNumeroPedido('');
    setObservacoes('');
    setPendencias([]);
    setItensProntaEntrega([]);
    setProdutoBusca('');
    setVerCatalogo(false);

    if (compraIdParaEditar) {
      void carregarPedidoParaEdicao(compraIdParaEditar);
    } else {
      void carregarMarcas();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, compraIdParaEditar]);

  // Ao trocar de marca no modo criação, recarregar pendências e produtos
  useEffect(() => {
    if (!isOpen || modoEdicao) return;
    setVerCatalogo(false);
    if (marcaSelecionadaId) {
      void carregarPendenciasEMarcaProdutos(marcaSelecionadaId);
    } else {
      setPendencias([]);
      setProdutosMarca([]);
      setItensProntaEntrega([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marcaSelecionadaId, isOpen, modoEdicao]);

  const buildHeaders = () => {
    const headers: Record<string, string> = {};
    if (sessionToken) headers['authorization'] = `Bearer ${sessionToken}`;
    return headers;
  };

  const carregarMarcas = async () => {
    try {
      const res = await fetch(`${apiBaseUrl}/marcas`, { headers: buildHeaders() });
      if (res.ok) {
        const data: MarcaDTO[] = await res.json();
        setMarcas(data);
        if (data.length > 0 && !marcaSelecionadaId) {
          setMarcaSelecionadaId(data[0].id);
        }
      }
    } catch (e) {
      console.error('Erro ao buscar marcas:', e);
    }
  };

  const carregarPendenciasEMarcaProdutos = async (marcaId: string) => {
    setCarregandoPendencias(true);
    setErro(null);
    try {
      const headers = buildHeaders();
      const [resPend, resProd] = await Promise.all([
        fetch(`${apiBaseUrl}/compras-marca/pendencias?marca_id=${marcaId}`, { headers }),
        fetch(`${apiBaseUrl}/produtos?marca_id=${marcaId}`, { headers })
      ]);

      if (resPend.ok) {
        const dataPend = await resPend.json();
        setPendencias(
          dataPend.pendencias.map((p: any) => ({
            ...p,
            selecionado: true
          }))
        );
      }

      if (resProd.ok) {
        const dataProd = await resProd.json();
        setProdutosMarca(dataProd);
      }
    } catch (e) {
      console.error('Erro ao carregar dados da marca:', e);
      setErro('Erro ao carregar itens da marca selecionada.');
    } finally {
      setCarregandoPendencias(false);
    }
  };

  const carregarPedidoParaEdicao = async (compraId: string) => {
    setCarregandoPendencias(true);
    setErro(null);
    try {
      const headers = buildHeaders();
      const [resMarcas, resCompra] = await Promise.all([
        fetch(`${apiBaseUrl}/marcas`, { headers }),
        fetch(`${apiBaseUrl}/compras-marca/${compraId}`, { headers })
      ]);

      if (resMarcas.ok) {
        const dataMarcas: MarcaDTO[] = await resMarcas.json();
        setMarcas(dataMarcas);
      }

      if (!resCompra.ok) {
        const prob = await resCompra.json().catch(() => null);
        throw new Error(prob?.detail || 'Não foi possível carregar o pedido para edição.');
      }

      const compra = await resCompra.json();
      setMarcaSelecionadaId(compra.marca_id);
      setNumeroPedido(compra.numero_pedido ?? '');
      setObservacoes(compra.observacoes ?? '');

      const [resPend, resProd] = await Promise.all([
        fetch(`${apiBaseUrl}/compras-marca/pendencias?marca_id=${compra.marca_id}`, { headers }),
        fetch(`${apiBaseUrl}/produtos?marca_id=${compra.marca_id}`, { headers })
      ]);

      const listaProd: ProdutoDTO[] = resProd.ok ? await resProd.json() : [];
      setProdutosMarca(listaProd);
      const prodPorId = new Map(listaProd.map((p) => [p.id, p]));

      const mapaPendencias = new Map<string, ItemPendencia>();

      // 1. Itens de cliente já pertencentes a este pedido (vêm selecionados)
      for (const it of compra.itens ?? []) {
        if (it.destinacao === 'CLIENTE' && it.item_conta_id) {
          const existente = mapaPendencias.get(it.item_conta_id);
          if (existente) {
            existente.quantidade += it.quantidade;
          } else {
            mapaPendencias.set(it.item_conta_id, {
              item_conta_id: it.item_conta_id,
              encomenda_id: it.encomenda_id,
              cliente_id: it.cliente_id,
              cliente_nome: it.cliente_nome || 'Cliente',
              produto_id: it.produto_id,
              produto_nome: it.produto_nome,
              variante: it.variante,
              codigo_revista: it.codigo_revista,
              codigo_barras: it.codigo_barras,
              imagem_url: it.imagem_url,
              marca_id: compra.marca_id,
              quantidade: it.quantidade,
              preco_venda_centavos: it.preco_venda_centavos ?? prodPorId.get(it.produto_id)?.preco_venda_centavos ?? null,
              custo_unitario_centavos: it.custo_unitario_centavos,
              selecionado: true
            });
          }
        }
      }

      // 2. Outras pendências livres da mesma marca (vêm desmarcadas para ela escolher se inclui)
      if (resPend.ok) {
        const dataPend = await resPend.json();
        for (const p of dataPend.pendencias ?? []) {
          const existente = mapaPendencias.get(p.item_conta_id);
          if (existente) {
            existente.quantidade += p.quantidade;
          } else {
            mapaPendencias.set(p.item_conta_id, {
              ...p,
              selecionado: false
            });
          }
        }
      }

      setPendencias(Array.from(mapaPendencias.values()));

      // 3. Itens de pronta-entrega já pertencentes ao pedido
      const mapaPe = new Map<string, ItemProntaEntrega>();
      for (const it of compra.itens ?? []) {
        if (it.destinacao === 'PRONTA_ENTREGA') {
          const prod: ProdutoDTO = prodPorId.get(it.produto_id) ?? {
            id: it.produto_id,
            operacao_id: compra.operacao_id,
            marca_id: compra.marca_id,
            marca_nome: compra.marca_nome,
            nome: it.produto_nome,
            variante: it.variante,
            codigo_barras: it.codigo_barras ?? null,
            codigo_revista: it.codigo_revista ?? null,
            imagem_url: it.imagem_url ?? null,
            preco_venda_centavos: it.preco_venda_centavos ?? 0,
            preco_venda_formatado: formatarReais(it.preco_venda_centavos ?? 0),
            custo_centavos: it.custo_unitario_centavos ?? null,
            custo_formatado: it.custo_unitario_centavos != null ? formatarReais(it.custo_unitario_centavos) : 'A definir',
            proveniencia_custo: 'DESCONHECIDO',
            criado_em: compra.data_pedido,
            atualizado_em: compra.data_pedido
          };
          const atual = mapaPe.get(it.produto_id);
          if (atual) {
            atual.quantidade += it.quantidade;
          } else {
            mapaPe.set(it.produto_id, { produto: prod, quantidade: it.quantidade });
          }
        }
      }
      setItensProntaEntrega(Array.from(mapaPe.values()));
    } catch (e: any) {
      setErro(e.message || 'Erro ao carregar pedido para edição.');
    } finally {
      setCarregandoPendencias(false);
    }
  };

  if (!isOpen) return null;

  const togglePendencia = (idx: number) => {
    setPendencias((atuais) => atuais.map((item, i) => (i === idx ? { ...item, selecionado: !item.selecionado } : item)));
  };

  const toggleTodasPendencias = (marcar: boolean) => {
    setPendencias((atuais) => atuais.map((item) => ({ ...item, selecionado: marcar })));
  };

  const handleAdicionarProntaEntrega = (prod: ProdutoDTO) => {
    setItensProntaEntrega((atuais) => {
      const idx = atuais.findIndex((i) => i.produto.id === prod.id);
      if (idx >= 0) {
        return atuais.map((item, i) => (i === idx ? { ...item, quantidade: item.quantidade + 1 } : item));
      }
      return [...atuais, { produto: prod, quantidade: 1 }];
    });
  };

  const handleAlterarQtdProntaEntrega = (prodId: string, delta: number) => {
    setItensProntaEntrega((atuais) =>
      atuais
        .map((i) => {
          if (i.produto.id === prodId) {
            const novaQtd = i.quantidade + delta;
            return novaQtd > 0 ? { ...i, quantidade: novaQtd } : null;
          }
          return i;
        })
        .filter(Boolean) as ItemProntaEntrega[]
    );
  };

  const itensClientesSelecionados = pendencias.filter((p) => p.selecionado);
  const marcaAtual = marcas.find((m) => m.id === marcaSelecionadaId);

  // Cálculo ao vivo do espelho consolidado (FR-017)
  interface LinhaEspelhoPreview extends LinhaEspelho {
    quantidadeClientes: number;
    quantidadeProntaEntrega: number;
    clientesVinculados: Array<{ nome: string; quantidade: number }>;
  }

  const mapaEspelho = new Map<string, LinhaEspelhoPreview>();

  for (const item of itensClientesSelecionados) {
    if (!mapaEspelho.has(item.produto_id)) {
      mapaEspelho.set(item.produto_id, {
        produtoId: item.produto_id,
        produtoNome: item.produto_nome,
        variante: item.variante,
        codigoRevista: item.codigo_revista ?? null,
        codigoBarras: item.codigo_barras ?? null,
        imagemUrl: item.imagem_url ?? null,
        quantidadeTotal: 0,
        quantidadeClientes: 0,
        quantidadeProntaEntrega: 0,
        clientesVinculados: []
      });
    }
    const linha = mapaEspelho.get(item.produto_id)!;
    linha.quantidadeTotal += item.quantidade;
    linha.quantidadeClientes += item.quantidade;
    linha.clientesVinculados.push({
      nome: item.cliente_nome,
      quantidade: item.quantidade
    });
  }

  for (const item of itensProntaEntrega) {
    if (!mapaEspelho.has(item.produto.id)) {
      mapaEspelho.set(item.produto.id, {
        produtoId: item.produto.id,
        produtoNome: item.produto.nome,
        variante: item.produto.variante,
        codigoRevista: item.produto.codigo_revista ?? null,
        codigoBarras: item.produto.codigo_barras ?? null,
        imagemUrl: item.produto.imagem_url ?? null,
        quantidadeTotal: 0,
        quantidadeClientes: 0,
        quantidadeProntaEntrega: 0,
        clientesVinculados: []
      });
    }
    const linha = mapaEspelho.get(item.produto.id)!;
    linha.quantidadeTotal += item.quantidade;
    linha.quantidadeProntaEntrega += item.quantidade;
  }

  const linhasEspelho = Array.from(mapaEspelho.values());
  const totalItensPedido = linhasEspelho.reduce((acc, l) => acc + l.quantidadeTotal, 0);

  // Resumo comercial ao vivo (mínimo da marca + margem estimada — issue #16, Bloco C)
  const resumoComercial = calcularResumoComercialPedido(
    [
      ...itensClientesSelecionados.map((p) => ({
        quantidade: p.quantidade,
        custoUnitarioCentavos: p.custo_unitario_centavos,
        precoVendaCentavos: p.preco_venda_centavos ?? null
      })),
      ...itensProntaEntrega.map((pe) => ({
        quantidade: pe.quantidade,
        custoUnitarioCentavos: pe.produto.custo_centavos,
        precoVendaCentavos: pe.produto.preco_venda_centavos
      }))
    ],
    marcaAtual?.pedido_minimo_centavos ?? null
  );

  const handleConfirmarCompra = async () => {
    if (!marcaSelecionadaId) {
      setErro('Por favor, selecione uma marca.');
      return;
    }

    if (totalItensPedido === 0) {
      setErro('Selecione ao menos um item de encomenda ou adicione itens para pronta-entrega.');
      return;
    }

    setSalvando(true);
    setErro(null);

    try {
      const payloadItens: any[] = [];

      for (const p of itensClientesSelecionados) {
        payloadItens.push({
          produto_id: p.produto_id,
          destinacao: 'CLIENTE',
          quantidade: p.quantidade,
          cliente_id: p.cliente_id,
          encomenda_id: p.encomenda_id,
          item_conta_id: p.item_conta_id
        });
      }

      for (const pe of itensProntaEntrega) {
        payloadItens.push({
          produto_id: pe.produto.id,
          destinacao: 'PRONTA_ENTREGA',
          quantidade: pe.quantidade
        });
      }

      const headers: Record<string, string> = {
        ...buildHeaders(),
        'content-type': 'application/json'
      };

      const url = modoEdicao
        ? `${apiBaseUrl}/compras-marca/${compraIdParaEditar}`
        : `${apiBaseUrl}/compras-marca`;
      const method = modoEdicao ? 'PATCH' : 'POST';
      const body = modoEdicao
        ? {
            numero_pedido: numeroPedido.trim() || null,
            observacoes: observacoes.trim() || null,
            itens: payloadItens
          }
        : {
            idempotency_key: chaveIdempotenciaRef.current,
            marca_id: marcaSelecionadaId,
            numero_pedido: numeroPedido.trim() || null,
            observacoes: observacoes.trim() || null,
            itens: payloadItens
          };

      const res = await fetch(url, {
        method,
        headers,
        body: JSON.stringify(body)
      });

      if (!res.ok) {
        const prob = await res.json().catch(() => null);
        throw new Error(prob?.detail || 'Erro ao salvar pedido à marca.');
      }

      const compraSalva = await res.json();
      setCompraSucesso(compraSalva);
      onCompraRegistrada(compraSalva);
    } catch (e: any) {
      setErro(e.message || 'Erro de conexão ao salvar compra.');
    } finally {
      setSalvando(false);
    }
  };

  const produtosFiltrados = produtoBusca.trim()
    ? produtosMarca.filter(
        (p) =>
          p.nome.toLowerCase().includes(produtoBusca.toLowerCase()) ||
          (p.codigo_revista && p.codigo_revista.toLowerCase().includes(produtoBusca.toLowerCase())) ||
          (p.codigo_barras && p.codigo_barras.includes(produtoBusca.trim()))
      )
    : [];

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
                  Marca: <strong>{compraSucesso.marca_nome}</strong> · Total: <strong>{compraSucesso.quantidade_total_itens}</strong> itens ({compraSucesso.quantidade_itens_clientes} para clientes, {compraSucesso.quantidade_itens_pronta_entrega} pronta-entrega).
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
                  nomeArquivo={`pedido-${String(compraSucesso.marca_nome ?? 'marca').toLowerCase().replace(/[^a-z0-9]+/g, '-')}${compraSucesso.numero_pedido ? `-${compraSucesso.numero_pedido}` : ''}`}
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
              {/* Faixa superior: seleção de marca (bloqueada no modo edição) */}
              {!modoEdicao && (
                <div className="flex flex-col gap-2">
                  <label className="text-label-strong text-ink-primary font-semibold">
                    Marca do pedido
                  </label>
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
                      <h3 className="text-label-strong font-bold text-ink-primary">
                        1. Encomendas de clientes
                      </h3>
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
                      Nenhuma encomenda aguardando a marca para {marcaAtual?.nome || 'esta marca'}. Você pode montar um pedido só de pronta-entrega na coluna ao lado.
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
                              <p className="text-meta text-brand-primary font-semibold truncate">
                                👤 {item.cliente_nome}
                              </p>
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
                    <h3 className="text-label-strong font-bold text-ink-primary">
                      2. Pronta-entrega & catálogo
                    </h3>
                    <p className="text-meta text-ink-muted">
                      Complete o pedido ou atinja o mínimo da marca.
                    </p>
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
                                {prod.custo_centavos != null ? `Custo ${formatarReais(prod.custo_centavos)}` : 'Sem custo'} · Venda {formatarReais(prod.preco_venda_centavos)}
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

                {/* COLUNA 3: Resumo Comercial (Mínimo + Margem) & Espelho ao Vivo */}
                <section className="flex flex-col gap-3 p-3 rounded-xl border border-brand-primary/30 bg-brand-subtle/15">
                  <div className="flex items-center justify-between">
                    <h3 className="text-label-strong font-bold text-ink-primary">
                      3. Resumo & espelho
                    </h3>
                    <span className="text-meta font-bold bg-brand-primary text-ink-inverse px-2 py-0.5 rounded">
                      {totalItensPedido} un
                    </span>
                  </div>

                  {/* Card de Mínimo da Marca e Margem Estimada */}
                  <div className="p-3 rounded-lg bg-surface-raised border border-border-hairline flex flex-col gap-2">
                    <div className="grid grid-cols-2 gap-2 text-body-sm">
                      <div>
                        <p className="text-meta text-ink-secondary">Custo estimado</p>
                        <p className="font-bold text-ink-primary tabular-nums">
                          {formatarReais(resumoComercial.custoTotalCentavos)}
                        </p>
                      </div>
                      <div>
                        <p className="text-meta text-ink-secondary">Receita prevista</p>
                        <p className="font-bold text-ink-primary tabular-nums">
                          {formatarReais(resumoComercial.receitaPrevistaCentavos)}
                        </p>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-border-hairline flex items-center justify-between gap-2">
                      <span className="text-meta text-ink-secondary">Margem estimada</span>
                      {resumoComercial.temCustoParcial ? (
                        <span className="text-meta text-ink-muted italic">Custos parciais</span>
                      ) : resumoComercial.receitaPrevistaCentavos > 0 ? (
                        <span className="text-body-sm font-bold text-status-available tabular-nums">
                          {formatarReais(resumoComercial.margemEstimadaCentavos)}
                          {resumoComercial.margemPercentual !== null ? ` (${resumoComercial.margemPercentual}%)` : ''}
                        </span>
                      ) : (
                        <span className="text-meta text-ink-muted">—</span>
                      )}
                    </div>

                    {resumoComercial.pedidoMinimoCentavos !== null ? (
                      <div className="pt-2 border-t border-border-hairline flex flex-col gap-1.5">
                        <div className="flex items-center justify-between text-meta">
                          <span className="text-ink-secondary">
                            Mínimo da marca ({formatarReais(resumoComercial.pedidoMinimoCentavos)})
                          </span>
                          <span className={`font-bold ${resumoComercial.atingiuMinimo ? 'text-status-available' : 'text-status-alert'}`}>
                            {resumoComercial.atingiuMinimo
                              ? 'Atingido'
                              : `Falta ${formatarReais(resumoComercial.faltaParaMinimoCentavos)}`}
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-surface-sunken overflow-hidden">
                          <div
                            className={`h-full transition-all ${resumoComercial.atingiuMinimo ? 'bg-status-available' : 'bg-brand-primary'}`}
                            style={{ width: `${resumoComercial.progressoMinimoPercentual}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      <p className="text-meta text-ink-muted pt-1 border-t border-border-hairline">
                        Dica: defina o pedido mínimo em Marcas para acompanhar aqui.
                      </p>
                    )}
                  </div>

                  {/* Espelho Consolidado ao Vivo */}
                  <div className="max-h-56 overflow-y-auto">
                    <EspelhoPedido linhas={linhasEspelho} exportavel={false} />
                  </div>

                  {/* Metadados opcionais */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
                    <div>
                      <label className="text-meta text-ink-secondary font-medium">
                        Número do pedido (opcional)
                      </label>
                      <input
                        type="text"
                        placeholder="Ex: PED-2026-99"
                        value={numeroPedido}
                        onChange={(e) => setNumeroPedido(e.target.value)}
                        className="w-full min-h-[40px] px-2.5 border border-border-hairline rounded-lg text-body-sm bg-surface-raised"
                      />
                    </div>
                    <div>
                      <label className="text-meta text-ink-secondary font-medium">
                        Observações / Ciclo
                      </label>
                      <input
                        type="text"
                        placeholder="Ex: Ciclo 15 / Especial Mães"
                        value={observacoes}
                        onChange={(e) => setObservacoes(e.target.value)}
                        className="w-full min-h-[40px] px-2.5 border border-border-hairline rounded-lg text-body-sm bg-surface-raised"
                      />
                    </div>
                  </div>
                </section>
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
                  {modoEdicao ? `Salvar Alterações (${totalItensPedido} un)` : `Confirmar Pedido à Marca (${totalItensPedido} un)`}
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
