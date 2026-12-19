# Validade por lote

Validade por lote (FR-050, FR-051), a partir das regras combinadas em 18/12/2026.

## O que já funciona

- **Entrada com validade:** o modal de adicionar ao estoque tem o campo "Validade (dia/mês/ano)".
  `POST /api/estoque/:produtoId/entrada` aceita `validade` (DD/MM/AAAA, opcional) e grava um lote.
- **Saldo de antes da validade:** na primeira entrada com lote de um produto, o que já estava na
  estante vira um lote `SALDO_ANTERIOR`, sem data.
- **Lotes acompanham a estante:** venda com entrega imediata, entrega de reserva, cancelamento e ajuste de
  balanço chamam `sincronizarLotes()` (`packages/server/src/services/lotes-estoque.ts`). A regra está em
  `reconciliarLotes()` no core: sobra vira lote sem data; falta sai pela ordem de validade (FEFO),
  primeiro dos lotes que ainda podem ser vendidos.
- **Venda sem vencidos (FR-051):** `POST /api/vendas` recusa com 409 `LOTE_VENCIDO` quando a quantidade só
  caberia usando unidade vencida.
- **Aviso na venda:** `GET /api/validades/aviso?produto_id=&quantidade=` diz a validade do lote que vai sair.
  A tela de venda mostra "este lote vence em DD/MM/AAAA" e quantas unidades vencidas ficam fora.
- **Cartão Validades na tela Hoje:** `GET /api/validades`. Vencidos ficam até a baixa; os que vencem em até
  7 dias saem com "Já vi" (`POST /api/validades/lotes/:id/visto`) e voltam uma vez no dia em que vencem.
- **Baixa de perda:** botão "Dar baixa" no cartão (`POST /api/validades/lotes/:id/baixa`). Tira da estante,
  grava a movimentação `BAIXA_VENCIDO` e a auditoria, e não mexe em nenhuma conta. Unidade reservada
  precisa ter a reserva resolvida antes (409).
- **Modelos de mensagem:** `packages/core/src/domain/modelo-mensagem.ts`, com campos `{primeiro_nome}`,
  `{valor}`, `{data}`, `{produto}`. Os textos ainda são exemplos.

Testes: `packages/core/tests/validade.test.ts` e `packages/server/tests/validades.test.ts`.

## Para rodar

```
npm install
npm run prisma:generate -w @consultorasync/server
npm run prisma:push -w @consultorasync/server   # cria a tabela lotes_estoque
npm run build
npm test
```

## O que ainda falta

1. Conferência da compra da marca gravar um lote `COMPRA` (hoje essas unidades viram lote sem data na
   próxima sincronização: nada se perde, só não fica marcada a origem).
2. Tela de modelos de mensagem com Copiar: espera os textos dos seus modelos.
3. Reserva escolher o lote na hora (hoje o lote só sai quando a entrega acontece).

## Decisões

- Lotes sem data saem por último, depois de todos os lotes com data (decisão da Duda em 18/12/2026).
