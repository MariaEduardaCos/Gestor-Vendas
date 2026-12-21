import { useMemo, useState } from 'react';
import {
  VARIAVEIS_MENSAGEM,
  linkWhatsApp,
  montarMensagem,
  type CategoriaModeloMensagem,
  type ValoresMensagem
} from '@consultorasync/core';
import { useApiGet } from '../../lib/api';
import { useSessao } from '../SessaoContext';
import { useAcoes } from '../AcoesContext';
import { MODELOS_RESERVA, ordenarParaTela, type RespostaModelos } from './modelos';

export interface ClienteMensagem {
  nome: string;
  telefone?: string | null;
}

interface BotaoMensagemProps {
  cliente: ClienteMensagem;
  /** Valores já formatados (valor, vencimento, itens, saldo). Cliente e revendedora entram sozinhos. */
  valores?: ValoresMensagem;
  /** Categoria que aparece primeiro e já selecionada (a da tela onde ela está). */
  categoriaSugerida?: CategoriaModeloMensagem;
  rotulo?: string;
  variante?: 'cobrar' | 'primario' | 'secundario' | 'compacto';
  /** Chamado depois de abrir o WhatsApp (ex.: registrar o contato de cobrança). */
  onAbrirWhatsApp?: () => void;
}

const ESTILOS: Record<NonNullable<BotaoMensagemProps['variante']>, string> = {
  cobrar:
    'whitespace-nowrap rounded-md font-semibold text-meta border border-status-available text-status-available hover:bg-status-available-bg px-3 min-h-[40px]',
  primario:
    'whitespace-nowrap rounded-md font-semibold text-meta bg-status-available text-ink-inverse hover:opacity-90 px-3 min-h-[40px]',
  secundario:
    'whitespace-nowrap rounded-md font-semibold text-meta border border-border-strong hover:bg-surface-sunken px-3 min-h-[40px]',
  compacto:
    'whitespace-nowrap rounded-md font-semibold text-meta border border-status-available text-status-available hover:bg-status-available-bg px-2 min-h-[36px]'
};

/**
 * Botão que abre o seletor de modelo de mensagem para uma cliente.
 * Só abre a conversa do WhatsApp com o texto pronto (ou copia o texto):
 * nada é enviado automaticamente, quem confirma o envio é ela.
 */
export function BotaoMensagem({
  cliente,
  valores = {},
  categoriaSugerida,
  rotulo = 'Mensagem',
  variante = 'secundario',
  onAbrirWhatsApp
}: BotaoMensagemProps) {
  const [aberto, setAberto] = useState(false);
  return (
    <>
      <button
        type="button"
        className={ESTILOS[variante]}
        aria-label={`${rotulo} para ${cliente.nome} pelo WhatsApp`}
        onClick={(e) => {
          e.stopPropagation();
          setAberto(true);
        }}
      >
        {rotulo}
      </button>
      {aberto && (
        <SeletorModeloMensagem
          cliente={cliente}
          valores={valores}
          categoriaSugerida={categoriaSugerida}
          onAbrirWhatsApp={onAbrirWhatsApp}
          onClose={() => setAberto(false)}
        />
      )}
    </>
  );
}

function SeletorModeloMensagem({
  cliente,
  valores,
  categoriaSugerida,
  onAbrirWhatsApp,
  onClose
}: Omit<BotaoMensagemProps, 'rotulo' | 'variante'> & { onClose: () => void }) {
  const { sessao } = useSessao();
  const { avisar } = useAcoes();
  const { dados, erro } = useApiGet<RespostaModelos>('/modelos-mensagem');
  const resposta = dados ?? MODELOS_RESERVA;
  const modelos = useMemo(
    () => ordenarParaTela(resposta.modelos, categoriaSugerida),
    [resposta.modelos, categoriaSugerida]
  );

  const [selecionadoId, setSelecionadoId] = useState<string | null>(null);
  const [textoEditado, setTextoEditado] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);

  const modelo = modelos.find((m) => m.id === selecionadoId) ?? modelos[0];
  const montada = useMemo(
    () =>
      modelo
        ? montarMensagem(modelo.texto, {
            ...valores,
            cliente: cliente.nome,
            revendedora: resposta.revendedora || sessao?.operador_nome || ''
          })
        : { texto: '', faltando: [] as string[] },
    [modelo, valores, cliente.nome, resposta.revendedora, sessao?.operador_nome]
  );
  const textoFinal = textoEditado ?? montada.texto;
  const link = textoFinal.trim() ? linkWhatsApp(cliente.telefone, textoFinal) : null;

  const abrirWhatsApp = () => {
    if (!link) return;
    window.open(link, '_blank', 'noopener');
    onAbrirWhatsApp?.();
    onClose();
  };

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(textoFinal);
      setCopiado(true);
    } catch {
      avisar('Não foi possível copiar automaticamente. Selecione o texto e copie manualmente.');
    }
  };

  const rotuloFaltando = (nome: string) =>
    VARIAVEIS_MENSAGEM.find((v) => v.nome === nome)?.rotulo.toLowerCase() ?? nome;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-ink-primary/50 sm:p-4"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Mensagem para ${cliente.nome}`}
        className="w-full sm:max-w-lg max-h-[92vh] overflow-y-auto bg-surface-raised rounded-t-2xl sm:rounded-2xl p-5 flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div>
          <h2 className="text-title-md font-bold">Mensagem para {cliente.nome}</h2>
          <p className="text-meta text-ink-secondary">
            Escolha o modelo, confira o texto e abra o WhatsApp. Nada é enviado sem você confirmar lá.
          </p>
          {erro && (
            <p className="mt-2 p-2 rounded-md bg-status-alert-bg text-status-alert text-meta">
              Sem conexão com o servidor: mostrando os modelos padrão do sistema.
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1.5" role="listbox" aria-label="Modelos de mensagem">
          {modelos.map((m) => {
            const ativo = modelo?.id === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="option"
                aria-selected={ativo}
                onClick={() => {
                  setSelecionadoId(m.id);
                  setTextoEditado(null);
                  setCopiado(false);
                }}
                className={`text-left px-3 py-2 rounded-md border transition-colors ${
                  ativo ? 'border-brand-primary bg-brand-subtle' : 'border-border-hairline hover:bg-surface-sunken'
                }`}
              >
                <span className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-body-md">{m.titulo}</span>
                  {categoriaSugerida && m.categoria === categoriaSugerida && (
                    <span className="text-meta font-semibold px-1.5 py-0.5 rounded bg-status-available-bg text-status-available">
                      sugerido aqui
                    </span>
                  )}
                </span>
                {m.quando && <span className="block text-meta text-ink-secondary">{m.quando}</span>}
              </button>
            );
          })}
        </div>

        <label className="flex flex-col gap-1">
          <span className="text-label-strong">Texto que vai para a conversa (pode ajustar)</span>
          <textarea
            value={textoFinal}
            onChange={(e) => setTextoEditado(e.target.value)}
            rows={6}
            className="w-full px-3 py-2 rounded-md border border-border-strong bg-surface-base text-body-md focus:outline-none focus:ring-2 focus:ring-brand-primary"
          />
        </label>

        {montada.faltando.length > 0 && textoEditado === null && (
          <p className="p-2 rounded-md bg-status-alert-bg text-status-alert text-meta">
            Sem {montada.faltando.map(rotuloFaltando).join(', ')} nesta tela: a frase dessa informação saiu do texto
            para não ir incompleta. Confira antes de abrir.
          </p>
        )}
        {!cliente.telefone && (
          <p className="text-meta text-ink-secondary">
            {cliente.nome} não tem telefone cadastrado. Copie o texto e cole na conversa, ou cadastre o telefone na
            ficha dela.
          </p>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-touch-target px-4 rounded-md border border-border-strong font-semibold"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={copiar}
            disabled={!textoFinal.trim()}
            className="min-h-touch-target px-4 rounded-md border border-border-strong font-semibold hover:bg-surface-sunken disabled:opacity-60"
          >
            {copiado ? 'Copiado!' : 'Copiar texto'}
          </button>
          <button
            type="button"
            onClick={abrirWhatsApp}
            disabled={!link}
            className="min-h-touch-target px-4 rounded-md bg-status-available text-ink-inverse font-semibold disabled:opacity-60"
          >
            Abrir no WhatsApp
          </button>
        </div>
      </div>
    </div>
  );
}
