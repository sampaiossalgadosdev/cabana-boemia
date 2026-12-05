/**
 * Socket derrubado pelo servidor (área da loja e do entregador).
 *
 * O servidor derruba o socket quando a sessão acaba ("sair de todos", senha trocada, senha
 * redefinida pelo ADMIN, usuário desativado). Nesse caso (`io server disconnect`) o
 * socket.io-client NÃO reconecta sozinho: o app confere a sessão na API (o `chamar` renova; a
 * renovação recusada tira da área na hora) e, se ela ainda vale (a troca de senha neste aparelho
 * também derruba este socket), conecta de novo. Mesmo padrão do PDV (`pdv/src/main/tempoReal.js`).
 * Outros motivos (rede, app em segundo plano) o próprio cliente reconecta.
 */
export const DERRUBADO_PELO_SERVIDOR = 'io server disconnect';

/** Sessão recusada pela API: o `chamar` já tirou da área, não reconecta. */
const sessaoRecusada = (err) => err?.status === 401 || err?.status === 403;

/**
 * @param {string} motivo o motivo do evento `disconnect`
 * @param {{ conferirSessao: () => Promise<unknown>, reconectar: () => void }} acoes
 * @returns {Promise<'ignorado' | 'reconectou' | 'saiu'>}
 */
export async function aoSocketCair(motivo, { conferirSessao, reconectar }) {
  if (motivo !== DERRUBADO_PELO_SERVIDOR) return 'ignorado';
  try {
    await conferirSessao();
  } catch (err) {
    if (sessaoRecusada(err)) return 'saiu';
    // Sem rede ou erro do servidor: tenta conectar de novo (a recusa cai no connect_error).
  }
  reconectar();
  return 'reconectou';
}

/**
 * Trava da renovação da sessão de parceiro (o refresh gira e não pode ser usado duas vezes).
 * - `renovar(fn)`: uma renovação por vez; quem chega durante uma espera a mesma.
 * - `segurar(fn)`: troca de sessão feita por este aparelho (trocar a senha). Enquanto ela anda,
 *   quem precisar renovar espera por ela e NÃO renova: a troca de senha derruba o socket deste
 *   aparelho antes de a resposta chegar, e renovar com o refresh antigo daria "sessão encerrada"
 *   e tiraria da área quem acabou de trocar a senha. Terminou (bem ou mal), a vez é de quem esperou.
 */
export function criarTravaDeRenovacao() {
  let atual = null;
  const soltar = (p) => () => {
    if (atual === p) atual = null;
  };
  return {
    renovar(fn) {
      if (!atual) {
        const p = Promise.resolve().then(fn);
        atual = p;
        p.then(soltar(p), soltar(p));
      }
      return atual;
    },
    async segurar(fn) {
      while (atual) await atual.catch(() => {});
      const p = Promise.resolve().then(fn);
      const espera = p.then(
        () => undefined,
        () => undefined,
      );
      atual = espera;
      espera.then(soltar(espera));
      return p;
    },
  };
}
