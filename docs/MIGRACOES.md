# Migrations do banco (Prisma)

Desde 21/12/2026 o ConsultoraSync usa migrations formais do Prisma
(`packages/server/prisma/migrations/`), em vez de `prisma db push` no start.
A migration `20261221000000_baseline` representa todo o schema atual
(inclui `lotes_estoque` e a coluna `operadores.sessao_versao`).

## Banco novo (sem tabelas)

```bash
cd packages/server
npx prisma migrate deploy
```

## Banco que já existe (produção/local com dados, criado via db push)

Faça **uma única vez**, antes do primeiro deploy com migrations:

```bash
cd packages/server
# 1. Garante que o banco está igual ao schema atual (cria o que faltar,
#    ex.: tabela lotes_estoque e coluna sessao_versao), sem apagar dados:
npx prisma db push
# 2. Marca a baseline como já aplicada (não roda o SQL dela de novo):
npx prisma migrate resolve --applied 20261221000000_baseline
# 3. Daí em diante, só:
npx prisma migrate deploy
```

Sem o passo 2, o `migrate deploy` tentaria criar tabelas que já existem e
falharia na largada — por isso ele é obrigatório na primeira vez.

## Mudança nova no schema

```bash
cd packages/server
npx prisma migrate dev --name descricao_curta   # cria a migration e aplica no banco local
# commitar a pasta gerada em prisma/migrations junto com o schema.prisma
```

Não usar mais `db push` para mudanças de schema (ele continua útil só no
passo 1 acima e em experimentos descartáveis).
