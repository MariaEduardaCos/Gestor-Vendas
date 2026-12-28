import type { EstoqueLinha } from '../../types/gestao';

/**
 * Issue #22: produto com os quatro contadores zerados é histórico, não estoque
 * atual. Ele continua no banco (movimentações, códigos, custo), mas sai da
 * lista padrão "O que tenho" e só volta pelo filtro "Mostrar zerados".
 * Usa !== 0 (e não > 0) para uma inconsistência negativa aparecer em vez de
 * ser escondida silenciosamente.
 */
export function temMovimentoAtual(
  linha: Pick<EstoqueLinha, 'presentes' | 'reservados' | 'pronta_entrega' | 'aguardando_fabrica'>
): boolean {
  return (
    linha.presentes !== 0 ||
    linha.reservados !== 0 ||
    linha.pronta_entrega !== 0 ||
    linha.aguardando_fabrica !== 0
  );
}

export function filtrarEstoque(
  linhas: EstoqueLinha[],
  termoBusca: string,
  mostrarZerados: boolean
): { lista: EstoqueLinha[]; totalZerados: number } {
  const termo = termoBusca.trim().toLowerCase();
  const casaBusca = (e: EstoqueLinha) =>
    !termo ||
    e.produto_nome.toLowerCase().includes(termo) ||
    (e.produto_variante ?? '').toLowerCase().includes(termo) ||
    (e.marca_nome ?? '').toLowerCase().includes(termo) ||
    (e.produto_codigo_barras ?? '').includes(termo) ||
    (e.produto_codigo_revista ?? '').includes(termo);

  const totalZerados = linhas.filter((e) => !temMovimentoAtual(e)).length;
  const lista = linhas.filter((e) => casaBusca(e) && (mostrarZerados || temMovimentoAtual(e)));
  return { lista, totalZerados };
}
