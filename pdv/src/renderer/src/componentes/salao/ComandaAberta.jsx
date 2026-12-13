import { useCallback, useEffect, useRef, useState } from 'react';
import { chamar, pdv } from '../../lib/pdv.js';
import { formatarPeso, formatarPreco } from '../../lib/formatar.js';
import {
  aEnviarDaLinha,
  adicionaisDoProduto,
  filtrarProdutos,
  idParaDividir,
  idParaRemover,
  linhasDaComanda,
  mensagemDaReimpressao,
  opcoesDoItem,
  primeiroLancavel,
  seloDePagamento,
  seloDoGarcom,
  teclaVaiParaBusca,
  tempoAberta,
  textoAEnviar,
  unidadesAEnviar,
  acaoAoVoltar,
  estadoNaComanda,
} from '../../lib/salao.js';
import { itemComPagamento } from '@restaurante/shared/recebimento';
import { TecladoPeso } from './TecladoPeso.jsx';
import { TelaReceber } from './TelaReceber.jsx';
import { DialogoDividir } from './DialogosReceber.jsx';
import { DialogoAdicionais, DialogoEnviarCozinha, DialogoObservacao, DialogoQuantidade, DialogoReimprimir } from './DialogosItem.jsx';
import { ListaAdicionais } from '../ListaAdicionais.jsx';
import { DialogoPizza } from '../DialogoPizza.jsx';
import { DialogoOpcao } from '../DialogoOpcao.jsx';
import { DialogoEscolhas } from '../DialogoEscolhas.jsx';
import { pizzaParaApi, precoNoBotao } from '../../lib/pizza.js';

/** Erros em que o cardápio mudou (recarrega a grade): estoque, produto, adicional, insumo, tamanho e borda da pizza. */
const CARDAPIO_MUDOU = [
  'ESTOQUE_INSUFICIENTE',
  'PRODUTO_INDISPONIVEL',
  'ADICIONAL_INDISPONIVEL',
  'INSUMO_PENDENTE',
  'TAMANHO_INDISPONIVEL',
  'BORDA_INDISPONIVEL',
];
import { MenuContexto } from '../MenuContexto.jsx';

/**
 * Uma comanda aberta: "Prato por kg" (teclado de gramas), grade de produtos
 * do turno, busca de produtos (nome ou código) e a lista de itens com o ×
 * (tira uma unidade) e o menu do botão direito (observação, adicionais,
 * quantidade, remover a linha). Cada toque LANÇA na hora (a API baixa o estoque no
 * lançamento); os lançamentos vão em fila, um por vez, para a tela mostrar
 * sempre o estado mais novo da comanda.
 *
 * "← Voltar" (no topo, como o Esc) volta para a grade; com itens a enviar, pergunta antes.
 * Lançar não imprime: "Enviar à cozinha e sair" (embaixo, acima do "Receber e finalizar") manda as unidades ainda não enviadas
 * (ordem de produção em cada ilha). Esc com itens a enviar pergunta antes de sair.
 * "Receber e finalizar" abre a tela de receber por item (pagamentos parciais em formas diferentes,
 * divisão de uma unidade em partes, pré-conta) e finaliza com tudo pago (enviando o que faltava).
 * Item pago não sai nem muda ("Item já pago."); "Imprimir pré-conta" não fecha nada.
 */
export function ComandaAberta({ comanda, agora, aoMudar, aoFechada, aoVoltar, guardaSaida }) {
  const [cardapio, setCardapio] = useState(null);
  const [turnoId, setTurnoId] = useState(null);
  const [categoriaId, setCategoriaId] = useState(null);
  const [erroCardapio, setErroCardapio] = useState('');
  const [teclado, setTeclado] = useState(null); // produto por kg
  const [pizzaDe, setPizzaDe] = useState(null); // sabor ou "Monte sua pizza" (diálogo)
  const [opcaoDe, setOpcaoDe] = useState(null); // produto com escolha obrigatória (ex.: Copo/Jarra)
  const [fechando, setFechando] = useState(false);
  const [pendentes, setPendentes] = useState(0);
  const [erro, setErro] = useState('');
  const [confirmarRemocao, setConfirmarRemocao] = useState(null); // itemId | 'comanda'
  const [removendo, setRemovendo] = useState(false);
  const fila = useRef(Promise.resolve());
  const [busca, setBusca] = useState('');
  const [menu, setMenu] = useState(null); // { linha, x, y } do botão direito
  const origemMenu = useRef(null);
  const [editando, setEditando] = useState(null); // { tipo: 'observacao' | 'adicionais' | 'quantidade', linha }
  const [removerLinha, setRemoverLinha] = useState(null); // ids[0] da linha a remover inteira
  const campoBusca = useRef(null);
  const [perguntarEnvio, setPerguntarEnvio] = useState(false);
  const [enviandoCozinha, setEnviandoCozinha] = useState(false);
  const [documentos, setDocumentos] = useState(null); // "Reimprimir" com mais de um documento
  const [aviso, setAviso] = useState('');
  const [buscandoDocumentos, setBuscandoDocumentos] = useState(false);
  const [opcaoTicket, setOpcaoTicket] = useState('PERGUNTAR');
  const [imprimindoPreConta, setImprimindoPreConta] = useState(false);
  const aEnviar = unidadesAEnviar(comanda.itens);
  // Sair por outro caminho (aba Delivery, F2, Sair): a tela principal pergunta pela guarda.
  const aEnviarRef = useRef(aEnviar);
  aEnviarRef.current = aEnviar;
  const aoMudarRef = useRef(aoMudar);
  aoMudarRef.current = aoMudar;
  useEffect(
    () =>
      guardaSaida?.registrar({
        aEnviar: () => aEnviarRef.current,
        enviar: async () => {
          await fila.current;
          const { comanda: atual } = await chamar(pdv.comandas.enviar(comanda.id));
          aoMudarRef.current(atual);
        },
      }),
    [guardaSaida, comanda.id],
  );

  const carregarCardapio = useCallback(async (id) => {
    try {
      const c = await chamar(pdv.cardapio.obter(id));
      setCardapio(c);
      setErroCardapio('');
    } catch (err) {
      setErroCardapio(err.message);
    }
  }, []);

  useEffect(() => {
    carregarCardapio(turnoId);
  }, [turnoId, carregarCardapio]);

  // Ticket da conta ao finalizar (opção da loja: sempre, nunca ou perguntar). Sem resposta: perguntar.
  useEffect(() => {
    chamar(pdv.salao.opcoes())
      .then((o) => setOpcaoTicket(o?.ticketContaSalao ?? 'PERGUNTAR'))
      .catch(() => setOpcaoTicket('PERGUNTAR'));
  }, []);

  // A retaguarda mudou produtos, preços, estoque ou turnos: recarrega a grade.
  useEffect(() => pdv.aoEvento('cardapio:atualizado', () => carregarCardapio(turnoId)), [turnoId, carregarCardapio]);

  const categorias = cardapio?.categorias ?? [];
  useEffect(() => {
    if (!categorias.some((c) => c.id === categoriaId)) setCategoriaId(categorias[0]?.id ?? null);
  }, [categorias, categoriaId]);
  const categoria = categorias.find((c) => c.id === categoriaId);

  /**
   * Volta para a grade de comandas (a comanda continua aberta). Com itens ainda não enviados à
   * cozinha, pergunta antes ("Enviar N itens à cozinha?"): o mesmo caminho do Esc e do botão "Voltar".
   */
  const voltar = useCallback(() => {
    if (acaoAoVoltar(aEnviar) === 'perguntar') setPerguntarEnvio(true);
    else aoVoltar();
  }, [aEnviar, aoVoltar]);

  // Esc: limpa a busca; depois desfaz a confirmação; depois volta para a grade
  // de comandas (com teclado/fechamento abertos, o <dialog> trata).
  // Letra ou número digitado fora de um campo começa uma busca nova.
  useEffect(() => {
    function aoTeclar(e) {
      if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
      const emCampo = e.target.closest?.('input, textarea, select, [contenteditable="true"]');
      if (e.key !== 'Escape') {
        if (emCampo || !teclaVaiParaBusca(e)) return;
        // Fora do campo, a tecla começa uma busca nova (não soma ao que ficou de antes).
        e.preventDefault();
        setBusca(e.key);
        campoBusca.current?.focus();
        return;
      }
      if (e.target.closest?.('.campo-tempo')) return;
      e.preventDefault();
      if (busca) {
        setBusca('');
        campoBusca.current?.focus();
      } else if (removerLinha) setRemoverLinha(null);
      else if (confirmarRemocao) setConfirmarRemocao(null);
      else voltar();
    }
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, [voltar, confirmarRemocao, removerLinha, busca]);

  /** Envia à cozinha o que falta (espera a fila de lançamentos) e volta à grade. Erro sobe. */
  async function enviarESair() {
    await fila.current;
    const { comanda: atual, enviados } = await chamar(pdv.comandas.enviar(comanda.id));
    aoMudar(atual);
    aoFechada(atual, enviados > 0 ? `${textoEnviados(enviados)} para a cozinha: ${atual.nomeCliente}.` : '');
  }

  /** "Reimprimir": um documento = reimprime direto; mais de um = pergunta qual (como no delivery). */
  async function reimprimir() {
    setErro('');
    setAviso('');
    setBuscandoDocumentos(true);
    try {
      const { documentos: lista } = await chamar(pdv.comandas.documentos(comanda.id));
      if (!lista.length) setAviso('Nada para reimprimir: nenhum item foi para a cozinha ainda.');
      else if (lista.length === 1) await reimprimirDocumento(lista[0]);
      else setDocumentos(lista);
    } catch (err) {
      tratarErro(err);
    } finally {
      setBuscandoDocumentos(false);
    }
  }

  async function reimprimirDocumento(doc) {
    await chamar(pdv.comandas.reimprimir(comanda.id, doc.trabalhoId));
    setAviso(mensagemDaReimpressao(doc));
  }

  async function clicarEnviarESair() {
    setErro('');
    setEnviandoCozinha(true);
    try {
      await enviarESair();
    } catch (err) {
      tratarErro(err);
      setEnviandoCozinha(false);
    }
  }

  function tratarErro(err) {
    setErro(err.message);
    if (CARDAPIO_MUDOU.includes(err.codigo)) carregarCardapio(turnoId);
    // Outra atendente fechou/cancelou: a comanda some da grade.
    if (err.codigo === 'PEDIDO_ENCERRADO' || err.status === 404) aoFechada(null, err.message);
  }

  /** Enfileira o lançamento; devolve a promessa (o teclado espera para fechar). */
  function lancar(item) {
    setErro('');
    setPendentes((n) => n + 1);
    const tarefa = fila.current.then(async () => {
      try {
        const { comanda: atual } = await chamar(pdv.comandas.lancarItem(comanda.id, item));
        aoMudar(atual);
        carregarCardapio(turnoId); // saldo da grade
      } finally {
        setPendentes((n) => n - 1);
      }
    });
    fila.current = tarefa.catch(() => {});
    return tarefa;
  }

  // Pizza: abre o diálogo (tamanho, sabores, borda); escolha obrigatória: a escolha; o resto lança 1.
  const lancarProduto = (p) =>
    p.pizza ? setPizzaDe(p) : p.escolhas?.length || p.opcoes?.itens?.length ? setOpcaoDe(p) : lancar({ produtoId: p.id, quantidade: 1 }).catch(tratarErro);
  /** Resultado da busca: prato por kg abre o teclado de peso; o resto lança 1. */
  const escolherResultado = (p) => (p.porKg ? setTeclado(p) : lancarProduto(p));

  const resultados = filtrarProdutos(cardapio, busca);
  const buscando = busca.trim() !== '';

  /** Enter na busca: lança o primeiro que não está esgotado e limpa o campo. */
  function aoTeclarBusca(e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const primeiro = primeiroLancavel(resultados);
    if (!primeiro) return;
    escolherResultado(primeiro);
    setBusca('');
  }

  async function remover(itemId) {
    setRemovendo(true);
    setErro('');
    try {
      await fila.current;
      const { comanda: atual } = await chamar(pdv.comandas.removerItem(comanda.id, itemId));
      aoMudar(atual);
      carregarCardapio(turnoId);
      setConfirmarRemocao(null);
    } catch (err) {
      tratarErro(err);
    } finally {
      setRemovendo(false);
    }
  }

  /** Relê a comanda (um item sumiu por obra de outro PDV); fechada = volta à grade. */
  async function recarregarComanda() {
    try {
      const { comanda: atual } = await chamar(pdv.comandas.obter(comanda.id));
      aoMudar(atual);
    } catch (err) {
      tratarErro(err);
    }
  }

  /** Mudança numa linha (observação, quantidade, remover): espera a fila de lançamentos. Erro sobe para quem chamou. */
  async function mudarLinha(acao) {
    setErro('');
    try {
      await fila.current;
      const { comanda: atual } = await chamar(acao());
      aoMudar(atual);
      carregarCardapio(turnoId);
    } catch (err) {
      if (err.codigo === 'PEDIDO_ENCERRADO') tratarErro(err);
      else if (CARDAPIO_MUDOU.includes(err.codigo)) carregarCardapio(turnoId);
      else if (['ITEM_JA_REMOVIDO', 'ITEM_PAGO', 'ITEM_DIVIDIDO'].includes(err.codigo) || err.status === 404) recarregarComanda();
      throw err;
    }
  }

  const salvarObservacao = (dados) => mudarLinha(() => pdv.comandas.observacao(comanda.id, dados));
  const salvarQuantidade = (dados) => mudarLinha(() => pdv.comandas.quantidade(comanda.id, dados));
  const salvarAdicionais = (dados) => mudarLinha(() => pdv.comandas.adicionais(comanda.id, dados));
  /** Produto de outro turno (fora do cardápio carregado): só os adicionais que a linha já tem. */
  const opcoesDaLinha = (linha) =>
    (linha.adicionais ?? []).map((a) => ({ id: a.adicionalId, nome: a.nome, precoCentavos: a.precoUnitarioCentavos }));
  /** Adicionais do produto da linha no cardápio carregado (null = produto de outro turno). */
  const opcoesDeAdicionais = (linha) => adicionaisDoProduto(cardapio, linha.produtoId);

  /** "Remover item" do menu: a linha inteira (uma unidade só = o mesmo DELETE do ×). */
  async function removerLinhaInteira(l) {
    setRemovendo(true);
    try {
      await mudarLinha(() =>
        l.ids.length === 1
          ? pdv.comandas.removerItem(comanda.id, l.ids[0])
          : pdv.comandas.quantidade(comanda.id, { itemIds: l.ids, quantidade: 0 }),
      );
      setRemoverLinha(null);
    } catch (err) {
      setErro(err.message);
    } finally {
      setRemovendo(false);
    }
  }

  /** Opções do botão direito desta linha (vazia = linha paga). */
  const opcoesDaLinhaNoMenu = (linha) =>
    opcoesDoItem(linha, { comAdicionais: Boolean(opcoesDeAdicionais(linha)?.length), salao: true });

  function abrirMenu(e, linha) {
    e.preventDefault();
    if (confirmarRemocao || removerLinha) return;
    if (!opcoesDaLinhaNoMenu(linha).length) {
      setAviso('Item já pago.');
      return;
    }
    const origem = e.currentTarget;
    origemMenu.current = origem;
    if (e.type === 'contextmenu' && e.clientX) setMenu({ linha, x: e.clientX, y: e.clientY });
    else {
      const r = origem.getBoundingClientRect();
      setMenu({ linha, x: r.left + 24, y: r.top + r.height / 2 });
    }
  }

  /** Fechar sem escolher devolve o foco para a linha (teclado continua dali). */
  const fecharMenu = useCallback(() => {
    setMenu(null);
    origemMenu.current?.focus?.();
  }, []);

  function escolherNoMenu(opcao) {
    const linha = menu.linha;
    setMenu(null);
    if (opcao === 'remover') {
      setConfirmarRemocao(null);
      setRemoverLinha(linha.ids[0]);
    } else if (opcao === 'desfazerDivisao') {
      mudarLinha(() => pdv.comandas.desfazerDivisao(comanda.id, linha.ids[0]))
        .then(() => setAviso(`Divisão de ${linha.nome} desfeita.`))
        .catch((err) => setErro(err.message));
    } else {
      setEditando({ tipo: opcao, linha });
    }
  }

  async function excluirComanda() {
    setRemovendo(true);
    try {
      const { pedido } = await chamar(pdv.pedidos.cancelar(comanda.id));
      aoFechada(pedido, `Comanda de ${comanda.nomeCliente} excluída.`);
    } catch (err) {
      tratarErro(err);
      setRemovendo(false);
    }
  }

  /** Ação da tela de receber: espera a fila de lançamentos, chama a API e atualiza a comanda. Erro sobe. */
  async function naComanda(acao) {
    await fila.current;
    try {
      const { comanda: atual } = await chamar(acao());
      aoMudar(atual);
    } catch (err) {
      if (err.codigo === 'PEDIDO_ENCERRADO') tratarErro(err);
      else recarregarComanda();
      throw err;
    }
  }

  async function imprimirPreConta() {
    setErro('');
    setAviso('');
    setImprimindoPreConta(true);
    try {
      await fila.current;
      await chamar(pdv.comandas.preConta(comanda.id));
      setAviso('Pré-conta enviada para a impressora.');
    } catch (err) {
      tratarErro(err);
    } finally {
      setImprimindoPreConta(false);
    }
  }

  const acoesDeReceber = {
    receber: (dados) => naComanda(() => pdv.comandas.receber(comanda.id, dados)),
    desfazer: (recebimentoId) => naComanda(() => pdv.comandas.desfazerRecebimento(comanda.id, recebimentoId)),
    dividir: (itemId, partes) => naComanda(() => pdv.comandas.dividir(comanda.id, itemId, partes)),
    desfazerDivisao: (itemId) => naComanda(() => pdv.comandas.desfazerDivisao(comanda.id, itemId)),
    preConta: async () => {
      await fila.current;
      await chamar(pdv.comandas.preConta(comanda.id));
    },
    finalizar: async (imprimirConta) => {
      await fila.current;
      const { comanda: fechada, trabalho } = await chamar(pdv.comandas.fechar(comanda.id, { imprimirConta }));
      const conta = trabalho ? ' Ticket da conta enviado para a impressora.' : '';
      aoFechada(fechada, `Comanda de ${fechada.nomeCliente} finalizada: ${formatarPreco(fechada.totalCentavos)}.${conta}`);
    },
  };

  const porKg = cardapio?.porKg ?? [];
  const vazia = comanda.itens.length === 0;

  return (
    <div className="comanda">
      <section className="grade comanda__grade" aria-label="Lançar itens">
        <div className="grade__topo">
          <button type="button" className="botao botao--pequeno botao--contorno" disabled={enviandoCozinha}
            onClick={voltar} title="Voltar às comandas (Esc). A comanda continua aberta.">
            ← Voltar
          </button>
          {cardapio?.turnos?.length > 1 && (
            <div className="segmentado" role="group" aria-label="Turno">
              {cardapio.turnos.map((t) => (
                <button key={t.id} type="button" aria-pressed={cardapio.turno?.id === t.id}
                  className={`segmentado__opcao ${cardapio.turno?.id === t.id ? 'segmentado__opcao--ativa' : ''}`}
                  onClick={() => setTurnoId(t.id)}>
                  {t.nome}
                </button>
              ))}
            </div>
          )}
        </div>

        <input ref={campoBusca} type="search" className="salao__busca comanda__busca" value={busca}
          placeholder="Buscar produto pelo nome ou código…" aria-label="Buscar produto"
          aria-describedby="dica-busca-produto" onChange={(e) => setBusca(e.target.value)} onKeyDown={aoTeclarBusca} />
        <span id="dica-busca-produto" className="visualmente-oculto">Enter lança o primeiro resultado; Esc limpa.</span>

        {erroCardapio && <p className="erro" role="alert">Cardápio: {erroCardapio}</p>}

        {buscando ? (
          <div className="grade__botoes" role="group" aria-label={`Produtos com "${busca.trim()}"`}>
            {resultados.length === 0 && <p className="texto-suave">Nenhum produto com "{busca.trim()}" neste turno.</p>}
            {resultados.map((p) => (
              <BotaoProduto key={`${p.porKg ? 'kg' : 'un'}-${p.id}`} produto={p} pizzaria={cardapio?.pizzaria} aoEscolher={escolherResultado} />
            ))}
          </div>
        ) : (
          <>
            {porKg.length > 0 ? (
              <div className="comanda__kg">
                {porKg.map((p) => (
                  <button key={p.id} type="button" className="botao-kg" onClick={() => setTeclado(p)}>
                    <span className="botao-kg__nome">{p.nome}</span>
                    <span className="botao-kg__preco">{formatarPreco(p.precoCentavos)}/kg</span>
                  </button>
                ))}
              </div>
            ) : (
              cardapio?.turno?.nome === 'Almoço' && (
                <p className="aviso">Prato por kg sem preço ou inativo: o dono precisa definir o preço do quilo.</p>
              )
            )}

            <div className="abas-categorias" role="tablist">
              {categorias.map((c) => (
                <button key={c.id} type="button" role="tab" aria-selected={c.id === categoriaId}
                  className={`aba-categoria ${c.id === categoriaId ? 'aba-categoria--ativa' : ''}`}
                  onClick={() => setCategoriaId(c.id)}>
                  {c.nome}
                </button>
              ))}
            </div>

            {!cardapio ? (
              <p className="texto-suave">Carregando cardápio…</p>
            ) : (
              <div className="grade__botoes" role="tabpanel">
                {categoria?.produtos.map((p) => (
                  <BotaoProduto key={p.id} produto={p} pizzaria={cardapio?.pizzaria} aoEscolher={lancarProduto} />
                ))}
              </div>
            )}
          </>
        )}
      </section>

      <aside className="carrinho comanda__painel" aria-label={`Comanda de ${comanda.nomeCliente}`}>
        <header className="comanda__cabecalho">
          <div className="comanda__titulo">
            <h2>{comanda.nomeCliente}</h2>
            <span className="comanda__botoes">
              <button type="button" className="botao botao--contorno botao--pequeno" disabled={imprimindoPreConta || vazia}
                onClick={imprimirPreConta}>
                {imprimindoPreConta ? '…' : 'Imprimir pré-conta'}
              </button>
              <button type="button" className="botao botao--contorno botao--pequeno" disabled={buscandoDocumentos}
                onClick={reimprimir}>
                {buscandoDocumentos ? '…' : 'Reimprimir'}
              </button>
            </span>
          </div>
          <span className="texto-suave">
            #{comanda.numeroDia}
            {comanda.mesaRotulo ? ` · Mesa ${comanda.mesaRotulo}` : ''} · aberta há {tempoAberta(comanda.criadoEm, agora)}
          </span>
        </header>

        {erro && <p className="erro" role="alert">{erro}</p>}
        {aviso && <p className="aviso-comanda" role="status">{aviso}</p>}

        {vazia ? (
          <p className="texto-suave">Nenhum item. Toque no prato ou nos produtos para lançar.</p>
        ) : (
          <ul className="carrinho__linhas">
            {/* Um ItemPedido por toque no banco; aqui "4× Refrigerante Lata" (mesmo produto,
                preço e observação). O × tira um (o lançamento mais recente da linha), com
                confirmação; o botão direito abre o menu da linha inteira. */}
            {/* Pago e não pago não se juntam; a unidade dividida fica sozinha. */}
            {linhasDaComanda(comanda.itens).map((l) => (
              <li key={l.ids[0]} className="linha comanda__linha" tabIndex={0}
                title="Botão direito: observação, adicionais, quantidade e remover"
                onContextMenu={(e) => abrirMenu(e, l)}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) abrirMenu(e, l);
                }}>
                {removerLinha === l.ids[0] ? (
                  <div className="linha__topo comanda__confirmar">
                    <span className="linha__nome">
                      Remover {l.ids.length > 1 ? `a linha inteira (${l.quantidade}× ${l.nome})` : l.nome}?
                    </span>
                    <button type="button" className="botao botao--contorno botao--pequeno" disabled={removendo}
                      onClick={() => setRemoverLinha(null)} autoFocus>Não</button>
                    <button type="button" className="botao botao--perigo botao--pequeno" disabled={removendo}
                      onClick={() => removerLinhaInteira(l)}>{removendo ? '…' : 'Remover'}</button>
                  </div>
                ) : confirmarRemocao === l.ids[0] ? (
                  <div className="linha__topo comanda__confirmar">
                    <span className="linha__nome">Remover {l.ids.length > 1 ? `1 ${l.nome}` : l.nome}?</span>
                    <button type="button" className="botao botao--contorno botao--pequeno" disabled={removendo}
                      onClick={() => setConfirmarRemocao(null)} autoFocus>Não</button>
                    <button type="button" className="botao botao--perigo botao--pequeno" disabled={removendo}
                      onClick={() => remover(idParaRemover(l))}>{removendo ? '…' : 'Remover'}</button>
                  </div>
                ) : (
                  <div className="linha__topo">
                    <span className="item__qtd">{l.pesoGramas ? formatarPeso(l.pesoGramas) : `${l.quantidade}×`}</span>
                    <span className="linha__nome">
                      {l.nome}
                      {aEnviarDaLinha(l, comanda.itens) > 0 && (
                        <span className="selo selo--a-enviar">{textoAEnviar(aEnviarDaLinha(l, comanda.itens))}</span>
                      )}
                      {seloDePagamento(l) && (
                        <span className={`selo ${seloDePagamento(l) === 'Pago' ? 'selo--pago' : 'selo--dividida'}`}>{seloDePagamento(l)}</span>
                      )}
                      {seloDoGarcom(l) && (
                        <span className="selo selo--garcom" title="Lançado pelo app do garçom">{seloDoGarcom(l)}</span>
                      )}
                    </span>
                    <span className="linha__total">{formatarPreco(l.totalCentavos)}</span>
                    {itemComPagamento(l) ? (
                      <span className="linha__remover linha__remover--travado" title="Item já pago." aria-hidden="true" />
                    ) : (
                      <button type="button" className="linha__remover"
                        aria-label={l.ids.length > 1 ? `Remover um ${l.nome}` : `Remover ${l.nome}`}
                        onClick={() => setConfirmarRemocao(l.ids[0])}>×</button>
                    )}
                  </div>
                )}
                <ListaAdicionais adicionais={l.adicionais} pizza={l.pizza} />
                {l.observacao && <p className="item__obs">{l.observacao}</p>}
              </li>
            ))}
          </ul>
        )}

        <div className="carrinho__rodape comanda__total">
          <span>Total{pendentes > 0 ? ' (lançando…)' : ''}</span>
          <strong>{formatarPreco(comanda.totalCentavos)}</strong>
        </div>

        {vazia ? (
          confirmarRemocao === 'comanda' ? (
            <div className="finalizar__acoes">
              <button type="button" className="botao botao--contorno" disabled={removendo}
                onClick={() => setConfirmarRemocao(null)}>Não</button>
              <button type="button" className="botao botao--perigo" disabled={removendo} onClick={excluirComanda}>
                {removendo ? 'Excluindo…' : 'Sim, excluir'}
              </button>
            </div>
          ) : (
            <button type="button" className="botao botao--contorno botao--largo" disabled={pendentes > 0}
              onClick={() => setConfirmarRemocao('comanda')}>
              Excluir comanda vazia
            </button>
          )
        ) : (
          <div className="comanda__acoes">
            <button type="button" className="botao botao--grande botao--largo" disabled={enviandoCozinha || pendentes > 0}
              onClick={clicarEnviarESair}>
              {enviandoCozinha ? 'Enviando…' : 'Enviar à cozinha e sair'}
              {aEnviar > 0 && !enviandoCozinha ? ` (${textoAEnviar(aEnviar)})` : ''}
            </button>
            <button type="button" className="botao botao--grande botao--largo" disabled={pendentes > 0}
              onClick={() => setFechando(true)}>
              Receber e finalizar
            </button>
          </div>
        )}
      </aside>

      {teclado && (
        <TecladoPeso produto={teclado} aoFechar={() => setTeclado(null)}
          aoLancar={(pesoGramas) =>
            lancar({ produtoId: teclado.id, pesoGramas }).catch((err) => {
              if (err.codigo === 'PEDIDO_ENCERRADO' || err.status === 404) tratarErro(err);
              throw err;
            })
          } />
      )}
      {menu && (
        <MenuContexto x={menu.x} y={menu.y} rotulo={`Opções de ${menu.linha.nome}`} opcoes={opcoesDaLinhaNoMenu(menu.linha)}
          aoEscolher={escolherNoMenu} aoFechar={fecharMenu} />
      )}
      {editando?.tipo === 'observacao' && (
        <DialogoObservacao linha={editando.linha} itens={comanda.itens} aoSalvar={salvarObservacao} aoFechar={() => setEditando(null)} />
      )}
      {editando?.tipo === 'adicionais' && (
        <DialogoAdicionais linha={editando.linha} itens={comanda.itens} opcoes={opcoesDeAdicionais(editando.linha) ?? opcoesDaLinha(editando.linha)}
          aoSalvar={salvarAdicionais} aoFechar={() => setEditando(null)} />
      )}
      {editando?.tipo === 'dividir' && (
        <DialogoDividir nome={editando.linha.nome}
          valorCentavos={comanda.itens.find((i) => i.id === idParaDividir(editando.linha))?.totalCentavos ?? 0}
          aoConfirmar={async (partes) => {
            await mudarLinha(() => pdv.comandas.dividir(comanda.id, idParaDividir(editando.linha), partes));
            setAviso(`${editando.linha.nome} dividido em ${partes} partes.`);
          }}
          aoFechar={() => setEditando(null)} />
      )}
      {editando?.tipo === 'quantidade' && (
        <DialogoQuantidade linha={editando.linha} aoSalvar={salvarQuantidade} aoFechar={() => setEditando(null)} />
      )}
      {pizzaDe && (
        <DialogoPizza produto={pizzaDe} cardapio={cardapio}
          aoConfirmar={async ({ escolha, quantidade, observacao }) => {
            // Uma unidade por item, como o toque no PDV (o balcão remove e divide por unidade).
            const item = { produtoId: pizzaDe.id, quantidade: 1, observacao: observacao || undefined, pizza: pizzaParaApi(escolha.pizza) };
            for (let i = 0; i < quantidade; i += 1) await lancar(item);
          }}
          aoFechar={() => setPizzaDe(null)} />
      )}
      {opcaoDe?.escolhas?.length > 0 && (
        <DialogoEscolhas
          produto={opcaoDe}
          aoConfirmar={({ opcao, escolhas }) =>
            lancar({ produtoId: opcaoDe.id, quantidade: 1, ...(opcao && { opcaoId: opcao.opcaoId }), escolhas: escolhas.map((e) => e.opcaoId) }).catch(tratarErro)
          }
          aoFechar={() => setOpcaoDe(null)}
        />
      )}
      {opcaoDe && !opcaoDe.escolhas?.length && (
        <DialogoOpcao
          produto={opcaoDe}
          aoEscolher={(opcao) => lancar({ produtoId: opcaoDe.id, quantidade: 1, opcaoId: opcao.opcaoId }).catch(tratarErro)}
          aoFechar={() => setOpcaoDe(null)}
        />
      )}
      {documentos && (
        <DialogoReimprimir documentos={documentos} aoEscolher={reimprimirDocumento} aoFechar={() => setDocumentos(null)} />
      )}
      {perguntarEnvio && (
        <DialogoEnviarCozinha quantidade={aEnviar} aoEnviar={enviarESair}
          aoSairSemEnviar={aoVoltar} aoFechar={() => setPerguntarEnvio(false)} />
      )}
      {fechando && (
        <TelaReceber comanda={comanda} opcaoTicket={opcaoTicket} acoes={acoesDeReceber} aoFechar={() => setFechando(false)} />
      )}
    </div>
  );
}

/**
 * Botão de produto da grade (e da busca): esgotado ou bloqueado por insumo do dia desabilitado
 * (o bloqueado com o motivo), "restam N", prato por kg com o preço do quilo.
 */
function BotaoProduto({ produto: p, pizzaria, aoEscolher }) {
  const preco = p.porKg ? `${formatarPreco(p.precoCentavos)}/kg` : precoNoBotao(p, pizzaria, formatarPreco);
  const e = estadoNaComanda(p);
  return (
    <button type="button" className={`produto-botao ${e.desabilitado ? 'produto-botao--esgotado' : ''}`}
      disabled={e.desabilitado} onClick={() => aoEscolher(p)}
      aria-label={`${p.nome}, ${preco}${e.desabilitado ? `, ${e.bloqueio ?? 'esgotado'}` : ''}`}>
      <span className="produto-botao__nome">{p.nome}</span>
      <span className="produto-botao__preco">{preco}</span>
      {e.selo && <span className="produto-botao__selo">{e.selo}</span>}
      {e.bloqueio && <span className="produto-botao__bloqueio">{e.bloqueio}</span>}
      {!e.desabilitado && p.saldo != null && p.saldo <= 5 && (
        <span className="produto-botao__restam">restam {p.saldo}</span>
      )}
    </button>
  );
}

/** "2 itens enviados" / "1 item enviado". */
const textoEnviados = (n) => `${n} ${n === 1 ? 'item enviado' : 'itens enviados'}`;
