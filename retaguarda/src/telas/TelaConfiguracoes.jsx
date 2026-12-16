import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { errosPorCampo, formatarWhatsapp } from '../lib/formatar.js';
import { formatarReais } from '../lib/dinheiro.js';
import { Campo, CampoDinheiro, EstadoCarga, Interruptor, useAvisar, useCarregar } from '../componentes/comuns.jsx';
import { textoDoAceiteDoTermo } from '../lib/hibrido.js';

/** Nome do restaurante, WhatsApp (link de cancelamento do site), tempo estimado padrão, virada do dia e frete grátis. */
export function TelaConfiguracoes({ usuario }) {
  const carga = useCarregar(() => api.config.obter());
  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Configurações</h1>
          <p className="pagina__sub">Valem para o site, o PDV e os cupons.</p>
        </div>
      </div>
      <EstadoCarga carga={carga}>{({ config }) => <FormConfig config={config} aoSalvar={carga.recarregar} />}</EstadoCarga>
      <TermoHibrido usuario={usuario} />
      <RetiradaNoBalcao />
      <SalaoPeloCelular />
    </>
  );
}

/**
 * Modo HÍBRIDO: o termo que o dono aceita antes de a loja chamar o entregador do Taaki pelo PDV
 * (grava quem, quando e a versão). Só aparece na loja híbrida; o ADMIN lê, mas quem aceita é o dono.
 */
function TermoHibrido({ usuario }) {
  const carga = useCarregar(() => api.hibrido.termo());
  const avisar = useAvisar();
  const [salvando, setSalvando] = useState(false);
  if (!carga.dados?.modoHibrido) return null;
  const { texto, versao, aceito } = carga.dados;
  async function aceitar() {
    setSalvando(true);
    try {
      await api.hibrido.aceitar(versao);
      avisar('Termo do modo híbrido aceito. O PDV já pode chamar o entregador do Taaki.');
      await carga.recarregar();
    } catch (err) {
      avisar(err.message, 'erro');
      await carga.recarregar();
    } finally {
      setSalvando(false);
    }
  }
  return (
    <section className="cartao">
      <h2 className="cartao__titulo">Termo do modo híbrido (entregador do Taaki chamado pela loja)</h2>
      {texto.map((p) => (
        <p key={p} className="pagina__sub">
          {p}
        </p>
      ))}
      {aceito && <p className={aceito.atual ? 'suave' : 'campo__erro'}>{textoDoAceiteDoTermo(aceito)}</p>}
      {!aceito?.atual &&
        (usuario?.papel === 'DONO' ? (
          <button type="button" className="botao botao--primario" disabled={salvando} onClick={aceitar}>
            {salvando ? 'Salvando…' : 'Li e aceito o termo'}
          </button>
        ) : (
          <p className="suave">Só o dono da loja aceita o termo. Até lá, o PDV não chama o entregador do Taaki.</p>
        ))}
    </section>
  );
}

/**
 * "Aceita retirada no balcão": o app e o site oferecem "Retirar no balcão" (sem endereço nem
 * taxa). Salva na hora, à parte do formulário. O PDV continua com a retirada da encomenda.
 */
function RetiradaNoBalcao() {
  const carga = useCarregar(() => api.retirada.obter());
  const avisar = useAvisar();
  const [salvando, setSalvando] = useState(false);
  async function mudar(ativo) {
    setSalvando(true);
    try {
      await api.retirada.definir(ativo);
      avisar(ativo ? 'Retirada no balcão ligada.' : 'Retirada no balcão desligada.');
      await carga.recarregar();
    } catch (err) {
      avisar(err.message, 'erro');
    } finally {
      setSalvando(false);
    }
  }
  return (
    <section className="cartao">
      <EstadoCarga carga={carga}>
        {({ ativo }) => (
          <div className="cartao__topo">
            <div>
              <h2 className="cartao__titulo">Aceita retirada no balcão</h2>
              <p className="pagina__sub">
                No app e no site, o cliente pode escolher retirar o pedido na loja, sem taxa de entrega. Ele paga no
                balcão (qualquer forma) ou pelo app.
              </p>
            </div>
            <Interruptor ligado={ativo} desabilitado={salvando} rotulo="Aceita retirada no balcão" aoMudar={mudar} />
          </div>
        )}
      </EstadoCarga>
    </section>
  );
}

/** Endereço do app do garçom: o mesmo domínio da retaguarda, em /garcom/. */
const enderecoDoApp = () => `${window.location.origin}/garcom/`;

/**
 * "Salão pelo celular": liga o app Taaki Garçom na loja (salva na hora, à parte do formulário).
 * Desligado, o app mostra o aviso e a API recusa abrir comanda e lançar itens.
 */
function SalaoPeloCelular() {
  const carga = useCarregar(() => api.salaoCelular.obter());
  const avisar = useAvisar();
  const [salvando, setSalvando] = useState(false);
  async function mudar(ativo) {
    setSalvando(true);
    try {
      await api.salaoCelular.definir(ativo);
      avisar(ativo ? 'Salão pelo celular ligado.' : 'Salão pelo celular desligado.');
      await carga.recarregar();
    } catch (err) {
      avisar(err.message, 'erro');
    } finally {
      setSalvando(false);
    }
  }
  return (
    <section className="cartao">
      <EstadoCarga carga={carga}>
        {({ ativo }) => (
          <div className="cartao__topo">
            <div>
              <h2 className="cartao__titulo">Salão pelo celular</h2>
              <p className="pagina__sub">
                Garçons abrem comandas e lançam itens pelo celular, no app Taaki Garçom ({enderecoDoApp()}). Tudo
                aparece na hora no PDV e vai para a cozinha. Fechar, receber e cancelar item continuam só no PDV.
                Quem entra: garçons, atendentes e o dono (Equipe).
              </p>
            </div>
            <Interruptor ligado={ativo} desabilitado={salvando} rotulo="Salão pelo celular" aoMudar={mudar} />
          </div>
        )}
      </EstadoCarga>
    </section>
  );
}

function FormConfig({ config, aoSalvar }) {
  const avisar = useAvisar();
  const [f, setF] = useState(null);
  const [erros, setErros] = useState({});
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    setF({
      nomeRestaurante: config.nomeRestaurante,
      whatsappNumero: formatarWhatsapp(config.whatsappNumero),
      whatsappDono: config.whatsappDono ? formatarWhatsapp(config.whatsappDono) : '',
      tempoEstimadoPadraoMin: String(config.tempoEstimadoPadraoMin),
      horaViradaDia: String(config.horaViradaDia ?? 4),
      freteGratisAtivo: Boolean(config.freteGratisAtivo),
      freteGratisMinimoCentavos: config.freteGratisMinimoCentavos ?? null,
      freteGratisTexto: config.freteGratisMinimoCentavos == null ? '' : 'preenchido',
      freteGratisWhatsapp: config.freteGratisWhatsapp ?? true,
    });
  }, [config]);
  if (!f) return null;

  const mudar = (campo) => (e) => setF((x) => ({ ...x, [campo]: e.target.value }));
  // Entregador da plataforma: no frete grátis a loja paga a taxa; o mínimo tem um piso (a API confere de novo).
  const pisoPlataforma = config.freteGratisMinimoPlataformaCentavos ?? null;

  async function salvar(e) {
    e.preventDefault();
    const tempo = Number(f.tempoEstimadoPadraoMin);
    const erro = {};
    if (!f.nomeRestaurante.trim()) erro.nomeRestaurante = 'Informe o nome';
    if (!Number.isInteger(tempo) || tempo < 1 || tempo > 240) erro.tempoEstimadoPadraoMin = 'Entre 1 e 240 minutos';
    // Mínimo: vazio só se desligado (fica guardado para religar); digitado precisa ser válido e > 0.
    const minimo = f.freteGratisMinimoCentavos;
    const digitouMinimo = f.freteGratisTexto.trim() !== '';
    if (digitouMinimo && !(minimo > 0)) erro.freteGratisMinimoCentavos = 'Valor inválido, ex.: 69,00';
    else if (f.freteGratisAtivo && !digitouMinimo) erro.freteGratisMinimoCentavos = 'Informe a partir de quanto o frete é grátis';
    else if (f.freteGratisAtivo && pisoPlataforma && minimo < pisoPlataforma) {
      erro.freteGratisMinimoCentavos = `No frete grátis a loja paga a taxa dos entregadores do Taaki. Para a taxa não ficar maior que o pedido, comece em pelo menos ${formatarReais(pisoPlataforma)}.`;
    }
    setErros(erro);
    if (Object.keys(erro).length) return;
    setSalvando(true);
    try {
      await api.config.salvar({
        nomeRestaurante: f.nomeRestaurante.trim(),
        whatsappNumero: f.whatsappNumero,
        whatsappDono: f.whatsappDono.trim(),
        tempoEstimadoPadraoMin: tempo,
        horaViradaDia: Number(f.horaViradaDia),
        freteGratisAtivo: f.freteGratisAtivo,
        freteGratisMinimoCentavos: digitouMinimo ? minimo : null,
        freteGratisWhatsapp: f.freteGratisWhatsapp,
      });
      avisar('Configurações salvas.');
      await aoSalvar();
    } catch (err) {
      const porCampo = errosPorCampo(err);
      setErros(porCampo);
      if (!Object.keys(porCampo).length) avisar(err.message, 'erro');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form className="cartao" onSubmit={salvar} noValidate>
      <div className="cartao__corpo" style={{ maxWidth: 520 }}>
        <Campo rotulo="Nome do restaurante" erro={erros.nomeRestaurante} ajuda="Sai no topo dos cupons.">
          {(id, d) => (
            <input id={id} className="entrada" maxLength={60} value={f.nomeRestaurante} aria-describedby={d} onChange={mudar('nomeRestaurante')} />
          )}
        </Campo>
        <Campo
          rotulo="WhatsApp do restaurante"
          erro={erros.whatsappNumero}
          ajuda="Com DDD. O site usa para o cliente pedir cancelamento."
        >
          {(id, d) => (
            <input
              id={id}
              className="entrada"
              type="tel"
              inputMode="tel"
              placeholder="(43) 99999-0000"
              value={f.whatsappNumero}
              aria-invalid={Boolean(erros.whatsappNumero) || undefined}
              aria-describedby={d}
              onChange={mudar('whatsappNumero')}
            />
          )}
        </Campo>
        <Campo rotulo="WhatsApp do dono" erro={erros.whatsappDono} ajuda="Com DDD. Só cadastro por enquanto: o cliente não vê.">
          {(id, d) => (
            <input
              id={id}
              className="entrada"
              type="tel"
              inputMode="tel"
              placeholder="(43) 99999-0000"
              value={f.whatsappDono}
              aria-invalid={Boolean(erros.whatsappDono) || undefined}
              aria-describedby={d}
              onChange={mudar('whatsappDono')}
            />
          )}
        </Campo>
        <Campo
          rotulo="Tempo estimado padrão (min)"
          erro={erros.tempoEstimadoPadraoMin}
          ajuda="Vale quando a atendente não digita um tempo no PDV naquele dia."
        >
          {(id, d) => (
            <input
              id={id}
              className="entrada entrada--curta"
              inputMode="numeric"
              value={f.tempoEstimadoPadraoMin}
              aria-describedby={d}
              onChange={(e) => setF((x) => ({ ...x, tempoEstimadoPadraoMin: e.target.value.replace(/\D/g, '') }))}
            />
          )}
        </Campo>
        <Campo
          rotulo="Virada do dia"
          erro={erros.horaViradaDia}
          ajuda="O dia do restaurante (número do pedido, relatório, caixas) só vira nesta hora. Com 04:00, o pedido da 00:30 ainda conta no dia anterior."
        >
          {(id, d) => (
            <select id={id} className="entrada entrada--curta" value={f.horaViradaDia} aria-describedby={d} onChange={mudar('horaViradaDia')}>
              {Array.from({ length: 13 }, (_, h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, '0')}:00{h === 0 ? ' (meia-noite)' : ''}
                </option>
              ))}
            </select>
          )}
        </Campo>
        <Campo
          rotulo="Frete grátis a partir de (R$)"
          erro={erros.freteGratisMinimoCentavos}
          ajuda={
            pisoPlataforma
              ? `Nesta loja a entrega é feita pelos entregadores do Taaki e a taxa de entrega é da plataforma. Com o frete grátis, o cliente não paga a taxa e a loja paga a taxa cheia. Por isso o frete grátis começa em pelo menos ${formatarReais(pisoPlataforma)}: assim a taxa não fica maior que o pedido.`
              : f.freteGratisAtivo
                ? 'Pedidos de entrega com itens a partir deste valor não pagam a taxa do bairro. O site mostra quanto falta.'
                : 'Desligado: todo pedido paga a taxa do bairro e o site não mostra a barra de frete grátis.'
          }
        >
          {(id, d) => (
            <div className="linha-frete">
              <Interruptor
                ligado={f.freteGratisAtivo}
                rotulo={f.freteGratisAtivo ? 'Ligado' : 'Desligado'}
                aoMudar={(ligado) => {
                  setF((x) => ({ ...x, freteGratisAtivo: ligado }));
                  setErros((x) => ({ ...x, freteGratisMinimoCentavos: undefined }));
                }}
              />
              <CampoDinheiro
                id={id}
                valor={f.freteGratisMinimoCentavos}
                descritoPor={d}
                placeholder="69,00"
                invalido={Boolean(erros.freteGratisMinimoCentavos)}
                aoMudar={(c, texto) => {
                  setF((x) => ({ ...x, freteGratisMinimoCentavos: c, freteGratisTexto: texto }));
                  setErros((x) => ({ ...x, freteGratisMinimoCentavos: undefined }));
                }}
              />
            </div>
          )}
        </Campo>
        <div className="campo">
          <label className="opcao">
            <input
              type="checkbox"
              checked={f.freteGratisWhatsapp}
              onChange={(e) => setF((x) => ({ ...x, freteGratisWhatsapp: e.target.checked }))}
            />
            <span>Frete grátis vale também para os pedidos do WhatsApp lançados no PDV</span>
          </label>
          <p className="campo__ajuda">Desmarcado: só os pedidos feitos pelo site ganham frete grátis.</p>
        </div>
        <button type="submit" className="botao botao--primario" disabled={salvando}>
          {salvando ? 'Salvando…' : 'Salvar'}
        </button>
      </div>
    </form>
  );
}
