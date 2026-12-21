import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { linkWhatsApp } from '@consultorasync/core';
import { caminhoRecibo, type AlvoRecibo, type ReciboDTO } from '../types/recibo';

interface ReciboModalProps {
  alvo: AlvoRecibo | null;
  onClose: () => void;
  apiBaseUrl?: string;
  sessionToken?: string;
}

/**
 * Recibo de pagamento da cliente: folha limpa para imprimir/salvar em PDF pelo
 * navegador (CSS de impressão em index.css) e texto pronto para o WhatsApp —
 * o botão só abre a conversa, nada é enviado automaticamente.
 *
 * Renderizado em portal no body para a impressão esconder o resto do app.
 */
export function ReciboModal({ alvo, onClose, apiBaseUrl = '/api', sessionToken }: ReciboModalProps) {
  if (!alvo) return null;
  // Chave por alvo: trocar de recibo remonta com estado limpo.
  return (
    <ReciboModalAberto
      key={`${alvo.contaId}:${alvo.pagamentoId ?? 'conta'}`}
      alvo={alvo}
      onClose={onClose}
      apiBaseUrl={apiBaseUrl}
      sessionToken={sessionToken}
    />
  );
}

function ReciboModalAberto({ alvo, onClose, apiBaseUrl = '/api', sessionToken }: Omit<ReciboModalProps, 'alvo'> & { alvo: AlvoRecibo }) {
  const [recibo, setRecibo] = useState<ReciboDTO | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    let ativo = true;
    fetch(caminhoRecibo(alvo, apiBaseUrl), {
      headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}
    })
      .then(async (res) => {
        if (!res.ok) {
          const corpo = await res.json().catch(() => null);
          throw new Error(corpo?.detail || 'Não foi possível gerar o recibo.');
        }
        return res.json() as Promise<ReciboDTO>;
      })
      .then((dados) => ativo && setRecibo(dados))
      .catch((e: Error) => ativo && setErro(e.message))
      .finally(() => ativo && setCarregando(false));
    return () => {
      ativo = false;
    };
  }, [alvo, apiBaseUrl, sessionToken]);

  const link = recibo ? linkWhatsApp(recibo.cliente_telefone, recibo.mensagem_whatsapp) : null;

  const copiarTexto = async () => {
    if (!recibo) return;
    try {
      await navigator.clipboard.writeText(recibo.mensagem_whatsapp);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 3000);
    } catch {
      setErro('Não foi possível copiar. Abra o WhatsApp ou imprima o recibo.');
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Recibo de pagamento"
      className="recibo-portal fixed inset-0 z-[60] flex items-start sm:items-center justify-center p-3 sm:p-4 bg-ink-primary/50 backdrop-blur-sm overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md flex flex-col gap-3 my-auto">
        {carregando && (
          <div className="recibo-sem-impressao bg-surface-raised rounded-2xl p-8 text-center text-ink-secondary shadow-2xl">
            Gerando recibo…
          </div>
        )}

        {erro && (
          <div className="recibo-sem-impressao bg-surface-raised rounded-2xl p-5 shadow-2xl flex flex-col gap-3">
            <p className="text-body-md font-medium text-status-alert">{erro}</p>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-lg border border-border-hairline font-semibold text-ink-primary"
            >
              Fechar
            </button>
          </div>
        )}

        {recibo && (
          <>
            {/* Folha do recibo — é só isto que sai na impressão/PDF */}
            <div className="recibo-impressao bg-white text-neutral-900 rounded-2xl shadow-2xl p-5 sm:p-6 flex flex-col gap-3">
              <div className="text-center flex flex-col gap-0.5">
                {recibo.operacao_nome && (
                  <span className="text-title-md font-bold">{recibo.operacao_nome}</span>
                )}
                <span className="text-body-md font-semibold uppercase tracking-wide">Recibo de pagamento</span>
                <span className="text-meta text-neutral-500">
                  {recibo.numero} · {recibo.data_formatada}
                  {recibo.tipo === 'CONTA' ? ' · conta inteira' : ''}
                </span>
              </div>

              <div className="border-t border-dashed border-neutral-300 pt-3 flex flex-col gap-0.5">
                <span className="text-meta text-neutral-500">Recebido de</span>
                <span className="text-body-md font-bold">{recibo.cliente_nome}</span>
              </div>

              {recibo.itens.length > 0 && (
                <table className="w-full text-body-md border-t border-dashed border-neutral-300 pt-3">
                  <tbody>
                    {recibo.itens.map((item, i) => (
                      <tr key={i} className="align-top">
                        <td className="py-1 pr-2">
                          {item.quantidade}x {item.nome}
                          {item.aguardando && (
                            <span className="block text-meta text-neutral-500">aguardando chegar da marca</span>
                          )}
                          {item.quantidade > 1 && (
                            <span className="block text-meta text-neutral-500">
                              {item.preco_unitario_formatado} cada
                            </span>
                          )}
                        </td>
                        <td className="py-1 text-right whitespace-nowrap font-medium">{item.subtotal_formatado}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              <div className="border-t border-dashed border-neutral-300 pt-3 flex flex-col gap-1 text-body-md">
                {(recibo.desconto_centavos > 0 || recibo.acrescimo_centavos > 0) && (
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Subtotal</span>
                    <span>{recibo.subtotal_formatado}</span>
                  </div>
                )}
                {recibo.desconto_centavos > 0 && (
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Desconto</span>
                    <span>-{recibo.desconto_formatado}</span>
                  </div>
                )}
                {recibo.acrescimo_centavos > 0 && (
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Acréscimo</span>
                    <span>{recibo.acrescimo_formatado}</span>
                  </div>
                )}
                <div className="flex justify-between font-semibold">
                  <span>Total da compra</span>
                  <span>{recibo.total_formatado}</span>
                </div>
                <div className="flex justify-between items-baseline mt-1">
                  <span className="font-bold">Valor pago</span>
                  <span className="text-title-lg font-bold">{recibo.valor_pago_formatado}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-500">Forma de pagamento</span>
                  <span>{recibo.formas_pagamento.join(', ')}</span>
                </div>
                {recibo.tipo === 'PAGAMENTO' && recibo.total_pago_centavos !== recibo.valor_pago_centavos && (
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Total já pago nesta conta</span>
                    <span>{recibo.total_pago_formatado}</span>
                  </div>
                )}
                {recibo.quitada ? (
                  <div className="mt-1 text-center font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg py-1.5">
                    Conta quitada
                  </div>
                ) : (
                  <div className="flex justify-between font-semibold">
                    <span>Saldo restante</span>
                    <span>{recibo.saldo_restante_formatado}</span>
                  </div>
                )}
                {recibo.excedente_centavos > 0 && (
                  <div className="flex justify-between text-amber-800">
                    <span>Valor pago a mais (devolver ou creditar)</span>
                    <span>{recibo.excedente_formatado}</span>
                  </div>
                )}
              </div>

              <div className="border-t border-dashed border-neutral-300 pt-3 text-center flex flex-col gap-0.5">
                <span className="text-meta text-neutral-500">Recibo de pagamento — não é nota fiscal.</span>
                <span className="text-[11px] text-neutral-400">Gerado pelo ConsultoraSync</span>
              </div>
            </div>

            {/* Ações — não saem na impressão */}
            <div className="recibo-sem-impressao bg-surface-raised rounded-2xl shadow-2xl p-4 flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="min-h-[48px] px-3 rounded-lg bg-brand-primary hover:bg-brand-hover text-white font-bold text-body-md"
                >
                  Imprimir / PDF
                </button>
                {link ? (
                  <a
                    href={link}
                    target="_blank"
                    rel="noreferrer"
                    className="min-h-[48px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-body-md flex items-center justify-center text-center"
                  >
                    Enviar no WhatsApp
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    title="Cliente sem telefone cadastrado"
                    className="min-h-[48px] px-3 rounded-lg bg-surface-sunken text-ink-muted font-bold text-body-md cursor-not-allowed"
                  >
                    Sem WhatsApp
                  </button>
                )}
                <button
                  type="button"
                  onClick={copiarTexto}
                  className="min-h-[44px] px-3 rounded-lg border border-border-hairline font-semibold text-ink-primary text-body-md"
                >
                  {copiado ? 'Texto copiado!' : 'Copiar texto'}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-3 rounded-lg border border-border-hairline font-semibold text-ink-primary text-body-md"
                >
                  Fechar
                </button>
              </div>
              <p className="text-meta text-ink-muted">
                {link
                  ? 'O WhatsApp só abre com o texto pronto — nada é enviado sem você tocar em enviar. '
                  : 'Cliente sem telefone cadastrado: copie o texto ou imprima. '}
                Para PDF: Imprimir / PDF → Salvar como PDF.
              </p>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  );
}
