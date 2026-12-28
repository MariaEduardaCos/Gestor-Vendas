# Épico Bloco C — Fechar Pedido com a Marca (Issue #16, P1/P2)

**Data:** 27/12/2026  
**Pré-requisito concluído:** P0 no PR #20 (`docs/FECHAR-PEDIDO-P0.md`)  
**Branch:** `feat/fechar-pedido-p1-p2-bloco-c`

---

## 1. Histórias e Critérios de Aceite Implementados

### História C1 — Pedido mínimo e margem estimada por marca
**Como** revendedora, **quero** configurar o pedido mínimo de cada marca e acompanhar ao vivo custo, receita prevista e margem estimada ao montar o pedido, **para** decidir se completo com pronta-entrega antes de digitar no portal da fabricante.

**Critérios de aceite:**
- `Marca` aceita `pedido_minimo_centavos` opcional (inteiro `>= 0`, `null` quando não definido), com migration aditiva `20261228000000_marca_pedido_minimo`.
- `calcularResumoComercialPedido` calcula `custoTotalCentavos`, `receitaPrevistaCentavos`, `margemEstimadaCentavos`, `margemPercentual`, `faltaParaMinimoCentavos`, `atingiuMinimo` e `progressoMinimoPercentual`.
- Quando algum item não tem custo conhecido, `temCustoParcial = true` e `margemPercentual = null` (não inventa margem).

**Cenário numérico verificado:**
- 2 un × custo R\$ 70,00 / venda R\$ 100,00 + 1 un × custo R\$ 60,00 / venda R\$ 100,00, com mínimo R\$ 250,00:
  - Custo = R\$ 200,00 (`20000` centavos)
  - Receita = R\$ 300,00 (`30000` centavos)
  - Margem = R\$ 100,00 (`33.3%`)
  - Falta para o mínimo = R\$ 50,00 (`5000` centavos · `80%` da barra).

### História C2 — Editar pedido aberto antes da conferência
**Como** revendedora, **quero** corrigir itens, número do pedido ou observações de um pedido ainda não conferido, **para** não precisar cancelar e redigitar tudo quando uma cliente muda de ideia antes do fechamento.

**Critérios de aceite:**
- `PATCH /api/compras-marca/:id` permite editar `numero_pedido` e `observacoes` em qualquer pedido não cancelado.
- Alteração de `itens` só é permitida quando `compraPodeEditarItens` é verdadeiro (`status === 'PEDIDO_REGISTRADO'` e zero unidades recebidas ou em falta); caso contrário retorna `409 COMPRA_JA_CONFERIDA`.
- Validação de pendência exclui o próprio pedido (`excluirCompraId`) e mantém todas as regras P0.
- Status das encomendas afetadas (removidas e adicionadas) é recalculado na mesma transação (`recalcularStatusEncomendas`).

### História C3 — Cancelar pedido antes da conferência
**Como** revendedora, **quero** cancelar um pedido lançado por engano antes de conferir a caixa, **para** que as encomendas das clientes voltem automaticamente às pendências.

**Critérios de aceite:**
- `POST /api/compras-marca/:id/cancelar` exige `compraPodeSerCancelada` (`PEDIDO_REGISTRADO` sem recebimento/falta) e zero boletos ativos vinculados (`409 COMPRA_COM_BOLETOS` se houver boleto ativo).
- Atualiza status para `CANCELADA`, recalcula status das encomendas vinculadas de volta para `AGUARDANDO_FABRICA` (reaparecendo em `GET /api/compras-marca/pendencias`) e registra auditoria `CANCELAR_COMPRA_MARCA`.
- Interface exige confirmação explícita via `ConfirmDialog` acessível.

### História C4 — Workspace de fechamento em 3 colunas
**Como** revendedora no computador ou celular, **quero** montar o pedido vendo pendências, pronta-entrega e espelho/resumo lado a lado, **para** fechar o pedido sem ficar rolando uma lista longa.

**Critérios de aceite:**
- `CompraMarcaModal` em 3 colunas no desktop (`lg:grid-cols-3`, empilhando no celular): (1) Encomendas de clientes com marcar/desmarcar todas, (2) Pronta-entrega & catálogo da campanha, (3) Resumo comercial + `EspelhoPedido` ao vivo + metadados.
- Suporta criação (`POST`) e edição (`PATCH`) no mesmo componente.

---

## 2. Fora deste PR (P2 futuro — requer validação com revendedoras)
- Propagação automática de desistência de cliente quando o pedido já está aberto na marca.
- Regras comerciais avançadas por marca (pontuação de ciclo, faixas de desconto por nível de consultora).
- Reconciliação automática de custo real entre NF-e importada e boletos faturados.
