import { useEffect, useMemo, useRef, useState } from 'react';
import { formatarTelefone } from '@restaurante/shared/telefone';
import { useCliente } from '../cliente/ClienteContext.jsx';
import { useCarrinho } from '../carrinho/CarrinhoContext.jsx';
import { mensagensDaConciliacao } from '../carrinho/carrinho.js';
import { sessaoExpirou } from '../cliente/sessao.js';
import * as api from '../lib/api.js';
import { formatarPreco } from '../lib/dinheiro.js';
import { FormEndereco, textoEndereco } from './FormEndereco.jsx';
import { enderecoCompleto } from '@restaurante/shared/endereco';
import {
  FORMAS_PAGAMENTO,
  resumoDoPedido,
  corpoDoPedido,
  lerReais,
  erroDoTroco,
  novaChavePedido,
  aplicarPrecosNovos,
  textoTaxa,
} from '../pedido/pedido.js';

const ERRO_GENERICO = 'Não foi possível enviar agora. Confira sua conexão e tente de novo.';

/** Erros da API que significam "o cardápio mudou": recarregar e conciliar o carrinho. */
const CARDAPIO_MUDOU = new Set(['ESTOQUE_INSUFICIENTE', 'PRODUTO_INDISPONIVEL', 'LOJA_FECHADA']);

function EscolherEndereco({ enderecos, selecionado, onEscolher, onNovo }) {
  return (
    <fieldset className="opcoes">
      <legend className="checkout-passo__titulo">Entregar em</legend>
      {enderecos.map((e) => (
        <label key={e.id} className="opcao">
          <input
            type="radio"
            name="endereco"
            checked={e.id === selecionado}
            disabled={!e.bairro.ativo}
            onChange={() => onEscolher(e.id)}
          />
          <span>
            {textoEndereco(e)}
            <small>
              {e.bairro.nome}
              {e.bairro.ativo ? ` · entrega ${formatarPreco(e.bairro.taxaCentavos)}` : ' · não entregamos mais aqui'}
            </small>
          </span>
        </label>
      ))}
      <button type="button" className="botao botao--texto" onClick={onNovo}>
        + Novo endereço
      </button>
    </fieldset>
  );
}

/**
 * Depois do login e do telefone: confirmar dados (um toque), pagamento,
 * resumo com taxa e envio. O total aqui é prévia; vale o que a API devolver.
 */
export function Finalizacao({ onEditarTelefone, onTelefoneNaoVerificado, onPedidoEnviado, onCardapioDesatualizado, freteGratis = null, onFreteGratis }) {
  const { token, cliente, sair } = useCliente();
  const { itens, substituir } = useCarrinho();

  const [enderecos, setEnderecos] = useState(null);
  const [bairros, setBairros] = useState([]);
  const [enderecoId, setEnderecoId] = useState(null);
  const [modoEndereco, setModoEndereco] = useState(null); // null | 'escolher' | 'novo' | 'completar'
  // Retirada no balcão: só com "Aceita retirada no balcão" ligado na loja (config pública).
  const [aceitaRetirada, setAceitaRetirada] = useState(false);
  const [retirar, setRetirar] = useState(false);
  // Loja com os entregadores do Taaki sem ninguém disponível: só retirada (ou nada). A config é
  // consultada de novo a cada 30 s: o aviso some sozinho quando alguém fica online.
  const [semEntregadores, setSemEntregadores] = useState(false);
  const [avisoEndereco, setAvisoEndereco] = useState('');
  const [etapa, setEtapa] = useState('confirmar'); // 'confirmar' | 'pagamento'
  const [forma, setForma] = useState('');
  const [precisaTroco, setPrecisaTroco] = useState(false);
  const [trocoTexto, setTrocoTexto] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const chave = useRef(novaChavePedido());

  useEffect(() => {
    let vivo = true;
    // A config só diz se há retirada: sem ela (falhou), segue só com a entrega.
    const lerConfig = () =>
      api
        .buscarConfig()
        .then((c) => {
          if (!vivo) return;
          setAceitaRetirada(Boolean(c?.aceitaRetirada));
          setSemEntregadores(c?.entregadoresDisponiveis === false);
        })
        .catch(() => {});
    lerConfig();
    const intervalo = setInterval(lerConfig, 30_000);
    Promise.all([api.listarEnderecos(token), api.buscarBairros()])
      .then(([{ enderecos: lista }, { bairros: b }]) => {
        if (!vivo) return;
        setEnderecos(lista);
        setBairros(b);
        const inicial = lista.find((e) => e.principal && e.bairro.ativo) ?? lista.find((e) => e.bairro.ativo);
        setEnderecoId(inicial?.id ?? null);
        if (!inicial) setModoEndereco('novo');
      })
      .catch((err) => {
        if (!vivo) return;
        if (sessaoExpirou(err)) sair();
        else setErro(ERRO_GENERICO);
      });
    return () => {
      vivo = false;
      clearInterval(intervalo);
    };
  }, [token, sair]);

  // Sem entregadores: com retirada, passa para "Retirar no balcão".
  useEffect(() => {
    if (semEntregadores && aceitaRetirada) setRetirar(true);
  }, [semEntregadores, aceitaRetirada]);

  const endereco = enderecos?.find((e) => e.id === enderecoId) ?? null;
  const resumo = useMemo(
    () => resumoDoPedido(itens, retirar ? 0 : (endereco?.bairro.taxaCentavos ?? 0), freteGratis),
    [itens, endereco, freteGratis, retirar],
  );
  const trocoCentavos = forma === 'DINHEIRO' && precisaTroco ? lerReais(trocoTexto) : null;
  const erroTroco =
    forma === 'DINHEIRO' && precisaTroco
      ? trocoCentavos == null
        ? 'Informe o valor, ex.: 100'
        : erroDoTroco(trocoCentavos, resumo.totalCentavos)
      : null;

  if (!enderecos) {
    return erro ? (
      <p className="erro" role="alert">
        {erro}
      </p>
    ) : (
      <p className="nota">Carregando seus endereços…</p>
    );
  }

  if (modoEndereco === 'completar' && endereco) {
    return (
      <>
        <p className="erro" role="alert">
          {avisoEndereco || 'Complete o endereço: informe o complemento e um ponto de referência para o entregador.'}
        </p>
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
      </>
    );
  }

  if (modoEndereco === 'novo' || (!endereco && !retirar && modoEndereco !== 'escolher')) {
    return (
      <>
        {aceitaRetirada && (
          <button
            type="button"
            className="botao botao--secundario botao--bloco"
            onClick={() => {
              setRetirar(true);
              setModoEndereco(null);
            }}
          >
            Prefiro retirar no balcão
          </button>
        )}
      <FormEndereco
        bairros={bairros}
        onCancelar={enderecos.some((e) => e.bairro.ativo) ? () => setModoEndereco(null) : null}
        onSalvo={(novo) => {
          setEnderecos((lista) => [novo, ...lista.map((e) => (novo.principal ? { ...e, principal: false } : e))]);
          setEnderecoId(novo.id);
          setRetirar(false);
          setModoEndereco(null);
        }}
      />
      </>
    );
  }

  if (modoEndereco === 'escolher') {
    return (
      <section className="checkout-passo">
        <EscolherEndereco
          enderecos={enderecos}
          selecionado={enderecoId}
          onEscolher={(id) => {
            setEnderecoId(id);
            setRetirar(false);
            setModoEndereco(null);
          }}
          onNovo={() => setModoEndereco('novo')}
        />
      </section>
    );
  }

  const cartaoDados = (
    <div className="dados-entrega">
      <div className="dados-entrega__linha">
        <div>
          <span className="dados-entrega__rotulo">Telefone</span>
          <strong>{formatarTelefone(cliente.telefone)}</strong>
        </div>
        <button type="button" className="botao botao--texto" onClick={onEditarTelefone}>
          Alterar
        </button>
      </div>
      {semEntregadores && (
        <p className="erro" role="alert">
          Sem entregadores disponíveis no momento.{aceitaRetirada ? ' Você pode retirar no balcão.' : ' Tente de novo em alguns minutos.'}
        </p>
      )}
      {aceitaRetirada && (
        <fieldset className="opcoes">
          <legend className="dados-entrega__rotulo">Como receber</legend>
          <label className="opcao">
            <input type="radio" name="receber" checked={!retirar} disabled={semEntregadores} onChange={() => setRetirar(false)} />
            <span>Entregar no endereço</span>
          </label>
          <label className="opcao">
            <input type="radio" name="receber" checked={retirar} onChange={() => setRetirar(true)} />
            <span>Retirar no balcão</span>
          </label>
        </fieldset>
      )}
      {!retirar && endereco && (
        <div className="dados-entrega__linha">
          <div>
            <span className="dados-entrega__rotulo">Entregar em</span>
            <strong>{textoEndereco(endereco)}</strong>
            <small>
              {endereco.bairro.nome}
              {endereco.referencia ? ` · ${endereco.referencia}` : ''}
            </small>
          </div>
          <button type="button" className="botao botao--texto" onClick={() => setModoEndereco('escolher')}>
            Trocar
          </button>
        </div>
      )}
      {!retirar && !endereco && (
        <button type="button" className="botao botao--texto" onClick={() => setModoEndereco(enderecos.length ? 'escolher' : 'novo')}>
          Escolher endereço de entrega
        </button>
      )}
    </div>
  );
  const incompleto = !retirar && endereco && !enderecoCompleto(endereco);

  if (etapa === 'confirmar') {
    return (
      <section className="checkout-passo" aria-labelledby="titulo-confirmar">
        <h3 id="titulo-confirmar" className="checkout-passo__titulo">
          Confirme seus dados, {cliente.nome.split(' ')[0]}
        </h3>
        {cartaoDados}
        {incompleto ? (
          <>
            <p className="erro">Complete o endereço: informe o complemento e um ponto de referência para o entregador.</p>
            <button type="button" className="botao botao--primario botao--bloco checkout-passo__acao" onClick={() => setModoEndereco('completar')}>
              Completar endereço
            </button>
          </>
        ) : (
          <button
            type="button"
            className="botao botao--primario botao--bloco checkout-passo__acao"
            disabled={!retirar && (!endereco || semEntregadores)}
            onClick={() => setEtapa('pagamento')}
          >
            Confirmar dados
          </button>
        )}
        <button type="button" className="botao botao--texto botao--bloco" onClick={sair}>
          Não é você? Sair
        </button>
      </section>
    );
  }

  const enviar = async () => {
    setErro('');
    if (!forma) return setErro('Escolha a forma de pagamento.');
    if (erroTroco) return setErro(erroTroco);
    setEnviando(true);
    let criado = false;
    try {
      const corpo = corpoDoPedido(itens, {
        enderecoId,
        retirarNoBalcao: retirar,
        formaPagamento: forma,
        trocoParaCentavos: trocoCentavos,
        chaveIdempotencia: chave.current,
        totalEsperadoCentavos: resumo.totalCentavos,
      });
      const { pedido } = await api.enviarPedido(token, corpo);
      criado = true;
      onPedidoEnviado(pedido);
    } catch (err) {
      if (sessaoExpirou(err)) return sair();
      if (err.codigo === 'SEM_ENTREGADORES') {
        setSemEntregadores(true);
        setEtapa('confirmar');
        return setErro(err.message);
      }
      // "Exigir telefone verificado para pedir" ligado: o checkout volta para confirmar o celular.
      if (err.codigo === 'TELEFONE_NAO_VERIFICADO') return onTelefoneNaoVerificado?.();
      if (err.codigo === 'ENDERECO_INCOMPLETO') {
        setAvisoEndereco(err.message);
        setEtapa('confirmar');
        setModoEndereco('completar');
        return;
      }
      if (err.codigo === 'PRECO_ALTERADO') {
        // Nada foi criado nem baixado: atualiza carrinho e taxa e pede nova confirmação.
        // O aviso vai no texto da própria gaveta: os avisos flutuantes ficam
        // atrás do <dialog> aberto.
        const r = aplicarPrecosNovos(itens, err.detalhes?.itens);
        if (r.alterados.length) substituir(r.itens);
        const linhas = mensagensDaConciliacao({ removidos: [], precosAlterados: r.alterados });
        // Taxa do bairro e regra de frete grátis vigentes: a prévia passa a bater com a API.
        const d = err.detalhes ?? {};
        if (endereco && Number.isInteger(d.taxaBairroCentavos) && d.taxaBairroCentavos !== endereco.bairro.taxaCentavos) {
          setEnderecos((lista) =>
            lista.map((e) => (e.id === enderecoId ? { ...e, bairro: { ...e.bairro, taxaCentavos: d.taxaBairroCentavos } } : e)),
          );
        }
        if ('freteGratis' in d) onFreteGratis?.(d.freteGratis);
        const taxa = d.taxaEntregaCentavos;
        if (Number.isInteger(taxa) && taxa !== resumo.taxaEntregaCentavos) {
          linhas.push(taxa === 0 ? 'Seu pedido ganhou frete grátis.' : `A taxa de entrega mudou para ${formatarPreco(taxa)}.`);
        }
        onCardapioDesatualizado();
        return setErro(
          [...(linhas.length ? linhas : ['Os preços mudaram.']), 'Confira o novo total e toque em "Enviar pedido" para confirmar.'].join(' '),
        );
      }
      if (CARDAPIO_MUDOU.has(err.codigo)) onCardapioDesatualizado();
      // Com status: a API recusou (nada foi criado). Sem status: rede; a mesma
      // chave garante que tentar de novo não duplica o pedido.
      setErro(err.status ? err.message : ERRO_GENERICO);
    } finally {
      // Pedido criado: o botão fica travado enquanto a animação de confirmação
      // roda por cima (Enter no botão focado não reenvia).
      if (!criado) setEnviando(false);
    }
  };

  return (
    <section className="checkout-passo" aria-labelledby="titulo-pagamento">
      <fieldset className="opcoes">
        <legend id="titulo-pagamento" className="checkout-passo__titulo">
          Forma de pagamento
        </legend>
        <p className="nota nota--esquerda">{retirar ? 'Pagamento no balcão, ao retirar.' : 'Pagamento na entrega.'}</p>
        {FORMAS_PAGAMENTO.map((f) => (
          <label key={f.valor} className="opcao">
            <input type="radio" name="pagamento" value={f.valor} checked={forma === f.valor} onChange={() => setForma(f.valor)} />
            <span>{f.rotulo}</span>
          </label>
        ))}
      </fieldset>

      {forma === 'DINHEIRO' && (
        <div className="troco">
          <label className="opcao opcao--simples">
            <input type="checkbox" checked={precisaTroco} onChange={(e) => setPrecisaTroco(e.target.checked)} />
            <span>Preciso de troco</span>
          </label>
          {precisaTroco && (
            <div className="campo">
              <label className="campo__rotulo" htmlFor="troco">
                Troco para quanto?
              </label>
              <div className="campo-reais">
                <span aria-hidden="true">R$</span>
                <input
                  id="troco"
                  inputMode="decimal"
                  placeholder="100"
                  value={trocoTexto}
                  onChange={(e) => setTrocoTexto(e.target.value)}
                  aria-invalid={Boolean(trocoTexto && erroTroco)}
                />
              </div>
              {trocoTexto && erroTroco && <p className="erro">{erroTroco}</p>}
            </div>
          )}
        </div>
      )}

      <dl className="resumo">
        <div>
          <dt>Itens</dt>
          <dd>{formatarPreco(resumo.subtotalCentavos)}</dd>
        </div>
        {retirar ? (
          <div>
            <dt>Retirada no balcão</dt>
            <dd>Sem taxa</dd>
          </div>
        ) : (
          <div>
            <dt>Taxa de entrega ({endereco.bairro.nome})</dt>
            <dd className={resumo.taxaEntregaCentavos === 0 ? 'resumo__gratis' : undefined}>
              {textoTaxa(resumo.taxaEntregaCentavos)}
            </dd>
          </div>
        )}
        <div className="resumo__total">
          <dt>Total</dt>
          <dd>{formatarPreco(resumo.totalCentavos)}</dd>
        </div>
      </dl>
      <p className="nota nota--esquerda">
        {retirar ? 'Retirar no balcão' : textoEndereco(endereco)} · {formatarTelefone(cliente.telefone)}{' '}
        <button type="button" className="botao botao--texto" onClick={() => setEtapa('confirmar')}>
          Alterar
        </button>
      </p>

      {erro && (
        <p className="erro" role="alert">
          {erro}
        </p>
      )}
      <button
        type="button"
        className="botao botao--primario botao--bloco checkout-passo__acao"
        onClick={enviar}
        disabled={enviando || itens.length === 0}
      >
        {enviando ? 'Enviando…' : `Enviar pedido · ${formatarPreco(resumo.totalCentavos)}`}
      </button>
    </section>
  );
}
