import { useCallback, useEffect, useRef, useState } from 'react';
import { chamar, pdv } from '../lib/pdv.js';
import { estadoDoDestino, formularioDaImpressora, resumoImpressao } from '../lib/impressao.js';
import { CamposDestino } from './CamposDestino.jsx';

const MODOS = [
  { valor: 'impressora', rotulo: 'Imprime', dica: 'Este computador imprime nas impressoras da loja.' },
  { valor: 'arquivo', rotulo: 'Modo teste (.txt)', dica: 'Sem impressora: cada cupom vira um arquivo de texto.' },
  { valor: 'desligado', rotulo: 'Não imprime', dica: 'Use no computador que não fica no balcão.' },
];

/**
 * Tela "Impressoras": o modo deste computador, a impressora principal (cupom completo,
 * entrega, conta) e a impressora de cada ilha (USB ou rede), salvas no servidor por loja.
 * Só o dono muda; "Imprimir teste" vale para todos.
 */
export function PainelImpressora({ status, aoFechar }) {
  const dialogo = useRef(null);
  const [dados, setDados] = useState(null); // { servidor, local, impressoras, podeEditar }
  const [modo, setModo] = useState('desligado');
  const [principal, setPrincipal] = useState(null);
  const [ilhas, setIlhas] = useState([]); // [{ id, nome, padrao, propria, form }]
  const [ocupado, setOcupado] = useState('');
  const [aviso, setAviso] = useState({ chave: '', texto: '' });
  const [erro, setErro] = useState({ chave: '', texto: '' });

  const carregar = useCallback(() => {
    chamar(pdv.impressao.loja()).then(
      (r) => {
        setDados(r);
        setModo(r.local.modo);
        setPrincipal(formularioDaImpressora(r.servidor.principal, r.local));
        setIlhas(
          r.servidor.ilhas.map((i) => ({
            id: i.id,
            nome: i.nome,
            padrao: i.padrao,
            propria: Boolean(i.impressora),
            form: formularioDaImpressora(i.impressora),
          })),
        );
      },
      (err) => setErro({ chave: 'geral', texto: `Não deu para ler as impressoras da loja: ${err.message}` }),
    );
  }, []);

  useEffect(() => {
    dialogo.current?.showModal();
    carregar();
    return pdv.aoEvento('impressoras:atualizadas', carregar);
  }, [carregar]);

  async function acao(chave, fn, sucesso) {
    setOcupado(chave);
    setErro({ chave: '', texto: '' });
    setAviso({ chave: '', texto: '' });
    try {
      await fn();
      setAviso({ chave, texto: sucesso });
    } catch (err) {
      setErro({ chave, texto: err.message });
    } finally {
      setOcupado('');
    }
  }

  const travado = !dados?.podeEditar;
  const destinoDe = (chave) => status?.destinos?.find((d) => d.chave === chave);
  const mudarIlha = (id, mudanca) => setIlhas((lista) => lista.map((i) => (i.id === id ? { ...i, ...mudanca } : i)));
  const r = resumoImpressao(status);

  const mensagens = (chave) => (
    <>
      {erro.chave === chave && <p className="erro" role="alert">{erro.texto}</p>}
      {aviso.chave === chave && <p className="aviso-sucesso" role="status">{aviso.texto}</p>}
    </>
  );

  const estado = (chave) => {
    const e = estadoDoDestino(destinoDe(chave));
    return (
      <span className={`conexao impressora impressora--${e.classe}`}>
        <span className="conexao__ponto" aria-hidden="true" />
        {e.texto}
      </span>
    );
  };

  return (
    <dialog ref={dialogo} className="painel painel--impressoras" onClose={aoFechar} aria-labelledby="titulo-impressora">
      <div className="painel__corpo">
        <header className="painel__topo">
          <h2 id="titulo-impressora">Impressoras</h2>
          <span className={`conexao impressora impressora--${r.classe}`}>
            <span className="conexao__ponto" aria-hidden="true" />
            {r.texto}
          </span>
        </header>
        {status?.mensagem && status.estado !== 'ok' && status.estado !== 'desligado' && <p className="aviso">{status.mensagem}</p>}
        {travado && dados && <p className="texto-suave">Só o dono da loja muda as impressoras. O teste pode ser impresso por todos.</p>}
        {mensagens('geral')}

        {!dados ? (
          !erro.texto && <p>Carregando…</p>
        ) : (
          <>
            <section className="destino">
              <h3>Este computador</h3>
              <fieldset className="painel__linha" disabled={travado}>
                {MODOS.map((m) => (
                  <label key={m.valor} className={`opcao opcao--linha ${modo === m.valor ? 'opcao--marcada' : ''}`}>
                    <input type="radio" name="modo" checked={modo === m.valor} onChange={() => setModo(m.valor)} />
                    <span>
                      <strong>{m.rotulo}</strong>
                      <small>{m.dica}</small>
                    </span>
                  </label>
                ))}
              </fieldset>
              {mensagens('modo')}
              {!travado && modo !== dados.local.modo && (
                <div className="destino__acoes">
                  <button type="button" className="botao" disabled={Boolean(ocupado)}
                    onClick={() => acao('modo', async () => setDados({ ...dados, local: await chamar(pdv.impressao.definirModo(modo)) }), 'Salvo.')}>
                    {ocupado === 'modo' ? 'Salvando…' : 'Salvar'}
                  </button>
                </div>
              )}
            </section>

            <section className="destino">
              <div className="destino__topo">
                <h3>Impressora principal</h3>
                {estado('principal')}
              </div>
              <p className="texto-suave">Cupom completo do pedido, conta e fechamento de caixa.</p>
              {!dados.servidor.principal && (
                <p className="aviso">Ainda não salva na loja: vale a impressora deste computador{dados.local.impressora ? ` (${dados.local.impressora})` : ''}.</p>
              )}
              <CamposDestino id="principal" form={principal} impressoras={dados.impressoras} travado={travado} comQr
                mudar={(campo, valor) => setPrincipal((f) => ({ ...f, [campo]: valor }))} />
              {mensagens('principal')}
              <div className="destino__acoes">
                <button type="button" className="botao botao--contorno" disabled={Boolean(ocupado)}
                  onClick={() => acao('principal', () => chamar(pdv.impressao.testar(principal)), 'Cupom de teste enviado.')}>
                  {ocupado === 'principal' ? 'Imprimindo…' : 'Imprimir teste'}
                </button>
                {!travado && (
                  <button type="button" className="botao" disabled={Boolean(ocupado)}
                    onClick={() => acao('principal', async () => {
                      await chamar(pdv.impressao.salvarImpressora(null, principal));
                      carregar();
                    }, 'Impressora principal salva na loja.')}>
                    Salvar
                  </button>
                )}
              </div>
            </section>

            {ilhas.map((ilha) => {
              const chave = `ilha-${ilha.id}`;
              return (
                <section key={ilha.id} className="destino">
                  <div className="destino__topo">
                    <h3>Ilha {ilha.nome}{ilha.padrao && <small className="texto-suave"> · padrão</small>}</h3>
                    {ilha.propria && estado(chave)}
                  </div>
                  <fieldset className="painel__linha" disabled={travado}>
                    <label className={`opcao ${!ilha.propria ? 'opcao--marcada' : ''}`}>
                      <input type="radio" name={`propria-${ilha.id}`} checked={!ilha.propria} onChange={() => mudarIlha(ilha.id, { propria: false })} />
                      Sai na impressora principal
                    </label>
                    <label className={`opcao ${ilha.propria ? 'opcao--marcada' : ''}`}>
                      <input type="radio" name={`propria-${ilha.id}`} checked={ilha.propria} onChange={() => mudarIlha(ilha.id, { propria: true })} />
                      Impressora própria
                    </label>
                  </fieldset>
                  {ilha.propria && (
                    <CamposDestino id={chave} form={ilha.form} impressoras={dados.impressoras} travado={travado}
                      mudar={(campo, valor) => mudarIlha(ilha.id, { form: { ...ilha.form, [campo]: valor } })} />
                  )}
                  {mensagens(chave)}
                  <div className="destino__acoes">
                    {ilha.propria && (
                      <button type="button" className="botao botao--contorno" disabled={Boolean(ocupado)}
                        onClick={() => acao(chave, () => chamar(pdv.impressao.testar(ilha.form, ilha.nome)), 'Cupom de teste enviado.')}>
                        {ocupado === chave ? 'Imprimindo…' : 'Imprimir teste'}
                      </button>
                    )}
                    {!travado && (
                      <button type="button" className="botao" disabled={Boolean(ocupado)}
                        onClick={() => acao(chave, async () => {
                          await chamar(pdv.impressao.salvarImpressora(ilha.id, ilha.propria ? ilha.form : null));
                          carregar();
                        }, 'Salvo.')}>
                        Salvar
                      </button>
                    )}
                  </div>
                </section>
              );
            })}
          </>
        )}

        <footer className="painel__acoes">
          <button type="button" className="botao botao--contorno" onClick={() => dialogo.current?.close()}>
            Fechar
          </button>
          <button type="button" className="botao botao--contorno" disabled={Boolean(ocupado) || status?.estado === 'desligado'}
            onClick={() => acao('tentar', () => chamar(pdv.impressao.tentarAgora()), 'Fila conferida.')}>
            {ocupado === 'tentar' ? 'Conferindo…' : 'Tentar agora'}
          </button>
        </footer>
        {mensagens('tentar')}
      </div>
    </dialog>
  );
}
