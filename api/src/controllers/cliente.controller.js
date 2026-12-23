import { z } from 'zod';
import { telefone, enderecoClienteSchema, idSchema, itemPedidoSchema, trocoSoEmDinheiro } from './esquemas.js';
import { validar } from '../lib/validar.js';
import * as clienteService from '../services/cliente.service.js';
import * as enderecoService from '../services/endereco.service.js';
import * as clienteRepo from '../repositories/cliente.repository.js';
import * as pedidoService from '../services/pedido.service.js';
import { registrarAcesso } from '../services/registroAcesso.service.js';
import { buscarAtivaPorSlug } from '../services/loja.service.js';
import { ErroHttp } from '../lib/erros.js';
import { telefoneE164 } from '../lib/verificadorTelefone.js';
import * as pushCliente from '../services/pushCliente.service.js';

// Aparelho para push (aceite manual: aceite, recusa e prazo). Token e plataforma conferidos no service.
const aparelhoSchema = z.object({
  token: z.string({ error: 'Informe o token' }).max(200),
  plataforma: z.enum(['android', 'ios'], { error: 'Plataforma inválida' }),
});
const tirarAparelhoSchema = z.object({ token: z.string({ error: 'Informe o token' }).max(200) });

const googleSchema = z.object({
  credential: z.string().min(1, 'Informe o credential do Google').max(4096),
  // App: pede também o refresh token (sessão longa). O site não manda e recebe só o token.
  refresh: z.boolean().optional(),
  // App: versão dos termos/política aceita na tela de entrada (o site não manda).
  aceite: z.string().trim().max(20).optional(),
});

const appleSchema = z.object({
  identityToken: z.string().min(1, 'Informe o identity token da Apple').max(4096),
  // Nonce bruto: o app pediu à Apple o SHA-256 dele, que vem dentro do token.
  nonce: z.string().min(16).max(128),
  // A Apple só manda o nome no primeiro login (pelo app, fora do token).
  nome: z.string().trim().max(100).optional(),
  refresh: z.boolean().optional(),
  aceite: z.string().trim().max(20).optional(),
});

// Login com celular: o número vai como o cliente digitou; a API normaliza.
const celularSchema = z.object({ telefone: z.string({ error: 'Informe o celular' }).max(30) });
const entrarTelefoneSchema = celularSchema.extend({
  codigo: z.string({ error: 'Informe o código' }).trim().regex(/^\d{6}$/, 'O código tem 6 números'),
  refresh: z.boolean().optional(),
  aceite: z.string().trim().max(20).optional(),
});

/** Celular do Brasil → "+55" + DDD + 9 dígitos; outro formato = 400 TELEFONE_INVALIDO. */
function celularDoCorpo(body) {
  const { telefone } = validar(celularSchema, body ?? {});
  const e164 = telefoneE164(telefone);
  if (!e164) {
    throw new ErroHttp(400, 'Número inválido. Informe um celular com DDD, ex.: (43) 99999-0000', {
      codigo: 'TELEFONE_INVALIDO',
    });
  }
  return e164;
}

const aceiteSchema = z.object({ versao: z.string({ error: 'Informe a versão aceita' }).trim().min(1).max(20) });
const marketingSchema = z.object({ aceito: z.boolean({ error: 'Informe se aceita receber ofertas' }) });

const refreshSchema = z.object({ refreshToken: z.string().min(20).max(200) });

const exclusaoSchema = z.object({
  // Conta da Apple: código novo do "Entrar com Apple" para revogar o login na Apple.
  appleAuthorizationCode: z.string().min(1).max(2048).optional(),
});

const perfilSchema = z.object({
  nome: z.string({ error: 'Informe o nome' }).trim().min(1, 'Informe o nome').max(100),
  telefone,
});

const slugLoja = z.string({ error: 'Loja inválida' }).trim().toLowerCase().min(1, 'Loja inválida').max(60);

const itensSchema = z.array(itemPedidoSchema, { error: 'A sacola está vazia' }).min(1, 'A sacola está vazia').max(50);
// O app manda 'APP'; o site não manda nada (= SITE), como os builds antigos do app.
const origemSchema = z.enum(['APP', 'SITE'], { error: 'Origem inválida' }).optional();

/** Entrega com o endereço, ou retirada no balcão sem endereço (nunca os dois). */
function enderecoOuRetirada(dados, ctx) {
  if (dados.retirarNoBalcao && dados.enderecoId != null) {
    ctx.addIssue({ code: 'custom', path: ['enderecoId'], message: 'Retirada no balcão é sem endereço' });
  }
  if (!dados.retirarNoBalcao && dados.enderecoId == null) {
    ctx.addIssue({ code: 'custom', path: ['enderecoId'], message: 'Escolha o endereço de entrega' });
  }
}

/** Pedido do site e do app (itens: ver itemPedidoSchema; o preço sempre sai do banco). */
const pedidoSchema = z
  .object({
    itens: itensSchema,
    // Sem endereço só com a retirada no balcão (loja que aceita retirada).
    enderecoId: z.number({ error: 'Escolha o endereço de entrega' }).int().positive().optional(),
    retirarNoBalcao: z.boolean({ error: 'Retirada inválida' }).optional(),
    // Pagamento online (só app): sem forma na entrega.
    pagamentoOnline: z.enum(pedidoService.PAGAMENTOS_ONLINE, { error: 'Pagamento online inválido' }).optional(),
    formaPagamento: z.enum(pedidoService.FORMAS_PAGAMENTO, { error: 'Escolha a forma de pagamento' }).optional(),
    trocoParaCentavos: z.number().int().positive().nullish(),
    chaveIdempotencia: z.uuid().optional(),
    // Total que o cliente viu (só para conferir: o preço sempre sai do banco).
    totalEsperadoCentavos: z.number({ error: 'Informe o total do pedido' }).int().min(0),
    // Loja do pedido (app). Ausente = loja padrão (Cabana), como o site atual.
    lojaSlug: slugLoja.optional(),
    origem: origemSchema,
    // Bebida alcoólica: o cliente declarou ter 18 anos ou mais (obrigatório com item alcoólico).
    maioridadeConfirmada: z.boolean({ error: 'Confirmação de maioridade inválida' }).optional(),
    // Cupom da carteira (aba "Cupons", só app): o id do resgate.
    cupomId: z.number({ error: 'Cupom inválido' }).int().positive().optional(),
  })
  .superRefine((dados, ctx) => {
    enderecoOuRetirada(dados, ctx);
    if (!dados.pagamentoOnline && !dados.formaPagamento) {
      ctx.addIssue({ code: 'custom', path: ['formaPagamento'], message: 'Escolha a forma de pagamento' });
    }
    if (dados.pagamentoOnline && dados.trocoParaCentavos != null) {
      ctx.addIssue({ code: 'custom', path: ['trocoParaCentavos'], message: 'Troco só para pagamento em dinheiro' });
    }
    if (!dados.pagamentoOnline) trocoSoEmDinheiro(dados, ctx);
  });

/** Prévia do checkout do app (taxa por km, frete grátis, campanha, formas). */
const previaSchema = z
  .object({
    itens: itensSchema,
    enderecoId: z.number({ error: 'Escolha o endereço de entrega' }).int().positive().optional(),
    retirarNoBalcao: z.boolean({ error: 'Retirada inválida' }).optional(),
    lojaSlug: slugLoja.optional(),
    origem: origemSchema,
    cupomId: z.number({ error: 'Cupom inválido' }).int().positive().optional(),
  })
  .superRefine(enderecoOuRetirada);

const emailSchema = z.object({ email: z.email({ error: 'E-mail inválido' }).max(200) });

const historicoSchema = z.object({
  antesDeId: z.coerce.number().int().positive().optional(),
  lojaSlug: slugLoja.optional(), // só os pedidos desta loja (ausente = de todas)
});

const ultimoSchema = z.object({ lojaSlug: slugLoja.optional() });

/** Loja do slug informado (ativa; senão 404), ou a padrão da rota. */
const lojaDoPedido = async (lojaSlug, padrao) => (lojaSlug ? (await buscarAtivaPorSlug(lojaSlug)).id : padrao);

/**
 * @param {{ verificarIdTokenGoogle: Function, verificarIdentityTokenApple: Function, revogarApple: Function,
 *           verificadorTelefone: { enviarCodigo: Function, conferirCodigo: Function } }} deps
 * @param {() => Date} [relogio] "agora" do pedido (injetável nos testes)
 */
export function criarClienteController(
  { verificarIdTokenGoogle, verificarIdentityTokenApple, revogarApple, verificadorTelefone, mapas, pagamentos },
  relogio = () => new Date(),
) {
  /**
   * Números do revisor das lojas de apps (PHONE_REVISOR, um ou vários): cada um só serve à conta de
   * demonstração dele. Não pode ser ligado a outra conta (não une nem toma contas) e a conta dele só
   * pede em loja escondida (auditoria de segurança, 14/12/2026).
   */
  const numerosDoRevisor = verificadorTelefone?.numerosDoRevisor ?? [];
  const ehRevisor = (tel) => numerosDoRevisor.includes(tel);
  const numeroReservado = () =>
    new ErroHttp(422, 'Este número é reservado e não pode ser ligado a uma conta.', { codigo: 'NUMERO_RESERVADO' });
  const conferirDemonstracao = async (cliente, lojaId) => {
    if (!clienteService.ehContaDeDemonstracao(cliente, numerosDoRevisor)) return;
    await clienteService.garantirLojaDeDemonstracao(lojaId);
  };

  return {
    async entrarComGoogle(req, res) {
      const { credential, refresh, aceite } = validar(googleSchema, req.body);
      const identidade = await verificarIdTokenGoogle(credential);
      const r = await clienteService.entrarComGoogle(identidade, { comRefresh: refresh === true, aceite, ip: req.ip });
      await registrarAcesso({ clienteId: r.cliente.id, ip: req.ip, evento: 'LOGIN' });
      res.json(r);
    },

    async entrarComApple(req, res) {
      const { identityToken, nonce, nome, refresh, aceite } = validar(appleSchema, req.body);
      const identidade = await verificarIdentityTokenApple(identityToken, { nonce });
      const r = await clienteService.entrarComApple(identidade, { nome, comRefresh: refresh === true, aceite, ip: req.ip });
      await registrarAcesso({ clienteId: r.cliente.id, ip: req.ip, evento: 'LOGIN' });
      res.json(r);
    },

    /** Login com celular, passo 1: manda o código (verificador de teste: nada é enviado). */
    async enviarCodigoTelefone(req, res) {
      const telefone = celularDoCorpo(req.body);
      // Número sem conta verificada usa só a cota dos números novos (2/3): pedidos de código para
      // números quaisquer não deixam sem SMS quem já tem conta (auditoria de 14/12/2026).
      const numeroNovo = !(await clienteRepo.buscarVerificadoPorTelefone(telefone.slice(3)));
      await verificadorTelefone.enviarCodigo(telefone, { numeroNovo });
      res.json({ enviado: true, telefone, reenviarEmSegundos: 60 });
    },

    /** Login com celular, passo 2: confere o código e entra (ou cria a conta). */
    async entrarComTelefone(req, res) {
      const telefone = celularDoCorpo(req.body);
      const { codigo, refresh, aceite } = validar(entrarTelefoneSchema, req.body);
      if (!(await verificadorTelefone.conferirCodigo(telefone, codigo))) {
        throw new ErroHttp(401, 'Código errado. Confira os 6 números e tente de novo.', { codigo: 'CODIGO_INVALIDO' });
      }
      const r = await clienteService.entrarComTelefone(telefone.slice(3), {
        demonstracao: ehRevisor(telefone),
        comRefresh: refresh === true,
        aceite,
        ip: req.ip,
        agora: relogio(),
      });
      await registrarAcesso({ clienteId: r.cliente.id, ip: req.ip, evento: 'LOGIN' });
      res.json(r);
    },

    async renovar(req, res) {
      const { refreshToken } = validar(refreshSchema, req.body);
      const r = await clienteService.renovarSessao(refreshToken);
      await registrarAcesso({ clienteId: r.cliente.id, ip: req.ip, evento: 'REFRESH' });
      res.json(r);
    },

    async sair(req, res) {
      const { refreshToken } = validar(refreshSchema, req.body);
      await clienteService.sair(refreshToken);
      res.status(204).end();
    },

    async excluirConta(req, res) {
      const { appleAuthorizationCode } = validar(exclusaoSchema, req.body ?? {});
      const r = await clienteService.excluirConta(req.cliente.id, {
        appleAuthorizationCode,
        revogarApple,
        agora: relogio(),
      });
      // Depois de apagar a conta: o registro fica pelo prazo legal (sem chave estrangeira).
      await registrarAcesso({ clienteId: req.cliente.id, ip: req.ip, evento: 'EXCLUSAO_CONTA' });
      res.json({ excluido: true, pedidosAnonimizados: r.pedidosAnonimizados, appleRevogado: r.apple?.revogado ?? null });
    },

    me(req, res) {
      res.json({ cliente: req.cliente });
    },

    async atualizarMe(req, res) {
      const dados = validar(perfilSchema, req.body);
      res.json({ cliente: await clienteService.atualizarPerfil(req.cliente.id, dados) });
    },

    /** Aceite dos termos/política do app (versão atual). */
    async aceitarTermos(req, res) {
      const { versao } = validar(aceiteSchema, req.body ?? {});
      res.json({ cliente: await clienteService.aceitarTermos(req.cliente.id, { versao, ip: req.ip, agora: relogio() }) });
    },

    /** Consentimento de marketing (opcional, revogável). */
    async definirMarketing(req, res) {
      const { aceito } = validar(marketingSchema, req.body ?? {});
      res.json({ cliente: await clienteService.definirMarketing(req.cliente.id, { aceito, ip: req.ip, agora: relogio() }) });
    },

    async listarEnderecos(req, res) {
      res.json({ enderecos: await enderecoService.listar(req.cliente.id, { lojaId: req.lojaId, agora: relogio() }) });
    },

    async criarEndereco(req, res) {
      const dados = validar(enderecoClienteSchema, req.body);
      res.status(201).json({ endereco: await enderecoService.criar(req.cliente.id, dados, { lojaId: req.lojaId, agora: relogio() }) });
    },

    async atualizarEndereco(req, res) {
      const { id } = validar(idSchema, req.params);
      const dados = validar(enderecoClienteSchema, req.body);
      res.json({ endereco: await enderecoService.atualizar(req.cliente.id, id, dados, { lojaId: req.lojaId, agora: relogio() }) });
    },

    async removerEndereco(req, res) {
      const { id } = validar(idSchema, req.params);
      await enderecoService.remover(req.cliente.id, id);
      res.status(204).end();
    },

    async criarPedido(req, res) {
      const dados = validar(pedidoSchema, req.body);
      const lojaId = await lojaDoPedido(dados.lojaSlug, req.lojaId);
      await conferirDemonstracao(req.cliente, lojaId);
      const agora = relogio();
      const { pedido, criado } = await pedidoService.criarPedidoDoSite(lojaId, req.cliente, dados, { agora, mapas });
      await registrarAcesso({ clienteId: req.cliente.id, ip: req.ip, evento: 'PEDIDO' });
      if (!dados.pagamentoOnline) return res.status(criado ? 201 : 200).json({ pedido });
      // Pix ou preferência do cartão: criados no Mercado Pago depois do commit (falhou = pedido EXPIRADO e 502).
      const r = await pagamentos.gerarPagamento(pedido.id, { email: req.cliente.email, agora });
      res.status(criado ? 201 : 200).json(r);
    },

    /** Prévia do checkout do app: taxa (por km ou da área), frete grátis, campanha e formas. */
    async previaPedido(req, res) {
      const dados = validar(previaSchema, req.body);
      const lojaId = await lojaDoPedido(dados.lojaSlug, req.lojaId);
      await conferirDemonstracao(req.cliente, lojaId);
      res.json({ previa: await pedidoService.previaDoPedido(lojaId, req.cliente, dados, { agora: relogio(), mapas }) });
    },

    /** Situação do pagamento online do pedido (a tela do Pix ou do cartão consulta a cada 5 s). */
    /** Um pedido do cliente (tela de acompanhamento do app: aceite manual da loja). */
    async obterPedido(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json({ pedido: await pedidoService.pedidoDoCliente(req.cliente.id, id) });
    },

    /** Grava o aparelho para push (o mesmo aparelho em outra conta passa para esta). */
    async registrarAparelho(req, res) {
      const { token, plataforma } = validar(aparelhoSchema, req.body ?? {});
      await pushCliente.registrarAparelho(req.cliente.id, token, plataforma);
      res.status(204).end();
    },

    /** Tira o aparelho ("Sair" no app). */
    async removerAparelho(req, res) {
      const { token } = validar(tirarAparelhoSchema, req.body ?? {});
      await pushCliente.removerAparelho(req.cliente.id, token);
      res.status(204).end();
    },

    async situacaoPagamento(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json(await pagamentos.situacaoParaCliente(req.cliente.id, id, relogio()));
    },

    /** "Escolher outra forma de pagamento": desiste do pedido que espera o pagamento (estoque e campanha voltam). */
    async desistirPagamento(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json(await pagamentos.desistirDoPagamento(req.cliente.id, id, relogio()));
    },

    /** Cancelar pelo app o pedido pago online que a loja ainda não aceitou (estorno total). */
    async cancelarPedido(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json({ pedido: await pagamentos.cancelarPeloCliente(req.cliente.id, id, relogio()) });
    },

    /** E-mail do pagador (pedido uma vez antes do Pix, quando a conta não tem). */
    async definirEmail(req, res) {
      const { email } = validar(emailSchema, req.body ?? {});
      res.json({ cliente: await clienteService.definirEmail(req.cliente.id, email) });
    },

    /** Verificar o telefone da conta logada, passo 1: manda o código. */
    async enviarCodigoDaConta(req, res) {
      const telefone = celularDoCorpo(req.body);
      if (ehRevisor(telefone)) throw numeroReservado();
      await verificadorTelefone.enviarCodigo(telefone);
      res.json({ enviado: true, telefone, reenviarEmSegundos: 60 });
    },

    /** Passo 2: confere o código e marca o telefone da conta como verificado (campanha). */
    async verificarTelefoneDaConta(req, res) {
      const telefone = celularDoCorpo(req.body);
      if (ehRevisor(telefone)) throw numeroReservado();
      const { codigo, refresh } = validar(entrarTelefoneSchema, req.body);
      // 422 (não 401) com a conta logada: o app e o site tratam 401 como sessão expirada e
      // sairiam da conta (o app ainda repetiria o pedido, gastando outra tentativa).
      if (!(await verificadorTelefone.conferirCodigo(telefone, codigo))) {
        throw new ErroHttp(422, 'Código errado. Confira os 6 números e tente de novo.', { codigo: 'CODIGO_INVALIDO' });
      }
      const r = await clienteService.verificarTelefoneDaConta(req.cliente.id, telefone.slice(3), relogio(), { comRefresh: refresh === true });
      // Uma pessoa, uma conta: o número já era de outra conta, que absorveu esta. A sessão
      // desta conta deixa de valer: o app e o site trocam pela nova (token, e no app o refresh).
      if (r.unificada) {
        await registrarAcesso({ clienteId: r.cliente.id, ip: req.ip, evento: 'LOGIN' });
        return res.json({ cliente: r.cliente, unificada: true, token: r.sessao.token, ...(r.sessao.refreshToken && { refreshToken: r.sessao.refreshToken }) });
      }
      res.json({ cliente: r.cliente, unificada: false });
    },

    /** "Sair de todos os aparelhos" (Perfil): derruba o app em todos os aparelhos e o site. */
    async sairDeTodos(req, res) {
      await clienteService.sairDeTodos(req.cliente.id);
      // Nenhum aparelho recebe mais o push deste cliente.
      await pushCliente.removerTodos(req.cliente.id);
      await registrarAcesso({ clienteId: req.cliente.id, ip: req.ip, evento: 'SAIR_TODOS' });
      res.status(204).end();
    },

    /** Histórico de todas as lojas (cada pedido traz `loja`); `lojaSlug` filtra uma. */
    async listarPedidos(req, res) {
      const { antesDeId, lojaSlug } = validar(historicoSchema, req.query);
      const lojaId = lojaSlug ? (await buscarAtivaPorSlug(lojaSlug)).id : undefined;
      res.json(await pedidoService.pedidosDoCliente(req.cliente.id, { antesDeId, lojaId }));
    },

    /** "Repetir último pedido" é de uma loja: a do `lojaSlug` ou, sem ele, a padrão (site atual). */
    async ultimoPedido(req, res) {
      const { lojaSlug } = validar(ultimoSchema, req.query);
      res.json({ pedido: await pedidoService.ultimoPedidoDoCliente(req.cliente.id, await lojaDoPedido(lojaSlug, req.lojaId)) });
    },
  };
}
