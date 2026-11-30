import { useCallback, useEffect, useState } from 'react';
import { resumoDosAdicionais } from '@restaurante/shared/adicionais';
import { PENDENTE, RECUSADO, comandasLocais, enviosDaComanda } from '../lib/fila.js';
import {
  TEXTO_COZINHA,
  adicionar,
  chaveDaLinha,
  formatarDinheiro,
  linhasDaComanda,
  mudarQuantidade,
  totalDaSacola,
  unidades,
  valorDaLinhaDaSacola,
} from '../lib/sacola.js';
import { Cabecalho } from '../componentes/Cabecalho.jsx';
import { ListaRecusados } from '../componentes/ListaRecusados.jsx';
import { Catalogo } from '../componentes/Catalogo.jsx';

const CONSULTAR_IMPRESSAO_MS = 10_000;

/**
 * Comanda: os itens já lançados (quem lançou e a situação na cozinha), os envios deste celular
 * (pendentes e recusados) e a sacola (itens escolhidos, ainda não enviados). O garçom só
 * acrescenta: fechar, receber e tirar item ficam no PDV.
 */
export function TelaComanda({ app, chave }) {
  const { comandas, fila, mapa, versao, acoes, usuario } = app;
  const [tipo, ref] = chave.split(':');
  // Aberta offline e já aceita pelo servidor: passa para a comanda do servidor.
  const idServidor = tipo === 'c' ? Number(ref) : mapa[ref] ?? null;
  const idAbertura = tipo === 'e' ? ref : Object.keys(mapa).find((k) => mapa[k] === idServidor) ?? null;
  useEffect(() => {
    if (tipo === 'e' && idServidor) window.location.replace(`#/c/${idServidor}`);
  }, [tipo, idServidor]);

  const [detalhe, setDetalhe] = useState(null);
  const [erro, setErro] = useState('');
  const [sacola, setSacola] = useState([]);
  const [catalogo, setCatalogo] = useState(false);
  const [enviando, setEnviando] = useState(false);

  const abertura = tipo === 'e' ? comandasLocais(fila, usuario.id).find((e) => e.id === ref) : null;
  const resumo = idServidor ? comandas.find((c) => c.id === idServidor) : null;
  const nome = detalhe?.nomeCliente ?? resumo?.nomeCliente ?? abertura?.dados.nomeCliente ?? 'Comanda';
  const mesa = detalhe?.mesaRotulo ?? resumo?.mesaRotulo ?? abertura?.dados.mesaRotulo ?? null;
  const encerrada = detalhe && detalhe.status !== 'ABERTO';

  const carregar = useCallback(async () => {
    if (!idServidor) return;
    try {
      const { comanda } = await acoes.buscarComanda(idServidor);
      setDetalhe(comanda);
      setErro('');
    } catch (err) {
      if (err.status === 404) setErro('Comanda não encontrada nesta loja.');
      else if (err.status == null) setErro('');
      else setErro(err.message);
    }
  }, [idServidor, acoes]);

  useEffect(() => {
    carregar();
  }, [carregar, versao]);

  // Enquanto há OP na fila da impressora, confere de tempos em tempos (a impressão é no PDV).
  const aguardando = detalhe?.itens.some((i) => i.cozinha === 'AGUARDANDO_IMPRESSAO' || i.cozinha === 'NAO_IMPRIMIU');
  useEffect(() => {
    if (!aguardando) return undefined;
    const id = setInterval(carregar, CONSULTAR_IMPRESSAO_MS);
    return () => clearInterval(id);
  }, [aguardando, carregar]);

  // Sacola salva no aparelho (por comanda).
  useEffect(() => {
    let vivo = true;
    acoes.lerSacola(chave).then((s) => vivo && setSacola(s));
    return () => {
      vivo = false;
    };
  }, [chave, acoes]);
  const mudarSacola = (nova) => {
    setSacola(nova);
    acoes.gravarSacola(chave, nova);
  };

  const envios = enviosDaComanda(fila, { comandaId: idServidor, idAbertura, usuarioId: usuario.id });
  const naFila = envios.filter((e) => e.situacao === PENDENTE);
  const recusadosAqui = [...(abertura?.situacao === RECUSADO ? [abertura] : []), ...envios.filter((e) => e.situacao === RECUSADO)];

  async function enviar() {
    if (enviando || !sacola.length) return;
    setEnviando(true);
    try {
      await acoes.enviarSacola(chave, sacola, { comandaId: idServidor, idAbertura, nomeComanda: nome });
      setSacola([]);
      acoes.avisar('Enviado. Vai para a cozinha assim que o servidor confirmar.');
    } catch (err) {
      acoes.avisar(`Não deu para guardar o envio: ${err.message}`);
    } finally {
      setEnviando(false);
    }
  }

  return (
    <main className="tela tela--com-rodape">
      <Cabecalho
        app={app}
        naFila={naFila.length}
        titulo={`${nome}${mesa ? ` · Mesa ${mesa}` : ''}`}
        voltar={() => acoes.ir(null)}
      />
      {detalhe && (
        <p className="comanda__resumo">
          #{detalhe.numeroDia} · Total {formatarDinheiro(detalhe.totalCentavos)}
          {detalhe.abertaPor ? ` · aberta por ${detalhe.abertaPor}` : ''}
        </p>
      )}
      {abertura?.situacao === PENDENTE && <p className="aviso-linha">Comanda aberta neste celular: pendente de envio ao servidor.</p>}
      {encerrada && <p className="erro">Esta comanda já foi finalizada no PDV. Não dá para lançar mais itens.</p>}
      {erro && <p className="erro">{erro}</p>}

      <ListaRecusados entradas={recusadosAqui} acoes={acoes} />

      {naFila.length > 0 && (
        <section className="bloco">
          <h2 className="bloco__titulo">Pendente de envio</h2>
          <ul className="itens">
            {naFila.flatMap((e) =>
              e.dados.itens.map((i, n) => (
                <li key={`${e.id}-${n}`} className="item item--pendente">
                  <span className="item__qtd">{i.quantidade}×</span>
                  <span className="item__nome">
                    {i.nome}
                    {i.adicionais?.length > 0 && <small className="item__extra">+ {resumoDosAdicionais(i.adicionais)}</small>}
                    {i.observacao && <small className="item__extra">OBS: {i.observacao}</small>}
                  </span>
                  <span className="selo selo--pendente">{e.tentativas > 0 ? 'Tentando de novo…' : 'Pendente'}</span>
                </li>
              )),
            )}
          </ul>
          <p className="texto-ajuda">Sem internet, fica guardado neste celular e vai sozinho quando a conexão voltar.</p>
        </section>
      )}

      {detalhe && (
        <section className="bloco">
          <h2 className="bloco__titulo">Na comanda</h2>
          {detalhe.itens.length === 0 ? (
            <p className="vazio">Nenhum item ainda.</p>
          ) : (
            <ul className="itens">
              {linhasDaComanda(detalhe.itens).map((l) => (
                <li key={l.ids[0]} className={`item${l.cozinha === 'NAO_IMPRIMIU' ? ' item--alerta' : ''}`}>
                  <span className="item__qtd">{l.pesoGramas ? `${l.pesoGramas} g` : `${l.quantidade}×`}</span>
                  <span className="item__nome">
                    {l.nome}
                    {l.adicionais?.length > 0 && <small className="item__extra">+ {resumoDosAdicionais(l.adicionais)}</small>}
                    {l.observacao && <small className="item__extra">OBS: {l.observacao}</small>}
                    <small className="item__quem">
                      {l.origemLancamento === 'GARCOM' ? '📱 ' : 'Balcão · '}
                      {l.lancadoPor ?? 'PDV'}
                      {l.cozinha !== 'NAO_IMPRIMIU' && (
                        <>
                          {' · '}
                          <span className={`cozinha cozinha--${l.cozinha}`}>{TEXTO_COZINHA[l.cozinha]}</span>
                        </>
                      )}
                    </small>
                    {l.cozinha === 'NAO_IMPRIMIU' && <span className="alerta-forte">{TEXTO_COZINHA.NAO_IMPRIMIU}</span>}
                  </span>
                  <span className="item__total">{formatarDinheiro(l.totalCentavos)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {!detalhe && idServidor && !erro && <p className="texto-ajuda">Sem conexão: os itens já lançados aparecem quando a internet voltar.</p>}

      <section className="bloco">
        <h2 className="bloco__titulo">Sacola (ainda não enviada)</h2>
        {sacola.length === 0 ? (
          <p className="vazio">Toque em “Adicionar itens” para escolher.</p>
        ) : (
          <ul className="itens">
            {sacola.map((l) => (
              <li key={chaveDaLinha(l)} className="item item--sacola">
                <span className="item__nome">
                  {l.nome}
                  {l.adicionais?.length > 0 && <small className="item__extra">+ {resumoDosAdicionais(l.adicionais)}</small>}
                  {l.observacao && <small className="item__extra">OBS: {l.observacao}</small>}
                  <small className="item__extra">{formatarDinheiro(valorDaLinhaDaSacola(l))}</small>
                </span>
                <span className="contador">
                  <button type="button" className="contador__botao" aria-label={`Menos ${l.nome}`} onClick={() => mudarSacola(mudarQuantidade(sacola, chaveDaLinha(l), -1))}>
                    −
                  </button>
                  <span className="contador__valor">{l.quantidade}</span>
                  <button type="button" className="contador__botao" aria-label={`Mais ${l.nome}`} onClick={() => mudarSacola(mudarQuantidade(sacola, chaveDaLinha(l), 1))}>
                    +
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {!encerrada && (
        <div className="rodape-fixo rodape-fixo--duplo">
          <button type="button" className="botao botao--grande" onClick={() => setCatalogo(true)}>
            + Adicionar itens
          </button>
          <button type="button" className="botao botao--primario botao--grande" disabled={!sacola.length || enviando} onClick={enviar}>
            {enviando ? 'Enviando…' : sacola.length ? `Enviar ${unidades(sacola)} · ${formatarDinheiro(totalDaSacola(sacola))}` : 'Enviar'}
          </button>
        </div>
      )}

      {catalogo && (
        <Catalogo
          app={app}
          aoFechar={() => setCatalogo(false)}
          aoAdicionar={(item) => {
            mudarSacola(adicionar(sacola, item));
            acoes.avisar(`${item.quantidade}× ${item.nome} na sacola.`);
          }}
        />
      )}
    </main>
  );
}
