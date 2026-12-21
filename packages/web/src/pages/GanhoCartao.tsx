import { useState } from 'react';
import { useApiGet, formatarReais, formatarData } from '../lib/api';
import { Cartao, Filtros } from '../layout/ui';

/**
 * Ganho realizado (issue #10): quanto ela já ganhou do que já recebeu.
 * Sem custo conhecido, o ganho não é calculado; custo estimado pelo
 * percentual da marca aparece marcado como estimativa.
 *
 * Clareza (feedback de 21/12/2026: "recebi mais de 800, como o ganho é só
 * 200 e poucos?"): a tela mostra a decomposição do recebido — custo da
 * mercadoria + ganho — e de onde veio o custo, deixando claro que ganho
 * não é o valor recebido, é o que sobra depois de pagar a marca.
 */

type GanhoConta =
  | {
      calculado: true;
      estimativa: boolean;
      vendido_centavos: number;
      recebido_centavos: number;
      custo_realizado_centavos: number;
      origens_custo: string[];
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
    recebido_calculado_centavos: number;
    custo_realizado_centavos: number;
    custo_realizado_estimado_centavos: number;
    origens_custo: string[];
    contas_calculadas: number;
    contas_sem_custo: number;
    valor_sem_custo_centavos: number;
  };
  contas: { id: string; cliente_nome: string; criado_em: string; ganho: GanhoConta }[];
}

type Periodo = 'semana' | 'mes' | 'tudo';

const ROTULO_ORIGEM: Record<string, string> = {
  ESTIMADO_PERCENTUAL: 'estimado pelo percentual da marca',
  INFORMADO_MANUAL: 'informado por você',
  TABELA_ORIGINAL: 'registrado na compra à marca'
};

const rotulosOrigens = (origens: string[]) =>
  origens.map((o) => ROTULO_ORIGEM[o] ?? o.toLowerCase()).join(' e ');

export function GanhoCartao() {
  const [periodo, setPeriodo] = useState<Periodo>('mes');
  const { dados: g, erro, recarregar } = useApiGet<Ganho>(`/financeiro/ganho?periodo=${periodo}`);
  const r = g?.resumo;

  const tudoEstimativa =
    !!r && r.ganho_realizado_centavos > 0 && r.ganho_realizado_estimado_centavos >= r.ganho_realizado_centavos;
  const parteEstimativa = !!r && r.ganho_realizado_estimado_centavos > 0 && !tudoEstimativa;
  const percentualDoRecebido =
    r && r.recebido_calculado_centavos > 0
      ? Math.round((r.ganho_realizado_centavos / r.recebido_calculado_centavos) * 100)
      : null;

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
            Você já ganhou {formatarReais(r.ganho_realizado_centavos)}
            {tudoEstimativa ? ' (estimativa)' : parteEstimativa ? `, sendo ${formatarReais(r.ganho_realizado_estimado_centavos)} estimativa` : ''}.
          </p>
          <p className="text-body-md text-ink-secondary mt-1">
            Ganho não é o valor que você recebeu: é o que sobra depois de pagar a mercadoria à marca.{' '}
            {r.recebido_calculado_centavos > 0 && (
              <>
                De {formatarReais(r.recebido_calculado_centavos)} que você já recebeu
                {r.contas_sem_custo > 0 ? ' das vendas com custo conhecido' : ' dessas vendas'},{' '}
                {tudoEstimativa || parteEstimativa ? 'cerca de ' : ''}
                {formatarReais(r.custo_realizado_centavos)} é o custo da mercadoria (o que você paga à marca) e{' '}
                {formatarReais(r.ganho_realizado_centavos)}
                {percentualDoRecebido !== null ? ` (cerca de ${percentualDoRecebido}% do recebido)` : ''} é o seu ganho.
              </>
            )}
          </p>
          {r.origens_custo.length > 0 && (
            <p className="text-body-md text-ink-secondary mt-1">
              {tudoEstimativa ? (
                <>
                  É <strong>estimativa</strong> porque o custo foi calculado pelo percentual da marca, não pelo valor real
                  da fatura/boleto. Quando o custo real for registrado, o ganho passa a ser o valor exato.
                </>
              ) : parteEstimativa ? (
                <>
                  Parte é <strong>estimativa</strong>: {formatarReais(r.ganho_realizado_estimado_centavos)} do ganho veio de
                  custo estimado pelo percentual da marca; o restante usa custo {rotulosOrigens(r.origens_custo.filter((o) => o !== 'ESTIMADO_PERCENTUAL'))}.
                </>
              ) : (
                <>Custo usado: {rotulosOrigens(r.origens_custo)} — não é estimativa pelo percentual.</>
              )}
            </p>
          )}

          <dl className="divide-y divide-border-hairline text-body-md mt-3">
            <Linha rotulo="Vendido no período" valor={formatarReais(r.vendido_centavos)} />
            <Linha rotulo="Recebido dessas vendas" valor={formatarReais(r.recebido_centavos)} />
            {r.contas_calculadas > 0 && (
              <Linha
                rotulo={`Menos o custo da mercadoria da parte já recebida${tudoEstimativa || parteEstimativa ? ' (estimado)' : ''}`}
                valor={`− ${formatarReais(r.custo_realizado_centavos)}`}
              />
            )}
            <Linha rotulo="= Seu ganho realizado (do recebido)" valor={formatarReais(r.ganho_realizado_centavos)} forte />
            <Linha
              rotulo="Ganho ainda preso (só vira ganho quando a cliente pagar)"
              valor={formatarReais(r.ganho_preso_centavos)}
            />
            <Linha rotulo="Ainda a receber dessas vendas" valor={formatarReais(r.a_receber_centavos)} />
          </dl>
          {r.contas_sem_custo > 0 && (
            <p className="text-meta text-ink-muted mt-3">
              {r.contas_sem_custo} conta(s) somando {formatarReais(r.valor_sem_custo_centavos)} ficaram fora do ganho: sem
              custo informado, o ganho não é calculado (não inventamos margem). Informe o custo do produto para essas
              vendas entrarem na conta.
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
                        recebeu {formatarReais(conta.ganho.recebido_centavos)} · custo{' '}
                        {conta.ganho.estimativa ? 'estimado ' : ''}
                        {formatarReais(conta.ganho.custo_realizado_centavos)} · ganhou{' '}
                        {formatarReais(conta.ganho.ganho_realizado_centavos)}
                        {conta.ganho.estimativa && <span className="text-meta text-ink-muted"> (estimativa)</span>}
                      </>
                    ) : (
                      <span className="text-ink-muted">ganho não calculado (falta o custo)</span>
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
