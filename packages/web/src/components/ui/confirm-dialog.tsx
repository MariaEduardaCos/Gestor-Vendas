import { AlertTriangle } from 'lucide-react';
import { Button } from './button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from './dialog';

export interface ConfirmDialogProps {
  open: boolean;
  titulo: string;
  descricao: string;
  rotuloConfirmar?: string;
  rotuloCancelar?: string;
  destrutivo?: boolean;
  carregando?: boolean;
  onConfirmar: () => void;
  onCancelar: () => void;
}

/**
 * Diálogo de confirmação acessível (Radix Dialog) que substitui window.confirm(),
 * mantendo contraste, tipografia legível (40+) e suporte completo a teclado/ESC.
 */
export function ConfirmDialog({
  open,
  titulo,
  descricao,
  rotuloConfirmar = 'Confirmar',
  rotuloCancelar = 'Cancelar',
  destrutivo = false,
  carregando = false,
  onConfirmar,
  onCancelar
}: ConfirmDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && !carregando && onCancelar()}>
      <DialogContent aria-label={titulo}>
        <DialogHeader>
          <DialogTitle className={destrutivo ? 'text-status-alert flex items-center gap-2' : ''}>
            {destrutivo && <AlertTriangle className="h-5 w-5 shrink-0" />}
            <span>{titulo}</span>
          </DialogTitle>
          <DialogDescription>{descricao}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" disabled={carregando} onClick={onCancelar}>
            {rotuloCancelar}
          </Button>
          <Button
            variant={destrutivo ? 'destructive' : 'default'}
            disabled={carregando}
            onClick={onConfirmar}
          >
            {carregando ? 'Processando...' : rotuloConfirmar}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
