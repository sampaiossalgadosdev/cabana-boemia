import { useEffect, useState } from 'react';
import { PALETA_SUGESTOES, avaliarCor, normalizarCor } from '@restaurante/shared/cores';
import { api } from '../lib/api.js';
import { errosPorCampo, formatarWhatsapp } from '../lib/formatar.js';
import { Campo, Dialogo, EstadoCarga, Interruptor, LogoLoja, useAvisar, useCarregar } from '../componentes/comuns.jsx';
import { problemaDoArquivo } from '../lib/imagem.js';
import { MapaPino } from '../componentes/MapaPino.jsx';
import { pinMudou, pinParaApi } from '../lib/mapa.js';
import { ACEITE_PEDIDOS, ajudaDoAceite, etiquetaDoAceite } from '../lib/aceitePedidos.js';
import { formatarReais } from '../lib/dinheiro.js';
import { MODOS_ENTREGA, ajudaDoModoEntrega, avisosDoHibrido } from '../lib/hibrido.js';

export { MODOS_ENTREGA };

const SITUACAO_MP = { CONECTADA: ['Conectada', 'etiqueta--ok'], EXPIRADA: ['Expirada', 'etiqueta--alerta'] };

const VAZIA = {
  slug: '',
  nome: '',
  razaoSocial: '',
  documento: '',
  endereco: '',
  whatsapp: '',
  whatsappDono: '',
  descricao: '',
  cor: '#C8102E',
  corFundo: '',
  ordem: '0',
  ativa: true,
  oculta: false,
  aceitaRetirada: false,
  freteGratisOutraCidade: false,
  cidadeId: '',
  turnos: 'Almoço, Lanches',
  modoEntrega: 'PROPRIO',
  aceitePedidos: 'AUTOMATICO',
};

/** "Lanchonete do Zé" → "lanchonete-do-ze" (sugestão do endereço). */
export function slugDoNome(nome) {
  return String(nome ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/**
 * Plataforma (só ADMIN): as lojas. Criar (com a cor e a logo padrão e os
 * turnos iniciais), editar todos os campos, criar o dono e abrir a retaguarda
 * da loja. A loja nasce sem cardápio: o dono cadastra na retaguarda dele.
 */
export function TelaLojas({ abrirLoja, aoMudarLoja }) {
  const carga = useCarregar(() => api.plataforma.lojas.listar());
  const [editando, setEditando] = useState(null); // loja | 'nova'
  const [donoDe, setDonoDe] = useState(null);
  const [donosDe, setDonosDe] = useState(null);
  const avisar = useAvisar();

  async function mudou(mensagem, loja) {
    setEditando(null);
    avisar(mensagem);
    await carga.recarregar();
    aoMudarLoja?.(loja);
  }

  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Lojas</h1>
          <p className="pagina__sub">Lojas da plataforma Taaki Delivery. A loja nasce sem cardápio: o dono cadastra na retaguarda.</p>
        </div>
        <button type="button" className="botao botao--primario" onClick={() => setEditando('nova')}>
          + Nova loja
        </button>
      </div>
      <EstadoCarga carga={carga}>
        {({ lojas }) => (
          <section className="cartao tabela-rolagem">
            <table className="tabela">
              <thead>
                <tr>
                  <th>Loja</th>
                  <th>Cor</th>
                  <th>Entrega</th>
                  <th>Mercado Pago</th>
                  <th className="num">Equipe</th>
                  <th className="num">Pedidos</th>
                  <th>Ativa</th>
                  <th className="fim">
                    <span className="visualmente-oculto">Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {lojas.map((l) => (
                  <tr key={l.id} className={l.ativa ? undefined : 'linha--inativa'}>
                    <td className="produto-nome">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <div className="logo-atual" style={{ width: 64, minHeight: 40, padding: 4 }}>
                          <LogoLoja nome={l.nome.slice(0, 1)} logoUrl={l.logoUrl} />
                        </div>
                        <div>
                          {l.nome}
                          <div className="suave">/{l.slug}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className="paleta__cor" style={{ display: 'inline-block', width: 24, height: 24, background: l.corPrimaria ?? '#C8102E', cursor: 'default' }} title={l.corPrimaria ?? 'padrão'} />
                    </td>
                    <td>
                      {MODOS_ENTREGA[l.modoEntrega] ?? l.modoEntrega}
                      {etiquetaDoAceite(l) && <div className="suave">{etiquetaDoAceite(l)}</div>}
                      {avisosDoHibrido(l).map((a) => (
                        <div key={a} className="campo__erro">
                          {a}
                        </div>
                      ))}
                    </td>
                    <td>
                      {l.mercadoPago ? (
                        <span className={`etiqueta ${SITUACAO_MP[l.mercadoPago.status]?.[1] ?? ''}`}>
                          {SITUACAO_MP[l.mercadoPago.status]?.[0] ?? l.mercadoPago.status}
                        </span>
                      ) : (
                        <span className="suave">Não conectada</span>
                      )}
                      {l.pagamentoOnlineAtivo && <div className="suave">online ligado</div>}
                    </td>
                    <td className="num">{l.usuarios}</td>
                    <td className="num">{l.pedidos}</td>
                    <td>
                      {l.ativa ? 'Sim' : 'Não'}
                      {l.oculta && <div className="suave">escondida</div>}
                    </td>
                    <td className="fim">
                      <div className="acoes" style={{ justifyContent: 'flex-end' }}>
                        <button type="button" className="botao botao--pequeno" onClick={() => setEditando(l)}>
                          Editar
                        </button>
                        <button type="button" className="botao botao--pequeno" onClick={() => setDonoDe(l)}>
                          Criar dono
                        </button>
                        <button type="button" className="botao botao--pequeno" onClick={() => setDonosDe(l)}>
                          Donos
                        </button>
                        <button type="button" className="botao botao--pequeno botao--primario" onClick={() => abrirLoja(l.slug)}>
                          Abrir retaguarda
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </EstadoCarga>
      <FormLoja loja={editando} aoFechar={() => setEditando(null)} aoSalvar={mudou} />
      <FormDono loja={donoDe} aoFechar={() => setDonoDe(null)} aoSalvar={(m) => { setDonoDe(null); avisar(m); carga.recarregar(); }} />
      <DonosDaLoja loja={donosDe} aoFechar={() => setDonosDe(null)} avisar={avisar} />
    </>
  );
}

function FormLoja({ loja, aoFechar, aoSalvar }) {
  const nova = loja === 'nova';
  const [f, setF] = useState(VAZIA);
  const [slugTocado, setSlugTocado] = useState(false);
  const [arquivo, setArquivo] = useState(null);
  const [erros, setErros] = useState({});
  const [erroGeral, setErroGeral] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [pino, setPino] = useState(null);
  // Virar "Entregadores do Taaki" com o frete grátis abaixo do piso: o ADMIN escolhe subir ou desligar.
  const [piso, setPiso] = useState(null);
  const configMapa = useCarregar(() => api.plataforma.mapas.config());
  // Cidades para o "Cidade da loja" (vazio = a sede).
  const cidades = useCarregar(() => api.plataforma.cidades.listar());
  const pinoSalvo = !nova && loja?.latitude != null ? { latitude: loja.latitude, longitude: loja.longitude } : null;

  useEffect(() => {
    if (!loja) return;
    setPino(nova || loja.latitude == null ? null : { latitude: loja.latitude, longitude: loja.longitude });
    setErros({});
    setErroGeral('');
    setPiso(null);
    setArquivo(null);
    setSalvando(false);
    setSlugTocado(!nova);
    setF(
      nova
        ? VAZIA
        : {
            slug: loja.slug,
            nome: loja.nome,
            razaoSocial: loja.razaoSocial ?? '',
            documento: loja.documento ?? '',
            endereco: loja.endereco ?? '',
            whatsapp: loja.whatsapp ? formatarWhatsapp(loja.whatsapp) : '',
            whatsappDono: loja.whatsappDono ? formatarWhatsapp(loja.whatsappDono) : '',
            descricao: loja.descricao ?? '',
            cor: loja.corPrimariaPadrao ?? loja.corPrimaria ?? '#C8102E',
            corFundo: loja.corFundo ?? '',
            ordem: String(loja.ordem ?? 0),
            ativa: loja.ativa,
            oculta: Boolean(loja.oculta),
            aceitaRetirada: Boolean(loja.aceitaRetirada),
            freteGratisOutraCidade: Boolean(loja.freteGratisOutraCidade),
            cidadeId: loja.cidadeId != null ? String(loja.cidadeId) : '',
            turnos: '',
            modoEntrega: loja.modoEntrega ?? 'PROPRIO',
            aceitePedidos: loja.aceitePedidos ?? 'AUTOMATICO',
          },
    );
  }, [loja, nova]);

  const mudar = (campo) => (e) => setF((x) => ({ ...x, [campo]: e.target.value }));
  const avaliacao = avaliarCor(f.cor);

  /** @param {'SUBIR' | 'DESLIGAR'} [escolhaPiso] resposta ao aviso do piso do frete grátis */
  async function salvar(escolhaPiso) {
    if (!avaliacao.ok) {
      setErros({ cor: avaliacao.motivo });
      return;
    }
    const dados = {
      slug: f.slug.trim(),
      nome: f.nome.trim(),
      razaoSocial: f.razaoSocial,
      documento: f.documento,
      endereco: f.endereco,
      whatsapp: f.whatsapp,
      whatsappDono: f.whatsappDono,
      descricao: f.descricao,
      corFundo: normalizarCor(f.corFundo),
      ordem: Number(f.ordem || 0),
      ativa: f.ativa,
      oculta: f.oculta,
      aceitaRetirada: f.aceitaRetirada,
      freteGratisOutraCidade: f.freteGratisOutraCidade,
      cidadeId: f.cidadeId ? Number(f.cidadeId) : null,
      aceitePedidos: f.aceitePedidos,
      // Pino só vai quando mudou (ausente = não mexe).
      ...(pinMudou(pinoSalvo, pino) && pinParaApi(pino)),
    };
    if (nova) {
      dados.corPrimaria = avaliacao.cor;
      dados.turnos = f.turnos.split(',').map((t) => t.trim()).filter(Boolean);
    } else {
      dados.corPrimariaPadrao = avaliacao.cor;
      if (f.modoEntrega !== (loja.modoEntrega ?? 'PROPRIO')) dados.modoEntrega = f.modoEntrega;
      if (typeof escolhaPiso === 'string') dados.freteGratisPiso = escolhaPiso;
    }
    setSalvando(true);
    setErros({});
    setErroGeral('');
    setPiso(null);
    try {
      let { loja: salva } = nova ? await api.plataforma.lojas.criar(dados) : await api.plataforma.lojas.alterar(loja.id, dados);
      if (arquivo) ({ loja: salva } = await api.plataforma.lojas.logoPadrao(salva.id, arquivo));
      await aoSalvar(nova ? `Loja ${salva.nome} criada. Agora crie o dono dela.` : 'Loja salva.', salva);
    } catch (err) {
      if (err.codigo === 'FRETE_GRATIS_ABAIXO_DO_PISO') {
        setPiso({ mensagem: err.message, piso: err.detalhes?.pisoCentavos });
        setSalvando(false);
        return;
      }
      const porCampo = errosPorCampo(err);
      porCampo.cor ??= porCampo.corPrimaria ?? porCampo.corPrimariaPadrao;
      setErros(porCampo);
      if (!Object.keys(porCampo).length) setErroGeral(err.message);
      setSalvando(false);
    }
  }

  const texto = (campo, rotulo, { ajuda, max = 200, ...resto } = {}) => (
    <Campo rotulo={rotulo} erro={erros[campo]} ajuda={ajuda} className={resto.inteiro ? 'inteiro' : ''}>
      {(id, d) => (
        <input
          id={id}
          className="entrada"
          maxLength={max}
          value={f[campo]}
          aria-invalid={Boolean(erros[campo]) || undefined}
          aria-describedby={d}
          onChange={(e) => {
            mudar(campo)(e);
            if (campo === 'nome' && nova && !slugTocado) setF((x) => ({ ...x, slug: slugDoNome(e.target.value) }));
            if (campo === 'slug') setSlugTocado(true);
          }}
          {...(resto.inputMode && { inputMode: resto.inputMode })}
          {...(resto.placeholder && { placeholder: resto.placeholder })}
        />
      )}
    </Campo>
  );

  return (
    <Dialogo
      aberto={Boolean(loja)}
      largo
      titulo={nova ? 'Nova loja' : `Editar ${loja?.nome ?? ''}`}
      aoFechar={aoFechar}
      aoEnviar={salvar}
      rodape={
        <>
          <button type="button" className="botao" onClick={aoFechar}>
            Cancelar
          </button>
          <button type="submit" className="botao botao--primario" disabled={salvando}>
            {salvando ? 'Salvando…' : 'Salvar'}
          </button>
        </>
      }
    >
      {erroGeral && <div className="alerta">{erroGeral}</div>}
      {piso && (
        <div className="alerta" role="alert">
          <p style={{ margin: '0 0 10px' }}>{piso.mensagem}</p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="botao botao--primario botao--pequeno" disabled={salvando} onClick={() => salvar('SUBIR')}>
              Subir o mínimo para {formatarReais(piso.piso)}
            </button>
            <button type="button" className="botao botao--pequeno" disabled={salvando} onClick={() => salvar('DESLIGAR')}>
              Desligar o frete grátis da loja
            </button>
          </div>
        </div>
      )}
      <div className="grade-form">
        {texto('nome', 'Nome', { max: 100 })}
        {texto('slug', 'Endereço (slug)', { max: 60, ajuda: 'Letras minúsculas, números e hífen. Ex.: lanchonete-do-ze' })}
        {texto('razaoSocial', 'Razão social', { max: 150 })}
        {texto('documento', 'CPF ou CNPJ', { max: 18, inputMode: 'numeric' })}
        {texto('endereco', 'Endereço', { max: 200, inteiro: true })}
        <div className="campo inteiro">
          <span className="campo__rotulo">Localização da loja (pino)</span>
          {loja && configMapa.dados ? (
            <MapaPino
              key={nova ? 'nova' : loja.id}
              pino={pino}
              aoMudar={setPino}
              config={configMapa.dados}
              buscar={(t) => api.plataforma.mapas.buscar(t)}
              textoInicial={f.endereco}
            />
          ) : (
            <span className="suave">{configMapa.erro ? configMapa.erro.message : 'Carregando…'}</span>
          )}
          {erros.latitude && <span className="campo__erro">{erros.latitude}</span>}
        </div>
        {texto('whatsapp', 'WhatsApp', { max: 20, inputMode: 'tel', placeholder: '(43) 99999-0000' })}
        {texto('whatsappDono', 'WhatsApp do dono', { max: 20, inputMode: 'tel', placeholder: '(43) 99999-0000', ajuda: 'Só cadastro: o cliente não vê.' })}
        {texto('ordem', 'Ordem na vitrine', { max: 4, inputMode: 'numeric' })}
        <Campo rotulo="Descrição (aparece no app)" erro={erros.descricao} className="inteiro">
          {(id, d) => (
            <textarea id={id} className="entrada" rows={2} maxLength={500} value={f.descricao} aria-describedby={d} onChange={mudar('descricao')} />
          )}
        </Campo>
        <div className="campo inteiro">
          <span className="campo__rotulo">{nova ? 'Cor da loja' : 'Cor padrão'}</span>
          <div className="paleta" role="group" aria-label="Sugestões de cor">
            {PALETA_SUGESTOES.map((s) => (
              <button
                key={s.cor}
                type="button"
                className="paleta__cor"
                style={{ background: s.cor }}
                title={s.nome}
                aria-label={s.nome}
                aria-pressed={avaliacao.cor === s.cor}
                onClick={() => setF((x) => ({ ...x, cor: s.cor }))}
              />
            ))}
          </div>
          <div className="seletor-cor" style={{ marginTop: 8 }}>
            <input type="color" aria-label="Outra cor" value={normalizarCor(f.cor)?.toLowerCase() ?? '#000000'} onChange={mudar('cor')} />
            <input className="entrada entrada--curta" aria-label="Cor em hexadecimal" maxLength={7} value={f.cor} onChange={mudar('cor')} />
          </div>
          {avaliacao.ok ? (
            <span className="campo__ajuda">
              {nova ? 'É também a cor padrão: o dono pode trocar e voltar a ela.' : 'Se o dono não trocou a cor, a da loja acompanha.'}
            </span>
          ) : (
            <span className="campo__erro">{erros.cor ?? avaliacao.motivo}</span>
          )}
        </div>
        <div className="campo">
          <span className="campo__rotulo">{nova ? 'Logo' : 'Logo padrão'}</span>
          <div className="seletor-cor">
            {!nova && loja?.logoUrlPadrao && !arquivo && (
              <div className="logo-atual" style={{ width: 120, minHeight: 50 }}>
                <LogoLoja nome={loja.nome} logoUrl={loja.logoUrlPadrao} />
              </div>
            )}
            <label className="botao">
              {arquivo ? arquivo.name : 'Escolher imagem…'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="visualmente-oculto"
                onChange={(e) => {
                  const a = e.target.files?.[0];
                  e.target.value = '';
                  if (!a) return;
                  const problema = problemaDoArquivo(a);
                  setErros((x) => ({ ...x, logo: problema ?? undefined }));
                  setArquivo(problema ? null : a);
                }}
              />
            </label>
          </div>
          {erros.logo ? <span className="campo__erro">{erros.logo}</span> : <span className="campo__ajuda">PNG, JPEG ou WebP, até 500 KB.</span>}
        </div>
        {!nova && (
          <Campo
            rotulo="Entrega"
            className="inteiro"
            erro={erros.modoEntrega}
            ajuda={ajudaDoModoEntrega(f.modoEntrega)}
          >
            {(id, d) => (
              <select id={id} className="entrada" value={f.modoEntrega} aria-describedby={d} onChange={mudar('modoEntrega')}>
                {Object.entries(MODOS_ENTREGA).map(([valor, rotulo]) => (
                  <option key={valor} value={valor}>
                    {rotulo}
                  </option>
                ))}
              </select>
            )}
          </Campo>
        )}
        <Campo
          rotulo="Cidade da loja"
          className="inteiro"
          erro={erros.cidadeId}
          ajuda="A loja entrega em todos os bairros da cidade dela (o dono liga as outras cidades em Frete por bairro/cidade)."
        >
          {(id, d) => (
            <select
              id={id}
              className="entrada"
              value={f.cidadeId || String(cidades.dados?.cidades?.find((c) => c.sede)?.id ?? '')}
              aria-describedby={d}
              onChange={mudar('cidadeId')}
            >
              {(cidades.dados?.cidades ?? []).map((c) => (
                <option key={c.id} value={String(c.id)} disabled={!c.ativo && String(c.id) !== f.cidadeId}>
                  {c.nome}
                  {c.sede ? ' (sede)' : ''}
                </option>
              ))}
              {!cidades.dados && <option value={f.cidadeId}>Carregando…</option>}
            </select>
          )}
        </Campo>
        <Campo
          rotulo="Aceite de pedidos (app e site)"
          className="inteiro"
          erro={erros.aceitePedidos}
          ajuda={ajudaDoAceite(f.aceitePedidos)}
        >
          {(id, d) => (
            <select id={id} className="entrada" value={f.aceitePedidos} aria-describedby={d} onChange={mudar('aceitePedidos')}>
              {Object.entries(ACEITE_PEDIDOS).map(([valor, rotulo]) => (
                <option key={valor} value={valor}>
                  {rotulo}
                </option>
              ))}
            </select>
          )}
        </Campo>
        {texto('corFundo', 'Cor de fundo (app)', { max: 7, placeholder: '#FBF3E8', ajuda: 'Opcional. Fundo da loja no app do cliente.' })}
        {nova && texto('turnos', 'Turnos iniciais', { max: 200, inteiro: true, ajuda: 'Separados por vírgula. Os horários o dono define em Turnos e horários.' })}
        <div className="campo inteiro">
          <Interruptor ligado={f.ativa} aoMudar={(v) => setF((x) => ({ ...x, ativa: v }))} rotulo="Loja ativa (aparece no app)" />
        </div>
        <div className="campo inteiro">
          <Interruptor
            ligado={f.aceitaRetirada}
            aoMudar={(v) => setF((x) => ({ ...x, aceitaRetirada: v }))}
            rotulo="Aceita retirada no balcão (app e site)"
          />
        </div>
        <div className="campo inteiro">
          <Interruptor
            ligado={f.freteGratisOutraCidade}
            aoMudar={(v) => setF((x) => ({ ...x, freteGratisOutraCidade: v }))}
            rotulo="Frete grátis da loja vale também para outra cidade"
          />
          <span className="campo__ajuda">Desligado (padrão): em outra cidade (ex.: Ribeirão do Pinhal) o cliente paga a taxa mesmo acima do mínimo do frete grátis.</span>
        </div>
        <div className="campo inteiro">
          <Interruptor
            ligado={f.oculta}
            aoMudar={(v) => setF((x) => ({ ...x, oculta: v }))}
            rotulo="Escondida da vitrine (loja de demonstração para os revisores da Apple e do Google)"
          />
        </div>
      </div>
    </Dialogo>
  );
}

function FormDono({ loja, aoFechar, aoSalvar }) {
  const [f, setF] = useState({ nome: '', email: '', senha: '' });
  const [erros, setErros] = useState({});
  const [erroGeral, setErroGeral] = useState('');
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    setF({ nome: '', email: '', senha: '' });
    setErros({});
    setErroGeral('');
    setSalvando(false);
  }, [loja]);

  async function salvar() {
    setSalvando(true);
    try {
      await api.plataforma.lojas.criarDono(loja.id, { nome: f.nome.trim(), email: f.email.trim(), senha: f.senha });
      aoSalvar(`Dono de ${loja.nome} criado. Ele entra na retaguarda com este e-mail e senha.`);
    } catch (err) {
      const porCampo = errosPorCampo(err);
      setErros(porCampo);
      if (!Object.keys(porCampo).length) setErroGeral(err.message);
      setSalvando(false);
    }
  }

  const campo = (nome, rotulo, tipo = 'text') => (
    <Campo rotulo={rotulo} erro={erros[nome]}>
      {(id, d) => (
        <input
          id={id}
          type={tipo}
          className="entrada"
          value={f[nome]}
          autoComplete={tipo === 'password' ? 'new-password' : 'off'}
          aria-invalid={Boolean(erros[nome]) || undefined}
          aria-describedby={d}
          onChange={(e) => setF((x) => ({ ...x, [nome]: e.target.value }))}
        />
      )}
    </Campo>
  );

  return (
    <Dialogo
      aberto={Boolean(loja)}
      titulo={`Dono de ${loja?.nome ?? ''}`}
      aoFechar={aoFechar}
      aoEnviar={salvar}
      rodape={
        <>
          <button type="button" className="botao" onClick={aoFechar}>
            Cancelar
          </button>
          <button type="submit" className="botao botao--primario" disabled={salvando}>
            {salvando ? 'Criando…' : 'Criar dono'}
          </button>
        </>
      }
    >
      {erroGeral && <div className="alerta">{erroGeral}</div>}
      {campo('nome', 'Nome')}
      {campo('email', 'E-mail', 'email')}
      {campo('senha', 'Senha (mínimo 8 caracteres)', 'password')}
    </Dialogo>
  );
}

/**
 * Donos da loja e "Redefinir senha do dono" (celular perdido, senha esquecida): a senha nova vale
 * na hora e o dono sai de todos os aparelhos (retaguarda, PDV e app).
 */
function DonosDaLoja({ loja, aoFechar, avisar }) {
  const [donos, setDonos] = useState(null);
  const [erro, setErro] = useState('');
  const [de, setDe] = useState(null); // dono cuja senha está sendo redefinida
  const [senha, setSenha] = useState('');
  const [erroSenha, setErroSenha] = useState('');
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    setDonos(null);
    setErro('');
    setDe(null);
    if (!loja) return;
    api.plataforma.lojas
      .donos(loja.id)
      .then((r) => setDonos(r.donos))
      .catch((err) => setErro(err.message));
  }, [loja]);

  async function redefinir() {
    if (senha.length < 8) return setErroSenha('A senha precisa ter pelo menos 8 caracteres');
    setSalvando(true);
    try {
      await api.plataforma.lojas.redefinirSenhaDoDono(loja.id, de.id, senha);
      avisar(`Senha de ${de.nome} redefinida. Ele saiu de todos os aparelhos e entra com a senha nova.`);
      setDe(null);
    } catch (err) {
      setErroSenha(errosPorCampo(err).senha ?? err.message);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialogo
      aberto={Boolean(loja)}
      titulo={de ? `Redefinir senha de ${de.nome}` : `Donos de ${loja?.nome ?? ''}`}
      aoFechar={aoFechar}
      aoEnviar={de ? redefinir : aoFechar}
      rodape={
        de ? (
          <>
            <button type="button" className="botao" onClick={() => setDe(null)}>
              Voltar
            </button>
            <button type="submit" className="botao botao--primario" disabled={salvando}>
              {salvando ? 'Redefinindo…' : 'Redefinir senha'}
            </button>
          </>
        ) : (
          <button type="button" className="botao" onClick={aoFechar}>
            Fechar
          </button>
        )
      }
    >
      {erro && <div className="alerta">{erro}</div>}
      {de ? (
        <>
          <p className="suave">
            {de.email} sai na hora da retaguarda, do PDV e do app, em todos os aparelhos. Passe a senha nova para ele por um canal seguro.
          </p>
          <Campo rotulo="Senha nova (mínimo 8 caracteres)" erro={erroSenha}>
            {(id, d) => (
              <input
                id={id}
                type="password"
                className="entrada"
                value={senha}
                maxLength={72}
                autoComplete="new-password"
                aria-invalid={Boolean(erroSenha) || undefined}
                aria-describedby={d}
                onChange={(e) => {
                  setSenha(e.target.value);
                  setErroSenha('');
                }}
              />
            )}
          </Campo>
        </>
      ) : !donos ? (
        !erro && <p className="suave">Carregando…</p>
      ) : donos.length === 0 ? (
        <p className="suave">Esta loja ainda não tem dono. Use "Criar dono".</p>
      ) : (
        <ul className="lista-simples">
          {donos.map((d) => (
            <li key={d.id} className="acoes" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <span>
                <strong>{d.nome}</strong> <span className="suave">{d.email}</span>
                {!d.ativo && <span className="etiqueta"> Desativado</span>}
              </span>
              <button
                type="button"
                className="botao botao--pequeno"
                onClick={() => {
                  setDe(d);
                  setSenha('');
                  setErroSenha('');
                }}
              >
                Redefinir senha
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialogo>
  );
}
