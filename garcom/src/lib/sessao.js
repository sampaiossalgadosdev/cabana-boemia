/**
 * Sessão no celular (lógica pura, testada; adaptada da retaguarda).
 *
 * - Access token só na memória; refresh e o usuário no localStorage. O refresh vale 30 dias e gira
 *   a cada uso (a API), então quem usa o app pelo menos uma vez por mês não sai.
 * - Renovação SINGLE-FLIGHT (a API trata reuso de refresh como roubo); entre abas, `travar`.
 * - Renova 60 s antes de vencer; 401 numa requisição renova e repete uma vez.
 * - Refresh recusado (401) apaga a sessão e avisa (`aoExpirar`). Sem rede: mantém o refresh e o
 *   app abre com o usuário salvo (a fila espera a rede).
 * - Entram: GARCOM, ATENDENTE e DONO. ADMIN não (trabalha pela retaguarda).
 */

export const CHAVE_REFRESH = 'taaki-garcom:refresh:v1';
export const CHAVE_USUARIO = 'taaki-garcom:usuario:v1';
const MARGEM_MS = 60_000;

export const PAPEIS = ['GARCOM', 'ATENDENTE', 'DONO'];
export const podeEntrar = (papel) => PAPEIS.includes(papel);
export const AVISO_SEM_PERMISSAO = 'Este usuário não tem acesso ao app do garçom.';

/** `exp` do JWT em ms (sem validar assinatura: só para saber quando renovar). */
export function expiracaoDoToken(token) {
  try {
    const base64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const { exp } = JSON.parse(atob(base64));
    return typeof exp === 'number' ? exp * 1000 : 0;
  } catch {
    return 0;
  }
}

export class SessaoExpirada extends Error {
  constructor(mensagem = 'Sua sessão expirou. Entre de novo.') {
    super(mensagem);
    this.name = 'SessaoExpirada';
    this.status = 401;
  }
}

/**
 * @param {{
 *   armazenamento: { getItem(k: string): string|null, setItem(k: string, v: string): void, removeItem(k: string): void },
 *   enviar: (metodo: string, rota: string, opcoes?: { corpo?: unknown, token?: string }) => Promise<any>,
 *   travar?: (fn: () => Promise<any>) => Promise<any>,
 *   agora?: () => number,
 *   aoExpirar?: () => void,
 * }} deps `enviar` lança erro com `status` em resposta ≠ 2xx (sem `status` = sem rede)
 */
export function criarSessao({ armazenamento, enviar, travar = (fn) => fn(), agora = Date.now, aoExpirar = () => {} }) {
  let access = null;
  let usuario = null;
  let renovando = null;

  const ler = (k) => {
    try {
      return armazenamento.getItem(k);
    } catch {
      return null;
    }
  };
  const gravar = (k, v) => {
    try {
      if (v) armazenamento.setItem(k, v);
      else armazenamento.removeItem(k);
    } catch {
      // sem armazenamento: vale enquanto a aba estiver aberta
    }
  };
  const lerUsuario = () => {
    try {
      return JSON.parse(ler(CHAVE_USUARIO) ?? 'null');
    } catch {
      return null;
    }
  };

  function limpar() {
    access = null;
    usuario = null;
    gravar(CHAVE_REFRESH, null);
    gravar(CHAVE_USUARIO, null);
  }

  function expirar() {
    const tinha = access != null || usuario != null;
    limpar();
    if (tinha) aoExpirar();
  }

  async function renovarAgora() {
    return travar(async () => {
      const refresh = ler(CHAVE_REFRESH);
      if (!refresh) {
        expirar();
        throw new SessaoExpirada();
      }
      let r;
      try {
        r = await enviar('POST', '/auth/refresh', { corpo: { refreshToken: refresh } });
      } catch (err) {
        if (err?.status === 401) {
          expirar();
          throw new SessaoExpirada();
        }
        throw err; // rede/servidor: mantém o refresh
      }
      gravar(CHAVE_REFRESH, r.refreshToken);
      access = r.accessToken;
      return access;
    });
  }

  function renovar() {
    renovando ??= renovarAgora().finally(() => {
      renovando = null;
    });
    return renovando;
  }

  async function tokenValido() {
    if (access && expiracaoDoToken(access) - agora() > MARGEM_MS) return access;
    return renovar();
  }

  /** Requisição autenticada; 401 renova e repete uma vez. */
  async function chamar(metodo, rota, corpo) {
    const token = await tokenValido();
    try {
      return await enviar(metodo, rota, { corpo, token });
    } catch (err) {
      if (err?.status !== 401) throw err;
      const novo = await renovar();
      return enviar(metodo, rota, { corpo, token: novo });
    }
  }

  function guardarUsuario(u) {
    // Email (para "Entrar como Ana") e loja (trocar de loja apaga o cardápio e as comandas guardados).
    usuario = { id: u.id, nome: u.nome, papel: u.papel, email: u.email ?? null, lojaId: u.loja?.id ?? u.lojaId ?? null };
    gravar(CHAVE_USUARIO, JSON.stringify(usuario));
    return usuario;
  }

  async function entrar(email, senha) {
    const r = await enviar('POST', '/auth/login', { corpo: { email, senha } });
    access = r.accessToken;
    gravar(CHAVE_REFRESH, r.refreshToken);
    if (!podeEntrar(r.usuario?.papel)) {
      await sair();
      throw Object.assign(new Error(AVISO_SEM_PERMISSAO), { codigo: 'SEM_PERMISSAO' });
    }
    return guardarUsuario(r.usuario);
  }

  /**
   * Ao abrir: com refresh salvo, renova e confere o usuário. Sem rede (ou servidor fora): o usuário
   * salvo (o app abre com o que está no aparelho). Sem refresh ou recusado: null.
   */
  async function restaurar() {
    if (!ler(CHAVE_REFRESH)) return null;
    try {
      await renovar();
      const { usuario: u } = await chamar('GET', '/auth/me');
      if (!podeEntrar(u.papel)) {
        await sair();
        return null;
      }
      return guardarUsuario(u);
    } catch (err) {
      if (err instanceof SessaoExpirada) return null;
      if (err?.status == null || err.status >= 500) {
        usuario = lerUsuario();
        return usuario;
      }
      throw err;
    }
  }

  async function sair() {
    const refresh = ler(CHAVE_REFRESH);
    limpar();
    if (refresh) {
      try {
        await enviar('POST', '/auth/logout', { corpo: { refreshToken: refresh } });
      } catch {
        // sem rede: o refresh expira sozinho (30 dias)
      }
    }
  }

  return {
    entrar,
    restaurar,
    sair,
    chamar,
    renovar,
    /** Access token válido (renova se precisar): para o socket. */
    tokenValido,
    get usuario() {
      return usuario;
    },
  };
}
