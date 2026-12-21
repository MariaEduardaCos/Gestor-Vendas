import { useEffect, useState } from 'react';
import { CatalogoSugestoes } from '../app/catalogo/CatalogoSugestoes';
import type { ProdutoDTO } from '../types/produto';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  /** Produto escolhido no catálogo (já é da conta). */
  onEscolhido: (produto: ProdutoDTO) => void;
  /** Abrir o cadastro manual, com o termo buscado (código) para pré-preencher. */
  onCriarManual: (termoBuscado: string) => void;
}

/** Novo produto: primeiro o catálogo das marcas dela; o cadastro à mão fica como alternativa. */
export function NovoProdutoModal({ isOpen, onClose, onEscolhido, onCriarManual }: Props) {
  const [termoBuscado, setTermoBuscado] = useState('');
  useEffect(() => {
    if (!isOpen) return;
    const aoTeclar = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="novo-produto-titulo"
    >
      <div className="bg-surface-raised border border-border-hairline rounded-lg w-full max-w-lg shadow-xl flex flex-col max-h-[92vh] overflow-hidden">
        <div className="p-4 border-b border-border-hairline flex items-center justify-between bg-surface-sunken">
          <div>
            <h2 id="novo-produto-titulo" className="text-title-md font-bold text-ink-primary">
              Novo produto
            </h2>
            <p className="text-meta text-ink-secondary">Toque num produto do catálogo: ele entra com foto, código e preço da campanha.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="min-h-touch-target min-w-touch-target text-ink-secondary hover:text-ink-primary text-title-md"
          >
            ×
          </button>
        </div>

        <div className="p-4 overflow-y-auto flex-1">
          <CatalogoSugestoes onEscolher={onEscolhido} classeLista="max-h-[55vh]" autoFocus onTermoChange={setTermoBuscado} />
        </div>

        <div className="p-4 border-t border-border-hairline bg-surface-sunken">
          <button
            type="button"
            onClick={() => onCriarManual(termoBuscado)}
            className="w-full min-h-touch-target rounded-md bg-brand-primary hover:bg-brand-hover text-ink-inverse font-bold text-label-strong"
          >
            Criar produto manualmente
          </button>
        </div>
      </div>
    </div>
  );
}
