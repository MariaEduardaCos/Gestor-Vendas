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
