/**
 * Cliente HTTP da API (adaptado de site/src/lib/api.js). No site a base é
 * relativa (mesmo domínio); no app é absoluta: EXPO_PUBLIC_API_URL (endereço
 * do servidor, sem /api) ou o de produção. Sem React Native aqui: testado no
 * Node com um fetch falso.
 */
import { itensDoCorpo } from '../logica/pedido.js';

export const SERVIDOR_PADRAO = 'https://api.taakidelivery.com.br';

/** Tempo máximo de uma requisição (o fetch do React Native não tem limite próprio). */
export const TEMPO_LIMITE_MS = 15_000;

/**
 * "https://x.com.br/" ou "https://x.com.br/api" → "https://x.com.br/api".
 * Vazio/ausente = produção.
 */
export function baseDaApi(servidor) {
  const limpo = String(servidor ?? '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/api$/, '');
  return `${limpo || SERVIDOR_PADRAO}/api`;
}

// O Expo só troca o valor no build com a escrita literal `process.env.EXPO_PUBLIC_...`.
export const BASE = baseDaApi(process.env.EXPO_PUBLIC_API_URL);

/**
 * 400 JSON_INVALIDO: um texto do corpo tem byte nulo ou meio emoji (auditoria de segurança de
 * 14/12/2026). A API responde só "JSON inválido"; a tela mostra o que fazer.
 */
export const MENSAGEM_JSON_INVALIDO =
  'Algum texto tem um caractere que não dá para enviar (por exemplo, um emoji cortado). Apague esse trecho e tente de novo.';

/** Erro HTTP da API: `status` e `codigo` vêm de `{ erro: { mensagem, codigo, detalhes } }`. */
export class ErroApi extends Error {
  constructor(status, { mensagem, codigo, detalhes } = {}) {
    super(codigo === 'JSON_INVALIDO' ? MENSAGEM_JSON_INVALIDO : mensagem || `Erro ${status}`);
    this.name = 'ErroApi';
    this.status = status;
    this.codigo = codigo;
    this.detalhes = detalhes;
  }
}

/**
 * Identificação do app em toda requisição à API (X-App-Build e X-App-Plataforma): o número de build
 * do binário e android/ios. Injetada por src/plataforma.js (aqui não há React Native). A API só
 * aceita, sem gravar nem recusar nada.
 */
let cabecalhosDoApp = {};
export function usarIdentidadeDoApp({ build, plataforma } = {}) {
  const c = {};
  if (build) c['x-app-build'] = String(build);
  if (plataforma) c['x-app-plataforma'] = plataforma;
  cabecalhosDoApp = c;
}

/** Sem resposta do servidor (sem internet, DNS, tempo esgotado): não é ErroApi nem cancelamento nosso. */
export const ehErroDeRede = (erro) => Boolean(erro) && !(erro instanceof ErroApi) && erro.name !== 'AbortError';

/**
 * AbortController que cancela no tempo limite OU quando o `signal` de quem
 * chamou cancelar. Tempo esgotado vira TypeError (erro de rede), não AbortError.
 */
function comTempoLimite(signal, ms) {
  const controle = new AbortController();
  let esgotou = false;
  const timer = setTimeout(() => {
    esgotou = true;
    controle.abort();
  }, ms);
  const repassar = () => controle.abort();
  if (signal?.aborted) controle.abort();
  else signal?.addEventListener?.('abort', repassar);
  return {
    signal: controle.signal,
    esgotou: () => esgotou,
    fim: () => {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', repassar);
    },
  };
}

/**
 * fetch + JSON. Lança ErroApi (status ≠ 2xx) ou o erro de rede.
 * `semCache`: as rotas públicas mandam `Cache-Control: max-age=15`; o cache
 * HTTP do aparelho (NSURLCache no iOS) devolveria o preço antigo numa recarga
 * forçada e a conciliação desfaria o preço novo. Vai `cache: 'no-cache'` e o
 * cabeçalho equivalente (o fetch do RN nem sempre respeita a opção).
 */
export async function requisitar(
  metodo,
  rota,
  { corpo, token, loja, signal, semCache = false, fetch: f = globalThis.fetch, tempoLimiteMs = TEMPO_LIMITE_MS } = {},
) {
  const headers = { accept: 'application/json', ...cabecalhosDoApp };
  if (corpo !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  // ADMIN na área da loja: a loja escolhida (a API usa a do cadastro para o DONO).
  if (token && loja) headers['x-loja'] = loja;
  if (semCache) {
    headers['cache-control'] = 'no-cache';
    headers.pragma = 'no-cache';
  }
  const limite = comTempoLimite(signal, tempoLimiteMs);
  let res;
  let texto;
  try {
    res = await f(`${BASE}${rota}`, {
      method: metodo,
      headers,
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: limite.signal,
      ...(semCache ? { cache: 'no-cache' } : {}),
    });
    texto = await res.text();
  } catch (erro) {
    if (limite.esgotou()) throw new TypeError('Tempo esgotado esperando o servidor');
    throw erro;
  } finally {
    limite.fim();
  }
  let dados = null;
  try {
    dados = texto ? JSON.parse(texto) : null;
  } catch {
    // corpo não-JSON (ex.: proxy fora do ar)
  }
  if (!res.ok) throw new ErroApi(res.status, dados?.erro);
  return dados;
}

/**
 * GET /publico/cardapio. `forcar`: ignora o cache HTTP (a API acabou de dizer
 * que o cardápio mudou, ou o cliente pediu "Tentar de novo").
 */
export const buscarCardapio = (signal, { forcar = false, fetch } = {}) =>
  requisitar('GET', '/publico/cardapio', { signal, semCache: forcar, fetch });

// ───── Multi-loja: vitrine e rotas por loja (slug) ─────

/** GET /publico/lojas → { lojas: [{ slug, nome, descricao, logoUrl, corPrimaria, corTexto, corFundo, aberta, proximaAbertura }] } */
// Vitrine. Com o token do cliente (se houver): a conta de demonstração do revisor das lojas de apps
// vê também a loja escondida em que ela pode pedir; para os outros a lista é a mesma.
export const buscarLojas = (signal, { forcar = false, fetch, token } = {}) =>
  requisitar('GET', '/publico/lojas', { signal, semCache: forcar, fetch, token });

const daLoja = (slug, rota) => `/publico/lojas/${encodeURIComponent(slug)}/${rota}`;

/** GET /publico/lojas/:slug/cardapio (mesmo formato do /publico/cardapio). */
export const buscarCardapioDaLoja = (slug, signal, { forcar = false, fetch } = {}) =>
  requisitar('GET', daLoja(slug, 'cardapio'), { signal, semCache: forcar, fetch });

/** GET /publico/lojas/:slug/config → { nome, slug, logoUrl, corPrimaria, corTexto, whatsapp, razaoSocial, documento, endereco, freteGratis, ... } */
export const buscarConfigDaLoja = (slug, signal, { forcar = false, fetch } = {}) =>
  requisitar('GET', daLoja(slug, 'config'), { signal, semCache: forcar, fetch });

/** GET /publico/lojas/:slug/bairros → { bairros: [{ id, nome, taxaCentavos }] } (onde a loja entrega) */
export const buscarBairrosDaLoja = (slug) => requisitar('GET', daLoja(slug, 'bairros'));

/** GET /publico/bairros-da-cidade → { bairros: [{ id, nome }] } (endereço vale para qualquer loja) */
export const buscarBairrosDaCidade = () => requisitar('GET', '/publico/bairros-da-cidade');

/** GET /publico/config → { nome, whatsapp, googleClientId, freteGratis } */
export const buscarConfig = () => requisitar('GET', '/publico/config');

/** GET /publico/bairros → { bairros: [{ id, nome, taxaCentavos }] } */
export const buscarBairros = () => requisitar('GET', '/publico/bairros');

/** GET /publico/anuncios → { anuncios: [{ id, anunciante, imagemUrl, destino: { tipo: 'LOJA', slug, nome } | { tipo: 'LINK', url } }] } */
export const buscarAnuncios = (signal, { forcar = false, fetch } = {}) => requisitar('GET', '/publico/anuncios', { signal, semCache: forcar, fetch });
/** POST /publico/anuncios/eventos { eventos: [{ anuncioId, local, dia, exibicoes, cliques }] } → { aceitos } (só contagens). */
export const enviarEventosAnuncios = (eventos, { fetch } = {}) => requisitar('POST', '/publico/anuncios/eventos', { corpo: { eventos }, fetch });

/** GET /publico/app → { plataforma, contato, documentos: { versao, ... } } (tela "Sobre" e aceite dos termos) */
export const buscarDadosDoApp = () => requisitar('GET', '/publico/app');

/**
 * Controle de atualizações: GET /publico/app/atualizacao?plataforma= → { plataforma, modo,
 * buildMinimo, buildRecente, mensagem, linkLoja }. Tempo curto (4 s): o app nunca espera por ela.
 */
export const buscarAtualizacao = (plataforma, { fetch, tempoLimiteMs = 4_000 } = {}) =>
  requisitar('GET', `/publico/app/atualizacao?plataforma=${encodeURIComponent(plataforma)}`, { semCache: true, fetch, tempoLimiteMs });

// ───── Cliente (login, pedidos e perfil entram no próximo passo do app) ─────

/**
 * POST /cliente/auth/google → { token, refreshToken, cliente } (o app sempre pede o refresh).
 * `aceite` = versão dos termos/política marcada na tela de entrada.
 */
export const entrarComGoogle = (credential, { aceite } = {}) =>
  requisitar('POST', '/cliente/auth/google', { corpo: { credential, refresh: true, ...(aceite ? { aceite } : {}) } });

/** POST /cliente/auth/apple → { token, refreshToken, cliente }. `nonce` = o bruto (a Apple recebeu o SHA-256). */
export const entrarComApple = ({ identityToken, nonce, nome, aceite }) =>
  requisitar('POST', '/cliente/auth/apple', {
    corpo: { identityToken, nonce, refresh: true, ...(nome ? { nome } : {}), ...(aceite ? { aceite } : {}) },
  });

/**
 * POST /cliente/auth/telefone/enviar { telefone } → { enviado, telefone, reenviarEmSegundos }.
 * Erros: 400 TELEFONE_INVALIDO, 503 SMS_INDISPONIVEL, 429 AGUARDE_REENVIO | MUITOS_ENVIOS | MUITAS_TENTATIVAS (detalhes.segundos).
 */
export const enviarCodigoTelefone = (telefone) => requisitar('POST', '/cliente/auth/telefone/enviar', { corpo: { telefone } });

/** POST /cliente/auth/telefone/entrar → { token, refreshToken, cliente } (401 CODIGO_INVALIDO; mesma sessão do Google). */
export const entrarComTelefone = ({ telefone, codigo, aceite }) =>
  requisitar('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone, codigo, refresh: true, ...(aceite ? { aceite } : {}) } });

/** POST /cliente/aceite { versao } → { cliente } (409 VERSAO_DESATUALIZADA se a versão mudou) */
export const aceitarTermos = (token, versao) => requisitar('POST', '/cliente/aceite', { token, corpo: { versao } });

/** PUT /cliente/marketing { aceito } → { cliente } (consentimento opcional e revogável) */
export const definirMarketing = (token, aceito) => requisitar('PUT', '/cliente/marketing', { token, corpo: { aceito } });

/**
 * GET /cliente/cupom-lancamento → { cupom: { nome, percentual, tetoCentavos, restanteCentavos } | null,
 * verificarTelefone } (cupom de lançamento: a sacola mostra a prévia; o checkout usa a prévia da API).
 */
export const buscarCupomLancamento = (token) => requisitar('GET', '/cliente/cupom-lancamento', { token });

/** GET /cliente/cupons → { cupons } (a carteira da aba "Cupons"). */
export const listarCupons = (token) => requisitar('GET', '/cliente/cupons', { token });

/** POST /cliente/cupons { codigo } → 201 { cupom } (os primeiros que digitarem levam). */
export const resgatarCupom = (token, codigo) => requisitar('POST', '/cliente/cupons', { token, corpo: { codigo } });

/** POST /cliente/auth/renovar → { token, refreshToken, cliente } (o refresh usado deixa de valer). */
export const renovarSessao = (refreshToken) => requisitar('POST', '/cliente/auth/renovar', { corpo: { refreshToken } });

/** POST /cliente/auth/sair → 204 (revoga o refresh). */
export const sairDaSessao = (refreshToken) => requisitar('POST', '/cliente/auth/sair', { corpo: { refreshToken } });

/** DELETE /cliente/me → { excluido, pedidosAnonimizados, appleRevogado } */
export const excluirConta = (token, { appleAuthorizationCode } = {}) =>
  requisitar('DELETE', '/cliente/me', { token, corpo: appleAuthorizationCode ? { appleAuthorizationCode } : {} });

/** GET /cliente/me → { cliente } */
export const buscarCliente = (token) => requisitar('GET', '/cliente/me', { token });

/** PUT /cliente/me → { cliente } */
export const salvarPerfil = (token, { nome, telefone }) =>
  requisitar('PUT', '/cliente/me', { token, corpo: { nome, telefone } });

/** GET /cliente/enderecos → { enderecos } */
export const listarEnderecos = (token) => requisitar('GET', '/cliente/enderecos', { token });

/** POST /cliente/enderecos → { endereco } */
export const criarEndereco = (token, dados) => requisitar('POST', '/cliente/enderecos', { token, corpo: dados });

/** PUT /cliente/enderecos/:id → { endereco } */
export const atualizarEndereco = (token, id, dados) =>
  requisitar('PUT', `/cliente/enderecos/${id}`, { token, corpo: dados });

/**
 * POST /cliente/mapa/geocodificar { rua, numero, bairroId } → { pin, aproximado, motivo }.
 * A busca é pelo servidor (a chave do Geocoding nunca vem ao app); sem pino = posicionar à mão.
 */
export const geocodificarEndereco = (token, { rua, numero, bairroId }) =>
  requisitar('POST', '/cliente/mapa/geocodificar', { token, corpo: { rua, numero, bairroId } });

/** DELETE /cliente/enderecos/:id → 204 */
export const removerEndereco = (token, id) => requisitar('DELETE', `/cliente/enderecos/${id}`, { token });

/**
 * POST /cliente/pedidos → { pedido } (201 criado; 200 = mesma chave, pedido já existia).
 * Pix pelo app: → { pedido (AGUARDANDO_PAGAMENTO), pagamento: { status, qrCode, qrCodeBase64, expiraEm } }.
 */
export const enviarPedido = (token, corpo) => requisitar('POST', '/cliente/pedidos', { token, corpo });

/** POST /cliente/pedidos/previa → { previa } (taxa da área ou da tabela do Taaki, frete grátis, campanha, formas). */
export const buscarPrevia = (token, { itens, enderecoId, retirarNoBalcao = false, lojaSlug, cupomId = null }) =>
  requisitar('POST', '/cliente/pedidos/previa', {
    token,
    corpo: {
      origem: 'APP',
      ...(lojaSlug ? { lojaSlug } : {}),
      // Retirada no balcão: sem endereço (a loja precisa aceitar retirada).
      ...(retirarNoBalcao ? { retirarNoBalcao: true } : { enderecoId }),
      // Os mesmos itens do pedido (com os adicionais): a prévia tem de bater com o total do envio.
      itens: itensDoCorpo(itens),
      // Cupom da carteira (aba "Cupons") escolhido na sacola.
      ...(cupomId != null ? { cupomId } : {}),
    },
  });

/** GET /cliente/pedidos/:id/pagamento → { pedido, pagamento } (a tela do Pix consulta a cada 5 s). */
export const situacaoDoPagamento = (token, pedidoId) => requisitar('GET', `/cliente/pedidos/${pedidoId}/pagamento`, { token });

/**
 * "Escolher outra forma de pagamento" (cartão): desiste do pedido que espera o pagamento → { pedido, pagamento }.
 * Pago no último segundo: volta aprovado.
 */
export const desistirDoPagamento = (token, pedidoId) => requisitar('POST', `/cliente/pedidos/${pedidoId}/desistir-pagamento`, { token });

/** Cancela o pedido pago online que a loja ainda não aceitou (o valor volta pelo Mercado Pago). */
export const cancelarPedido = (token, pedidoId) => requisitar('POST', `/cliente/pedidos/${pedidoId}/cancelar`, { token });

/** PUT /cliente/email → { cliente } (e-mail do pagador do Pix, pedido uma vez). */
export const salvarEmail = (token, email) => requisitar('PUT', '/cliente/email', { token, corpo: { email } });

/** Verificar o telefone da conta logada (frete grátis da primeira compra): manda o código. */
export const enviarCodigoDaConta = (token, telefone) => requisitar('POST', '/cliente/telefone/enviar', { token, corpo: { telefone } });

/** Confere o código e marca o telefone da conta como verificado → { cliente }. */
export const verificarTelefoneDaConta = (token, { telefone, codigo }) =>
  requisitar('POST', '/cliente/telefone/verificar', { token, corpo: { telefone, codigo, refresh: true } });

/** POST /cliente/sair-de-todos → 204: derruba a conta em todos os aparelhos (e no site), inclusive este. */
export const sairDeTodos = (token) => requisitar('POST', '/cliente/sair-de-todos', { token });

/** GET /cliente/pedidos/ultimo?lojaSlug → { pedido | null } (o último daquela loja) */
export const buscarUltimoPedido = (token, lojaSlug) =>
  requisitar('GET', `/cliente/pedidos/ultimo${lojaSlug ? `?lojaSlug=${encodeURIComponent(lojaSlug)}` : ''}`, { token });

/** GET /cliente/pedidos → { pedidos, proximo } (mais novo primeiro; `proximo` pagina) */
export const listarPedidos = (token, antesDeId) =>
  requisitar('GET', `/cliente/pedidos${antesDeId ? `?antesDeId=${antesDeId}` : ''}`, { token });

/** GET /cliente/pedidos/:id → { pedido } (acompanhamento do pedido: aceite manual da loja). */
export const obterPedido = (token, pedidoId) => requisitar('GET', `/cliente/pedidos/${pedidoId}`, { token });

/** PUT /cliente/aparelho { token, plataforma } (204): push do pedido (aceito, recusado, prazo). */
export const registrarAparelhoCliente = (token, { tokenPush, plataforma }) =>
  requisitar('PUT', '/cliente/aparelho', { token, corpo: { token: tokenPush, plataforma } });

/** DELETE /cliente/aparelho { token } (204): ao sair, o aparelho para de receber o push deste cliente. */
export const removerAparelhoCliente = (token, tokenPush) => requisitar('DELETE', '/cliente/aparelho', { token, corpo: { token: tokenPush } });

// ───────── Área do entregador do Taaki (login da equipe: e-mail e senha) ─────────

// ───── Parceiro (loja ou entregador): a mesma sessão da equipe (/auth) ─────

/** POST /auth/login → { accessToken, refreshToken, usuario: { papel, loja, ... } }. */
export const entrarParceiro = ({ email, senha }) => requisitar('POST', '/auth/login', { corpo: { email: String(email).trim(), senha } });

/** POST /auth/refresh → { accessToken, refreshToken } (o refresh gira a cada uso). */
export const renovarParceiro = (refreshToken) => requisitar('POST', '/auth/refresh', { corpo: { refreshToken } });

/** POST /auth/logout (204): encerra o refresh no servidor. */
export const sairParceiro = (refreshToken) => requisitar('POST', '/auth/logout', { corpo: { refreshToken } });

/** GET /auth/me → { usuario: { id, nome, email, papel, loja } }. */
export const buscarConta = (token) => requisitar('GET', '/auth/me', { token });

/** POST /auth/sair-de-todos (204): a conta sai da retaguarda, do PDV e do app em todos os aparelhos. */
export const sairDeTodosParceiro = (token) => requisitar('POST', '/auth/sair-de-todos', { token });

/** PUT /auth/senha → { accessToken, refreshToken, usuario } (os outros aparelhos saem). */
export const trocarSenhaParceiro = (token, { senhaAtual, senhaNova }) => requisitar('PUT', '/auth/senha', { token, corpo: { senhaAtual, senhaNova } });

// Nomes de antes (área do entregador).
export const entrarComoEntregador = entrarParceiro;
export const renovarEntregador = renovarParceiro;
export const sairEntregador = sairParceiro;

/** GET /entregador/eu → { entregador: { id, nome, online, estadoEm, motivoOffline, textoMotivo, recusasSeguidas } }. */
export const buscarEntregador = (token) => requisitar('GET', '/entregador/eu', { token });

/** PUT /entregador/online { online } → { entregador }. */
export const definirOnlineEntregador = (token, online) => requisitar('PUT', '/entregador/online', { token, corpo: { online } });

// ───────── Chamado do entregador (Etapa 2) ─────────

/** GET /entregador/chamados → { online, chamados, aceitos, bairrosEmAndamento }. */
export const buscarChamados = (token) => requisitar('GET', '/entregador/chamados', { token });

/** POST /entregador/chamados/:id/aceitar → { pedido } (409 CHAMADO_JA_ACEITO: outro levou). */
export const aceitarChamado = (token, pedidoId) => requisitar('POST', `/entregador/chamados/${Number(pedidoId)}/aceitar`, { token });

/** POST /entregador/chamados/:id/recusar → { entregador, ficouOffline }. */
export const recusarChamado = (token, pedidoId) => requisitar('POST', `/entregador/chamados/${Number(pedidoId)}/recusar`, { token });

/**
 * Entrega e exceções (Etapa 3): POST /entregador/chamados/:id/(retirei | cheguei | nao-atendeu |
 * entregue | perdi) → { pedido } (o pedido aceito com a situação nova).
 */
export const PASSOS_DA_ENTREGA = ['retirei', 'cheguei', 'nao-atendeu', 'entregue', 'perdi'];
export const passoDaEntrega = (token, pedidoId, passo) => {
  if (!PASSOS_DA_ENTREGA.includes(passo)) throw new Error(`Passo inválido: ${passo}`);
  return requisitar('POST', `/entregador/chamados/${Number(pedidoId)}/${passo}`, { token });
};

/** GET /entregador/extrato (Etapa 4) → { hoje, emAndamento, ultimoFechamento, descontos }. */
export const buscarExtrato = (token) => requisitar('GET', '/entregador/extrato', { token });

/** PUT /entregador/aparelho { token, plataforma } (204): este aparelho recebe o push do chamado. */
export const registrarAparelho = (token, { tokenPush, plataforma }) =>
  requisitar('PUT', '/entregador/aparelho', { token, corpo: { token: tokenPush, plataforma } });

/** DELETE /entregador/aparelho { token } (204): sair para de receber. */
export const removerAparelho = (token, tokenPush) => requisitar('DELETE', '/entregador/aparelho', { token, corpo: { token: tokenPush } });

// ───── Área da loja no app (DONO; ADMIN com a loja escolhida no X-Loja) ─────

/** GET /equipe/loja → { loja: { id, slug, nome, logoUrl, corPrimaria, corTexto } }. */
export const buscarLojaDaEquipe = (token, loja) => requisitar('GET', '/equipe/loja', { token, loja });

/** GET /plataforma/lojas (só ADMIN) → { lojas: [{ id, slug, nome, ativa, ... }] } (o "Em qual loja?"). */
export const listarLojasDaPlataforma = (token) => requisitar('GET', '/plataforma/lojas', { token });

/** GET /retaguarda/relatorios/dia?data= (o relatório do dia da retaguarda; DONO e ADMIN). */
export const buscarRelatorioDoDia = (token, loja, data = 'hoje') =>
  requisitar('GET', `/retaguarda/relatorios/dia?data=${encodeURIComponent(data)}`, { token, loja });

/** GET /equipe/pedidos?status=todos → { pedidos } (o dia operacional inteiro; a tela filtra). */
export const buscarPedidosDaLoja = (token, loja) => requisitar('GET', '/equipe/pedidos?status=todos', { token, loja });

/** GET /equipe/comandas → { comandas } (as abertas do salão, de qualquer dia). */
export const buscarComandasDaLoja = (token, loja) => requisitar('GET', '/equipe/comandas', { token, loja });

/** GET /retaguarda/perfil → { perfil } (identidade, endereço, pino) e GET /retaguarda/config → { config } (nome, WhatsApp, tempo). */
export const buscarPerfilDaRetaguarda = (token, loja) => requisitar('GET', '/retaguarda/perfil', { token, loja });
export const buscarConfigDaRetaguarda = (token, loja) => requisitar('GET', '/retaguarda/config', { token, loja });

// ───── Agora (stories das lojas) ─────

/** GET /publico/lojas/:slug/agora → { agora: [{ id, imagemUrl, criadoEm, expiraEm }] } (as fotos no ar). */
export const buscarAgoraDaLoja = (slug, { fetch } = {}) => requisitar('GET', daLoja(slug, 'agora'), { semCache: true, fetch });

/** POST /publico/agora/:id/denuncias { motivo, detalhe? } → 202 (sem login; não guarda quem denunciou). */
export const denunciarAgora = (id, { motivo, detalhe }) => requisitar('POST', `/publico/agora/${id}/denuncias`, { corpo: { motivo, detalhe } });

/** POST /publico/agora/:id/visualizacao → 202 { contada } (sem login; o app manda uma vez por aparelho). */
export const contarVisualizacaoAgora = (id) => requisitar('POST', `/publico/agora/${id}/visualizacao`);

/** Dono: GET /retaguarda/agora → { agora: [{ ..., visualizacoes }], limite }. */
export const listarAgoraDaEquipe = (token, loja) => requisitar('GET', '/retaguarda/agora', { token, loja });

/** Dono: DELETE /retaguarda/agora/:id (204). */
export const apagarAgora = (token, loja, id) => requisitar('DELETE', `/retaguarda/agora/${id}`, { token, loja });

/**
 * Dono: POST /retaguarda/agora com a foto crua no corpo (JPEG já reduzido) → { agora }.
 * O fetch do React Native manda o Blob do arquivo local sem passar por base64.
 */
export async function postarAgora(token, loja, arquivo, { tipo = 'image/jpeg', fetch: f = globalThis.fetch, tempoLimiteMs = 60_000 } = {}) {
  const headers = { accept: 'application/json', ...cabecalhosDoApp, 'content-type': tipo, authorization: `Bearer ${token}` };
  if (loja) headers['x-loja'] = loja;
  const limite = comTempoLimite(undefined, tempoLimiteMs);
  let res;
  let texto;
  try {
    res = await f(`${BASE}/retaguarda/agora`, { method: 'POST', headers, body: arquivo, signal: limite.signal });
    texto = await res.text();
  } catch (erro) {
    if (limite.esgotou()) throw new TypeError('Tempo esgotado enviando a foto');
    throw erro;
  } finally {
    limite.fim();
  }
  let dados = null;
  try {
    dados = texto ? JSON.parse(texto) : null;
  } catch {
    // corpo não-JSON
  }
  if (!res.ok) throw new ErroApi(res.status, dados?.erro);
  return dados;
}
