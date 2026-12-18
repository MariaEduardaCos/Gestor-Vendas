# Validade por lote — base para modificação

Base inicial da validade (FR-050, FR-051), feita a partir das regras combinadas em 18/12/2026.
Ainda não é a funcionalidade completa: é o esqueleto para você continuar.

## O que já tem

- `packages/core/src/domain/validade.ts`: datas em dia/mês/ano, situação do lote
  (vencido, vence em até 7 dias, ok, sem data), ordem de saída pelo que vence primeiro,
  plano de saída que pula lote vencido e gera o aviso da venda, e o cartão "Validades".
- `packages/core/src/domain/modelo-mensagem.ts`: modelos de mensagem prontos com campos
  `{primeiro_nome}`, `{valor}`, `{data}`, `{produto}`. Os textos são exemplos.
- `packages/core/tests/validade.test.ts`: 14 testes das regras.
- `packages/server/prisma/schema.prisma`: modelo `EstoqueLote` (tabela `lotes_estoque`).
- `POST /api/estoque/:produtoId/entrada` agora aceita `validade` (DD/MM/AAAA, opcional)
  e grava um lote junto com a entrada.
- `packages/server/src/routes/validades.ts`: `GET /api/validades` (cartão) e
  `POST /api/validades/lotes/:id/visto` ("Já vi").
- `packages/web/src/app/validades/CartaoValidades.tsx`: cartão na tela Hoje.
- Campo "Validade (dia/mês/ano)" no modal de adicionar ao estoque.

## Para rodar

```
npm install
npm run prisma:generate -w @consultorasync/server
npm run prisma:push -w @consultorasync/server   # cria a tabela lotes_estoque
npm test -w @consultorasync/core
npm run build
```

## Próximos passos

1. Migrar o saldo atual: para cada `EstoqueItem` com presentes > 0, criar um lote
   `origem = 'SALDO_ANTERIOR'`, sem validade, com a mesma quantidade.
2. Entrada pela compra da marca (`compras.ts`) e estoque inicial também gravarem lote.
3. Venda, reserva e entrega usarem `planejarSaida()` para baixar dos lotes certos e
   mostrar o aviso "Este lote vence em DD/MM/AAAA".
4. Baixa de perda do lote vencido (`BAIXA_VENCIDO`), sem mexer em contas.
5. Tela de modelos de mensagem com Copiar (os textos finais virão do print dos seus modelos).
6. Ajuste de balanço (`/ajuste`) precisa decidir de qual lote tira ou soma.

## Decisões ainda abertas

- Lotes sem data: aqui eles saem por último. Se preferir outra ordem, mude
  `ordenarLotesParaSaida()` e o teste correspondente.
- Textos dos modelos de mensagem.
