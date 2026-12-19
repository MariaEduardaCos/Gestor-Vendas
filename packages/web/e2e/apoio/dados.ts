import type { APIRequestContext } from '@playwright/test';

export const API = process.env.E2E_API_URL || 'http://127.0.0.1:3333';

/**
 * Código de barras impresso no vídeo da câmera falsa e cadastrado no produto do teste.
 * Muda a cada execução (playwright.config.ts), para não se confundir com dados de execuções anteriores.
 */
export const CODIGO_PRODUTO = process.env.E2E_CODIGO_PRODUTO || '7891234567895';
export const NOME_PRODUTO = 'Batom Teste da Câmera';

async function postar<T>(request: APIRequestContext, caminho: string, token: string | null, dados?: unknown): Promise<T> {
  const resposta = await request.post(`${API}${caminho}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    data: dados ?? {}
  });
  if (!resposta.ok()) {
    throw new Error(`POST ${caminho} respondeu ${resposta.status()}: ${await resposta.text()}`);
  }
  return (await resposta.json()) as T;
}

/**
 * Prepara a conta de demonstração com uma marca, um produto com código de barras
 * e um pedido de fábrica com 2 unidades desse produto, pronto para conferir.
 * Cada chamada cria um pedido com número próprio, para o teste escolher o seu na lista.
 */
let pedidosCriados = 0;

export async function prepararCaixaParaConferir(request: APIRequestContext) {
  pedidosCriados += 1;
  const numeroPedido = `PED-CAMERA-${CODIGO_PRODUTO.slice(-6)}-${pedidosCriados}`;
  const { token } = await postar<{ token: string }>(request, '/api/auth/dev-session', null);
  const marca = await postar<{ id: string }>(request, '/api/marcas', token, {
    nome: 'Marca do Teste da Câmera',
    percentual_padrao: 30
  });
  const produto = await postar<{ id: string }>(request, '/api/produtos', token, {
    marca_id: marca.id,
    nome: NOME_PRODUTO,
    codigo_barras: CODIGO_PRODUTO,
    preco_venda_centavos: 4000
  });
  const compra = await postar<{ id: string }>(request, '/api/compras-marca', token, {
    marca_id: marca.id,
    numero_pedido: numeroPedido,
    itens: [{ produto_id: produto.id, destinacao: 'PRONTA_ENTREGA', quantidade: 2 }]
  });
  return { token, marcaId: marca.id, produtoId: produto.id, compraId: compra.id, numeroPedido };
}
