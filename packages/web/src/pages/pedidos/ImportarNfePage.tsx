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
  codigo_produto: string;
  ean: string | null;
  descricao: string;
  quantidade: number;
  valor_unitario_centavos: number;
  valor_total_centavos: number;
  desconto_centavos: number;
  frete_rateado_centavos: number;
  custo_real_unitario_centavos: number;
  sugestao_produto_id: string | null;
  sugestao_confianca: 'ALTA' | 'MEDIA' | null;
  sugestao_motivo: 'EAN' | 'CODIGO_PRODUTO' | 'NOME' | null;
  preco_venda_sugerido_centavos: number;
  brinde?: boolean;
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
  origem?: 'XML' | 'PDF';
  ja_importada: boolean;
  compra_existente_id: string | null;
  nota: {
    chave_acesso: string;
    numero: string;
    serie: string;
    data_emissao: string;
    emitente_nome: string;
    emitente_fantasia: string | null;
    total_produtos_centavos: number;
    frete_centavos: number;
    desconto_centavos: number;
    outras_despesas_centavos: number;
    valor_total_nota_centavos: number;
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

export function ImportarNfePage() {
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

  const processarArquivo = async (arquivo: File | undefined) => {
    if (!arquivo) return;
    setErro(null);
    setLendo(true);
    try {
      const ehPdf = arquivo.name.toLowerCase().endsWith('.pdf') || arquivo.type === 'application/pdf';
      const payload = ehPdf ? { texto_pdf: await extrairLinhasDoPdf(arquivo) } : { xml: await arquivo.text() };

      const resp = await apiFetch<PreviaResposta>('/nfe/previa', token, {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      setPrevia(resp);
      setMarcaId(resp.marca_sugerida_id || resp.marcas[0]?.id || '');
      setCriarBoletos(resp.nota.duplicatas.length > 0);

      const mapaCasamento: Record<number, string> = {};
      const mapaPrecos: Record<number, string> = {};
      for (const it of resp.itens) {
        mapaCasamento[it.numero_item] = it.sugestao_produto_id ?? '__NOVO__';
        mapaPrecos[it.numero_item] = (it.preco_venda_sugerido_centavos / 100).toFixed(2).replace('.', ',');
      }
      setCasamentoPorItem(mapaCasamento);
      setPrecoVendaNovoPorItem(mapaPrecos);
    } catch (e) {
      setPrevia(null);
      setErro(e instanceof Error ? e.message : 'Não foi possível ler este arquivo XML.');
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
      setErro('Escolha a marca desta NF-e antes de confirmar.');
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
          descricao: it.descricao,
          codigo_produto: it.codigo_produto,
          ean: it.ean,
          quantidade: it.quantidade,
          custo_real_unitario_centavos: it.custo_real_unitario_centavos,
          brinde: it.brinde ?? false,
          preco_venda_centavos: produtoId ? null : precoVendaCentavos,
          produto_id: produtoId
        };
      });

      const resp = await apiFetch<ConfirmacaoResposta>('/nfe/confirmar', token, {
        method: 'POST',
        body: JSON.stringify({
          chave_acesso: previa.nota.chave_acesso,
          numero_nota: previa.nota.numero,
          data_emissao: previa.nota.data_emissao,
          marca_id: marcaId,
          criar_boletos: criarBoletos,
          duplicatas: previa.nota.duplicatas,
          itens: itensPayload
        })
      });

      notificarAlteracao();
      if (resp.ja_importada) {
        acoes.avisar('Esta NF-e já havia sido importada. Abrindo a conferência da caixa existente.');
      } else {
        const partes = [
          'NF-e importada com custo real',
          resp.produtos_criados > 0 ? `${resp.produtos_criados} produto(s) novo(s)` : null,
          resp.codigos_aprendidos > 0 ? `${resp.codigos_aprendidos} código(s) aprendido(s)` : null,
          resp.boletos_criados > 0 ? `${resp.boletos_criados} boleto(s) criado(s)` : null
        ].filter(Boolean);
        acoes.avisar(`${partes.join(' · ')}.`);
      }

      navigate(`/pedidos/${resp.compra_id}/conferencia`);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível concluir a importação da NF-e.');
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
          <span className="text-ink-secondary font-medium">Importar NF-e (PDF ou XML)</span>
        </nav>

        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-display font-bold text-ink-primary">Importar NF-e da marca</h1>
            <p className="text-body-md text-ink-secondary mt-0.5">
              Lê o PDF (DANFE) ou XML da nota para gravar custo real (com frete rateado), aprender códigos e pré-preencher a conferência da caixa.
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
                Arraste o PDF (DANFE) ou XML da NF-e aqui
              </h2>
              <p className="text-body-md text-ink-secondary">
                Aceita o <code>.pdf</code> (DANFE) ou o <code>.xml</code> que a Natura, Eudora, O Boticário ou outra marca libera no portal da consultora ou envia por e-mail.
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
              {lendo ? 'Lendo nota fiscal...' : 'Selecionar PDF ou XML'}
            </Button>

            <p className="text-meta text-ink-muted max-w-lg">
              Privacidade: o texto do PDF é lido direto no seu navegador e nem o PDF nem o XML são guardados no servidor — salvamos apenas os produtos, custos reais e vencimentos.
            </p>
          </div>
        </Card>
      ) : (
        /* ETAPA 2: REVISÃO E CASAMENTO DE ITENS */
        <div className="flex flex-col gap-5">
          {previa.origem === 'PDF' && !previa.ja_importada && (
            <div className="p-3.5 rounded-md bg-status-waiting-bg border border-status-waiting/30 text-meta text-status-waiting">
              <strong>Nota lida do PDF (DANFE):</strong> confira quantidades e valores abaixo antes de confirmar. Quando o portal também oferecer o arquivo XML, ele traz ainda mais detalhes (como o código de barras EAN).
            </div>
          )}

          {previa.ja_importada && (
            <div className="p-4 rounded-lg bg-status-reserved-bg border border-status-reserved/50 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-status-reserved">
                <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-body-md">Esta NF-e já foi importada anteriormente</p>
                  <p className="text-meta">
                    Para proteger seu estoque e seus boletos contra duplicação, esta nota não será lançada duas vezes.
                  </p>
                </div>
              </div>
              {previa.compra_existente_id && (
                <Button onClick={() => navigate(`/pedidos/${previa.compra_existente_id}/conferencia`)}>
                  <PackageCheck className="h-4 w-4" />
                  Abrir conferência existente
                </Button>
              )}
            </div>
          )}

          {/* Grid 2 colunas: Esquerda itens | Direita resumo + marca + boletos */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* ESQUERDA (8 cols): CASAMENTO DE ITENS */}
            <Card className="lg:col-span-8 overflow-hidden">
              <CardHeader className="border-b border-border-hairline pb-4">
                <CardTitle>Revisar produtos da nota ({previa.itens.length})</CardTitle>
                <CardDescription>
                  Confirme qual produto do seu catálogo corresponde a cada item. Itens sem correspondência serão cadastrados automaticamente com o código da nota.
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
                              {it.quantidade}x {it.descricao}
                            </span>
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
                            {it.codigo_produto && <span className="font-mono">Cód. nota: {it.codigo_produto}</span>}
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
                            {it.custo_real_unitario_centavos > 0 ? 'Custo real unitário' : 'Sem custo real no documento'}
                          </p>
                          <p className="text-title-md font-bold tabular-nums text-ink-primary">
                            {it.custo_real_unitario_centavos > 0
                              ? formatarReais(it.custo_real_unitario_centavos)
                              : it.custo_estimado_centavos != null
                                ? `${formatarReais(it.custo_estimado_centavos)} (estimado${it.custo_estimado_percentual != null ? `, comissão de ${String(it.custo_estimado_percentual).replace('.', ',')}%` : ''})`
                                : 'Custo desconhecido'}
                          </p>
                          {it.aviso_custo && <p className="text-meta text-status-alert max-w-xs">{it.aviso_custo}</p>}
                          {it.frete_rateado_centavos > 0 && (
                            <p className="text-meta text-ink-muted tabular-nums">
                              inclui {formatarReais(it.frete_rateado_centavos)} de frete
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
                  <CardTitle>Resumo da NF-e</CardTitle>
                  <CardDescription>
                    {previa.nota.emitente_fantasia || previa.nota.emitente_nome} · NF {previa.nota.numero || '—'} (série {previa.nota.serie})
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-meta font-bold text-ink-primary">Marca do pedido *</span>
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
                      <dt className="text-ink-secondary">Emissão</dt>
                      <dd className="font-medium">{formatarData(previa.nota.data_emissao)}</dd>
                    </div>
                    <div className="py-2 flex justify-between">
                      <dt className="text-ink-secondary">Produtos</dt>
                      <dd className="tabular-nums">{formatarReais(previa.nota.total_produtos_centavos)}</dd>
                    </div>
                    {previa.nota.frete_centavos > 0 && (
                      <div className="py-2 flex justify-between">
                        <dt className="text-ink-secondary">Frete (rateado)</dt>
                        <dd className="tabular-nums">+ {formatarReais(previa.nota.frete_centavos)}</dd>
                      </div>
                    )}
                    {previa.nota.desconto_centavos > 0 && (
                      <div className="py-2 flex justify-between">
                        <dt className="text-ink-secondary">Descontos</dt>
                        <dd className="tabular-nums text-status-available">− {formatarReais(previa.nota.desconto_centavos)}</dd>
                      </div>
                    )}
                    <div className="py-2 flex justify-between font-bold text-title-md">
                      <dt>Total da nota</dt>
                      <dd className="tabular-nums">{formatarReais(previa.nota.valor_total_nota_centavos)}</dd>
                    </div>
                  </dl>
                </CardContent>
              </Card>

              {previa.nota.duplicatas.length > 0 && (
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Receipt className="h-4 w-4 text-brand-primary" />
                      Boletos detectados ({previa.nota.duplicatas.length})
                    </CardTitle>
                    <CardDescription>Extraídos das duplicatas da nota para acompanhar o vencimento.</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    <ul className="divide-y divide-border-hairline text-meta">
                      {previa.nota.duplicatas.map((d) => (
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
                {confirmando ? 'Importando NF-e...' : 'Confirmar e abrir conferência'}
              </Button>
            </aside>
          </div>
        </div>
      )}
    </div>
  );
}
