import { describe, it, expect } from 'vitest';
import {
  dataBrParaIso,
  dataIsoParaBr,
  situacaoValidade,
  ordenarLotesParaSaida,
  planejarSaida,
  montarCartaoValidades,
  descreverValidade,
  type LoteValidade
} from '../src/domain/validade';
import { preencherModelo, camposFaltando, MODELOS_MENSAGEM_PADRAO } from '../src/domain/modelo-mensagem';

const HOJE = '2026-12-18';

const lote = (p: Partial<LoteValidade> & { id: string }): LoteValidade => ({
  produto_id: 'hidratante',
  quantidade: 1,
  validade: null,
  entrada_em: '2026-11-01',
  ...p
});

describe('Datas de validade em dia/mês/ano', () => {
  it('converte DD/MM/AAAA para AAAA-MM-DD e volta', () => {
    expect(dataBrParaIso('15/08/2027')).toBe('2027-08-15');
    expect(dataIsoParaBr('2027-08-15')).toBe('15/08/2027');
  });

  it('recusa data que não existe ou fora do formato', () => {
    expect(dataBrParaIso('31/02/2027')).toBeNull();
    expect(dataBrParaIso('08/2027')).toBeNull();
    expect(dataBrParaIso('2027-08-15')).toBeNull();
  });
});

describe('Situação de um lote', () => {
  it('vence no próprio dia e só conta como vencido no dia seguinte', () => {
    expect(situacaoValidade('2026-12-18', HOJE)).toBe('VENCE_EM_BREVE');
    expect(situacaoValidade('2026-12-17', HOJE)).toBe('VENCIDO');
  });

  it('avisa com 7 dias de antecedência', () => {
    expect(situacaoValidade('2026-12-25', HOJE)).toBe('VENCE_EM_BREVE');
    expect(situacaoValidade('2026-12-26', HOJE)).toBe('OK');
  });

  it('lote sem data fica separado, não como "sem risco"', () => {
    expect(situacaoValidade(null, HOJE)).toBe('SEM_DATA');
  });
});

describe('Ordem de saída (FEFO)', () => {
  it('sai primeiro o que vence antes; sem data por último; empate pela entrada', () => {
    const ordem = ordenarLotesParaSaida([
      lote({ id: 'sem-data', validade: null, entrada_em: '2026-01-01' }),
      lote({ id: 'agosto', validade: '2027-08-15' }),
      lote({ id: 'marco-novo', validade: '2027-03-10', entrada_em: '2026-12-03' }),
      lote({ id: 'marco-antigo', validade: '2027-03-10', entrada_em: '2026-11-20' })
    ]).map((l) => l.id);
    expect(ordem).toEqual(['marco-antigo', 'marco-novo', 'agosto', 'sem-data']);
  });

  it('pula lote vencido e avisa quando o lote escolhido vence em até 7 dias', () => {
    const plano = planejarSaida(
      [
        lote({ id: 'vencido', quantidade: 2, validade: '2026-12-17' }),
        lote({ id: 'dezembro', quantidade: 1, validade: '2026-12-22' }),
        lote({ id: 'marco', quantidade: 3, validade: '2027-03-10' })
      ],
      2,
      HOJE
    );
    expect(plano.retiradas).toEqual([
      { lote_id: 'dezembro', quantidade: 1, validade: '2026-12-22' },
      { lote_id: 'marco', quantidade: 1, validade: '2027-03-10' }
    ]);
    expect(plano.vencidas_fora).toBe(2);
    expect(plano.faltam).toBe(0);
    expect(plano.aviso).toEqual({ validade: '2026-12-22', dias: 4 });
  });

  it('diz quanto falta quando só sobra lote vencido', () => {
    const plano = planejarSaida([lote({ id: 'vencido', quantidade: 2, validade: '2026-12-01' })], 1, HOJE);
    expect(plano.retiradas).toEqual([]);
    expect(plano.faltam).toBe(1);
    expect(plano.aviso).toBeNull();
  });
});

describe('Cartão Validades da tela Hoje', () => {
  const lotes = [
    lote({ id: 'vencido', quantidade: 2, validade: '2026-12-17' }),
    lote({ id: 'perfume', quantidade: 1, validade: '2026-12-22' }),
    lote({ id: 'sabonete', quantidade: 3, validade: '2026-12-24', visto_em: '2026-12-18' }),
    lote({ id: 'longe', quantidade: 5, validade: '2027-08-15' }),
    lote({ id: 'sem-data', quantidade: 4, validade: null }),
    lote({ id: 'zerado', quantidade: 0, validade: '2026-12-20' })
  ];

  it('mostra vencidos e os que vencem em até 7 dias; "Já vi" esconde', () => {
    const cartao = montarCartaoValidades(lotes, HOJE);
    expect(cartao.vencidos.map((i) => i.lote_id)).toEqual(['vencido']);
    expect(cartao.vencem_em_breve.map((i) => i.lote_id)).toEqual(['perfume']);
    expect(cartao.vistos_aguardando).toBe(1);
    expect(cartao.sem_data).toBe(1);
  });

  it('o lote visto volta uma vez no dia em que vence', () => {
    const cartao = montarCartaoValidades(lotes, '2026-12-24');
    expect(cartao.vencem_em_breve.map((i) => i.lote_id)).toEqual(['sabonete']);
    // perfume venceu em 22/12 e passa para vencidos
    expect(cartao.vencidos.map((i) => i.lote_id)).toEqual(['vencido', 'perfume']);
  });

  it('se marcar "Já vi" no próprio dia do vencimento, não volta de novo', () => {
    const cartao = montarCartaoValidades([lote({ id: 'x', validade: HOJE, visto_em: HOJE })], HOJE);
    expect(cartao.vencem_em_breve).toEqual([]);
    expect(cartao.vistos_aguardando).toBe(1);
  });

  it('descreve a validade com a data completa', () => {
    expect(descreverValidade('2026-12-22', HOJE)).toBe('vence em 22/12/2026 (em 4 dias)');
    expect(descreverValidade('2026-12-17', HOJE)).toBe('venceu em 17/12/2026');
    expect(descreverValidade(HOJE, HOJE)).toBe('vence hoje, 18/12/2026');
  });
});

describe('Modelos de mensagem', () => {
  it('preenche os campos e usa o primeiro nome', () => {
    const texto = preencherModelo(MODELOS_MENSAGEM_PADRAO[0].texto, {
      nome: 'Ana Paula Souza',
      valor: 'R$ 64,95',
      data: '22/12/2026'
    });
    expect(texto).toBe('Oi, Ana! Passando para lembrar que a parcela de R$ 64,95 vence em 22/12/2026. Qualquer coisa, me chama. Obrigada!');
  });

  it('deixa à mostra o campo que faltou', () => {
    const texto = preencherModelo('Oi, {primeiro_nome}! Chegou {produto}.', { nome: 'Bia' });
    expect(texto).toBe('Oi, Bia! Chegou {produto}.');
    expect(camposFaltando(texto)).toEqual(['produto']);
  });
});
