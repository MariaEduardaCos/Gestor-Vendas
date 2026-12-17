# Benchmark por telas: concorrente roxo × ConsultoraSync

- **Data:** 2026-12-17 · **Base:** `main` no commit `11b4e8a` (conta nova já começa com produtos das marcas escolhidas)
- **Entradas:** 19 capturas de tela do app concorrente (Android, 17/12/2026, das 16:06 às 16:13) e o PDF "Extrato do cliente" gerado por ele. O código está em `packages/`, e as análises anteriores em [01](01-recon-concorrentes.md) e [02](02-gap-e-melhorias.md).
- **Diferença para as análises 01/02:** aquelas usaram o que os concorrentes divulgam publicamente. Esta usa **o uso real do app**, do cadastro até a cobrança, e mostra os fluxos como eles acontecem de fato.

---

## Resumo executivo

1. **O concorrente vence na primeira hora de uso; nós vencemos no segundo mês.** Ele leva a revendedora do cadastro à primeira venda parcelada em cerca de 7 minutos, sem digitar nenhum produto. O nosso núcleo (encomenda → pedido à marca → conferência da caixa → conta que só cobra o que chegou) continua sem equivalente nas telas dele.
2. **Sobre o ponto que você destacou (catálogo pronto no cadastro):** desde o `11b4e8a` nós já fazemos parte disso, mas de outro jeito. Na criação da conta, **copiamos 60 produtos** de cada marca para a conta da revendedora. O concorrente **não copia nada**: ele mostra o catálogo inteiro da marca como sugestão e só cria o produto "dela" quando ela usa esse produto. O jeito dele é melhor por três motivos: cobre o catálogo inteiro, o preço acompanha a campanha sem nenhuma sincronização e não enche o estoque de produtos que ela não vende. **Recomendação nº 1: trocar a cópia por um catálogo virtual com materialização sob demanda** (seção 2).
3. **Quatro lacunas de fluxo pesam mais que o resto:** (a) pagamento com parcelas que têm forma, valor, vencimento e "já pago" próprios; (b) estoque por lote, com custo e validade, que dá o lucro estimado na venda; (c) cobrança com modelos de mensagem, chave Pix e escolha das parcelas; (d) extrato do cliente em PDF para enviar.
4. **O concorrente tem falhas visíveis** que podemos explorar na apresentação: datas quebradas em duas linhas, venda abaixo do custo sem nenhum aviso, pagamento dividido contado como "parcelas" no extrato e nenhuma noção de encomenda ou pedido à marca (seção 4).

---

## 1. Fluxo a fluxo: o que ele faz e onde estamos

Legenda de esforço: **P** = até 2 dias · **M** = até 1 semana · **G** = mais de 1 semana.

| # | Fluxo (tela do concorrente) | O que ele faz | ConsultoraSync hoje | Lacuna | Impacto | Esforço |
| --- | --- | --- | --- | --- | --- | --- |
| F1 | **Cadastro em 6 etapas** (tela 1–2) | Assistente com barra de progresso. A etapa 5 mostra cerca de 12 marcas com logo e chips "Suas marcas · N". | Formulário único em `EntrarPage.tsx`, com caixas de seleção só das marcas que têm catálogo oficial (hoje **2**: Boticário e Natura). | Faltam assistente, logos e marcas; a Eudora vem pré-marcada no código (`MARCAS_PRINCIPAIS`), mas não aparece porque não tem catálogo. | Alto (primeira impressão) | M |
| F2 | **Novo produto → Sugestões** (tela 3) | Abre já com produtos das marcas escolhidas (foto, marca, código). Também busca por nome, código ou leitura do código de barras. | 60 produtos copiados no cadastro; leitura de código com sugestão do catálogo compartilhado (`BipadorProdutos.tsx`). | Sem lista de sugestões navegável; fora dos 60, a revendedora precisa bipar ou cadastrar. | **Muito alto** | M (ver seção 2) |
| F3 | **Ficha do produto** (tela 4) | Foto grande, marca, código, preço, "Em estoque / Vendidos" e botão "Adicionar estoque". | `ProdutoModal.tsx` e estoque em 4 estados. | Vendidos por produto não aparecem na ficha. | Médio | P |
| F4 | **Adicionar estoque** (tela 5) | Quantidade, custo por unidade, **vencimento (validade)** e custo total. | Entrada por `EstoqueInicialModal` e pela conferência da caixa; custo fica no produto e no item do pedido; **sem validade**. | Sem lote (custo e validade por entrada). | Alto | M |
| F5 | **Unidades** (tela 6) | Lista as unidades com custo e validade; ações em lote (custo, validade, excluir); abas Disponíveis/Vendidas/Excluídas. | Estoque é agregado (`EstoqueItem`: presentes/reservados/pronta-entrega) + histórico de movimentações. | Lote resolve o mesmo problema sem listar unidade por unidade (ver R3). | Médio | incluído em R3 |
| F6 | **Clientes vazio** (tela 7) | "Cadastre ou **traga da agenda do celular**… lembrar dos **aniversários**." | Cadastro manual; `Cliente` não tem data de nascimento. | Sem importar contatos; sem aniversário. | Médio | P–M |
| F7 | **Ficha do cliente** (tela 8) | Cabeçalho "Saldo: Em dia"; atalhos WhatsApp/Nova venda/Receber/Lembrar; chips "Ainda não comprou", "Cliente desde dez 2026"; abas Parcelas/Compras/Dados. | `ClienteFichaModal.tsx` (1.390 linhas) já tem contas, pagamentos, crédito e WhatsApp. | Faltam os atalhos fixos no topo e os chips de perfil. | Médio | P |
| F8 | **Nova venda** (telas 9–13) | Cliente opcional, data editável, produtos com preço e quantidade editáveis; ao escolher, abas **Em estoque / Todos**; mostra o lote usado (`02/28 (1)`). | `VendaModal.tsx` vende só da pronta-entrega; o que não tem em casa vai para Encomenda (modal separado). | A separação é intencional e é **nosso diferencial**. O que falta é o atalho: em "Todos", ao escolher item sem estoque, oferecer "virar encomenda" no mesmo fluxo. | Alto | M |
| F9 | **Finalizar venda** (tela 14) | Resumo com **desconto (%)** e **"Ver estimativa de lucro"**; "Já recebi" × "Vou receber depois"; "Marcar como entregue"; observações. | Entrega separada do pagamento já existe; sem desconto na venda; lucro só agregado. | Desconto na venda e lucro estimado na hora. | Alto | P (desconto) / depende de R3 (lucro) |
| F10 | **Personalizar pagamento** (telas 15–18) | N parcelas, cada uma com **forma, valor e vencimento próprios** e caixa "**Já pago**"; pagamento dividido (Dinheiro + Pix); Fiado (sem data), Crediário, Dividir. | `ParcelaConta` guarda **só a data**; o valor é o total dividido igualmente (`core/domain/cobranca.ts`); o pagamento entra depois, na conta. | Parcelas com valor e forma próprios; entrada paga na hora da venda. | **Muito alto** (é o dia a dia) | M–G |
| F11 | **Lembrar pagamento** (tela 19) | Total a cobrar com escolha das parcelas; prévia em balão de WhatsApp; **modelos de mensagem** editáveis; Texto × **Imagem**; **Cadastrar Pix**. | Fila de cobrança do dia + botão Cobrar com mensagem pronta (`app/cobranca/acoes.tsx`). | Sem modelos, sem chave Pix na mensagem, sem versão em imagem, sem escolher parcelas. | Alto | P–M |
| F12 | **Extrato do cliente (PDF)** | Em aberto / vencido / já pago; tabelas de parcelas abertas e pagas; rodapé com nome do negócio. | Espelho do pedido com foto e código (`EspelhoPedido.tsx`); nenhum PDF de extrato. | Extrato para enviar à cliente. | Médio | P (página para impressão + `window.print`/compartilhar) |

---

## 2. Ponto destacado: catálogo pronto sem sincronização

### O que temos desde `11b4e8a`

`services/produtos-iniciais.ts` lê `ProdutoReferencia` (origem `OFICIAL`, ordenado por `posicao`) e **grava 60 linhas em `Produto`** por marca escolhida, dentro do cadastro (`POST /api/auth/cadastro`).

**Limitações dessa abordagem:**

| Problema | Consequência para a revendedora |
| --- | --- |
| Só 60 de cerca de 1.000 produtos por marca (`boticario-2026-11` ≈ 1.010, `natura-2026-11` ≈ 963) | O produto que a cliente pediu provavelmente não está lá: ela volta a cadastrar à mão. |
| A cópia congela o preço do ciclo do cadastro | Na campanha seguinte, os 60 ficam com preço antigo até ela atualizar o catálogo, que é justamente a "sincronização" que você quer evitar. |
| Os 60 aparecem como produtos dela | A lista de produtos fica poluída com itens que ela nunca vendeu, e os relatórios contam produtos que não existem no negócio dela. |
| Cadastro mais lento (transação de 60 inserções por marca) e só 2 marcas disponíveis | O primeiro contato demora, e quem revende Avon, Eudora ou O.U.i não ganha nada. |

### Como o concorrente faz (pelo que as telas mostram)

- Em "Novo produto", as **Sugestões** misturam O Boticário e Natura (as marcas escolhidas) e mostram o código da revista. A ficha abre com **0 em estoque e 0 vendidos**: o produto só passa a existir para ela quando ela adiciona estoque ou vende.
- Ou seja: **catálogo global somente leitura + materialização sob demanda**.

### Proposta (R1): catálogo virtual da marca

> **Situação (17/12/2026): implementado.** Os itens 1–5 e a regra de reconhecimento estão em `server/src/services/catalogo-virtual.ts`, `marcas-iniciais.ts`, `core` (`acharProdutoDaLinha`) e `web/src/app/catalogo/CatalogoSugestoes.tsx`. O catálogo aparece em Estoque → Novo produto, na Encomenda (aba "Catálogo das marcas") e no Pedido à marca. Os itens 6 (mais marcas e logos), 7 (limpeza das contas antigas) e o aviso de "preço da campanha mudou" do item 4 ficam para o R2.

1. **`Marca` da conta guarda só a escolha**: o cadastro cria as marcas escolhidas e **não copia produtos**.
2. **Novo endpoint `GET /api/catalogo/sugestoes?marca=&q=&pagina=`**: lê `ProdutoReferencia` (ciclo mais recente de cada marca da conta), ordenado por `posicao`, e marca com `ja_cadastrado` os que já existem em `Produto` (pela chave código de barras ou código da revista).
3. **Materialização ao usar**: quando ela adiciona estoque, vende, encomenda ou faz pedido a partir de uma referência, o servidor cria o `Produto` (o mesmo código que hoje está em `carregarProdutosIniciais`, para um item só) e segue o fluxo. Isso é idempotente: se a chave já existir, usa o produto existente.
4. **Preço vivo**: o produto materializado guarda o preço que ela praticou. A tela mostra "preço da campanha atual: R$ X" quando a referência mudou, com um toque para aplicar. Não há sincronização: o catálogo é sempre o atual.
5. **Busca e seleção usam a mesma fonte**: "Incluir produto" na venda, encomenda e pedido à marca ganham a aba **"Catálogo"** ao lado de "Em estoque" e "Todos (meus)".
6. **Mais marcas e logos**: carregar os catálogos oficiais de Eudora, Avon, O.U.i, Quem Disse Berenice e Jequiti no mesmo formato de `analise-replica/catalogos/`, e guardar `logo_url` numa tabela de marcas conhecidas. Marca sem catálogo continua selecionável; a tela avisa "sem catálogo ainda; os produtos que você cadastrar ajudam as outras revendedoras" (aproveita o catálogo compartilhado, `origem = COMUNIDADE`, que o concorrente não tem).
7. **Migração**: contas criadas com a cópia dos 60 continuam funcionando. Um script opcional pode remover os produtos copiados que nunca tiveram movimentação.

**Critério de aceite:** conta nova com Natura e O Boticário → abrir "Novo produto" → ver sugestões das duas marcas em menos de 1 s, buscar "Floratta" e achar os itens mesmo fora do top 60 → adicionar estoque → o produto passa a aparecer em Estoque. Nenhuma linha em `Produto` deve existir antes disso.

---

## 3. Onde já ganhamos (manter e mostrar na banca)

| Diferencial | Evidência no código | Nas telas do concorrente |
| --- | --- | --- |
| Encomenda por cliente → pedido à marca → conferência da caixa com destinação | `routes/encomendas.ts`, `compras.ts`, `ConferenciaCaixaModal.tsx` | Não existe: a venda é "Em estoque" ou "Todos", sem pedido à marca. |
| Conta que **só cobra o que já chegou** | projeção em `GET /api/contas/:id` | Não existe. |
| Fila de cobrança do dia (atrasadas, vence hoje, vence em breve) com histórico de contatos | `ContatoCobranca`, `FilaCobranca.tsx` | Só lembrete por cliente. |
| Boletos da marca ligados ao pedido | `Boleto`, `BoletosCartao.tsx` | Não aparece. |
| Espelho do pedido com foto e código | `EspelhoPedido.tsx` | Extrato só com valores. |
| Celular pareado ao computador como leitor | `routes/pareamento.ts` | Só leitura no próprio celular. |
| Catálogo compartilhado entre revendedoras | `ProdutoReferencia` `COMUNIDADE` | Só catálogo da casa. |
| Auditoria nominal e operador | `RegistroAuditoria` | Não aparece. |

---

## 4. Fraquezas observadas no concorrente (oportunidades)

1. **Venda abaixo do custo sem aviso.** Floratta Blue Crystal custa R$ 160,00 por unidade (tela 5) e o preço de venda é R$ 149,91 (tela 4); nada alerta sobre o prejuízo. → Nosso R3 deve exibir "margem negativa" na entrada de estoque e na venda.
2. **Pagamento dividido contado como "parcelas".** No extrato, Dinheiro R$ 92,41 + Pix R$ 92,40 da mesma venda à vista aparecem como "3 parcelas pagas", misturadas com a entrada da segunda compra. → Separar **parcela** (compromisso com data) de **pagamento** (dinheiro recebido), como já fazemos em `PagamentoConta`.
3. **Problemas visuais:** o campo de vencimento quebra a data em duas linhas ("17/12/20 / 26") e a caixa "Já pago" fica por cima do texto (telas 16–18).
4. **Fiado "sem data" fica fora da cobrança:** o texto da tela 15 diz "sem data ou forma de recebimento combinada". → Na nossa fila, fiado sem data entra como "combinar data" depois de X dias.
5. **Sugestões genéricas:** a lista põe kits de Natal no topo para todo mundo. → Nossa aba Catálogo pode ordenar primeiro pelo que **ela** mais vende e pelo que as clientes dela encomendam.
6. **Unidade por unidade não escala:** 50 sabonetes viram 50 linhas. → Lote (quantidade, custo, validade) dá o mesmo controle com uma linha por entrada.

---

## 5. Roadmap recomendado

A prioridade combina impacto na adoção, visibilidade na banca e esforço. Os itens se apoiam no que já existe e não exigem trocar a stack.

| Ordem | Item | Fluxos | Esforço | Por quê agora |
| --- | --- | --- | --- | --- |
| **R1** | Catálogo virtual + materialização sob demanda + aba Catálogo em venda, encomenda e pedido | F2, F8 | M | É o pedido central e remove a "sincronização". |
| **R2** | Cadastro em assistente (etapas, logos, mais marcas) + carga de Eudora, Avon e O.U.i | F1 | M | Primeira impressão; destrava o R1 para mais revendedoras. |
| **R3** | Estoque por lote (`EstoqueLote`: quantidade, custo, validade, origem), saída por validade mais próxima primeiro (FEFO), mantendo o invariante `Presentes = Reservados + ProntaEntrega` | F4, F5, F9 | M–G | Habilita validade, lucro real por venda e alerta de margem. |
| **R4** | Parcelas com forma, valor e vencimento próprios + "já pago" na criação + pagamento dividido na venda à vista + desconto % | F9, F10 | M–G | É o uso diário; mexe em `ParcelaConta` e `core/domain/cobranca.ts` (manter os testes atuais passando). |
| **R5** | Lembrete com modelos editáveis, chave Pix, escolha de parcelas e versão em imagem | F11 | P–M | Ganho rápido e muito visível. |
| **R6** | Extrato do cliente em PDF (página para impressão + Web Share) | F12 | P | Ganho rápido; reaproveita os dados da ficha. |
| **R7** | Cliente: aniversário, importar da agenda (Contact Picker API no Android/PWA), chips de perfil e atalhos no topo | F6, F7 | P–M | Relacionamento; base para lembrete de aniversário na tela Hoje. |
| **R8** | Ficha do produto com "vendidos" e histórico | F3 | P | Acabamento. |

**Sequência sugerida:** R1 → R2 (juntos tratam do cadastro, cerca de 2 semanas) → R5 + R6 (ganhos rápidos) → R4 → R3 → R7/R8.

---

## 6. Como medir se superamos

| Métrica | Meta | Como medir |
| --- | --- | --- |
| Tempo do cadastro até a 1ª venda registrada | ≤ 5 min (o concorrente levou cerca de 7 nas capturas) | Teste com 3–5 revendedoras, cronometrado |
| Produtos achados sem cadastro manual | ≥ 90% dos pedidos de clientes das marcas com catálogo | Registrar busca no Catálogo × "criar manualmente" |
| Vendas parceladas registradas sem ajuste posterior | ≥ 95% | Edições de parcela nas primeiras 24 h |
| Cobranças enviadas pela fila/lembrete | crescimento semana a semana | `ContatoCobranca` |

---

## 7. Riscos

- **R1, chave de produto:** o mesmo item pode vir por código de barras, código da revista ou nome. A materialização precisa usar a mesma normalização de `catalogo-oficial.ts` para não duplicar produtos.
- **R3, migração do estoque agregado:** criar um lote inicial "sem custo e sem validade" para o saldo atual de cada produto e rodar os testes de estoque, conferência e entrega antes de liberar.
- **R4, regra de parcela igual:** hoje o cancelamento de item redistribui as parcelas igualmente. Com valores próprios, é preciso definir qual parcela absorve a redução (sugestão: as em aberto de vencimento mais distante) e registrar isso numa decisão no `_bmad-output`.
- **Catálogos oficiais:** confirmar a fonte e os termos de uso de cada marca antes de carregar Avon, Eudora etc. Use só dados públicos de revista, como já está documentado em `ProdutoReferencia`.
