import { useState, type FormEvent } from 'react';
import { formatarLinhaDigitavel, hojeNoFuso, lerCodigoBoleto, type BoletoLido } from '@consultorasync/core';
import { useApiGet, apiFetch, formatarReais, formatarData, ApiError } from '../lib/api';
import { useSessao } from '../app/SessaoContext';
import { Cartao, Indicador } from '../layout/ui';
import { VisorLeituraHibrido } from '../components/VisorLeituraHibrido';

interface Boleto {
  id: string;
  descricao: string;
  valor_centavos: number;
  vencimento: string;
  linha_digitavel: string | null;
  status: 'ABERTO' | 'PAGO' | 'CANCELADO' | 'SUBSTITUIDO';
  situacao_vencimento: { situacao: 'EM_DIA' | 'VENCE_HOJE' | 'VENCIDO' } | null;
  vencido: boolean;
  pago_em: string | null;
  valor_pago_centavos: number | null;
  encargos_centavos: number;
  motivo_status: string | null;
  pedido_cancelado: boolean;
  itens_em_falta: number;
  cobertura_estimada: { vendido_centavos: number; recebido_estimado_centavos: number } | null;
  substitui: { id: string; descricao: string } | null;
  marca_id: string | null;
  marca_nome: string | null;
  compra_id: string | null;
  compra_numero_pedido: string | null;
}

interface RespostaBoletos {
  boletos: Boleto[];
  total_aberto_centavos: number;
  total_vencido_centavos: number;
  total_pago_centavos: number;
  total_encargos_centavos: number;
  pedidos_sem_boleto: Array<{ id: string; numero_pedido: string | null; marca_nome: string | null; data_pedido: string }>;
}

interface MarcaOpcao {
  id: string;
  nome: string;
}

interface PedidoOpcao {
  id: string;
  marca_id?: string;
  marca_nome: string;
  numero_pedido: string | null;
  data_pedido: string;
}

/** "1.234,56" ou "1234.56" → centavos; null se não for um valor. */
function lerValor(texto: string): number | null {
  const limpo = texto.replace(/r\$/i, '').replace(/\s/g, '');
  if (!/^\d[\d.,]*$/.test(limpo)) return null;
  const normal = limpo.includes(',') ? limpo.replace(/\./g, '').replace(',', '.') : limpo;
  const n = Number(normal);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

const campo = 'w-full min-h-[44px] px-3 rounded-md border border-border-strong bg-surface-raised text-body-md text-ink-primary';
const botaoSecundario = 'min-h-[44px] px-3 rounded-md border border-border-strong bg-surface-raised hover:bg-surface-sunken text-label-strong text-ink-primary';

/** Boletos que a revendedora paga às marcas: adicionar, acompanhar o vencimento e marcar como pago. */
export function BoletosCartao() {
  const { token, notificarAlteracao } = useSessao();
  const { dados, erro: erroCarga, carregando } = useApiGet<RespostaBoletos>('/boletos');
  const { dados: marcas } = useApiGet<MarcaOpcao[]>('/marcas');
  const { dados: pedidos } = useApiGet<PedidoOpcao[]>('/compras-marca');

  const [aberto, setAberto] = useState(false);
  const [descricao, setDescricao] = useState('');
  const [valor, setValor] = useState('');
  const [vencimento, setVencimento] = useState('');
  const [linha, setLinha] = useState('');
  const [marcaId, setMarcaId] = useState('');
  const [compraId, setCompraId] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [mostrarPagos, setMostrarPagos] = useState(false);
  const [lendo, setLendo] = useState(false);
  const [lido, setLido] = useState<BoletoLido | null>(null);
  const [confirmarParecido, setConfirmarParecido] = useState(false);
  const [pagando, setPagando] = useState<string | null>(null);

  const limpar = () => {
    setDescricao('');
    setValor('');
    setVencimento('');
    setLinha('');
    setMarcaId('');
    setCompraId('');
    setLendo(false);
    setLido(null);
    setConfirmarParecido(false);
  };

  /** Preenche valor, vencimento e linha a partir do código lido pela câmera, colado ou digitado. */
  const usarCodigo = (codigo: string, origem: 'camera' | 'campo') => {
    const r = lerCodigoBoleto(codigo, hojeNoFuso());
    if (!r.ok) {
      // No campo, só avisa quando os números já estão completos
      if (origem === 'camera' || [44, 47, 48].includes(codigo.replace(/\D/g, '').length)) setErro(r.motivo);
      return;
    }
    setErro(null);
    setLido(r.boleto);
    setLinha(formatarLinhaDigitavel(r.boleto.linhaDigitavel));
    if (r.boleto.valorCentavos) setValor((r.boleto.valorCentavos / 100).toFixed(2).replace('.', ','));
    if (r.boleto.vencimento) setVencimento(r.boleto.vencimento);
    setLendo(false);
  };

  const executar = async (acao: () => Promise<unknown>, mensagem: string) => {
    setErro(null);
    setAviso(null);
    setSalvando(true);
    try {
      await acao();
      setAviso(mensagem);
      notificarAlteracao();
      return true;
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível concluir.');
      // Boleto parecido com um já lançado: salvar de novo confirma
      if (e instanceof ApiError && e.status === 409 && e.message.includes('Salve de novo')) setConfirmarParecido(true);
      return false;
    } finally {
      setSalvando(false);
    }
  };

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    const centavos = lerValor(valor);
    if (descricao.trim().length < 2) return setErro('Dê um nome ao boleto, por exemplo "Pedido do ciclo 17".');
    if (centavos === null) return setErro('Informe o valor do boleto, por exemplo 260,00.');
    if (!vencimento) return setErro('Informe a data de vencimento.');
    if (!marcaId && !compraId) return setErro('Escolha a marca do boleto ou o pedido a que ele pertence.');
    const ok = await executar(
      () =>
        apiFetch('/boletos', token, {
          method: 'POST',
          body: JSON.stringify({
            descricao: descricao.trim(),
            valor_centavos: centavos,
            vencimento,
            linha_digitavel: linha.trim() || null,
            marca_id: marcaId || null,
            compra_id: compraId || null,
            confirmar_parecido: confirmarParecido
          })
        }),
      'Boleto adicionado.'
    );
    if (ok) {
      limpar();
      setAberto(false);
    }
  };

  const copiarLinha = async (b: Boleto) => {
    try {
      await navigator.clipboard.writeText(b.linha_digitavel ?? '');
      setAviso('Linha digitável copiada.');
    } catch {
      setErro('Não foi possível copiar a linha digitável.');
    }
  };

  const boletos = dados?.boletos ?? [];
  const abertos = boletos.filter((b) => b.status === 'ABERTO');
  const pagos = boletos.filter((b) => b.status === 'PAGO');
  const historico = boletos.filter((b) => b.status === 'CANCELADO' || b.status === 'SUBSTITUIDO');

  /** Pede o motivo antes de uma ação que muda o histórico do boleto. */
  const comMotivo = (b: Boleto, rota: 'reabrir' | 'cancelar', pergunta: string, mensagem: string) => {
    const motivo = window.prompt(pergunta);
    if (motivo === null) return;
    executar(() => apiFetch(`/boletos/${b.id}/${rota}`, token, { method: 'POST', body: JSON.stringify({ motivo }) }), mensagem);
  };

  return (
    <Cartao className="p-5 mt-6">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h3 className="text-title-md font-bold">Boletos das marcas</h3>
          <p className="text-meta text-ink-secondary">O que você tem a pagar às marcas pelos pedidos. Não entra na conta das clientes.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setAberto((v) => !v);
            setErro(null);
          }}
          className="min-h-[44px] px-4 rounded-md bg-brand-primary hover:bg-brand-hover text-ink-inverse text-label-strong"
        >
          {aberto ? 'Fechar' : '+ Adicionar boleto'}
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 mb-4">
        <Indicador rotulo="A pagar" valor={formatarReais(dados?.total_aberto_centavos)} detalhe={`${abertos.length} boleto(s) em aberto`} tom="alerta" />
        <Indicador rotulo="Vencido" valor={formatarReais(dados?.total_vencido_centavos)} detalhe="em aberto com data passada" tom={dados?.total_vencido_centavos ? 'alerta' : 'neutro'} />
        <Indicador rotulo="Pago" valor={formatarReais(dados?.total_pago_centavos)} detalhe={`${pagos.length} boleto(s)`} tom="ok" />
      </div>

      {erro && <p role="alert" className="mb-3 p-3 rounded-md bg-status-alert-bg text-status-alert text-body-md">{erro}</p>}
      {aviso && !erro && <p role="status" className="mb-3 text-meta text-ink-secondary">{aviso}</p>}
      {erroCarga && <p className="mb-3 p-3 rounded-md bg-status-alert-bg text-status-alert">{erroCarga}</p>}

      {aberto && (
        <form onSubmit={salvar} className="mb-5 p-4 rounded-md bg-surface-sunken border border-border-hairline grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Ler o código: a câmera preenche valor, vencimento e linha digitável */}
          <div className="sm:col-span-2 flex flex-col gap-2">
            {lendo ? (
              <div className="p-3 rounded-md bg-surface-raised border border-border-hairline flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-label-strong">Aponte a câmera para o código de barras do boleto</span>
                  <button type="button" className="text-meta font-semibold text-ink-secondary min-h-[36px] px-2" onClick={() => setLendo(false)}>
                    Fechar
                  </button>
                </div>
                <span className="text-meta text-ink-muted">Deite o celular, deixe o código inteiro dentro da faixa e com boa luz.</span>
                <VisorLeituraHibrido modo="boleto" autoStart onCodigoLido={(c) => usarCodigo(c, 'camera')} placeholderManual="Ou cole a linha digitável aqui" />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setErro(null);
                  setLendo(true);
                }}
                className="min-h-touch-target rounded-md border border-dashed border-brand-primary text-brand-primary font-semibold hover:bg-brand-subtle"
              >
                Escanear código do boleto
              </button>
            )}
            {lido && (
              <p role="status" className="p-2 rounded-md bg-status-available-bg text-status-available text-meta">
                Boleto lido{lido.bancoNome ? ` · ${lido.bancoNome}` : ''}
                {lido.valorCentavos ? ` · ${formatarReais(lido.valorCentavos)}` : ' · sem valor no código, informe abaixo'}
                {lido.vencimento ? ` · vence ${lido.vencimento.split('-').reverse().join('/')}` : ' · sem vencimento no código, informe abaixo'}
                {lido.vencimento && lido.vencimento < hojeNoFuso() ? ' (data já passou: confira)' : ''}. Confira e salve.
              </p>
            )}
          </div>
          <label className="text-meta text-ink-secondary sm:col-span-2">
            Descrição
            <input className={campo} value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Ex.: Pedido do ciclo 17" maxLength={120} />
          </label>
          <label className="text-meta text-ink-secondary">
            Valor (R$)
            <input className={campo} value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" inputMode="decimal" />
          </label>
          <label className="text-meta text-ink-secondary">
            Vencimento
            <input className={campo} type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} />
          </label>
          <label className="text-meta text-ink-secondary">
            Marca {compraId ? '(vem do pedido)' : ''}
            <select className={campo} value={marcaId} onChange={(e) => setMarcaId(e.target.value)}>
              <option value="">{compraId ? 'A do pedido' : 'Escolha a marca'}</option>
              {(marcas ?? []).map((m) => (
                <option key={m.id} value={m.id}>{m.nome}</option>
              ))}
            </select>
          </label>
          <label className="text-meta text-ink-secondary">
            Pedido (opcional)
            <select className={campo} value={compraId} onChange={(e) => setCompraId(e.target.value)}>
              <option value="">Sem pedido</option>
              {(pedidos ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.marca_nome} · {formatarData(p.data_pedido)}{p.numero_pedido ? ` · nº ${p.numero_pedido}` : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="text-meta text-ink-secondary sm:col-span-2">
            Linha digitável (opcional)
            <input
              className={campo}
              value={linha}
              onChange={(e) => {
                setLinha(e.target.value);
                usarCodigo(e.target.value, 'campo');
              }}
              placeholder="Os 47 números do boleto (preenche valor e vencimento)"
              inputMode="numeric"
            />
          </label>
          <div className="sm:col-span-2 flex justify-end gap-2">
            <button type="button" className={botaoSecundario} onClick={() => { limpar(); setAberto(false); setErro(null); }}>Cancelar</button>
            <button type="submit" disabled={salvando} className="min-h-[44px] px-4 rounded-md bg-brand-primary hover:bg-brand-hover text-ink-inverse text-label-strong disabled:opacity-60">
              {salvando ? 'Salvando…' : confirmarParecido ? 'Salvar mesmo assim' : 'Salvar boleto'}
            </button>
          </div>
        </form>
      )}

      {(dados?.pedidos_sem_boleto.length ?? 0) > 0 && (
        <p className="mb-3 p-3 rounded-md bg-status-waiting-bg text-status-waiting text-meta">
          {dados!.pedidos_sem_boleto.length} pedido(s) conferido(s) ainda sem boleto:{' '}
          {dados!.pedidos_sem_boleto.map((p) => `${p.marca_nome ?? 'marca'}${p.numero_pedido ? ` nº ${p.numero_pedido}` : ''}`).join(', ')}.
        </p>
      )}

      {carregando && !dados ? (
        <p className="text-ink-secondary">Carregando…</p>
      ) : abertos.length === 0 ? (
        <p className="text-body-md text-ink-secondary">Nenhum boleto em aberto.</p>
      ) : (
        <ul className="divide-y divide-border-hairline">
          {abertos.map((b) => (
            <LinhaBoleto key={b.id} b={b} salvando={salvando} onCopiar={copiarLinha}>
              {pagando === b.id ? (
                <FormPagamento
                  b={b}
                  salvando={salvando}
                  onCancelar={() => setPagando(null)}
                  onPagar={async (corpo) => {
                    if (await executar(() => apiFetch(`/boletos/${b.id}/pagar`, token, { method: 'POST', body: JSON.stringify(corpo) }), `Boleto "${b.descricao}" marcado como pago.`))
                      setPagando(null);
                  }}
                />
              ) : (
                <button type="button" disabled={salvando} className="min-h-[44px] px-3 rounded-md bg-brand-primary hover:bg-brand-hover text-ink-inverse text-label-strong disabled:opacity-60"
                  onClick={() => setPagando(b.id)}>
                  Marcar como pago
                </button>
              )}
              <button type="button" disabled={salvando} className={botaoSecundario}
                onClick={() => comMotivo(b, 'cancelar', 'Por que a marca cancelou este boleto?', `Boleto "${b.descricao}" cancelado.`)}>
                Cancelado pela marca
              </button>
              <button type="button" disabled={salvando} className={botaoSecundario}
                onClick={() => {
                  if (window.confirm(`Excluir o boleto "${b.descricao}"? Use só se ele foi lançado por engano. Isso não pode ser desfeito.`))
                    executar(() => apiFetch(`/boletos/${b.id}`, token, { method: 'DELETE' }), 'Boleto excluído.');
                }}>
                Excluir
              </button>
            </LinhaBoleto>
          ))}
        </ul>
      )}

      {pagos.length > 0 && (
        <div className="mt-4">
          <button type="button" className="text-label-strong text-brand-primary underline min-h-[44px]" onClick={() => setMostrarPagos((v) => !v)}>
            {mostrarPagos ? 'Esconder pagos' : `Ver ${pagos.length} boleto(s) pago(s)`}
          </button>
          {mostrarPagos && (
            <ul className="divide-y divide-border-hairline">
              {pagos.map((b) => (
                <LinhaBoleto key={b.id} b={b} salvando={salvando} onCopiar={copiarLinha}>
                  <button type="button" disabled={salvando} className={botaoSecundario}
                    onClick={() => comMotivo(b, 'reabrir', 'Por que desfazer o pagamento?', `Boleto "${b.descricao}" voltou para em aberto.`)}>
                    Desfazer pagamento
                  </button>
                </LinhaBoleto>
              ))}
            </ul>
          )}
        </div>
      )}

      {historico.length > 0 && (
        <details className="mt-2">
          <summary className="text-label-strong text-ink-secondary min-h-[44px] flex items-center cursor-pointer">Cancelados e substituídos ({historico.length})</summary>
          <ul className="divide-y divide-border-hairline">
            {historico.map((b) => (
              <LinhaBoleto key={b.id} b={b} salvando={salvando} onCopiar={copiarLinha}>
                {null}
              </LinhaBoleto>
            ))}
          </ul>
        </details>
      )}
    </Cartao>
  );
}

function LinhaBoleto({ b, children, onCopiar }: { b: Boleto; salvando: boolean; onCopiar: (b: Boleto) => void; children: React.ReactNode }) {
  return (
    <li className="py-3 flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-body-md font-bold text-ink-primary">
          {b.descricao}
          {b.vencido && <span className="ml-2 px-2 py-0.5 rounded bg-status-alert-bg text-status-alert text-meta font-bold">Vencido</span>}
          {b.situacao_vencimento?.situacao === 'VENCE_HOJE' && <span className="ml-2 px-2 py-0.5 rounded bg-status-reserved-bg text-status-reserved text-meta font-bold">Vence hoje</span>}
          {b.status === 'CANCELADO' && <span className="ml-2 px-2 py-0.5 rounded bg-surface-sunken text-ink-secondary text-meta font-bold">Cancelado</span>}
          {b.status === 'SUBSTITUIDO' && <span className="ml-2 px-2 py-0.5 rounded bg-surface-sunken text-ink-secondary text-meta font-bold">Substituído</span>}
          {b.status === 'PAGO' && <span className="ml-2 px-2 py-0.5 rounded bg-status-available-bg text-status-available text-meta font-bold">Pago</span>}
        </p>
        <p className="text-meta text-ink-secondary">
          <span className="font-bold text-ink-primary tabular-nums">{formatarReais(b.valor_centavos)}</span> · vence em {formatarData(`${b.vencimento}T12:00:00`)}
          {b.marca_nome ? ` · ${b.marca_nome}` : ''}
          {b.compra_numero_pedido ? ` · pedido nº ${b.compra_numero_pedido}` : b.compra_id ? ' · ligado a um pedido' : ''}
          {b.pago_em ? ` · pago em ${formatarData(b.pago_em)}` : ''}
          {b.encargos_centavos > 0 ? ` · ${formatarReais(b.encargos_centavos)} de juros e multa` : ''}
        </p>
        {b.motivo_status && <p className="text-meta text-ink-muted">{b.motivo_status}</p>}
        {b.substitui && <p className="text-meta text-ink-muted">Substitui "{b.substitui.descricao}"</p>}
        {b.pedido_cancelado && b.status === 'ABERTO' && (
          <p className="text-meta text-status-alert">O pedido deste boleto foi cancelado. Confira com a marca se a cobrança continua.</p>
        )}
        {b.itens_em_falta > 0 && b.status === 'ABERTO' && (
          <p className="text-meta text-status-reserved">{b.itens_em_falta} item(ns) não vieram. Confira se o boleto não cobra o que faltou.</p>
        )}
        {b.cobertura_estimada && b.cobertura_estimada.vendido_centavos > 0 && (
          <p className="text-meta text-ink-secondary">
            Estimativa: as clientes já pagaram {formatarReais(b.cobertura_estimada.recebido_estimado_centavos)} de{' '}
            {formatarReais(b.cobertura_estimada.vendido_centavos)} vendidos deste pedido.
          </p>
        )}
        {b.linha_digitavel && (
          <button type="button" onClick={() => onCopiar(b)} className="text-meta text-brand-primary underline min-h-[44px] text-left break-all">
            Copiar linha digitável ({b.linha_digitavel.slice(0, 10)}…)
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </li>
  );
}

const MOTIVOS: Array<{ valor: 'JUROS_MULTA' | 'DESCONTO' | 'OUTRO'; rotulo: string; quando: 'maior' | 'menor' | 'ambos' }> = [
  { valor: 'JUROS_MULTA', rotulo: 'Juros e multa', quando: 'maior' },
  { valor: 'DESCONTO', rotulo: 'Desconto da marca', quando: 'menor' },
  { valor: 'OUTRO', rotulo: 'Outro motivo', quando: 'ambos' }
];

/** Data e valor do pagamento. Valor diferente do boleto pede o motivo. */
function FormPagamento({ b, salvando, onPagar, onCancelar }: {
  b: Boleto;
  salvando: boolean;
  onPagar: (corpo: { data_pagamento: string; valor_pago_centavos: number; motivo_diferenca: string | null }) => void;
  onCancelar: () => void;
}) {
  const [data, setData] = useState(hojeNoFuso());
  const [valor, setValor] = useState((b.valor_centavos / 100).toFixed(2).replace('.', ','));
  const [motivo, setMotivo] = useState('');
  const centavos = lerValor(valor);
  const diferenca = centavos === null ? 0 : centavos - b.valor_centavos;
  const opcoes = MOTIVOS.filter((m) => m.quando === 'ambos' || (diferenca > 0 ? m.quando === 'maior' : m.quando === 'menor'));
  return (
    <div className="flex flex-wrap items-end gap-2 p-2 rounded-md bg-surface-sunken">
      <label className="text-meta text-ink-secondary">
        Pago em
        <input className={campo} type="date" value={data} max={hojeNoFuso()} onChange={(e) => setData(e.target.value)} />
      </label>
      <label className="text-meta text-ink-secondary">
        Valor pago (R$)
        <input className={campo} value={valor} onChange={(e) => setValor(e.target.value)} inputMode="decimal" />
      </label>
      {diferenca !== 0 && (
        <label className="text-meta text-ink-secondary">
          {diferenca > 0 ? 'Pagou a mais por' : 'Pagou a menos por'}
          <select className={campo} value={motivo} onChange={(e) => setMotivo(e.target.value)}>
            <option value="">Escolha</option>
            {opcoes.map((m) => (
              <option key={m.valor} value={m.valor}>{m.rotulo}</option>
            ))}
          </select>
        </label>
      )}
      <button type="button" className={botaoSecundario} onClick={onCancelar}>Voltar</button>
      <button type="button" disabled={salvando || centavos === null}
        className="min-h-[44px] px-3 rounded-md bg-brand-primary hover:bg-brand-hover text-ink-inverse text-label-strong disabled:opacity-60"
        onClick={() => onPagar({ data_pagamento: data, valor_pago_centavos: centavos ?? b.valor_centavos, motivo_diferenca: diferenca === 0 ? null : motivo || null })}>
        Confirmar pagamento
      </button>
    </div>
  );
}
