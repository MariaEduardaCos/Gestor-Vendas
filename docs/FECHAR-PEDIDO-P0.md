# Fechar pedido com a marca — correções P0 (issue #16)

Registro das decisões de desenho das quebras de confiança do fluxo
encomenda → pedido à marca → conferência da caixa → reserva → entrega/conta.

## 1. Duplicidade

Pendência de verdade = quantidade aguardando a marca **menos** o que já está
comprometido em pedido aberto (pedido − recebido − falta registrada, ignorando
compras canceladas). `GET /api/compras-marca/pendencias` só devolve o restante
(`quantidade`, com `quantidade_ja_pedida` para a tela explicar), então a tela
pré-marca só o que ainda falta pedir. Fechar o mesmo item de novo é recusado
com `409 QUANTIDADE_EXCEDE_PENDENCIA`.

## 2. Vínculo validado + idempotência

Na criação da compra, `encomenda_id`/`item_conta_id` são conferidos:
existência nesta operação, mesma cliente, mesmo produto, encomenda do item,
estado aguardando a marca e quantidade que não excede a pendência (somando
linhas repetidas do mesmo pedido). Encomenda sem `item_conta_id` é recusada
(não dá para conferir quantidade); pronta-entrega com vínculo também.
O custo do item vinculado vem do snapshot da encomenda.

A criação aceita `idempotency_key` (corpo ou header): retry com a mesma chave
devolve a compra já criada (a tela gera uma chave por abertura do modal);
corrida com a mesma chave cai na unicidade do registro de idempotência e
devolve a resposta da outra requisição. Sem chave, a validação de pendência
continua impedindo duplicar item de encomenda.

`item_conta_id` virou FK (`ON DELETE SET NULL`, com índice) na migration
`20261221150000_vinculo_item_conta_fk`, que antes anula vínculos órfãos
legados para não falhar em produção.

## 3. Conferência respeita a falta

Saldo conferível = pedido − recebido − `quantidade_cancelada_falta`, no core
(`pendenteRecebimento`) e na API. Linhas repetidas do mesmo item na mesma
conferência são somadas antes de validar o teto, e o vínculo (cliente/item)
não pode ser trocado na conferência.

## 4. Parcialidade por divisão de linha

O `ItemConta` guarda uma quantidade homogênea num estado. Quando parte muda
de estado (chegou 1 de 3; faltaram 2 de 3), a linha é dividida: a original
permanece como o restante aguardando a marca (mantendo os vínculos de compras
abertas) e nasce uma linha nova, com o mesmo snapshot de preço/custo, na
quantidade que chegou (`RESERVADO_PRESENTE`) ou faltou
(`CANCELADO_FALTA_FABRICA`). Conta, saldo cobrável (exclui aguardando e
cancelados, incl. falta), entrega, estoque e ganho proporcional leem linhas —
só o que chegou fica reservado/cobrável/entregável, e falta parcial não
cancela o item inteiro. Sem custo conhecido, o ganho segue "não calculado".

## 5. Status da encomenda gravado no servidor

`encomendas.status` avança de verdade a cada mutação do fluxo (fechar pedido,
conferência, falta, entrega, cancelamento de item), recalculado na mesma
transação pela regra pura `derivarStatusEncomenda` do core:
`AGUARDANDO_FABRICA → PEDIDO_FEITO → PARCIALMENTE_RECEBIDO → RECEBIDO →
ENTREGUE` (ou `CANCELADO` sem unidade ativa). API, exportação e tela leem o
status gravado, sem derivação na tela. A migration recalcula o status das
encomendas já existentes com a mesma regra.

## Fora do P0 (não implementado)

Editar/cancelar pedido, regras comerciais da marca (mínimo/pontos/ciclo),
tela nova em três colunas, propagação de desistência para pedido aberto e
reconciliação de custo com fatura/boleto real — itens P1/P2 do estudo.
