#!/usr/bin/env node
// Ataque 05b: tempo do login (e-mail existente x inexistente), medido intercalado para tirar o ruído.
import { subirApi, criarPlacar, salvar, prisma, LOJA_A } from './_comum.mjs';
const p = criarPlacar('login-tempo');
const s = await subirApi({ log: false });
const a = [], b = [];
for (let i = 0; i < 30; i++) {
  for (const [lista, email, base] of [[a, `dono@${LOJA_A}.invalid`, 0], [b, 'ninguem-aqui@seguranca.invalid', 100]]) {
    const r = await s.api('POST', '/auth/login', { corpo: { email, senha: `tempo-${i}-errada` }, headers: { 'x-forwarded-for': `198.18.${base}.${i}` } });
    lista.push(r.ms);
  }
}
const med = (l) => [...l].sort((x, y) => x - y)[Math.floor(l.length / 2)];
p.registrar('tempo intercalado: existente x inexistente (mediana de 30)', {
  esperado: 'diferença < 50 ms', obtido: `${med(a).toFixed(0)} ms x ${med(b).toFixed(0)} ms`, achado: Math.abs(med(a) - med(b)) > 50,
});
salvar('05b-tempo-login.json', p.resumo());
await s.fechar();
await prisma.$disconnect();
