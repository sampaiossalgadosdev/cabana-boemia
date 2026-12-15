/**
 * Tela "Entregadores" (plataforma): formulário, validação na tela e o corpo para a API. Puro.
 * Os avisos da lei vêm da mesma regra da API (`@restaurante/shared/entregador`): só avisam.
 */
import { CATEGORIAS_CNH, avisosDaLei } from '@restaurante/shared/entregador';
import { normalizarTelefone } from '@restaurante/shared/telefone';

export { CATEGORIAS_CNH };

export const MIN_SENHA = 8;

const CAMPOS_PERFIL = ['nome', 'email', 'telefone', 'chavePix', 'dataNascimento', 'cnhCategoria', 'cnhPrimeiraHabilitacao', 'cursoMotofrete', 'colete', 'demonstracao'];

/** "43999991234" → "(43) 99999-1234". Outro formato volta como veio. */
export function formatarCelular(numero) {
  const d = String(numero ?? '').replace(/\D/g, '');
  if (d.length !== 11) return numero ?? '';
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

export function formularioVazio() {
  return {
    nome: '',
    email: '',
    senha: '',
    telefone: '',
    chavePix: '',
    dataNascimento: '',
    cnhCategoria: 'A',
    cnhPrimeiraHabilitacao: '',
    cursoMotofrete: false,
    colete: false,
    demonstracao: false,
  };
}

/** Formulário de edição a partir do entregador da API (sem a senha: redefinir é à parte). */
export function formularioDoEntregador(e) {
  return {
    nome: e.nome,
    email: e.email,
    senha: '',
    telefone: formatarCelular(e.telefone),
    chavePix: e.chavePix,
    dataNascimento: e.dataNascimento ?? '',
    cnhCategoria: e.cnhCategoria,
    cnhPrimeiraHabilitacao: e.cnhPrimeiraHabilitacao ?? '',
    cursoMotofrete: e.cursoMotofrete,
    colete: e.colete,
    demonstracao: Boolean(e.demonstracao),
  };
}

const DATA = /^\d{4}-\d{2}-\d{2}$/;

/** Erros por campo (vazio = pode enviar). `novo` exige a senha inicial. */
export function validarFormulario(f, { novo }) {
  const e = {};
  if (!f.nome.trim()) e.nome = 'Informe o nome';
  if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) e.email = 'Email inválido';
  if (novo && f.senha.length < MIN_SENHA) e.senha = `Pelo menos ${MIN_SENHA} caracteres`;
  if (!normalizarTelefone(f.telefone)) e.telefone = 'Celular com DDD (11 números)';
  if (!f.chavePix.trim()) e.chavePix = 'Informe a chave Pix';
  if (!DATA.test(f.dataNascimento)) e.dataNascimento = 'Informe a data de nascimento';
  if (!CATEGORIAS_CNH.includes(f.cnhCategoria)) e.cnhCategoria = 'Escolha a categoria';
  if (!DATA.test(f.cnhPrimeiraHabilitacao)) e.cnhPrimeiraHabilitacao = 'Informe a data da primeira habilitação';
  return e;
}

/**
 * Corpo para a API. Novo: tudo (com a senha). Edição: só o que mudou em relação ao `original`
 * (formulário de quando abriu); nada mudou = null.
 */
export function corpoParaApi(f, { novo, original }) {
  const limpo = {
    nome: f.nome.trim(),
    email: f.email.trim(),
    telefone: normalizarTelefone(f.telefone) ?? f.telefone,
    chavePix: f.chavePix.trim(),
    dataNascimento: f.dataNascimento,
    cnhCategoria: f.cnhCategoria,
    cnhPrimeiraHabilitacao: f.cnhPrimeiraHabilitacao,
    cursoMotofrete: Boolean(f.cursoMotofrete),
    colete: Boolean(f.colete),
    demonstracao: Boolean(f.demonstracao),
  };
  if (novo) return { ...limpo, senha: f.senha };
  const antes = corpoParaApi(original, { novo: true });
  const mudou = Object.fromEntries(CAMPOS_PERFIL.filter((k) => limpo[k] !== antes[k]).map((k) => [k, limpo[k]]));
  return Object.keys(mudou).length ? mudou : null;
}

/** Avisos da lei para o formulário (ao vivo), com as datas preenchidas. */
export function avisosDoFormulario(f, hoje) {
  if (!DATA.test(f.dataNascimento) || !DATA.test(f.cnhPrimeiraHabilitacao)) return [];
  return avisosDaLei(f, hoje);
}

/** Situação na lista: online, offline (com o motivo automático) ou desativado. */
export function textoDaSituacao(e) {
  if (!e.ativo) return 'Desativado';
  if (e.online) return 'Online';
  if (e.motivoOffline === 'SEM_ACEITE') return 'Offline (sem aceitar)';
  if (e.motivoOffline === 'RECUSAS') return 'Offline (recusas)';
  return 'Offline';
}

/** Hoje ("AAAA-MM-DD") em Brasília, para os avisos da lei. */
export function hojeEmBrasilia(agora = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agora);
}
