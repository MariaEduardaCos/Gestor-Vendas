/**
 * Modelos de mensagem para WhatsApp (nada é enviado automaticamente).
 *
 * A revendedora escolhe um modelo, o app troca as variáveis pelos dados da
 * cliente/conta/encomenda, ela confere (e pode ajustar) o texto e só então
 * toca em "Abrir no WhatsApp" ou "Copiar". O envio é sempre dela, na conversa.
 *
 * Variáveis reconhecidas (conjunto pequeno e fechado, de propósito):
 *   {{cliente}}     primeiro nome da cliente ("Ana")
 *   {{valor}}       valor da vez, já formatado ("R$ 64,95"): parcela vencida,
 *                   total da encomenda ou pagamento recebido, conforme a tela
 *   {{vencimento}}  data combinada, já formatada ("22/12/2026")
 *   {{itens}}       produtos ("2× Hidratante" ou lista com um item por linha)
 *   {{saldo}}       saldo em aberto da conta, já formatado ("R$ 30,00")
 *   {{revendedora}} nome da operação/revendedora ("Beleza da Sônia")
 *
 * Também aceitamos a sintaxe antiga de uma chave ({valor}) e os apelidos
 * {nome}/{primeiro_nome} → cliente, {data} → vencimento, {produto} → itens,
 * para textos escritos antes desta tela continuarem funcionando.
 *
 * Regra de segurança do texto final: variável vazia ou desconhecida NUNCA
 * aparece para a cliente. A frase inteira que contém a variável é retirada
 * (ex.: sem vencimento, some "O vencimento era em {{vencimento}}."), exceto
 * {{cliente}} na saudação, que some sozinho ("Oi, {{cliente}}!" → "Oi!").
 * Quem chama recebe em `faltando` o que não foi preenchido, para avisar a
 * revendedora antes de ela abrir a conversa.
 */

export type CategoriaModeloMensagem =
  | 'COBRANCA_VENCIDA'
  | 'LEMBRETE_VENCIMENTO'
  | 'ENCOMENDA_PRONTA'
  | 'CONFIRMACAO_ENCOMENDA'
  | 'AGRADECIMENTO_PAGAMENTO'
  | 'PRONTA_ENTREGA'
  | 'GERAL';

export const CATEGORIAS_MODELO_MENSAGEM: Array<{ codigo: CategoriaModeloMensagem; rotulo: string }> = [
  { codigo: 'COBRANCA_VENCIDA', rotulo: 'Cobrança de conta vencida' },
  { codigo: 'LEMBRETE_VENCIMENTO', rotulo: 'Lembrete de vencimento' },
  { codigo: 'ENCOMENDA_PRONTA', rotulo: 'Encomenda pronta para entregar' },
  { codigo: 'CONFIRMACAO_ENCOMENDA', rotulo: 'Confirmação de encomenda' },
  { codigo: 'AGRADECIMENTO_PAGAMENTO', rotulo: 'Agradecimento pelo pagamento' },
  { codigo: 'PRONTA_ENTREGA', rotulo: 'Divulgação de pronta-entrega' },
  { codigo: 'GERAL', rotulo: 'Mensagem geral' }
];

export type VariavelMensagem = 'cliente' | 'valor' | 'vencimento' | 'itens' | 'saldo' | 'revendedora';

export const VARIAVEIS_MENSAGEM: Array<{ nome: VariavelMensagem; rotulo: string; exemplo: string }> = [
  { nome: 'cliente', rotulo: 'Primeiro nome da cliente', exemplo: 'Ana' },
  { nome: 'valor', rotulo: 'Valor da vez', exemplo: 'R$ 64,95' },
  { nome: 'vencimento', rotulo: 'Data de vencimento', exemplo: '22/12/2026' },
  { nome: 'itens', rotulo: 'Produtos', exemplo: '2× Hidratante corporal' },
  { nome: 'saldo', rotulo: 'Saldo em aberto', exemplo: 'R$ 30,00' },
  { nome: 'revendedora', rotulo: 'Seu nome / nome da revenda', exemplo: 'Beleza da Sônia' }
];

/** Apelidos antigos aceitos na escrita; o nome oficial é o da direita. */
const APELIDOS: Record<string, VariavelMensagem> = {
  nome: 'cliente',
  primeiro_nome: 'cliente',
  data: 'vencimento',
  produto: 'itens',
  produtos: 'itens'
};

const NOMES_OFICIAIS = new Set<string>(VARIAVEIS_MENSAGEM.map((v) => v.nome));

/** Nome oficial da variável escrita, ou null se não reconhecemos. */
export function normalizarVariavelMensagem(nome: string): VariavelMensagem | null {
  const chave = nome.trim().toLowerCase();
  if (NOMES_OFICIAIS.has(chave)) return chave as VariavelMensagem;
  return APELIDOS[chave] ?? null;
}

export interface ModeloMensagemPadrao {
  /** Identidade estável do padrão (não muda se ela renomear o modelo). */
  chave: string;
  categoria: CategoriaModeloMensagem;
  titulo: string;
  /** Quando usar, em uma linha (aparece embaixo do título). */
  quando: string;
  texto: string;
}

/** Compatibilidade com o formato antigo exportado pelo core. */
export interface ModeloMensagem {
  id: string;
  titulo: string;
  quando: string;
  texto: string;
}

/**
 * Textos que já nascem prontos para cada operação. Tom educado e sem
 * constrangimento: em cidade pequena, quem cobra também encontra a cliente
 * na rua. Cada variável fica na própria frase, para a frase poder sair
 * inteira quando o dado não existir (ver regra no topo do arquivo).
 */
export const MODELOS_PADRAO_MENSAGEM: ModeloMensagemPadrao[] = [
  {
    chave: 'cobranca-vencida',
    categoria: 'COBRANCA_VENCIDA',
    titulo: 'Cobrança educada de conta vencida',
    quando: 'Conta passou do vencimento e continua em aberto',
    texto:
      'Oi, {{cliente}}! Tudo bem? Passando para lembrar do pagamento de {{valor}}. ' +
      'O vencimento era em {{vencimento}}. ' +
      'Se já tiver pago, me avisa que eu atualizo aqui. ' +
      'Se precisar de mais um prazo, me fala que a gente combina. Obrigada!'
  },
  {
    chave: 'lembrete-vencimento',
    categoria: 'LEMBRETE_VENCIMENTO',
    titulo: 'Lembrete de vencimento próximo',
    quando: 'Pagamento vence nos próximos dias',
    texto:
      'Oi, {{cliente}}! Tudo bem? Só passando para lembrar que o pagamento de {{valor}} está chegando. ' +
      'O vencimento é em {{vencimento}}. ' +
      'Qualquer coisa, me chama. Obrigada!'
  },
  {
    chave: 'encomenda-pronta',
    categoria: 'ENCOMENDA_PRONTA',
    titulo: 'Encomenda pronta para entrega',
    quando: 'Pedido chegou e está separado para a cliente',
    texto:
      'Oi, {{cliente}}! Seu pedido chegou e já está separado aqui:\n{{itens}}\n' +
      'O total ficou em {{valor}}. ' +
      'Quando fica bom para eu te entregar?'
  },
  {
    chave: 'confirmacao-encomenda',
    categoria: 'CONFIRMACAO_ENCOMENDA',
    titulo: 'Confirmação de encomenda',
    quando: 'Logo depois de anotar o pedido da cliente',
    texto:
      'Oi, {{cliente}}! Anotei sua encomenda:\n{{itens}}\n' +
      'O total ficou em {{valor}}. ' +
      'Assim que chegar, te aviso por aqui. Obrigada pela preferência!'
  },
  {
    chave: 'agradecimento-pagamento',
    categoria: 'AGRADECIMENTO_PAGAMENTO',
    titulo: 'Agradecimento pelo pagamento',
    quando: 'Depois de registrar um pagamento da cliente',
    texto:
      'Oi, {{cliente}}! Recebi seu pagamento de {{valor}}, muito obrigada! ' +
      'Seu saldo em aberto ficou em {{saldo}}. ' +
      'Qualquer coisa que precisar, é só chamar.'
  },
  {
    chave: 'pronta-entrega',
    categoria: 'PRONTA_ENTREGA',
    titulo: 'Divulgação de pronta-entrega',
    quando: 'Oferecer o que chegou ou o ciclo novo da revista',
    texto:
      'Oi, {{cliente}}! Chegaram novidades aqui na {{revendedora}}. ' +
      'Tenho para pronta-entrega: {{itens}}. ' +
      'Está saindo por {{valor}}. ' +
      'Quer que eu separe para você?'
  }
];

/** Formato antigo (id = chave), mantido para quem já importava daqui. */
export const MODELOS_MENSAGEM_PADRAO: ModeloMensagem[] = MODELOS_PADRAO_MENSAGEM.map((m) => ({
  id: m.chave,
  titulo: m.titulo,
  quando: m.quando,
  texto: m.texto
}));

export function modeloPadraoPorChave(chave: string | null | undefined): ModeloMensagemPadrao | null {
  if (!chave) return null;
  return MODELOS_PADRAO_MENSAGEM.find((m) => m.chave === chave) ?? null;
}

/**
 * Valores para preencher um modelo. Tudo já formatado para leitura
 * (reais, data, lista de itens): o core não decide formato de dinheiro aqui.
 * Campo ausente/vazio faz a frase da variável sair do texto final.
 */
export type ValoresMensagem = Partial<Record<VariavelMensagem, string | null | undefined>>;

/** Compatibilidade com o formato antigo de campos. */
export type CamposMensagem = Partial<
  Record<'nome' | 'primeiro_nome' | 'valor' | 'data' | 'produto' | VariavelMensagem, string>
>;

const TOKEN = /\{\{\s*([a-z_]+)\s*\}\}|\{\s*([a-z_]+)\s*\}/gi;

function valorDe(nomeOficial: VariavelMensagem, valores: ValoresMensagem): string | null {
  const bruto = valores[nomeOficial];
  if (typeof bruto !== 'string') return null;
  const limpo = bruto.trim();
  if (!limpo) return null;
  // {{cliente}} é sempre o primeiro nome, mesmo se passarem o nome completo.
  return nomeOficial === 'cliente' ? limpo.split(/\s+/)[0] : limpo;
}

function traduzirCamposAntigos(campos: CamposMensagem): ValoresMensagem {
  return {
    cliente: campos.cliente ?? campos.primeiro_nome ?? campos.nome,
    valor: campos.valor,
    vencimento: campos.vencimento ?? campos.data,
    itens: campos.itens ?? campos.produto,
    saldo: campos.saldo,
    revendedora: campos.revendedora
  };
}

/** Variáveis escritas no texto, já com o nome oficial (desconhecidas mantêm o nome escrito). */
export function variaveisDoTexto(texto: string): string[] {
  const encontradas: string[] = [];
  for (const m of texto.matchAll(TOKEN)) {
    const escrita = (m[1] ?? m[2]).toLowerCase();
    const oficial = normalizarVariavelMensagem(escrita) ?? escrita;
    if (!encontradas.includes(oficial)) encontradas.push(oficial);
  }
  return encontradas;
}

/** Variáveis escritas que não reconhecemos (erro de digitação, por exemplo). */
export function variaveisDesconhecidas(texto: string): string[] {
  return variaveisDoTexto(texto).filter((v) => !NOMES_OFICIAIS.has(v));
}

export interface MensagemMontada {
  texto: string;
  /** Variáveis do modelo que ficaram sem valor (a frase delas saiu do texto). */
  faltando: string[];
}

/**
 * Monta a mensagem final. Nunca devolve "{{...}}" nem "{...}": frase com
 * variável vazia/desconhecida é retirada inteira; {{cliente}} vazio some
 * sozinho da saudação. Se tudo sair, devolve texto vazio para quem chama
 * bloquear o envio em vez de mandar mensagem em branco.
 */
export function montarMensagem(textoModelo: string, valores: ValoresMensagem): MensagemMontada {
  const faltando: string[] = [];
  const registrarFalta = (nome: string) => {
    if (!faltando.includes(nome)) faltando.push(nome);
  };

  // Quebra em frases/linhas mantendo o separador, para poder retirar a frase
  // inteira. Ponto de milhar ("R$ 1.500,00") não separa: exigimos espaço ou
  // fim depois da pontuação.
  const partes = textoModelo.split(/(?<=[.!?])\s+|\n+/);
  const frases: string[] = [];

  for (const parte of partes) {
    const frase = parte.trim();
    if (!frase) continue;

    let retirarFrase = false;
    const preenchida = frase.replace(TOKEN, (inteiro, dupla: string | undefined, simples: string | undefined) => {
      const escrita = (dupla ?? simples ?? '').toLowerCase();
      const oficial = normalizarVariavelMensagem(escrita);
      if (!oficial) {
        registrarFalta(escrita);
        retirarFrase = true;
        return inteiro;
      }
      const valor = valorDe(oficial, valores);
      if (valor === null) {
        registrarFalta(oficial);
        // Saudação sem nome continua educada: "Oi, {{cliente}}!" → "Oi!".
        if (oficial === 'cliente') return '';
        retirarFrase = true;
        return inteiro;
      }
      return valor;
    });
    if (retirarFrase) continue;

    const limpa = preenchida
      .replace(/\s+([,.!?;:])/g, '$1')
      .replace(/,\s*([.!?])/g, '$1')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (limpa) frases.push(limpa);
  }

  // Linhas de itens ({{itens}} com um produto por linha) ficam na própria
  // linha; o resto volta a ser parágrafo corrido.
  let texto = '';
  for (const frase of frases) {
    if (!texto) texto = frase;
    else texto += (texto.includes('\n') || frase.includes('\n') ? '\n' : ' ') + frase;
  }
  texto = texto.replace(/\n{2,}/g, '\n').trim();

  return { texto, faltando };
}

/** Atalho antigo: só o texto final (já sem vazar variável vazia). */
export function preencherModelo(texto: string, campos: CamposMensagem): string {
  return montarMensagem(texto, traduzirCamposAntigos(campos)).texto;
}

/** Campos que ficaram sem preencher num texto já montado (compatibilidade). */
export function camposFaltando(texto: string): string[] {
  return variaveisDoTexto(texto);
}

/** "2× Hidratante" ou, com vários produtos, um por linha com marcador. */
export function montarTextoItens(itens: Array<{ quantidade: number; nome: string }>): string {
  const limpos = itens
    .map((i) => ({ quantidade: i.quantidade, nome: (i.nome ?? '').trim() }))
    .filter((i) => i.nome);
  if (limpos.length === 0) return '';
  const rotulo = (i: { quantidade: number; nome: string }) =>
    i.quantidade > 1 ? `${i.quantidade}× ${i.nome}` : i.nome;
  if (limpos.length === 1) return rotulo(limpos[0]);
  return limpos.map((i) => `• ${rotulo(i)}`).join('\n');
}

/** Data AAAA-MM-DD (ou ISO) → DD/MM/AAAA, sem depender de fuso. */
export function formatarDataMensagem(data: string | null | undefined): string {
  if (!data) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(data);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** Dados de exemplo para a prévia da tela de modelos (fictícios, rotulados na tela). */
export const EXEMPLO_MENSAGEM: Required<ValoresMensagem> = {
  cliente: 'Ana Paula Souza',
  valor: 'R$ 64,95',
  vencimento: '22/12/2026',
  itens: '• 2× Hidratante corporal\n• 1× Batom matte',
  saldo: 'R$ 30,00',
  revendedora: 'Beleza da Sônia'
};
