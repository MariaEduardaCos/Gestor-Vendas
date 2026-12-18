/**
 * Modelos de mensagem prontos (D-13: nada é enviado automaticamente) — BASE PARA MODIFICAÇÃO.
 *
 * A revendedora escolhe um modelo, o app troca os campos {entre_chaves} pelos dados da
 * cliente, ela ajusta o texto se quiser, toca em Copiar e cola no WhatsApp.
 *
 * Os textos abaixo são exemplos. Trocar pelos modelos do print que a Duda vai enviar.
 */

export interface ModeloMensagem {
  id: string;
  titulo: string;
  /** Quando usar, em uma linha (aparece embaixo do título). */
  quando: string;
  texto: string;
}

export const MODELOS_MENSAGEM_PADRAO: ModeloMensagem[] = [
  {
    id: 'lembrete-parcela',
    titulo: 'Lembrete de parcela',
    quando: 'Parcela vence nos próximos dias',
    texto: 'Oi, {primeiro_nome}! Passando para lembrar que a parcela de {valor} vence em {data}. Qualquer coisa, me chama. Obrigada!'
  },
  {
    id: 'pedido-chegou',
    titulo: 'Seu pedido chegou',
    quando: 'Encomenda chegou da fábrica',
    texto: 'Oi, {primeiro_nome}! Seu pedido chegou: {produto}. Quando fica bom para eu te entregar?'
  },
  {
    id: 'pronta-entrega',
    titulo: 'Tenho pronta-entrega',
    quando: 'Oferecer o que está no estoque',
    texto: 'Oi, {primeiro_nome}! Estou com {produto} para pronta-entrega, por {valor}. Quer que eu separe um para você?'
  }
];

export type CamposMensagem = Partial<Record<'nome' | 'primeiro_nome' | 'valor' | 'data' | 'produto', string>>;

/**
 * Troca {campo} pelo valor. Campo sem valor fica como está, entre chaves,
 * para a revendedora perceber e completar antes de copiar.
 */
export function preencherModelo(texto: string, campos: CamposMensagem): string {
  const completos: CamposMensagem = { ...campos };
  if (!completos.primeiro_nome && completos.nome) {
    completos.primeiro_nome = completos.nome.trim().split(/\s+/)[0];
  }
  return texto.replace(/\{(\w+)\}/g, (inteiro, chave: string) => {
    const valor = completos[chave as keyof CamposMensagem];
    return valor && valor.trim() ? valor : inteiro;
  });
}

/** Campos que ficaram sem preencher, para mostrar "Falta: valor, data". */
export function camposFaltando(texto: string): string[] {
  return [...new Set([...texto.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))];
}
