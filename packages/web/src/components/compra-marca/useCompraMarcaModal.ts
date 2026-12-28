import { useState, useEffect, useRef } from 'react';
import { calcularResumoComercialPedido } from '@consultorasync/core';
import type { MarcaDTO, ProdutoDTO } from '../../types/produto';
import { apiFetch, formatarReais } from '../../lib/api';
import type { LinhaEspelho } from '../EspelhoPedido';

export interface ItemPendencia {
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

export interface ItemProntaEntrega {
  produto: ProdutoDTO;
  quantidade: number;
}

export interface LinhaEspelhoPreview extends LinhaEspelho {
  quantidadeClientes: number;
  quantidadeProntaEntrega: number;
  clientesVinculados: Array<{ nome: string; quantidade: number }>;
}

interface UseCompraMarcaModalParams {
  isOpen: boolean;
  compraIdParaEditar?: string | null;
  sessionToken?: string;
  apiBaseUrl: string;
  onClose: () => void;
  onCompraRegistrada: (compra: any) => void;
}

export function useCompraMarcaModal({
  isOpen,
  compraIdParaEditar = null,
  sessionToken,
  apiBaseUrl,
  onClose,
  onCompraRegistrada
}: UseCompraMarcaModalParams) {
  const modoEdicao = Boolean(compraIdParaEditar);
  const token = sessionToken ?? null;

  const [marcas, setMarcas] = useState<MarcaDTO[]>([]);
  const [marcaSelecionadaId, setMarcaSelecionadaId] = useState<string>('');
  const [numeroPedido, setNumeroPedido] = useState('');
  const [observacoes, setObservacoes] = useState('');

  const [pendencias, setPendencias] = useState<ItemPendencia[]>([]);
  const [carregandoPendencias, setCarregandoPendencias] = useState(false);

  const [produtosMarca, setProdutosMarca] = useState<ProdutoDTO[]>([]);
  const [itensProntaEntrega, setItensProntaEntrega] = useState<ItemProntaEntrega[]>([]);
  const [produtoBusca, setProdutoBusca] = useState('');
  const [verCatalogo, setVerCatalogo] = useState(false);

  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [compraSucesso, setCompraSucesso] = useState<any | null>(null);
  const chaveIdempotenciaRef = useRef<string>('');

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen && !salvando) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, salvando, onClose]);

  const carregarMarcas = async () => {
    try {
      const data = await apiFetch<MarcaDTO[]>(`${apiBaseUrl}/marcas`, token);
      setMarcas(data);
      if (data.length > 0 && !marcaSelecionadaId) {
        setMarcaSelecionadaId(data[0].id);
      }
    } catch (e) {
      console.error('Erro ao buscar marcas:', e);
    }
  };

  const carregarPendenciasEMarcaProdutos = async (marcaId: string) => {
    setCarregandoPendencias(true);
    setErro(null);
    try {
      const [dataPend, dataProd] = await Promise.all([
        apiFetch<{ pendencias: any[] }>(`${apiBaseUrl}/compras-marca/pendencias?marca_id=${marcaId}`, token),
        apiFetch<ProdutoDTO[]>(`${apiBaseUrl}/produtos?marca_id=${marcaId}`, token)
      ]);
      setPendencias(dataPend.pendencias.map((p: any) => ({ ...p, selecionado: true })));
      setProdutosMarca(dataProd);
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
      const [dataMarcas, compra] = await Promise.all([
        apiFetch<MarcaDTO[]>(`${apiBaseUrl}/marcas`, token).catch(() => [] as MarcaDTO[]),
        apiFetch<any>(`${apiBaseUrl}/compras-marca/${compraId}`, token)
      ]);

      if (dataMarcas.length > 0) setMarcas(dataMarcas);

      setMarcaSelecionadaId(compra.marca_id);
      setNumeroPedido(compra.numero_pedido ?? '');
      setObservacoes(compra.observacoes ?? '');

      const [dataPend, listaProd] = await Promise.all([
        apiFetch<{ pendencias: any[] }>(`${apiBaseUrl}/compras-marca/pendencias?marca_id=${compra.marca_id}`, token).catch(() => ({
          pendencias: []
        })),
        apiFetch<ProdutoDTO[]>(`${apiBaseUrl}/produtos?marca_id=${compra.marca_id}`, token).catch(() => [] as ProdutoDTO[])
      ]);

      setProdutosMarca(listaProd);
      const prodPorId = new Map(listaProd.map((p) => [p.id, p]));
      const mapaPendencias = new Map<string, ItemPendencia>();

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

      for (const p of dataPend.pendencias ?? []) {
        const existente = mapaPendencias.get(p.item_conta_id);
        if (existente) {
          existente.quantidade += p.quantidade;
        } else {
          mapaPendencias.set(p.item_conta_id, { ...p, selecionado: false });
        }
      }

      setPendencias(Array.from(mapaPendencias.values()));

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
    linha.clientesVinculados.push({ nome: item.cliente_nome, quantidade: item.quantidade });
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
      const payloadItens: any[] = [
        ...itensClientesSelecionados.map((p) => ({
          produto_id: p.produto_id,
          destinacao: 'CLIENTE',
          quantidade: p.quantidade,
          cliente_id: p.cliente_id,
          encomenda_id: p.encomenda_id,
          item_conta_id: p.item_conta_id
        })),
        ...itensProntaEntrega.map((pe) => ({
          produto_id: pe.produto.id,
          destinacao: 'PRONTA_ENTREGA',
          quantidade: pe.quantidade
        }))
      ];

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

      const compraSalva = await apiFetch<any>(url, token, {
        method,
        body: JSON.stringify(body)
      });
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

  return {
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
  };
}
