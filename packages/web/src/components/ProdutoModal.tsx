import { useState, useEffect } from 'react';
import { classificarCodigo, normalizarTexto, percentualSugeridoMarca } from '@consultorasync/core';
import type { ProdutoDTO, MarcaDTO, CodigoProdutoDTO } from '../types/produto';

interface ProdutoModalProps {
  isOpen: boolean;
  produtoParaEditar?: ProdutoDTO | null;
  codigoPrePreenchido?: string;
  /** Dados trazidos do catálogo ou da pesquisa online para um produto novo (a revendedora confere). */
  dadosIniciais?: { nome?: string; marcaNome?: string | null; precoCentavos?: number | null; imagemUrl?: string | null } | null;
  onClose: () => void;
  onProdutoSalvo: (produto: ProdutoDTO) => void;
  sessionToken?: string;
  onAbrirGerenciadorMarcas?: () => void;
}

// Upload de foto própria custo zero (#29); foto do catálogo tem prioridade máxima.
import { FotoUploadProduto } from './FotoUploadProduto';

export function ProdutoModal({
  isOpen,
  produtoParaEditar,
  codigoPrePreenchido,
  dadosIniciais,
  onClose,
  onProdutoSalvo,
  sessionToken,
  onAbrirGerenciadorMarcas
}: ProdutoModalProps) {
  const [marcas, setMarcas] = useState<MarcaDTO[]>([]);
  const [marcaId, setMarcaId] = useState('');
  const [nome, setNome] = useState('');
  const [variante, setVariante] = useState('');
  const [codigoBarras, setCodigoBarras] = useState('');
  const [codigoRevista, setCodigoRevista] = useState('');
  const [imagemUrl, setImagemUrl] = useState<string | null>(null);
  const [imagemOrigem, setImagemOrigem] = useState<string | null>(null);

  const [precoVendaReais, setPrecoVendaReais] = useState('');
  const [informarCustoManual, setInformarCustoManual] = useState(false);
  const [custoManualReais, setCustoManualReais] = useState('');

  const [codigos, setCodigos] = useState<CodigoProdutoDTO[]>([]);
  const [novoCodigo, setNovoCodigo] = useState('');
  const [novoCodigoTipo, setNovoCodigoTipo] = useState<'AUTO' | 'EAN' | 'REVISTA' | 'SKU_MARCA' | 'INTERNO'>('AUTO');
  const [mexendoCodigo, setMexendoCodigo] = useState(false);
  const [avisoCodigo, setAvisoCodigo] = useState<string | null>(null);

  const [salvando, setSalvando] = useState(false);
  const [buscandoFoto, setBuscandoFoto] = useState(false);
  const [candidatasFoto, setCandidatasFoto] = useState<Array<{ url: string; miniatura_url: string | null; titulo: string | null }>>([]);
  const [avisoFoto, setAvisoFoto] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  // Carrega marcas disponíveis
  const carregarMarcas = async () => {
    try {
      const headers: Record<string, string> = {};
      if (sessionToken) {
        headers['Authorization'] = `Bearer ${sessionToken}`;
      }
      const res = await fetch('/api/marcas', { headers });
      if (res.ok) {
        const data = await res.json();
        setMarcas(data);
      }
    } catch (e) {
      console.warn('Erro ao carregar marcas:', e);
    }
  };

  useEffect(() => {
    if (isOpen) {
      carregarMarcas();
      setErro(null);
      setCandidatasFoto([]);
      setAvisoFoto(null);

      if (produtoParaEditar) {
        setMarcaId(produtoParaEditar.marca_id || '');
        setNome(produtoParaEditar.nome);
        setVariante(produtoParaEditar.variante || '');
        setCodigoBarras(produtoParaEditar.codigo_barras || '');
        setCodigoRevista(produtoParaEditar.codigo_revista || '');
        setCodigos(produtoParaEditar.codigos ?? []);
        setNovoCodigo('');
        setAvisoCodigo(null);
        // Lista completa e atual dos códigos guardados (a da tela pode estar velha).
        fetch(`/api/produtos/${produtoParaEditar.id}/codigos`, {
          headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((lista) => { if (Array.isArray(lista)) setCodigos(lista); })
          .catch(() => undefined);
        setImagemUrl(produtoParaEditar.imagem_url ?? null);
        setImagemOrigem(produtoParaEditar.imagem_origem ?? null);
        setPrecoVendaReais((produtoParaEditar.preco_venda_centavos / 100).toFixed(2).replace('.', ','));

        if (produtoParaEditar.proveniencia_custo === 'INFORMADO_MANUAL' && produtoParaEditar.custo_centavos !== null) {
          setInformarCustoManual(true);
          setCustoManualReais((produtoParaEditar.custo_centavos / 100).toFixed(2).replace('.', ','));
        } else {
          setInformarCustoManual(false);
          setCustoManualReais('');
        }
      } else {
        setMarcaId('');
        setNome(dadosIniciais?.nome ?? '');
        setImagemUrl(dadosIniciais?.imagemUrl ?? null);
        setVariante('');
        // Código curto lido/digitado é o da revista; longo é o de barras.
        const pre = classificarCodigo(codigoPrePreenchido);
        setCodigoBarras(pre.tipo === 'BARRAS' ? pre.valor : '');
        setCodigoRevista(pre.tipo === 'REVISTA' ? pre.valor : '');
        setPrecoVendaReais(dadosIniciais?.precoCentavos ? (dadosIniciais.precoCentavos / 100).toFixed(2).replace('.', ',') : '');
        setInformarCustoManual(false);
        setCustoManualReais('');
      }
    }
  }, [isOpen, produtoParaEditar, codigoPrePreenchido, dadosIniciais]);

  // Marca sugerida pela pesquisa: seleciona se a revendedora já vende essa marca.
  useEffect(() => {
    if (!isOpen || produtoParaEditar || marcaId || !dadosIniciais?.marcaNome) return;
    const alvo = normalizarTexto(dadosIniciais.marcaNome);
    const marca = marcas.find((m) => normalizarTexto(m.nome) === alvo);
    if (marca) setMarcaId(marca.id);
  }, [isOpen, produtoParaEditar, marcas, dadosIniciais, marcaId]);

  const buscarFotoNaWeb = async () => {
    // Foto do catálogo tem prioridade: com foto, a busca nem é oferecida.
    if (imagemUrl) return;
    if (!nome.trim()) {
      setAvisoFoto('Informe o nome do produto para buscar a foto.');
      return;
    }
    setBuscandoFoto(true);
    setAvisoFoto(null);
    try {
      const marcaNome = marcas.find((m) => m.id === marcaId)?.nome ?? '';
      const params = new URLSearchParams({ nome: nome.trim(), marca: marcaNome, codigo_revista: codigoRevista.trim() });
      const res = await fetch(`/api/produtos/busca-imagem?${params.toString()}`, {
        headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}
      });
      const dados = await res.json();
      setCandidatasFoto(Array.isArray(dados.candidatas) ? dados.candidatas : []);
      setAvisoFoto(dados.aviso ?? (dados.candidatas?.length ? 'Toque na foto certa para confirmar. Nenhuma foto é aplicada sem você escolher.' : null));
    } catch {
      setAvisoFoto('A busca de foto falhou agora. Tente de novo mais tarde.');
    } finally {
      setBuscandoFoto(false);
    }
  };

  if (!isOpen) return null;

  // Encontra a marca selecionada para pré-visualização de custo
  const marcaSelecionada = marcas.find((m) => m.id === marcaId);

  // Converte reais para centavos tratando vírgula (100,50) e ponto (100.50)
  const parseReaisParaCentavos = (valorStr: string): number | null => {
    const limpo = valorStr.trim();
    if (!limpo) return null;
    let normalizado = limpo;
    if (normalizado.includes(',')) {
      normalizado = normalizado.replace(/\./g, '').replace(',', '.');
    } else {
      const partes = normalizado.split('.');
      if (partes.length > 2) {
        normalizado = partes.slice(0, -1).join('') + '.' + partes[partes.length - 1];
      }
    }
    const num = parseFloat(normalizado);
    if (isNaN(num)) return null;
    return Math.round(num * 100);
  };

  const precoVendaCentavos = parseReaisParaCentavos(precoVendaReais);
  const custoManualCentavos = informarCustoManual ? parseReaisParaCentavos(custoManualReais) : null;

  // Cálculo de custo em tempo real: estimativa = preço x (1 - percentual da
  // marca), com o percentual de referência se a marca ainda não tem um.
  // Custo real de documento/manual nunca vira estimativa na tela.
  const percentualEfetivo = marcaSelecionada
    ? (marcaSelecionada.percentual_padrao ?? percentualSugeridoMarca(marcaSelecionada.nome))
    : null;
  const custoDocumento =
    produtoParaEditar?.proveniencia_custo === 'INFORMADO' && produtoParaEditar.custo_centavos !== null
      ? produtoParaEditar.custo_centavos
      : null;
  let custoPreviewFormatado = 'Desconhecido';
  let badgeProveniencia = 'DESCONHECIDO';
  let explicacaoCusto = !marcaSelecionada
    ? 'Custo desconhecido: produto sem marca, então não há percentual para estimar o custo. Escolha a marca ou informe o custo manual — não será gravado como R$ 0,00.'
    : percentualEfetivo === null
      ? `Custo desconhecido: a marca ${marcaSelecionada.nome} está sem percentual definido, então não dá para estimar o custo. Defina o percentual da marca ou informe o custo manual — não será gravado como R$ 0,00.`
      : 'Informe o preço de venda para estimar o custo pelo percentual da marca.';

  if (informarCustoManual && custoManualCentavos !== null && custoManualCentavos >= 0) {
    custoPreviewFormatado = (custoManualCentavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    badgeProveniencia = 'INFORMADO_MANUAL';
    explicacaoCusto = 'Custo fixado manualmente por você; a estimativa da marca não sobrescreve.';
  } else if (!informarCustoManual && custoDocumento !== null) {
    custoPreviewFormatado = (custoDocumento / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    badgeProveniencia = 'INFORMADO';
    explicacaoCusto = 'Custo real do documento da marca (NF-e/extrato); a estimativa não sobrescreve.';
  } else if (!informarCustoManual && precoVendaCentavos && precoVendaCentavos > 0 && percentualEfetivo !== null && marcaSelecionada) {
    const custoCalc = Math.round(precoVendaCentavos * (1 - percentualEfetivo / 100));
    custoPreviewFormatado = (custoCalc / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    badgeProveniencia = 'ESTIMADO_PERCENTUAL';
    explicacaoCusto = `Custo estimado pela sua comissão de ${String(percentualEfetivo).replace('.', ',')}% da marca ${marcaSelecionada.nome} sobre o preço de venda — ajuste informando o custo manual se pagou outro valor.`;
  }

  const cabecalhos = () => ({
    'Content-Type': 'application/json',
    ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {})
  });

  const adicionarCodigo = async () => {
    if (!produtoParaEditar || !novoCodigo.trim()) return;
    // EAN não se digita (#46): só entra por leitura, documento ou catálogo.
    if (classificarCodigo(novoCodigo.trim()).tipo === 'BARRAS') {
      setAvisoCodigo('Código de barras não se digita aqui: bipe a embalagem com a câmera para ele entrar lido.');
      return;
    }
    setMexendoCodigo(true);
    setAvisoCodigo(null);
    try {
      const res = await fetch(`/api/produtos/${produtoParaEditar.id}/codigos`, {
        method: 'POST',
        headers: cabecalhos(),
        body: JSON.stringify({ codigo: novoCodigo.trim(), tipo: novoCodigoTipo === 'AUTO' ? undefined : novoCodigoTipo, fonte: 'CADASTRO' })
      });
      const corpo = await res.json().catch(() => null);
      if (!res.ok) throw new Error(corpo?.detail || 'Não foi possível guardar este código.');
      setCodigos(corpo.produto?.codigos ?? [...codigos, corpo.codigo]);
      if (corpo.produto?.codigo_barras) setCodigoBarras(corpo.produto.codigo_barras);
      if (corpo.produto?.codigo_revista) setCodigoRevista(corpo.produto.codigo_revista);
      setNovoCodigo('');
      setAvisoCodigo(`Código ${corpo.codigo.valor} guardado. Da próxima bipagem o produto é achado direto.`);
    } catch (err: any) {
      setAvisoCodigo(err.message || 'Não foi possível guardar este código.');
    } finally {
      setMexendoCodigo(false);
    }
  };

  const removerCodigo = async (codigo: CodigoProdutoDTO) => {
    if (!produtoParaEditar) return;
    setMexendoCodigo(true);
    setAvisoCodigo(null);
    try {
      const res = await fetch(`/api/produtos/${produtoParaEditar.id}/codigos/${codigo.id}`, {
        method: 'DELETE',
        headers: cabecalhos()
      });
      const corpo = await res.json().catch(() => null);
      if (!res.ok) throw new Error(corpo?.detail || 'Não foi possível remover este código.');
      setCodigos(corpo.produto?.codigos ?? codigos.filter((c) => c.id !== codigo.id));
      setCodigoBarras(corpo.produto?.codigo_barras ?? '');
      setCodigoRevista(corpo.produto?.codigo_revista ?? '');
      setAvisoCodigo(`Código ${codigo.valor} removido.`);
    } catch (err: any) {
      setAvisoCodigo(err.message || 'Não foi possível remover este código.');
    } finally {
      setMexendoCodigo(false);
    }
  };

  const handleSalvar = async (e: React.FormEvent) => {
    e.preventDefault();
    // O cadastro pode abrir por cima da venda/encomenda: o envio não deve chegar ao formulário de trás.
    e.stopPropagation();
    if (!nome.trim()) {
      setErro('O nome do produto é obrigatório.');
      return;
    }

    if (!precoVendaCentavos || precoVendaCentavos <= 0) {
      setErro('Informe um preço de venda válido maior que zero (R$ 0,00).');
      return;
    }

    if (informarCustoManual && (custoManualCentavos === null || custoManualCentavos < 0)) {
      setErro('O custo manual informado não pode ser negativo.');
      return;
    }

    // Foto do catálogo tem prioridade máxima (#29): não sai nem é trocada por
    // foto da web ao salvar. Upload próprio removido apaga o arquivo e restaura
    // a foto anterior; foto nova escolhida na web ganha origem WEB_NOME.
    const fotoOriginalCatalogo = Boolean(
      produtoParaEditar?.imagem_url && produtoParaEditar.imagem_origem !== 'UPLOAD' && produtoParaEditar.imagem_origem !== 'WEB_NOME'
    );
    if (fotoOriginalCatalogo && imagemUrl !== produtoParaEditar?.imagem_url) {
      setErro('Foto do catálogo tem prioridade máxima e não é removida nem trocada por foto enviada ou da web. O envio só aparece quando o produto não tem foto.');
      return;
    }
    let imagemUrlSalvar = imagemUrl;
    let imagemOrigemSalvar = imagemUrl ? imagemOrigem : null;
    if (imagemUrl && imagemOrigem !== 'UPLOAD' && imagemUrl !== produtoParaEditar?.imagem_url && imagemUrl !== dadosIniciais?.imagemUrl) {
      imagemOrigemSalvar = 'WEB_NOME';
    }
    if (produtoParaEditar && !imagemUrl && imagemOrigem === 'UPLOAD') {
      const resFoto = await fetch(`/api/produtos/${produtoParaEditar.id}/foto`, {
        method: 'DELETE',
        headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}
      }).catch(() => null);
      const dadosFoto = resFoto?.ok ? await resFoto.json().catch(() => null) : null;
      if (dadosFoto) { imagemUrlSalvar = dadosFoto.imagem_url; imagemOrigemSalvar = dadosFoto.imagem_origem; }
    }

    setSalvando(true);
    setErro(null);

    const payload: any = {
      marca_id: marcaId.trim() ? marcaId.trim() : null,
      nome: nome.trim(),
      variante: variante.trim() ? variante.trim() : null,
      codigo_barras: codigoBarras.trim() ? codigoBarras.trim() : null,
      codigo_revista: codigoRevista.trim() ? codigoRevista.trim() : null,
      imagem_url: imagemUrlSalvar,
      imagem_origem: imagemOrigemSalvar,
      preco_venda_centavos: precoVendaCentavos
    };

    if (informarCustoManual && custoManualCentavos !== null) {
      payload.custo_manual_centavos = custoManualCentavos;
    } else if (produtoParaEditar) {
      payload.recalcular_custo_por_marca = true;
    }

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json'
      };
      if (sessionToken) {
        headers['Authorization'] = `Bearer ${sessionToken}`;
      }

      const url = produtoParaEditar ? `/api/produtos/${produtoParaEditar.id}` : '/api/produtos';
      const method = produtoParaEditar ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers,
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(errJson?.detail || 'Erro ao salvar produto.');
      }

      const produtoSalvo: ProdutoDTO = await res.json();
      onProdutoSalvo(produtoSalvo);
      onClose();
    } catch (err: any) {
      setErro(err.message || 'Erro ao processar requisição.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-fade-in">
      <div className="bg-surface-raised border border-border-hairline rounded-lg w-full max-w-lg shadow-xl flex flex-col max-h-[92vh] overflow-hidden">
        {/* Cabeçalho */}
        <div className="p-4 border-b border-border-hairline flex items-center justify-between bg-surface-sunken">
          <div>
            <h2 className="text-title-lg font-bold text-ink-primary">
              {produtoParaEditar ? 'Editar Produto / Variante' : 'Novo Produto ou Variante'}
            </h2>
            <p className="text-meta text-ink-secondary">
              Mantenha seu catálogo e preços de venda sempre organizados.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-border-hairline text-ink-secondary font-bold text-lg"
          >
            ✕
          </button>
        </div>

        {/* Feedback de Erro */}
        {erro && (
          <div className="p-3 mx-4 mt-3 bg-status-alert-bg border border-status-alert text-status-alert rounded-md text-body-md">
            ⚠️ {erro}
          </div>
        )}

        {/* Formulário com Rolagem */}
        <form onSubmit={handleSalvar} className="p-4 overflow-y-auto flex-1 flex flex-col gap-4">
          {!produtoParaEditar && dadosIniciais && (
            <p className="p-2 rounded-md bg-brand-subtle text-meta text-ink-primary">
              Dados trazidos da pesquisa. Confira o nome, a marca e o preço de venda antes de salvar
              {dadosIniciais.precoCentavos ? ' (o preço sugerido é o preço médio encontrado)' : ''}.
            </p>
          )}
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-3">
              {imagemUrl && (
                <img src={imagemUrl} alt="Foto do produto" referrerPolicy="no-referrer" className="w-20 h-20 rounded-md object-contain bg-white border border-border-hairline" />
              )}
              <div className="flex flex-col items-start gap-1">
                {!imagemUrl && (
                  <button type="button" disabled={buscandoFoto} onClick={() => void buscarFotoNaWeb()} className="text-meta font-bold text-brand-primary underline min-h-[36px] disabled:opacity-50">
                    {buscandoFoto ? 'Buscando foto na web...' : 'Buscar foto na web'}
                  </button>
                )}
                {imagemUrl && (
                  <button type="button" onClick={() => { setImagemUrl(null); setAvisoFoto(null); }} className="text-meta font-semibold text-ink-secondary underline min-h-[36px]">
                    Remover foto
                  </button>
                )}
              </div>
            </div>
            {imagemUrl && !avisoFoto && (
              <p className="text-meta text-ink-secondary">
                Este produto já tem foto (do catálogo ou cadastrada), que tem prioridade — por isso a busca na web não aparece. Remova a foto se quiser buscar outra.
              </p>
            )}
            {avisoFoto && <p className="text-meta text-ink-secondary">{avisoFoto}</p>}
            {!imagemUrl && candidatasFoto.length > 0 && (
              <div className="grid grid-cols-4 gap-2">
                {candidatasFoto.map((c) => (
                  <button
                    key={c.url}
                    type="button"
                    title={c.titulo ?? 'Usar esta foto'}
                    onClick={() => {
                      setImagemUrl(c.url);
                      setCandidatasFoto([]);
                      setAvisoFoto('Foto escolhida. Salve o produto para confirmar.');
                    }}
                    className="rounded-md border border-border-hairline overflow-hidden bg-white min-h-[64px]"
                  >
                    <img src={c.miniatura_url ?? c.url} alt={c.titulo ?? 'Foto candidata'} referrerPolicy="no-referrer" loading="lazy" className="w-full h-16 object-contain" />
                  </button>
                ))}
              </div>
            )}
          </div>
          {/* Marca com atalho para gerenciar */}
          <FotoUploadProduto
            produtoId={produtoParaEditar?.id ?? null}
            imagemUrl={imagemUrl}
            imagemOrigem={imagemOrigem}
            sessionToken={sessionToken}
            onFotoEnviada={(url, origem) => { setImagemUrl(url); setImagemOrigem(origem); setCandidatasFoto([]); setAvisoFoto(null); }}
            onErro={setErro}
          />
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-meta text-ink-secondary font-semibold">Marca do Produto</label>
              {onAbrirGerenciadorMarcas && (
                <button
                  type="button"
                  onClick={onAbrirGerenciadorMarcas}
                  className="text-meta text-brand-primary font-bold hover:underline"
                >
                  ⚙️ Gerenciar Marcas
                </button>
              )}
            </div>
            <select
              value={marcaId}
              onChange={(e) => setMarcaId(e.target.value)}
              className="w-full min-h-touch-target px-3 border border-border-strong rounded-md bg-surface-raised text-ink-primary text-body-md focus:outline-brand-primary"
            >
              <option value="">Sem Marca / Marca Não Cadastrada</option>
              {marcas.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.nome} {m.percentual_padrao !== null ? `(${m.percentual_padrao}% desconto)` : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Nome do Produto */}
          <div>
            <label className="block text-meta text-ink-secondary font-semibold mb-1">
              Nome do Produto <span className="text-brand-primary">*</span>
            </label>
            <input
              type="text"
              placeholder="Ex: Hidratante Corporal Tododia"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              className="w-full min-h-touch-target px-3 border border-border-strong rounded-md bg-surface-raised text-ink-primary text-body-md focus:outline-brand-primary"
              required
            />
          </div>

          {/* Variante e Código de Barras lado a lado */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-meta text-ink-secondary font-semibold mb-1">
                Variante / Tamanho / Fragrância
              </label>
              <input
                type="text"
                placeholder="Ex: Algodão 400ml, Refil, Macadâmia"
                value={variante}
                onChange={(e) => setVariante(e.target.value)}
                className="w-full min-h-touch-target px-3 border border-border-strong rounded-md bg-surface-raised text-ink-primary text-body-md focus:outline-brand-primary"
              />
              <span className="text-[12px] text-ink-muted">Variantes não são agrupadas no estoque</span>
            </div>

            {/* EAN não se digita (#46): só aparece, somente leitura, quando já veio
                de leitura da câmera, documento ou catálogo. Sem EAN, sem campo. */}
            {codigoBarras && (
              <div>
                <span className="block text-meta text-ink-secondary font-semibold mb-1">
                  Código de Barras (EAN)
                </span>
                <p className="w-full min-h-touch-target px-3 flex items-center border border-border-hairline rounded-md bg-surface-base text-ink-primary text-body-md font-mono">
                  {codigoBarras}
                </p>
                <span className="text-[12px] text-ink-muted">Lido da embalagem — não é editável aqui</span>
              </div>
            )}

            <div>
              <label htmlFor="codigo-revista" className="block text-meta text-ink-secondary font-semibold mb-1">
                Código da Revista (Opcional)
              </label>
              <input
                id="codigo-revista"
                type="text"
                inputMode="numeric"
                placeholder="Ex: 71612"
                value={codigoRevista}
                onChange={(e) => setCodigoRevista(e.target.value)}
                className="w-full min-h-touch-target px-3 border border-border-strong rounded-md bg-surface-raised text-ink-primary text-body-md focus:outline-brand-primary"
              />
              <span className="text-[12px] text-ink-muted">O número do catálogo do ciclo, usado no pedido à marca</span>
            </div>
          </div>

          {/* Códigos guardados do produto: ver, adicionar digitando e remover */}
          {produtoParaEditar && (
            <div className="p-4 bg-surface-base border border-border-hairline rounded-lg flex flex-col gap-3">
              <div>
                <span className="text-label-strong text-ink-primary font-bold">Códigos guardados deste produto</span>
                <p className="text-meta text-ink-secondary">
                  Todos os códigos que acham este produto ao bipar ou digitar. O código de barras da
                  embalagem entra bipando com a câmera — aqui só se digita código da revista ou interno.
                </p>
              </div>
              {codigos.length === 0 ? (
                <p className="text-meta text-ink-muted">Nenhum código guardado ainda.</p>
              ) : (
                <ul className="flex flex-col gap-1" aria-label="Códigos guardados">
                  {codigos.map((c) => (
                    <li key={c.id} className="flex items-center gap-2 px-3 py-2 rounded-md bg-surface-raised border border-border-hairline">
                      <span className="text-meta font-bold text-ink-secondary shrink-0">
                        {c.tipo === 'EAN' ? 'Embalagem' : c.tipo === 'REVISTA' ? 'Revista' : c.tipo === 'SKU_MARCA' ? 'SKU da marca' : 'Interno'}
                      </span>
                      <span className="font-mono text-body-md flex-1 min-w-0 truncate">{c.valor}</span>
                      <button
                        type="button"
                        disabled={mexendoCodigo}
                        onClick={() => removerCodigo(c)}
                        className="text-meta font-semibold text-status-danger underline min-h-[36px] px-1 disabled:opacity-50"
                      >
                        Remover
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={novoCodigoTipo}
                  onChange={(e) => setNovoCodigoTipo(e.target.value as typeof novoCodigoTipo)}
                  aria-label="Tipo do código novo"
                  className="min-h-touch-target px-2 border border-border-strong rounded-md bg-surface-raised text-ink-primary text-body-md"
                >
                  <option value="AUTO">Detectar sozinho</option>
                  <option value="REVISTA">Revista</option>
                  <option value="SKU_MARCA">SKU da marca</option>
                  <option value="INTERNO">Interno</option>
                </select>
                <input
                  type="text"
                  value={novoCodigo}
                  onChange={(e) => setNovoCodigo(e.target.value)}
                  placeholder="Digite o código da revista ou interno"
                  aria-label="Código novo do produto"
                  className="flex-1 min-h-touch-target px-3 border border-border-strong rounded-md bg-surface-raised text-ink-primary text-body-md focus:outline-brand-primary"
                />
                <button
                  type="button"
                  disabled={mexendoCodigo || !novoCodigo.trim()}
                  onClick={adicionarCodigo}
                  className="min-h-touch-target px-4 rounded-md bg-brand-primary text-ink-inverse font-bold disabled:opacity-50"
                >
                  Guardar código
                </button>
              </div>
              {avisoCodigo && (
                <p role="status" className="text-meta text-ink-secondary">{avisoCodigo}</p>
              )}
            </div>
          )}

          {/* Preço de Venda */}
          <div>
            <label className="block text-meta text-ink-secondary font-semibold mb-1">
              Preço de Venda (R$) <span className="text-brand-primary">*</span>
            </label>
            <div className="relative">
              <span className="absolute left-3 top-3 text-body-md font-bold text-ink-muted">R$</span>
              <input
                type="text"
                placeholder="0,00"
                value={precoVendaReais}
                onChange={(e) => setPrecoVendaReais(e.target.value)}
                className="w-full min-h-touch-target pl-10 pr-3 border border-border-strong rounded-md bg-surface-raised text-ink-primary text-title-md font-bold focus:outline-brand-primary"
                required
              />
            </div>
          </div>

          {/* Seção Inteligente de Custo & Proveniência */}
          <div className="p-4 bg-surface-base border border-border-hairline rounded-lg flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-label-strong text-ink-primary font-bold">Custo Unitário Estimado</span>
              <span
                className={`text-meta font-bold px-2.5 py-1 rounded-full ${
                  badgeProveniencia === 'ESTIMADO_PERCENTUAL'
                    ? 'bg-status-waiting-bg text-status-waiting'
                    : badgeProveniencia === 'INFORMADO_MANUAL'
                    ? 'bg-status-available-bg text-status-available'
                    : 'bg-surface-sunken text-ink-secondary'
                }`}
              >
                {badgeProveniencia === 'ESTIMADO_PERCENTUAL' && '📊 Estimado via Marca'}
                {badgeProveniencia === 'INFORMADO_MANUAL' && '✍️ Informado Manual'}
                {badgeProveniencia === 'INFORMADO' && '🧾 Custo do documento'}
                {badgeProveniencia === 'DESCONHECIDO' && '❓ Custo Desconhecido'}
              </span>
            </div>

            <div className="flex items-baseline justify-between">
              <span className="text-body-md text-ink-secondary">Valor do custo:</span>
              <span className="text-title-lg font-bold text-ink-primary">{custoPreviewFormatado}</span>
            </div>
            <p className="text-meta text-ink-secondary leading-snug">{explicacaoCusto}</p>

            {/* Opção para forçar custo manual */}
            <div className="pt-2 border-t border-border-hairline flex flex-col gap-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={informarCustoManual}
                  onChange={(e) => setInformarCustoManual(e.target.checked)}
                  className="w-5 h-5 accent-brand-primary rounded"
                />
                <span className="text-body-md text-ink-primary font-medium">
                  Quero informar um custo manual específico para este item
                </span>
              </label>

              {informarCustoManual && (
                <div className="mt-1">
                  <div className="relative">
                    <span className="absolute left-3 top-3 text-body-md font-bold text-ink-muted">R$</span>
                    <input
                      type="text"
                      placeholder="0,00"
                      value={custoManualReais}
                      onChange={(e) => setCustoManualReais(e.target.value)}
                      className="w-full min-h-touch-target pl-10 pr-3 border border-border-strong rounded-md bg-surface-raised text-ink-primary text-title-md font-bold focus:outline-brand-primary"
                    />
                  </div>
                  <span className="text-[12px] text-ink-muted">
                    Substitui o percentual padrão da marca e registra proveniência INFORMADO_MANUAL.
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Botões de Ação */}
          <div className="pt-2 flex flex-col gap-2">
            <button
              type="submit"
              disabled={salvando}
              className="min-h-touch-target bg-brand-primary hover:bg-brand-hover disabled:opacity-50 text-ink-inverse font-bold text-label-strong rounded-md flex items-center justify-center gap-2 shadow-sm transition-colors"
            >
              {salvando ? 'Salvando...' : produtoParaEditar ? 'Atualizar Produto' : 'Cadastrar Produto no Catálogo'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-touch-target bg-surface-raised border border-border-strong text-ink-primary font-semibold text-label-strong rounded-md hover:bg-surface-base"
            >
              Cancelar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
