import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Barcode,
  CheckCircle2,
  FileCode2,
  PackageCheck,
  Receipt,
  Sparkles,
  Upload
} from 'lucide-react';
import { useSessao } from '../../app/SessaoContext';
import { useAcoes } from '../../app/AcoesContext';
import { apiFetch, formatarData, formatarReais } from '../../lib/api';
import { extrairLinhasDoPdf } from '../../lib/pdf-texto';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card';

interface ItemPrevia {
  numero_item: number;
  codigo_produto: string | null;
  ean: string | null;
  descricao: string;
  descricao_original?: string;
  nome_exibicao?: string;
  nome_catalogo?: string | null;
  origem_nome?: 'DOCUMENTO' | 'PRODUTO_CADASTRADO' | 'CATALOGO' | 'EXTRATO_ABREVIADO';
  nome_abreviado_sem_casamento?: boolean;
  quantidade: number;
  brinde?: boolean;
  valor_a_pagar_centavos?: number;
  lucro_centavos?: number;
  custo_real_unitario_centavos: number;
  sugestao_produto_id: string | null;
  sugestao_confianca: 'ALTA' | 'MEDIA' | null;
  sugestao_motivo: 'EAN' | 'CODIGO_PRODUTO' | 'NOME' | null;
  preco_venda_sugerido_centavos: number;
  // Só NF-e/DANFE rateia frete no custo real; extrato não traz o campo.
  frete_rateado_centavos?: number;
  custo_estimado_centavos?: number | null;
  custo_estimado_percentual?: number | null;
  aviso_custo?: string | null;
  encomendas_aguardando: number;
}

interface DuplicataPrevia {
  numero: string;
  vencimento: string;
  valor_centavos: number;
}

interface ProdutoOpcao {
  id: string;
  nome: string;
  variante: string | null;
  marca_id: string | null;
  codigo_barras: string | null;
  codigo_revista: string | null;
  preco_venda_centavos: number;
  encomendas_aguardando: number;
}

interface PreviaResposta {
  tipo_documento: 'NFE_XML' | 'DANFE_PDF' | 'EXTRATO_BOTICARIO';
  rotulo_documento: string;
  ja_importada: boolean;
  compra_existente_id: string | null;
  documento: {
    numero_pedido: string | null;
    chave_acesso: string | null;
    numero_nota: string | null;
    ciclo: string | null;
    data: string;
    emitente_nome: string;
    total_produtos_centavos: number;
    valor_total_centavos: number;
    lucro_sugerido_centavos: number | null;
    frete_centavos: number | null;
    desconto_centavos: number | null;
    duplicatas: DuplicataPrevia[];
  };
  marca_sugerida_id: string | null;
  marcas: Array<{ id: string; nome: string; percentual_padrao: number | null }>;
  produtos: ProdutoOpcao[];
  itens: ItemPrevia[];
}

interface ConfirmacaoResposta {
  compra_id: string;
  ja_importada: boolean;
  produtos_criados: number;
  codigos_aprendidos: number;
  itens_vinculados_clientes: number;
  boletos_criados: number;
  itens_custo_estimado?: number;
  itens_sem_custo?: number;
  aviso_custo?: string | null;
}

/** Tela única de importação (issue #40): um arquivo, o sistema detecta se é
 * NF-e XML, DANFE PDF ou extrato de pedido PDF e mostra a prévia. */
export function ImportarDocumentoPage() {
  const navigate = useNavigate();
  const { token, notificarAlteracao } = useSessao();
  const acoes = useAcoes();
  const inputRef = useRef<HTMLInputElement>(null);

  const [arrastando, setArrastando] = useState(false);
  const [lendo, setLendo] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [previa, setPrevia] = useState<PreviaResposta | null>(null);

  // Estado editável da revisão
  const [marcaId, setMarcaId] = useState('');
  const [criarBoletos, setCriarBoletos] = useState(true);
  const [casamentoPorItem, setCasamentoPorItem] = useState<Record<number, string>>({});
  const [precoVendaNovoPorItem, setPrecoVendaNovoPorItem] = useState<Record<number, string>>({});
  const [nomeNovoPorItem, setNomeNovoPorItem] = useState<Record<number, string>>({});

  const processarArquivo = async (arquivo: File | undefined) => {
    if (!arquivo) return;
    setErro(null);
    setLendo(true);
    try {
      const ehPdf = arquivo.name.toLowerCase().endsWith('.pdf') || arquivo.type === 'application/pdf';
      const payload = ehPdf ? { texto_pdf: await extrairLinhasDoPdf(arquivo) } : { xml: await arquivo.text() };

      const resp = await apiFetch<PreviaResposta>('/documento-compra/previa', token, {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      setPrevia(resp);
      setMarcaId(resp.marca_sugerida_id || resp.marcas[0]?.id || '');
      setCriarBoletos(resp.documento.duplicatas.length > 0);

      const mapaCasamento: Record<number, string> = {};
      const mapaPrecos: Record<number, string> = {};
      const mapaNomes: Record<number, string> = {};
      for (const it of resp.itens) {
        mapaCasamento[it.numero_item] = it.sugestao_produto_id ?? '__NOVO__';
        mapaPrecos[it.numero_item] = (it.preco_venda_sugerido_centavos / 100).toFixed(2).replace('.', ',');
        mapaNomes[it.numero_item] = it.nome_exibicao ?? it.descricao;
      }
      setCasamentoPorItem(mapaCasamento);
      setPrecoVendaNovoPorItem(mapaPrecos);
      setNomeNovoPorItem(mapaNomes);
    } catch (e) {
      setPrevia(null);
      setErro(e instanceof Error ? e.message : 'Não foi possível ler este documento da compra.');
    } finally {
      setLendo(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const aoSelecionar = (e: ChangeEvent<HTMLInputElement>) => {
    void processarArquivo(e.target.files?.[0]);
  };

  const aoSoltar = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setArrastando(false);
    void processarArquivo(e.dataTransfer.files?.[0]);
  };

  const confirmarImportacao = async () => {
    if (!previa) return;
    if (!marcaId) {
      setErro('Escolha a marca deste documento antes de confirmar.');
      return;
    }

    setConfirmando(true);
    setErro(null);
    try {
      const itensPayload = previa.itens.map((it) => {
        const escolhido = casamentoPorItem[it.numero_item];
        const produtoId = escolhido && escolhido !== '__NOVO__' ? escolhido : null;
        const precoTexto = precoVendaNovoPorItem[it.numero_item] ?? '';
        const precoNum = Number(precoTexto.replace(/\./g, '').replace(',', '.'));
        const precoVendaCentavos = Number.isFinite(precoNum) && precoNum > 0 ? Math.round(precoNum * 100) : it.preco_venda_sugerido_centavos;

        return {
          descricao: (nomeNovoPorItem[it.numero_item] ?? it.nome_exibicao ?? it.descricao).trim() || it.descricao,
          codigo_produto: it.codigo_produto,
          ean: it.ean,
          quantidade: it.quantidade,
          custo_real_unitario_centavos: it.custo_real_unitario_centavos,
          brinde: it.brinde ?? false,
          preco_venda_centavos: produtoId ? null : precoVendaCentavos,
          produto_id: produtoId
        };
      });

      const resp = await apiFetch<ConfirmacaoResposta>('/documento-compra/confirmar', token, {
        method: 'POST',
        body: JSON.stringify({
          tipo_documento: previa.tipo_documento,
          numero_pedido: previa.documento.numero_pedido,
          chave_acesso: previa.documento.chave_acesso,
          numero_nota: previa.documento.numero_nota,
          ciclo: previa.documento.ciclo,
          data_emissao: previa.documento.data,
          marca_id: marcaId,
          criar_boletos: criarBoletos,
          duplicatas: previa.documento.duplicatas,
          itens: itensPayload
        })
      });

      notificarAlteracao();
      if (resp.ja_importada) {
        acoes.avisar('Este documento já havia sido importado e já entrou no estoque.');
      } else {
        const partes = [
          `${previa.rotulo_documento} importado com custo real e já no estoque`,
          resp.produtos_criados > 0 ? `${resp.produtos_criados} produto(s) novo(s)` : null,
          resp.codigos_aprendidos > 0 ? `${resp.codigos_aprendidos} código(s) aprendido(s)` : null,
          resp.boletos_criados > 0 ? `${resp.boletos_criados} boleto(s) criado(s)` : null,
          resp.itens_custo_estimado ? `${resp.itens_custo_estimado} item(ns) com custo estimado pelo percentual da marca` : null,
          resp.itens_sem_custo ? `${resp.itens_sem_custo} item(ns) com custo desconhecido (sem percentual/preço para estimar)` : null
        ].filter(Boolean);
        acoes.avisar(`${partes.join(' · ')}.`);
      }

      navigate('/estoque');
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível concluir a importação do documento.');
    } finally {
      setConfirmando(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Breadcrumb + Cabeçalho */}
      <div className="flex flex-col gap-2">
        <nav aria-label="Navegação estrutural" className="flex items-center gap-2 text-meta text-ink-muted">
          <Link to="/pedidos" className="inline-flex items-center gap-1 hover:text-brand-primary transition-colors">
            <ArrowLeft className="h-3.5 w-3.5" />
            Pedidos às marcas
          </Link>
          <span>/</span>
          <span className="text-ink-secondary font-medium">Importar documento da compra</span>
        </nav>

        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-display font-bold text-ink-primary">Importar documento da compra</h1>
            <p className="text-body-md text-ink-secondary mt-0.5">
              Envie o documento que a marca liberou — NF-e em XML, DANFE em PDF ou extrato de pedido em PDF — que o sistema reconhece o tipo, grava o custo real de cada item, cria os boletos e dá entrada direto no estoque, sem conferência de caixa. Se algo vier diferente, registre a divergência no pedido.
            </p>
          </div>
          {previa && (
            <Button variant="outline" onClick={() => { setPrevia(null); setErro(null); }}>
              Escolher outro arquivo
            </Button>
          )}
        </div>
      </div>

      {erro && (
        <div className="p-3.5 rounded-md bg-status-alert-bg border border-status-alert/40 text-status-alert text-body-md font-medium flex items-center justify-between gap-3">
          <span>{erro}</span>
          <button type="button" onClick={() => setErro(null)} className="font-bold px-2">
            ✕
          </button>
        </div>
      )}

      {/* ETAPA 1: UPLOAD DO XML */}
      {!previa ? (
        <Card className="p-6 sm:p-10">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setArrastando(true);
            }}
            onDragLeave={() => setArrastando(false)}
            onDrop={aoSoltar}
            className={`rounded-lg border-2 border-dashed p-8 sm:p-12 text-center flex flex-col items-center gap-4 transition-colors ${
              arrastando ? 'border-brand-primary bg-brand-subtle/40' : 'border-border-strong bg-surface-base'
            }`}
          >
            <div className="w-14 h-14 rounded-full bg-brand-subtle text-brand-primary flex items-center justify-center">
              <FileCode2 className="h-7 w-7" />
            </div>
            <div className="max-w-md space-y-1">
              <h2 className="text-title-md font-bold text-ink-primary">
                Arraste o documento da compra aqui
              </h2>
              <p className="text-body-md text-ink-secondary">
                Aceita NF-e em <code>.xml</code>, DANFE em <code>.pdf</code> e extrato de pedido em <code>.pdf</code> — não precisa escolher o tipo, o sistema detecta pelo arquivo.
              </p>
            </div>

            <input
              ref={inputRef}
              type="file"
              accept=".pdf,.xml,application/pdf,application/xml,text/xml"
              onChange={aoSelecionar}
              className="hidden"
            />

            <Button size="lg" disabled={lendo} onClick={() => inputRef.current?.click()}>
              <Upload className="h-5 w-5" />
              {lendo ? 'Lendo documento...' : 'Selecionar documento da compra'}
            </Button>

            <p className="text-meta text-ink-muted max-w-lg">
              Privacidade: o texto do PDF é lido direto no seu navegador e nem o PDF nem o XML são guardados no servidor — salvamos apenas os produtos, custos reais e vencimentos. Seus dados pessoais do documento não são gravados.
            </p>
          </div>
        </Card>
      ) : (
        /* ETAPA 2: REVISÃO E CASAMENTO DE ITENS */
        <div className="flex flex-col gap-5">

          {previa.tipo_documento === 'DANFE_PDF' && !previa.ja_importada && (
            <div className="p-3.5 rounded-md bg-status-waiting-bg border border-status-waiting/30 text-meta text-status-waiting">
              <strong>Nota lida do PDF (DANFE):</strong> confira quantidades e valores abaixo antes de confirmar. Quando o portal também oferecer o arquivo XML, ele traz ainda mais detalhes (como o código de barras EAN).
            </div>
          )}

          {previa.ja_importada && (
            <div className="p-4 rounded-lg bg-status-reserved-bg border border-status-reserved/50 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-status-reserved">
                <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-body-md">Este documento já foi importado anteriormente</p>
                  <p className="text-meta">
                    Para proteger seu estoque e seus boletos contra duplicação, este pedido não será lançado duas vezes.
                  </p>
                </div>
              </div>
              {previa.compra_existente_id && (
                <Button onClick={() => navigate('/estoque')}>
                  <PackageCheck className="h-4 w-4" />
                  Ver no estoque
                </Button>
              )}
            </div>
          )}

          {/* Grid 2 colunas: Esquerda itens | Direita resumo + marca + boletos */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* ESQUERDA (8 cols): CASAMENTO DE ITENS */}
            <Card className="lg:col-span-8 overflow-hidden">
              <CardHeader className="border-b border-border-hairline pb-4">
                <CardTitle>Revisar produtos do documento ({previa.itens.length})</CardTitle>
                <CardDescription>
                  Documento reconhecido: <strong>{previa.rotulo_documento}</strong>. Confirme qual produto do seu catálogo corresponde a cada item. Itens sem correspondência serão cadastrados automaticamente com o código da revista. Brindes entram com custo zero.
                </CardDescription>
              </CardHeader>

              <div className="divide-y divide-border-hairline">
                {previa.itens.map((it) => {
                  const selecionado = casamentoPorItem[it.numero_item] ?? '__NOVO__';
                  const ehNovo = selecionado === '__NOVO__';
                  const prodSelecionado = !ehNovo ? previa.produtos.find((p) => p.id === selecionado) : null;
                  const encomendasAguardando = prodSelecionado?.encomendas_aguardando ?? 0;

                  return (
                    <div key={it.numero_item} className="p-4 flex flex-col gap-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-body-md font-bold text-ink-primary">
                              {it.quantidade}x {it.nome_exibicao ?? it.descricao}
                            </span>
                            {it.origem_nome === 'CATALOGO' && (
                              <Badge variant="available">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Nome do catálogo pelo código
                              </Badge>
                            )}
                            {it.nome_abreviado_sem_casamento && (
                              <Badge variant="reserved">
                                <AlertTriangle className="h-3.5 w-3.5" />
                                Nome abreviado do extrato — confira
                              </Badge>
                            )}
                            {it.sugestao_motivo === 'EAN' && selecionado === it.sugestao_produto_id && (
                              <Badge variant="available">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Match exato EAN
                              </Badge>
                            )}
                            {it.sugestao_motivo === 'CODIGO_PRODUTO' && selecionado === it.sugestao_produto_id && (
                              <Badge variant="available">Match código</Badge>
                            )}
                            {it.sugestao_motivo === 'NOME' && selecionado === it.sugestao_produto_id && (
                              <Badge variant="reserved">
                                <Sparkles className="h-3.5 w-3.5" />
                                Sugestão por nome
                              </Badge>
                            )}
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-secondary">
                            {it.codigo_produto && <span className="font-mono">Cód. revista: {it.codigo_produto}</span>}
                            {it.descricao_original && it.descricao_original !== (it.nome_exibicao ?? it.descricao) && (
                              <span>No documento: {it.descricao_original}</span>
                            )}
                            {it.ean && (
                              <span className="inline-flex items-center gap-1 font-mono text-status-available font-semibold">
                                <Barcode className="h-3.5 w-3.5" />
                                EAN {it.ean} (será aprendido)
                              </span>
                            )}
                            {encomendasAguardando > 0 && (
                              <Badge variant="reserved">
                                {encomendasAguardando} un. aguardando para clientes
                              </Badge>
                            )}
                          </div>
                        </div>

                        <div className="text-left sm:text-right shrink-0">
                          <p className="text-meta text-ink-muted">
                            {it.brinde || it.custo_real_unitario_centavos > 0 ? 'Custo real unitário' : 'Sem custo real no documento'}
                          </p>
                          <p className="text-title-md font-bold tabular-nums text-ink-primary">
                            {it.brinde || it.custo_real_unitario_centavos > 0
                              ? formatarReais(it.custo_real_unitario_centavos)
                              : it.custo_estimado_centavos != null
                                ? `${formatarReais(it.custo_estimado_centavos)} (estimado${it.custo_estimado_percentual != null ? `, comissão de ${String(it.custo_estimado_percentual).replace('.', ',')}%` : ''})`
                                : 'Custo desconhecido'}
                          </p>
                          {it.brinde && <p className="text-meta text-status-available font-semibold">Brinde da marca</p>}
                          {it.aviso_custo && <p className="text-meta text-status-alert max-w-xs">{it.aviso_custo}</p>}
                          {(it.frete_rateado_centavos ?? 0) > 0 && (
                            <p className="text-meta text-ink-muted tabular-nums">
                              inclui {formatarReais(it.frete_rateado_centavos ?? 0)} de frete
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Seletor de casamento ("É este aqui?") */}
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                        <label className={ehNovo ? 'sm:col-span-8 flex flex-col gap-1' : 'sm:col-span-12 flex flex-col gap-1'}>
                          <span className="text-meta font-semibold text-ink-secondary">Produto no seu catálogo:</span>
                          <select
                            value={selecionado}
                            onChange={(e) =>
                              setCasamentoPorItem((prev) => ({ ...prev, [it.numero_item]: e.target.value }))
                            }
                            className="w-full min-h-[42px] px-3 rounded-md border border-border-strong bg-surface-base text-body-md text-ink-primary"
                          >
                            <option value="__NOVO__">+ Criar como produto novo no catálogo</option>
                            {previa.produtos.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.nome}
                                {p.variante ? ` — ${p.variante}` : ''}
                                {p.codigo_revista ? ` (cód. ${p.codigo_revista})` : ''}
                              </option>
                            ))}
                          </select>
                        </label>

                        {ehNovo && (
                          <label className="sm:col-span-12 flex flex-col gap-1">
                            <span className="text-meta font-semibold text-ink-secondary">
                              Nome do produto novo{it.nome_abreviado_sem_casamento ? ' (veio abreviado do extrato, ajuste se quiser)' : ''}:
                            </span>
                            <input
                              type="text"
                              value={nomeNovoPorItem[it.numero_item] ?? it.nome_exibicao ?? it.descricao}
                              onChange={(e) =>
                                setNomeNovoPorItem((prev) => ({ ...prev, [it.numero_item]: e.target.value }))
                              }
                              className="w-full min-h-[42px] px-3 rounded-md border border-border-strong bg-surface-base text-body-md text-ink-primary"
                            />
                          </label>
                        )}
                        {ehNovo && (
                          <label className="sm:col-span-4 flex flex-col gap-1">
                            <span className="text-meta font-semibold text-ink-secondary">Preço de venda (R$):</span>
                            <input
                              type="text"
                              value={precoVendaNovoPorItem[it.numero_item] ?? ''}
                              onChange={(e) =>
                                setPrecoVendaNovoPorItem((prev) => ({ ...prev, [it.numero_item]: e.target.value }))
                              }
                              placeholder="0,00"
                              className="w-full min-h-[42px] px-3 rounded-md border border-border-strong bg-surface-base text-body-md font-semibold tabular-nums text-ink-primary"
                            />
                          </label>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>

            {/* DIREITA (4 cols): RESUMO, MARCA, BOLETOS E CONFIRMAR */}
            <aside className="lg:col-span-4 flex flex-col gap-4 lg:sticky lg:top-20">
              <Card>
                <CardHeader>
                  <CardTitle>Resumo do documento</CardTitle>
                  <CardDescription>
                    {previa.rotulo_documento}
                    {previa.documento.numero_pedido ? ` · pedido ${previa.documento.numero_pedido}` : ''}
                    {previa.documento.numero_nota ? ` · NF ${previa.documento.numero_nota}` : ''}
                    {previa.documento.ciclo ? ` · ciclo ${previa.documento.ciclo}` : ''}
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-meta font-bold text-ink-primary">Marca da compra *</span>
                    <select
                      value={marcaId}
                      onChange={(e) => setMarcaId(e.target.value)}
                      className="w-full min-h-[42px] px-3 rounded-md border border-border-strong bg-surface-base text-body-md text-ink-primary"
                    >
                      <option value="">Selecione a marca...</option>
                      {previa.marcas.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.nome}
                        </option>
                      ))}
                    </select>
                  </label>

                  <dl className="divide-y divide-border-hairline text-body-md pt-1">
                    <div className="py-2 flex justify-between">
                      <dt className="text-ink-secondary">Data do documento</dt>
                      <dd className="font-medium">{formatarData(previa.documento.data)}</dd>
                    </div>
                    <div className="py-2 flex justify-between">
                      <dt className="text-ink-secondary">Produtos</dt>
                      <dd className="tabular-nums">{formatarReais(previa.documento.total_produtos_centavos)}</dd>
                    </div>
                    {previa.documento.lucro_sugerido_centavos != null && (
                      <div className="py-2 flex justify-between">
                        <dt className="text-ink-secondary">Lucro sugerido</dt>
                        <dd className="tabular-nums text-status-available">{formatarReais(previa.documento.lucro_sugerido_centavos)}</dd>
                      </div>
                    )}
                    <div className="py-2 flex justify-between font-bold text-title-md">
                      <dt>Total a pagar</dt>
                      <dd className="tabular-nums">{formatarReais(previa.documento.valor_total_centavos)}</dd>
                    </div>
                  </dl>
                </CardContent>
              </Card>

              {previa.documento.duplicatas.length > 0 && (
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Receipt className="h-4 w-4 text-brand-primary" />
                      Boletos detectados ({previa.documento.duplicatas.length})
                    </CardTitle>
                    <CardDescription>Extraídos do documento para acompanhar o vencimento.</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    <ul className="divide-y divide-border-hairline text-meta">
                      {previa.documento.duplicatas.map((d) => (
                        <li key={d.numero} className="py-2 flex items-center justify-between gap-2">
                          <span>Parcela {d.numero} · vence em {formatarData(d.vencimento)}</span>
                          <strong className="tabular-nums text-ink-primary">{formatarReais(d.valor_centavos)}</strong>
                        </li>
                      ))}
                    </ul>
                    <label className="flex items-center gap-2.5 text-meta font-semibold text-ink-primary cursor-pointer">
                      <input
                        type="checkbox"
                        checked={criarBoletos}
                        onChange={(e) => setCriarBoletos(e.target.checked)}
                        className="w-4 h-4 accent-brand-primary"
                      />
                      <span>Criar estes boletos em Contas a Pagar</span>
                    </label>
                  </CardContent>
                </Card>
              )}

              <Button
                size="lg"
                className="w-full"
                disabled={confirmando || previa.ja_importada || !marcaId}
                onClick={() => void confirmarImportacao()}
              >
                <PackageCheck className="h-5 w-5" />
                {confirmando ? 'Importando documento...' : 'Confirmar e dar entrada no estoque'}
              </Button>
            </aside>
          </div>
        </div>
      )}
    </div>
  );
}
