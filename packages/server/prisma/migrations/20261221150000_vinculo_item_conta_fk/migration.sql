-- Issue #16 (P0): item_conta_id deixa de ser string solta e vira FK.
-- Como o vínculo nunca foi validado na API, pode haver id órfão gravado:
-- esses vínculos são anulados antes (o item da compra continua existindo,
-- só perde o apontamento que já não apontava para nada), para a FK entrar
-- sem falhar em produção.
UPDATE "itens_compra_marca"
SET "item_conta_id" = NULL
WHERE "item_conta_id" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "itens_conta" WHERE "itens_conta"."id" = "itens_compra_marca"."item_conta_id"
  );

-- CreateIndex
CREATE INDEX "itens_compra_marca_item_conta_id_idx" ON "itens_compra_marca"("item_conta_id");

-- AddForeignKey
ALTER TABLE "itens_compra_marca" ADD CONSTRAINT "itens_compra_marca_item_conta_id_fkey" FOREIGN KEY ("item_conta_id") REFERENCES "itens_conta"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Status da encomenda gravado de verdade (issue #16, P0): recalcula o status
-- das encomendas existentes a partir das quantidades por estado dos itens e
-- do que já está comprometido em pedido aberto à marca — mesma regra de
-- derivarStatusEncomenda no core. Daqui em diante o servidor mantém o status
-- a cada mutação do fluxo.
WITH quantidades AS (
  SELECT
    e."id" AS encomenda_id,
    COALESCE(SUM(i."quantidade") FILTER (WHERE i."status_entrega" = 'AGUARDANDO_FABRICA'), 0) AS aguardando,
    COALESCE(SUM(i."quantidade") FILTER (WHERE i."status_entrega" = 'RESERVADO_PRESENTE'), 0) AS reservado,
    COALESCE(SUM(i."quantidade") FILTER (WHERE i."status_entrega" = 'ENTREGUE'), 0) AS entregue,
    COALESCE(SUM(i."quantidade") FILTER (WHERE i."status_entrega" IN ('CANCELADO', 'CANCELADO_FALTA_FABRICA')), 0) AS cancelado
  FROM "encomendas" e
  LEFT JOIN "itens_conta" i ON i."encomenda_id" = e."id"
  GROUP BY e."id"
),
ja_pedido AS (
  SELECT
    i."encomenda_id" AS encomenda_id,
    SUM(LEAST(i."quantidade", COALESCE(c.comprometido, 0))) AS quantidade
  FROM "itens_conta" i
  LEFT JOIN (
    SELECT
      icm."item_conta_id" AS item_conta_id,
      SUM(GREATEST(0, icm."quantidade" - icm."quantidade_recebida" - icm."quantidade_cancelada_falta")) AS comprometido
    FROM "itens_compra_marca" icm
    JOIN "compras_marca" cm ON cm."id" = icm."compra_id"
    WHERE cm."status" <> 'CANCELADA' AND icm."item_conta_id" IS NOT NULL
    GROUP BY icm."item_conta_id"
  ) c ON c.item_conta_id = i."id"
  WHERE i."status_entrega" = 'AGUARDANDO_FABRICA' AND i."encomenda_id" IS NOT NULL
  GROUP BY i."encomenda_id"
)
UPDATE "encomendas" e
SET "status" = CASE
  WHEN q.aguardando + q.reservado + q.entregue = 0 THEN 'CANCELADO'
  WHEN q.entregue = q.aguardando + q.reservado + q.entregue THEN 'ENTREGUE'
  WHEN q.aguardando > 0 AND (q.reservado > 0 OR q.entregue > 0) THEN 'PARCIALMENTE_RECEBIDO'
  WHEN q.aguardando = 0 THEN 'RECEBIDO'
  WHEN COALESCE(p.quantidade, 0) >= q.aguardando THEN 'PEDIDO_FEITO'
  ELSE 'AGUARDANDO_FABRICA'
END
FROM quantidades q
LEFT JOIN ja_pedido p ON p.encomenda_id = q.encomenda_id
WHERE e."id" = q.encomenda_id
  AND q.aguardando + q.reservado + q.entregue + q.cancelado > 0;
