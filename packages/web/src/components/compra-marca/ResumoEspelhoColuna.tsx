import type { ResumoComercialPedido } from '@consultorasync/core';
import { formatarReais } from '../../lib/api';
import { EspelhoPedido } from '../EspelhoPedido';
import type { LinhaEspelhoPreview } from './useCompraMarcaModal';

interface ResumoEspelhoColunaProps {
  totalItensPedido: number;
  resumoComercial: ResumoComercialPedido;
  linhasEspelho: LinhaEspelhoPreview[];
  numeroPedido: string;
  observacoes: string;
  onChangeNumeroPedido: (valor: string) => void;
  onChangeObservacoes: (valor: string) => void;
}

export function ResumoEspelhoColuna({
  totalItensPedido,
  resumoComercial,
  linhasEspelho,
  numeroPedido,
  observacoes,
  onChangeNumeroPedido,
  onChangeObservacoes
}: ResumoEspelhoColunaProps) {
  return (
    <section className="flex flex-col gap-3 p-3 rounded-xl border border-brand-primary/30 bg-brand-subtle/15">
      <div className="flex items-center justify-between">
        <h3 className="text-label-strong font-bold text-ink-primary">3. Resumo & espelho</h3>
        <span className="text-meta font-bold bg-brand-primary text-ink-inverse px-2 py-0.5 rounded">
          {totalItensPedido} un
        </span>
      </div>

      {/* Card de Mínimo da Marca e Margem Estimada */}
      <div className="p-3 rounded-lg bg-surface-raised border border-border-hairline flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-2 text-body-sm">
          <div>
            <p className="text-meta text-ink-secondary">Custo estimado</p>
            <p className="font-bold text-ink-primary tabular-nums">
              {formatarReais(resumoComercial.custoTotalCentavos)}
            </p>
          </div>
          <div>
            <p className="text-meta text-ink-secondary">Receita prevista</p>
            <p className="font-bold text-ink-primary tabular-nums">
              {formatarReais(resumoComercial.receitaPrevistaCentavos)}
            </p>
          </div>
        </div>

        <div className="pt-2 border-t border-border-hairline flex items-center justify-between gap-2">
          <span className="text-meta text-ink-secondary">Margem estimada</span>
          {resumoComercial.temCustoParcial ? (
            <span className="text-meta text-ink-muted italic">Custos parciais</span>
          ) : resumoComercial.receitaPrevistaCentavos > 0 ? (
            <span className="text-body-sm font-bold text-status-available tabular-nums">
              {formatarReais(resumoComercial.margemEstimadaCentavos)}
              {resumoComercial.margemPercentual !== null ? ` (${resumoComercial.margemPercentual}%)` : ''}
            </span>
          ) : (
            <span className="text-meta text-ink-muted">—</span>
          )}
        </div>

        {resumoComercial.pedidoMinimoCentavos !== null ? (
          <div className="pt-2 border-t border-border-hairline flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-meta">
              <span className="text-ink-secondary">
                Mínimo da marca ({formatarReais(resumoComercial.pedidoMinimoCentavos)})
              </span>
              <span
                className={`font-bold ${resumoComercial.atingiuMinimo ? 'text-status-available' : 'text-status-alert'}`}
              >
                {resumoComercial.atingiuMinimo
                  ? 'Atingido'
                  : `Falta ${formatarReais(resumoComercial.faltaParaMinimoCentavos)}`}
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-surface-sunken overflow-hidden">
              <div
                className={`h-full transition-all ${resumoComercial.atingiuMinimo ? 'bg-status-available' : 'bg-brand-primary'}`}
                style={{ width: `${resumoComercial.progressoMinimoPercentual}%` }}
              />
            </div>
          </div>
        ) : (
          <p className="text-meta text-ink-muted pt-1 border-t border-border-hairline">
            Dica: defina o pedido mínimo em Marcas para acompanhar aqui.
          </p>
        )}
      </div>

      {/* Espelho Consolidado ao Vivo */}
      <div className="max-h-56 overflow-y-auto">
        <EspelhoPedido linhas={linhasEspelho} exportavel={false} />
      </div>

      {/* Metadados opcionais */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
        <div>
          <label className="text-meta text-ink-secondary font-medium">Número do pedido (opcional)</label>
          <input
            type="text"
            placeholder="Ex: PED-2026-99"
            value={numeroPedido}
            onChange={(e) => onChangeNumeroPedido(e.target.value)}
            className="w-full min-h-[40px] px-2.5 border border-border-hairline rounded-lg text-body-sm bg-surface-raised"
          />
        </div>
        <div>
          <label className="text-meta text-ink-secondary font-medium">Observações / Ciclo</label>
          <input
            type="text"
            placeholder="Ex: Ciclo 15 / Especial Mães"
            value={observacoes}
            onChange={(e) => onChangeObservacoes(e.target.value)}
            className="w-full min-h-[40px] px-2.5 border border-border-hairline rounded-lg text-body-sm bg-surface-raised"
          />
        </div>
      </div>
    </section>
  );
}
