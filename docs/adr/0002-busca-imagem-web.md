# ADR 0002 — Fonte da busca de imagem do produto na web (#30)

Data: 28/12/2026 · Revisada em 29/12/2026 (#45) · Status: aceita, sem configuração

## Contexto
Produto fora do catálogo e sem código de barras conhecido fica sem foto.
A revendedora pediu busca de imagem pelo nome, além do upload próprio (#29).
Foto errada é pior que placeholder: nada é aplicado sem confirmação humana.

Duas decisões da Maria orientam esta ADR:

1. **Foto do catálogo tem prioridade máxima** (29/12/2026): "o usuário só
   vai colocar foto quando o produto não tiver, então podemos deixar como
   prioridade o do catálogo já pronto". A busca na web só aparece e só grava
   quando o produto **não tem foto**; com foto (do catálogo ou já
   cadastrada), a tela não oferece a busca e o servidor recusa gravar foto
   da web por cima (409 `FOTO_CATALOGO_PRIORITARIA`).
2. **Custo zero, sem cartão**: nenhuma fonte pode exigir pagamento ou
   cadastro de cartão.

## Revisão 29/12/2026 — a busca pelo nome não funcionou (#45)
Reproduzido ao vivo: Open Beauty Facts retorna `count: 0` e Openverse
anônimo retorna 429 para produtos típicos de venda direta (Botik 77147,
Tododia, Malbec, Floratta). Não era UI: cobertura + limite gratuito.
O exemplo da Maria (lojamalena.estoqueproprio.com.br) mostra foto vinda de
`s3.../revendi/products/...` — base de produtos compartilhada e fechada do
Revendi/estoqueproprio. **Não copiamos nem scrapeamos essa base** (termos de
terceiros); a foto lá já vem cadastrada na plataforma, não é busca web.

## Decisão
Consultar, em paralelo, fontes gratuitas e sem chave, atrás da abstração
`FonteImagemWeb` (`busca-imagem-web.ts`). Sem nenhuma configuração: a busca
está sempre disponível. Só nome + marca + código da revista saem do
servidor, com `User-Agent` identificando o app.

0. **Foto oficial pelo código da revista** (principal desde #45) — CDN
   público da própria marca, pelo número que a revendedora já digita:
   Natura `production.na01.natura.com/.../Produtos/NATBRA-<código>_1.jpg`
   (padrão verificado em 23037/2817) e Grupo Boticário
   `cdn.gbmedia.com.br/.../products/B<código>/Slide<N>.JPG?channel=vd`
   (CDN da Minha Loja Digital; N imprevisível — 77147=Slide12,
   81480=Slide1 — e cobertura parcial: só vira candidata a URL que
   responder imagem de verdade, com cache de 24h). As lojas oficiais
   (boticario.com.br/belezanaweb) respondem 403 a robô: não contornamos.
   Sem código da revista, o aviso orienta informá-lo ou enviar a foto.

1. **Open Beauty Facts** (principal) — busca por nome em
   `world.openbeautyfacts.org/cgi/search.pl` (`search_terms`, `json=1`,
   campos `product_name,brands,image_front_url,image_url,url`). Gratuita,
   sem chave; é a mesma base aberta já usada na consulta por código de
   barras. **Cobertura esperada: fraca para cosméticos brasileiros de venda
   direta** — quando acha, porém, é foto do produto de verdade.
2. **Openverse** (complemento) — `GET api.openverse.org/v1/images/`
   (`q`, `page_size=20`, `license_type=commercial`). Acesso anônimo, sem
   chave nem cartão; limite baixo (~20 buscas/min, 200/dia por IP).
   Imagens com licença aberta, mas genéricas com frequência — daí a
   confirmação humana obrigatória.

- Candidatas das duas fontes são juntadas, só https, deduplicadas por URL,
  com a fonte identificada em cada uma.
- Cache de 24h por nome+marca no servidor: repete a busca sem gastar o
  limite das fontes. Resultado com fonte fora do ar não entra no cache.
- Uma fonte fora do ar não derruba a outra: o resultado vem com aviso
  honesto de que pode estar incompleto. Sem resultado, aviso claro e o
  placeholder permanece.
- A foto confirmada é validada (https, content-type de imagem, tamanho)
  antes de gravar em `imagem_url`, com auditoria.
- Cópia da foto confirmada para o storage próprio depende do upload (#29);
  até lá guarda-se a URL da origem validada, com o risco conhecido de a
  origem sair do ar (fallback de iniciais cobre a tela).

## Alternativas descartadas
- **Brave Search API** (decisão original de 28/12/2026, revertida): o plano
  gratuito acabou em fev/2026; hoje cobra US$ 5 por mil buscas, com US$ 5
  de crédito mensal, e **exige cartão cadastrado** — fere a condição de não
  gastar dinheiro. Nenhuma chave é mais necessária.
- Scraping de buscador (Google/Bing Images): viola termos, quebra sem aviso.
- Copiar/scrapear a base do Revendi/estoqueproprio: base fechada de
  terceiros, viola termos — é de lá que vem a foto da Loja Malena.
- Contornar o 403 das lojas oficiais do Grupo Boticário: não.
- Google Custom Search: exige conta/projeto e cota paga.
- Aplicar a primeira imagem automaticamente: risco alto de foto de outro
  produto.
- Oferecer a busca mesmo com foto do catálogo: trocaria a foto certa por
  uma candidata incerta; a prioridade é do catálogo (decisão 1 acima).
