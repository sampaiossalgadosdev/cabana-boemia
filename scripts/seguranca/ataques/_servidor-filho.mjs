#!/usr/bin/env node
// API local num processo separado (para ataques que podem DERRUBAR o processo: DoS do engine.io/ws).
// A trava vem pelo _comum.mjs. Imprime "PORTA <n>" quando está ouvindo e "MEM <rss em MB>" a cada 250 ms.
// Uso: node --max-old-space-size=256 scripts/seguranca/ataques/_servidor-filho.mjs
import { subirApi } from './_comum.mjs';

const s = await subirApi({ log: false });
console.log(`PORTA ${s.servidor.address().port}`);
setInterval(() => console.log(`MEM ${Math.round(process.memoryUsage().rss / 1048576)}`), 250).unref?.();
setInterval(() => {}, 1 << 30); // mantém vivo
