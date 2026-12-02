import { useState } from 'react';
import { api } from '../lib/api.js';
import { errosPorCampo } from '../lib/formatar.js';
import { CAMPOS_CONFIG, configParaApi, formularioDaConfig } from '../lib/configPlataforma.js';
import { Campo, EstadoCarga, useAvisar, useCarregar } from '../componentes/comuns.jsx';

/**
 * Configurações da plataforma (só ADMIN), num lugar só: tempos e limites dos entregadores e o
 * percentual do entregador na taxa de entrega do Taaki (só para pedidos novos).
 */
export function TelaConfigPlataforma() {
  const carga = useCarregar(() => api.plataforma.configuracoes.obter());
  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Configurações da plataforma</h1>
          <p className="pagina__sub">Valem para todos os entregadores e todas as lojas com entregador do Taaki.</p>
        </div>
      </div>
      <EstadoCarga carga={carga}>{({ configuracao }) => <FormConfig configuracao={configuracao} aoSalvar={carga.recarregar} />}</EstadoCarga>
    </>
  );
}

function FormConfig({ configuracao, aoSalvar }) {
  const avisar = useAvisar();
  const [f, setF] = useState(() => formularioDaConfig(configuracao));
  const [erros, setErros] = useState({});
  const [salvando, setSalvando] = useState(false);

  async function salvar(evento) {
    evento.preventDefault();
    const { corpo, erros: e } = configParaApi(f);
    setErros(e);
    if (Object.keys(e).length) return;
    setSalvando(true);
    try {
      const { configuracao: nova } = await api.plataforma.configuracoes.salvar(corpo);
      setF(formularioDaConfig(nova));
      avisar('Configurações salvas.');
      await aoSalvar();
    } catch (err) {
      setErros(errosPorCampo(err));
      avisar(err.message, 'erro');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form className="cartao" onSubmit={salvar} noValidate>
      <div className="cartao__corpo">
        <div className="grade-form">
          {CAMPOS_CONFIG.map((c) => (
            <Campo key={c.nome} rotulo={c.rotulo} ajuda={c.ajuda} erro={erros[c.nome]}>
              {(id, d) => (
                <input
                  id={id}
                  className="entrada entrada--curta"
                  inputMode="numeric"
                  value={f[c.nome]}
                  aria-invalid={Boolean(erros[c.nome]) || undefined}
                  aria-describedby={d}
                  onChange={(e) => {
                    setF((x) => ({ ...x, [c.nome]: e.target.value }));
                    setErros((x) => ({ ...x, [c.nome]: undefined }));
                  }}
                />
              )}
            </Campo>
          ))}
        </div>
        <button type="submit" className="botao botao--primario" disabled={salvando}>
          {salvando ? 'Salvando…' : 'Salvar'}
        </button>
      </div>
    </form>
  );
}
