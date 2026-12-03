import { useEffect, useState } from 'react';
import { formatarTelefone, mascararTelefone, normalizarTelefone, MENSAGEM_TELEFONE_INVALIDO } from '@restaurante/shared/telefone';
import { useCliente } from '../cliente/ClienteContext.jsx';
import { etapaCheckout } from '../cliente/sessao.js';
import { obterConfig } from '../lib/config.js';
import { Finalizacao } from './Finalizacao.jsx';
import { EntrarComGoogle } from './EntrarComGoogle.jsx';

const ERRO_GENERICO = 'Não foi possível concluir agora. Confira sua conexão e tente de novo.';

/**
 * Telefone obrigatório (e nome). `onCancelar` só existe ao alterar um telefone
 * já salvo. Também usado no Perfil (`titulo`, `texto`, `rotuloBotao`).
 */
export function PassoTelefone({
  onSalvo,
  onCancelar,
  titulo = 'Seu telefone',
  texto = 'Obrigatório para a entrega: é por ele que falamos com você sobre o pedido.',
  rotuloBotao = 'Salvar e continuar',
}) {
  const { cliente, atualizarPerfil } = useCliente();
  const [nome, setNome] = useState(cliente?.nome ?? '');
  const [telefone, setTelefone] = useState(mascararTelefone(cliente?.telefone ?? ''));
  const [erros, setErros] = useState({});
  const [salvando, setSalvando] = useState(false);

  const enviar = async (e) => {
    e.preventDefault();
    const novos = {};
    if (!nome.trim()) novos.nome = 'Informe seu nome';
    if (!normalizarTelefone(telefone)) novos.telefone = MENSAGEM_TELEFONE_INVALIDO;
    setErros(novos);
    if (Object.keys(novos).length) return;

    setSalvando(true);
    try {
      await atualizarPerfil({ nome: nome.trim(), telefone: normalizarTelefone(telefone) });
      onSalvo();
    } catch (err) {
      const porCampo = Object.fromEntries((err.detalhes ?? []).map((d) => [d.campo, d.mensagem]));
      setErros(Object.keys(porCampo).length ? porCampo : { geral: ERRO_GENERICO });
    } finally {
      setSalvando(false);
    }
  };

  return (
    <form className="checkout-passo" onSubmit={enviar} noValidate aria-labelledby="titulo-telefone">
      <h3 id="titulo-telefone" className="checkout-passo__titulo">
        {titulo}
      </h3>
      <p className="checkout-passo__texto">{texto}</p>

      <div className="campo">
        <label className="campo__rotulo" htmlFor="cliente-nome">
          Nome
        </label>
        <input
          id="cliente-nome"
          type="text"
          autoComplete="name"
          maxLength={100}
          value={nome}
          onChange={(e) => setNome(e.target.value)}
          aria-invalid={Boolean(erros.nome)}
          aria-describedby={erros.nome ? 'erro-nome' : undefined}
        />
        {erros.nome && (
          <p id="erro-nome" className="erro">
            {erros.nome}
          </p>
        )}
      </div>

      <div className="campo">
        <label className="campo__rotulo" htmlFor="cliente-telefone">
          Celular com DDD
        </label>
        <input
          id="cliente-telefone"
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          placeholder="(43) 99999-0000"
          value={telefone}
          onChange={(e) => setTelefone(mascararTelefone(e.target.value))}
          aria-invalid={Boolean(erros.telefone)}
          aria-describedby={erros.telefone ? 'erro-telefone' : undefined}
          autoFocus
        />
        {erros.telefone && (
          <p id="erro-telefone" className="erro">
            {erros.telefone}
          </p>
        )}
      </div>

      {erros.geral && (
        <p className="erro" role="alert">
          {erros.geral}
        </p>
      )}

      <button type="submit" className="botao botao--primario botao--bloco checkout-passo__acao" disabled={salvando}>
        {salvando ? 'Salvando…' : rotuloBotao}
      </button>
      {onCancelar && (
        <button type="button" className="botao botao--texto botao--bloco" onClick={onCancelar}>
          Cancelar
        </button>
      )}
    </form>
  );
}

/** Espera para pedir outro código (a API também recusa antes: AGUARDE_REENVIO). */
const REENVIO_SEGUNDOS = 60;

/** Erro da API (ou da rede) ao confirmar o celular → texto para a tela. */
export function mensagemDaVerificacao(err) {
  if (!err?.status) return ERRO_GENERICO;
  if (err.codigo === 'CODIGO_INVALIDO') return 'Código errado. Confira os 6 números e tente de novo.';
  if (err.codigo === 'AGUARDE_REENVIO') return 'Aguarde para pedir outro código.';
  return err.message || ERRO_GENERICO;
}

/**
 * Confirmar o celular da conta com o código por SMS (o pedido exige quando o Taaki liga
 * "Exigir telefone verificado para pedir"; também no Perfil). Número → código de 6 números →
 * reenviar depois de 60 s. Se o número já é de outra conta (entrou antes pelo app com o
 * celular), as duas viram uma só e o site troca a sessão.
 */
export function PassoVerificarTelefone({
  onVerificado,
  onCancelar,
  titulo = 'Confirme seu celular',
  texto = 'Para fazer o pedido, confirme seu celular com o código que mandamos por SMS.',
}) {
  const { cliente, enviarCodigoTelefone, verificarTelefone } = useCliente();
  const [etapa, setEtapa] = useState('numero');
  const [telefone, setTelefone] = useState(mascararTelefone(cliente?.telefone ?? ''));
  const [codigo, setCodigo] = useState('');
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [liberaEm, setLiberaEm] = useState(0);
  const [agora, setAgora] = useState(() => Date.now());
  const segundos = Math.max(0, Math.ceil((liberaEm - agora) / 1000));

  useEffect(() => {
    if (!segundos) return undefined;
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [segundos > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const enviar = async (e) => {
    e?.preventDefault();
    setErro('');
    const numero = normalizarTelefone(telefone);
    if (!numero) return setErro(MENSAGEM_TELEFONE_INVALIDO);
    setOcupado(true);
    try {
      const r = await enviarCodigoTelefone(numero);
      setLiberaEm(Date.now() + (r?.reenviarEmSegundos ?? REENVIO_SEGUNDOS) * 1000);
      setAgora(Date.now());
      setCodigo('');
      setEtapa('codigo');
    } catch (err) {
      const espera = Number(err?.detalhes?.segundos);
      if (espera > 0) {
        setLiberaEm(Date.now() + espera * 1000);
        setAgora(Date.now());
      }
      setErro(mensagemDaVerificacao(err));
    } finally {
      setOcupado(false);
    }
  };

  const confirmar = async (e) => {
    e?.preventDefault();
    if (!/^\d{6}$/.test(codigo)) return setErro('O código tem 6 números.');
    setErro('');
    setOcupado(true);
    try {
      const r = await verificarTelefone(normalizarTelefone(telefone), codigo);
      onVerificado?.(r);
    } catch (err) {
      setErro(mensagemDaVerificacao(err));
      setOcupado(false);
    }
  };

  return (
    <form className="checkout-passo" onSubmit={etapa === 'numero' ? enviar : confirmar} noValidate aria-labelledby="titulo-verificar">
      <h3 id="titulo-verificar" className="checkout-passo__titulo">
        {titulo}
      </h3>
      <p className="checkout-passo__texto">{texto}</p>

      {etapa === 'numero' ? (
        <div className="campo">
          <label className="campo__rotulo" htmlFor="verificar-telefone">
            Celular com DDD
          </label>
          <input
            id="verificar-telefone"
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            placeholder="(43) 99999-0000"
            value={telefone}
            onChange={(e) => setTelefone(mascararTelefone(e.target.value))}
            aria-invalid={Boolean(erro)}
            aria-describedby={erro ? 'erro-verificar' : undefined}
            autoFocus
          />
        </div>
      ) : (
        <div className="campo">
          <label className="campo__rotulo" htmlFor="verificar-codigo">
            Código enviado para {formatarTelefone(normalizarTelefone(telefone))}
          </label>
          <input
            id="verificar-codigo"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={codigo}
            onChange={(e) => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6))}
            aria-invalid={Boolean(erro)}
            aria-describedby={erro ? 'erro-verificar' : undefined}
            autoFocus
          />
        </div>
      )}

      {erro && (
        <p id="erro-verificar" className="erro" role="alert">
          {erro}
        </p>
      )}

      {etapa === 'numero' ? (
        <button type="submit" className="botao botao--primario botao--bloco checkout-passo__acao" disabled={ocupado || segundos > 0}>
          {ocupado ? 'Enviando…' : segundos > 0 ? `Enviar código em ${segundos} s` : 'Enviar código por SMS'}
        </button>
      ) : (
        <>
          <button type="submit" className="botao botao--primario botao--bloco checkout-passo__acao" disabled={ocupado}>
            {ocupado ? 'Confirmando…' : 'Confirmar'}
          </button>
          <button type="button" className="botao botao--texto botao--bloco" onClick={() => enviar()} disabled={ocupado || segundos > 0}>
            {segundos > 0 ? `Reenviar código em ${segundos} s` : 'Reenviar código'}
          </button>
          <button
            type="button"
            className="botao botao--texto botao--bloco"
            onClick={() => {
              setEtapa('numero');
              setErro('');
            }}
            disabled={ocupado}
          >
            Trocar número
          </button>
        </>
      )}
      {onCancelar && (
        <button type="button" className="botao botao--texto botao--bloco" onClick={onCancelar} disabled={ocupado}>
          Cancelar
        </button>
      )}
    </form>
  );
}

/**
 * Checkout dentro da gaveta do carrinho: login → telefone (obrigatório) → confirmar o celular
 * por SMS (quando o Taaki exige) → confirmar dados → pagamento → envio.
 */
export function Checkout({ onPedidoEnviado, onCardapioDesatualizado, freteGratis, onFreteGratis }) {
  const sessao = useCliente();
  const [editando, setEditando] = useState(false);
  // "Exigir telefone verificado para pedir": da config pública; ou a API já recusou (422).
  const [exigeVerificado, setExigeVerificado] = useState(false);
  useEffect(() => {
    let vivo = true;
    obterConfig()
      .then((c) => vivo && c?.exigeTelefoneVerificado && setExigeVerificado(true))
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, []);
  const etapa = etapaCheckout(sessao, { exigeVerificado });

  if (etapa === 'carregando') return <p className="nota">Carregando seus dados…</p>;
  if (etapa === 'login') {
    return (
      <EntrarComGoogle
        titulo="Entre para finalizar"
        texto="Usamos sua conta Google só para identificar você. Sua sacola continua aqui."
      />
    );
  }
  if (etapa === 'telefone' || editando) {
    return (
      <PassoTelefone
        key={sessao.cliente.id}
        onSalvo={() => setEditando(false)}
        onCancelar={etapa === 'telefone' ? null : () => setEditando(false)}
      />
    );
  }
  if (etapa === 'verificar') return <PassoVerificarTelefone key={sessao.cliente.id} />;
  return (
    <Finalizacao
      key={sessao.cliente.id}
      onEditarTelefone={() => setEditando(true)}
      onTelefoneNaoVerificado={() => setExigeVerificado(true)}
      onPedidoEnviado={onPedidoEnviado}
      onCardapioDesatualizado={onCardapioDesatualizado}
      freteGratis={freteGratis}
      onFreteGratis={onFreteGratis}
    />
  );
}
