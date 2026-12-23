import { useEffect, useRef, useState } from 'react';
import ilustracaoUrl from '../../assets/ilustracao-entrega.svg';

/** Duração do efeito do botão antes de trocar de tela. */
const EFEITO_MS = 260;

/**
 * Tela de escolha com dois botões grandes (clicar já avança, depois do efeito
 * do botão; clique duplo não troca duas vezes). Usada no tipo do pedido e em
 * "entrega ou balcão".
 */
function EscolhaGrande({ titulo, texto, rotulo, opcoes, valor, aoEscolher }) {
  const [escolhendo, setEscolhendo] = useState(null);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  function escolher(v) {
    if (escolhendo) return;
    setEscolhendo(v);
    timer.current = setTimeout(() => aoEscolher(v), EFEITO_MS);
  }

  const marcado = escolhendo ?? valor;
  return (
    <div className="etapa-tipo">
      <h2 className="etapa__titulo">{titulo}</h2>
      <p className="etapa__texto">{texto}</p>
      <img className="etapa-tipo__ilustracao" src={ilustracaoUrl} alt="" width="320" height="200" />
      <div className="etapa-tipo__opcoes" role="radiogroup" aria-label={rotulo}>
        {opcoes.map(([v, nome], i) => (
          <button key={v} type="button" role="radio" aria-checked={marcado === v}
            className={`opcao-tipo ${marcado === v ? 'opcao-tipo--marcada' : ''} ${escolhendo === v ? 'opcao-tipo--escolhendo' : ''}`}
            autoFocus={valor ? marcado === v : i === 0}
            onClick={() => escolher(v)}>
            {nome}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Etapa 1: delivery (agora) ou encomenda (data/horário agendado). */
export function EtapaTipo({ tipo, aoEscolher }) {
  return (
    <EscolhaGrande titulo="Pedido" rotulo="Tipo do pedido" valor={tipo} aoEscolher={aoEscolher}
      texto="Primeiramente, informe se este pedido é um delivery (agora) ou uma encomenda (data/horário agendado)."
      opcoes={[
        ['delivery', 'DELIVERY'],
        ['encomenda', 'ENCOMENDA'],
      ]} />
  );
}

/** Etapa 2: entregar no endereço do cliente ou o cliente busca no balcão (sem endereço e sem taxa). */
export function EtapaReceber({ tipo, modo, aoEscolher }) {
  return (
    <EscolhaGrande titulo={tipo === 'encomenda' ? 'Encomenda' : 'Delivery'} rotulo="Entrega ou balcão" valor={modo}
      aoEscolher={aoEscolher}
      texto="Agora, informe se o pedido vai ser entregue no endereço do cliente ou se o cliente vai buscar no balcão (sem endereço e sem taxa de entrega)."
      opcoes={[
        ['entrega', 'ENTREGA'],
        ['balcao', 'BALCÃO'],
      ]} />
  );
}
