import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { CampoTempo } from './CampoTempo.jsx';
import { IndicadorConexao } from './IndicadorConexao.jsx';
import { IndicadorImpressora, useStatusImpressao } from './IndicadorImpressora.jsx';
import { PainelImpressora } from './PainelImpressora.jsx';
import { HorarioLoja } from './HorarioLoja.jsx';
import { IconeMenu } from './Icones.jsx';
import { abertoAntesDeHoje } from '../lib/caixa.js';
import { alertasDoMenu, rotuloDoMenu } from '../lib/menu.js';

/** Caixa: aberto (abre o painel), esquecido aberto de outro dia (alerta) ou fechado. */
function BotaoCaixa({ caixa, aoAbrir }) {
  if (caixa === undefined) return <span className="menu-pdv__vazio">Verificando…</span>;
  if (!caixa) {
    return (
      <span className="caixa-status caixa-status--fechado" role="status">
        <span className="conexao__ponto" aria-hidden="true" /> Caixa fechado
      </span>
    );
  }
  const esquecido = abertoAntesDeHoje(caixa.abertoEm);
  return (
    <button type="button" className={`caixa-status ${esquecido ? 'caixa-status--esquecido' : ''}`} onClick={aoAbrir}
      title={esquecido ? 'Caixa aberto desde outro dia' : 'Sangria, suprimento e fechar caixa'}>
      <span className="conexao__ponto" aria-hidden="true" /> {esquecido ? 'Caixa de outro dia' : 'Caixa'}
    </button>
  );
}

/**
 * Menu ☰ da barra: loja aberta/fechada agora (fechar e abrir pelo PDV), tempo estimado de entrega,
 * atualizar estoque, caixa, conexão e impressora. O painel fica montado (só escondido): o tempo
 * estimado e o status da impressora continuam vivos e o ☰ avisa quando algum indicador precisa de
 * atenção.
 */
export function MenuPdv({ statusConexao, caixa, aoAbrirCaixa, aoAtualizarEstoque }) {
  const [aberto, setAberto] = useState(false);
  const [painelImpressora, setPainelImpressora] = useState(false);
  const impressao = useStatusImpressao();
  const raiz = useRef(null);
  const painel = useRef(null);
  const botao = useRef(null);
  const idPainel = useId();

  const alertas = useMemo(() => alertasDoMenu({ conexao: statusConexao, impressao, caixa }), [statusConexao, impressao, caixa]);
  const grave = alertas.some((a) => a.grave);

  // Fechar: antes tira o foco de dentro (o tempo estimado salva ao perder o foco).
  const fechar = useCallback(({ voltarFoco = false } = {}) => {
    if (raiz.current?.contains(document.activeElement)) document.activeElement.blur();
    setAberto(false);
    if (voltarFoco) botao.current?.focus();
  }, []);

  useEffect(() => {
    if (!aberto) return undefined;
    painel.current?.focus();
    const fora = (alvo) => !raiz.current?.contains(alvo);
    // Esc com o foco fora do menu: fecha e não volta a tela de trás (comanda, novo pedido).
    function aoTeclar(e) {
      if (e.key !== 'Escape' || !fora(e.target)) return;
      e.stopPropagation();
      fechar();
    }
    const aoClicar = (e) => fora(e.target) && fechar();
    const aoFocar = (e) => fora(e.target) && fechar();
    window.addEventListener('keydown', aoTeclar, true);
    window.addEventListener('mousedown', aoClicar, true);
    window.addEventListener('focusin', aoFocar, true);
    return () => {
      window.removeEventListener('keydown', aoTeclar, true);
      window.removeEventListener('mousedown', aoClicar, true);
      window.removeEventListener('focusin', aoFocar, true);
    };
  }, [aberto, fechar]);

  /** Esc dentro do menu (o campo do tempo trata o dele antes): fecha e não vaza para a tela. */
  function aoTeclarDentro(e) {
    if (e.key !== 'Escape' || !aberto) return;
    e.stopPropagation();
    fechar({ voltarFoco: true });
  }

  const depoisDeFechar = (acao) => () => {
    fechar();
    acao();
  };

  return (
    <div className="menu-pdv" ref={raiz} onKeyDown={aoTeclarDentro}>
      <button type="button" ref={botao}
        className={`menu-pdv__botao ${aberto ? 'menu-pdv__botao--aberto' : ''}`}
        aria-expanded={aberto} aria-controls={idPainel} aria-label={rotuloDoMenu(alertas)} title={rotuloDoMenu(alertas)}
        onClick={() => (aberto ? fechar() : setAberto(true))}>
        <IconeMenu />
        {alertas.length > 0 && (
          <span className={`menu-pdv__alerta ${grave ? 'menu-pdv__alerta--grave' : ''}`} aria-hidden="true">!</span>
        )}
      </button>

      <div id={idPainel} ref={painel} className="menu-pdv__painel" hidden={!aberto} tabIndex={-1}
        role="group" aria-label="Menu do PDV">
        <HorarioLoja menuAberto={aberto} statusConexao={statusConexao} />
        <div className="menu-pdv__linha menu-pdv__linha--tempo">
          <CampoTempo />
        </div>
        <div className="menu-pdv__linha">
          <span className="menu-pdv__rotulo">Insumos do dia</span>
          {/* Pão, massa…: contagem ou "chegou mais" a qualquer hora. */}
          <button type="button" className="botao botao--contorno botao--pequeno" onClick={depoisDeFechar(aoAtualizarEstoque)}
            title="Informar o estoque dos insumos do dia (contagem ou chegou mais)">
            Atualizar estoque
          </button>
        </div>
        <div className="menu-pdv__linha">
          <span className="menu-pdv__rotulo">Caixa</span>
          <BotaoCaixa caixa={caixa} aoAbrir={depoisDeFechar(aoAbrirCaixa)} />
        </div>
        <div className="menu-pdv__linha">
          <span className="menu-pdv__rotulo">Pedidos em tempo real</span>
          <IndicadorConexao status={statusConexao} />
        </div>
        <div className="menu-pdv__linha">
          <span className="menu-pdv__rotulo">Impressora</span>
          <IndicadorImpressora status={impressao} aoAbrir={depoisDeFechar(() => setPainelImpressora(true))} />
        </div>
      </div>

      {painelImpressora && <PainelImpressora status={impressao} aoFechar={() => setPainelImpressora(false)} />}
    </div>
  );
}
