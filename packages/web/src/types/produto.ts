export interface MarcaDTO {
  id: string;
  operacao_id: string;
  nome: string;
  percentual_padrao: number | null;
  pedido_minimo_centavos?: number | null;
  criado_em: string;
  atualizado_em: string;
}

export type ProvenienciaCusto = 'INFORMADO_MANUAL' | 'INFORMADO' | 'ESTIMADO_PERCENTUAL' | 'DESCONHECIDO';

export interface CodigoProdutoDTO {
  id: string;
  tipo: 'EAN' | 'REVISTA' | 'SKU_MARCA' | 'INTERNO';
  valor: string;
  fonte: string;
  criado_em?: string;
}

export interface ProdutoDTO {
  id: string;
  operacao_id: string;
  marca_id: string | null;
  marca_nome: string | null;
  marca_percentual_padrao?: number | null;
  custo_estimado_percentual?: number | null;
  aviso_custo?: string | null;
  nome: string;
  variante: string | null;
  codigo_barras: string | null;
  /** Código impresso na revista do ciclo (3 a 7 números). */
  codigo_revista?: string | null;
  /** Todos os códigos conhecidos (aprendidos na bipagem/conferência inclusive). */
  codigos?: CodigoProdutoDTO[];
  /** Endereço da foto (catálogo ou pesquisa online). */
  imagem_url?: string | null;
  /** De onde veio a foto: CATALOGO | ONLINE_CODIGO | UPLOAD | WEB_NOME. */
  imagem_origem?: string | null;
  /** Ciclo do catálogo em que o produto apareceu por último. */
  ciclo_catalogo?: string | null;
  /** Veio de um catálogo anterior e não apareceu no último carregado da marca. */
  fora_do_ciclo?: boolean;
  preco_venda_centavos: number;
  preco_venda_formatado: string;
  custo_centavos: number | null;
  custo_formatado: string;
  proveniencia_custo: ProvenienciaCusto;
  estoque?: {
    presentes: number;
    reservados: number;
    pronta_entrega: number;
  };
  criado_em: string;
  atualizado_em: string;
}

/** Item do catálogo da campanha (catálogo virtual): ainda não é um produto da conta. */
export interface SugestaoCatalogoDTO {
  referencia_id: string;
  marca_id: string;
  marca_nome: string;
  nome: string;
  variante: string | null;
  codigo_barras: string | null;
  codigo_revista: string | null;
  imagem_url: string | null;
  preco_sugerido_centavos: number;
  ciclo: string;
  oficial: boolean;
  /** Produto da conta que corresponde a este item, se ela já o tiver. */
  produto_id: string | null;
}

export interface SugestoesCatalogoDTO {
  itens: SugestaoCatalogoDTO[];
  /** Produtos que ela já tem na conta e casam com a busca (código ou nome). */
  seus_produtos?: ProdutoDTO[];
  total: number;
  pagina: number;
  limite: number;
  tem_mais: boolean;
  /** Marcas da conta e quantos produtos cada uma tem no catálogo da campanha. */
  marcas: Array<{ id: string; nome: string; produtos: number }>;
}
