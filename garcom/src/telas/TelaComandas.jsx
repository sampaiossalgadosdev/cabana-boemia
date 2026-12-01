import { useEffect, useState } from 'react';
import { comandasLocais, pendentes, pendentesDeOutros, recusados } from '../lib/fila.js';
import { filtrarComandas, formatarDinheiro, tempoAberta } from '../lib/sacola.js';
import { Cabecalho } from '../componentes/Cabecalho.jsx';
import { ListaRecusados } from '../componentes/ListaRecusados.jsx';

/** Comandas abertas da loja (do servidor e as abertas neste celular que ainda não chegaram). */
export function TelaComandas({ app }) {
  const { comandas, fila, acoes, usuario } = app;
  const [busca, setBusca] = useState('');
  const [abrindo, setAbrindo] = useState(false);
  const [agora, setAgora] = useState(Date.now());

  useEffect(() => {
    const id = setInterval(() => setAgora(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const locais = comandasLocais(fila, usuario.id).filter((e) => filtrarComandas([e.dados], busca).length);
  const visiveis = filtrarComandas(comandas, busca);
  const naFila = pendentes(fila, usuario.id).length;
  const deOutros = pendentesDeOutros(fila, usuario.id);

  return (
    <main className="tela">
      <Cabecalho app={app} naFila={naFila} />
      <EnviosDeOutros grupos={deOutros} acoes={acoes} />
      <ListaRecusados entradas={recusados(fila, usuario.id).filter((e) => e.tipo === 'ABRIR')} acoes={acoes} />

      <input
        className="entrada entrada--busca"
        type="search"
        placeholder="Buscar pelo nome, mesa ou número"
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
        aria-label="Buscar comanda"
      />

      <ul className="lista-comandas">
        {locais.map((e) => (
          <li key={e.id}>
            <button type="button" className="cartao-comanda cartao-comanda--local" onClick={() => acoes.ir(`e:${e.id}`)}>
              <span className="cartao-comanda__nome">{e.dados.nomeCliente}</span>
              <span className="cartao-comanda__info">{e.dados.mesaRotulo ? `Mesa ${e.dados.mesaRotulo}` : 'Sem mesa'}</span>
              <span className={`selo ${e.situacao === 'RECUSADO' ? 'selo--recusado' : 'selo--pendente'}`}>
                {e.situacao === 'RECUSADO' ? 'Recusada' : 'Abrindo… (pendente de envio)'}
              </span>
            </button>
          </li>
        ))}
        {visiveis.map((c) => (
          <li key={c.id}>
            <button type="button" className={`cartao-comanda${c.naoImprimiu ? ' cartao-comanda--alerta' : ''}`} onClick={() => acoes.ir(`c:${c.id}`)}>
              <span className="cartao-comanda__nome">{c.nomeCliente}</span>
              <span className="cartao-comanda__total">{formatarDinheiro(c.totalCentavos)}</span>
              <span className="cartao-comanda__info">
                #{c.numeroDia}
                {c.mesaRotulo ? ` · Mesa ${c.mesaRotulo}` : ''}
                {c.abertaPor ? ` · por ${c.abertaPor}` : ''}
              </span>
              <span className="cartao-comanda__info">
                {c.quantidadeItens === 0 ? 'sem itens' : `${c.quantidadeItens} ${c.quantidadeItens === 1 ? 'item' : 'itens'}`} · ⏱{' '}
                {tempoAberta(c.criadoEm, agora)}
              </span>
              {c.naoImprimiu && <span className="alerta-forte">Não imprimiu — avise o balcão</span>}
            </button>
          </li>
        ))}
      </ul>
      {!locais.length && !visiveis.length && (
        <p className="vazio">{busca ? 'Nenhuma comanda com essa busca.' : 'Nenhuma comanda aberta.'}</p>
      )}

      {/* Com o formulário aberto, o botão some (não fica por trás do escurecimento). */}
      {!abrindo && (
        <div className="rodape-fixo">
          <button type="button" className="botao botao--primario botao--grande botao--largo" onClick={() => setAbrindo(true)}>
            + Abrir comanda
          </button>
        </div>
      )}

      {abrindo && (
        <DialogoAbrir
          nomeInicial={busca}
          aoFechar={() => setAbrindo(false)}
          aoAbrir={async (dados) => {
            const chave = await acoes.abrirComanda(dados);
            setAbrindo(false);
            setBusca('');
            acoes.ir(chave);
          }}
        />
      )}
    </main>
  );
}

/**
 * Envios de outro usuário que ficaram neste celular (a sessão expirou e outra pessoa entrou). Nunca vão
 * no nome de quem está logado: "Entrar como Ana para enviar" ou "Descartar".
 */
function EnviosDeOutros({ grupos, acoes }) {
  const [ocupado, setOcupado] = useState(false);
  if (!grupos.length) return null;
  return (
    <section className="recusados" aria-label="Envios de outro usuário">
      {grupos.map(({ autor, quantidade }) => (
        <div key={autor.id} className="recusado recusado--outro">
          <p className="recusado__titulo">
            {quantidade} {quantidade === 1 ? 'envio pendente' : 'envios pendentes'} de {autor.nome}
          </p>
          <p className="recusado__motivo">Ficaram neste celular. Só vão quando {autor.nome} entrar.</p>
          <div className="recusado__botoes">
            <button type="button" className="botao" disabled={ocupado} onClick={() => acoes.entrarComo(autor)}>
              Entrar como {autor.nome} para enviar
            </button>
            <button
              type="button"
              className="botao botao--perigo"
              disabled={ocupado}
              onClick={async () => {
                if (!window.confirm(`Descartar ${quantidade} ${quantidade === 1 ? 'envio' : 'envios'} de ${autor.nome}? Não vão para as comandas.`)) return;
                setOcupado(true);
                try {
                  await acoes.descartarDe(autor);
                } finally {
                  setOcupado(false);
                }
              }}
            >
              Descartar
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}

/** Nome do cliente (obrigatório) e mesa (opcional). Um toque em "Abrir" basta (o botão trava). */
function DialogoAbrir({ nomeInicial, aoFechar, aoAbrir }) {
  const [nome, setNome] = useState(nomeInicial ?? '');
  const [mesa, setMesa] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');

  async function enviar(e) {
    e.preventDefault();
    if (enviando) return;
    if (!nome.trim()) {
      setErro('Informe o nome do cliente.');
      return;
    }
    setEnviando(true);
    try {
      await aoAbrir({ nomeCliente: nome.trim(), mesaRotulo: mesa.trim() || null });
    } catch (err) {
      setErro(err.message);
      setEnviando(false);
    }
  }

  return (
    <div className="folha" role="dialog" aria-modal="true" aria-labelledby="titulo-abrir">
      <form className="folha__corpo formulario" onSubmit={enviar}>
        <h2 id="titulo-abrir" className="titulo">
          Abrir comanda
        </h2>
        <label className="campo">
          <span className="campo__rotulo">Nome do cliente</span>
          <input className="entrada" maxLength={60} autoFocus value={nome} onChange={(e) => setNome(e.target.value)} />
        </label>
        <label className="campo">
          <span className="campo__rotulo">Mesa (opcional)</span>
          <input className="entrada" maxLength={10} inputMode="numeric" value={mesa} onChange={(e) => setMesa(e.target.value)} />
        </label>
        {erro && (
          <p className="erro" role="alert">
            {erro}
          </p>
        )}
        <div className="folha__botoes">
          <button type="button" className="botao botao--grande" onClick={aoFechar} disabled={enviando}>
            Cancelar
          </button>
          <button type="submit" className="botao botao--primario botao--grande" disabled={enviando}>
            {enviando ? 'Abrindo…' : 'Abrir'}
          </button>
        </div>
      </form>
    </div>
  );
}
