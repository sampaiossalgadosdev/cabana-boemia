import { useState } from 'react';
import { api } from '../lib/api.js';
import { errosPorCampo } from '../lib/formatar.js';
import { CAMPOS_CONFIG, configParaApi, formularioDaConfig } from '../lib/configPlataforma.js';
import { Campo, CampoDinheiro, Confirmar, EstadoCarga, Interruptor, useAvisar, useCarregar } from '../componentes/comuns.jsx';
import { formatarReais } from '../lib/dinheiro.js';
import { problemaDoDescontoFrete } from '../lib/descontoFrete.js';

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
      <EstadoCarga carga={carga}>
        {({ configuracao }) => (
          <>
            <TelefoneVerificado ligado={configuracao.exigirTelefoneVerificado} aoMudar={carga.recarregar} />
            <FormConfig configuracao={configuracao} aoSalvar={carga.recarregar} />
          </>
        )}
      </EstadoCarga>
      <DescontoFrete />
    </>
  );
}

/**
 * Desconto no frete para outra cidade (pago pelo Taaki): só no app, só nas entradas marcadas como
 * outra cidade, nas N primeiras compras do telefone verificado. Ligado, valor e número de compras.
 */
function DescontoFrete() {
  const carga = useCarregar(() => api.plataforma.descontoFrete.obter());
  const avisar = useAvisar();
  const [f, setF] = useState(null);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  if (carga.dados && !f) setF(carga.dados.configuracao);
  async function salvar(e) {
    e.preventDefault();
    const problema = problemaDoDescontoFrete(f);
    if (problema) {
      setErro(problema);
      return;
    }
    setSalvando(true);
    setErro('');
    try {
      const { configuracao } = await api.plataforma.descontoFrete.salvar({ ativo: f.ativo, valorCentavos: f.valorCentavos, compras: Number(f.compras) });
      setF(configuracao);
      avisar('Desconto no frete salvo.');
      await carga.recarregar();
    } catch (err) {
      setErro(err.message);
    } finally {
      setSalvando(false);
    }
  }
  return (
    <section className="cartao" style={{ marginTop: 16 }}>
      <h2 className="cartao__titulo">Desconto no frete para outra cidade</h2>
      <p className="pagina__sub">
        Pago pelo Taaki. Só no app, só nas entradas marcadas como outra cidade (Bairros da cidade), nunca na retirada nem no PDV, e só com o
        telefone verificado. Conta pelo telefone; pedido cancelado, recusado, expirado ou "cliente não atendeu" volta a contar.
      </p>
      <EstadoCarga carga={carga}>
        {({ usado, segredoOk }) =>
          f && (
            <form onSubmit={salvar}>
              {!segredoOk && <div className="alerta">O servidor está sem o CAMPANHA_TELEFONE_SECRET: o desconto não pode ser ligado.</div>}
              <Interruptor ligado={f.ativo} rotulo="Desconto no frete ligado" aoMudar={(v) => setF((x) => ({ ...x, ativo: v }))} />
              <div className="grade-form">
                <Campo rotulo="Valor do desconto (R$)">
                  {(id, d) => <CampoDinheiro id={id} valor={f.valorCentavos} descritoPor={d} aoMudar={(c) => setF((x) => ({ ...x, valorCentavos: c }))} />}
                </Campo>
                <Campo rotulo="Nas primeiras (compras por telefone)">
                  {(id, d) => (
                    <input id={id} className="entrada entrada--curta" type="number" min={1} max={20} value={f.compras} aria-describedby={d}
                      onChange={(e) => setF((x) => ({ ...x, compras: e.target.value === '' ? '' : Number(e.target.value) }))} />
                  )}
                </Campo>
              </div>
              <p className="suave">Já dado: {formatarReais(usado.totalCentavos)} em {usado.pedidos} pedido{usado.pedidos === 1 ? '' : 's'}.</p>
              {erro && <div className="alerta">{erro}</div>}
              <button type="submit" className="botao botao--primario" disabled={salvando}>
                {salvando ? 'Salvando…' : 'Salvar desconto no frete'}
              </button>
            </form>
          )
        }
      </EstadoCarga>
    </section>
  );
}

/**
 * "Exigir telefone verificado para pedir": pedido do app e do site só com o celular confirmado
 * por SMS (o PDV não muda). Salva na hora. Desligar é a chave de emergência se o SMS cair.
 */
function TelefoneVerificado({ ligado, aoMudar }) {
  const avisar = useAvisar();
  const [salvando, setSalvando] = useState(false);
  const [confirmar, setConfirmar] = useState(null);

  async function gravar(valor) {
    setSalvando(true);
    try {
      await api.plataforma.configuracoes.salvar({ exigirTelefoneVerificado: valor });
      avisar(valor ? 'Telefone verificado agora é obrigatório para pedir.' : 'Pedidos voltaram a passar sem telefone verificado.');
      await aoMudar();
    } catch (err) {
      avisar(err.message, 'erro');
    } finally {
      setSalvando(false);
    }
  }

  function mudar(valor) {
    setConfirmar({
      titulo: valor ? 'Exigir telefone verificado?' : 'Deixar pedir sem telefone verificado?',
      texto: valor
        ? 'Quem pede pelo app ou pelo site precisa confirmar o celular com o código por SMS antes de enviar o pedido. Ligue só com o SMS funcionando (teste com um celular antes).'
        : 'Os pedidos do app e do site voltam a passar sem o celular confirmado. Use se o SMS cair.',
      confirmar: valor ? 'Exigir' : 'Deixar pedir',
      acao: () => gravar(valor),
    });
  }

  return (
    <section className="cartao" style={{ marginBottom: 16 }}>
      <div className="cartao__topo">
        <div>
          <h2 className="cartao__titulo">Exigir telefone verificado para pedir</h2>
          <p className="pagina__sub">
            App e site: o cliente confirma o celular com o código por SMS antes do pedido. O PDV não muda. Desligado, o pedido
            passa sem a confirmação (use se o SMS cair).
          </p>
        </div>
        <Interruptor ligado={ligado} desabilitado={salvando} rotulo="Exigir telefone verificado para pedir" aoMudar={mudar} />
      </div>
      <Confirmar pedido={confirmar} aoFechar={() => setConfirmar(null)} />
    </section>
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
