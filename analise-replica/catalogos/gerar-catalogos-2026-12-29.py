#!/usr/bin/env python3
"""Converte a prévia ampliada aprovada pela Maria (29/12/2026) para o formato
do pipeline de catálogos (analise-replica/catalogos/*.json).

Regras aplicadas (decisões dela):
- Só sobe produto já com foto individual (foto_url). DeMillus (só foto da
  página da revista) e Jequiti (sem foto) ficam fora, assim como os sem foto
  das demais marcas.
- Produto com foto mas sem preço fica fora: o pipeline exige
  precoVendaCentavos > 0 e preço não se inventa.
- EAN só onde oficial e válido: EAN-13 com dígito verificador conferido,
  diferente do placeholder 7890000000000 e diferente do próprio código.
  (Mary Kay tinha 7 "EAN" que eram o código copiado; Hinode tinha 105
  placeholders e códigos de 12/14 dígitos — todos descartados aqui.)

- Marca dona manda (issue #41): a loja digital do Grupo Boticário é única e a
  prévia misturou marcas — o mesmo código de revista vinha em duas marcas
  (ex.: 90806 Floratta, do O Boticário, também em Quem Disse, Berenice? como
  "Estj Floratta Blue Reg/26"), e a revista do O Boticário traz produto da
  QDB (Friends, Instamatte, collab Cuide-Se Bem). A conversão corrige pela
  evidência da fonte: prefixo da URL da foto (B/E/Q/Z = Boticário/Eudora/
  QDB/O.U.i) e linha conhecida no nome; código repetido fica só na marca
  dona, preferindo a linha que já estava nela e com foto da própria marca.
- Nome limpo para a revendedora: sem sufixo de ciclo/campanha (Reg/26,
  Nat/26), sem preço promocional dentro do nome e sem abreviação interna
  (Comb/Ombo/Cj Flac/Shp+Cnd+Msc viram Combo/Conjunto de Flaconetes/
  Shampoo+Condicionador+Máscara).

Uso: gerar-catalogos-2026-12-29.py <pasta-ampliada-da-previa>
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

MARCAS_FORA = {"DeMillus", "Jequiti"}
RENOMEAR = {"Quem disse, Berenice?": "Quem Disse, Berenice?"}
PLACEHOLDER_EAN = "7890000000000"
# Prefixo da URL da foto na CDN do grupo = marca dona do produto.
PREFIXO_FOTO_MARCA = {"B": "O Boticário", "E": "Eudora",
                      "Q": "Quem Disse, Berenice?", "Z": "O.U.i Paris"}
MARCAS_GRUPO = set(PREFIXO_FOTO_MARCA.values())
# Linha conhecida no nome -> marca dona (só casos sem ambiguidade; collab
# "Quem Disse, Berenice? By Cuide-Se Bem" é da QDB, como na base 2026-11).
LINHA_MARCA = [
    (re.compile(r"floratta", re.I), "O Boticário"),
    (re.compile(r"quem disse|\bqdb\b|instamatte|\bberê\b", re.I), "Quem Disse, Berenice?"),
]
SUFIXO_CICLO = re.compile(r"\s+(reg|nat|cp|ciclo|rev)/\d{2,4}$", re.I)
# Nome interno abreviado -> nome legível, por código (conservador: só expande
# abreviação padrão, não inventa produto; 90871 é flaconete 3x1ml de R$ 1,99,
# preço de amostra legítimo).
NOME_POR_CODIGO = {
    "90871": "Conjunto de Flaconetes Eudora Tonight 3x1Ml",
    "88341": "Combo Acelera Crescimento Shampoo+Condicionador+Máscara",
    "56789": "Combo Shampoo+Condicionador Hair-Plastia",
}


def limpar_nome(nome, codigo):
    if codigo in NOME_POR_CODIGO:
        return NOME_POR_CODIGO[codigo]
    nome = SUFIXO_CICLO.sub("", nome.strip())
    nome = re.sub(r"\s+De R\$ [\d.,]+ Por R\$ [\d.,]+$", "", nome)
    nome = re.sub(r"^(Comb|Ombo)\b", "Combo", nome)
    return nome.strip()


def marca_dona(item):
    """Marca dona do produto do grupo, pela foto e pela linha; senão a da prévia."""
    if item["marca"] not in MARCAS_GRUPO:
        return item["marca"]
    m = re.search(r"/products?/([BEQZ])\d{5}/", item.get("imagemUrl") or "")
    if m:
        return PREFIXO_FOTO_MARCA[m.group(1)]
    for padrao, marca in LINHA_MARCA:
        if padrao.search(item["nome"]):
            return marca
    return item["marca"]


def corrigir_marcas(itens, fora):
    """Reatribui à marca dona e descarta o código repetido fora dela."""
    for item in itens:
        item["_marca_original"] = item["marca"]
    # Código repetido entre marcas do grupo: a dona é a que a evidência de
    # qualquer cópia aponta (prefixo da foto, depois linha no nome) — a cópia
    # da revista do O Boticário nem sempre traz a linha no nome (89878, 90702).
    por_codigo = {}
    for item in itens:
        if item["marca"] in MARCAS_GRUPO and item.get("codigoRevista"):
            por_codigo.setdefault(item["codigoRevista"], []).append(item)
    for copias in por_codigo.values():
        if len({c["marca"] for c in copias}) < 2:
            continue
        dona = None
        # Evidência forte: prefixo da foto de alguma cópia; depois linha.
        for c in copias:
            m = re.search(r"/products?/([BEQZ])\d{5}/", c.get("imagemUrl") or "")
            if m:
                dona = PREFIXO_FOTO_MARCA[m.group(1)]
                break
        else:
            for c in copias:
                for padrao, marca in LINHA_MARCA:
                    if padrao.search(c["nome"]):
                        dona = marca
                        break
                if dona:
                    break
        if dona:
            for c in copias:
                c["_dona_codigo"] = dona
    for item in itens:
        dona = item.pop("_dona_codigo", None) or marca_dona(item)
        if dona != item["marca"]:
            fora[f"{item['marca']} -> {dona}: marca corrigida ({item['codigoRevista']})"] += 1
            item["marca"] = dona
    # Mesmo código em duas linhas (uma era de outra marca): fica a que já
    # estava na marca dona e tem foto da própria marca; a outra sai.
    def pontos(item):
        foto = re.search(r"/products?/([BEQZ])\d{5}/", item.get("imagemUrl") or "")
        return ((item["_marca_original"] == item["marca"]) * 2
                + bool(foto and PREFIXO_FOTO_MARCA[foto.group(1)] == item["marca"]) * 2
                + (not SUFIXO_CICLO.search(item["_nome_original"])))
    vistos, saida = {}, []
    for item in itens:
        codigo = item.get("codigoRevista")
        chave = (item["marca"], codigo) if codigo and item["marca"] in MARCAS_GRUPO else None
        if chave and chave in vistos:
            anterior = vistos[chave]
            fica, sai = (item, anterior) if pontos(item) > pontos(anterior) else (anterior, item)
            fora[f"{sai['_marca_original']}: código repetido fora da marca dona ({sai['marca']}), descartado ({codigo})"] += 1
            saida[saida.index(anterior)] = fica
            vistos[chave] = fica
            continue
        if chave:
            vistos[chave] = item
        saida.append(item)
    for item in saida:
        item.pop("_marca_original"), item.pop("_nome_original")
    return saida


def ean_valido(ean, codigo):
    if not ean or len(ean) != 13 or not ean.isdigit():
        return None
    if ean == PLACEHOLDER_EAN or ean == codigo:
        return None
    soma = sum(int(d) * (3 if i % 2 else 1) for i, d in enumerate(ean[:12]))
    if (10 - soma % 10) % 10 != int(ean[12]):
        return None
    return ean


def converter(produtos):
    saida, fora = [], Counter()
    for p in produtos:
        marca = RENOMEAR.get(p["marca"], p["marca"])
        if p["marca"] in MARCAS_FORA:
            fora[f"{marca}: marca fora (sem foto individual)"] += 1
            continue
        if not p.get("foto_url"):
            fora[f"{marca}: sem foto ({p.get('codigo')})"] += 1
            continue
        if not p.get("preco"):
            fora[f"{marca}: com foto, sem preço ({p.get('codigo')})"] += 1
            continue
        saida.append({
            "marca": marca,
            "codigoRevista": p.get("codigo"),
            "codigoBarras": ean_valido(p.get("ean"), p.get("codigo")),
            "nome": limpar_nome(p["nome"], p.get("codigo")),
            "_nome_original": p["nome"].strip(),
            "variante": None,
            "precoVendaCentavos": round(p["preco"] * 100),
            "imagemUrl": p["foto_url"],
        })
    return corrigir_marcas(saida, fora), fora


def main():
    origem = Path(sys.argv[1])
    destino = Path(__file__).parent
    arquivos = {
        "grupo-boticario-ampliado.json": "grupo-boticario-2026-12-29.json",
        "natura-avon-demillus-ampliado.json": "natura-avon-2026-12-29.json",
        "outras-marcas-ampliado.json": "outras-marcas-2026-12-29.json",
    }
    total_fora = Counter()
    for entrada, saida_nome in arquivos.items():
        dados = json.loads((origem / entrada).read_text(encoding="utf-8"))
        itens, fora = converter(dados["produtos"])
        total_fora.update(fora)
        (destino / saida_nome).write_text(
            json.dumps(itens, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        por_marca = Counter(i["marca"] for i in itens)
        com_ean = Counter(i["marca"] for i in itens if i["codigoBarras"])
        print(saida_nome, dict(por_marca), "com EAN:", dict(com_ean))
    print("\nFora da subida:")
    for motivo, n in sorted(total_fora.items()):
        print(f"  {n:4d}  {motivo}")


if __name__ == "__main__":
    main()
