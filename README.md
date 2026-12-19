# ConsultoraSync

[![CI](https://github.com/MariaEduardaCos/Gestor-Vendas/actions/workflows/ci.yml/badge.svg)](https://github.com/MariaEduardaCos/Gestor-Vendas/actions/workflows/ci.yml)

**PWA full-stack para revendedoras multimarcas de cosméticos organizarem o ciclo completo da revenda:** encomendas das clientes, compra às marcas, conferência da caixa, estoque reservado e de pronta-entrega, entrega, contas, pagamentos, cobrança e boletos.

O ConsultoraSync é um projeto de Engenharia de Software em desenvolvimento, pensado para uma rotina real em que pedidos, preços e contas costumam ficar espalhados entre mensagens, revistas, anotações e memória.

## O problema

Uma revendedora autônoma que trabalha com marcas como Natura, Eudora e O Boticário precisa responder perguntas simples sem perder tempo:

- O que cada cliente encomendou e o que já chegou?
- Quais produtos estão reservados e quais podem ser vendidos como pronta-entrega?
- Quanto cada cliente deve, separado por compra?
- Quais boletos das marcas estão vencendo?
- O que precisa ser cobrado hoje?

Ferramentas genéricas de estoque ou finanças normalmente tratam apenas uma parte desse fluxo. O ConsultoraSync conecta essas etapas em uma única operação.

## Funcionalidades atuais

- Cadastro de clientes, marcas, catálogos e produtos.
- Encomendas vinculadas à compra feita à marca.
- Conferência dos itens recebidos antes da entrada no estoque.
- Separação entre produtos reservados para clientes e pronta-entrega.
- Controle de estoque, lotes e validade.
- Registro de vendas, entregas e cancelamentos.
- Contas separadas por compra, com pagamentos parciais e estornos.
- Boletos das marcas, vencimentos e fila de cobrança.
- Leitura de código de barras pela câmera.
- Celular pareado como leitor auxiliar do computador.
- Consulta online opcional de informações de produto pelo código de barras.
- Exportação de dados em planilhas.
- Interface responsiva e instalável como PWA, para uso no celular e no computador.

## Arquitetura

O repositório é um monorepo TypeScript com três pacotes:

```text
packages/
├── core/    Regras de domínio e cálculos compartilhados
├── server/  API Fastify, autenticação, Prisma e PostgreSQL
└── web/     Interface React/PWA e testes E2E com Playwright
```

```mermaid
flowchart LR
    U[Revendedora] --> W[React + PWA]
    C[Celular como leitor] --> W
    W --> A[API Fastify]
    A --> D[Regras de domínio]
    A --> P[(PostgreSQL via Prisma)]
```

As regras financeiras e operacionais ficam concentradas no pacote `core`, separadas da interface e da persistência. Isso permite testar cenários como boletos, cobrança, validade, estoque e pagamentos sem depender da tela.

## Tecnologias

- **Linguagem:** TypeScript
- **Frontend:** React, Vite, Tailwind CSS e PWA
- **Backend:** Node.js e Fastify
- **Banco de dados:** PostgreSQL e Prisma
- **Testes:** Vitest e Playwright
- **CI/CD:** GitHub Actions e configuração de deploy para Render

## Qualidade e testes

O projeto possui testes unitários e de integração para regras de domínio e API, além de testes de navegador para fluxos com câmera e pareamento do celular.

A CI executa em pushes para `main` e pull requests:

1. Instalação das dependências.
2. Build dos pacotes.
3. Testes do `core` e do servidor com PostgreSQL.
4. Testes E2E com Playwright e Chromium.

## Como executar localmente

### Pré-requisitos

- Node.js 22 ou superior
- npm
- PostgreSQL

### Instalação

```bash
git clone https://github.com/MariaEduardaCos/Gestor-Vendas.git
cd Gestor-Vendas
npm ci
cp packages/server/.env.example packages/server/.env
```

Ajuste `DATABASE_URL` em `packages/server/.env`. Em Linux, o projeto também oferece um PostgreSQL local na porta 5433:

```bash
npm run db:local
```

Depois, gere o cliente Prisma, crie/atualize as tabelas e inicie a API e a interface:

```bash
npm run prisma:generate -w @consultorasync/server
cd packages/server
npx prisma db push
cd ../..
npm run dev
```

### Testes

```bash
npm test
npm run test:e2e
```

Os testes do servidor exigem um PostgreSQL de testes configurado conforme a CI e os arquivos de ambiente do projeto.

## Deploy

O arquivo [`render.yaml`](render.yaml) descreve um serviço web no Render que serve API e interface no mesmo endereço, usando PostgreSQL externo. O passo a passo está em [`docs/DEPLOY.md`](docs/DEPLOY.md).

Segredos como `DATABASE_URL` e `SESSION_SECRET` devem ficar apenas no ambiente de hospedagem ou em arquivos `.env` locais ignorados pelo Git.

## Estado do projeto

O ConsultoraSync está em desenvolvimento ativo como projeto de Engenharia de Software e possível trabalho final de curso. O fluxo principal já está implementado e testado; as próximas evoluções incluem validar o produto com mais revendedoras e aprofundar a visão financeira que cruza boletos das marcas com recebimentos previstos das clientes.

## Documentação do produto

- [Briefing de produto](_bmad-output/planning-artifacts/briefs/brief-consultorasync-2026-11-09/brief.md)
- [Regras, pendências e evolução](_bmad-output/planning-artifacts/briefs/brief-consultorasync-2026-11-09/addendum.md)
- [Especificação do primeiro teste](_bmad-output/planning-artifacts/prds/prd-consultorasync-2026-11-09/primeiro-teste.md)
- [Decisões e fórmulas](_bmad-output/planning-artifacts/prds/prd-consultorasync-2026-11-09/decisoes.md)
- [Deploy](docs/DEPLOY.md)

---

## English summary

**ConsultoraSync** is a full-stack TypeScript PWA for multi-brand cosmetics resellers. It connects customer orders, supplier purchases, box checking, reserved and ready-to-sell inventory, deliveries, customer accounts, partial payments, collections, and supplier bills in one workflow. The monorepo uses React, Fastify, Prisma, and PostgreSQL, with domain/API tests in Vitest, browser tests in Playwright, and CI on GitHub Actions.
