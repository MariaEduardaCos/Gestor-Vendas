# ADR 0003 — Upload de foto no Supabase Storage sem custo (#29)

Data: 28/12/2026. Decisão da Maria: usar Supabase Storage "de uma forma que não gaste dinheiro".

## Decisão
Bucket público `fotos-produtos` no projeto Supabase já existente (plano Free:
1 GB de arquivos, 5 GB de egress + 5 GB cached/mês, sem cobrança de excedente —
ao bater no limite o serviço para, não gera fatura).

Para nunca encostar nos limites:
- A foto é reduzida no navegador antes do envio (maior lado 600px, WebP/JPEG
  qualidade ~80): dezenas de KB por foto, dezenas de milhares de fotos em 1 GB.
- O servidor valida tipo, assinatura, tamanho (máx. 300 KB) e dimensões
  (máx. 1200px) e recusa o resto. Nenhuma foto grande entra no bucket.
- Sem image transformations do Supabase (recurso pago/Pro).
- Cache HTTP de 1 ano com nome único por foto: o navegador/CDN segura a imagem
  e o egress fica perto de zero no uso repetido.
- Substituir ou remover apaga o arquivo antigo do bucket.
- Caminho isolado por operação (`operacao/produto/foto-*.webp`); escrita só pelo
  servidor com a chave de serviço em variável de ambiente, nunca no navegador.
- Sem `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY`, o upload responde
  indisponível com aviso honesto e o resto do app funciona.

## Alternativas descartadas
- Disco do Render: perde arquivos a cada deploy.
- Guardar imagem no banco (base64): infla o banco gratuito e o egress.
- Storage pago/CDN: contraria a condição de custo zero.
