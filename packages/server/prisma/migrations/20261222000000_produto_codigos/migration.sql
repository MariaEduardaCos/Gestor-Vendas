-- Múltiplos códigos por produto + vínculo aprendido (issues #17/#18).
-- Produto.codigo_barras/codigo_revista seguem como espelho do código principal.

-- Cache negativo curto da pesquisa online (só fonte aberta respondeu ou fonte
-- configurada falhou): até quando o "não encontrado" guardado vale.
ALTER TABLE "consultas_codigo_online" ADD COLUMN "cache_valido_ate" TIMESTAMP(3);

CREATE TABLE "produto_codigos" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "produto_id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "valor" TEXT NOT NULL,
    "chave_unica" TEXT,
    "fonte" TEXT NOT NULL DEFAULT 'CADASTRO',
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "produto_codigos_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "produto_codigos_operacao_id_chave_unica_key" ON "produto_codigos"("operacao_id", "chave_unica");
CREATE UNIQUE INDEX "produto_codigos_operacao_id_produto_id_tipo_valor_key" ON "produto_codigos"("operacao_id", "produto_id", "tipo", "valor");
CREATE INDEX "produto_codigos_operacao_id_tipo_valor_idx" ON "produto_codigos"("operacao_id", "tipo", "valor");
CREATE INDEX "produto_codigos_operacao_id_produto_id_idx" ON "produto_codigos"("operacao_id", "produto_id");

ALTER TABLE "produto_codigos" ADD CONSTRAINT "produto_codigos_operacao_id_fkey"
    FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "produto_codigos" ADD CONSTRAINT "produto_codigos_produto_id_fkey"
    FOREIGN KEY ("produto_id") REFERENCES "produtos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill a partir dos campos atuais. EAN repetido em dois produtos da mesma
-- operação (possível hoje): os dois entram e a busca continua listando os dois;
-- só o mais antigo recebe a chave única, para a constraint não barrar a migration.
INSERT INTO "produto_codigos" ("id", "operacao_id", "produto_id", "tipo", "valor", "chave_unica", "fonte")
SELECT gen_random_uuid()::text, operacao_id, id, 'EAN', codigo_barras,
       CASE WHEN row_number() OVER (PARTITION BY operacao_id, codigo_barras ORDER BY criado_em, id) = 1
            THEN 'EAN:' || codigo_barras END,
       'BACKFILL'
FROM "produtos"
WHERE codigo_barras ~ '^[0-9]{8,14}$'
ON CONFLICT DO NOTHING;

-- Código de barras antigo fora do padrão numérico (ex.: CODE-128 digitado à mão):
-- vira código interno, sem chave única, para continuar achável sem travar nada.
INSERT INTO "produto_codigos" ("id", "operacao_id", "produto_id", "tipo", "valor", "chave_unica", "fonte")
SELECT gen_random_uuid()::text, operacao_id, id, 'INTERNO', upper(btrim(codigo_barras)), NULL, 'BACKFILL'
FROM "produtos"
WHERE codigo_barras IS NOT NULL AND btrim(codigo_barras) <> '' AND codigo_barras !~ '^[0-9]{8,14}$'
ON CONFLICT DO NOTHING;

-- Código da revista se repete entre marcas: sem chave única.
INSERT INTO "produto_codigos" ("id", "operacao_id", "produto_id", "tipo", "valor", "chave_unica", "fonte")
SELECT gen_random_uuid()::text, operacao_id, id, 'REVISTA', codigo_revista, NULL, 'BACKFILL'
FROM "produtos"
WHERE codigo_revista ~ '^[0-9]{3,7}$'
ON CONFLICT DO NOTHING;
