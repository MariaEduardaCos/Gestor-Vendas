import type { FormEvent } from 'react';
import type { ContaDTO } from '../../types/cliente';
import { formatarReais } from '../../lib/api';
import { Button } from '../../components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../components/ui/dialog';

export interface PagamentoDialogProps {
  conta: ContaDTO | null;
  saldoCreditoCliente: number;
  valor: string;
  forma: 'PIX' | 'DINHEIRO' | 'CARTAO' | 'CREDITO_CARTEIRA';
  taxaCartao: string;
  salvando: boolean;
  onValorChange: (v: string) => void;
  onFormaChange: (f: 'PIX' | 'DINHEIRO' | 'CARTAO' | 'CREDITO_CARTEIRA') => void;
  onTaxaChange: (t: string) => void;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
}

export function PagamentoDialog({
  conta,
  saldoCreditoCliente,
  valor,
  forma,
  taxaCartao,
  salvando,
  onValorChange,
  onFormaChange,
  onTaxaChange,
  onSubmit,
  onClose
}: PagamentoDialogProps) {
  return (
    <Dialog open={!!conta} onOpenChange={(open) => !open && !salvando && onClose()}>
      <DialogContent aria-label="Registrar Pagamento">
        <DialogHeader>
          <DialogTitle>Registrar Pagamento da Compra</DialogTitle>
          {conta && (
            <DialogDescription>
              Saldo total devedor em aberto:{' '}
              <strong className="text-ink-primary tabular-nums">
                {formatarReais(Math.max(0, conta.valor_total - conta.total_pago))}
              </strong>
            </DialogDescription>
          )}
        </DialogHeader>

        <form onSubmit={onSubmit} className="mt-3 flex flex-col gap-4">
          <div>
            <label htmlFor="valorPagamento" className="block text-meta font-bold text-ink-primary mb-1">
              Valor a pagar (R$):
            </label>
            <input
              id="valorPagamento"
              type="text"
              required
              value={valor}
              onChange={(e) => onValorChange(e.target.value)}
              placeholder="0,00"
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-border-strong bg-surface-base text-title-md font-bold tabular-nums text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
            />
          </div>

          <div>
            <span className="block text-meta font-bold text-ink-primary mb-1.5">Forma de Pagamento:</span>
            <div className="grid grid-cols-3 gap-2">
              {(['PIX', 'DINHEIRO', 'CARTAO'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => onFormaChange(f)}
                  className={`min-h-[44px] px-3 py-2 rounded-md text-meta font-bold border transition-colors ${
                    forma === f
                      ? 'bg-brand-primary text-ink-inverse border-brand-primary'
                      : 'bg-surface-raised text-ink-secondary border-border-strong hover:bg-surface-sunken'
                  }`}
                >
                  {f === 'PIX' ? 'Pix' : f === 'DINHEIRO' ? 'Dinheiro' : 'Cartão'}
                </button>
              ))}
              {saldoCreditoCliente > 0 && (
                <button
                  type="button"
                  onClick={() => onFormaChange('CREDITO_CARTEIRA')}
                  className={`col-span-3 min-h-[44px] px-3 py-2 rounded-md text-meta font-bold border transition-colors ${
                    forma === 'CREDITO_CARTEIRA'
                      ? 'bg-status-available text-ink-inverse border-status-available'
                      : 'bg-status-available-bg text-status-available border-status-available/30 hover:bg-status-available-bg/80'
                  }`}
                >
                  Usar Crédito em Carteira ({formatarReais(saldoCreditoCliente)})
                </button>
              )}
            </div>
          </div>

          {forma === 'CARTAO' && (
            <div>
              <label htmlFor="taxaCartao" className="block text-meta font-bold text-ink-primary mb-1">
                Taxa da Maquininha (R$) — paga por você:
              </label>
              <input
                id="taxaCartao"
                type="text"
                value={taxaCartao}
                onChange={(e) => onTaxaChange(e.target.value)}
                placeholder="0,00"
                className="w-full min-h-[44px] px-3 py-2 rounded-md border border-border-strong bg-surface-base text-body-md tabular-nums text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
              <p className="text-meta text-ink-secondary mt-1">
                A cliente recebe o abatimento integral; a taxa abate apenas o seu saldo líquido.
              </p>
            </div>
          )}

          <DialogFooter>
            <Button variant="ghost" disabled={salvando} onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={salvando || !valor.trim()}>
              {salvando ? 'Registrando...' : 'Confirmar Pagamento'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface CancelarItemDialogProps {
  alvo: { contaId: string; itemId: string; nome: string } | null;
  motivo: string;
  salvando: boolean;
  onMotivoChange: (m: string) => void;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
}

export function CancelarItemDialog({
  alvo,
  motivo,
  salvando,
  onMotivoChange,
  onSubmit,
  onClose
}: CancelarItemDialogProps) {
  return (
    <Dialog open={!!alvo} onOpenChange={(open) => !open && !salvando && onClose()}>
      <DialogContent aria-label="Confirmar Cancelamento do Item">
        <DialogHeader>
          <DialogTitle className="text-status-alert">Cancelar Item da Venda</DialogTitle>
          <DialogDescription>
            Você está cancelando <strong className="text-ink-primary">{alvo?.nome}</strong>. Se houver reserva física, as unidades retornam imediatamente para a pronta-entrega.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={onSubmit} className="mt-3 flex flex-col gap-4">
          <div>
            <label htmlFor="motivoCancelamento" className="block text-meta font-bold text-ink-primary mb-1">
              Motivo do cancelamento (obrigatório):
            </label>
            <textarea
              id="motivoCancelamento"
              required
              rows={3}
              value={motivo}
              onChange={(e) => onMotivoChange(e.target.value)}
              placeholder="Ex: Cliente desistiu antes da entrega, produto avariado..."
              className="w-full p-3 rounded-md border border-border-strong bg-surface-base text-body-md text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
            />
          </div>

          <DialogFooter>
            <Button variant="ghost" disabled={salvando} onClick={onClose}>
              Voltar
            </Button>
            <Button type="submit" variant="destructive" disabled={salvando || !motivo.trim()}>
              {salvando ? 'Cancelando...' : 'Confirmar Cancelamento'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface EstornoDialogProps {
  alvo: { id: string; valor: number } | null;
  motivo: string;
  salvando: boolean;
  onMotivoChange: (m: string) => void;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
}

export function EstornoDialog({
  alvo,
  motivo,
  salvando,
  onMotivoChange,
  onSubmit,
  onClose
}: EstornoDialogProps) {
  return (
    <Dialog open={!!alvo} onOpenChange={(open) => !open && !salvando && onClose()}>
      <DialogContent aria-label="Confirmar Estorno de Pagamento">
        <DialogHeader>
          <DialogTitle className="text-status-alert">Estornar Pagamento</DialogTitle>
          <DialogDescription>
            Você está estornando{' '}
            <strong className="text-ink-primary tabular-nums">{alvo ? formatarReais(alvo.valor) : ''}</strong>. O saldo devedor da conta será reaberto imediatamente com registro de auditoria.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={onSubmit} className="mt-3 flex flex-col gap-4">
          <div>
            <label htmlFor="motivoEstorno" className="block text-meta font-bold text-ink-primary mb-1">
              Justificativa do estorno (obrigatório):
            </label>
            <textarea
              id="motivoEstorno"
              required
              rows={3}
              value={motivo}
              onChange={(e) => onMotivoChange(e.target.value)}
              placeholder="Ex: Pagamento lançado em conta errada..."
              className="w-full p-3 rounded-md border border-border-strong bg-surface-base text-body-md text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
            />
          </div>

          <DialogFooter>
            <Button variant="ghost" disabled={salvando} onClick={onClose}>
              Voltar
            </Button>
            <Button type="submit" variant="destructive" disabled={salvando || !motivo.trim()}>
              {salvando ? 'Estornando...' : 'Confirmar Estorno'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
