-- Modelos de mensagem de WhatsApp por operação (padrões semeados na
-- primeira leitura; chave nula = modelo criado pela revendedora).
-- CreateTable
CREATE TABLE "modelos_mensagem" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "chave" TEXT,
    "categoria" TEXT NOT NULL DEFAULT 'GERAL',
    "titulo" TEXT NOT NULL,
    "quando" TEXT,
    "texto" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "modelos_mensagem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "modelos_mensagem_operacao_id_chave_key" ON "modelos_mensagem"("operacao_id", "chave");

-- CreateIndex
CREATE INDEX "modelos_mensagem_operacao_id_ordem_idx" ON "modelos_mensagem"("operacao_id", "ordem");

-- AddForeignKey
ALTER TABLE "modelos_mensagem" ADD CONSTRAINT "modelos_mensagem_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
