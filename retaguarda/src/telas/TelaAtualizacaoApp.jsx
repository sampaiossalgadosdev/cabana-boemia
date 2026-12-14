import { useState } from 'react';
import { api } from '../lib/api.js';
import { errosPorCampo, formatarDataHora } from '../lib/formatar.js';
import {
  MENSAGEM_ATUALIZACAO_MAX,
  MODOS_TELA,
  NOME_PLATAFORMA,
  ajudaDoBuild,
  confirmacaoDaVersao,
  formularioDaVersao,
  resumoDaVersao,
  versaoParaApi,
} from '../lib/atualizacaoApp.js';
import { Campo, Confirmar, EstadoCarga, useAvisar, useCarregar } from '../componentes/comuns.jsx';

/**
 * Atualizações do app (só ADMIN): por plataforma, o modo (silenciosa, opcional, obrigatória), o
 * build mínimo e o mais recente, a mensagem que complementa o texto padrão e, no iOS, o ID da
 * App Store. O app compara o próprio número de build com estes.
 */
export function TelaAtualizacaoApp() {
  const carga = useCarregar(() => api.plataforma.versoesApp.listar());
  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Atualizações do app</h1>
          <p className="pagina__sub">
            O app compara o número de build dele com os daqui (versionCode no Android, buildNumber no iOS). Builds sem este controle (até o
            versionCode 4) ignoram o aviso e o bloqueio. Deixe o iOS em Silenciosa enquanto houver build em revisão na Apple.
          </p>
        </div>
      </div>
      <EstadoCarga carga={carga}>
        {({ versoes }) => (
          <div style={{ display: 'grid', gap: 16 }}>
            {versoes.map((v) => (
              <CartaoPlataforma key={v.plataforma} versao={v} aoSalvar={carga.recarregar} />
            ))}
          </div>
        )}
      </EstadoCarga>
    </>
  );
}

function CartaoPlataforma({ versao, aoSalvar }) {
  const avisar = useAvisar();
  const { plataforma } = versao;
  const [f, setF] = useState(() => formularioDaVersao(versao));
  const [erros, setErros] = useState({});
  const [salvando, setSalvando] = useState(false);
  const [confirmar, setConfirmar] = useState(null);
  const id = (campo) => `${plataforma}-${campo}`;

  const mudar = (campo) => (e) => {
    setF((x) => ({ ...x, [campo]: e.target.value }));
    setErros((x) => ({ ...x, [campo]: undefined }));
  };

  async function gravar(corpo) {
    setSalvando(true);
    try {
      const { versao: nova } = await api.plataforma.versoesApp.salvar(plataforma, corpo);
      setF(formularioDaVersao(nova));
      avisar(`${NOME_PLATAFORMA[plataforma]}: ${resumoDaVersao(plataforma, nova)}`);
      await aoSalvar();
    } catch (err) {
      setErros(errosPorCampo(err));
      throw err;
    } finally {
      setSalvando(false);
    }
  }

  function salvar(evento) {
    evento.preventDefault();
    const { corpo, erros: e } = versaoParaApi(plataforma, f);
    setErros(e);
    if (Object.keys(e).length) return;
    const pedido = confirmacaoDaVersao(plataforma, corpo);
    if (pedido) setConfirmar({ ...pedido, acao: () => gravar(corpo) });
    else gravar(corpo).catch((err) => avisar(err.message, 'erro'));
  }

  const campoBuild = (campo, rotulo) => (
    <Campo rotulo={rotulo} ajuda={ajudaDoBuild(plataforma)} erro={erros[campo]}>
      {(cid, d) => (
        <input
          id={cid}
          className="entrada entrada--curta"
          inputMode="numeric"
          value={f[campo]}
          aria-invalid={Boolean(erros[campo]) || undefined}
          aria-describedby={d}
          onChange={mudar(campo)}
        />
      )}
    </Campo>
  );

  return (
    <>
      <form className="cartao" onSubmit={salvar} noValidate>
        <div className="cartao__topo">
          <div>
            <h2 className="cartao__titulo">{NOME_PLATAFORMA[plataforma]}</h2>
            <p className="pagina__sub">{resumoDaVersao(plataforma, versao)}</p>
            {versao.atualizadoPor ? (
              <p className="pagina__sub">
                Alterado em {formatarDataHora(versao.atualizadoEm)} por {versao.atualizadoPor.nome}.
              </p>
            ) : null}
          </div>
        </div>
        <div className="cartao__corpo">
          <div className="grade-form">
            <div className="campo inteiro">
              <span className="campo__rotulo" id={id('modo')}>
                Modo
              </span>
              <div className="opcoes" role="radiogroup" aria-labelledby={id('modo')}>
                {MODOS_TELA.map((m) => (
                  <label key={m.valor} className="opcao">
                    <input type="radio" name={id('modo')} value={m.valor} checked={f.modo === m.valor} onChange={mudar('modo')} />{' '}
                    {m.rotulo}
                  </label>
                ))}
              </div>
              <span className="campo__ajuda">{MODOS_TELA.find((m) => m.valor === f.modo)?.ajuda}</span>
              {erros.modo ? <span className="campo__erro">{erros.modo}</span> : null}
            </div>
            {campoBuild('buildMinimo', 'Build mínimo (abaixo dele, bloqueia na obrigatória)')}
            {campoBuild('buildRecente', 'Build mais recente (abaixo dele, aviso opcional)')}
            {plataforma === 'ios' ? (
              <Campo
                rotulo="ID da App Store"
                ajuda="Só os números do link do app (apps.apple.com/app/id…). Sem ele, o iOS fica só em Silenciosa."
                erro={erros.appStoreId}
              >
                {(cid, d) => (
                  <input
                    id={cid}
                    className="entrada"
                    inputMode="numeric"
                    value={f.appStoreId}
                    aria-invalid={Boolean(erros.appStoreId) || undefined}
                    aria-describedby={d}
                    onChange={mudar('appStoreId')}
                  />
                )}
              </Campo>
            ) : null}
            <Campo
              rotulo="Mensagem (opcional)"
              ajuda={`Aparece embaixo do texto padrão do aviso ou do bloqueio (o título não muda). ${f.mensagem.length}/${MENSAGEM_ATUALIZACAO_MAX}`}
              erro={erros.mensagem}
              className="inteiro"
            >
              {(cid, d) => (
                <textarea
                  id={cid}
                  className="entrada"
                  rows={2}
                  maxLength={MENSAGEM_ATUALIZACAO_MAX}
                  value={f.mensagem}
                  aria-invalid={Boolean(erros.mensagem) || undefined}
                  aria-describedby={d}
                  onChange={mudar('mensagem')}
                />
              )}
            </Campo>
          </div>
          <button type="submit" className="botao botao--primario" disabled={salvando}>
            {salvando ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </form>
      {/* Fora do form: o diálogo tem o form dele. */}
      <Confirmar pedido={confirmar} aoFechar={() => setConfirmar(null)} />
    </>
  );
}
