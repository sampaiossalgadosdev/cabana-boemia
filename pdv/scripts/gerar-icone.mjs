/**
 * Ícone do "Taaki PDV" (instalador, atalho, barra de tarefas e janela): o PDV é
 * um só para todas as lojas, então o ícone é da plataforma, não de uma loja.
 * É a logo do Taaki Delivery num quadrado azul de cantos arredondados, gerada a
 * partir de shared/assets/brand/taaki-logo.svg por `npm run marca -w shared`.
 * Saída: recursos/icon.png, 512×512 (cópia, fora do git; o electron-builder faz o .ico).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pdv = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const origem = path.resolve(pdv, '..', 'shared', 'assets', 'brand', 'png', 'taaki-icone-arredondado-512.png');
const saida = path.join(pdv, 'recursos', 'icon.png');

fs.mkdirSync(path.dirname(saida), { recursive: true });
fs.copyFileSync(origem, saida);
console.log(`Ícone copiado: ${path.relative(pdv, saida)} (512×512, de ${path.relative(pdv, origem).replaceAll('\\', '/')})`);
