import { describe, expect, it } from 'vitest';
import {
  EXEMPLO_MENSAGEM,
  MODELOS_PADRAO_MENSAGEM,
  formatarDataMensagem,
  montarMensagem,
  montarTextoItens,
  preencherModelo,
  variaveisDesconhecidas,
  variaveisDoTexto
} from '../src/domain/modelo-mensagem';

const padrao = (chave: string) => MODELOS_PADRAO_MENSAGEM.find((m) => m.chave === chave)!;

describe('modelos padrão de mensagem', () => {
  it('traz os seis modelos pedidos, só com variáveis conhecidas', () => {
    expect(MODELOS_PADRAO_MENSAGEM.map((m) => m.categoria)).toEqual([
      'COBRANCA_VENCIDA',
      'LEMBRETE_VENCIMENTO',
      'ENCOMENDA_PRONTA',
      'CONFIRMACAO_ENCOMENDA',
      'AGRADECIMENTO_PAGAMENTO',
      'PRONTA_ENTREGA'
    ]);
    for (const m of MODELOS_PADRAO_MENSAGEM) {
      expect(variaveisDesconhecidas(m.texto)).toEqual([]);
      expect(m.texto).toContain('{{cliente}}');
    }
  });

  it('preenche todos os padrões com o exemplo sem sobrar variável', () => {
    for (const m of MODELOS_PADRAO_MENSAGEM) {
      const { texto, faltando } = montarMensagem(m.texto, EXEMPLO_MENSAGEM);
      expect(faltando).toEqual([]);
      expect(texto).not.toContain('{');
      expect(texto).toContain('Oi, Ana!');
    }
  });
});

describe('montarMensagem', () => {
  it('troca as variáveis e usa só o primeiro nome da cliente', () => {
    const { texto, faltando } = montarMensagem(padrao('cobranca-vencida').texto, {
      cliente: 'Ana Paula Souza',
      valor: 'R$ 64,95',
      vencimento: '22/12/2026'
    });
    expect(faltando).toEqual([]);
    expect(texto).toBe(
      'Oi, Ana! Tudo bem? Passando para lembrar do pagamento de R$ 64,95. ' +
        'O vencimento era em 22/12/2026. Se já tiver pago, me avisa que eu atualizo aqui. ' +
        'Se precisar de mais um prazo, me fala que a gente combina. Obrigada!'
    );
  });

  it('variável vazia: a frase sai inteira e nada de {{...}} vaza', () => {
    const { texto, faltando } = montarMensagem(padrao('lembrete-vencimento').texto, {
      cliente: 'Bia',
      valor: 'R$ 30,00'
      // sem vencimento: conta sem data combinada
    });
    expect(faltando).toEqual(['vencimento']);
    expect(texto).not.toContain('{');
    expect(texto).not.toContain('vencimento é em');
    expect(texto).toContain('pagamento de R$ 30,00');
  });

  it('variável desconhecida (erro de digitação) também não vaza', () => {
    const { texto, faltando } = montarMensagem('Oi, {{cliente}}! O valor é {{valorr}}. Obrigada!', {
      cliente: 'Ana',
      valor: 'R$ 10,00'
    });
    expect(faltando).toEqual(['valorr']);
    expect(texto).toBe('Oi, Ana! Obrigada!');
  });

  it('sem nome da cliente, a saudação continua educada', () => {
    const { texto, faltando } = montarMensagem('Oi, {{cliente}}! Tudo bem?', {});
    expect(texto).toBe('Oi! Tudo bem?');
    expect(faltando).toEqual(['cliente']);
  });

  it('valor em branco ou só espaços conta como vazio', () => {
    const { texto, faltando } = montarMensagem(padrao('agradecimento-pagamento').texto, {
      cliente: 'Ana',
      valor: 'R$ 50,00',
      saldo: '   '
    });
    expect(faltando).toEqual(['saldo']);
    expect(texto).not.toContain('saldo');
    expect(texto).toContain('Recebi seu pagamento de R$ 50,00');
  });

  it('saldo zerado aparece (conta quitada não é saldo vazio)', () => {
    const { texto, faltando } = montarMensagem(padrao('agradecimento-pagamento').texto, {
      cliente: 'Ana',
      valor: 'R$ 50,00',
      saldo: 'R$ 0,00'
    });
    expect(faltando).toEqual([]);
    expect(texto).toContain('saldo em aberto ficou em R$ 0,00');
  });

  it('itens em lista ficam um por linha', () => {
    const { texto } = montarMensagem(padrao('encomenda-pronta').texto, {
      cliente: 'Ana',
      itens: montarTextoItens([
        { quantidade: 2, nome: 'Hidratante corporal' },
        { quantidade: 1, nome: 'Batom matte' }
      ]),
      valor: 'R$ 94,90'
    });
    expect(texto).toBe(
      'Oi, Ana! Seu pedido chegou e já está separado aqui:\n' +
        '• 2× Hidratante corporal\n• Batom matte\n' +
        'O total ficou em R$ 94,90.\nQuando fica bom para eu te entregar?'
    );
  });

  it('aceita a sintaxe antiga {campo} e os apelidos', () => {
    expect(preencherModelo('Oi, {primeiro_nome}! Chegou {produto}.', { nome: 'Bia Lima', produto: 'o batom' })).toBe(
      'Oi, Bia! Chegou o batom.'
    );
    expect(preencherModelo('Vence em {data}.', {})).toBe('');
  });

  it('texto só com variável vazia monta vazio (quem chama bloqueia o envio)', () => {
    expect(montarMensagem('{{valor}}', {}).texto).toBe('');
  });

  it('ponto de milhar no valor não quebra a frase', () => {
    const { texto } = montarMensagem('Oi, {{cliente}}! O total é {{valor}}. Obrigada!', {
      cliente: 'Ana',
      valor: 'R$ 1.500,00'
    });
    expect(texto).toBe('Oi, Ana! O total é R$ 1.500,00. Obrigada!');
  });
});

describe('ajudantes de variáveis', () => {
  it('lista variáveis com nome oficial e aponta desconhecidas', () => {
    expect(variaveisDoTexto('Oi {primeiro_nome}, {{valor}} em {{data}} {{xyz}}')).toEqual([
      'cliente',
      'valor',
      'vencimento',
      'xyz'
    ]);
    expect(variaveisDesconhecidas('{{valor}} {{valorr}}')).toEqual(['valorr']);
  });

  it('monta texto de itens simples, em lista e vazio', () => {
    expect(montarTextoItens([{ quantidade: 1, nome: 'Batom' }])).toBe('Batom');
    expect(montarTextoItens([{ quantidade: 3, nome: 'Sabonete' }])).toBe('3× Sabonete');
    expect(montarTextoItens([])).toBe('');
    expect(montarTextoItens([{ quantidade: 1, nome: '  ' }])).toBe('');
  });

  it('formata data sem depender de fuso', () => {
    expect(formatarDataMensagem('2026-12-22')).toBe('22/12/2026');
    expect(formatarDataMensagem('2026-12-22T23:00:00.000Z')).toBe('22/12/2026');
    expect(formatarDataMensagem(null)).toBe('');
    expect(formatarDataMensagem('ontem')).toBe('');
  });
});
