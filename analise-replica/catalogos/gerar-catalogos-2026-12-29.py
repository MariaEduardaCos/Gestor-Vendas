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

Uso: gerar-catalogos-2026-12-29.py <pasta-ampliada-da-previa>
"""
import json
import sys
from collections import Counter
from pathlib import Path

MARCAS_FORA = {"DeMillus", "Jequiti"}
RENOMEAR = {"Quem disse, Berenice?": "Quem Disse, Berenice?"}
PLACEHOLDER_EAN = "7890000000000"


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
            "nome": p["nome"].strip(),
            "variante": None,
            "precoVendaCentavos": round(p["preco"] * 100),
            "imagemUrl": p["foto_url"],
        })
    return saida, fora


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
