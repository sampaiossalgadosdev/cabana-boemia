import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { storeDeLimite } from '../lib/limiteNoBanco.js';

/**
 * Rate limit do login por IP + email. Só tentativas que falham contam
 * (o balcão tem um IP só para todas as atendentes).
 * Depende de app.set('trust proxy', 1) para ler o IP real atrás do Railway.
 */
export function criarLimitadorLogin({ limite = 10, janelaMs = 15 * 60 * 1000 } = {}) {
  return rateLimit({
    store: storeDeLimite('login:'),
    windowMs: janelaMs,
    limit: limite,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      return `${ipKeyGenerator(req.ip)}|${email}`;
    },
    handler: (req, res) => {
      res.status(429).json({
        erro: {
          mensagem: 'Muitas tentativas de login. Aguarde alguns minutos.',
          codigo: 'MUITAS_TENTATIVAS',
        },
      });
    },
  });
}

/** Troca da própria senha: 5 senhas atuais erradas por usuário em 15 min (só falhas contam). */
export function criarLimitadorTrocaSenha({ limite = 5, janelaMs = 15 * 60 * 1000 } = {}) {
  return rateLimit({
    store: storeDeLimite('troca-senha:'),
    windowMs: janelaMs,
    limit: limite,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `usuario:${req.usuario?.id ?? ipKeyGenerator(req.ip)}`,
    handler: (req, res) => {
      res.status(429).json({ erro: { mensagem: 'Muitas tentativas. Aguarde alguns minutos.', codigo: 'MUITAS_TENTATIVAS' } });
    },
  });
}

/**
 * Rate limit de /cliente/auth/* (login Google/Apple, renovar e sair) por IP.
 * Só falhas contam (token inválido, refresh recusado): clientes atrás do mesmo
 * IP da operadora (CGNAT) não se atrapalham em logins normais.
 */
export function criarLimitadorAuthCliente({ limite = 20, janelaMs = 15 * 60 * 1000 } = {}) {
  return rateLimit({
    store: storeDeLimite('auth-cliente:'),
    windowMs: janelaMs,
    limit: limite,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(req.ip),
    handler: (req, res) => {
      res.status(429).json({
        erro: { mensagem: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.', codigo: 'MUITAS_TENTATIVAS' },
      });
    },
  });
}

/**
 * Troca do telefone no perfil (PUT /cliente/me): até 5 números diferentes por conta por hora. O 409
 * TELEFONE_EM_USO diz se um número já tem conta; sem limite, uma conta testava números em lote
 * (auditoria de segurança, 14/12/2026). Mudar só o nome (o mesmo telefone) não conta. Na memória.
 * `normalizar`: o telefone do corpo → 11 dígitos (o mesmo do schema), ou null.
 */
export function criarLimitadorTrocaTelefone({ limite = 5, janelaMs = 60 * 60 * 1000, normalizar } = {}) {
  return rateLimit({
    windowMs: janelaMs,
    limit: limite,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: (req) => {
      const novo = normalizar(req.body?.telefone);
      return !novo || novo === req.cliente?.telefone;
    },
    keyGenerator: (req) => `cliente:${req.cliente?.id}`,
    handler: (req, res) => {
      res.status(429).json({
        erro: { mensagem: 'Muitas trocas de telefone. Aguarde e tente de novo mais tarde.', codigo: 'MUITAS_TENTATIVAS' },
      });
    },
  });
}

/** Segundos até o limitador liberar (para o app mostrar o contador). */
const segundosParaLiberar = (req) =>
  Math.max(1, Math.ceil(((req.rateLimit?.resetTime?.getTime?.() ?? Date.now()) - Date.now()) / 1000));

const recusa = (status, mensagem, codigo) => (req, res) =>
  res.status(status).json({ erro: { mensagem, codigo, detalhes: { segundos: segundosParaLiberar(req) } } });

/**
 * Limites do login com celular (mesmo express-rate-limit do login):
 * - `reenvio`: um código por número a cada 60 s;
 * - `porHora`: até 3 códigos por número por hora;
 * - `porIp`: até 10 pedidos de código por IP por hora (qualquer resposta conta);
 * - `errosCodigo`: até 5 códigos errados por número em 15 min (contra adivinhar o código).
 * Por número = a chave é o celular normalizado; número inválido não entra aqui
 * (a rota recusa). Envio que falhou (ex.: número fora da lista de teste) não
 * gasta o limite do número. Os contadores ficam no banco (valem para todas as instâncias e
 * depois de um deploy; auditoria de 14/12/2026).
 * `normalizar`: celular → chave (o mesmo do controller).
 */
export function criarLimitadoresTelefone(
  normalizar,
  {
    reenvioMs = 60 * 1000,
    enviosPorHora = 3,
    janelaEnviosMs = 60 * 60 * 1000,
    enviosPorIp = 10,
    janelaIpMs = 60 * 60 * 1000,
    errosPorNumero = 5,
    janelaErrosMs = 15 * 60 * 1000,
  } = {},
) {
  const numero = (req) => normalizar(req.body?.telefone);
  const porNumero = (prefixo, opcoes) =>
    rateLimit({
      store: storeDeLimite(prefixo),
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      skip: (req) => !numero(req),
      keyGenerator: (req) => numero(req),
      ...opcoes,
    });

  return {
    porIp: rateLimit({
      store: storeDeLimite('tel-ip:'),
      windowMs: janelaIpMs,
      limit: enviosPorIp,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      keyGenerator: (req) => ipKeyGenerator(req.ip),
      handler: recusa(429, 'Muitos pedidos de código a partir desta rede. Aguarde e tente de novo.', 'MUITAS_TENTATIVAS'),
    }),
    reenvio: porNumero('tel-reenvio:', {
      windowMs: reenvioMs,
      limit: 1,
      skipFailedRequests: true,
      handler: recusa(429, 'Aguarde para pedir outro código.', 'AGUARDE_REENVIO'),
    }),
    porHora: porNumero('tel-hora:', {
      windowMs: janelaEnviosMs,
      limit: enviosPorHora,
      skipFailedRequests: true,
      handler: recusa(429, 'Você já pediu 3 códigos para este número na última hora. Tente mais tarde.', 'MUITOS_ENVIOS'),
    }),
    errosCodigo: porNumero('tel-erros:', {
      windowMs: janelaErrosMs,
      limit: errosPorNumero,
      skipSuccessfulRequests: true,
      handler: recusa(429, 'Muitas tentativas com código errado. Aguarde alguns minutos e peça um código novo.', 'MUITAS_TENTATIVAS'),
    }),
  };
}
