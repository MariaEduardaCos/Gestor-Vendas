# Atualização de Rumo (Correct-Course) — ConsultoraSync

**Data:** 27/12/2026  
**Referência anterior:** `sprint-status.yaml` e retrospectivas dos Épicos 1–5 (11/11/2026)  
**Objetivo:** Alinhar os artefatos BMAD com o sistema real implementado até dezembro/2026, garantindo rastreabilidade entre documentação, código e banca de TCC.

---

## 1. O que entrou no produto desde 11/11/2026

| Bloco / Capacidade | Issue / PR | Resumo operacional |
|---|---|---|
| **Cobertura financeira e ganho realizado** | PR #13 | Painel de cobertura (caixa sugerido editável a partir do recebido líquido menos boletos pagos) e decomposição de ganho realizado (`recebido = custo estimado + ganho estimado`). |
| **Segurança, qualidade e deploy Render** | PR #14 / `dbb0304` | Hardening de sessão/isolamento multi-operação e resolução automática de baseline Prisma (`P3005`) no start em produção. |
| **Vínculo aprendido de códigos e busca online honesta** | Issues #17, #18 · PR #20 | Tabela própria `produto_codigos` (EAN, revista, SKU, interno). Ao bipar código desconhecido, o fluxo "é este aqui?" aprende o vínculo permanentemente; recarga de catálogo nunca apaga código aprendido. Busca online não envenena cache sem token e avisa quando limitada. |
| **Fechar pedido com a marca — P0** | Issue #16 · PR #20 | Anti-duplicidade real (`pendência = aguardando − comprometido`), FK `item_conta_id`, idempotência na criação, conferência respeitando falta registrada, parcialidade por divisão de `ItemConta` e `encomendas.status` persistido no servidor (`docs/FECHAR-PEDIDO-P0.md`). |
| **Recibos da cliente e modelos de WhatsApp** | PR #20 / `46bcf30` | Recibo por pagamento e da conta inteira (impressão/PDF navegador, WhatsApp, copiar texto, rodapé "não é nota fiscal"). 6 modelos de mensagem editáveis por operação sem envio automático. |
| **Importação de NF-e (XML SEFAZ + DANFE PDF)** | Issue #21 (`031dfa6`, `224639e`) e Issue #23 (PR em preparo) | Parse de XML SEFAZ 4.00/3.10 e DANFE PDF (incluindo CST separado `0 60`, valores unitários com 10+ casas decimais sem erro de arredondamento e continuação de descrição), rateio proporcional de frete/desconto e sugestão automática de casamento com catálogo. |
| **Clareza operacional (estoque, ficha e fotos)** | Issues #22, #19, #15 · PR #24 | Estoque oculta zerados por padrão com filtro *"Mostrar zerados (N)"*; ficha da cliente separa pendências ativas de *"Histórico (N)"* recolhido; `FotoProduto` com fallback de iniciais + `onError` em todas as telas principais. |
| **Fechar pedido com a marca — Bloco C (P1/P2)** | Issue #16 (PR em preparo) | Edição (`PATCH /api/compras-marca/:id`) e cancelamento (`POST /api/compras-marca/:id/cancelar`) antes da conferência, `pedido_minimo_centavos` por marca, cálculo ao vivo de margem/mínimo e workspace de fechamento em 3 colunas. |

---

## 2. O que foi adiado ou explicitamente descartado

| Decisão | Situação | Motivo registrado |
|---|---|---|
| **Scraper de revistas digitais** | Descartado para MVP/TCC | Substituído por carga controlada de catálogo oficial/compartilhado por ciclo (`ProdutoReferencia`), evitando quebra por mudança de HTML e riscos de termos de uso. |
| **Upload de foto própria (storage)** | Adiado (Etapa 2 da #15) | Etapa 1 entrega foto oficial/pesquisa + placeholder digno sem introduzir custo de storage, redimensionamento e limpeza de órfãos. |
| **Fusão da aba Encomendas na aba Contas** | Adiado | Abas separadas com histórico recolhido (PR #24) resolvem a confusão visual sem risco de regressão nos recibos e entregas recém-validados. |
| **Envio automático de WhatsApp** | Descartado | Política operacional: o app apenas monta o texto e abre `wa.me`, mantendo a revendedora no controle do contato com a cliente. |
| **Reconciliação automática NF-e × boleto × custo e pontos/ciclo por marca** | Adiado (P2 futuro) | Exigem validação de regras comerciais específicas de cada fabricante (Natura, Boticário, Eudora) com usuárias reais antes de codar automação financeira. |

---

## 3. Regra de uso do BMAD daqui para frente

O BMAD entra apenas quando houver **incerteza de domínio/produto** e deve gerar saída executável (decisão registrada, critérios de aceite, cenários numéricos de teste ou ADR). Correções técnicas com causa raiz clara no código (ex.: Issue #23) seguem direto para issue, teste de regressão e PR.
