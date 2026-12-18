import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Gera um vídeo .y4m com um código de barras EAN-13 desenhado no meio de uma folha branca.
 *
 * O Chromium aceita esse arquivo como "câmera falsa" (--use-file-for-fake-video-capture).
 * Assim o teste aponta a câmera para um código de verdade e confere se o leitor o reconhece.
 */

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const PARIDADE = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** Completa 12 números com o dígito verificador do EAN-13. */
export function ean13(doze: string): string {
  if (!/^\d{12}$/.test(doze)) throw new Error('O EAN-13 precisa de 12 números antes do verificador.');
  const soma = [...doze].reduce((t, d, i) => t + Number(d) * (i % 2 === 0 ? 1 : 3), 0);
  return doze + ((10 - (soma % 10)) % 10);
}

/** Sequência de barras (1 = preta) do EAN-13, sem as margens brancas. */
export function barrasEan13(codigo: string): string {
  if (!/^\d{13}$/.test(codigo) || ean13(codigo.slice(0, 12)) !== codigo) {
    throw new Error(`"${codigo}" não é um EAN-13 válido.`);
  }
  const d = [...codigo].map(Number);
  const paridade = PARIDADE[d[0]];
  let barras = '101';
  for (let i = 1; i <= 6; i++) barras += (paridade[i - 1] === 'L' ? L : G)[d[i]];
  barras += '01010';
  for (let i = 7; i <= 12; i++) barras += R[d[i]];
  return barras + '101';
}

const LARGURA = 640;
const ALTURA = 480;
const MODULO = 3; // pixels por barra fina
const ALTURA_BARRAS = 200;

/** Imagem em tons de cinza (0 = preto, 255 = branco), um byte por pixel. */
export function imagemEan13(codigo: string): Uint8Array {
  const barras = barrasEan13(codigo);
  const img = new Uint8Array(LARGURA * ALTURA).fill(255);
  const x0 = Math.floor((LARGURA - barras.length * MODULO) / 2);
  const y0 = Math.floor((ALTURA - ALTURA_BARRAS) / 2);
  for (let i = 0; i < barras.length; i++) {
    if (barras[i] !== '1') continue;
    for (let y = y0; y < y0 + ALTURA_BARRAS; y++) {
      img.fill(0, y * LARGURA + x0 + i * MODULO, y * LARGURA + x0 + (i + 1) * MODULO);
    }
  }
  return img;
}

/** Escreve o vídeo .y4m e devolve o caminho dele. */
export function gerarVideoCodigoBarras(codigo: string, pasta: string): string {
  mkdirSync(pasta, { recursive: true });
  const arquivo = path.join(pasta, `camera-falsa-${codigo}.y4m`);
  const luz = imagemEan13(codigo);
  const cor = Buffer.alloc((LARGURA / 2) * (ALTURA / 2), 128); // sem cor: cinza puro
  const quadro = Buffer.concat([Buffer.from('FRAME\n'), Buffer.from(luz), cor, cor]);
  const cabecalho = Buffer.from(`YUV4MPEG2 W${LARGURA} H${ALTURA} F10:1 Ip A1:1 C420jpeg\n`);
  writeFileSync(arquivo, Buffer.concat([cabecalho, quadro, quadro]));
  return arquivo;
}
