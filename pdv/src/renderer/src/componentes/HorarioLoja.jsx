import { useCallback, useEffect, useRef, useState } from 'react';
import { chamar, pdv } from '../lib/pdv.js';
import { telaDoHorario } from '../lib/horario.js';

const RECARREGAR_MS = 60_000; // o turno começa e acaba sozinho; o ajuste vence sozinho

/**
 * Topo do menu ☰: loja aberta/fechada agora e "Fechar loja agora" / "Abrir loja agora" (com
 * confirmação na própria linha). Não muda os horários da semana: a API grava um ajuste que vence
 * no fim do turno de hoje (fechar) ou quando o turno abriria (abrir antes da hora).
 * `menuAberto`: recarrega ao abrir o menu (o estado pode ter mudado em outro computador).
 */
export function HorarioLoja({ menuAberto, statusConexao }) {
  const [horario, setHorario] = useState(null);
  const [erro, setErro] = useState('');
  const [confirmando, setConfirmando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  // Servidor ainda sem as rotas (API anterior ao PDV 0.3.29): 404 = avisa em vez de "Verificando…".
  const [semSuporte, setSemSuporte] = useState(false);
  const pedido = useRef(0);

  const carregar = useCallback(() => {
    const n = ++pedido.current;
    chamar(pdv.horario.obter()).then(
      (h) => n === pedido.current && (setHorario(h), setErro(''), setSemSuporte(false)),
      (err) => n === pedido.current && err.status === 404 && setSemSuporte(true), // sem rede: mantém o que sabia
    );
  }, []);

  useEffect(() => {
    carregar();
    const id = setInterval(carregar, RECARREGAR_MS);
    // Outro PDV abriu/fechou, a retaguarda mudou os turnos, a troca de turno: tudo chega por aqui.
    const parar = pdv.aoEvento('cardapio:atualizado', carregar);
    return () => {
      clearInterval(id);
      parar();
    };
  }, [carregar]);

  useEffect(() => {
    if (statusConexao === 'conectado') carregar();
  }, [statusConexao, carregar]);

  useEffect(() => {
    if (menuAberto) carregar();
    else setConfirmando(false);
  }, [menuAberto, carregar]);

  async function executar(fn) {
    setOcupado(true);
    setErro('');
    pedido.current++; // ignora uma leitura que estava em andamento
    try {
      setHorario(await chamar(fn()));
      setConfirmando(false);
    } catch (err) {
      setErro(err.message);
      setConfirmando(false);
      carregar();
    } finally {
      setOcupado(false);
    }
  }

  const tela = telaDoHorario(horario);
  if (!tela && semSuporte) {
    return (
      <div className="horario-loja horario-loja--fechada">
        <p className="horario-loja__motivo">Abrir e fechar a loja pelo PDV fica disponível depois da atualização do servidor.</p>
      </div>
    );
  }
  if (!tela) {
    return (
      <div className="horario-loja">
        <span className="menu-pdv__vazio">Verificando a loja…</span>
      </div>
    );
  }
  const { acao } = tela;
  const fn = acao.tipo === 'FECHAR' ? pdv.horario.fecharAgora : pdv.horario.abrirAgora;

  return (
    <div className={`horario-loja ${tela.aberta ? 'horario-loja--aberta' : 'horario-loja--fechada'}`}>
      <div className="horario-loja__estado" role="status">
        <span className="horario-loja__titulo">
          <span className="conexao__ponto" aria-hidden="true" /> {tela.titulo}
        </span>
        <span className="horario-loja__detalhe">{tela.detalhe}</span>
      </div>

      {confirmando ? (
        <div className="horario-loja__confirmar">
          <p>{acao.confirmacao}</p>
          <div className="horario-loja__botoes">
            <button type="button" className="botao botao--contorno botao--pequeno" onClick={() => setConfirmando(false)} disabled={ocupado}>
              Cancelar
            </button>
            <button type="button" data-foco
              className={`botao botao--pequeno ${acao.tipo === 'FECHAR' ? 'botao--perigo' : ''}`}
              onClick={() => executar(fn)} disabled={ocupado}>
              {ocupado ? 'Aguarde…' : acao.rotulo}
            </button>
          </div>
        </div>
      ) : acao.tipo ? (
        <div className="horario-loja__botoes">
          {tela.desfazer && (
            <button type="button" className="botao botao--contorno botao--pequeno" disabled={ocupado}
              onClick={() => executar(pdv.horario.voltarAoNormal)}>
              {tela.desfazer}
            </button>
          )}
          <button type="button" className={`botao botao--pequeno ${acao.tipo === 'FECHAR' ? 'botao--perigo' : ''}`}
            onClick={() => setConfirmando(true)} disabled={ocupado}>
            {acao.rotulo}
          </button>
        </div>
      ) : (
        <p className="horario-loja__motivo">{acao.motivo}</p>
      )}

      {erro && (
        <p className="horario-loja__erro" role="alert">
          {erro}
        </p>
      )}
    </div>
  );
}
