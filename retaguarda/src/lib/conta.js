/**
 * Minha conta (DONO e ADMIN): trocar a própria senha e sair de todos os aparelhos.
 * Regras da tela (puras, testadas); a API confere de novo.
 */
export const SENHA_MIN = 8;
export const SENHA_MAX = 72;

/** Erros do formulário de troca de senha antes de chamar a API. */
export function errosDaTrocaDeSenha({ atual = '', nova = '', confirmar = '' }) {
  const e = {};
  if (!atual) e.atual = 'Informe a senha atual';
  if (nova.length < SENHA_MIN) e.nova = `A senha nova precisa ter pelo menos ${SENHA_MIN} caracteres`;
  else if (nova.length > SENHA_MAX) e.nova = `A senha pode ter no máximo ${SENHA_MAX} caracteres`;
  else if (atual && nova === atual) e.nova = 'A senha nova precisa ser diferente da atual';
  if (!e.nova && confirmar !== nova) e.confirmar = 'As senhas não conferem';
  return e;
}

/** Erro da API na troca de senha: no campo certo quando dá. */
export function errosDaApiNaTroca(err) {
  if (err?.codigo === 'SENHA_ATUAL_INCORRETA') return { atual: 'A senha atual não confere' };
  if (err?.codigo === 'MUITAS_TENTATIVAS') return { geral: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' };
  if (err?.codigo === 'VALIDACAO' && Array.isArray(err.detalhes)) {
    const campo = err.detalhes.find((d) => d.campo === 'senhaNova');
    if (campo) return { nova: campo.mensagem };
  }
  return { geral: err?.message || 'Não foi possível trocar a senha.' };
}

/** Onde a conta entra (para o texto do "sair de todos"). */
export function ondeEntra(papel) {
  return papel === 'ADMIN' ? 'na retaguarda, no PDV e no app' : 'na retaguarda, no PDV e no app Taaki';
}
