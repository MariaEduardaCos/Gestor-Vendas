-- Origem da foto do produto (#29): distingue upload da revendedora da foto do
-- catálogo/online, para atualizar catálogo nunca apagar foto enviada e para
-- remover o upload restaurando a foto anterior. Colunas anuláveis: produtos
-- existentes seguem válidos sem preenchimento.
ALTER TABLE "produtos" ADD COLUMN "imagem_origem" TEXT;
ALTER TABLE "produtos" ADD COLUMN "imagem_anterior_url" TEXT;
