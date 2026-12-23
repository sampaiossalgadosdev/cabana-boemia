import { useEffect, useMemo, useRef, useState } from 'react';
import { prepararAnuncioTelaCheia } from '../lib/anuncioTelaCheia.js';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { router } from 'expo-router';
import { formatarTelefone } from '@restaurante/shared/telefone';
import { useCliente } from '../estado/Cliente.js';
import { useCarrinho } from '../estado/Carrinho.js';
import { useCardapio } from '../estado/Cardapio.js';
import { useUltimoPedido } from '../estado/UltimoPedido.js';
import * as api from '../lib/api.js';
import { formatarPreco } from '../logica/dinheiro.js';
import { corpoDoPedido, novaChavePedido, resumoDoPedido, textoTaxa } from '../logica/pedido.js';
import {
  CARTAO_APP,
  PIX_ONLINE,
  cartaoParaGuardar,
  emailValido,
  interpretarErroDoPix,
  opcoesDePagamento,
  pixParaGuardar,
  salvarCartaoPendente,
  salvarPixPendente,
  TEXTO_CUPOM_VERIFICAR,
} from '../logica/pagamento.js';
import { VerificarTelefone } from './VerificarTelefone.js';
import { TEXTO_CONFIRMAR_PARA_PEDIR, precisaVerificarParaPedir } from '../logica/loginCelular.js';
import { AVISO_SOMENTE_ONLINE, ERRO_GENERICO, enderecoCompleto, formasDaRetirada, interpretarErroDoEnvio, textoEndereco, trocoDoCheckout } from '../logica/checkout.js';
import { enderecoInicialNaLoja, taxaNaLoja } from '../logica/lojas.js';
import { RECUSA_MAIORIDADE, temBebidaAlcoolica } from '../logica/maioridade.js';
import { confirmarMaioridade } from '../lib/maioridade.js';
import { useEstilos, useTema } from '../tema/tema.js';
import { Botao } from './basicos.js';
import { Campo, Opcao, TextoErro, Titulo } from './formulario.js';
import { FormEndereco } from './FormEndereco.js';
import { MapaPino, temMapa } from './MapaPino.js';
import { corpoDoEndereco, precisaConfirmarPino } from '../logica/mapa.js';
import { useCupons } from '../estado/Cupons.js';
import { avisoCupomRecusado } from '../logica/cupons.js';
import { agruparPorCidade, avisoSemFormas, formasSemPrevia, freteGratisNoEndereco, nomeDoLugar, resumoComDescontoFrete } from '../logica/outraCidade.js';

/**
 * Depois do login e do telefone (como Finalizacao.jsx do site): endereço
 * (lista ou novo), confirmar dados (um toque), pagamento na entrega, resumo e
 * envio com chave de idempotência. O total aqui é prévia; vale o da API.
 * Multi-loja: a taxa é a da ÁREA DE ENTREGA DA LOJA da sacola
 * (/publico/lojas/:slug/bairros); endereço em bairro onde ela não entrega
 * aparece desabilitado com o motivo, e o 422 BAIRRO_FORA_DA_AREA da API
 * mostra a mensagem e leva à troca de endereço.
 * Endereço sem pino (antigo ou salvo sem mapa): depois de "Confirmar dados" pede
 * para confirmar no mapa, sem bloquear ("Agora não" segue sem pino).
 * Pagamento (Etapa 4 do pagamento online): a PRÉVIA da API (/cliente/pedidos/previa) dá a taxa
 * (da tabela do Taaki na loja com entregadores do Taaki), o frete grátis (da loja ou da primeira compra) e as
 * formas da loja; sem ela (API antiga, sem rede), fica a prévia local de antes. "Pix pelo app"
 * cria o pedido aguardando o pagamento e abre a tela do Pix (a sacola só esvazia na aprovação).
 * "Cartão pelo app" (Etapa 7) faz o mesmo e abre a tela do cartão, que abre o Checkout Pro.
 * Retirada no balcão (loja com "Aceita retirada"): sem endereço nem taxa; paga no balcão (qualquer
 * forma) ou pelo app. Endereço sem complemento ou referência (salvo antes da regra): pede para
 * completar antes de seguir (e o 422 ENDERECO_INCOMPLETO da API leva ao mesmo lugar).
 */
export function Finalizacao({ onEditarTelefone }) {
  const s = useEstilos(criarEstilos);
  // Anúncio da tela "Pedido recebido": busca e pré-carrega já agora (falha = sem anúncio).
  useEffect(() => prepararAnuncioTelaCheia(), []);
  const tema = useTema();
  const { cliente, chamar, sair, aplicarCliente } = useCliente();
  const { itens, substituir } = useCarrinho();
  const { dados: cardapio, podePedir, recarregar: recarregarCardapio, slug, loja, produtosPorId } = useCardapio();
  const nomeLoja = loja?.nome || 'A loja';
  const { recarregar: recarregarUltimo, setPedidoEnviado } = useUltimoPedido();
  // Cupom da aba "Cupons" escolhido na sacola (a API calcula e confere o desconto).
  const { escolhidoId, limparEscolha, carregar: recarregarCupons } = useCupons();
  const [avisoCupom, setAvisoCupom] = useState('');

  const [enderecos, setEnderecos] = useState(null);
  const [bairros, setBairros] = useState([]);
  const [enderecoId, setEnderecoId] = useState(null);
  const [modoEndereco, setModoEndereco] = useState(null); // null | 'escolher' | 'novo' | 'completar'
  // Retirada no balcão (só na loja que aceita).
  const aceitaRetirada = Boolean(loja?.aceitaRetirada);
  const [retirar, setRetirar] = useState(false);
  // Loja com os entregadores do Taaki sem ninguém disponível (config, recarregada a cada 30 s
  // com o cardápio; ou a recusa da API no envio): só retirada. O aviso some sozinho.
  const [recusadoSemEntregadores, setRecusadoSemEntregadores] = useState(false);
  // A API recusou por telefone não verificado (422 TELEFONE_NAO_VERIFICADO), mesmo com a config antiga.
  const [recusadoNaoVerificado, setRecusadoNaoVerificado] = useState(false);
  const semEntregadores = loja?.entregadoresDisponiveis === false || (recusadoSemEntregadores && loja?.entregadoresDisponiveis !== true);
  const [etapa, setEtapa] = useState('confirmar'); // 'confirmar' | 'pino' | 'pagamento'
  // Endereços em que a pessoa tocou "Agora não" no pino (só neste checkout).
  const [pinoPulado, setPinoPulado] = useState(() => new Set());
  const comMapa = useMemo(() => temMapa(), []);
  const [forma, setForma] = useState('');
  const [precisaTroco, setPrecisaTroco] = useState(false);
  const [trocoTexto, setTrocoTexto] = useState('');
  const [erro, setErro] = useState('');
  // Aviso por cima da lista de endereços (ex.: a loja não entrega no bairro).
  const [avisoEndereco, setAvisoEndereco] = useState('');
  const [enviando, setEnviando] = useState(false);
  // Frete grátis vigente mandado pela API num 409 PRECO_ALTERADO (antes da recarga do cardápio).
  const [freteDaApi, setFreteDaApi] = useState(null);
  const chave = useRef(novaChavePedido());
  const [tentativa, setTentativa] = useState(0);
  // Prévia da API (taxa, frete grátis, campanha e formas da loja); null = usa a local.
  const [previa, setPrevia] = useState(null);
  const [versaoPrevia, setVersaoPrevia] = useState(0);
  const [emailTexto, setEmailTexto] = useState('');
  const [pedirEmail, setPedirEmail] = useState(false);

  useEffect(() => {
    let vivo = true;
    setErro('');
    Promise.all([chamar((token) => api.listarEnderecos(token)), api.buscarBairrosDaLoja(slug)])
      .then(([{ enderecos: lista }, { bairros: b }]) => {
        if (!vivo) return;
        setEnderecos(lista);
        setBairros(b);
        const inicial = enderecoInicialNaLoja(lista, b);
        setEnderecoId(inicial?.id ?? null);
        // Sem endereço nenhum: cadastra (ou retira no balcão). Com endereços, mas nenhum onde a loja entrega: a lista com o motivo.
        if (!lista.length) setModoEndereco('novo');
        else if (!inicial) {
          setAvisoEndereco(`${nomeLoja} não entrega nos seus endereços salvos. Cadastre um endereço num bairro atendido.`);
          setModoEndereco('escolher');
        }
      })
      .catch((e) => vivo && e?.status !== 401 && setErro(ERRO_GENERICO));
    return () => {
      vivo = false;
    };
  }, [chamar, tentativa, slug]); // eslint-disable-line react-hooks/exhaustive-deps

  const endereco = enderecos?.find((e) => e.id === enderecoId) ?? null;
  // Outra cidade: o frete grátis da loja só vale lá com a opção da loja (a mesma regra da API).
  const bairroDaLoja = endereco ? (bairros.find((b) => b.id === endereco.bairro.id) ?? endereco.bairro) : null;
  const freteGratis = freteGratisNoEndereco(freteDaApi ? freteDaApi.valor : (cardapio?.freteGratis ?? null), retirar ? null : bairroDaLoja, loja);
  const taxaBairro = retirar ? 0 : (taxaNaLoja(endereco, bairros) ?? 0);
  const resumoLocal = useMemo(() => resumoDoPedido(itens, taxaBairro, freteGratis), [itens, taxaBairro, freteGratis]);
  const resumo = previa
    ? {
        subtotalCentavos: previa.subtotalCentavos,
        taxaEntregaCentavos: previa.taxaEntregaCentavos,
        totalCentavos: previa.totalCentavos,
        // Cupom de lançamento já aplicado pela API (vem sozinho; quem não tem direito não vê nada).
        cupom: previa.cupom ?? null,
      }
    : resumoLocal;
  const somenteOnline = Boolean(cliente?.somenteOnline || previa?.somenteOnline);
  // Sem a prévia (ainda chegando ou falhou): as formas da configuração da loja, pelo endereço.
  const formasDaPrevia = previa?.formasPagamento ?? (somenteOnline ? { online: [], naEntrega: [] } : formasSemPrevia(loja, bairroDaLoja));
  const opcoes = opcoesDePagamento(retirar ? formasDaRetirada(previa?.formasPagamento, somenteOnline) : formasDaPrevia);
  useEffect(() => {
    if (loja?.entregadoresDisponiveis === true) setRecusadoSemEntregadores(false);
  }, [loja?.entregadoresDisponiveis]);
  useEffect(() => {
    if (semEntregadores && aceitaRetirada) setRetirar(true);
  }, [semEntregadores, aceitaRetirada]);

  const troco = trocoDoCheckout({ forma, precisaTroco, texto: trocoTexto, totalCentavos: resumo.totalCentavos });

  // Prévia da API ao chegar no pagamento (e a cada mudança de endereço, itens ou campanha).
  // A linha (`id`) já inclui observação e adicionais: mudar um adicional refaz a prévia.
  const chaveItens = itens.map((i) => `${i.id}x${i.quantidade}`).join(',');
  useEffect(() => {
    if (etapa !== 'pagamento' || (!endereco && !retirar)) return undefined;
    let vivo = true;
    chamar((token) => api.buscarPrevia(token, { itens, enderecoId: endereco?.id, retirarNoBalcao: retirar, lojaSlug: slug, cupomId: escolhidoId }))
      .then(({ previa: p }) => {
        if (!vivo) return;
        setPrevia(p);
        // O cupom escolhido não serve neste pedido (pedido mínimo, venceu...): avisa e segue sem ele.
        if (p.cupomRecusado) {
          setAvisoCupom(avisoCupomRecusado(p.cupomRecusado));
          limparEscolha();
        } else if (p.cupomEscolhido) setAvisoCupom('');
      })
      .catch((e) => {
        if (!vivo) return;
        setPrevia(null);
        // Recusa da loja (fechada, fora da área, sem pino...): mostra já, antes do envio.
        if (e?.status && e.status !== 401 && e.status !== 404) setErro(e.message);
      });
    return () => {
      vivo = false;
    };
  }, [etapa, endereco?.id, retirar, chaveItens, slug, versaoPrevia, escolhidoId]); // eslint-disable-line react-hooks/exhaustive-deps

  // A forma escolhida saiu das opções da loja (ex.: a loja desligou o Pix pelo app): escolher de novo.
  useEffect(() => {
    if (forma && !opcoes.some((o) => o.valor === forma)) setForma('');
  }, [forma, opcoes.map((o) => o.valor).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!enderecos) {
    return erro ? (
      <View>
        <TextoErro>{erro}</TextoErro>
        <Botao titulo="Tentar de novo" variante="secundario" onPress={() => setTentativa((n) => n + 1)} estilo={{ marginTop: 12 }} />
      </View>
    ) : (
      <View style={s.carregando}>
        <ActivityIndicator color={tema.cores.acao} />
        <Text style={s.nota}>Carregando seus endereços…</Text>
      </View>
    );
  }

  if (modoEndereco === 'completar' && endereco) {
    return (
      <View>
        <TextoErro>{avisoEndereco || 'Complete o endereço: o entregador acha a sua casa pelo complemento e pelo ponto de referência.'}</TextoErro>
        <FormEndereco
          bairros={bairros}
          endereco={endereco}
          titulo="Complete o endereço"
          onCancelar={() => setModoEndereco(null)}
          onSalvo={(atualizado) => {
            setEnderecos((lista) => lista.map((e) => (e.id === atualizado.id ? atualizado : e)));
            setAvisoEndereco('');
            setModoEndereco(null);
          }}
        />
      </View>
    );
  }

  if (modoEndereco === 'novo' || (!endereco && !retirar && modoEndereco !== 'escolher')) {
    return (
      <View>
        {aceitaRetirada && (
          <Botao
            titulo="Prefiro retirar no balcão"
            variante="secundario"
            onPress={() => {
              setRetirar(true);
              setModoEndereco(null);
            }}
            bloco
            estilo={{ marginBottom: 12 }}
          />
        )}
      <FormEndereco
        bairros={bairros}
        titulo={`Endereço de entrega (${nomeLoja} entrega nestes ${agruparPorCidade(bairros).length > 1 ? 'bairros e cidades' : 'bairros'})`}
        onCancelar={enderecos.length ? () => setModoEndereco(enderecoInicialNaLoja(enderecos, bairros) ? null : 'escolher') : null}
        onSalvo={(novo) => {
          setEnderecos((lista) => [novo, ...lista.map((e) => (novo.principal ? { ...e, principal: false } : e))]);
          setEnderecoId(novo.id);
          setAvisoEndereco('');
          setRetirar(false);
          setModoEndereco(null);
        }}
      />
      </View>
    );
  }

  if (modoEndereco === 'escolher') {
    return (
      <View>
        <Titulo>Entregar em</Titulo>
        {avisoEndereco ? <TextoErro>{avisoEndereco}</TextoErro> : null}
        {enderecos.map((e) => {
          const taxa = taxaNaLoja(e, bairros);
          return (
            <Opcao
              key={e.id}
              titulo={textoEndereco(e)}
              detalhe={`${nomeDoLugar(e.bairro)}${taxa != null ? ` · entrega ${formatarPreco(taxa)}` : ` · ${nomeLoja} não entrega neste bairro`}`}
              marcada={e.id === enderecoId}
              desabilitada={taxa == null}
              onPress={() => {
                setEnderecoId(e.id);
                setRetirar(false);
                setAvisoEndereco('');
                setErro('');
                setModoEndereco(null);
              }}
            />
          );
        })}
        {enderecos.length < 10 && <Botao titulo="+ Novo endereço" variante="texto" onPress={() => setModoEndereco('novo')} estilo={{ marginTop: 8 }} />}
      </View>
    );
  }

  const incompleto = !retirar && endereco && !enderecoCompleto(endereco);
  const cartaoDados = (
    <View style={s.cartao}>
      <View style={s.linhaDado}>
        <View style={s.dado}>
          <Text style={s.rotulo}>Telefone</Text>
          <Text style={s.valor}>{formatarTelefone(cliente.telefone)}</Text>
        </View>
        <Botao titulo="Alterar" variante="texto" onPress={onEditarTelefone} />
      </View>
      {semEntregadores ? (
        <View style={[s.divisoria, { paddingTop: 8 }]}>
          <TextoErro>
            {`Sem entregadores disponíveis no momento.${aceitaRetirada ? ' Você pode retirar no balcão.' : ' Tente de novo em alguns minutos.'}`}
          </TextoErro>
        </View>
      ) : null}
      {aceitaRetirada && (
        <View style={[s.divisoria, { paddingTop: 8 }]}>
          <Text style={s.rotulo}>Como receber</Text>
          <Opcao titulo="Entregar no endereço" marcada={!retirar} desabilitada={semEntregadores} onPress={() => setRetirar(false)} />
          <Opcao titulo="Retirar no balcão" detalhe={loja?.endereco ?? undefined} marcada={retirar} onPress={() => setRetirar(true)} />
        </View>
      )}
      {!retirar && endereco ? (
        <View style={[s.linhaDado, s.divisoria]}>
          <View style={s.dado}>
            <Text style={s.rotulo}>Entregar em</Text>
            <Text style={s.valor}>{textoEndereco(endereco)}</Text>
            <Text style={s.nota}>
              {nomeDoLugar(endereco.bairro)}
              {endereco.referencia ? ` · ${endereco.referencia}` : ''}
            </Text>
          </View>
          <Botao titulo="Trocar" variante="texto" onPress={() => setModoEndereco('escolher')} />
        </View>
      ) : null}
      {!retirar && !endereco ? (
        <Botao titulo="Escolher endereço de entrega" variante="texto" onPress={() => setModoEndereco(enderecos.length ? 'escolher' : 'novo')} />
      ) : null}
    </View>
  );

  if (etapa === 'confirmar') {
    return (
      <View>
        <Titulo>{`Confirme seus dados, ${cliente.nome.split(' ')[0]}`}</Titulo>
        {cartaoDados}
        {incompleto ? (
          <>
            <TextoErro>Complete o endereço: informe o complemento e um ponto de referência para o entregador.</TextoErro>
            <Botao titulo="Completar endereço" onPress={() => setModoEndereco('completar')} bloco estilo={{ marginTop: 12 }} />
          </>
        ) : (
          <Botao
            titulo="Confirmar dados"
            desabilitado={!retirar && (!endereco || semEntregadores)}
            onPress={() =>
              setEtapa(!retirar && comMapa && precisaConfirmarPino(endereco) && !pinoPulado.has(endereco.id) ? 'pino' : 'pagamento')
            }
            bloco
            estilo={{ marginTop: 16 }}
          />
        )}
        <Botao titulo="Não é você? Sair" variante="texto" onPress={sair} bloco estilo={{ marginTop: 4 }} />
      </View>
    );
  }

  if (etapa === 'pino') {
    return (
      <ConfirmarPino
        endereco={endereco}
        chamar={chamar}
        aoConfirmar={(atualizado) => {
          setEnderecos((lista) => lista.map((e) => (e.id === atualizado.id ? atualizado : e)));
          setEtapa('pagamento');
        }}
        aoPular={() => {
          setPinoPulado((p) => new Set(p).add(endereco.id));
          setEtapa('pagamento');
        }}
      />
    );
  }

  const pixOnline = forma === PIX_ONLINE;
  const cartaoOnline = forma === CARTAO_APP;
  const online = pixOnline || cartaoOnline;
  const precisaEmail = online && (!cliente.email || pedirEmail);
  // "Exigir telefone verificado para pedir": o pedido só sai com o celular confirmado por SMS.
  const precisaVerificar = precisaVerificarParaPedir(loja, cliente, recusadoNaoVerificado);

  const enviar = async () => {
    setErro('');
    if (!forma) return setErro('Escolha a forma de pagamento.');
    if (troco.erro) return setErro(troco.erro);
    if (!podePedir) return setErro('Estamos fechados ou sem conexão agora: não dá para enviar o pedido.');
    if (precisaEmail && !emailValido(emailTexto)) return setErro('Informe um e-mail válido para pagar pelo app.');
    if (precisaVerificar) return setErro(TEXTO_CONFIRMAR_PARA_PEDIR);
    // Bebida alcoólica: a declaração de 18+ (pergunta só se este aparelho ainda não confirmou).
    const comAlcool = temBebidaAlcoolica(itens, produtosPorId);
    if (comAlcool && !(await confirmarMaioridade())) return setErro(RECUSA_MAIORIDADE);
    setEnviando(true);
    let criado = false;
    try {
      // E-mail do pagador (Decisão 13): pedido uma vez e salvo no cadastro.
      if (precisaEmail) {
        const { cliente: novo } = await chamar((token) => api.salvarEmail(token, emailTexto.trim()));
        aplicarCliente(novo);
        setPedirEmail(false);
      }
      const corpo = corpoDoPedido(itens, {
        enderecoId,
        retirarNoBalcao: retirar,
        formaPagamento: forma,
        trocoParaCentavos: troco.trocoParaCentavos,
        chaveIdempotencia: chave.current,
        totalEsperadoCentavos: resumo.totalCentavos,
        lojaSlug: slug,
        maioridadeConfirmada: comAlcool,
        cupomId: escolhidoId,
      });
      const r = await chamar((token) => api.enviarPedido(token, corpo));
      criado = true;
      // O cupom ficou preso a este pedido: sai da escolha e a carteira mostra como usado.
      if (escolhidoId != null) {
        limparEscolha();
        recarregarCupons();
      }
      if (r.pagamento) {
        // Pix ou cartão: a tela própria acompanha o pagamento; a sacola fica até a aprovação.
        const daLoja = loja ? { slug, nome: loja.nome } : null;
        if (r.pagamento.metodo === 'CARTAO_ONLINE') {
          await salvarCartaoPendente(cartaoParaGuardar(r, daLoja));
          router.replace('/sacola/cartao?abrir=1');
          return;
        }
        await salvarPixPendente(pixParaGuardar(r, daLoja));
        router.replace('/sacola/pix');
        return;
      }
      const { pedido } = r;
      setPedidoEnviado(pedido);
      router.replace('/sacola/enviado');
      substituir([]); // o pedido já existe: a sacola esvazia na hora
      recarregarUltimo();
    } catch (e) {
      const pix = interpretarErroDoPix(e, cartaoOnline ? 'CARTAO' : 'PIX');
      if (pix) {
        // O pedido anterior foi encerrado (Pix não gerado ou expirado): o próximo é outro.
        if (pix.acao === 'novaChave' || pix.novaChave) chave.current = novaChavePedido();
        if (pix.acao === 'email') {
          // E-mail recusado pelo Mercado Pago: o campo volta preenchido para o cliente corrigir.
          if (pix.novaChave) setEmailTexto(cliente.email ?? '');
          setPedirEmail(true);
        }
        if (pix.acao === 'formas') setVersaoPrevia((n) => n + 1);
        return setErro(pix.mensagem);
      }
      const r = interpretarErroDoEnvio(e, {
        itens,
        taxaBairroCentavos: taxaBairro,
        taxaEntregaCentavos: resumo.taxaEntregaCentavos,
        cupomCentavos: resumo.cupom?.descontoCentavos ?? 0,
      });
      if (r.acao === 'sair') return; // a sessão já foi encerrada: a tela volta para o login
      if (r.acao === 'endereco') {
        // A loja não entrega no bairro (a área mudou no meio): mensagem clara e a lista para trocar.
        setBairros((b) => b.filter((x) => x.id !== endereco.bairro.id));
        setAvisoEndereco(r.mensagem);
        setEnderecoId(null);
        setEtapa('confirmar');
        setModoEndereco('escolher');
        return;
      }
      if (r.acao === 'semEntregadores') {
        setRecusadoSemEntregadores(true);
        recarregarCardapio();
        setEtapa('confirmar');
        setErro(r.mensagem);
        return;
      }
      if (r.acao === 'verificar') {
        setRecusadoNaoVerificado(true);
        setErro(r.mensagem);
        return;
      }
      if (r.acao === 'completar') {
        setAvisoEndereco(r.mensagem);
        setEtapa('confirmar');
        setModoEndereco('completar');
        return;
      }
      if (r.acao === 'preco') {
        // Nada foi criado nem baixado: atualiza a sacola, a taxa e a regra de frete; a mesma chave vale.
        if (r.itens) substituir(r.itens);
        if (r.taxaBairroCentavos != null) {
          if (endereco) setBairros((b) => b.map((x) => (x.id === endereco.bairro.id ? { ...x, taxaCentavos: r.taxaBairroCentavos } : x)));
        }
        if (r.freteGratis) setFreteDaApi(r.freteGratis);
        recarregarCardapio();
        setVersaoPrevia((n) => n + 1);
      }
      if (r.acao === 'cardapio') recarregarCardapio();
      if (r.acao === 'cupom') {
        // O cupom não vale mais (usado em outro aparelho, venceu...): sai do pedido; a prévia refaz o total.
        limparEscolha();
        recarregarCupons();
        setVersaoPrevia((n) => n + 1);
      }
      if (r.acao === 'formas') {
        // Loja híbrida: a forma não vale para este endereço (outra cidade só pelo app; Abatiá só na entrega).
        setForma('');
        setVersaoPrevia((n) => n + 1);
      }
      setErro(r.mensagem);
    } finally {
      if (!criado) setEnviando(false);
    }
  };

  // Desconto no frete (outra cidade): a taxa riscada com o valor pago; a linha verde só com o cupom.
  const exibicao = resumoComDescontoFrete(resumo, retirar ? null : previa);

  return (
    <View>
      <Titulo
        subtitulo={
          opcoes.length === 0
            ? undefined
            : retirar
            ? opcoes.some((o) => o.agora)
              ? 'Pague agora pelo app ou no balcão, ao retirar.'
              : 'Pagamento no balcão, ao retirar.'
            : opcoes.some((o) => o.agora)
              ? 'Pague agora pelo app ou na entrega.'
              : 'Pagamento na entrega.'
        }
      >
        Forma de pagamento
      </Titulo>
      {somenteOnline ? (
        <Text style={s.rotulo} accessibilityRole="alert">
          {opcoes.length ? AVISO_SOMENTE_ONLINE : `${AVISO_SOMENTE_ONLINE} Esta loja não aceita pagamento online agora.`}
        </Text>
      ) : null}
      {!somenteOnline && opcoes.length === 0 ? <TextoErro>{avisoSemFormas({ bairro: retirar ? null : bairroDaLoja, loja })}</TextoErro> : null}
      {opcoes.map((f, i) => (
        <View key={f.valor}>
          {!f.agora && i > 0 && opcoes[i - 1].agora && <Text style={[s.rotulo, s.grupo]}>{retirar ? 'Pagar na retirada' : 'Pagar na entrega'}</Text>}
          <Opcao titulo={f.rotulo} detalhe={f.detalhe} marcada={forma === f.valor} onPress={() => setForma(f.valor)} />
        </View>
      ))}

      {precisaEmail && (
        <Campo
          rotulo="Seu e-mail (o Mercado Pago pede para pagar pelo app)"
          value={emailTexto}
          onChangeText={setEmailTexto}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          placeholder="voce@exemplo.com"
        />
      )}

      {precisaVerificar && (
        <VerificarTelefone
          obrigatorio
          texto={TEXTO_CONFIRMAR_PARA_PEDIR}
          aoVerificar={() => {
            setRecusadoNaoVerificado(false);
            setErro('');
            setVersaoPrevia((n) => n + 1);
          }}
        />
      )}

      {!precisaVerificar && previa?.verificarTelefoneCupom && (
        <VerificarTelefone
          texto={TEXTO_CUPOM_VERIFICAR}
          aoVerificar={(novo) => {
            aplicarCliente(novo);
            setVersaoPrevia((n) => n + 1);
          }}
        />
      )}

      {!precisaVerificar && previa?.campanha?.disponivelSeVerificar && (
        <VerificarTelefone
          aoVerificar={(novo) => {
            aplicarCliente(novo);
            setVersaoPrevia((n) => n + 1);
          }}
        />
      )}

      {forma === 'DINHEIRO' && (
        <View style={s.troco}>
          <Pressable style={s.linhaTroco} onPress={() => setPrecisaTroco((v) => !v)} accessibilityRole="switch" accessibilityState={{ checked: precisaTroco }}>
            <Text style={s.valor}>Preciso de troco</Text>
            <Switch value={precisaTroco} onValueChange={setPrecisaTroco} trackColor={{ true: tema.cores.acao }} />
          </Pressable>
          {precisaTroco && (
            <Campo
              rotulo="Troco para quanto? (R$)"
              value={trocoTexto}
              onChangeText={setTrocoTexto}
              keyboardType="decimal-pad"
              placeholder="100"
              erro={trocoTexto ? troco.erro : null}
            />
          )}
        </View>
      )}

      <View style={[s.cartao, { marginTop: 16 }]}>
        <View style={s.linhaResumo}>
          <Text style={s.rotuloResumo}>Itens</Text>
          <Text style={s.valor}>{formatarPreco(resumo.subtotalCentavos)}</Text>
        </View>
        {retirar ? (
          <View style={s.linhaResumo}>
            <Text style={s.rotuloResumo}>Retirada no balcão</Text>
            <Text style={s.valor}>Sem taxa</Text>
          </View>
        ) : (
          <View style={s.linhaResumo}>
            <Text style={s.rotuloResumo}>{`Taxa de entrega (${nomeDoLugar(endereco.bairro)})`}</Text>
            <View style={s.valoresTaxa}>
              {exibicao.taxaCheiaCentavos != null ? (
                <Text style={[s.nota, s.riscado]} accessibilityLabel={`de ${formatarPreco(exibicao.taxaCheiaCentavos)}`}>
                  {formatarPreco(exibicao.taxaCheiaCentavos)}
                </Text>
              ) : null}
              <Text style={[s.valor, exibicao.taxaEntregaCentavos === 0 && s.gratis]}>{textoTaxa(exibicao.taxaEntregaCentavos)}</Text>
            </View>
          </View>
        )}
        {exibicao.descontoFrete && <Text style={[s.nota, s.gratis]}>{`${exibicao.descontoFrete.nome}: − ${formatarPreco(exibicao.descontoFrete.descontoCentavos)} 🎉`}</Text>}
        {previa?.origemFreteGratis === 'CAMPANHA' && <Text style={[s.nota, s.gratis]}>Frete grátis da primeira compra 🎉</Text>}
        {exibicao.cupom && (
          <View style={s.linhaResumo} accessibilityLabel={`${exibicao.cupom.nome}: menos ${formatarPreco(exibicao.cupom.descontoCentavos)}`}>
            <Text style={[s.rotuloResumo, s.gratis, { flexShrink: 1 }]}>{exibicao.cupom.nome}</Text>
            <Text style={[s.valor, s.gratis, { flexShrink: 0 }]}>{`− ${formatarPreco(exibicao.cupom.descontoCentavos)}`}</Text>
          </View>
        )}
        {avisoCupom ? <Text style={[s.nota, s.avisoCupom]} accessibilityLiveRegion="polite">{avisoCupom}</Text> : null}
        <View style={[s.linhaResumo, s.divisoria]}>
          <Text style={s.total}>Total</Text>
          <Text style={s.total}>{formatarPreco(resumo.totalCentavos)}</Text>
        </View>
      </View>
      <View style={s.linhaDado}>
        <Text style={[s.nota, { flex: 1 }]}>
          {retirar ? `Retirar no balcão de ${nomeLoja}` : textoEndereco(endereco)} · {formatarTelefone(cliente.telefone)}
        </Text>
        <Botao titulo="Alterar" variante="texto" onPress={() => setEtapa('confirmar')} />
      </View>

      <TextoErro>{erro}</TextoErro>
      <Botao
        titulo={enviando ? 'Enviando…' : `${pixOnline ? 'Gerar Pix' : cartaoOnline ? 'Pagar com cartão' : 'Enviar pedido'} · ${formatarPreco(resumo.totalCentavos)}`}
        onPress={enviar}
        carregando={enviando}
        desabilitado={itens.length === 0 || precisaVerificar || opcoes.length === 0}
        bloco
        estilo={{ marginTop: 16 }}
      />
    </View>
  );
}

/**
 * Endereço sem pino: abre o mapa já buscando pelo texto salvo. "Confirmar local"
 * grava o pino no endereço (o texto não muda); "Agora não" segue sem pino.
 */
function ConfirmarPino({ endereco, chamar, aoConfirmar, aoPular }) {
  const [pino, setPino] = useState(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const campos = {
    rua: endereco.rua,
    numero: endereco.numero,
    complemento: endereco.complemento ?? '',
    referencia: endereco.referencia ?? '',
    bairroId: endereco.bairro.id,
  };

  const confirmar = async () => {
    setSalvando(true);
    setErro('');
    try {
      const { endereco: atualizado } = await chamar((token) => api.atualizarEndereco(token, endereco.id, corpoDoEndereco(campos, pino)));
      aoConfirmar(atualizado);
    } catch (e) {
      setErro(e?.status ? e.message : ERRO_GENERICO);
      setSalvando(false);
    }
  };

  return (
    <View>
      <Titulo subtitulo={`${textoEndereco(endereco)} · ${nomeDoLugar(endereco.bairro)}`}>Confirme no mapa onde entregar</Titulo>
      <MapaPino
        pino={pino}
        aoMudar={setPino}
        aoBuscar={() => chamar((token) => api.geocodificarEndereco(token, campos))}
        buscarAoAbrir
      />
      <TextoErro>{erro}</TextoErro>
      <Botao titulo={salvando ? 'Salvando…' : 'Confirmar local'} onPress={confirmar} carregando={salvando} desabilitado={!pino} bloco estilo={{ marginTop: 16 }} />
      <Botao titulo="Agora não" variante="texto" onPress={aoPular} bloco estilo={{ marginTop: 4 }} />
    </View>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    carregando: { alignItems: 'center', gap: 8, padding: 24 },
    cartao: {
      backgroundColor: t.cores.superficie,
      borderRadius: t.raio.normal,
      borderWidth: 1,
      borderColor: t.cores.borda,
      paddingHorizontal: 14,
      paddingVertical: 4,
      marginTop: 12,
    },
    linhaDado: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
    divisoria: { borderTopWidth: 1, borderTopColor: t.cores.borda },
    dado: { flex: 1 },
    rotulo: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave },
    grupo: { marginTop: 12, marginBottom: 4 },
    valor: { fontSize: t.fontes.tamanho.normal, color: t.cores.texto, fontWeight: t.fontes.peso.medio },
    nota: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave },
    troco: { marginTop: 8 },
    linhaTroco: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: 14,
      borderWidth: 1,
      borderColor: t.cores.borda,
      borderRadius: t.raio.pequeno,
      backgroundColor: t.cores.superficie,
    },
    linhaResumo: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 8 },
    rotuloResumo: { fontSize: t.fontes.tamanho.normal, color: t.cores.textoSuave, flexShrink: 1 },
    gratis: { color: t.cores.sucesso, fontWeight: t.fontes.peso.forte },
    avisoCupom: { color: t.cores.erro, fontWeight: t.fontes.peso.medio },
    valoresTaxa: { flexDirection: 'row', alignItems: 'baseline', gap: 6, flexShrink: 0 },
    riscado: { textDecorationLine: 'line-through' },
    total: { fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.forte, color: t.cores.texto },
  });
