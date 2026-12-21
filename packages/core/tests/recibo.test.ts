import { describe, it, expect } from 'vitest';
import {
  montarReciboPagamento,
  montarReciboConta,
  mensagemReciboWhatsApp,
  numeroRecibo,
  type ContaReciboEntrada,
  type PagamentoReciboEntrada
} from '../src/domain/recibo.js';

const reais = (c: number) =>
  (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const conta = (parcial: Partial<ContaReciboEntrada> = {}): ContaReciboEntrada => ({
  id: '019a0000-0000-7000-8000-00000000c001',
  valor_total_centavos: 20000,
  itens: [
    { nome: 'Perfume Floral', quantidade: 1, preco_unitario_centavos: 12000, status_entrega: 'ENTREGUE' },
    { nome: 'Hidratante', variante: '200 ml', quantidade: 2, preco_unitario_centavos: 4000, status_entrega: 'ENTREGUE' }
  ],
  ...parcial
});

const pagamento = (parcial: Partial<PagamentoReciboEntrada>): PagamentoReciboEntrada => ({
  id: '019a0000-0000-7000-8000-00000000p001'.replace('p', 'a'),
  valor_pago_centavos: 5000,
  forma_pagamento: 'PIX',
  data_pagamento: '2026-12-20T15:00:00.000Z',
  criado_em: '2026-12-20T15:00:00.000Z',
  status: 'CONFIRMADO',
  ...parcial
});

const base = {
  operacaoNome: 'Beleza da Duda',
  cliente: { nome: 'Maria Clara Souza', telefone: '64999990001' }
};

describe('recibo de pagamento', () => {
  it('pagamento parcial: valor pago, saldo restante e itens dos snapshots', () => {
    const p1 = pagamento({});
    const r = montarReciboPagamento({ ...base, conta: conta(), pagamentos: [p1], pagamentoId: p1.id });
    expect(r).toMatchObject({
      tipo: 'PAGAMENTO',
      operacao_nome: 'Beleza da Duda',
      cliente_nome: 'Maria Clara Souza',
      subtotal_centavos: 20000,
      desconto_centavos: 0,
      total_centavos: 20000,
      valor_pago_centavos: 5000,
      total_pago_centavos: 5000,
      saldo_restante_centavos: 15000,
      quitada: false,
      formas_pagamento: ['Pix']
    });
    expect(r.itens[1]).toMatchObject({ nome: 'Hidratante — 200 ml', quantidade: 2, subtotal_centavos: 8000 });
  });

  it('quitação: segundo pagamento zera o saldo; recibo do primeiro continua parcial', () => {
    const p1 = pagamento({});
    const p2 = pagamento({
      id: '019a0000-0000-7000-8000-00000000a002',
      valor_pago_centavos: 15000,
      forma_pagamento: 'DINHEIRO',
      data_pagamento: '2026-12-21T15:00:00.000Z',
      criado_em: '2026-12-21T15:00:00.000Z'
    });
    const pagamentos = [p2, p1]; // ordem de chegada não importa
    const r2 = montarReciboPagamento({ ...base, conta: conta(), pagamentos, pagamentoId: p2.id });
    expect(r2).toMatchObject({ valor_pago_centavos: 15000, total_pago_centavos: 20000, saldo_restante_centavos: 0, quitada: true });
    const r1 = montarReciboPagamento({ ...base, conta: conta(), pagamentos, pagamentoId: p1.id });
    expect(r1).toMatchObject({ saldo_restante_centavos: 15000, quitada: false });
  });

  it('desconto: total menor que a soma dos itens aparece como desconto', () => {
    const p1 = pagamento({ valor_pago_centavos: 18000 });
    const r = montarReciboPagamento({
      ...base,
      conta: conta({ valor_total_centavos: 18000 }),
      pagamentos: [p1],
      pagamentoId: p1.id
    });
    expect(r).toMatchObject({ subtotal_centavos: 20000, desconto_centavos: 2000, acrescimo_centavos: 0, total_centavos: 18000, quitada: true });
  });

  it('item cancelado sai do recibo; item aguardando entra marcado', () => {
    const p1 = pagamento({});
    const r = montarReciboPagamento({
      ...base,
      conta: conta({
        itens: [
          { nome: 'Perfume', quantidade: 1, preco_unitario_centavos: 12000, status_entrega: 'AGUARDANDO_FABRICA' },
          { nome: 'Cancelado', quantidade: 1, preco_unitario_centavos: 99900, status_entrega: 'CANCELADO' },
          { nome: 'Hidratante', quantidade: 2, preco_unitario_centavos: 4000, status_entrega: 'ENTREGUE' }
        ]
      }),
      pagamentos: [p1],
      pagamentoId: p1.id
    });
    expect(r.itens).toHaveLength(2);
    expect(r.itens[0]).toMatchObject({ nome: 'Perfume', aguardando: true });
    expect(r.subtotal_centavos).toBe(20000);
  });

  it('pagamento estornado não gera recibo e não entra na soma', () => {
    const estornado = pagamento({ status: 'ESTORNADO' });
    expect(() =>
      montarReciboPagamento({ ...base, conta: conta(), pagamentos: [estornado], pagamentoId: estornado.id })
    ).toThrow(/estornado/);

    const p2 = pagamento({
      id: '019a0000-0000-7000-8000-00000000a002',
      valor_pago_centavos: 20000,
      criado_em: '2026-12-21T15:00:00.000Z',
      data_pagamento: '2026-12-21T15:00:00.000Z'
    });
    const r = montarReciboPagamento({ ...base, conta: conta(), pagamentos: [estornado, p2], pagamentoId: p2.id });
    expect(r).toMatchObject({ total_pago_centavos: 20000, quitada: true });
  });

  it('número estável derivado do pagamento, sem sequência inventada', () => {
    expect(numeroRecibo('019a0000-0000-7000-8000-00000000a001')).toBe('REC-0000A001');
    expect(numeroRecibo('019a0000-0000-7000-8000-00000000c001', 'CONTA')).toBe('REC-C-0000C001');
  });
});

describe('recibo da conta inteira', () => {
  it('soma os confirmados, junta as formas sem repetir e usa a última data', () => {
    const pagamentos = [
      pagamento({}),
      pagamento({
        id: '019a0000-0000-7000-8000-00000000a002',
        valor_pago_centavos: 10000,
        forma_pagamento: 'CARTAO',
        criado_em: '2026-12-21T15:00:00.000Z',
        data_pagamento: '2026-12-21T15:00:00.000Z'
      }),
      pagamento({
        id: '019a0000-0000-7000-8000-00000000a003',
        valor_pago_centavos: 5000,
        forma_pagamento: 'PIX',
        criado_em: '2026-12-22T15:00:00.000Z',
        data_pagamento: '2026-12-22T15:00:00.000Z'
      })
    ];
    const r = montarReciboConta({ ...base, conta: conta(), pagamentos });
    expect(r).toMatchObject({
      tipo: 'CONTA',
      valor_pago_centavos: 20000,
      total_pago_centavos: 20000,
      quitada: true,
      formas_pagamento: ['Pix', 'Cartão'],
      data_pagamento: '2026-12-22T15:00:00.000Z'
    });
  });

  it('conta sem pagamento não gera recibo', () => {
    expect(() => montarReciboConta({ ...base, conta: conta(), pagamentos: [] })).toThrow(/ainda não tem pagamento/);
  });
});

describe('texto do recibo para WhatsApp', () => {
  it('parcial com desconto: itens, desconto, pago, saldo e aviso de não ser nota fiscal', () => {
    const p1 = pagamento({ valor_pago_centavos: 9000 });
    const r = montarReciboPagamento({
      ...base,
      conta: conta({ valor_total_centavos: 18000 }),
      pagamentos: [p1],
      pagamentoId: p1.id
    });
    const texto = mensagemReciboWhatsApp(r, reais);
    expect(texto).toContain('Oi, Maria!');
    expect(texto).toContain('1x Perfume Floral');
    expect(texto).toContain('Desconto: -R$ 20,00');
    expect(texto).toContain('Valor pago: R$ 90,00');
    expect(texto).toContain('(Pix)');
    expect(texto).toContain('Saldo restante: R$ 90,00');
    expect(texto).toContain('não é nota fiscal');
    expect(texto).not.toContain('64999990001');
  });

  it('quitação diz conta quitada, sem saldo', () => {
    const p1 = pagamento({ valor_pago_centavos: 20000 });
    const r = montarReciboPagamento({ ...base, conta: conta(), pagamentos: [p1], pagamentoId: p1.id });
    const texto = mensagemReciboWhatsApp(r, reais);
    expect(texto).toContain('Conta quitada');
    expect(texto).not.toContain('Saldo restante');
  });
});
