import { Check, Eye, PackageCheck, Receipt, RotateCcw, Wallet, X } from 'lucide-react';
import type { ContaDTO } from '../../types/cliente';
import type { AlvoRecibo } from '../../types/recibo';
import { formatarData, formatarReais } from '../../lib/api';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { FotoProduto } from '../../components/FotoProduto';

export interface ContaCardProps {
  conta: ContaDTO;
  visaoSemAguardados: boolean;
  entregandoItemId: string | null;
  entregandoContaId: string | null;
  resolvendoExcedenteId: string | null;
  onAlternarVisao: () => void;
  onAbrirPagamento: (conta: ContaDTO, valorSugeridoCentavos: number) => void;
  onEntregarItem: (contaId: string, itemId: string) => void;
  onEntregarTudo: (contaId: string) => void;
  onSolicitarCancelamento: (alvo: { contaId: string; itemId: string; nome: string }) => void;
  onSolicitarEstorno: (alvo: { id: string; valor: number }) => void;
  onResolverExcedente: (excedenteId: string, acao: 'DEVOLVER_DINHEIRO' | 'CONVERTER_CREDITO') => void;
  onAbrirRecibo: (alvo: AlvoRecibo) => void;
}

export function ContaCard({
  conta,
  visaoSemAguardados,
  entregandoItemId,
  entregandoContaId,
  resolvendoExcedenteId,
  onAlternarVisao,
  onAbrirPagamento,
  onEntregarItem,
  onEntregarTudo,
  onSolicitarCancelamento,
  onSolicitarEstorno,
  onResolverExcedente,
  onAbrirRecibo
}: ContaCardProps) {
  const pendente = Math.max(0, conta.valor_total - conta.total_pago);
  const cobravelHoje = conta.saldo_cobravel_hoje ?? 0;
  const itens = conta.itens ?? [];
  const temItensAguardando = itens.some((it) => it.status_entrega === 'AGUARDANDO_FABRICA');
  const aguardandoFabrica =
    temItensAguardando ||
    (Boolean(conta.encomenda_id) && cobravelHoje === 0 && conta.valor_total > 0 && conta.status !== 'QUITADA');
  const itensReservados = itens.filter((it) => it.status_entrega === 'RESERVADO_PRESENTE');
  const excedentesPendentes = (conta.excedentes ?? []).filter((e) => e.status === 'PENDENTE');

  const saldoExibido = visaoSemAguardados ? cobravelHoje : pendente;

  return (
    <article className="rounded-lg border border-border-hairline bg-surface-raised p-4 sm:p-5 flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-border-hairline">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-title-md font-bold text-ink-primary">
              {conta.encomenda_id ? 'Compra por Encomenda' : 'Compra Pronta-Entrega'}
            </span>
            <Badge variant={conta.status === 'QUITADA' ? 'available' : 'reserved'}>
              {conta.status === 'QUITADA' ? 'Quitada' : 'Em aberto'}
            </Badge>
            {conta.status_entrega && <StatusEntregaBadge status={conta.status_entrega} />}
          </div>
          <p className="text-meta text-ink-secondary">
            Registrada em {formatarData(conta.criado_em)} · Total: <strong className="text-ink-primary tabular-nums">{formatarReais(conta.valor_total)}</strong> · Pago:{' '}
            <strong className="text-status-available tabular-nums">{formatarReais(conta.total_pago)}</strong>
          </p>
        </div>

        <div className="text-left sm:text-right">
          <p className="text-meta text-ink-muted">
            {visaoSemAguardados ? 'Cobrável hoje (já chegou)' : 'Falta receber'}
          </p>
          <p className={`text-title-lg font-bold tabular-nums ${saldoExibido > 0 ? 'text-status-alert' : 'text-status-available'}`}>
            {formatarReais(saldoExibido)}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={visaoSemAguardados ? 'default' : 'outline'}
            onClick={onAlternarVisao}
            className={visaoSemAguardados ? 'bg-status-waiting hover:bg-status-waiting/90' : ''}
          >
            {visaoSemAguardados ? <Check className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            {visaoSemAguardados ? 'Só o que já chegou (ativo)' : 'Ver apenas o que já chegou'}
          </Button>

          {conta.total_pago > 0 && (
            <Button size="sm" variant="outline" onClick={() => onAbrirRecibo({ contaId: conta.id })}>
              <Receipt className="h-4 w-4" />
              Recibo
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {itensReservados.length > 0 && (
            <Button
              size="sm"
              variant="success"
              disabled={entregandoContaId === conta.id}
              onClick={() => onEntregarTudo(conta.id)}
            >
              <PackageCheck className="h-4 w-4" />
              {entregandoContaId === conta.id
                ? 'Entregando...'
                : `Entregar disponíveis (${itensReservados.length})`}
            </Button>
          )}

          {pendente > 0 && (
            <Button
              size="sm"
              onClick={() => {
                const sugerido = visaoSemAguardados ? Math.min(cobravelHoje, pendente) : pendente;
                onAbrirPagamento(conta, sugerido);
              }}
            >
              <Wallet className="h-4 w-4" />
              Receber pagamento
            </Button>
          )}
        </div>
      </div>

      {visaoSemAguardados && (
        <div className="p-3 rounded-md bg-status-waiting-bg border border-status-waiting/25 text-meta text-status-waiting flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>Cobrança justa ativada:</strong> considerando apenas produtos disponíveis ou entregues (
            <span className="tabular-nums">{formatarReais(conta.total_sem_aguardados ?? 0)}</span>).
          </span>
          <span className="font-bold tabular-nums">Cobrável hoje: {formatarReais(cobravelHoje)}</span>
        </div>
      )}

      {aguardandoFabrica && !visaoSemAguardados && (
        <div className="px-3 py-2 rounded-md bg-status-waiting-bg/70 text-meta text-status-waiting font-medium">
          Há itens aguardando entrega da marca · Cobrável hoje: <strong className="tabular-nums">{formatarReais(cobravelHoje)}</strong>
        </div>
      )}

      {excedentesPendentes.length > 0 && (
        <div className="p-3.5 rounded-md bg-status-reserved-bg border border-status-reserved/35 flex flex-col gap-2.5">
          <p className="text-label-strong text-status-reserved">Excedente a devolver ou guardar como crédito</p>
          {excedentesPendentes.map((exc) => (
            <div key={exc.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <p className="text-body-md text-ink-primary">
                Saldo sobrando de <strong className="tabular-nums">{formatarReais(exc.valor_centavos)}</strong> após cancelamento/falta.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="success"
                  disabled={resolvendoExcedenteId === exc.id}
                  onClick={() => onResolverExcedente(exc.id, 'DEVOLVER_DINHEIRO')}
                >
                  Devolver Dinheiro / Pix
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={resolvendoExcedenteId === exc.id}
                  onClick={() => onResolverExcedente(exc.id, 'CONVERTER_CREDITO')}
                >
                  Guardar como Crédito
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {itens.length > 0 && (
        <div className="divide-y divide-border-hairline border-t border-border-hairline pt-2">
          {itens.map((it) => {
            const isReservado = it.status_entrega === 'RESERVADO_PRESENTE';
            const isEntregue = it.status_entrega === 'ENTREGUE';
            const isAguardando = it.status_entrega === 'AGUARDANDO_FABRICA';
            const isCancelado = it.status_entrega === 'CANCELADO';
            const ocultoNaVisao = visaoSemAguardados && isAguardando;
            const subtotal = it.quantidade * it.preco_unitario_centavos;

            return (
              <div
                key={it.id}
                className={`py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                  isCancelado || ocultoNaVisao ? 'opacity-55' : ''
                }`}
              >
                <div className="min-w-0 flex-1 flex items-center gap-2.5">
                  <FotoProduto url={it.produto_imagem_url} nome={it.produto_nome} tamanho="sm" />
                  <div className="min-w-0">
                  <p className={`text-body-md font-semibold ${isCancelado || ocultoNaVisao ? 'line-through text-ink-muted' : 'text-ink-primary'}`}>
                    {it.quantidade}x {it.produto_nome || 'Produto'}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-meta text-ink-secondary">
                    <span className="tabular-nums">{formatarReais(it.preco_unitario_centavos)} un.</span>
                    <StatusItemBadge status={it.status_entrega} />
                    {ocultoNaVisao && <span className="text-status-waiting font-medium">Fora da cobrança de hoje</span>}
                  </div>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                  <span className="text-body-md font-bold tabular-nums text-ink-primary mr-1">
                    {formatarReais(subtotal)}
                  </span>

                  {isReservado && (
                    <Button
                      size="sm"
                      variant="success"
                      disabled={entregandoItemId === it.id}
                      onClick={() => onEntregarItem(conta.id, it.id)}
                    >
                      <Check className="h-4 w-4" />
                      {entregandoItemId === it.id ? 'Entregando...' : 'Entregar'}
                    </Button>
                  )}

                  {!isEntregue && !isCancelado && (
                    <Button
                      size="sm"
                      variant="destructiveOutline"
                      title="Cancelar item e liberar reserva física"
                      onClick={() =>
                        onSolicitarCancelamento({
                          contaId: conta.id,
                          itemId: it.id,
                          nome: it.produto_nome || 'Produto'
                        })
                      }
                    >
                      <X className="h-4 w-4" />
                      Cancelar
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {conta.pagamentos && conta.pagamentos.length > 0 && (
        <div className="border-t border-border-hairline pt-3">
          <p className="text-meta uppercase tracking-wide text-ink-muted mb-2">
            Pagamentos desta conta ({conta.pagamentos.length})
          </p>
          <div className="divide-y divide-border-hairline/70">
            {conta.pagamentos.map((pag) => {
              const isEstornado = pag.status === 'ESTORNADO';
              return (
                <div
                  key={pag.id}
                  className={`py-2 flex flex-wrap items-center justify-between gap-2 text-meta ${
                    isEstornado ? 'opacity-60' : ''
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`text-body-md font-bold tabular-nums ${isEstornado ? 'line-through text-ink-muted' : 'text-ink-primary'}`}>
                        {formatarReais(pag.valor_pago_centavos)}
                      </span>
                      <Badge variant="neutral">{pag.forma_pagamento}</Badge>
                      {isEstornado && <Badge variant="alert">Estornado</Badge>}
                      <span className="text-ink-muted">{formatarData(pag.data_pagamento)}</span>
                    </div>
                    {pag.taxa_cartao_centavos > 0 && (
                      <p className="text-ink-secondary mt-0.5 tabular-nums">
                        Taxa absorvida: {formatarReais(pag.taxa_cartao_centavos)} · Líquido: {formatarReais(pag.valor_liquido_centavos)}
                      </p>
                    )}
                    {isEstornado && pag.motivo_estorno && (
                      <p className="text-status-alert italic mt-0.5">Motivo: {pag.motivo_estorno}</p>
                    )}
                  </div>

                  {!isEstornado && (
                    <div className="flex items-center gap-1.5">
                      <Button size="sm" variant="outline" onClick={() => onAbrirRecibo({ contaId: conta.id, pagamentoId: pag.id })}>
                        <Receipt className="h-3.5 w-3.5" />
                        Recibo
                      </Button>
                      <Button
                        size="sm"
                        variant="destructiveOutline"
                        onClick={() => onSolicitarEstorno({ id: pag.id, valor: pag.valor_pago_centavos })}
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
        </div>
      )}
    </article>
  );
}

function StatusEntregaBadge({ status }: { status: string }) {
  if (status === 'ENTREGUE') return <Badge variant="available">Entregue</Badge>;
  if (status === 'PARCIALMENTE_ENTREGUE') return <Badge variant="reserved">Entregue em parte</Badge>;
  if (status === 'AGUARDANDO_FABRICA') return <Badge variant="waiting">Aguardando a marca</Badge>;
  return <Badge variant="reserved">Pronto p/ entregar</Badge>;
}

function StatusItemBadge({ status }: { status: string }) {
  if (status === 'ENTREGUE') return <Badge variant="available">Entregue</Badge>;
  if (status === 'RESERVADO_PRESENTE') return <Badge variant="reserved">Pronto p/ entrega</Badge>;
  if (status === 'AGUARDANDO_FABRICA') return <Badge variant="waiting">Aguardando a marca</Badge>;
  if (status === 'CANCELADO') return <Badge variant="neutral">Cancelado</Badge>;
  return <Badge variant="neutral">{status}</Badge>;
}
