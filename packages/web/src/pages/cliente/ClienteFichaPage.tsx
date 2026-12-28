import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Edit3, Plus, Receipt, RotateCcw, ShoppingBag, Trash2 } from 'lucide-react';
import { useSessao } from '../../app/SessaoContext';
import { useAcoes } from '../../app/AcoesContext';
import { formatarData, formatarReais } from '../../lib/api';
import type { ClienteFichaDTO, ContaDTO } from '../../types/cliente';
import type { AlvoRecibo } from '../../types/recibo';
import { ReciboModal } from '../../components/ReciboModal';
import { BotaoMensagem } from '../../app/mensagens/BotaoMensagem';
import { valoresItens } from '../../app/mensagens/modelos';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../components/ui/dialog';
import { ContaCard } from './ContaCard';
import { contaConcluida, encomendaConcluida, separarAtivasEHistorico } from './classificacao';
import { FotoProduto } from '../../components/FotoProduto';
import { CancelarItemDialog, EstornoDialog, PagamentoDialog } from './ClienteDialogs';

export function ClienteFichaPage() {
  const { id: clienteId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { token, versaoDados, notificarAlteracao } = useSessao();
  const acoes = useAcoes();

  const [ficha, setFicha] = useState<ClienteFichaDTO | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);

  const [modoEdicao, setModoEdicao] = useState(false);
  const [editNome, setEditNome] = useState('');
  const [editTelefone, setEditTelefone] = useState('');
  const [editEndereco, setEditEndereco] = useState('');
  const [salvandoEdicao, setSalvandoEdicao] = useState(false);

  const [confirmandoExclusao, setConfirmandoExclusao] = useState(false);
  const [excluindo, setExcluindo] = useState(false);

  const [visaoSemAguardados, setVisaoSemAguardados] = useState<Record<string, boolean>>({});
  const [historicoContasAberto, setHistoricoContasAberto] = useState(false);
  const [historicoEncomendasAberto, setHistoricoEncomendasAberto] = useState(false);
  const [entregandoItemId, setEntregandoItemId] = useState<string | null>(null);
  const [entregandoContaId, setEntregandoContaId] = useState<string | null>(null);
  const [resolvendoExcedenteId, setResolvendoExcedenteId] = useState<string | null>(null);

  const [contaParaPagar, setContaParaPagar] = useState<ContaDTO | null>(null);
  const [valorPagamento, setValorPagamento] = useState('');
  const [formaPagamento, setFormaPagamento] = useState<'PIX' | 'DINHEIRO' | 'CARTAO' | 'CREDITO_CARTEIRA'>('PIX');
  const [taxaCartao, setTaxaCartao] = useState('');
  const [salvandoPagamento, setSalvandoPagamento] = useState(false);

  const [itemParaCancelar, setItemParaCancelar] = useState<{ contaId: string; itemId: string; nome: string } | null>(null);
  const [motivoCancelamento, setMotivoCancelamento] = useState('');
  const [cancelandoItem, setCancelandoItem] = useState(false);

  const [pagamentoParaEstornar, setPagamentoParaEstornar] = useState<{ id: string; valor: number } | null>(null);
  const [motivoEstorno, setMotivoEstorno] = useState('');
  const [estornandoPagamento, setEstornandoPagamento] = useState(false);

  const [ultimoPagamento, setUltimoPagamento] = useState<{
    valorCentavos: number;
    saldoCentavos: number;
    itens: Array<{ quantidade: number; produto_nome?: string }>;
    contaId?: string;
    pagamentoId?: string;
  } | null>(null);
  const [reciboAlvo, setReciboAlvo] = useState<AlvoRecibo | null>(null);

  const authHeaders = useCallback(
    (comJson = false): Record<string, string> => {
      const h: Record<string, string> = {};
      if (comJson) h['Content-Type'] = 'application/json';
      if (token) h['Authorization'] = `Bearer ${token}`;
      return h;
    },
    [token]
  );

  const carregarFicha = useCallback(async () => {
    if (!clienteId) return;
    setCarregando(true);
    setErro(null);
    try {
      const res = await fetch(`/api/clientes/${clienteId}`, { headers: authHeaders() });
      if (!res.ok) {
        const errorData = await res.json().catch(() => null);
        throw new Error(errorData?.detail || 'Não foi possível carregar a ficha da cliente.');
      }
      const data: ClienteFichaDTO = await res.json();
      setFicha(data);
      setEditNome(data.nome);
      setEditTelefone(data.telefone || '');
      setEditEndereco(data.endereco || '');
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Erro ao carregar dados.');
    } finally {
      setCarregando(false);
    }
  }, [clienteId, authHeaders]);

  useEffect(() => {
    void carregarFicha();
  }, [carregarFicha, versaoDados]);

  const mostrarSucesso = (msg: string) => {
    setSucesso(msg);
    window.setTimeout(() => setSucesso((atual) => (atual === msg ? null : atual)), 5000);
  };

  const resumo = useMemo(() => {
    if (!ficha) {
      return {
        totalAberto: 0,
        totalCobravelHoje: 0,
        totalPago: 0,
        itensProntos: 0,
        pagamentos: [] as Array<{ contaId: string; pag: NonNullable<ContaDTO['pagamentos']>[number] }>
      };
    }
    let totalAberto = 0;
    let totalCobravelHoje = 0;
    let totalPago = 0;
    let itensProntos = 0;
    const pagamentos: Array<{ contaId: string; pag: NonNullable<ContaDTO['pagamentos']>[number] }> = [];

    for (const c of ficha.contas) {
      totalAberto += Math.max(0, c.valor_total - c.total_pago);
      totalCobravelHoje += c.saldo_cobravel_hoje ?? 0;
      totalPago += c.total_pago;
      for (const it of c.itens ?? []) {
        if (it.status_entrega === 'RESERVADO_PRESENTE') itensProntos += it.quantidade;
      }
      for (const pag of c.pagamentos ?? []) {
        pagamentos.push({ contaId: c.id, pag });
      }
    }
    pagamentos.sort((a, b) => b.pag.data_pagamento.localeCompare(a.pag.data_pagamento));
    return { totalAberto, totalCobravelHoje, totalPago, itensProntos, pagamentos };
  }, [ficha]);

  const handleSalvarEdicao = async (e: FormEvent) => {
    e.preventDefault();
    if (!clienteId) return;
    const nomeLimpo = editNome.trim();
    if (!nomeLimpo) {
      setErro('O nome da cliente não pode estar vazio.');
      return;
    }
    setSalvandoEdicao(true);
    setErro(null);
    try {
      const res = await fetch(`/api/clientes/${clienteId}`, {
        method: 'PUT',
        headers: authHeaders(true),
        body: JSON.stringify({
          nome: nomeLimpo,
          telefone: editTelefone.trim() || null,
          endereco: editEndereco.trim() || null
        })
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => null);
        throw new Error(errorData?.detail || 'Erro ao atualizar dados da cliente.');
      }
      await carregarFicha();
      setModoEdicao(false);
      notificarAlteracao();
      mostrarSucesso('Dados da cliente atualizados.');
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Erro ao salvar alterações.');
    } finally {
      setSalvandoEdicao(false);
    }
  };

  const handleExcluirCliente = async () => {
    if (!clienteId) return;
    setExcluindo(true);
    setErro(null);
    try {
      const res = await fetch(`/api/clientes/${clienteId}`, { method: 'DELETE', headers: authHeaders() });
      if (!res.ok) {
        const errorData = await res.json().catch(() => null);
        throw new Error(
          errorData?.detail || 'Não foi possível excluir a cliente. Verifique se existem vendas ou encomendas vinculadas.'
        );
      }
      notificarAlteracao();
      acoes.avisar('Cliente excluída do cadastro.');
      navigate('/clientes');
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Erro ao excluir cliente.');
      setConfirmandoExclusao(false);
    } finally {
      setExcluindo(false);
    }
  };

  const handleEntregarItem = async (contaId: string, itemId: string) => {
    setEntregandoItemId(itemId);
    setErro(null);
    try {
      const res = await fetch(`/api/contas/${contaId}/itens/${itemId}/entregar`, {
        method: 'POST',
        headers: authHeaders()
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => null);
        throw new Error(errorData?.detail || 'Não foi possível confirmar a entrega do item.');
      }
      await carregarFicha();
      notificarAlteracao();
      mostrarSucesso('Entrega física do item confirmada e estoque baixado!');
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Erro ao confirmar entrega.');
    } finally {
      setEntregandoItemId(null);
    }
  };

  const handleEntregarTudo = async (contaId: string) => {
    setEntregandoContaId(contaId);
    setErro(null);
    try {
      const res = await fetch(`/api/contas/${contaId}/entregar-tudo`, {
        method: 'POST',
        headers: authHeaders()
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => null);
        throw new Error(errorData?.detail || 'Não foi possível confirmar a entrega de todos os itens.');
      }
      const data = await res.json().catch(() => null);
      await carregarFicha();
      notificarAlteracao();
      mostrarSucesso(data?.mensagem || 'Entrega física confirmada com sucesso!');
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Erro ao confirmar entrega.');
    } finally {
      setEntregandoContaId(null);
    }
  };

  const handleConfirmarCancelamentoItem = async (e: FormEvent) => {
    e.preventDefault();
    if (!itemParaCancelar || !motivoCancelamento.trim()) return;
    setCancelandoItem(true);
    setErro(null);
    try {
      const res = await fetch(`/api/contas/${itemParaCancelar.contaId}/itens/${itemParaCancelar.itemId}/cancelar`, {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({ motivo: motivoCancelamento.trim() })
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => null);
        throw new Error(errorData?.detail || 'Não foi possível cancelar o item da conta.');
      }
      const data = await res.json().catch(() => null);
      await carregarFicha();
      setItemParaCancelar(null);
      setMotivoCancelamento('');
      notificarAlteracao();
      mostrarSucesso(data?.mensagem || 'Item cancelado e reserva física liberada com sucesso!');
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Erro ao cancelar item.');
    } finally {
      setCancelandoItem(false);
    }
  };

  const handleRegistrarPagamento = async (e: FormEvent) => {
    e.preventDefault();
    if (!contaParaPagar) return;
    const valorFloat = parseFloat(valorPagamento.replace(',', '.'));
    if (Number.isNaN(valorFloat) || valorFloat <= 0) {
      setErro('Informe um valor de pagamento válido maior que zero.');
      return;
    }
    const valorCentavos = Math.round(valorFloat * 100);
    let taxaCentavos = 0;
    if (formaPagamento === 'CARTAO' && taxaCartao.trim()) {
      const taxaFloat = parseFloat(taxaCartao.replace(',', '.'));
      if (!Number.isNaN(taxaFloat) && taxaFloat > 0) taxaCentavos = Math.round(taxaFloat * 100);
    }

    setSalvandoPagamento(true);
    setErro(null);
    try {
      const res = await fetch(`/api/contas/${contaParaPagar.id}/pagamentos`, {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({
          valor_centavos: valorCentavos,
          forma_pagamento: formaPagamento,
          taxa_cartao_centavos: taxaCentavos
        })
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => null);
        throw new Error(errorData?.detail || 'Erro ao registrar pagamento.');
      }
      const dadosPagamento = await res.json().catch(() => null);
      setUltimoPagamento({
        valorCentavos,
        saldoCentavos: Math.max(0, contaParaPagar.valor_total - contaParaPagar.total_pago - valorCentavos),
        itens: contaParaPagar.itens ?? [],
        contaId: contaParaPagar.id,
        pagamentoId: dadosPagamento?.pagamento?.id
      });
      await carregarFicha();
      setContaParaPagar(null);
      setValorPagamento('');
      setTaxaCartao('');
      notificarAlteracao();
      mostrarSucesso('Pagamento registrado com sucesso!');
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Erro ao registrar pagamento.');
    } finally {
      setSalvandoPagamento(false);
    }
  };

  const handleEstornarPagamento = async (e: FormEvent) => {
    e.preventDefault();
    if (!pagamentoParaEstornar || !motivoEstorno.trim()) return;
    setEstornandoPagamento(true);
    setErro(null);
    try {
      const res = await fetch(`/api/pagamentos/${pagamentoParaEstornar.id}/estorno`, {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({ motivo: motivoEstorno.trim() })
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => null);
        throw new Error(errorData?.detail || 'Erro ao estornar pagamento.');
      }
      await carregarFicha();
      setPagamentoParaEstornar(null);
      setMotivoEstorno('');
      notificarAlteracao();
      mostrarSucesso('Pagamento estornado com sucesso e saldo reaberto!');
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Erro ao estornar pagamento.');
    } finally {
      setEstornandoPagamento(false);
    }
  };

  const handleResolverExcedente = async (excedenteId: string, acao: 'DEVOLVER_DINHEIRO' | 'CONVERTER_CREDITO') => {
    setResolvendoExcedenteId(excedenteId);
    setErro(null);
    try {
      const res = await fetch(`/api/excedentes/${excedenteId}/resolver`, {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({
          acao,
          motivo: acao === 'CONVERTER_CREDITO' ? 'Convertido em crédito na carteira' : 'Devolvido em dinheiro/Pix'
        })
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => null);
        throw new Error(errorData?.detail || 'Erro ao resolver excedente.');
      }
      await carregarFicha();
      notificarAlteracao();
      mostrarSucesso(
        acao === 'CONVERTER_CREDITO' ? 'Excedente guardado como crédito na carteira!' : 'Devolução de excedente registrada!'
      );
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Erro ao resolver excedente.');
    } finally {
      setResolvendoExcedenteId(null);
    }
  };

  if (carregando && !ficha) {
    return (
      <div className="py-16 flex flex-col items-center justify-center gap-3 text-ink-secondary">
        <span className="w-8 h-8 border-2 border-brand-primary border-t-transparent rounded-full animate-spin" />
        <p className="text-body-md">Abrindo ficha da cliente...</p>
      </div>
    );
  }

  if (!ficha) {
    return (
      <Card className="p-6 max-w-lg">
        <p className="text-body-md text-status-alert font-medium">{erro || 'Cliente não encontrada.'}</p>
        <div className="mt-4 flex gap-2">
          <Button variant="outline" onClick={() => navigate('/clientes')}>
            <ArrowLeft className="h-4 w-4" />
            Voltar para Clientes
          </Button>
          <Button onClick={() => void carregarFicha()}>Tentar de novo</Button>
        </div>
      </Card>
    );
  }

  // Issue #19: pendência na frente, histórico concluído recolhido (nada some).
  const contasSeparadas = separarAtivasEHistorico(ficha.contas, contaConcluida);
  const encomendasSeparadas = separarAtivasEHistorico(ficha.encomendas, encomendaConcluida);

  const renderConta = (conta: ContaDTO) => (
    <ContaCard
      key={conta.id}
      conta={conta}
      visaoSemAguardados={Boolean(visaoSemAguardados[conta.id])}
      entregandoItemId={entregandoItemId}
      entregandoContaId={entregandoContaId}
      resolvendoExcedenteId={resolvendoExcedenteId}
      onAlternarVisao={() => setVisaoSemAguardados((prev) => ({ ...prev, [conta.id]: !prev[conta.id] }))}
      onAbrirPagamento={(c, sugerido) => {
        setContaParaPagar(c);
        setValorPagamento((sugerido / 100).toFixed(2));
        setFormaPagamento('PIX');
        setTaxaCartao('');
      }}
      onEntregarItem={handleEntregarItem}
      onEntregarTudo={handleEntregarTudo}
      onSolicitarCancelamento={(alvo) => {
        setItemParaCancelar(alvo);
        setMotivoCancelamento('');
      }}
      onSolicitarEstorno={(alvo) => {
        setPagamentoParaEstornar(alvo);
        setMotivoEstorno('');
      }}
      onResolverExcedente={handleResolverExcedente}
      onAbrirRecibo={setReciboAlvo}
    />
  );

  const renderEncomenda = (enc: (typeof ficha.encomendas)[number]) => (
    <div key={enc.id} className="rounded-lg border border-border-hairline bg-surface-base p-4 flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-body-md font-bold text-ink-primary">{enc.descricao || 'Encomenda'}</p>
          <p className="text-meta text-ink-muted">Pedida em {formatarData(enc.criado_em)}</p>
        </div>
        <EncomendaStatusBadge status={enc.status} />
      </div>
      {enc.itens && enc.itens.length > 0 && (
        <div className="pt-2 border-t border-border-hairline divide-y divide-border-hairline/60">
          {enc.itens.map((it) => (
            <div key={it.id} className="py-1.5 flex items-center justify-between gap-2 text-body-md">
              <span className="flex items-center gap-2 min-w-0 text-ink-primary">
                <FotoProduto url={it.produto_imagem_url} nome={it.produto_nome} tamanho="sm" />
                <span className="truncate">
                  {it.quantidade}x {it.produto_nome || 'Produto'}
                  {it.variante ? <span className="text-ink-secondary"> ({it.variante})</span> : null}
                </span>
              </span>
              <span className="font-semibold tabular-nums text-ink-secondary shrink-0">
                {formatarReais(it.preco_unitario_centavos * it.quantidade)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const botaoHistorico = (rotulo: string, aberto: boolean, onAlternar: () => void) => (
    <button
      type="button"
      onClick={onAlternar}
      aria-expanded={aberto}
      className="w-full min-h-touch-target px-3 rounded-md border border-border-hairline bg-surface-sunken text-body-md font-semibold text-ink-secondary hover:text-ink-primary text-left"
    >
      {aberto ? '▾' : '▸'} {rotulo}
    </button>
  );

  return (
    <div className="flex flex-col gap-5" aria-label="Ficha da Cliente">
      <div className="flex flex-col gap-3">
        <nav aria-label="Navegação estrutural" className="flex items-center gap-2 text-meta text-ink-muted">
          <Link to="/clientes" className="inline-flex items-center gap-1 hover:text-brand-primary transition-colors">
            <ArrowLeft className="h-3.5 w-3.5" />
            Clientes
          </Link>
          <span>/</span>
          <span className="text-ink-secondary font-medium truncate">{ficha.nome}</span>
        </nav>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-display font-bold text-ink-primary truncate">{ficha.nome}</h1>
              {resumo.totalAberto > 0 ? (
                <Badge variant="alert">Em aberto: {formatarReais(resumo.totalAberto)}</Badge>
              ) : (
                <Badge variant="available">Sem pendências</Badge>
              )}
              {resumo.itensProntos > 0 && (
                <Badge variant="reserved">{resumo.itensProntos} item(ns) pronto(s) p/ entrega</Badge>
              )}
            </div>
            <p className="text-body-md text-ink-secondary mt-1">
              {[ficha.telefone_formatado || ficha.telefone, ficha.endereco].filter(Boolean).join(' · ') || 'Sem telefone ou endereço cadastrado'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <BotaoMensagem
              cliente={{ nome: ficha.nome, telefone: ficha.telefone }}
              valores={{
                valor: resumo.totalAberto > 0 ? formatarReais(resumo.totalAberto) : '',
                saldo: formatarReais(resumo.totalAberto),
                itens: valoresItens(ficha.encomendas.flatMap((e) => e.itens ?? []))
              }}
              categoriaSugerida={resumo.totalAberto > 0 ? 'LEMBRETE_VENCIMENTO' : 'GERAL'}
              rotulo="WhatsApp"
              variante="cobrar"
            />
            <Button variant="outline" onClick={() => acoes.novaEncomenda({ id: ficha.id, nome: ficha.nome })}>
              <Plus className="h-4 w-4" />
              Encomenda
            </Button>
            <Button onClick={() => acoes.novaVenda({ id: ficha.id, nome: ficha.nome })}>
              <ShoppingBag className="h-4 w-4" />
              Nova venda
            </Button>
          </div>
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

      {sucesso && (
        <div className="p-3.5 rounded-md bg-status-available-bg border border-status-available/30 text-status-available text-body-md font-medium flex flex-wrap items-center justify-between gap-2">
          <span>{sucesso}</span>
          <div className="flex items-center gap-2">
            {ultimoPagamento && (
              <BotaoMensagem
                cliente={{ nome: ficha.nome, telefone: ficha.telefone }}
                valores={{
                  valor: formatarReais(ultimoPagamento.valorCentavos),
                  saldo: formatarReais(ultimoPagamento.saldoCentavos),
                  itens: valoresItens(ultimoPagamento.itens)
                }}
                categoriaSugerida="AGRADECIMENTO_PAGAMENTO"
                rotulo="Agradecer no WhatsApp"
                variante="compacto"
              />
            )}
            <button
              type="button"
              onClick={() => {
                setSucesso(null);
                setUltimoPagamento(null);
              }}
              className="font-bold px-2"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {ultimoPagamento?.contaId && (
        <div className="p-3.5 rounded-md bg-surface-sunken border border-border-hairline flex flex-wrap items-center justify-between gap-3">
          <span className="text-body-md font-medium text-ink-primary">Quer mandar o recibo desse pagamento para a cliente?</span>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              onClick={() => setReciboAlvo({ contaId: ultimoPagamento.contaId!, pagamentoId: ultimoPagamento.pagamentoId })}
            >
              <Receipt className="h-4 w-4" />
              Gerar recibo
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setUltimoPagamento(null)}>
              Dispensar
            </Button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8">
          <Card className="overflow-hidden">
            <Tabs defaultValue="contas">
              <TabsList>
                <TabsTrigger value="contas">Contas e Entregas ({contasSeparadas.ativas.length})</TabsTrigger>
                <TabsTrigger value="encomendas">Encomendas ({encomendasSeparadas.ativas.length})</TabsTrigger>
                <TabsTrigger value="pagamentos">Pagamentos ({resumo.pagamentos.length})</TabsTrigger>
              </TabsList>

              <TabsContent value="contas" className="p-4 sm:p-5">
                {ficha.contas.length === 0 ? (
                  <div className="py-10 text-center text-ink-secondary">
                    <p className="text-body-md">Nenhuma conta ou compra registrada para esta cliente.</p>
                    <Button className="mt-4" onClick={() => acoes.novaVenda({ id: ficha.id, nome: ficha.nome })}>
                      + Registrar primeira venda
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-4">
                    {contasSeparadas.ativas.length === 0 ? (
                      <p className="text-body-md text-ink-secondary">
                        Nenhuma conta em aberto ou em andamento. As compras concluídas estão no histórico abaixo.
                      </p>
                    ) : (
                      contasSeparadas.ativas.map(renderConta)
                    )}
                    {contasSeparadas.historico.length > 0 && (
                      <>
                        {botaoHistorico(
                          `Histórico concluído (${contasSeparadas.historico.length}) — entregue e pago`,
                          historicoContasAberto,
                          () => setHistoricoContasAberto((v) => !v)
                        )}
                        {historicoContasAberto && contasSeparadas.historico.map(renderConta)}
                      </>
                    )}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="encomendas" className="p-4 sm:p-5">
                {ficha.encomendas.length === 0 ? (
                  <div className="py-10 text-center text-ink-secondary">
                    <p className="text-body-md">Nenhuma encomenda registrada para esta cliente.</p>
                    <Button className="mt-4" variant="outline" onClick={() => acoes.novaEncomenda({ id: ficha.id, nome: ficha.nome })}>
                      + Anotar encomenda
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {encomendasSeparadas.ativas.length === 0 ? (
                      <p className="text-body-md text-ink-secondary">
                        Nenhuma encomenda em andamento. As entregues e canceladas estão no histórico abaixo.
                      </p>
                    ) : (
                      encomendasSeparadas.ativas.map(renderEncomenda)
                    )}
                    {encomendasSeparadas.historico.length > 0 && (
                      <>
                        {botaoHistorico(
                          `Histórico (${encomendasSeparadas.historico.length}) — entregues e canceladas`,
                          historicoEncomendasAberto,
                          () => setHistoricoEncomendasAberto((v) => !v)
                        )}
                        {historicoEncomendasAberto && encomendasSeparadas.historico.map(renderEncomenda)}
                      </>
                    )}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="pagamentos" className="p-4 sm:p-5">
                {resumo.pagamentos.length === 0 ? (
                  <p className="py-10 text-center text-body-md text-ink-secondary">
                    Nenhum pagamento registrado ainda.
                  </p>
                ) : (
                  <div className="divide-y divide-border-hairline">
                    {resumo.pagamentos.map(({ contaId, pag }) => {
                      const isEstornado = pag.status === 'ESTORNADO';
                      return (
                        <div
                          key={pag.id}
                          className={`py-3 flex flex-wrap items-center justify-between gap-3 ${isEstornado ? 'opacity-60' : ''}`}
                        >
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={`text-body-lg font-bold tabular-nums ${isEstornado ? 'line-through text-ink-muted' : 'text-status-available'}`}>
                                {formatarReais(pag.valor_pago_centavos)}
                              </span>
                              <Badge variant="neutral">{pag.forma_pagamento}</Badge>
                              {isEstornado && <Badge variant="alert">Estornado</Badge>}
                            </div>
                            <p className="text-meta text-ink-secondary mt-0.5">
                              {formatarData(pag.data_pagamento)}
                              {pag.operador_nome ? ` · por ${pag.operador_nome}` : ''}
                              {pag.taxa_cartao_centavos > 0
                                ? ` · Taxa: ${formatarReais(pag.taxa_cartao_centavos)} (Líquido: ${formatarReais(pag.valor_liquido_centavos)})`
                                : ''}
                            </p>
                            {isEstornado && pag.motivo_estorno && (
                              <p className="text-meta text-status-alert italic">Motivo: {pag.motivo_estorno}</p>
                            )}
                          </div>

                          {!isEstornado && (
                            <div className="flex items-center gap-1.5">
                              <Button size="sm" variant="outline" onClick={() => setReciboAlvo({ contaId, pagamentoId: pag.id })}>
                                <Receipt className="h-3.5 w-3.5" />
                                Recibo
                              </Button>
                              <Button
                                size="sm"
                                variant="destructiveOutline"
                                onClick={() => {
                                  setPagamentoParaEstornar({ id: pag.id, valor: pag.valor_pago_centavos });
                                  setMotivoEstorno('');
                                }}
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                Estornar
                              </Button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </TabsContent>
            </Tabs>
          </Card>
        </div>

        <aside className="lg:col-span-4 flex flex-col gap-4 lg:sticky lg:top-20">
          <Card>
            <CardHeader>
              <CardTitle>Resumo Financeiro</CardTitle>
              <CardDescription>Situação consolidada de todas as compras</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex items-center justify-between text-body-md">
                <span className="text-ink-secondary">Total em aberto</span>
                <span className={`font-bold tabular-nums ${resumo.totalAberto > 0 ? 'text-status-alert' : 'text-ink-primary'}`}>
                  {formatarReais(resumo.totalAberto)}
                </span>
              </div>
              <div className="flex items-center justify-between text-body-md">
                <span className="text-ink-secondary">Cobrável hoje (já chegou)</span>
                <span className="font-semibold tabular-nums text-ink-primary">
                  {formatarReais(resumo.totalCobravelHoje)}
                </span>
              </div>
              <div className="flex items-center justify-between text-body-md">
                <span className="text-ink-secondary">Total já pago</span>
                <span className="font-semibold tabular-nums text-status-available">
                  {formatarReais(resumo.totalPago)}
                </span>
              </div>

              <div className="mt-1 p-3.5 rounded-md bg-status-available-bg border border-status-available/25">
                <p className="text-meta font-semibold text-status-available">Carteira de Crédito</p>
                <p className="text-title-lg font-bold tabular-nums text-status-available mt-0.5">
                  {formatarReais(ficha.saldo_credito_centavos)}
                </p>
                <p className="text-meta text-ink-secondary mt-0.5">
                  {ficha.saldo_credito_centavos > 0
                    ? 'Disponível para abater no próximo pagamento.'
                    : 'Sem crédito acumulado.'}
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <CardTitle>Dados da Cliente</CardTitle>
              {!modoEdicao && (
                <Button size="sm" variant="ghost" onClick={() => setModoEdicao(true)}>
                  <Edit3 className="h-3.5 w-3.5" />
                  Editar
                </Button>
              )}
            </CardHeader>
            <CardContent>
              {modoEdicao ? (
                <form onSubmit={handleSalvarEdicao} className="flex flex-col gap-3">
                  <div>
                    <label htmlFor="editNome" className="block text-meta font-semibold text-ink-primary mb-1">
                      Nome completo *
                    </label>
                    <input
                      id="editNome"
                      type="text"
                      required
                      value={editNome}
                      onChange={(e) => setEditNome(e.target.value)}
                      className="w-full min-h-[42px] px-3 rounded-md border border-border-strong bg-surface-base text-body-md"
                    />
                  </div>
                  <div>
                    <label htmlFor="editTel" className="block text-meta font-semibold text-ink-primary mb-1">
                      Telefone / WhatsApp
                    </label>
                    <input
                      id="editTel"
                      type="text"
                      value={editTelefone}
                      onChange={(e) => setEditTelefone(e.target.value)}
                      placeholder="(64) 99999-0000"
                      className="w-full min-h-[42px] px-3 rounded-md border border-border-strong bg-surface-base text-body-md"
                    />
                  </div>
                  <div>
                    <label htmlFor="editEnd" className="block text-meta font-semibold text-ink-primary mb-1">
                      Endereço de entrega
                    </label>
                    <input
                      id="editEnd"
                      type="text"
                      value={editEndereco}
                      onChange={(e) => setEditEndereco(e.target.value)}
                      placeholder="Ex: Rua das Flores, 123"
                      className="w-full min-h-[42px] px-3 rounded-md border border-border-strong bg-surface-base text-body-md"
                    />
                  </div>
                  <div className="flex gap-2 pt-1">
                    <Button type="submit" disabled={salvandoEdicao} className="flex-1">
                      {salvandoEdicao ? 'Salvando...' : 'Salvar'}
                    </Button>
                    <Button type="button" variant="ghost" disabled={salvandoEdicao} onClick={() => setModoEdicao(false)}>
                      Cancelar
                    </Button>
                  </div>
                </form>
              ) : (
                <dl className="flex flex-col gap-3 text-body-md">
                  <div>
                    <dt className="text-meta text-ink-muted">Telefone / WhatsApp</dt>
                    <dd className="font-medium text-ink-primary">{ficha.telefone_formatado || ficha.telefone || 'Não informado'}</dd>
                  </div>
                  <div>
                    <dt className="text-meta text-ink-muted">Endereço</dt>
                    <dd className="font-medium text-ink-primary">{ficha.endereco || 'Não informado'}</dd>
                  </div>
                  <div>
                    <dt className="text-meta text-ink-muted">Cadastro</dt>
                    <dd className="text-meta text-ink-secondary">{formatarData(ficha.criado_em)}</dd>
                  </div>
                </dl>
              )}
            </CardContent>
          </Card>

          <div className="px-1">
            <Button
              variant="ghost"
              size="sm"
              className="text-status-alert hover:text-status-alert hover:bg-status-alert-bg"
              onClick={() => setConfirmandoExclusao(true)}
            >
              <Trash2 className="h-4 w-4" />
              Excluir cliente do cadastro
            </Button>
          </div>
        </aside>
      </div>

      <PagamentoDialog
        conta={contaParaPagar}
        saldoCreditoCliente={ficha.saldo_credito_centavos}
        valor={valorPagamento}
        forma={formaPagamento}
        taxaCartao={taxaCartao}
        salvando={salvandoPagamento}
        onValorChange={setValorPagamento}
        onFormaChange={setFormaPagamento}
        onTaxaChange={setTaxaCartao}
        onSubmit={handleRegistrarPagamento}
        onClose={() => {
          setContaParaPagar(null);
          setValorPagamento('');
          setTaxaCartao('');
        }}
      />

      <CancelarItemDialog
        alvo={itemParaCancelar}
        motivo={motivoCancelamento}
        salvando={cancelandoItem}
        onMotivoChange={setMotivoCancelamento}
        onSubmit={handleConfirmarCancelamentoItem}
        onClose={() => {
          setItemParaCancelar(null);
          setMotivoCancelamento('');
        }}
      />

      <EstornoDialog
        alvo={pagamentoParaEstornar}
        motivo={motivoEstorno}
        salvando={estornandoPagamento}
        onMotivoChange={setMotivoEstorno}
        onSubmit={handleEstornarPagamento}
        onClose={() => {
          setPagamentoParaEstornar(null);
          setMotivoEstorno('');
        }}
      />

      <Dialog open={confirmandoExclusao} onOpenChange={(open) => !open && !excluindo && setConfirmandoExclusao(false)}>
        <DialogContent aria-label="Confirmar exclusão de cliente">
          <DialogHeader>
            <DialogTitle className="text-status-alert">Excluir {ficha.nome}?</DialogTitle>
            <DialogDescription>
              Esta ação não pode ser desfeita. Clientes com vendas ou encomendas vinculadas não podem ser excluídas.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" disabled={excluindo} onClick={() => setConfirmandoExclusao(false)}>
              Cancelar
            </Button>
            <Button variant="destructive" disabled={excluindo} onClick={handleExcluirCliente}>
              {excluindo ? 'Excluindo...' : 'Sim, excluir cliente'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ReciboModal alvo={reciboAlvo} onClose={() => setReciboAlvo(null)} apiBaseUrl="/api" sessionToken={token ?? undefined} />
    </div>
  );
}

function EncomendaStatusBadge({ status }: { status: string }) {
  if (status === 'RECEBIDO') return <Badge variant="available">Recebido da marca</Badge>;
  if (status === 'PARCIALMENTE_RECEBIDO') return <Badge variant="reserved">Chegou em parte</Badge>;
  if (status === 'CANCELADO') return <Badge variant="alert">Cancelado</Badge>;
  if (status === 'ENTREGUE') return <Badge variant="available">Entregue</Badge>;
  if (status === 'PEDIDO_FEITO') return <Badge variant="waiting">Pedido feito à marca</Badge>;
  return <Badge variant="waiting">Aguardando a marca</Badge>;
}
