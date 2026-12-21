/**
 * Tira o texto de um PDF no próprio navegador (pdfjs-dist), sem enviar o arquivo ao servidor.
 * Usado no botão "Adicionar pelo PDF" dos boletos: o servidor só recebe o texto e acha a linha digitável.
 * A biblioteca é carregada só quando a revendedora escolhe um PDF, para não pesar na abertura do app.
 * PDF escaneado como foto não tem texto: aí o caminho é a câmera.
 */
export async function extrairTextoDoPdf(arquivo: File, maxPaginas = 3): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  const dados = new Uint8Array(await arquivo.arrayBuffer());
  const tarefa = pdfjs.getDocument({ data: dados });
  const documento = await tarefa.promise;
  try {
    const partes: string[] = [];
    const paginas = Math.min(documento.numPages, maxPaginas);
    for (let i = 1; i <= paginas; i++) {
      const pagina = await documento.getPage(i);
      const conteudo = await pagina.getTextContent();
      partes.push(conteudo.items.map((item) => ('str' in item ? item.str : '')).join(' '));
    }
    return partes.join('\n');
  } finally {
    await tarefa.destroy();
  }
}

/**
 * Extrai texto de um PDF preservando a ordem visual de linhas (coordenadas Y/X),
 * essencial para tabelas como o DANFE da NF-e.
 */
export async function extrairLinhasDoPdf(arquivo: File, maxPaginas = 8): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  const dados = new Uint8Array(await arquivo.arrayBuffer());
  const tarefa = pdfjs.getDocument({ data: dados });
  const documento = await tarefa.promise;
  try {
    const linhasTotais: string[] = [];
    const paginas = Math.min(documento.numPages, maxPaginas);
    for (let i = 1; i <= paginas; i++) {
      const pagina = await documento.getPage(i);
      const conteudo = await pagina.getTextContent();
      const grupos = new Map<number, Array<{ x: number; str: string }>>();

      for (const item of conteudo.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const transform = 'transform' in item && Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
        const x = Number(transform[4]) || 0;
        const y = Math.round((Number(transform[5]) || 0) / 3) * 3;
        const arr = grupos.get(y) ?? [];
        arr.push({ x, str: item.str.trim() });
        grupos.set(y, arr);
      }

      const ysOrdenados = [...grupos.keys()].sort((a, b) => b - a);
      for (const y of ysOrdenados) {
        const celulas = grupos.get(y)!.sort((a, b) => a.x - b.x);
        linhasTotais.push(celulas.map((c) => c.str).join(' '));
      }
    }
    return linhasTotais.join('\n');
  } finally {
    await tarefa.destroy();
  }
}
