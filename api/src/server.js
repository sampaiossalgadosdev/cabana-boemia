import http from 'node:http';
import { criarApp, lerOrigensCors } from './app.js';
import { criarTempoReal } from './lib/tempoReal.js';
import { prisma } from './lib/prisma.js';
import { problemasNosSegredos } from './lib/tokens.js';
import { credenciaisApple } from './lib/apple.js';
import { emailDoTitular } from './lib/controlador.js';
import { lerHostsTaaki, origensPermitidas } from './lib/dominios.js';
import { comteleSemRota, ehProducao, lerRevisores, limitesSms, problemasNoVerificador } from './lib/verificadorTelefone.js';
import { lerRotaComtele } from './lib/comtele.js';
import { campanhaAtivada, campanhaLigada, problemaNoSegredo, problemasNaCampanha, problemasNoPagamentoOnline } from './lib/pagamentoOnline.js';
import { iniciarLimpezaDiaria } from './services/registroAcesso.service.js';
import { iniciarLimpezaDoCache, mapasPadrao } from './services/mapa.service.js';
import { iniciarFechamentoSemanal } from './services/livroRazao.service.js';
import { iniciarMonitorDePendencias } from './services/insumoDiario.service.js';
import { iniciarAvisoDeTrocaDeTurno } from './services/bairro.service.js';
import { iniciarRotinaChamados } from './services/chamado.service.js';
import { iniciarLimpezaAgora } from './services/agora.service.js';
import { iniciarFechamentoEntregadores } from './services/fechamentoEntregador.service.js';
import { conexaoMpPadrao } from './services/conexaoMp.service.js';
import { pagamentosPadrao } from './services/pagamento.service.js';

// Falha cedo: sem segredos válidos a API subiria e só quebraria no primeiro login.
const problemas = problemasNosSegredos();
if (problemas.length) {
  console.error('A API não vai iniciar. Corrija no .env (ou nas variáveis do Railway):');
  for (const p of problemas) console.error(`  - ${p}`);
  console.error(
    `Gere um valor com: node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`,
  );
  process.exit(1);
}

// Pagamento online (ou a campanha) ligado sem a chave ou o segredo: os tokens não poderiam ser
// cifrados nem lidos, nem o telefone da campanha virar hash. Não sobe.
const problemasPagamento = [...problemasNoPagamentoOnline(), ...problemasNaCampanha()];
if (problemasPagamento.length) {
  console.error('A API não vai iniciar (pagamento online):');
  for (const p of problemasPagamento) console.error(`  - ${p}`);
  console.error(`Gere a chave com: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`);
  process.exit(1);
}

// Login com celular: verificador de TESTE em produção deixaria qualquer um entrar
// com os números da lista. Não sobe (nem com outro valor inválido).
const problemasTelefone = problemasNoVerificador();
if (problemasTelefone.length) {
  console.error('A API não vai iniciar (login com celular):');
  for (const p of problemasTelefone) console.error(`  - ${p}`);
  process.exit(1);
}
if ((process.env.PHONE_VERIFIER ?? '').trim() === 'test') {
  if (ehProducao()) {
    console.warn(
      '*** ATENÇÃO: login com celular no modo TESTE EM PRODUÇÃO (PHONE_TEST_EM_PRODUCAO=sim). Quem souber um número ' +
        'e o código de PHONE_TEST_NUMBERS entra naquela conta. Apague PHONE_VERIFIER, PHONE_TEST_NUMBERS e ' +
        'PHONE_TEST_EM_PRODUCAO antes de abrir o app ao público. ***',
    );
  } else {
    console.warn('Aviso: login com celular no modo TESTE (PHONE_VERIFIER=test): só os números de PHONE_TEST_NUMBERS, sem SMS.');
  }
} else if (comteleSemRota()) {
  console.warn(
    'Aviso: PHONE_VERIFIER=comtele sem COMTELE_ROTA válida (o id da rota de envio no painel da Comtele, um número inteiro). ' +
      'O SMS fica DESLIGADO até preencher (o login com celular responde "indisponível"; o PHONE_REVISOR continua valendo).',
  );
} else if ((process.env.PHONE_VERIFIER ?? '').trim() === 'comtele') {
  const { hora, dia } = limitesSms();
  console.log(`Login com celular: SMS pela Comtele, rota ${lerRotaComtele(process.env.COMTELE_ROTA)} (limite global de ${hora} por hora e ${dia} por dia).`);
}
{
  // Só a quantidade e o que ficou de fora: nunca o número nem o código.
  const { revisores, avisos } = lerRevisores(process.env.PHONE_REVISOR);
  for (const aviso of avisos) console.warn(`Aviso: ${aviso}.`);
  if (revisores.size === 1) console.log('Login com celular: 1 número do revisor das lojas (PHONE_REVISOR) ativo, sem SMS.');
  if (revisores.size > 1) console.log(`Login com celular: ${revisores.size} números do revisor das lojas (PHONE_REVISOR) ativos, sem SMS.`);
}

if (!process.env.GOOGLE_CLIENT_ID) {
  console.warn('Aviso: GOOGLE_CLIENT_ID ausente. O login de clientes no site responde 503 até configurar.');
}
if (!credenciaisApple()) {
  console.warn(
    'Aviso: APPLE_TEAM_ID/APPLE_KEY_ID/APPLE_PRIVATE_KEY ausentes. O "Entrar com Apple" funciona, mas a exclusão de conta não revoga o login na Apple.',
  );
}

if (!emailDoTitular()) {
  console.warn('Aviso: CONTATO_TITULAR_EMAIL ausente. A política de privacidade do app fica só com o formulário como canal do titular.');
}

if (!mapasPadrao().ativo) {
  console.warn('Aviso: GOOGLE_MAPS_SERVER_KEY ausente. Sem busca de endereço no mapa (o cliente posiciona o pino) e a distância dos pedidos fica estimada.');
}

if (!campanhaAtivada()) {
  console.warn('Aviso: CAMPANHA_FRETE_GRATIS_ATIVA desligada. A campanha de frete grátis da primeira compra fica desligada.');
} else if (campanhaLigada()) {
  console.warn('Aviso: campanha de frete grátis da primeira compra LIGADA (CAMPANHA_FRETE_GRATIS_ATIVA=sim).');
}
// Cupom de lançamento (ligado pelo ADMIN na retaguarda): sem o segredo do hash do telefone, não é oferecido.
if (problemaNoSegredo('CAMPANHA_TELEFONE_SECRET') !== null) {
  console.warn('Aviso: CAMPANHA_TELEFONE_SECRET ausente ou inválido. O cupom de lançamento não é oferecido nem pode ser ligado.');
}

// Registros de acesso do cliente: apaga os de mais de 6 meses ao iniciar e a cada 24 h.
const pararLimpeza = iniciarLimpezaDiaria();
// Cache das distâncias pelas ruas: apaga o que passou de 30 dias.
const pararLimpezaMapas = iniciarLimpezaDoCache();
// Mercado Pago: renova ao iniciar e a cada 24 h os tokens das lojas que vencem em menos de 30 dias.
const pararRenovacaoMp = conexaoMpPadrao().iniciarRenovacaoDiaria();
// Pix: a cada minuto expira os pendentes com mais de 15 min e consulta os outros (webhook perdido).
const pararRotinaPagamentos = pagamentosPadrao().iniciarRotina();
// Aceite manual: ao iniciar e a cada 30 s cancela os pedidos que a loja não aceitou nem recusou em
// 15 min (estorno no pago online, cupom de volta, push ao cliente e alerta para o ADMIN).
const pararRotinaAceite = pagamentosPadrao().iniciarRotinaAceite();
// Livro-razão: de hora em hora fecha as semanas terminadas e alerta os fechamentos atrasados.
const pararFechamento = iniciarFechamentoSemanal();
// Insumos do dia: avisa a loja quando uma pendência começa (início de turno, a cada minuto;
// mudança na retaguarda, na hora).
const monitorInsumos = iniciarMonitorDePendencias();
// Taxa por turno: na troca de turno avisa o PDV das lojas com taxa por turno (recarrega os bairros).
const avisoTrocaDeTurno = iniciarAvisoDeTrocaDeTurno();
// Entregadores (chamado): a cada minuto, alerta do chamado sem aceite no tempo máximo, o
// "chamado disponível" de cada online e o offline de quem passou do tempo sem aceitar.
const pararRotinaEntregadores = iniciarRotinaChamados();
// Entregadores (Etapa 4): ao iniciar e a cada 5 min, fecha o dia (03:00 a 03:00) de cada um que já
// terminou; servidor fora às 3h = fecha quando voltar. Idempotente.
const pararFechamentoEntregadores = iniciarFechamentoEntregadores();
// Agora (stories das lojas): de hora em hora apaga as fotos vencidas (as denunciadas ou removidas,
// 30 dias depois de sair do ar).
const pararLimpezaAgora = iniciarLimpezaAgora();

const porta = Number(process.env.PORT) || 3000;
const app = criarApp();
const servidor = http.createServer(app);
const io = criarTempoReal(servidor, {
  corsOrigins: origensPermitidas(lerOrigensCors(process.env.CORS_ORIGINS), lerHostsTaaki(process.env.TAAKI_HOSTS)),
});

servidor.listen(porta, () => {
  console.log(`API ouvindo na porta ${porta}`);
});

function encerrar(sinal) {
  console.log(`${sinal} recebido, encerrando...`);
  pararLimpeza();
  pararLimpezaMapas();
  pararRenovacaoMp();
  pararRotinaPagamentos();
  pararRotinaAceite();
  pararFechamento();
  monitorInsumos.parar();
  avisoTrocaDeTurno.parar();
  pararRotinaEntregadores();
  pararFechamentoEntregadores();
  pararLimpezaAgora();
  // io.close desconecta os sockets e fecha também o servidor HTTP.
  io.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', () => encerrar('SIGINT'));
process.on('SIGTERM', () => encerrar('SIGTERM'));
