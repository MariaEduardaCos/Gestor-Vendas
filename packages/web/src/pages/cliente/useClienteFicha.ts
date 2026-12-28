import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSessao } from '../../app/SessaoContext';
import { useAcoes } from '../../app/AcoesContext';
import { apiFetch } from '../../lib/api';
import type { ClienteFichaDTO, ContaDTO } from '../../types/cliente';
import type { AlvoRecibo } from '../../types/recibo';

export interface UltimoPagamentoInfo {
  valorCentavos: number;
  saldoCentavos: number;
  itens: Array<{ quantidade: number; produto_nome?: string }>;
  contaId?: string;
  pagamentoId?: string;
}

/**
 * Centraliza estado, carregamento e mutações da Ficha da Cliente (`/clientes/:id`)
 * usando `apiFetch`, mantendo `ClienteFichaPage.tsx` focado exclusivamente em UI.
 */
export function useClienteFicha(clienteId: string | undefined) {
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

  const [ultimoPagamento, setUltimoPagamento] = useState<UltimoPagamentoInfo | null>(null);
  const [reciboAlvo, setReciboAlvo] = useState<AlvoRecibo | null>(null);

  const mostrarSucesso = (msg: string) => {
    setSucesso(msg);
    window.setTimeout(() => setSucesso((atual) => (atual === msg ? null : atual)), 5000);
  };

  const carregarFicha = useCallback(async () => {
    if (!clienteId) return;
    setCarregando(true);
    setErro(null);
    try {
      const data = await apiFetch<ClienteFichaDTO>(`/clientes/${clienteId}`, token);
      setFicha(data);
      setEditNome(data.nome);
      setEditTelefone(data.telefone || '');
      setEditEndereco(data.endereco || '');
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Erro ao carregar dados.');
    } finally {
      setCarregando(false);
    }
  }, [clienteId, token]);

  useEffect(() => {
    void carregarFicha();
  }, [carregarFicha, versaoDados]);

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
      await apiFetch(`/clientes/${clienteId}`, token, {
        method: 'PUT',
        body: JSON.stringify({
          nome: nomeLimpo,
          telefone: editTelefone.trim() || null,
          endereco: editEndereco.trim() || null
        })
      });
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
      await apiFetch(`/clientes/${clienteId}`, token, { method: 'DELETE' });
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
      await apiFetch(`/contas/${contaId}/itens/${itemId}/entregar`, token, { method: 'POST' });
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
      const data = await apiFetch<{ mensagem?: string }>(`/contas/${contaId}/entregar-tudo`, token, { method: 'POST' });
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
      const data = await apiFetch<{ mensagem?: string }>(
        `/contas/${itemParaCancelar.contaId}/itens/${itemParaCancelar.itemId}/cancelar`,
        token,
        {
          method: 'POST',
          body: JSON.stringify({ motivo: motivoCancelamento.trim() })
        }
      );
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
      const dadosPagamento = await apiFetch<{ pagamento?: { id?: string } }>(
        `/contas/${contaParaPagar.id}/pagamentos`,
        token,
        {
          method: 'POST',
          body: JSON.stringify({
            valor_centavos: valorCentavos,
            forma_pagamento: formaPagamento,
            taxa_cartao_centavos: taxaCentavos
          })
        }
      );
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
      await apiFetch(`/pagamentos/${pagamentoParaEstornar.id}/estorno`, token, {
        method: 'POST',
        body: JSON.stringify({ motivo: motivoEstorno.trim() })
      });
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
      await apiFetch(`/excedentes/${excedenteId}/resolver`, token, {
        method: 'POST',
        body: JSON.stringify({
          acao,
          motivo: acao === 'CONVERTER_CREDITO' ? 'Convertido em crédito na carteira' : 'Devolvido em dinheiro/Pix'
        })
      });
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

  return {
    token,
    acoes,
    navigate,
    ficha,
    carregando,
    erro,
    setErro,
    sucesso,
    setSucesso,
    resumo,
    carregarFicha,
    modoEdicao,
    setModoEdicao,
    editNome,
    setEditNome,
    editTelefone,
    setEditTelefone,
    editEndereco,
    setEditEndereco,
    salvandoEdicao,
    confirmandoExclusao,
    setConfirmandoExclusao,
    excluindo,
    visaoSemAguardados,
    setVisaoSemAguardados,
    historicoContasAberto,
    setHistoricoContasAberto,
    historicoEncomendasAberto,
    setHistoricoEncomendasAberto,
    entregandoItemId,
    entregandoContaId,
    resolvendoExcedenteId,
    contaParaPagar,
    setContaParaPagar,
    valorPagamento,
    setValorPagamento,
    formaPagamento,
    setFormaPagamento,
    taxaCartao,
    setTaxaCartao,
    salvandoPagamento,
    itemParaCancelar,
    setItemParaCancelar,
    motivoCancelamento,
    setMotivoCancelamento,
    cancelandoItem,
    pagamentoParaEstornar,
    setPagamentoParaEstornar,
    motivoEstorno,
    setMotivoEstorno,
    estornandoPagamento,
    ultimoPagamento,
    setUltimoPagamento,
    reciboAlvo,
    setReciboAlvo,
    handleSalvarEdicao,
    handleExcluirCliente,
    handleEntregarItem,
    handleEntregarTudo,
    handleConfirmarCancelamentoItem,
    handleRegistrarPagamento,
    handleEstornarPagamento,
    handleResolverExcedente
  };
}
