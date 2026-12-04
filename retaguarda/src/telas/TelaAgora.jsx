import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { formatarDataHora } from '../lib/formatar.js';
import { FILTROS_AGORA, SITUACAO_AGORA, erroDoMotivo, podeRemover, resumoDasDenuncias } from '../lib/agora.js';
import { Campo, Dialogo, EstadoCarga, useAvisar, useCarregar } from '../componentes/comuns.jsx';

/**
 * Plataforma (só ADMIN): moderação do Agora, as fotos que os donos postam pela área da loja no app
 * (24 h no ar, até 5 por loja). A denúncia de um cliente vira alerta; aqui o ADMIN vê a foto, os
 * motivos e remove com motivo. A denunciada ou removida fica guardada 30 dias depois de sair do ar.
 */
export function TelaAgora() {
  const [filtro, setFiltro] = useState('denunciados');
  const carga = useCarregar(() => api.plataforma.agora.listar(filtro), [filtro]);
  const [removendo, setRemovendo] = useState(null);
  const avisar = useAvisar();

  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Agora (fotos das lojas)</h1>
          <p className="pagina__sub">
            Fotos que os donos postam no app (24 h no ar, até 5 por loja). Denúncia de cliente vira alerta. A denunciada ou removida fica
            guardada 30 dias depois de sair do ar.
          </p>
        </div>
      </div>
      <div className="abas" role="tablist" aria-label="Filtro">
        {FILTROS_AGORA.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={filtro === f.id}
            className="aba"
            onClick={() => setFiltro(f.id)}
          >
            {f.titulo}
          </button>
        ))}
      </div>
      <EstadoCarga carga={carga}>
        {({ agora }) =>
          agora.length === 0 ? (
            <section className="cartao">
              <p className="estado">{filtro === 'denunciados' ? 'Nenhuma foto denunciada.' : filtro === 'ativos' ? 'Nenhuma foto no ar.' : 'Nenhuma foto removida.'}</p>
            </section>
          ) : (
            <div className="agora-grade">
              {agora.map((item) => (
                <CartaoAgora key={item.id} item={item} aoRemover={() => setRemovendo(item)} />
              ))}
            </div>
          )
        }
      </EstadoCarga>
      <DialogoRemover
        item={removendo}
        aoFechar={() => setRemovendo(null)}
        aoRemover={async () => {
          setRemovendo(null);
          avisar('Foto removida. Ela saiu do app e fica guardada 30 dias para consulta.');
          await carga.recarregar();
        }}
      />
    </>
  );
}

function CartaoAgora({ item, aoRemover }) {
  const [foto, setFoto] = useState(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    let vivo = true;
    api.plataforma.agora
      .imagem(item.id)
      .then((r) => vivo && setFoto(`data:${r.mime};base64,${r.base64}`))
      .catch((e) => vivo && setErro(e.message));
    return () => {
      vivo = false;
    };
  }, [item.id]);
  const [nomeSituacao, classe] = SITUACAO_AGORA[item.situacao] ?? [item.situacao, ''];
  return (
    <article className="cartao agora-cartao">
      <div className="agora-foto">{foto ? <img src={foto} alt={`Foto do Agora de ${item.loja.nome}`} /> : <span className="suave">{erro || 'Carregando a foto…'}</span>}</div>
      <div className="cartao__corpo agora-dados">
        <p>
          <strong>{item.loja.nome}</strong> <span className={`etiqueta ${classe}`}>{nomeSituacao}</span>
        </p>
        <p className="suave">
          Postada por {item.postadoPor} em {formatarDataHora(item.criadoEm)} · sai do ar {formatarDataHora(item.expiraEm)}
        </p>
        <p>{resumoDasDenuncias(item)}</p>
        {item.motivosDenuncia
          .filter((m) => m.detalhe)
          .map((m, i) => (
            <p key={i} className="suave">
              “{m.detalhe}” ({m.nome}, {formatarDataHora(m.criadoEm)})
            </p>
          ))}
        {item.removidoEm && (
          <p className="suave">
            Removida por {item.removidoPor} em {formatarDataHora(item.removidoEm)}: {item.motivoRemocao}
          </p>
        )}
        {podeRemover(item) && (
          <button type="button" className="botao botao--pequeno botao--perigo" onClick={aoRemover}>
            Remover
          </button>
        )}
      </div>
    </article>
  );
}

function DialogoRemover({ item, aoFechar, aoRemover }) {
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  useEffect(() => {
    setMotivo('');
    setErro('');
    setSalvando(false);
  }, [item]);

  async function remover() {
    const e = erroDoMotivo(motivo);
    if (e) return setErro(e);
    setSalvando(true);
    try {
      await api.plataforma.agora.remover(item.id, motivo.trim());
      await aoRemover();
    } catch (err) {
      setErro(err.message);
      setSalvando(false);
    }
  }

  return (
    <Dialogo
      aberto={Boolean(item)}
      titulo={`Remover foto de ${item?.loja.nome ?? ''}`}
      aoFechar={aoFechar}
      aoEnviar={remover}
      rodape={
        <>
          <button type="button" className="botao" onClick={aoFechar}>
            Cancelar
          </button>
          <button type="submit" className="botao botao--perigo" disabled={salvando}>
            {salvando ? 'Removendo…' : 'Remover'}
          </button>
        </>
      }
    >
      <p className="suave">A foto sai do app na hora. O alerta da denúncia fica resolvido e a foto, guardada 30 dias para consulta.</p>
      <Campo rotulo="Motivo" erro={erro}>
        {(id, d) => (
          <input
            id={id}
            className="entrada"
            value={motivo}
            maxLength={200}
            placeholder="Ex.: conteúdo impróprio, foto de outra loja"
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
