import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Barcode, Camera, Check, Package, Smartphone, User } from 'lucide-react';
import { useSessao } from '../../app/SessaoContext';
import { formatarData } from '../../lib/api';
import { VisorLeituraHibrido } from '../../components/VisorLeituraHibrido';
import { PainelPareamentoDesktop } from '../../components/PainelPareamentoDesktop';
import { Badge } from '../../components/ui/badge';
import { FotoProduto } from '../../components/FotoProduto';

export interface ItemConferenciaDTO {
  item_compra_id: string;
  produto_id: string;
  produto_nome: string;
  produto_imagem_url?: string | null;
  variante: string | null;
  codigo_barras: string | null;
  destinacao: 'CLIENTE' | 'PRONTA_ENTREGA';
  cliente_id: string | null;
  cliente_nome: string | null;
  encomenda_id: string | null;
  item_conta_id: string | null;
  quantidade_pedida: number;
  quantidade_recebida: number;
  quantidade_cancelada_falta?: number;
  quantidade_pendente: number;
}

export interface CompraConferenciaDTO {
  compra_id: string;
  marca_id: string;
  marca_nome: string;
  numero_pedido: string | null;
  status: string;
  data_pedido: string;
  total_itens_pedidos: number;
  total_itens_recebidos: number;
  total_itens_cancelados_falta?: number;
  itens: ItemConferenciaDTO[];
}
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../components/ui/dialog';

type FiltroItens = 'todos' | 'pendentes' | 'concluidos';
type ModoLeitura = 'USB' | 'CELULAR' | 'CAMERA';

interface CompraResumo {
  id: string;
  marca_nome: string;
  numero_pedido: string | null;
  status: string;
  data_pedido: string;
}

export function ConferenciaCaixaPage() {
  const { id: compraIdParam } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { token, notificarAlteracao } = useSessao();

  const [comprasAbertas, setComprasAbertas] = useState<CompraResumo[]>([]);
  const [compraSelecionadaId, setCompraSelecionadaId] = useState<string | null>(compraIdParam ?? null);
  const [dados, setDados] = useState<CompraConferenciaDTO | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);

  const [filtro, setFiltro] = useState<FiltroItens>('todos');
  const [modoLeitura, setModoLeitura] = useState<ModoLeitura>('USB');
  const [codigoManual, setCodigoManual] = useState('');

  const [destinacaoAtiva, setDestinacaoAtiva] = useState<{
    item: ItemConferenciaDTO;
    destinacaoEscolhida: 'CLIENTE' | 'PRONTA_ENTREGA';
  } | null>(null);

  const [itemFalta, setItemFalta] = useState<ItemConferenciaDTO | null>(null);
  const [motivoFalta, setMotivoFalta] = useState('Produto esgotado no ciclo da marca');

  const authHeaders = useCallback(
    (comJson = false, idempotencyKey?: string): Record<string, string> => {
      const h: Record<string, string> = {};
      if (comJson) h['content-type'] = 'application/json';
      if (idempotencyKey) h['idempotency-key'] = idempotencyKey;
      if (token) h['authorization'] = `Bearer ${token}`;
      return h;
    },
    [token]
  );

  const mostrarSucesso = (msg: string, duracaoMs = 4000) => {
    setSucesso(msg);
    window.setTimeout(() => setSucesso((atual) => (atual === msg ? null : atual)), duracaoMs);
  };

  const carregarConferencia = useCallback(
    async (id: string) => {
      setCarregando(true);
      setErro(null);
      try {
        const res = await fetch(`/api/compras-marca/${id}/conferencia`, { headers: authHeaders() });
        if (!res.ok) {
          const errJson = await res.json().catch(() => null);
          throw new Error(errJson?.detail || 'Erro ao carregar detalhes da conferência.');
        }
        const json: CompraConferenciaDTO = await res.json();
        setDados(json);
      } catch (e) {
        setErro(e instanceof Error ? e.message : 'Falha de conexão ao carregar conferência.');
      } finally {
        setCarregando(false);
      }
    },
    [authHeaders]
  );

  useEffect(() => {
    let ativo = true;
    async function init() {
      setCarregando(true);
      try {
        const res = await fetch('/api/compras-marca', { headers: authHeaders() });
        if (res.ok && ativo) {
          const todas: CompraResumo[] = await res.json();
          const abertas = todas.filter(
            (c) => c.status === 'PEDIDO_REGISTRADO' || c.status === 'CONFERENCIA_EM_ANDAMENTO'
          );
          setComprasAbertas(abertas);
          const alvo = compraIdParam || abertas[0]?.id || null;
          setCompraSelecionadaId(alvo);
          if (alvo) {
            await carregarConferencia(alvo);
          } else {
            setDados(null);
            setCarregando(false);
          }
        } else if (compraIdParam && ativo) {
          setCompraSelecionadaId(compraIdParam);
          await carregarConferencia(compraIdParam);
        } else if (ativo) {
          setCarregando(false);
        }
      } catch {
        if (ativo) {
          setErro('Falha de conexão ao carregar pedidos.');
          setCarregando(false);
        }
      }
    }
    void init();
    return () => {
      ativo = false;
    };
  }, [compraIdParam, authHeaders, carregarConferencia]);

  const confirmarConferenciaItens = useCallback(
    async (
      itensParaConferir: Array<{
        item_compra_id: string;
        quantidade: number;
        destinacao?: 'CLIENTE' | 'PRONTA_ENTREGA';
        cliente_id?: string | null;
        item_conta_id?: string | null;
      }>,
      mensagemSucessoTexto?: string
    ) => {
      if (!dados) return;
      setSalvando(true);
      setErro(null);
      const idempotencyKey =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `idemp-conf-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

      try {
        const res = await fetch(`/api/compras-marca/${dados.compra_id}/conferencia`, {
          method: 'POST',
          headers: authHeaders(true, idempotencyKey),
          body: JSON.stringify({ idempotency_key: idempotencyKey, itens_conferidos: itensParaConferir })
        });
        if (!res.ok) {
          const errJson = await res.json().catch(() => null);
          throw new Error(errJson?.detail || 'Erro ao registrar conferência do item.');
        }
        mostrarSucesso(mensagemSucessoTexto || 'Item conferido com sucesso no estoque!');
        await carregarConferencia(dados.compra_id);
        notificarAlteracao();
      } catch (e) {
        setErro(e instanceof Error ? e.message : 'Falha de conexão ao salvar conferência.');
      } finally {
        setSalvando(false);
        setDestinacaoAtiva(null);
      }
    },
    [dados, authHeaders, carregarConferencia, notificarAlteracao]
  );

  const iniciarConferenciaDeItem = useCallback(
    (item: ItemConferenciaDTO) => {
      if (item.quantidade_pendente <= 0) {
        setErro(`Todas as unidades de "${item.produto_nome}" já foram conferidas.`);
        return;
      }
      if (item.destinacao === 'CLIENTE' && item.cliente_nome) {
        setDestinacaoAtiva({ item, destinacaoEscolhida: 'CLIENTE' });
      } else {
        void confirmarConferenciaItens(
          [{ item_compra_id: item.item_compra_id, quantidade: 1, destinacao: 'PRONTA_ENTREGA' }],
          `1x ${item.produto_nome} conferido para Pronta-Entrega.`
        );
      }
    },
    [confirmarConferenciaItens]
  );

  const handleCodigoLido = useCallback(
    (codigo: string) => {
      if (!dados) return;
      const limpo = codigo.trim().toUpperCase();
      if (!limpo) return;

      const itemEncontrado = dados.itens.find((it) => {
        if (it.quantidade_pendente <= 0) return false;
        if (it.codigo_barras && it.codigo_barras.trim().toUpperCase() === limpo) return true;
        return it.produto_nome.toUpperCase().includes(limpo);
      });

      if (!itemEncontrado) {
        setErro(`Produto "${codigo.trim()}" não possui unidades pendentes nesta caixa.`);
        return;
      }

      iniciarConferenciaDeItem(itemEncontrado);
    },
    [dados, iniciarConferenciaDeItem]
  );

  const confirmarFaltaItem = async () => {
    if (!dados || !itemFalta || !motivoFalta.trim()) return;
    setSalvando(true);
    setErro(null);
    const idempotencyKey =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `idemp-falta-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

    try {
      const res = await fetch(`/api/compras-marca/${dados.compra_id}/falta-fabrica`, {
        method: 'POST',
        headers: authHeaders(true, idempotencyKey),
        body: JSON.stringify({
          idempotency_key: idempotencyKey,
          item_compra_id: itemFalta.item_compra_id,
          quantidade_em_falta: itemFalta.quantidade_pendente,
          motivo: motivoFalta.trim()
        })
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(errJson?.detail || 'Erro ao registrar falta da marca.');
      }
      const data = await res.json();
      let msg = `Falta registrada para "${itemFalta.produto_nome}".`;
      if (data.obrigacao_contabil) {
        msg += ` Excedente gerado: ${data.obrigacao_contabil.excedente_formatado} a favor da cliente.`;
      }
      mostrarSucesso(msg, 6000);
      await carregarConferencia(dados.compra_id);
      notificarAlteracao();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha de conexão ao registrar falta.');
    } finally {
      setSalvando(false);
      setItemFalta(null);
    }
  };

  const totalPedidos = dados?.total_itens_pedidos ?? 0;
  const totalConcluidos = (dados?.total_itens_recebidos ?? 0) + (dados?.total_itens_cancelados_falta ?? 0);
  const porcentagem = totalPedidos > 0 ? Math.min(100, Math.round((totalConcluidos / totalPedidos) * 100)) : 0;
  const caixaConcluida = totalPedidos > 0 && totalConcluidos >= totalPedidos;

  const itensFiltrados = useMemo(() => {
    const lista = dados?.itens ?? [];
    if (filtro === 'pendentes') return lista.filter((it) => it.quantidade_pendente > 0);
    if (filtro === 'concluidos') return lista.filter((it) => it.quantidade_pendente === 0);
    return lista;
  }, [dados, filtro]);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <nav aria-label="Navegação estrutural" className="flex items-center gap-2 text-meta text-ink-muted">
          <Link to="/pedidos" className="inline-flex items-center gap-1 hover:text-brand-primary transition-colors">
            <ArrowLeft className="h-3.5 w-3.5" />
            Pedidos às marcas
          </Link>
          <span>/</span>
          <span className="text-ink-secondary font-medium">Conferência de caixa</span>
        </nav>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-display font-bold text-ink-primary">
              Conferir caixa da marca
            </h1>
            {dados && (
              <>
                <span className="text-title-md font-semibold text-ink-secondary">{dados.marca_nome}</span>
                {dados.numero_pedido && (
                  <span className="text-meta bg-surface-sunken px-2.5 py-0.5 rounded text-ink-secondary font-medium">
                    Ped: #{dados.numero_pedido}
                  </span>
                )}
                <Badge variant={caixaConcluida ? 'available' : 'default'}>
                  {caixaConcluida ? 'Totalmente conferida' : 'Em conferência'}
                </Badge>
              </>
            )}
          </div>

          {dados && (
            <div className="flex items-center gap-3">
              <div className="text-right">
                <p className="text-meta text-ink-secondary tabular-nums">
                  Progresso da Caixa: <strong className="text-ink-primary">{totalConcluidos}</strong> de{' '}
                  <strong className="text-ink-primary">{totalPedidos}</strong> itens ({porcentagem}%)
                </p>
              </div>
              <div className="w-36 h-3 rounded-full bg-surface-sunken border border-border-hairline overflow-hidden shrink-0">
                <div
                  className={`h-full transition-all duration-300 ${caixaConcluida ? 'bg-status-available' : 'bg-brand-primary'}`}
                  style={{ width: `${porcentagem}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {comprasAbertas.length > 1 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-meta text-ink-secondary">Trocar pedido:</span>
            {comprasAbertas.map((c) => (
              <Button
                key={c.id}
                size="sm"
                variant={compraSelecionadaId === c.id ? 'default' : 'outline'}
                onClick={() => navigate(`/pedidos/${c.id}/conferencia`)}
              >
                {c.marca_nome} {c.numero_pedido ? `#${c.numero_pedido}` : `(${formatarData(c.data_pedido)})`}
              </Button>
            ))}
          </div>
        )}
      </div>

      {erro && (
        <div className="p-3.5 rounded-md bg-status-reserved-bg border border-status-reserved/40 text-status-reserved text-body-md flex items-center justify-between gap-2">
          <span>{erro}</span>
          <button type="button" onClick={() => setErro(null)} className="font-bold px-2">
            ✕
          </button>
        </div>
      )}
      {sucesso && (
        <div className="p-3.5 rounded-md bg-status-available-bg border border-status-available/30 text-status-available text-body-md flex items-center justify-between gap-2">
          <span>{sucesso}</span>
          <button type="button" onClick={() => setSucesso(null)} className="font-bold px-2">
            ✕
          </button>
        </div>
      )}

      {carregando && !dados ? (
        <Card className="p-10 text-center text-ink-secondary">Carregando itens da caixa...</Card>
      ) : !dados ? (
        <Card className="p-10 text-center">
          <p className="text-body-md text-ink-secondary">Nenhum pedido aberto aguardando conferência no momento.</p>
          <Button className="mt-4" variant="outline" onClick={() => navigate('/pedidos')}>
            Ir para Pedidos às marcas
          </Button>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <Card className="lg:col-span-7 overflow-hidden">
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 border-b border-border-hairline pb-4">
              <div>
                <CardTitle>Itens esperados na caixa</CardTitle>
                <CardDescription>
                  Pedido em {formatarData(dados.data_pedido)} · Em casa = separados p/ clientes + pronta-entrega
                </CardDescription>
              </div>
              <div className="inline-flex rounded-md bg-surface-sunken p-0.5 border border-border-hairline">
                {(
                  [
                    ['todos', `Todos (${dados.itens.length})`],
                    ['pendentes', 'Faltam'],
                    ['concluidos', 'OK']
                  ] as const
                ).map(([id, rotulo]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setFiltro(id)}
                    className={`px-3 py-1 rounded text-meta font-semibold transition-colors ${
                      filtro === id ? 'bg-surface-raised text-ink-primary shadow-sm' : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    {rotulo}
                  </button>
                ))}
              </div>
            </CardHeader>

            <div className="divide-y divide-border-hairline">
              {itensFiltrados.length === 0 ? (
                <p className="p-8 text-center text-body-md text-ink-secondary">Nenhum item neste filtro.</p>
              ) : (
                itensFiltrados.map((it) => {
                  const jaCompleto = it.quantidade_pendente === 0;
                  return (
                    <div
                      key={it.item_compra_id}
                      className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        jaCompleto ? 'bg-surface-sunken/60 opacity-75' : ''
                      }`}
                    >
                      <div className="min-w-0 flex-1 flex items-start gap-3">
                        <FotoProduto url={it.produto_imagem_url} nome={it.produto_nome} />
                        <div className="min-w-0">
                        <p className="text-body-md font-bold text-ink-primary">
                          {it.produto_nome}
                          {it.variante && <span className="font-normal text-ink-secondary"> — {it.variante}</span>}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          {it.destinacao === 'CLIENTE' && it.cliente_nome ? (
                            <Badge variant="reserved">
                              <User className="h-3.5 w-3.5" />
                              {it.cliente_nome}
                            </Badge>
                          ) : (
                            <Badge variant="available">
                              <Package className="h-3.5 w-3.5" />
                              Pronta-Entrega
                            </Badge>
                          )}
                          <span className="text-meta tabular-nums text-ink-secondary">
                            Recebido: <strong>{it.quantidade_recebida}</strong> / {it.quantidade_pedida}
                          </span>
                          {it.codigo_barras && (
                            <span className="text-meta font-mono text-ink-muted">EAN {it.codigo_barras}</span>
                          )}
                        </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {Boolean(it.quantidade_cancelada_falta && it.quantidade_cancelada_falta > 0) && (
                          <Badge variant="alert">{it.quantidade_cancelada_falta} em falta</Badge>
                        )}
                        {jaCompleto ? (
                          <Badge variant="available">
                            <Check className="h-3.5 w-3.5" />
                            Concluído
                          </Badge>
                        ) : (
                          <>
                            <Button
                              size="sm"
                              variant="destructiveOutline"
                              disabled={salvando}
                              onClick={() => {
                                setItemFalta(it);
                                setMotivoFalta('Produto esgotado no ciclo da marca');
                              }}
                            >
                              Faltou
                            </Button>
                            <Button size="sm" disabled={salvando} onClick={() => iniciarConferenciaDeItem(it)}>
                              +1 Conferir
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </Card>

          <div className="lg:col-span-5 flex flex-col gap-4 lg:sticky lg:top-20">
            {destinacaoAtiva && (
              <Card className="border-2 border-brand-primary bg-surface-accent/50">
                <CardHeader>
                  <span className="text-meta font-bold uppercase tracking-wide text-brand-primary">
                    Destinação Obrigatória
                  </span>
                  <CardTitle>Para quem vai este frasco?</CardTitle>
                  <CardDescription>
                    <strong>{destinacaoAtiva.item.produto_nome}</strong>
                    {destinacaoAtiva.item.variante ? ` (${destinacaoAtiva.item.variante})` : ''}
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-2.5">
                  <label className="flex items-start gap-3 p-3 rounded-md bg-surface-raised border border-border-strong cursor-pointer hover:border-brand-primary">
                    <input
                      type="radio"
                      name="destinacao"
                      checked={destinacaoAtiva.destinacaoEscolhida === 'CLIENTE'}
                      onChange={() => setDestinacaoAtiva({ ...destinacaoAtiva, destinacaoEscolhida: 'CLIENTE' })}
                      className="mt-1 w-4 h-4 accent-brand-primary"
                    />
                    <div>
                      <span className="block text-label-strong text-ink-primary">
                        Separar para {destinacaoAtiva.item.cliente_nome} (Recomendado)
                      </span>
                      <span className="block text-meta text-ink-secondary">
                        Entra no estoque físico como reservado para esta cliente.
                      </span>
                    </div>
                  </label>

                  <label className="flex items-start gap-3 p-3 rounded-md bg-surface-raised border border-border-strong cursor-pointer hover:border-brand-primary">
                    <input
                      type="radio"
                      name="destinacao"
                      checked={destinacaoAtiva.destinacaoEscolhida === 'PRONTA_ENTREGA'}
                      onChange={() => setDestinacaoAtiva({ ...destinacaoAtiva, destinacaoEscolhida: 'PRONTA_ENTREGA' })}
                      className="mt-1 w-4 h-4 accent-brand-primary"
                    />
                    <div>
                      <span className="block text-label-strong text-ink-primary">
                        Colocar na Pronta-Entrega livre
                      </span>
                      <span className="block text-meta text-ink-secondary">
                        Fica disponível na estante para qualquer venda imediata.
                      </span>
                    </div>
                  </label>

                  <div className="flex gap-2 pt-2">
                    <Button
                      className="flex-1"
                      disabled={salvando}
                      onClick={() => {
                        const it = destinacaoAtiva.item;
                        const dest = destinacaoAtiva.destinacaoEscolhida;
                        void confirmarConferenciaItens(
                          [
                            {
                              item_compra_id: it.item_compra_id,
                              quantidade: 1,
                              destinacao: dest,
                              cliente_id: dest === 'CLIENTE' ? it.cliente_id : null,
                              item_conta_id: dest === 'CLIENTE' ? it.item_conta_id : null
                            }
                          ],
                          dest === 'CLIENTE'
                            ? `1x ${it.produto_nome} separado para ${it.cliente_nome}.`
                            : `1x ${it.produto_nome} adicionado à Pronta-Entrega.`
                        );
                      }}
                    >
                      {salvando ? 'Confirmando...' : 'Confirmar destinação'}
                    </Button>
                    <Button variant="ghost" disabled={salvando} onClick={() => setDestinacaoAtiva(null)}>
                      Cancelar
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader>
                <CardTitle>Leitura de Código de Barras</CardTitle>
                <CardDescription>Bipe pelo celular pareado, leitor USB ou câmera deste aparelho.</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setModoLeitura((atual) => (atual === 'CAMERA' ? 'USB' : 'CAMERA'))}
                      className={`min-h-[44px] px-3 py-2 rounded-md border text-meta font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                        modoLeitura === 'CAMERA'
                          ? 'bg-surface-sunken border-border-strong text-ink-primary'
                          : 'bg-brand-primary border-brand-primary text-ink-inverse hover:bg-brand-hover'
                      }`}
                    >
                      <Camera className="h-4 w-4 shrink-0" />
                      <span>{modoLeitura === 'CAMERA' ? 'Ocultar Câmera' : 'Abrir câmera para bipar a caixa'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setModoLeitura((atual) => (atual === 'CELULAR' ? 'USB' : 'CELULAR'))}
                      className={`min-h-[44px] px-3 py-2 rounded-md border text-meta font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                        modoLeitura === 'CELULAR'
                          ? 'bg-surface-sunken border-border-strong text-ink-primary'
                          : 'bg-surface-raised border-brand-primary text-brand-primary hover:bg-brand-subtle'
                      }`}
                    >
                      <Smartphone className="h-4 w-4 shrink-0" />
                      <span>{modoLeitura === 'CELULAR' ? 'Parar de usar o celular' : 'Usar o celular'}</span>
                    </button>
                  </div>

                  {modoLeitura !== 'USB' && (
                    <button
                      type="button"
                      onClick={() => setModoLeitura('USB')}
                      className="text-meta text-ink-secondary hover:text-ink-primary inline-flex items-center gap-1.5 self-start"
                    >
                      <Barcode className="h-3.5 w-3.5" />
                      <span>Usar leitor USB / digitação manual</span>
                    </button>
                  )}
                </div>

                {modoLeitura === 'USB' && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleCodigoLido(codigoManual);
                      setCodigoManual('');
                    }}
                    className="flex gap-2"
                  >
                    <input
                      type="text"
                      autoFocus
                      value={codigoManual}
                      onChange={(e) => setCodigoManual(e.target.value)}
                      placeholder="Bipe no leitor USB ou digite código/nome..."
                      className="flex-1 min-h-[44px] px-3 rounded-md border border-border-strong bg-surface-base text-body-md focus:outline-none focus:ring-2 focus:ring-brand-primary"
                    />
                    <Button type="submit" disabled={!codigoManual.trim() || salvando}>
                      Conferir
                    </Button>
                  </form>
                )}

                {modoLeitura === 'CELULAR' && (
                  <PainelPareamentoDesktop sessionToken={token ?? undefined} onCodigoLido={handleCodigoLido} />
                )}

                {modoLeitura === 'CAMERA' && (
                  <VisorLeituraHibrido
                    autoStart={true}
                    placeholderManual="Digite código de barras ou parte do nome..."
                    onCodigoLido={handleCodigoLido}
                  />
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      <Dialog open={!!itemFalta} onOpenChange={(open) => !open && !salvando && setItemFalta(null)}>
        <DialogContent aria-label="Registrar falta de fábrica">
          <DialogHeader>
            <DialogTitle className="text-status-alert flex items-center gap-2">
              <AlertTriangle className="h-5 w-5" />
              Registrar falta da marca
            </DialogTitle>
            <DialogDescription>
              {itemFalta && (
                <>
                  Declarar falta definitiva de <strong>{itemFalta.quantidade_pendente}x {itemFalta.produto_nome}</strong>.
                  {itemFalta.cliente_nome
                    ? ` A conta de ${itemFalta.cliente_nome} será ajustada automaticamente (gerando excedente se já houver pagamento).`
                    : ' O saldo aguardado será cancelado sem entrar no estoque físico.'}
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="mt-3">
            <label htmlFor="motivoFalta" className="block text-meta font-bold text-ink-primary mb-1">
              Motivo (obrigatório):
            </label>
            <textarea
              id="motivoFalta"
              rows={3}
              value={motivoFalta}
              onChange={(e) => setMotivoFalta(e.target.value)}
              className="w-full p-3 rounded-md border border-border-strong bg-surface-base text-body-md focus:outline-none focus:ring-2 focus:ring-brand-primary"
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" disabled={salvando} onClick={() => setItemFalta(null)}>
              Cancelar
            </Button>
            <Button variant="destructive" disabled={salvando || !motivoFalta.trim()} onClick={() => void confirmarFaltaItem()}>
              {salvando ? 'Registrando...' : 'Confirmar falta'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
