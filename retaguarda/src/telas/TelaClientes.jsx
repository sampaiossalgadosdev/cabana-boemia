import { useState } from 'react';
import { formatarTelefone } from '@restaurante/shared/telefone';
import { api } from '../lib/api.js';
import { formatarDataHora } from '../lib/formatar.js';
import { comoEntra, erroDoMotivo, podeDesvincular, textoDoDesvinculo, textoDoTelefone } from '../lib/clientes.js';
import { Campo, Confirmar, Dialogo, EstadoCarga, useAvisar, useCarregar } from '../componentes/comuns.jsx';

/**
 * Plataforma (só ADMIN): clientes do app e do site. Busca por telefone ou e-mail, "Desvincular
 * telefone" (número reciclado pela operadora: a conta perde o telefone e as sessões caem),
 * desmarcar o número "só pagamento online" e o histórico dos desvínculos (quem fez e o motivo).
 */
export function TelaClientes() {
  const avisar = useAvisar();
  const [busca, setBusca] = useState('');
  const [resultado, setResultado] = useState(null);
  const [buscando, setBuscando] = useState(false);
  const [erro, setErro] = useState('');
  const [desvincular, setDesvincular] = useState(null);
  const [confirmar, setConfirmar] = useState(null);
  const historico = useCarregar(() => api.plataforma.clientes.historico());

  async function procurar(texto = busca) {
    const t = texto.trim();
    if (t.length < 3) {
      setErro('Digite pelo menos 3 caracteres (telefone ou e-mail).');
      return;
    }
    setBuscando(true);
    setErro('');
    try {
      setResultado(await api.plataforma.clientes.buscar(t));
    } catch (err) {
      setErro(err.message);
    } finally {
      setBuscando(false);
    }
  }

  function pedirDesmarcarNumero(telefone) {
    setConfirmar({
      titulo: 'Desmarcar o número?',
      texto: `O número ${formatarTelefone(telefone)} volta a poder pagar na entrega (em qualquer conta que o verificar). A marca da conta, se houver, continua: desmarque na tela Entregas.`,
      confirmar: 'Desmarcar o número',
      acao: async () => {
        await api.plataforma.clientes.desmarcarTelefone(telefone);
        avisar('Número desmarcado.');
        await procurar();
      },
    });
  }

  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Clientes</h1>
          <p className="pagina__sub">
            Contas do app e do site. Use para um número reciclado pela operadora (desvincular o telefone) ou para tirar a
            marca &quot;só pagamento online&quot; de um número.
          </p>
        </div>
      </div>

      <form
        className="filtros"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          procurar();
        }}
      >
        <input
          className="entrada"
          type="search"
          placeholder="Telefone ou e-mail"
          aria-label="Buscar cliente por telefone ou e-mail"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
        <button type="submit" className="botao botao--primario" disabled={buscando}>
          {buscando ? 'Buscando…' : 'Buscar'}
        </button>
      </form>
      {erro && <div className="alerta">{erro}</div>}

      {resultado && (
        <section className="cartao tabela-rolagem">
          <div className="cartao__topo">
            <h2 className="cartao__titulo">
              {resultado.clientes.length === 0 ? 'Nenhuma conta encontrada' : `Contas (${resultado.clientes.length})`}
            </h2>
            {resultado.numero?.marcado && (
              <button type="button" className="botao botao--pequeno" onClick={() => pedirDesmarcarNumero(resultado.numero.telefone)}>
                Desmarcar o número {formatarTelefone(resultado.numero.telefone)}
              </button>
            )}
          </div>
          {resultado.numero && (
            <p className="cartao__corpo" style={{ marginTop: 0 }}>
              Número {formatarTelefone(resultado.numero.telefone)}:{' '}
              {resultado.numero.marcado ? (
                <span className="etiqueta etiqueta--alerta">Só pagamento online</span>
              ) : (
                <span className="suave">sem marca</span>
              )}
            </p>
          )}
          {resultado.clientes.length > 0 && (
            <table className="tabela">
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th>Telefone</th>
                  <th>Entra com</th>
                  <th>Pedidos</th>
                  <th className="fim">
                    <span className="visualmente-oculto">Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {resultado.clientes.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <div>{c.nome || <span className="suave">Sem nome</span>}</div>
                      {c.email && <div className="suave">{c.email}</div>}
                      <div className="suave">Conta nº {c.id} · desde {formatarDataHora(c.criadoEm)}</div>
                    </td>
                    <td>
                      <div>{textoDoTelefone(c)}</div>
                      {(c.somenteOnline || c.numeroMarcado) && (
                        <span className="etiqueta etiqueta--alerta">
                          {c.somenteOnline ? 'Conta: só pagamento online' : 'Número: só pagamento online'}
                        </span>
                      )}
                    </td>
                    <td>{comoEntra(c)}</td>
                    <td>{c.pedidos}</td>
                    <td className="fim">
                      {podeDesvincular(c) && (
                        <button type="button" className="botao botao--pequeno botao--perigo" onClick={() => setDesvincular(c)}>
                          Desvincular telefone
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      <section className="cartao tabela-rolagem" style={{ marginTop: 16 }}>
        <div className="cartao__topo">
          <h2 className="cartao__titulo">Telefones desvinculados</h2>
        </div>
        <EstadoCarga carga={historico}>
          {({ desvinculos }) =>
            desvinculos.length === 0 ? (
              <p className="estado">Nenhum telefone desvinculado.</p>
            ) : (
              <table className="tabela">
                <thead>
                  <tr>
                    <th>Quando</th>
                    <th>Telefone</th>
                    <th>Conta</th>
                    <th>Quem</th>
                    <th>Motivo</th>
                  </tr>
                </thead>
                <tbody>
                  {desvinculos.map((d) => (
                    <tr key={d.id}>
                      <td>{formatarDataHora(d.criadoEm)}</td>
                      <td>{formatarTelefone(d.telefone)}</td>
                      <td>nº {d.clienteId}</td>
                      <td>{d.usuario ?? <span className="suave">—</span>}</td>
                      <td style={{ maxWidth: 320, whiteSpace: 'normal' }}>{d.motivo}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          }
        </EstadoCarga>
      </section>

      <DialogoDesvincular
        cliente={desvincular}
        aoFechar={() => setDesvincular(null)}
        aoDesvincular={async () => {
          setDesvincular(null);
          avisar('Telefone desvinculado. As sessões da conta caíram.');
          await Promise.all([procurar(), historico.recarregar()]);
        }}
      />
      <Confirmar pedido={confirmar} aoFechar={() => setConfirmar(null)} />
    </>
  );
}

function DialogoDesvincular({ cliente, aoFechar, aoDesvincular }) {
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);

  async function enviar() {
    const e = erroDoMotivo(motivo);
    setErro(e ?? '');
    if (e) return;
    setOcupado(true);
    try {
      await api.plataforma.clientes.desvincularTelefone(cliente.id, motivo.trim());
      setMotivo('');
      await aoDesvincular();
    } catch (err) {
      setErro(err.message);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Dialogo
      aberto={Boolean(cliente)}
      titulo="Desvincular telefone?"
      aoFechar={() => {
        setMotivo('');
        setErro('');
        aoFechar();
      }}
      aoEnviar={enviar}
      rodape={
        <>
          <button type="button" className="botao" onClick={aoFechar}>
            Voltar
          </button>
          <button type="submit" className="botao botao--perigo" disabled={ocupado}>
            {ocupado ? 'Aguarde…' : 'Desvincular'}
          </button>
        </>
      }
    >
      {cliente && <p style={{ marginTop: 0 }}>{textoDoDesvinculo(cliente)}</p>}
      <Campo rotulo="Motivo (fica registrado com o seu nome)" erro={erro}>
        {(id, d) => (
          <textarea
            id={id}
            className="entrada"
            rows={3}
            maxLength={300}
            value={motivo}
            aria-invalid={Boolean(erro) || undefined}
            aria-describedby={d}
            onChange={(e) => {
              setMotivo(e.target.value);
              setErro('');
            }}
          />
        )}
      </Campo>
    </Dialogo>
  );
}
