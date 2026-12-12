/**
 * Gera o som do chamado do entregador (`assets/sons/alarme_chamado.wav`): alarme de dois tons
 * (880 Hz e 1320 Hz alternados 3 vezes, 0,18 s cada, e uma pausa de 0,12 s), repetido 4 vezes:
 * 4,8 s, no volume máximo sem distorcer. Toca no chamado novo e no pedido refeito. WAV PCM 16 bits, 44,1 kHz, mono (aceito pelo Android e pelo iOS; menos de 30 s).
 * Provisório até o som definitivo: troque o arquivo mantendo o nome (o canal do Android usa o
 * nome; o arquivo novo só vale num build novo). Uso: `node scripts/gerar-som-alarme.mjs`.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TAXA = 44_100;
const AMPLITUDE = 0.9 * 32767;

/** Sequência: [frequência (0 = silêncio), segundos]. */
function sequencia() {
  const partes = [];
  for (let ciclo = 0; ciclo < 4; ciclo++) {
    for (let i = 0; i < 3; i++) partes.push([880, 0.18], [1320, 0.18]);
    partes.push([0, 0.12]);
  }
  return partes;
}

export function gerarAlarme() {
  const amostras = [];
  for (const [freq, segundos] of sequencia()) {
    const n = Math.round(segundos * TAXA);
    for (let i = 0; i < n; i++) {
      // Envelope de 5 ms nas pontas (sem estalo); onda quase quadrada (soma de harmônicos ímpares) = mais "alto".
      const env = Math.min(1, i / (0.005 * TAXA), (n - i) / (0.005 * TAXA));
      const t = i / TAXA;
      const v = freq ? (Math.sin(2 * Math.PI * freq * t) + Math.sin(2 * Math.PI * 3 * freq * t) / 3 + Math.sin(2 * Math.PI * 5 * freq * t) / 5) / 1.2 : 0;
      amostras.push(Math.max(-32768, Math.min(32767, Math.round(v * env * AMPLITUDE))));
    }
  }
  const dados = Buffer.alloc(amostras.length * 2);
  amostras.forEach((a, i) => dados.writeInt16LE(a, i * 2));
  const cab = Buffer.alloc(44);
  cab.write('RIFF', 0);
  cab.writeUInt32LE(36 + dados.length, 4);
  cab.write('WAVE', 8);
  cab.write('fmt ', 12);
  cab.writeUInt32LE(16, 16);
  cab.writeUInt16LE(1, 20); // PCM
  cab.writeUInt16LE(1, 22); // mono
  cab.writeUInt32LE(TAXA, 24);
  cab.writeUInt32LE(TAXA * 2, 28);
  cab.writeUInt16LE(2, 32);
  cab.writeUInt16LE(16, 34);
  cab.write('data', 36);
  cab.writeUInt32LE(dados.length, 40);
  return Buffer.concat([cab, dados]);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const destino = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'sons', 'alarme_chamado.wav');
  mkdirSync(dirname(destino), { recursive: true });
  writeFileSync(destino, gerarAlarme());
  console.log(`Gravado ${destino}`);
}
