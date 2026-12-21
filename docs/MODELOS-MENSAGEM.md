# Modelos de mensagem de WhatsApp

Textos prontos para a revendedora falar com as clientes sem digitar tudo de
novo a cada vez. **Nada é enviado automaticamente**: o sistema monta o texto,
ela confere (e pode ajustar) e toca em "Abrir no WhatsApp", que abre a
conversa com a mensagem pronta para ela confirmar o envio lá. Sem telefone
cadastrado, o caminho é "Copiar texto" e colar na conversa.

## Onde usar

- **Cobranças de hoje** (tela Hoje) e **Contas a receber**: botão Cobrar,
  com o modelo de conta vencida ou de lembrete já sugerido. Na fila do dia,
  abrir o WhatsApp registra o contato, como antes.
- **Cobertura** (Financeiro): cobrar cliente vencida com o mesmo modelo.
- **Encomendas**: "Avisar que chegou" quando está pronta; confirmação de
  encomenda enquanto aguarda a marca.
- **Vendas e entregas**: avisar que o item separado chegou.
- **Ficha da cliente**: mensagem geral (com saldo e itens das encomendas) e,
  depois de registrar um pagamento, "Agradecer no WhatsApp" com o valor
  recebido e o saldo que ficou. É um agradecimento com resumo, não um recibo.

Gerenciamento em **Gestão → Modelos de mensagem** (também em Configurações):
criar, editar, excluir os próprios, restaurar o padrão e ver a prévia com
dados de exemplo.

## Modelos padrão

Nascem prontos para cada operação, sem ela digitar: cobrança educada de
conta vencida, lembrete de vencimento próximo, encomenda pronta para
entrega, confirmação de encomenda, agradecimento pelo pagamento e
divulgação de pronta-entrega. Editar um padrão salva a versão dela;
"Restaurar padrão" volta ao texto do sistema. Padrão não se exclui.

A divulgação é **manual, cliente a cliente** — não há disparo em massa,
lista de transmissão nem automação de envio, de propósito (respeito aos
termos do WhatsApp e ao relacionamento em cidade pequena).

## Variáveis

Conjunto pequeno e fechado; a tela de edição tem botões para inserir:

| Variável | O que entra | Exemplo |
| --- | --- | --- |
| `{{cliente}}` | Primeiro nome da cliente | Ana |
| `{{valor}}` | Valor da vez (vencido, total ou pagamento, conforme a tela) | R$ 64,95 |
| `{{vencimento}}` | Data combinada | 22/12/2026 |
| `{{itens}}` | Produtos, um por linha quando são vários | • 2× Hidratante |
| `{{saldo}}` | Saldo em aberto da conta | R$ 30,00 |
| `{{revendedora}}` | Nome da revenda | Beleza da Sônia |

Regra de segurança do texto final: **variável vazia ou desconhecida nunca
aparece para a cliente**. A frase inteira que contém a variável é retirada
(conta sem vencimento: some "O vencimento era em {{vencimento}}."), exceto
`{{cliente}}` na saudação, que some sozinho ("Oi, {{cliente}}!" → "Oi!").
Por isso a dica na tela de edição: cada informação na própria frase. O
seletor avisa o que faltou antes de abrir a conversa, e variável com erro
de digitação é recusada ao salvar.

A sintaxe antiga de uma chave (`{valor}`) e os apelidos `{nome}`,
`{primeiro_nome}`, `{data}` e `{produto}` continuam aceitos.

## Dados e isolamento

Tabela `modelos_mensagem` por operação (migration
`20261221153000_modelos_mensagem`): padrões semeados na primeira leitura
com `chave` estável, modelos próprios com `chave` nula. Tudo passa pelo
isolamento multi-tenant: modelo de outra operação não lista e responde
404. A cópia completa (JSON) inclui os modelos. Na mensagem só entra o
necessário: primeiro nome, valor/saldo da conta, vencimento e produtos —
nunca custo, ganho, endereço ou dados de outras clientes.
