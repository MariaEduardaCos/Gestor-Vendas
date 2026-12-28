import { useEffect, useMemo, useRef, useState } from 'react';
import { MARCAS_CONHECIDAS, normalizarTexto, type MarcaConhecida } from '@consultorasync/core';
import { apiFetch, formatarData, useApiGet } from '../../lib/api';
import { useSessao } from '../../app/SessaoContext';
import { useAcoes } from '../../app/AcoesContext';
import { Botao, CabecalhoPagina, Cartao } from '../../layout/ui';
import { CatalogoModal } from './CatalogoModal';

export interface MarcaDTO {
  id: string;
  nome: string;
  percentual_padrao: number | null;
  pedido_minimo_centavos?: number | null;
  catalogo_ciclo: string | null;
  catalogo_atualizado_em: string | null;
  quantidade_produtos: number;
  catalogo_compartilhado_quantidade: number;
  catalogo_oficial_ciclo?: string | null;
}

interface Escolha {
  marcada: boolean;
  percentual: string;
  /** Nível/segmentação escolhido (Natura/Avon); vazio = percentual inicial. */
  nivel: string;
  /** true depois que ela digita o percentual: trocar de nível não sobrescreve o ajuste dela. */
  percentualAjustado: boolean;
}

interface MarcaCriada {
  nome: string;
  catalogo_automatico: { carregado: boolean; ciclo?: string; novos?: number; erro?: string } | null;
}

export function MarcasPage() {
  const { token, notificarAlteracao } = useSessao();
  const { avisar } = useAcoes();
  const { dados } = useApiGet<MarcaDTO[]>('/marcas');
  const minhas = dados ?? [];
  const [catalogoDe, setCatalogoDe] = useState<MarcaDTO | null>(null);

  // Marcas conhecidas que a revendedora ainda não adicionou + campo para outra marca.
  const disponiveis = useMemo(
    () => MARCAS_CONHECIDAS.filter((c) => !minhas.some((m) => normalizarTexto(m.nome) === normalizarTexto(c.nome))),
    [minhas]
  );
  const [escolhas, setEscolhas] = useState<Record<string, Escolha>>({});
  const [outraNome, setOutraNome] = useState('');
  const [outraPercentual, setOutraPercentual] = useState('');
  const [percentuais, setPercentuais] = useState<Record<string, string>>({});
  const [minimos, setMinimos] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    setPercentuais(Object.fromEntries(minhas.map((m) => [m.id, m.percentual_padrao != null ? String(m.percentual_padrao) : ''])));
    setMinimos(
      Object.fromEntries(
        minhas.map((m) => [
          m.id,
          m.pedido_minimo_centavos != null && m.pedido_minimo_centavos > 0
            ? (m.pedido_minimo_centavos / 100).toFixed(2).replace('.', ',')
            : ''
        ])
      )
    );
  }, [dados]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ciclo oficial novo entra sozinho ao abrir a tela (issue #32), sem botão.
  const sincronizou = useRef(false);
  useEffect(() => {
    if (sincronizou.current || !token) return;
    sincronizou.current = true;
    apiFetch<{ atualizadas: Array<{ marca_nome: string; ciclo: string }> }>('/marcas/catalogo-automatico/sincronizar', token, { method: 'POST' })
      .then((r) => {
        if (r.atualizadas.length > 0) {
          notificarAlteracao();
          avisar(`Catálogo atualizado automaticamente: ${r.atualizadas.map((a) => `${a.marca_nome} (${a.ciclo})`).join(', ')}.`);
        }
      })
      .catch(() => {
        // Sem rede/servidor: a tela continua com o ciclo já carregado; nada é prometido.
      });
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const escolha = (c: MarcaConhecida): Escolha =>
    escolhas[c.nome] ?? { marcada: false, percentual: String(c.percentualSugerido).replace('.', ','), nivel: '', percentualAjustado: false };
  const paraNumero = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')));
  const paraCentavos = (s: string) => {
    if (s.trim() === '') return null;
    const n = Number(s.replace(/\./g, '').replace(',', '.'));
    return Number.isNaN(n) ? Number.NaN : Math.round(n * 100);
  };

  const salvar = async () => {
    const novas = disponiveis
      .filter((c) => escolha(c).marcada)
      .map((c) => ({
        nome: c.nome,
        percentual_padrao: paraNumero(escolha(c).percentual),
        nivel: escolha(c).nivel || null
      }));
    if (outraNome.trim()) novas.push({ nome: outraNome.trim(), percentual_padrao: paraNumero(outraPercentual), nivel: null });
    const alteradas = minhas.filter(
      (m) =>
        paraNumero(percentuais[m.id] ?? '') !== m.percentual_padrao ||
        paraCentavos(minimos[m.id] ?? '') !== (m.pedido_minimo_centavos ?? null)
    );

    const invalida = [...novas.map((n) => n.percentual_padrao), ...alteradas.map((m) => paraNumero(percentuais[m.id] ?? ''))].some(
      (p) => p !== null && (Number.isNaN(p) || p < 0 || p > 100)
    );
    if (invalida) return avisar('O percentual precisa ser um número entre 0 e 100.');
    const minimoInvalido = alteradas.some((m) => {
      const c = paraCentavos(minimos[m.id] ?? '');
      return c !== null && (Number.isNaN(c) || c < 0);
    });
    if (minimoInvalido) return avisar('O pedido mínimo precisa ser um valor em reais maior ou igual a zero.');
    if (novas.length === 0 && alteradas.length === 0) return avisar('Nada para salvar.');

    setSalvando(true);
    try {
      const criadas: MarcaCriada[] = [];
      for (const n of novas) criadas.push(await apiFetch<MarcaCriada>('/marcas', token, { method: 'POST', body: JSON.stringify(n) }));
      for (const m of alteradas) {
        await apiFetch(`/marcas/${m.id}`, token, {
          method: 'PUT',
          body: JSON.stringify({
            nome: m.nome,
            percentual_padrao: paraNumero(percentuais[m.id] ?? ''),
            pedido_minimo_centavos: paraCentavos(minimos[m.id] ?? '')
          })
        });
      }
      setEscolhas({});
      setOutraNome('');
      setOutraPercentual('');
      notificarAlteracao();
      const comCatalogo = criadas.filter((c) => c.catalogo_automatico?.carregado);
      const comErro = criadas.filter((c) => c.catalogo_automatico && !c.catalogo_automatico.carregado);
      avisar(
        'Marcas salvas. Comissão e pedido mínimo serão usados automaticamente nos pedidos.' +
          (comCatalogo.length > 0
            ? ` Catálogo já carregado: ${comCatalogo.map((c) => `${c.nome} (${c.catalogo_automatico?.ciclo}, ${c.catalogo_automatico?.novos} produtos)`).join(', ')}.`
            : '') +
          (comErro.length > 0 ? ` Não consegui carregar o catálogo de ${comErro.map((c) => c.nome).join(', ')} agora; use Recarregar catálogo no cartão da marca.` : '')
      );
    } catch (e) {
      avisar((e as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <>
      <CabecalhoPagina
        titulo="Marcas e catálogos"
        descricao="Escolha as marcas que você vende e guarde a sua comissão de cada uma. Marca com catálogo oficial já entra com o catálogo do ciclo carregado e ele se atualiza sozinho a cada ciclo novo."
        acoes={<Botao onClick={salvar}>{salvando ? 'Salvando…' : 'Salvar marcas'}</Botao>}
      />

      <h3 className="text-title-md font-bold mb-2">Suas marcas</h3>
      {minhas.length === 0 ? (
        <p className="text-body-md text-ink-secondary mb-6">Você ainda não escolheu nenhuma marca. Marque abaixo as que você vende.</p>
      ) : (
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3 mb-8">
          {minhas.map((m) => (
            <Cartao key={m.id} className="p-4 flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <p className="text-title-md font-bold">{m.nome}</p>
                <CampoPercentual valor={percentuais[m.id] ?? ''} onChange={(v) => setPercentuais((p) => ({ ...p, [m.id]: v }))} rotulo={`Comissão ${m.nome}`} />
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className="text-meta text-ink-secondary" htmlFor={`minimo-${m.id}`}>
                  Pedido mínimo (opcional)
                </label>
                <span className="flex items-center gap-1">
                  <span className="text-meta text-ink-secondary">R$</span>
                  <input
                    id={`minimo-${m.id}`}
                    value={minimos[m.id] ?? ''}
                    onChange={(e) => setMinimos((prev) => ({ ...prev, [m.id]: e.target.value }))}
                    inputMode="decimal"
                    placeholder="0,00"
                    aria-label={`Pedido mínimo ${m.nome}`}
                    className="w-24 min-h-[38px] px-2 text-right rounded-md border border-border-strong bg-surface-raised tabular-nums text-body-sm"
                  />
                </span>
              </div>
              <p className="text-meta text-ink-secondary">
                {m.catalogo_ciclo
                  ? `Catálogo: ${m.catalogo_ciclo} · atualizado em ${formatarData(m.catalogo_atualizado_em)}`
                  : 'Nenhum catálogo carregado'}{' '}
                · {m.quantidade_produtos} produto(s)
              </p>
              {m.catalogo_oficial_ciclo ? (
                <>
                  <p className="text-meta text-status-available font-semibold">
                    Catálogo oficial atualizado automaticamente a cada ciclo novo — sem precisar carregar à mão.
                  </p>
                  <button
                    type="button"
                    onClick={() => setCatalogoDe(m)}
                    className="self-start min-h-[36px] text-meta text-ink-secondary underline underline-offset-2 hover:text-brand-primary"
                  >
                    Recarregar catálogo (exceção)
                  </button>
                </>
              ) : (
                <>
                  <p className="text-meta text-ink-secondary">
                    Sem catálogo oficial desta marca no sistema: o catálogo não carrega sozinho.
                    {m.catalogo_compartilhado_quantidade > 0
                      ? ` Há ${m.catalogo_compartilhado_quantidade} produtos no catálogo compartilhado para usar na carga manual.`
                      : ' Carregue a lista do ciclo manualmente.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setCatalogoDe(m)}
                    className="min-h-[44px] rounded-md border border-brand-primary text-brand-primary font-semibold hover:bg-brand-subtle"
                  >
                    {m.catalogo_ciclo ? 'Atualizar catálogo manualmente' : 'Carregar catálogo manualmente'}
                  </button>
                </>
              )}
            </Cartao>
          ))}
        </div>
      )}

      <h3 className="text-title-md font-bold mb-1">Adicionar marcas</h3>
      <p className="text-meta text-ink-secondary mb-3">
        O percentual é a sua comissão sobre o preço da revista (ex.: produto de R$ 100 com 30% custa R$ 70 para você). Ele já vem preenchido com o percentual de referência de cada marca — nas que têm nível (Natura e Avon), escolha o seu nível. É só uma estimativa de custo: ajuste conforme a sua tabela e, quando importar a nota ou o extrato da marca, vale o custo real do documento. Depois de salvo, não precisa digitar de novo, e o seu ajuste nunca é sobrescrito.
      </p>
      <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-2 mb-3">
        {disponiveis.map((c) => {
          const e = escolha(c);
          const trocarNivel = (nivel: string) => {
            const doNivel = c.niveis?.find((n) => n.nome === nivel);
            setEscolhas((s) => ({
              ...s,
              [c.nome]: {
                ...e,
                nivel,
                // Ajuste manual dela nunca é sobrescrito pela troca de nível.
                percentual: e.percentualAjustado || !doNivel ? e.percentual : String(doNivel.percentual).replace('.', ',')
              }
            }));
          };
          return (
            <div
              key={c.nome}
              className={`flex flex-col gap-2 p-3 rounded-lg border ${e.marcada ? 'border-brand-primary bg-brand-subtle' : 'border-border-hairline bg-surface-raised'}`}
            >
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-3 flex-1 min-h-[44px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={e.marcada}
                    onChange={(ev) => setEscolhas((s) => ({ ...s, [c.nome]: { ...e, marcada: ev.target.checked } }))}
                    className="w-5 h-5 accent-brand-primary"
                  />
                  <span className="font-semibold">{c.nome}</span>
                </label>
                {e.marcada && (
                  <CampoPercentual
                    valor={e.percentual}
                    onChange={(v) => setEscolhas((s) => ({ ...s, [c.nome]: { ...e, percentual: v, percentualAjustado: true } }))}
                    rotulo={`Comissão ${c.nome}`}
                  />
                )}
              </div>
              {e.marcada && c.niveis && (
                <label className="flex items-center gap-2 text-meta text-ink-secondary">
                  Seu nível
                  <select
                    value={e.nivel}
                    onChange={(ev) => trocarNivel(ev.target.value)}
                    aria-label={`Nível ${c.nome}`}
                    className="min-h-[38px] px-2 rounded-md border border-border-strong bg-surface-raised text-body-sm text-ink-primary"
                  >
                    <option value="">Inicial (Semente)</option>
                    {c.niveis.map((n) => (
                      <option key={n.nome} value={n.nome}>
                        {n.nome} — {String(n.percentual).replace('.', ',')}%
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {e.marcada && (
                <p className="text-meta text-ink-secondary">
                  {c.referenciaAConfirmar
                    ? 'Percentual de referência a confirmar — ajuste se o seu for outro.'
                    : c.niveis
                      ? 'Percentual de referência do seu nível; pode ajustar.'
                      : 'Percentual de referência inicial da marca; pode subir por segmentação/campanha — ajuste se o seu for outro.'}
                </p>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2 p-3 rounded-lg border border-dashed border-border-strong">
        <input
          value={outraNome}
          onChange={(e) => setOutraNome(e.target.value)}
          placeholder="Outra marca"
          className="flex-1 min-w-[160px] min-h-[44px] px-3 rounded-md border border-border-strong bg-surface-raised"
        />
        <CampoPercentual valor={outraPercentual} onChange={setOutraPercentual} rotulo="Comissão da outra marca" />
      </div>

      {catalogoDe && (
        <CatalogoModal
          marca={catalogoDe}
          onClose={() => setCatalogoDe(null)}
          onAplicado={(r) => {
            setCatalogoDe(null);
            notificarAlteracao();
            avisar(`Catálogo ${r.ciclo} salvo: ${r.novos} novos, ${r.precos_alterados} preços atualizados.`);
          }}
        />
      )}
    </>
  );
}

function CampoPercentual({ valor, onChange, rotulo }: { valor: string; onChange: (v: string) => void; rotulo: string }) {
  return (
    <span className="flex items-center gap-1">
      <input
        value={valor}
        onChange={(e) => onChange(e.target.value)}
        inputMode="decimal"
        aria-label={rotulo}
        className="w-16 min-h-[40px] px-2 text-right rounded-md border border-border-strong bg-surface-raised tabular-nums"
      />
      <span className="text-ink-secondary">%</span>
    </span>
  );
}
