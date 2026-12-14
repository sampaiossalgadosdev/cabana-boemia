import bcrypt from 'bcryptjs';

// A mesma regra de lib/verificadorTelefone.js (ehProducao), sem importar o verificador aqui.
const ehProducao = (env) => [env.NODE_ENV, env.RAILWAY_ENVIRONMENT_NAME].some((v) => String(v ?? '').trim().toLowerCase() === 'production');

/**
 * Custo do bcrypt: 12 por padrão. Os testes baixam via BCRYPT_CUSTO para ficarem rápidos; em produção
 * nunca abaixo de 12, mesmo com a variável errada (auditoria de segurança, 14/12/2026).
 */
export const custoDoBcrypt = (env = process.env) => {
  const pedido = Number(env.BCRYPT_CUSTO) || 12;
  return Math.max(ehProducao(env) ? 12 : 4, pedido);
};
const CUSTO = custoDoBcrypt();

export function gerarHashSenha(senha) {
  return bcrypt.hash(senha, CUSTO);
}

export function compararSenha(senha, hash) {
  return bcrypt.compare(senha, hash);
}

let hashFicticio;
/**
 * Hash usado quando o email não existe, para o login levar o mesmo tempo
 * e não revelar quais emails estão cadastrados.
 */
export async function obterHashFicticio() {
  hashFicticio ??= await gerarHashSenha('senha-ficticia-para-tempo-constante');
  return hashFicticio;
}
