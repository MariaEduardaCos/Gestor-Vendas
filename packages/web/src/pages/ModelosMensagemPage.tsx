import { useRef, useState } from 'react';
import {
  CATEGORIAS_MODELO_MENSAGEM,
  EXEMPLO_MENSAGEM,
  VARIAVEIS_MENSAGEM,
  montarMensagem,
  variaveisDesconhecidas,
  type CategoriaModeloMensagem
} from '@consultorasync/core';
import { apiFetch, useApiGet } from '../lib/api';
import { useSessao } from '../app/SessaoContext';
import { useAcoes } from '../app/AcoesContext';
import { Botao, CabecalhoPagina, Cartao, EstadoCarregamento } from '../layout/ui';
import type { ModeloMensagemApi, RespostaModelos } from '../app/mensagens/modelos';

const classeCampo =
  'w-full min-h-touch-target px-3 rounded-md border border-border-strong bg-surface-base text-body-md focus:outline-none focus:ring-2 focus:ring-brand-primary';

const rotuloCategoria = (codigo: string) =>
  CATEGORIAS_MODELO_MENSAGEM.find((c) => c.codigo === codigo)?.rotulo ?? codigo;

/** Prévia com dados fictícios, para ela ver como a cliente recebe. */
function PreviaExemplo({ texto, revendedora }: { texto: string; revendedora: string }) {
  const { texto: montado, faltando } = montarMensagem(texto, {
    ...EXEMPLO_MENSAGEM,
    revendedora: revendedora || EXEMPLO_MENSAGEM.revendedora
  });
  return (
    <div className="rounded-md bg-surface-sunken border border-border-hairline p-3">
      <p className="text-meta font-semibold text-ink-secondary mb-1">Prévia com dados de exemplo</p>
      <p className="text-body-md whitespace-pre-line">{montado || '—'}</p>
      {faltando.length > 0 && (
        <p className="text-meta text-status-alert mt-1">
          Sem {faltando.join(', ')} na tela de uso, a frase dessa informação sai do texto.
        </p>
      )}
    </div>
  );
}

interface Rascunho {
  id: string | null;
  padrao: boolean;
  titulo: string;
  quando: string;
  categoria: CategoriaModeloMensagem;
  texto: string;
}

function EditorModelo({
  rascunhoInicial,
  revendedora,
  onClose
}: {
  rascunhoInicial: Rascunho;
  revendedora: string;
  onClose: () => void;
}) {
  const { token, notificarAlteracao } = useSessao();
  const { avisar } = useAcoes();
  const [rascunho, setRascunho] = useState(rascunhoInicial);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const areaTexto = useRef<HTMLTextAreaElement>(null);

  const desconhecidas = variaveisDesconhecidas(rascunho.texto);

  const inserirVariavel = (nome: string) => {
    const trecho = `{{${nome}}}`;
    const area = areaTexto.current;
    if (!area) {
      setRascunho((r) => ({ ...r, texto: `${r.texto} ${trecho}` }));
      return;
    }
    const inicio = area.selectionStart ?? rascunho.texto.length;
    const fim = area.selectionEnd ?? inicio;
    const novo = rascunho.texto.slice(0, inicio) + trecho + rascunho.texto.slice(fim);
    setRascunho((r) => ({ ...r, texto: novo }));
    requestAnimationFrame(() => {
      area.focus();
      area.setSelectionRange(inicio + trecho.length, inicio + trecho.length);
    });
  };

  const salvar = async () => {
    if (rascunho.titulo.trim().length < 2) return setErro('Dê um título ao modelo.');
    if (rascunho.texto.trim().length < 5) return setErro('Escreva o texto da mensagem.');
    if (desconhecidas.length > 0) {
      return setErro(`Variável não reconhecida: ${desconhecidas.map((v) => `{{${v}}}`).join(', ')}. Use os botões abaixo do texto.`);
    }
    setSalvando(true);
    setErro(null);
    try {
      const corpo = JSON.stringify({
        titulo: rascunho.titulo.trim(),
        quando: rascunho.quando.trim() || null,
        categoria: rascunho.categoria,
        texto: rascunho.texto.trim()
      });
      if (rascunho.id) {
        await apiFetch(`/modelos-mensagem/${rascunho.id}`, token, { method: 'PUT', body: corpo });
        avisar('Modelo salvo. Ele já vale nas telas de cobrança, encomenda e ficha da cliente.');
      } else {
        await apiFetch('/modelos-mensagem', token, { method: 'POST', body: corpo });
        avisar('Modelo criado.');
      }
      notificarAlteracao();
      onClose();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-ink-primary/50 sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={rascunho.id ? 'Editar modelo de mensagem' : 'Novo modelo de mensagem'}
        className="w-full sm:max-w-xl max-h-[92vh] overflow-y-auto bg-surface-raised rounded-t-2xl sm:rounded-2xl p-5 flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-title-md font-bold">{rascunho.id ? 'Editar modelo' : 'Novo modelo'}</h2>

        <label className="flex flex-col gap-1">
          <span className="text-label-strong">Título</span>
          <input
            value={rascunho.titulo}
            onChange={(e) => setRascunho((r) => ({ ...r, titulo: e.target.value }))}
            maxLength={80}
            placeholder="Ex.: Cobrança gentil"
            className={classeCampo}
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-label-strong">Quando usar (aparece embaixo do título)</span>
          <input
            value={rascunho.quando}
            onChange={(e) => setRascunho((r) => ({ ...r, quando: e.target.value }))}
            maxLength={120}
            placeholder="Ex.: Cliente atrasou poucos dias"
            className={classeCampo}
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-label-strong">Serve para</span>
          <select
            value={rascunho.categoria}
            disabled={rascunho.padrao}
            onChange={(e) => setRascunho((r) => ({ ...r, categoria: e.target.value as CategoriaModeloMensagem }))}
            className={`${classeCampo} disabled:opacity-60`}
          >
            {CATEGORIAS_MODELO_MENSAGEM.map((c) => (
              <option key={c.codigo} value={c.codigo}>
                {c.rotulo}
              </option>
            ))}
          </select>
          {rascunho.padrao && (
            <span className="text-meta text-ink-muted">Modelo padrão já aparece sugerido na tela certa; por isso a categoria não muda.</span>
          )}
        </label>

        <div className="flex flex-col gap-1">
          <span className="text-label-strong">Texto da mensagem</span>
          <textarea
            ref={areaTexto}
            value={rascunho.texto}
            onChange={(e) => setRascunho((r) => ({ ...r, texto: e.target.value }))}
            rows={6}
            maxLength={1000}
            placeholder="Oi, {{cliente}}! ..."
            className="w-full px-3 py-2 rounded-md border border-border-strong bg-surface-base text-body-md focus:outline-none focus:ring-2 focus:ring-brand-primary"
          />
          <p className="text-meta text-ink-secondary">
            Toque para inserir a informação que o sistema troca sozinho na hora de usar:
          </p>
          <div className="flex flex-wrap gap-1.5">
            {VARIAVEIS_MENSAGEM.map((v) => (
              <button
                key={v.nome}
                type="button"
                title={`${v.rotulo} (ex.: ${v.exemplo})`}
                onClick={() => inserirVariavel(v.nome)}
                className="min-h-[36px] px-2.5 rounded-full border border-border-strong text-meta font-semibold hover:bg-surface-sunken"
              >
                {`{{${v.nome}}}`}
              </button>
            ))}
          </div>
          <p className="text-meta text-ink-muted">
            Dica: deixe cada informação na própria frase. Se ela não existir naquela tela (conta sem vencimento, por
            exemplo), a frase sai inteira e a cliente nunca vê um código estranho.
          </p>
        </div>

        <PreviaExemplo texto={rascunho.texto} revendedora={revendedora} />

        {erro && (
          <p role="alert" className="p-3 rounded-md bg-status-alert-bg text-status-alert text-meta">
            {erro}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="min-h-touch-target px-4 rounded-md border border-border-strong font-semibold">
            Cancelar
          </button>
          <button
            type="button"
            onClick={salvar}
            disabled={salvando}
            className="min-h-touch-target px-4 rounded-md bg-brand-primary hover:bg-brand-hover text-ink-inverse font-semibold disabled:opacity-60"
          >
            {salvando ? 'Salvando…' : 'Salvar modelo'}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Modelos de mensagem de WhatsApp: padrões prontos, editáveis, com restaurar.
 * Usados na ficha da cliente, nas contas, na cobrança do dia, na cobertura e
 * nas encomendas — sempre abrindo a conversa, nunca enviando sozinho.
 */
export function ModelosMensagemPage() {
  const { token, notificarAlteracao } = useSessao();
  const { avisar } = useAcoes();
  const { dados, carregando, erro, recarregar } = useApiGet<RespostaModelos>('/modelos-mensagem');
  const [editando, setEditando] = useState<Rascunho | null>(null);
  const modelos = dados?.modelos ?? [];
  const revendedora = dados?.revendedora ?? '';

  const restaurar = async (m: ModeloMensagemApi) => {
    if (!window.confirm(`Restaurar "${m.titulo}" para o texto padrão do sistema? Sua versão editada será apagada.`)) return;
    try {
      await apiFetch(`/modelos-mensagem/${m.id}/restaurar`, token, { method: 'POST' });
      notificarAlteracao();
      avisar('Modelo restaurado para o padrão.');
    } catch (e) {
      avisar((e as Error).message);
    }
  };

  const excluir = async (m: ModeloMensagemApi) => {
    if (!window.confirm(`Excluir o modelo "${m.titulo}"? Isso não pode ser desfeito.`)) return;
    try {
      await apiFetch(`/modelos-mensagem/${m.id}`, token, { method: 'DELETE' });
      notificarAlteracao();
      avisar('Modelo excluído.');
    } catch (e) {
      avisar((e as Error).message);
    }
  };

  return (
    <>
      <CabecalhoPagina
        titulo="Modelos de mensagem"
        descricao="Textos prontos para o WhatsApp das clientes. O sistema troca nome, valor, vencimento e produtos sozinho; você confere e envia na conversa. Nada é enviado automaticamente."
        acoes={
          <Botao
            onClick={() =>
              setEditando({ id: null, padrao: false, titulo: '', quando: '', categoria: 'GERAL', texto: 'Oi, {{cliente}}! ' })
            }
          >
            + Novo modelo
          </Botao>
        }
      />

      <EstadoCarregamento
        aoTentarNovamente={recarregar}
        carregando={carregando}
        erro={erro}
        vazio={modelos.length === 0}
        mensagemVazio="Carregando os modelos padrão…"
      >
        <div className="grid lg:grid-cols-2 gap-4 items-start">
          {modelos.map((m) => (
            <Cartao key={m.id} className="p-5 flex flex-col gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-title-md font-bold">{m.titulo}</h3>
                  <span className="text-meta font-semibold px-1.5 py-0.5 rounded bg-surface-sunken text-ink-secondary">
                    {m.padrao ? (m.editado ? 'padrão editado por você' : 'padrão do sistema') : 'criado por você'}
                  </span>
                </div>
                <p className="text-meta text-ink-secondary">
                  {rotuloCategoria(m.categoria)}
                  {m.quando ? ` · ${m.quando}` : ''}
                </p>
              </div>

              <PreviaExemplo texto={m.texto} revendedora={revendedora} />

              <div className="flex flex-wrap gap-2">
                <Botao
                  variante="secundario"
                  onClick={() =>
                    setEditando({
                      id: m.id,
                      padrao: m.padrao,
                      titulo: m.titulo,
                      quando: m.quando ?? '',
                      categoria: m.categoria,
                      texto: m.texto
                    })
                  }
                >
                  Editar
                </Botao>
                {m.padrao && m.editado && (
                  <Botao variante="secundario" onClick={() => restaurar(m)}>
                    Restaurar padrão
                  </Botao>
                )}
                {!m.padrao && (
                  <button
                    type="button"
                    onClick={() => excluir(m)}
                    className="min-h-[44px] px-4 rounded-md text-label-strong text-status-danger hover:bg-status-danger-bg"
                  >
                    Excluir
                  </button>
                )}
              </div>
            </Cartao>
          ))}
        </div>
      </EstadoCarregamento>

      {editando && <EditorModelo rascunhoInicial={editando} revendedora={revendedora} onClose={() => setEditando(null)} />}
    </>
  );
}
