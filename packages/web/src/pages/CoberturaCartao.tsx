import { useState } from 'react';
import { linkWhatsApp, mensagemCobranca, type ResumoCobranca } from '@consultorasync/core';
import { useApiGet, formatarReais, formatarData } from '../lib/api';
import { Botao, Cartao, Filtros } from '../layout/ui';

/**
 * Tela de cobertura (issue #9): o que vai entrar das clientes cobre o que
 * vai vencer nas marcas? Boleto vencido entra na conta por padrão e
 * aparece no topo; o interruptor é só simulação. Nada é pago nem enviado
 * daqui: copiar linha digitável e abrir WhatsApp são ações dela.
 */

interface BoletoCobertura {
  id: string;
  descricao: string;
  marca_nome: string | null;
  valor_centavos: number;
  vencimento: string;
  manual: boolean;
  vencido: boolean;
  dias_de_atraso: number;
  dias_para_vencer: number;
  linha_mascarada: string | null;
  linha_digitavel: string | null;
}

interface Cobertura {
  ate: string;
  caixa_centavos: number;
  boletos_vencidos: BoletoCobertura[];
  total_vencido_centavos: number;
  incluir_vencidos: boolean;
  boletos_na_janela: BoletoCobertura[];
  total_a_pagar_centavos: number;
  recebimentos_previstos: { conta_id: string; cliente_nome: string; vencimento: string; valor_centavos: number }[];
  total_a_receber_previsto_centavos: number;
  contas_vencidas: {
    conta_id: string;
    cliente_nome: string;
    cliente_telefone: string | null;
    valor_vencido_centavos: number;
    dias_atraso: number;
    cobranca: ResumoCobranca;
  }[];
  total_vencido_clientes_centavos: number;
  total_sem_data_centavos: number;
  cobre: boolean;
  falta_centavos: number;
  sobra_centavos: number;
  aviso: string | null;
}

type Janela = '7' | '14' | 'mes';

export function CoberturaCartao() {
  const [janela, setJanela] = useState<Janela>('7');
  const [caixaTexto, setCaixaTexto] = useState('');
  const [incluirVencidos, setIncluirVencidos] = useState(true);
  const [copiado, setCopiado] = useState<string | null>(null);

  const caixaCentavos = Math.round((Number(caixaTexto.replace(/\./g, '').replace(',', '.')) || 0) * 100);
  const { dados: c, erro, recarregar } = useApiGet<Cobertura>(
    `/financeiro/cobertura?janela=${janela}&caixa_centavos=${caixaCentavos}&incluir_vencidos=${incluirVencidos}`
  );

  const copiar = async (b: BoletoCobertura) => {
    if (!b.linha_digitavel) return;
    await navigator.clipboard.writeText(b.linha_digitavel).catch(() => undefined);
    setCopiado(b.id);
  };

  const linhaBoleto = (b: BoletoCobertura) => (
    <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
      <div>
        <p className="font-semibold">
          {b.marca_nome ?? 'Marca'} · {formatarReais(b.valor_centavos)}
          {b.manual && <span className="text-meta text-ink-muted"> (fatura manual)</span>}
        </p>
        <p className="text-meta text-ink-muted">
          {b.descricao} ·{' '}
          {b.vencido
            ? `venceu em ${formatarData(b.vencimento)} (${b.dias_de_atraso} dia(s) de atraso)`
            : `vence em ${formatarData(b.vencimento)}`}
          {b.linha_mascarada && <> · linha {b.linha_mascarada}</>}
        </p>
      </div>
      {b.linha_digitavel && (
        <Botao variante="secundario" onClick={() => copiar(b)}>
          {copiado === b.id ? 'Copiada!' : 'Copiar linha'}
        </Botao>
      )}
    </li>
  );

  return (
    <Cartao className="p-5 mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h3 className="text-title-md font-bold">Cobertura: o que entra cobre o que vence?</h3>
        <Filtros<Janela>
          opcoes={[
            { valor: '7', rotulo: '7 dias' },
            { valor: '14', rotulo: '14 dias' },
            { valor: 'mes', rotulo: 'Este mês' }
          ]}
          valor={janela}
          onChange={setJanela}
        />
      </div>

      {erro && (<div className="p-3 rounded-md bg-status-alert-bg text-status-alert"><p>{erro}</p><button type="button" onClick={recarregar} className="mt-2 min-h-touch-target px-4 rounded-md border border-current font-medium">Tentar de novo</button></div>)}
      {!c && !erro && <p className="text-ink-muted">Calculando…</p>}

      {c && (
        <>
          {c.boletos_vencidos.length > 0 && (
            <div className="p-3 rounded-md bg-status-alert-bg text-status-alert mb-4">
              <p className="font-bold">
                Boleto vencido: {formatarReais(c.total_vencido_centavos)} já passou do vencimento e entra na conta abaixo.
              </p>
              <ul className="divide-y divide-border-hairline">{c.boletos_vencidos.map(linhaBoleto)}</ul>
              <label className="flex items-center gap-2 mt-2 text-body-md">
                <input
                  type="checkbox"
                  checked={!incluirVencidos}
                  onChange={(e) => setIncluirVencidos(!e.target.checked)}
                />
                Simular sem o vencido (ex.: se renegociar com a marca)
              </label>
            </div>
          )}

          <p className={`text-title-md font-bold ${c.cobre ? 'text-status-ok' : 'text-status-alert'}`}>
            {c.cobre
              ? `Cobre${c.sobra_centavos > 0 ? ` e sobram ${formatarReais(c.sobra_centavos)}` : ', justinho'} até ${formatarData(c.ate)}.`
              : `Não cobre: faltam ${formatarReais(c.falta_centavos)} até ${formatarData(c.ate)}.`}
          </p>
          <p className="text-body-md text-ink-secondary mt-1">
            Caixa {formatarReais(c.caixa_centavos)} + a receber previsto {formatarReais(c.total_a_receber_previsto_centavos)}{' '}
            contra {formatarReais(c.total_a_pagar_centavos)} a pagar às marcas. O a receber é previsão pelo combinado com as
            clientes, não dinheiro garantido.
          </p>
          {c.aviso && <p className="text-body-md font-semibold mt-2">{c.aviso}</p>}

          <label className="block mt-4 text-body-md">
            Quanto você já tem em caixa hoje? (R$)
            <input
              inputMode="decimal"
              placeholder="0,00"
              value={caixaTexto}
              onChange={(e) => setCaixaTexto(e.target.value)}
              className="ml-2 w-32 min-h-[40px] px-2 rounded-md border border-border-strong bg-surface-raised"
            />
          </label>

          <div className="grid md:grid-cols-2 gap-6 mt-5">
            <div>
              <h4 className="font-bold mb-1">A pagar às marcas</h4>
              {c.boletos_na_janela.length === 0 ? (
                <p className="text-ink-muted text-body-md">Nenhum boleto vence nesta janela.</p>
              ) : (
                <ul className="divide-y divide-border-hairline">{c.boletos_na_janela.map(linhaBoleto)}</ul>
              )}
            </div>
            <div>
              <h4 className="font-bold mb-1">A receber previsto das clientes</h4>
              {c.recebimentos_previstos.length === 0 ? (
                <p className="text-ink-muted text-body-md">Nenhum recebimento combinado nesta janela.</p>
              ) : (
                <ul className="divide-y divide-border-hairline">
                  {c.recebimentos_previstos.map((p, i) => (
                    <li key={`${p.conta_id}-${i}`} className="flex justify-between gap-2 py-2.5">
                      <span>
                        {p.cliente_nome} <span className="text-meta text-ink-muted">· {formatarData(p.vencimento)}</span>
                      </span>
                      <span className="tabular-nums font-semibold">{formatarReais(p.valor_centavos)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {c.total_sem_data_centavos > 0 && (
                <p className="text-meta text-ink-muted mt-2">
                  Fora da previsão: {formatarReais(c.total_sem_data_centavos)} em contas sem data combinada.
                </p>
              )}
            </div>
          </div>

          {c.contas_vencidas.length > 0 && (
            <div className="mt-5">
              <h4 className="font-bold mb-1">
                Clientes vencidas para cobrar ({formatarReais(c.total_vencido_clientes_centavos)})
              </h4>
              <p className="text-meta text-ink-muted mb-2">
                Esse valor não entrou na previsão acima. O botão só abre o WhatsApp com a mensagem pronta; nada é enviado sem
                você confirmar lá.
              </p>
              <ul className="divide-y divide-border-hairline">
                {c.contas_vencidas.map((conta) => {
                  const link = linkWhatsApp(
                    conta.cliente_telefone,
                    mensagemCobranca(conta.cliente_nome, conta.cobranca, formatarReais)
                  );
                  return (
                    <li key={conta.conta_id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <span>
                        {conta.cliente_nome} · {formatarReais(conta.valor_vencido_centavos)}{' '}
                        <span className="text-meta text-ink-muted">({conta.dias_atraso} dia(s) de atraso)</span>
                      </span>
                      {link ? (
                        <a
                          href={link}
                          target="_blank"
                          rel="noreferrer"
                          className="min-h-[44px] inline-flex items-center px-4 rounded-md text-label-strong border border-border-strong hover:bg-surface-sunken"
                        >
                          Cobrar no WhatsApp
                        </a>
                      ) : (
                        <span className="text-meta text-ink-muted">sem telefone cadastrado</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </>
      )}
    </Cartao>
  );
}
