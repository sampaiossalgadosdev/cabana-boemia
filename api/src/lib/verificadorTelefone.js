import { timingSafeEqual } from 'node:crypto';
import { normalizarTelefone } from '@restaurante/shared/telefone';
import { ErroHttp } from './erros.js';
import { chaveComteleValida, criarEnviadorComtele, lerRotaComtele } from './comtele.js';
import { problemaNoSegredo } from './pagamentoOnline.js';
import { LIMITE_DIA_PADRAO, LIMITE_HORA_PADRAO, criarVerificadorSms } from '../services/verificacaoSms.service.js';

/**
 * Verificador de telefone do login com celular (plugável).
 *
 * Interface (o que a rota usa; cada provedor implementa a mesma):
 *   enviarCodigo(telefone: string) → Promise<void>
 *   conferirCodigo(telefone: string, codigo: string) → Promise<boolean>
 * `telefone` sempre no formato +55DDD9XXXXXXXX (E.164). Erro de envio = ErroHttp.
 *
 * PHONE_VERIFIER escolhe a implementação:
 *   vazio/ausente → desligado (todo envio responde "indisponível");
 *   "test"        → números e códigos fixos de PHONE_TEST_NUMBERS, sem SMS.
 *                   Em produção a API NÃO sobe, a menos que PHONE_TEST_EM_PRODUCAO=sim
 *                   (liberação explícita para a fase de testes no Railway; apagar
 *                   antes de abrir o app ao público).
 *   "comtele"     → SMS de verdade pela Comtele (rota nacional); a API gera e confere o código
 *                   (services/verificacaoSms.service.js). Exige COMTELE_API_KEY e SMS_CODIGO_SECRET;
 *                   SMS_LIMITE_HORA/SMS_LIMITE_DIA opcionais (60/300). COMTELE_ROTA (id da rota no
 *                   painel novo) não tem padrão: sem ela a API sobe com um aviso no log e o SMS
 *                   fica desligado (o PHONE_REVISOR continua valendo).
 *
 * PHONE_REVISOR ("+55DDD9XXXXXXXX:123456", um número só) vale com QUALQUER verificador (inclusive
 * desligado): o revisor do Google Play e da Apple entra com esse número e esse código, sem SMS.
 * Só aquele número; os limites de tentativas das rotas valem para ele também.
 */

export const VERIFICADORES = ['test', 'comtele'];

/** "43999990000" (como o banco guarda) → "+5543999990000". */
export const paraE164 = (digitos) => `+55${digitos}`;

/**
 * Celular do Brasil em qualquer formatação → "+55" + DDD + 9 dígitos, ou null.
 * A regra do celular (DDD em uso, 9 na frente) é a do shared, a mesma do site.
 */
export function telefoneE164(valor) {
  const d = normalizarTelefone(valor);
  return d ? paraE164(d) : null;
}

/** Produção = NODE_ENV=production (Railway) ou o ambiente "production" que o Railway injeta. */
export function ehProducao(env = process.env) {
  // Sem diferenciar maiúsculas nem espaços: "Production" não pode desligar as travas de produção.
  const eh = (v) => String(v ?? '').trim().toLowerCase() === 'production';
  return eh(env.NODE_ENV) || eh(env.RAILWAY_ENVIRONMENT_NAME);
}

/**
 * PHONE_TEST_NUMBERS = "+5543999990001:123456,+5543999990002:654321".
 * @returns {{ numeros: Map<string, string>, problemas: string[] }}
 */
export function lerNumerosDeTeste(texto = '') {
  const numeros = new Map();
  const problemas = [];
  for (const parte of String(texto).split(',').map((p) => p.trim()).filter(Boolean)) {
    const [numero, codigo, ...resto] = parte.split(':').map((p) => p.trim());
    const tel = /^\+55\d{11}$/.test(numero ?? '') ? telefoneE164(numero) : null;
    if (!tel || resto.length) problemas.push(`PHONE_TEST_NUMBERS: "${numero ?? ''}" não é um celular +55 + DDD + 9 dígitos`);
    else if (!/^\d{6}$/.test(codigo ?? '')) problemas.push(`PHONE_TEST_NUMBERS: o código de ${tel} precisa ter 6 números`);
    else numeros.set(tel, codigo);
  }
  return { numeros, problemas };
}

/** Liberação explícita do verificador de teste em produção (fase de testes). Só "sim" vale. */
export const testeLiberadoEmProducao = (env = process.env) => (env.PHONE_TEST_EM_PRODUCAO ?? '').trim().toLowerCase() === 'sim';

/**
 * PHONE_REVISOR = "+5543999990009:123456" (um número só).
 * @returns {{ revisor: { telefone: string, codigo: string } | null, problema: string | null }}
 */
export function lerRevisor(texto = '') {
  const t = String(texto ?? '').trim();
  if (!t) return { revisor: null, problema: null };
  const { numeros, problemas } = lerNumerosDeTeste(t);
  if (problemas.length) return { revisor: null, problema: problemas[0].replace('PHONE_TEST_NUMBERS', 'PHONE_REVISOR') };
  if (numeros.size !== 1 || t.includes(',')) return { revisor: null, problema: 'PHONE_REVISOR aceita um número só (+55DDD9XXXXXXXX:123456)' };
  const [[telefone, codigo]] = numeros;
  return { revisor: { telefone, codigo }, problema: null };
}

/** Limite global opcional (inteiro positivo; vazio = padrão). */
function lerLimite(env, nome, padrao) {
  const v = String(env[nome] ?? '').trim();
  if (!v) return { valor: padrao, problema: null };
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n <= 100000
    ? { valor: n, problema: null }
    : { valor: padrao, problema: `${nome}="${v}" precisa ser um número inteiro de 1 a 100000` };
}

export const limitesSms = (env = process.env) => ({
  hora: lerLimite(env, 'SMS_LIMITE_HORA', LIMITE_HORA_PADRAO).valor,
  dia: lerLimite(env, 'SMS_LIMITE_DIA', LIMITE_DIA_PADRAO).valor,
});

/** Problemas do modo comtele (credenciais, segredo do código, limites). */
function problemasDaComtele(env) {
  const problemas = [];
  if (!chaveComteleValida(env.COMTELE_API_KEY)) {
    problemas.push('COMTELE_API_KEY ausente ou inválida (a chave de API do painel da Comtele, formato XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX)');
  }
  const segredo = problemaNoSegredo('SMS_CODIGO_SECRET', env);
  if (segredo) problemas.push(segredo);
  else if (env.CAMPANHA_TELEFONE_SECRET && env.CAMPANHA_TELEFONE_SECRET === env.SMS_CODIGO_SECRET) {
    problemas.push('SMS_CODIGO_SECRET precisa ser diferente de CAMPANHA_TELEFONE_SECRET');
  }
  for (const [nome, padrao] of [['SMS_LIMITE_HORA', LIMITE_HORA_PADRAO], ['SMS_LIMITE_DIA', LIMITE_DIA_PADRAO]]) {
    const { problema } = lerLimite(env, nome, padrao);
    if (problema) problemas.push(problema);
  }
  return problemas.map((p) => `${p} (obrigatório com PHONE_VERIFIER=comtele)`);
}

/**
 * Motivos para a API não subir por causa do verificador (lista vazia = ok).
 * A trava principal: PHONE_VERIFIER=test em produção sem PHONE_TEST_EM_PRODUCAO=sim.
 */
export function problemasNoVerificador(env = process.env) {
  const qual = (env.PHONE_VERIFIER ?? '').trim();
  const { problema: revisor } = lerRevisor(env.PHONE_REVISOR);
  if (revisor) return [revisor];
  if (!qual) return [];
  if (!VERIFICADORES.includes(qual)) {
    return [`PHONE_VERIFIER="${qual}" não existe (use: ${VERIFICADORES.join(', ')}; vazio = login com celular desligado)`];
  }
  if (qual === 'comtele') return problemasDaComtele(env);
  if (qual === 'test' && ehProducao(env) && !testeLiberadoEmProducao(env)) {
    return [
      'PHONE_VERIFIER=test é só para desenvolvimento: em produção qualquer um entraria com os números de teste. ' +
        'Apague a variável (ou, só na fase de testes, libere de propósito com PHONE_TEST_EM_PRODUCAO=sim).',
    ];
  }
  const { numeros, problemas } = lerNumerosDeTeste(env.PHONE_TEST_NUMBERS);
  if (problemas.length) return problemas;
  if (!numeros.size) return ['PHONE_VERIFIER=test sem números: preencha PHONE_TEST_NUMBERS (ex.: +5543999990001:123456)'];
  return [];
}

const indisponivel = () =>
  new ErroHttp(503, 'Verificação por SMS ainda não disponível. Entre com Google ou Apple.', { codigo: 'SMS_INDISPONIVEL' });

const mesmoCodigo = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Verificador de TESTE: só os números da lista, cada um com o seu código fixo. Nada é enviado. */
export function criarVerificadorTeste(numeros) {
  return {
    nome: 'test',
    async enviarCodigo(telefone) {
      if (!numeros.has(telefone)) throw indisponivel();
    },
    async conferirCodigo(telefone, codigo) {
      const certo = numeros.get(telefone);
      return Boolean(certo) && mesmoCodigo(certo, codigo);
    },
  };
}

/** Sem verificador configurado: o login com celular responde "indisponível". */
export const verificadorDesligado = {
  nome: 'desligado',
  async enviarCodigo() {
    throw indisponivel();
  },
  async conferirCodigo() {
    throw indisponivel();
  },
};

/**
 * Número do revisor das lojas (PHONE_REVISOR) por cima de qualquer verificador: aquele número
 * não manda SMS e confere com o código fixo; os outros seguem para o verificador de baixo.
 */
export function comRevisor(verificador, revisor) {
  if (!revisor) return verificador;
  return {
    nome: verificador.nome,
    // O app usa para prender o número à conta de demonstração (cliente.controller).
    numeroDoRevisor: revisor.telefone,
    async enviarCodigo(telefone, opcoes) {
      if (telefone === revisor.telefone) return;
      return verificador.enviarCodigo(telefone, opcoes);
    },
    async conferirCodigo(telefone, codigo) {
      if (telefone === revisor.telefone) return mesmoCodigo(revisor.codigo, codigo);
      return verificador.conferirCodigo(telefone, codigo);
    },
  };
}

/** PHONE_VERIFIER=comtele sem COMTELE_ROTA válida: o SMS fica desligado (aviso no log de início). */
export const comteleSemRota = (env = process.env) => (env.PHONE_VERIFIER ?? '').trim() === 'comtele' && !lerRotaComtele(env.COMTELE_ROTA);

/** Qual modo está valendo (para /publico/app e os avisos do server.js): 'test' | 'comtele' | null. */
export function modoDoVerificador(env = process.env) {
  if (problemasNoVerificador(env).length || comteleSemRota(env)) return null;
  const qual = (env.PHONE_VERIFIER ?? '').trim();
  return VERIFICADORES.includes(qual) ? qual : null;
}

/**
 * O verificador do ambiente. Configuração inválida (inclusive "test" em
 * produção) cai no desligado: o server.js já recusou subir antes de chegar aqui.
 * @param {{ fetch?: typeof fetch }} [opcoes] (testes: a Comtele falsa)
 */
export function criarVerificadorTelefone(env = process.env, { fetch } = {}) {
  if (problemasNoVerificador(env).length) return verificadorDesligado;
  const { revisor } = lerRevisor(env.PHONE_REVISOR);
  const qual = (env.PHONE_VERIFIER ?? '').trim();
  let base = verificadorDesligado;
  if (qual === 'test') base = criarVerificadorTeste(lerNumerosDeTeste(env.PHONE_TEST_NUMBERS).numeros);
  if (qual === 'comtele' && !comteleSemRota(env)) {
    const limites = limitesSms(env);
    base = criarVerificadorSms({
      segredo: env.SMS_CODIGO_SECRET,
      enviarSms: criarEnviadorComtele({ apiKey: env.COMTELE_API_KEY.trim(), rota: lerRotaComtele(env.COMTELE_ROTA), ...(fetch && { fetch }) }),
      limiteHora: limites.hora,
      limiteDia: limites.dia,
    });
  }
  return comRevisor(base, revisor);
}
