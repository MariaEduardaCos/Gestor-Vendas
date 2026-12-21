# Publicar o ConsultoraSync (Render + Supabase, grátis)

O sistema vira um único endereço (ex.: `https://consultorasync.onrender.com`) que abre no computador e no celular.

- **Render**: roda o servidor e as telas. É grátis e "dorme" depois de 15 minutos sem uso; o primeiro acesso depois disso demora cerca de 1 minuto.
- **Supabase**: guarda o banco (PostgreSQL). É grátis; o projeto é **pausado depois de 7 dias sem nenhum acesso** e volta pelo painel do Supabase (botão "Restore").

Senhas e endereços de banco vão **só** nos painéis do Render e do Supabase, ou no arquivo `packages/server/.env.supabase` deste computador. Nunca no GitHub nem em conversas.

## 1. GitHub (uma vez)

1. Crie um repositório **privado** em https://github.com/new (ex.: `consultorasync`), sem README.
2. Copie o endereço que ele mostra (`https://github.com/SEU-USUARIO/consultorasync.git`) para enviar o código.

## 2. Supabase (uma vez)

1. Crie a conta em https://supabase.com e clique em **New project**.
2. Nome: `consultorasync`. Região: **East US (North Virginia)**, a mesma do Render (região longe deixa cada tela lenta). Crie uma senha forte para o banco e guarde num gerenciador de senhas.
3. Com o projeto pronto, clique em **Connect** (no topo). Na aba de conexão, escolha **Session pooler** (o Render não acessa o endereço "Direct connection").
4. Copie o endereço, que tem este formato, e troque `[YOUR-PASSWORD]` pela senha do passo 2:
   `postgresql://postgres.xxxxxxxx:[YOUR-PASSWORD]@aws-0-us-east-1.pooler.supabase.com:5432/postgres`
5. Neste computador, salve o endereço no arquivo `packages/server/.env.supabase` (ele não vai para o GitHub):
   ```
   DATABASE_URL="postgresql://postgres.xxxxxxxx:SENHA@aws-0-us-east-1.pooler.supabase.com:5432/postgres"
   ```

## 3. Criar as tabelas e levar os dados (uma vez, neste computador)

Na pasta `packages/server`:

```bash
set -a; . ./.env.supabase; set +a; npx prisma db push --skip-generate
```

Para levar os seus dados de teste atuais (catálogos da Natura e do Boticário, produtos, pedidos):

```bash
set -a; . ./.env.supabase; set +a; DESTINO_URL="$DATABASE_URL" python3 scripts/copiar-sqlite-para-postgres.py prisma/dev.db
```

O script só preenche tabelas vazias e grava tudo de uma vez (se falhar, nada fica pela metade).

## 4. Render (uma vez)

1. Crie a conta em https://render.com entrando com o GitHub, e autorize o acesso ao repositório.
2. Clique em **New → Blueprint** e escolha o repositório. O Render lê o arquivo `render.yaml` e já preenche tudo.
3. Ele pede o valor de **DATABASE_URL**: cole o endereço do Supabase (o mesmo do passo 2.4).
4. Clique em **Apply**. A primeira publicação leva uns 5 minutos. O `SESSION_SECRET` é gerado sozinho.
5. O endereço do sistema aparece no topo do serviço (`https://consultorasync-xxxx.onrender.com`).

## Depois disso

- Toda vez que o código for enviado ao GitHub (branch `main`), o Render publica a nova versão sozinho.
- No primeiro acesso, use **Criar conta** na tela de entrada. A conta de demonstração não existe em produção.
- O celular abre o mesmo endereço; como é HTTPS, a câmera para ler códigos de barras funciona.
- Tokens opcionais (`COSMOS_TOKEN`, `SI5_TOKEN`) são adicionados em **Environment** no painel do Render (detalhes abaixo).

## Desenvolvimento local (neste computador)

O banco local agora também é PostgreSQL, sem sudo:

```bash
npm run db:local
```

Isso sobe um PostgreSQL na porta 5433 com os dados em `packages/server/.pg-local`. Rode uma vez depois de ligar o computador. Os testes do servidor usam o schema separado `testes` nesse mesmo banco.

## Pesquisa online de código de barras (tokens opcionais, mas recomendados)

Quando ela bipa um código que não está no cadastro nem no catálogo, o servidor
pesquisa o produto em bases externas, nesta ordem: **Cosmos Bluesoft** (nome,
marca, preço médio e foto) → **SI5 Global** (nome, marca e foto) → **Open
Beauty Facts** (aberta, sem conta, mas conhece poucos produtos de venda direta
no Brasil). Sem nenhum token, só a base aberta responde — a tela avisa que a
busca está limitada, em vez de fingir que pesquisou nas bases fortes. O
resultado externo é só rascunho para o cadastro, com revisão dela; o caminho
principal continua sendo vincular o código ao produto que ela já tem ("É este
aqui?"), que não depende de token nenhum.

Para ligar as bases fortes (uma vez, ~10 minutos):

1. **Cosmos Bluesoft**: crie a conta gratuita em https://cosmos.bluesoft.com.br
   e copie o token de API do painel da conta.
2. **SI5 Global**: crie a conta gratuita em https://global.si5.com.br e copie
   o token de API.
3. No painel do Render, abra o serviço → **Environment** → **Add Environment
   Variable** e adicione `COSMOS_TOKEN` e `SI5_TOKEN` com os valores copiados.
   Nunca cole esses tokens no GitHub, em conversa ou em arquivo do repositório.
4. Salve: o Render republica o serviço sozinho (uns minutos).
5. **Teste**: no sistema, bipe/digite o código de barras de uma embalagem que
   não esteja cadastrada e toque em "Pesquisar na internet". Se vier nome/foto
   com a fonte "Cosmos Bluesoft" ou "SI5 Global", está funcionando. Se a tela
   disser que a busca está limitada, o token não entrou (confira o nome exato
   da variável e se a republicação terminou). Nos logs do Render, cada fonte
   registra `consulta-online: fonte respondeu/falhou` (sem token nem dados da
   revendedora) para diagnosticar.

Variáveis relacionadas: `OPEN_BEAUTY_FACTS=0` desliga a base aberta;
`CONSULTA_ONLINE=0` desliga a pesquisa online inteira. As cotas gratuitas são
pequenas, por isso o sistema guarda o resultado de cada código e limita as
pesquisas novas por dia e por operação.
