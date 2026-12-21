import { useState } from 'react';
import type { ResumoCobranca } from '@consultorasync/core';
import { BotaoMensagem } from '../app/mensagens/BotaoMensagem';
import { valoresCobrancaConta } from '../app/mensagens/modelos';
import { useApiGet, formatarReais, formatarData } from '../lib/api';
import { Botao, Cartao, Filtros } from '../layout/ui';

/**
 * Tela de cobertura (issue #9): o que vai entrar das clientes cobre o que
 * vai vencer nas marcas? Boleto vencido entra na conta por padrão e
 * aparece no topo; o interruptor é só simulação. Nada é pago nem enviado
 * daqui: copiar linha digitável e abrir WhatsApp são ações dela.
 *
 * Clareza (feedback de 21/12/2026): o caixa começa com a sugestão do
 * sistema (recebido líquido − boletos já pagos − devoluções), sempre
 * identificada como sugestão editável — campo vazio valendo zero fazia a
 * tela dizer "faltam R$ 270" para quem já tinha recebido a encomenda
 * inteira. O título separa a janela ("próximos 7 dias, até 27/12") do
 * vencimento concreto ("boleto de R$ 270 vence hoje, 21/12").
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

interface CaixaSugerido {
  valor_centavos: number;
  recebido_liquido_centavos: number;
  boletos_pagos_centavos: number;
  devolvido_centavos: number;
  diferenca_centavos: number;
  negativa: boolean;
}

interface Cobertura {
  ate: string;
  caixa_centavos: number;
  caixa_origem: 'informado' | 'sugerido';
  caixa_sugerido: CaixaSugerido;
  boletos_vencidos: BoletoCobertura[];
  total_vencido_centavos: number;
  incluir_vencidos: boolean;
  boletos_na_janela: BoletoCobertura[];
  total_a_pagar_centavos: number;
  proximo_boleto: BoletoCobertura | null;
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

/** "hoje, 21/12/26" / "amanhã, 22/12/26" / "em 3 dias, 24/12/26". */
function quandoVence(b: BoletoCobertura): string {
  if (b.dias_para_vencer === 0) return `hoje, ${formatarData(b.vencimento)}`;
  if (b.dias_para_vencer === 1) return `amanhã, ${formatarData(b.vencimento)}`;
  return `em ${b.dias_para_vencer} dias, ${formatarData(b.vencimento)}`;
}

const textoValor = (centavos: number) => (centavos / 100).toFixed(2).replace('.', ',');

export function CoberturaCartao() {
  const [janela, setJanela] = useState<Janela>('7');
  // null = ela ainda não informou: a conta usa a sugestão do sistema.
  const [caixaTexto, setCaixaTexto] = useState<string | null>(null);
  const [incluirVencidos, setIncluirVencidos] = useState(true);
  const [copiado, setCopiado] = useState<string | null>(null);

  const caixaInformadoCentavos =
    caixaTexto === null ? null : Math.round((Number(caixaTexto.replace(/\./g, '').replace(',', '.')) || 0) * 100);
  const { dados: c, erro, recarregar } = useApiGet<Cobertura>(
    `/financeiro/cobertura?janela=${janela}&incluir_vencidos=${incluirVencidos}` +
      (caixaInformadoCentavos === null ? '' : `&caixa_centavos=${caixaInformadoCentavos}`)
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
            : `vence ${quandoVence(b)}`}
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

  const rotuloJanela = janela === 'mes' ? 'neste mês' : `nos próximos ${janela} dias`;
  const sugestao = c?.caixa_sugerido;
  const usandoSugestao = c?.caixa_origem === 'sugerido';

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

      {c && sugestao && (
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
              ? `Cobre ${rotuloJanela} (até ${formatarData(c.ate)})${c.sobra_centavos > 0 ? ` e sobram ${formatarReais(c.sobra_centavos)}` : ', justinho'}.`
              : `Não cobre ${rotuloJanela} (até ${formatarData(c.ate)}): faltam ${formatarReais(c.falta_centavos)}.`}
          </p>
          {c.proximo_boleto && (
            <p className="text-body-md font-semibold mt-1">
              O próximo vencimento é o boleto {c.proximo_boleto.marca_nome ? `da ${c.proximo_boleto.marca_nome}` : 'da marca'}, de{' '}
              {formatarReais(c.proximo_boleto.valor_centavos)}, que vence {quandoVence(c.proximo_boleto)}.
            </p>
          )}
          <p className="text-body-md text-ink-secondary mt-1">
            A conta: caixa {usandoSugestao ? 'sugerido' : 'que você informou'} de {formatarReais(c.caixa_centavos)} +{' '}
            {formatarReais(c.total_a_receber_previsto_centavos)} a receber previsto das clientes ={' '}
            {formatarReais(c.caixa_centavos + c.total_a_receber_previsto_centavos)}, contra{' '}
            {formatarReais(c.total_a_pagar_centavos)} a pagar às marcas {rotuloJanela}
            {c.incluir_vencidos && c.total_vencido_centavos > 0 ? ' (já contando o vencido)' : ''}. O a receber é previsão
            pelo combinado com as clientes, não dinheiro garantido.
          </p>
          {c.aviso && <p className="text-body-md font-semibold mt-2">{c.aviso}</p>}

          <div className="mt-4 p-3 rounded-md bg-surface-sunken border border-border-hairline">
            <label className="block text-body-md font-semibold">
              Quanto você já tem em caixa hoje? (R$)
              <input
                inputMode="decimal"
                placeholder="0,00"
                value={caixaTexto ?? textoValor(sugestao.valor_centavos)}
                onChange={(e) => setCaixaTexto(e.target.value)}
                className="ml-2 w-32 min-h-[40px] px-2 rounded-md border border-border-strong bg-surface-raised"
              />
            </label>
            {usandoSugestao ? (
              <p className="text-body-md text-ink-secondary mt-2">
                {sugestao.negativa ? (
                  <>
                    Sugerimos <strong>{formatarReais(0)}</strong>: pelo que está registrado, você já pagou{' '}
                    {formatarReais(sugestao.boletos_pagos_centavos)} de boletos e recebeu líquido{' '}
                    {formatarReais(sugestao.recebido_liquido_centavos)} das clientes — a conta daria negativa. Se você tem
                    dinheiro em mãos (de fora do sistema, por exemplo), informe o valor acima.
                  </>
                ) : (
                  <>
                    Sugerimos <strong>{formatarReais(sugestao.valor_centavos)}</strong> pelo que você já recebeu líquido das
                    clientes ({formatarReais(sugestao.recebido_liquido_centavos)}) menos os boletos que já pagou às marcas (
                    {formatarReais(sugestao.boletos_pagos_centavos)})
                    {sugestao.devolvido_centavos > 0 &&
                      ` e as devoluções em dinheiro (${formatarReais(sugestao.devolvido_centavos)})`}
                    . É só um ponto de partida: o sistema não sabe quanto desse dinheiro você já gastou fora dele. Confira
                    quanto você realmente tem em mãos e ajuste o valor acima se for diferente.
                  </>
                )}
              </p>
            ) : (
              <p className="text-body-md text-ink-secondary mt-2">
                Usando o valor que você informou. A sugestão pelo recebido menos os boletos pagos seria{' '}
                {formatarReais(sugestao.valor_centavos)}.{' '}
                <button type="button" className="underline font-semibold min-h-[36px]" onClick={() => setCaixaTexto(null)}>
                  Voltar à sugestão
                </button>
              </p>
            )}
          </div>

          <div className="grid md:grid-cols-2 gap-6 mt-5">
            <div>
              <h4 className="font-bold mb-1">A pagar às marcas {rotuloJanela}</h4>
              {c.boletos_na_janela.length === 0 ? (
                <p className="text-ink-muted text-body-md">Nenhum boleto vence {rotuloJanela}.</p>
              ) : (
                <ul className="divide-y divide-border-hairline">{c.boletos_na_janela.map(linhaBoleto)}</ul>
              )}
            </div>
            <div>
              <h4 className="font-bold mb-1">A receber previsto das clientes {rotuloJanela}</h4>
              {c.recebimentos_previstos.length === 0 ? (
                <p className="text-ink-muted text-body-md">
                  Nenhum recebimento combinado {rotuloJanela}
                  {c.total_a_receber_previsto_centavos === 0 ? ' — por isso a conta depende só do caixa.' : '.'}
                </p>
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
                  Fora da previsão: {formatarReais(c.total_sem_data_centavos)} em contas sem data combinada (não dá para
                  saber quando entram).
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
                Esse valor não entrou na previsão acima, porque já venceu e ainda não foi pago. O botão só abre o WhatsApp
                com a mensagem pronta; nada é enviado sem você confirmar lá.
              </p>
              <ul className="divide-y divide-border-hairline">
                {c.contas_vencidas.map((conta) => (
                  <li key={conta.conta_id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <span>
                      {conta.cliente_nome} · {formatarReais(conta.valor_vencido_centavos)}{' '}
                      <span className="text-meta text-ink-muted">({conta.dias_atraso} dia(s) de atraso)</span>
                      {!conta.cliente_telefone && <span className="text-meta text-ink-muted"> · sem telefone cadastrado</span>}
                    </span>
                    <BotaoMensagem
                      cliente={{ nome: conta.cliente_nome, telefone: conta.cliente_telefone }}
                      valores={valoresCobrancaConta(conta.cobranca)}
                      categoriaSugerida="COBRANCA_VENCIDA"
                      rotulo={conta.cliente_telefone ? 'Cobrar no WhatsApp' : 'Copiar mensagem'}
                      variante="secundario"
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </Cartao>
  );
}
