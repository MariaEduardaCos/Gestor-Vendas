# ADR 0002 — Fonte da busca de imagem do produto na web (#30)

Data: 28/12/2026 · Status: aceita, aguardando chave de produção

## Contexto
Produto fora do catálogo e sem código de barras conhecido fica sem foto.
A revendedora pediu busca de imagem pelo nome, além do upload próprio (#29).
Foto errada é pior que placeholder: nada é aplicado sem confirmação humana.

## Decisão
Usar API oficial de busca de imagens atrás de abstração (`BuscadorImagemWeb`),
com adaptador **Brave Search API** (endpoint de imagens, chave em
`BRAVE_SEARCH_API_KEY`, só no servidor). Sem chave configurada, a busca
responde indisponível com mensagem honesta e o placeholder permanece.

- Custo: plano gratuito da Brave tem cota mensal limitada; acima disso é
  pago por mil buscas. Cache por produto (nome+marca) no servidor evita
  gastar cota repetindo a mesma busca.
- Só nome e marca do produto saem do servidor; nenhum dado da revendedora
  ou das clientes.
- Candidatas são exibidas para confirmação; a foto confirmada é validada
  (https, content-type de imagem, tamanho) antes de gravar em `imagem_url`.
- Cópia da foto confirmada para o storage próprio depende do PR do upload
  (#29, ADR 0001); até lá guarda-se a URL da origem validada, com o risco
  conhecido de a origem sair do ar (fallback de iniciais cobre a tela).

## Alternativas descartadas
- Scraping de buscador (Google/Bing Images): viola termos, quebra sem aviso.
- Google Custom Search: exige conta/projeto e cota paga, mais atrito que a Brave.
- Aplicar a primeira imagem automaticamente: risco alto de foto de outro produto.
