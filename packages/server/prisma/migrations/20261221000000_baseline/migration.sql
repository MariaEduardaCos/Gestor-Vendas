-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "operacoes" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operacoes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operadores" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "pin_hash" TEXT,
    "usuario" TEXT,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "sessao_versao" INTEGER NOT NULL DEFAULT 0,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operadores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "registros_auditoria" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "operador_id" TEXT NOT NULL,
    "operador_nome" TEXT NOT NULL,
    "acao" TEXT NOT NULL,
    "detalhes" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registros_auditoria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recursos_exemplo" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "descricao" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recursos_exemplo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clientes" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "telefone" TEXT,
    "endereco" TEXT,
    "saldo_credito_centavos" INTEGER NOT NULL DEFAULT 0,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "clientes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contas" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "cliente_id" TEXT NOT NULL,
    "encomenda_id" TEXT,
    "valor_total" INTEGER NOT NULL DEFAULT 0,
    "total_pago" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ABERTA',
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "encomendas" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "cliente_id" TEXT NOT NULL,
    "descricao" TEXT,
    "status" TEXT NOT NULL DEFAULT 'AGUARDANDO_FABRICA',
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "encomendas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "itens_conta" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "conta_id" TEXT NOT NULL,
    "encomenda_id" TEXT,
    "produto_id" TEXT NOT NULL,
    "quantidade" INTEGER NOT NULL,
    "preco_unitario_centavos" INTEGER NOT NULL,
    "custo_unitario_centavos" INTEGER,
    "origem_custo" TEXT NOT NULL DEFAULT 'DESCONHECIDO',
    "status_entrega" TEXT NOT NULL DEFAULT 'AGUARDANDO_FABRICA',
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "itens_conta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marcas" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "percentual_padrao" DOUBLE PRECISION,
    "catalogo_ciclo" TEXT,
    "catalogo_atualizado_em" TIMESTAMP(3),
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "marcas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "produtos" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "marca_id" TEXT,
    "nome" TEXT NOT NULL,
    "variante" TEXT,
    "codigo_barras" TEXT,
    "codigo_revista" TEXT,
    "imagem_url" TEXT,
    "preco_venda_centavos" INTEGER NOT NULL,
    "custo_centavos" INTEGER,
    "proveniencia_custo" TEXT NOT NULL DEFAULT 'DESCONHECIDO',
    "ciclo_catalogo" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "produtos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "itens_estoque" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "produto_id" TEXT NOT NULL,
    "presentes" INTEGER NOT NULL DEFAULT 0,
    "reservados" INTEGER NOT NULL DEFAULT 0,
    "pronta_entrega" INTEGER NOT NULL DEFAULT 0,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "itens_estoque_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lotes_estoque" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "produto_id" TEXT NOT NULL,
    "quantidade" INTEGER NOT NULL,
    "custo_unitario_centavos" INTEGER,
    "validade" TEXT,
    "entrada_em" TEXT NOT NULL,
    "origem" TEXT NOT NULL DEFAULT 'ENTRADA_MANUAL',
    "visto_em" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "lotes_estoque_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "movimentacoes_estoque" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "produto_id" TEXT NOT NULL,
    "estoque_item_id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "quantidade" INTEGER NOT NULL,
    "presentes_anterior" INTEGER NOT NULL,
    "presentes_posterior" INTEGER NOT NULL,
    "reservados_anterior" INTEGER NOT NULL,
    "reservados_posterior" INTEGER NOT NULL,
    "pronta_entrega_anterior" INTEGER NOT NULL,
    "pronta_entrega_posterior" INTEGER NOT NULL,
    "compra_id" TEXT,
    "operador_id" TEXT NOT NULL,
    "operador_nome" TEXT NOT NULL,
    "detalhes" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "movimentacoes_estoque_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compras_marca" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "marca_id" TEXT NOT NULL,
    "numero_pedido" TEXT,
    "observacoes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PEDIDO_REGISTRADO',
    "pagamento_marca" TEXT NOT NULL DEFAULT 'BOLETO',
    "data_pedido" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compras_marca_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "itens_compra_marca" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "compra_id" TEXT NOT NULL,
    "produto_id" TEXT NOT NULL,
    "destinacao" TEXT NOT NULL,
    "quantidade" INTEGER NOT NULL,
    "quantidade_recebida" INTEGER NOT NULL DEFAULT 0,
    "quantidade_cancelada_falta" INTEGER NOT NULL DEFAULT 0,
    "cliente_id" TEXT,
    "encomenda_id" TEXT,
    "item_conta_id" TEXT,
    "custo_unitario_centavos" INTEGER,
    "origem_custo" TEXT NOT NULL DEFAULT 'DESCONHECIDO',
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "itens_compra_marca_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "registros_idempotencia" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "recurso" TEXT NOT NULL,
    "status_code" INTEGER NOT NULL,
    "resposta_json" TEXT NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registros_idempotencia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pagamentos_conta" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "conta_id" TEXT NOT NULL,
    "valor_pago_centavos" INTEGER NOT NULL,
    "taxa_cartao_centavos" INTEGER NOT NULL DEFAULT 0,
    "valor_liquido_centavos" INTEGER NOT NULL,
    "forma_pagamento" TEXT NOT NULL,
    "data_pagamento" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'CONFIRMADO',
    "motivo_estorno" TEXT,
    "estornado_em" TIMESTAMP(3),
    "estornado_por" TEXT,
    "operador_id" TEXT NOT NULL,
    "operador_nome" TEXT NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pagamentos_conta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "excedentes_pendentes" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "conta_id" TEXT NOT NULL,
    "cliente_id" TEXT NOT NULL,
    "valor_centavos" INTEGER NOT NULL,
    "origem" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDENTE',
    "resolvido_em" TIMESTAMP(3),
    "motivo_resolucao" TEXT,
    "operador_id" TEXT NOT NULL,
    "operador_nome" TEXT NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "excedentes_pendentes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parcelas_conta" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "conta_id" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "vencimento" TEXT NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "parcelas_conta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "produtos_referencia" (
    "id" TEXT NOT NULL,
    "marca_chave" TEXT NOT NULL,
    "marca_nome" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "variante" TEXT,
    "codigo_barras" TEXT,
    "codigo_revista" TEXT,
    "imagem_url" TEXT,
    "preco_sugerido_centavos" INTEGER NOT NULL,
    "ciclo" TEXT NOT NULL,
    "origem" TEXT NOT NULL DEFAULT 'COMUNIDADE',
    "posicao" INTEGER,
    "contribuicoes" INTEGER NOT NULL DEFAULT 1,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "produtos_referencia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consultas_codigo_online" (
    "codigo_barras" TEXT NOT NULL,
    "encontrado" BOOLEAN NOT NULL,
    "nome" TEXT,
    "marca_nome" TEXT,
    "preco_medio_centavos" INTEGER,
    "imagem_url" TEXT,
    "fonte" TEXT,
    "consultado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consultas_codigo_online_pkey" PRIMARY KEY ("codigo_barras")
);

-- CreateTable
CREATE TABLE "contatos_cobranca" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "cliente_id" TEXT NOT NULL,
    "canal" TEXT NOT NULL,
    "motivo" TEXT NOT NULL,
    "valor_centavos" INTEGER NOT NULL DEFAULT 0,
    "operador_id" TEXT NOT NULL,
    "operador_nome" TEXT NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contatos_cobranca_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "boletos" (
    "id" TEXT NOT NULL,
    "operacao_id" TEXT NOT NULL,
    "marca_id" TEXT,
    "compra_id" TEXT,
    "descricao" TEXT NOT NULL,
    "valor_centavos" INTEGER NOT NULL,
    "vencimento" TIMESTAMP(3) NOT NULL,
    "linha_digitavel" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ABERTO',
    "pago_em" TIMESTAMP(3),
    "valor_pago_centavos" INTEGER,
    "encargos_centavos" INTEGER NOT NULL DEFAULT 0,
    "desconto_centavos" INTEGER NOT NULL DEFAULT 0,
    "motivo_diferenca" TEXT,
    "motivo_status" TEXT,
    "substitui_id" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "boletos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "operadores_usuario_key" ON "operadores"("usuario");

-- CreateIndex
CREATE INDEX "operadores_operacao_id_idx" ON "operadores"("operacao_id");

-- CreateIndex
CREATE INDEX "registros_auditoria_operacao_id_idx" ON "registros_auditoria"("operacao_id");

-- CreateIndex
CREATE INDEX "registros_auditoria_operador_id_idx" ON "registros_auditoria"("operador_id");

-- CreateIndex
CREATE INDEX "recursos_exemplo_operacao_id_idx" ON "recursos_exemplo"("operacao_id");

-- CreateIndex
CREATE INDEX "clientes_operacao_id_idx" ON "clientes"("operacao_id");

-- CreateIndex
CREATE INDEX "clientes_operacao_id_nome_idx" ON "clientes"("operacao_id", "nome");

-- CreateIndex
CREATE INDEX "clientes_operacao_id_telefone_idx" ON "clientes"("operacao_id", "telefone");

-- CreateIndex
CREATE INDEX "contas_operacao_id_idx" ON "contas"("operacao_id");

-- CreateIndex
CREATE INDEX "contas_cliente_id_idx" ON "contas"("cliente_id");

-- CreateIndex
CREATE INDEX "contas_encomenda_id_idx" ON "contas"("encomenda_id");

-- CreateIndex
CREATE INDEX "encomendas_operacao_id_idx" ON "encomendas"("operacao_id");

-- CreateIndex
CREATE INDEX "encomendas_cliente_id_idx" ON "encomendas"("cliente_id");

-- CreateIndex
CREATE INDEX "itens_conta_operacao_id_idx" ON "itens_conta"("operacao_id");

-- CreateIndex
CREATE INDEX "itens_conta_conta_id_idx" ON "itens_conta"("conta_id");

-- CreateIndex
CREATE INDEX "itens_conta_encomenda_id_idx" ON "itens_conta"("encomenda_id");

-- CreateIndex
CREATE INDEX "itens_conta_produto_id_idx" ON "itens_conta"("produto_id");

-- CreateIndex
CREATE INDEX "marcas_operacao_id_idx" ON "marcas"("operacao_id");

-- CreateIndex
CREATE INDEX "marcas_operacao_id_nome_idx" ON "marcas"("operacao_id", "nome");

-- CreateIndex
CREATE INDEX "produtos_operacao_id_idx" ON "produtos"("operacao_id");

-- CreateIndex
CREATE INDEX "produtos_operacao_id_codigo_barras_idx" ON "produtos"("operacao_id", "codigo_barras");

-- CreateIndex
CREATE INDEX "produtos_operacao_id_codigo_revista_idx" ON "produtos"("operacao_id", "codigo_revista");

-- CreateIndex
CREATE INDEX "produtos_operacao_id_nome_idx" ON "produtos"("operacao_id", "nome");

-- CreateIndex
CREATE INDEX "produtos_marca_id_idx" ON "produtos"("marca_id");

-- CreateIndex
CREATE INDEX "itens_estoque_operacao_id_idx" ON "itens_estoque"("operacao_id");

-- CreateIndex
CREATE INDEX "itens_estoque_operacao_id_produto_id_idx" ON "itens_estoque"("operacao_id", "produto_id");

-- CreateIndex
CREATE INDEX "itens_estoque_produto_id_idx" ON "itens_estoque"("produto_id");

-- CreateIndex
CREATE UNIQUE INDEX "itens_estoque_operacao_id_produto_id_key" ON "itens_estoque"("operacao_id", "produto_id");

-- CreateIndex
CREATE INDEX "lotes_estoque_operacao_id_idx" ON "lotes_estoque"("operacao_id");

-- CreateIndex
CREATE INDEX "lotes_estoque_operacao_id_produto_id_idx" ON "lotes_estoque"("operacao_id", "produto_id");

-- CreateIndex
CREATE INDEX "lotes_estoque_operacao_id_validade_idx" ON "lotes_estoque"("operacao_id", "validade");

-- CreateIndex
CREATE INDEX "movimentacoes_estoque_operacao_id_idx" ON "movimentacoes_estoque"("operacao_id");

-- CreateIndex
CREATE INDEX "movimentacoes_estoque_operacao_id_produto_id_idx" ON "movimentacoes_estoque"("operacao_id", "produto_id");

-- CreateIndex
CREATE INDEX "movimentacoes_estoque_estoque_item_id_idx" ON "movimentacoes_estoque"("estoque_item_id");

-- CreateIndex
CREATE INDEX "compras_marca_operacao_id_idx" ON "compras_marca"("operacao_id");

-- CreateIndex
CREATE INDEX "compras_marca_marca_id_idx" ON "compras_marca"("marca_id");

-- CreateIndex
CREATE INDEX "compras_marca_operacao_id_status_idx" ON "compras_marca"("operacao_id", "status");

-- CreateIndex
CREATE INDEX "itens_compra_marca_operacao_id_idx" ON "itens_compra_marca"("operacao_id");

-- CreateIndex
CREATE INDEX "itens_compra_marca_compra_id_idx" ON "itens_compra_marca"("compra_id");

-- CreateIndex
CREATE INDEX "itens_compra_marca_produto_id_idx" ON "itens_compra_marca"("produto_id");

-- CreateIndex
CREATE INDEX "itens_compra_marca_cliente_id_idx" ON "itens_compra_marca"("cliente_id");

-- CreateIndex
CREATE INDEX "itens_compra_marca_encomenda_id_idx" ON "itens_compra_marca"("encomenda_id");

-- CreateIndex
CREATE INDEX "registros_idempotencia_operacao_id_idx" ON "registros_idempotencia"("operacao_id");

-- CreateIndex
CREATE INDEX "registros_idempotencia_operacao_id_chave_idx" ON "registros_idempotencia"("operacao_id", "chave");

-- CreateIndex
CREATE UNIQUE INDEX "registros_idempotencia_operacao_id_chave_key" ON "registros_idempotencia"("operacao_id", "chave");

-- CreateIndex
CREATE INDEX "pagamentos_conta_operacao_id_idx" ON "pagamentos_conta"("operacao_id");

-- CreateIndex
CREATE INDEX "pagamentos_conta_conta_id_idx" ON "pagamentos_conta"("conta_id");

-- CreateIndex
CREATE INDEX "pagamentos_conta_operacao_id_conta_id_idx" ON "pagamentos_conta"("operacao_id", "conta_id");

-- CreateIndex
CREATE INDEX "excedentes_pendentes_operacao_id_idx" ON "excedentes_pendentes"("operacao_id");

-- CreateIndex
CREATE INDEX "excedentes_pendentes_cliente_id_idx" ON "excedentes_pendentes"("cliente_id");

-- CreateIndex
CREATE INDEX "excedentes_pendentes_conta_id_idx" ON "excedentes_pendentes"("conta_id");

-- CreateIndex
CREATE INDEX "excedentes_pendentes_operacao_id_status_idx" ON "excedentes_pendentes"("operacao_id", "status");

-- CreateIndex
CREATE INDEX "parcelas_conta_operacao_id_vencimento_idx" ON "parcelas_conta"("operacao_id", "vencimento");

-- CreateIndex
CREATE UNIQUE INDEX "parcelas_conta_conta_id_numero_key" ON "parcelas_conta"("conta_id", "numero");

-- CreateIndex
CREATE INDEX "produtos_referencia_codigo_barras_idx" ON "produtos_referencia"("codigo_barras");

-- CreateIndex
CREATE INDEX "produtos_referencia_marca_chave_codigo_revista_idx" ON "produtos_referencia"("marca_chave", "codigo_revista");

-- CreateIndex
CREATE INDEX "produtos_referencia_marca_chave_origem_posicao_idx" ON "produtos_referencia"("marca_chave", "origem", "posicao");

-- CreateIndex
CREATE UNIQUE INDEX "produtos_referencia_marca_chave_chave_key" ON "produtos_referencia"("marca_chave", "chave");

-- CreateIndex
CREATE INDEX "contatos_cobranca_operacao_id_criado_em_idx" ON "contatos_cobranca"("operacao_id", "criado_em");

-- CreateIndex
CREATE INDEX "contatos_cobranca_cliente_id_idx" ON "contatos_cobranca"("cliente_id");

-- CreateIndex
CREATE INDEX "boletos_operacao_id_idx" ON "boletos"("operacao_id");

-- CreateIndex
CREATE INDEX "boletos_operacao_id_status_vencimento_idx" ON "boletos"("operacao_id", "status", "vencimento");

-- CreateIndex
CREATE INDEX "boletos_operacao_id_linha_digitavel_idx" ON "boletos"("operacao_id", "linha_digitavel");

-- AddForeignKey
ALTER TABLE "operadores" ADD CONSTRAINT "operadores_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registros_auditoria" ADD CONSTRAINT "registros_auditoria_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registros_auditoria" ADD CONSTRAINT "registros_auditoria_operador_id_fkey" FOREIGN KEY ("operador_id") REFERENCES "operadores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recursos_exemplo" ADD CONSTRAINT "recursos_exemplo_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clientes" ADD CONSTRAINT "clientes_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contas" ADD CONSTRAINT "contas_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contas" ADD CONSTRAINT "contas_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contas" ADD CONSTRAINT "contas_encomenda_id_fkey" FOREIGN KEY ("encomenda_id") REFERENCES "encomendas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encomendas" ADD CONSTRAINT "encomendas_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encomendas" ADD CONSTRAINT "encomendas_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "itens_conta" ADD CONSTRAINT "itens_conta_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "itens_conta" ADD CONSTRAINT "itens_conta_conta_id_fkey" FOREIGN KEY ("conta_id") REFERENCES "contas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "itens_conta" ADD CONSTRAINT "itens_conta_encomenda_id_fkey" FOREIGN KEY ("encomenda_id") REFERENCES "encomendas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "itens_conta" ADD CONSTRAINT "itens_conta_produto_id_fkey" FOREIGN KEY ("produto_id") REFERENCES "produtos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marcas" ADD CONSTRAINT "marcas_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "produtos" ADD CONSTRAINT "produtos_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "produtos" ADD CONSTRAINT "produtos_marca_id_fkey" FOREIGN KEY ("marca_id") REFERENCES "marcas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "itens_estoque" ADD CONSTRAINT "itens_estoque_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "itens_estoque" ADD CONSTRAINT "itens_estoque_produto_id_fkey" FOREIGN KEY ("produto_id") REFERENCES "produtos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lotes_estoque" ADD CONSTRAINT "lotes_estoque_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lotes_estoque" ADD CONSTRAINT "lotes_estoque_produto_id_fkey" FOREIGN KEY ("produto_id") REFERENCES "produtos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movimentacoes_estoque" ADD CONSTRAINT "movimentacoes_estoque_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movimentacoes_estoque" ADD CONSTRAINT "movimentacoes_estoque_produto_id_fkey" FOREIGN KEY ("produto_id") REFERENCES "produtos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movimentacoes_estoque" ADD CONSTRAINT "movimentacoes_estoque_estoque_item_id_fkey" FOREIGN KEY ("estoque_item_id") REFERENCES "itens_estoque"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compras_marca" ADD CONSTRAINT "compras_marca_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compras_marca" ADD CONSTRAINT "compras_marca_marca_id_fkey" FOREIGN KEY ("marca_id") REFERENCES "marcas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "itens_compra_marca" ADD CONSTRAINT "itens_compra_marca_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "itens_compra_marca" ADD CONSTRAINT "itens_compra_marca_compra_id_fkey" FOREIGN KEY ("compra_id") REFERENCES "compras_marca"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "itens_compra_marca" ADD CONSTRAINT "itens_compra_marca_produto_id_fkey" FOREIGN KEY ("produto_id") REFERENCES "produtos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "itens_compra_marca" ADD CONSTRAINT "itens_compra_marca_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "itens_compra_marca" ADD CONSTRAINT "itens_compra_marca_encomenda_id_fkey" FOREIGN KEY ("encomenda_id") REFERENCES "encomendas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registros_idempotencia" ADD CONSTRAINT "registros_idempotencia_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagamentos_conta" ADD CONSTRAINT "pagamentos_conta_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagamentos_conta" ADD CONSTRAINT "pagamentos_conta_conta_id_fkey" FOREIGN KEY ("conta_id") REFERENCES "contas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "excedentes_pendentes" ADD CONSTRAINT "excedentes_pendentes_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "excedentes_pendentes" ADD CONSTRAINT "excedentes_pendentes_conta_id_fkey" FOREIGN KEY ("conta_id") REFERENCES "contas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "excedentes_pendentes" ADD CONSTRAINT "excedentes_pendentes_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parcelas_conta" ADD CONSTRAINT "parcelas_conta_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parcelas_conta" ADD CONSTRAINT "parcelas_conta_conta_id_fkey" FOREIGN KEY ("conta_id") REFERENCES "contas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contatos_cobranca" ADD CONSTRAINT "contatos_cobranca_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contatos_cobranca" ADD CONSTRAINT "contatos_cobranca_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boletos" ADD CONSTRAINT "boletos_operacao_id_fkey" FOREIGN KEY ("operacao_id") REFERENCES "operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boletos" ADD CONSTRAINT "boletos_marca_id_fkey" FOREIGN KEY ("marca_id") REFERENCES "marcas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boletos" ADD CONSTRAINT "boletos_compra_id_fkey" FOREIGN KEY ("compra_id") REFERENCES "compras_marca"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boletos" ADD CONSTRAINT "boletos_substitui_id_fkey" FOREIGN KEY ("substitui_id") REFERENCES "boletos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

