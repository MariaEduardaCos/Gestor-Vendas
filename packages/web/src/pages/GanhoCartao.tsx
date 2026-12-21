import { useState } from 'react';
import { useApiGet, formatarReais, formatarData } from '../lib/api';
import { Cartao, Filtros } from '../layout/ui';

/**
 * Ganho realizado (issue #10): quanto ela já ganhou do que já recebeu.
 * Sem custo conhecido, o ganho não é calculado; custo estimado pelo
 * percentual da marca aparece marcado como estimativa.
 */

type GanhoConta =
  | {
      calculado: true;
      estimativa: boolean;
      vendido_centavos: number;
      recebido_centavos: number;
      ganho_realizado_centavos: number;
      ganho_preso_centavos: number;
    }
  | { calculado: false; vendido_centavos: number; recebido_centavos: number; valor_sem_custo_centavos: number };

interface Ganho {
  resumo: {
    vendido_centavos: number;
    recebido_centavos: number;
    a_receber_centavos: number;
    ganho_realizado_centavos: number;
    ganho_preso_centavos: number;
    ganho_realizado_estimado_centavos: number;
    contas_calculadas: number;
    contas_sem_custo: number;
    valor_sem_custo_centavos: number;
  };
  contas: { id: string; cliente_nome: string; criado_em: string; ganho: GanhoConta }[];
}

type Periodo = 'semana' | 'mes' | 'tudo';

export function GanhoCartao() {
  const [periodo, setPeriodo] = useState<Periodo>('mes');
  const { dados: g, erro, recarregar } = useApiGet<Ganho>(`/financeiro/ganho?periodo=${periodo}`);
  const r = g?.resumo;

  return (
    <Cartao className="p-5 mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h3 className="text-title-md font-bold">Seu ganho do que já recebeu</h3>
        <Filtros<Periodo>
          opcoes={[
            { valor: 'semana', rotulo: 'Semana' },
            { valor: 'mes', rotulo: 'Este mês' },
            { valor: 'tudo', rotulo: 'Tudo' }
          ]}
          valor={periodo}
          onChange={setPeriodo}
        />
      </div>

      {erro && (<div className="p-3 rounded-md bg-status-alert-bg text-status-alert"><p>{erro}</p><button type="button" onClick={recarregar} className="mt-2 min-h-touch-target px-4 rounded-md border border-current font-medium">Tentar de novo</button></div>)}
      {!g && !erro && <p className="text-ink-muted">Calculando…</p>}

      {r && (
        <>
          <p className="text-title-md font-bold">
            Você já ganhou {formatarReais(r.ganho_realizado_centavos)} do que recebeu
            {r.ganho_realizado_estimado_centavos > 0 &&
              ` (${formatarReais(r.ganho_realizado_estimado_centavos)} disso é estimativa pelo percentual da marca)`}
            .
          </p>
          <dl className="divide-y divide-border-hairline text-body-md mt-3">
            <Linha rotulo="Vendido no período" valor={formatarReais(r.vendido_centavos)} />
            <Linha rotulo="Recebido dessas vendas" valor={formatarReais(r.recebido_centavos)} />
            <Linha rotulo="Ganho realizado (do recebido)" valor={formatarReais(r.ganho_realizado_centavos)} forte />
            <Linha rotulo="Ganho ainda preso a receber" valor={formatarReais(r.ganho_preso_centavos)} />
          </dl>
          {r.contas_sem_custo > 0 && (
            <p className="text-meta text-ink-muted mt-3">
              {r.contas_sem_custo} conta(s) somando {formatarReais(r.valor_sem_custo_centavos)} ficaram fora do ganho: sem
              custo informado, o ganho não é calculado (não inventamos margem). Informe o custo do produto para entrar.
            </p>
          )}

          {g.contas.length > 0 && (
            <ul className="divide-y divide-border-hairline mt-4">
              {g.contas.slice(0, 10).map((conta) => (
                <li key={conta.id} className="flex flex-wrap justify-between gap-2 py-2.5 text-body-md">
                  <span>
                    {conta.cliente_nome}{' '}
                    <span className="text-meta text-ink-muted">· {formatarData(conta.criado_em)}</span>
                  </span>
                  <span className="tabular-nums">
                    {conta.ganho.calculado ? (
                      <>
                        ganhou {formatarReais(conta.ganho.ganho_realizado_centavos)}
                        {conta.ganho.estimativa && <span className="text-meta text-ink-muted"> (estimativa)</span>}
                      </>
                    ) : (
                      <span className="text-ink-muted">ganho não calculado (sem custo)</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Cartao>
  );
}

function Linha({ rotulo, valor, forte }: { rotulo: string; valor: string; forte?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 py-2.5 ${forte ? 'font-bold' : ''}`}>
      <dt className={forte ? '' : 'text-ink-secondary'}>{rotulo}</dt>
      <dd className="tabular-nums">{valor}</dd>
    </div>
  );
}
