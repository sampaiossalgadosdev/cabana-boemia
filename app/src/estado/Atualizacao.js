/**
 * Controle de atualizações (regras em logica/atualizacao.js; a tela em componentes/
 * AvisoAtualizacao.js). Checa em paralelo com a abertura do app (não segura o splash) e de novo ao
 * voltar do segundo plano, no máximo a cada 30 min. Fica dentro do EntregadorProvider: o
 * entregador no meio de uma entrega vê só a faixa; terminou, fica offline e o app bloqueia.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as api from '../lib/api.js';
import { abrirPaginaNaLoja, identidadeDoAparelho } from '../lib/versao.js';
import {
  checarAtualizacao,
  entregaEmAndamentoDaLista,
  gravarMaisTarde,
  lerMaisTarde,
  precisaChecar,
  telaDaAtualizacao,
} from '../logica/atualizacao.js';
import { useParceiro } from './Parceiro.js';
import { useEntregador } from './Entregador.js';

const Contexto = createContext({ tela: null, config: null, maisTarde: () => {}, atualizarAgora: async () => false });

export function AtualizacaoProvider({ children }) {
  const [identidade] = useState(identidadeDoAparelho);
  const parceiro = useParceiro();
  const { status: statusEntregador, entregador, lista, definirOnline } = useEntregador();
  const [resultado, setResultado] = useState(null); // { config, somenteBloqueio }
  const [maisTarde, setMaisTarde] = useState(undefined); // undefined = ainda lendo do aparelho
  const [opcionalFechado, setOpcionalFechado] = useState(false);
  const ultima = useRef(null);
  const emCurso = useRef(false);

  const checar = useCallback(async () => {
    const { plataforma, build } = identidade;
    if (!plataforma || !build || emCurso.current) return;
    emCurso.current = true;
    ultima.current = Date.now();
    try {
      const r = await checarAtualizacao({ plataforma, buscar: (p) => api.buscarAtualizacao(p) });
      setResultado(r);
      setOpcionalFechado(false);
    } finally {
      emCurso.current = false;
    }
  }, [identidade]);

  // Ao abrir (processo novo) e ao voltar para o app, se a última checagem tem 30 min ou mais.
  useEffect(() => {
    lerMaisTarde().then((m) => setMaisTarde((atual) => (atual === undefined ? m : atual)));
    checar();
    const sub = AppState.addEventListener('change', (estado) => {
      if (estado === 'active' && precisaChecar(ultima.current, Date.now())) checar();
    });
    return () => sub.remove();
  }, [checar]);

  const papel = parceiro.status === 'dentro' ? parceiro.papel : null;
  const ehEntregador = statusEntregador === 'dentro';
  const tela = useMemo(() => {
    if (maisTarde === undefined) return null;
    const t = telaDaAtualizacao({
      config: resultado?.config ?? null,
      somenteBloqueio: resultado?.somenteBloqueio ?? false,
      build: identidade.build,
      maisTarde,
      agora: Date.now(),
      papel: ehEntregador ? 'ENTREGADOR' : papel,
      entregaEmAndamento: ehEntregador ? entregaEmAndamentoDaLista(lista) : false,
    });
    return t === 'OPCIONAL' && opcionalFechado ? null : t;
  }, [resultado, identidade.build, maisTarde, papel, ehEntregador, lista, opcionalFechado]);

  // Entregador: antes de bloquear, sai do online (senão o alarme do chamado toca num app travado).
  const online = Boolean(ehEntregador && entregador?.online);
  useEffect(() => {
    if (tela === 'OBRIGATORIA' && online) definirOnline(false).catch(() => {});
  }, [tela, online, definirOnline]);

  const dispensar = useCallback(() => {
    const m = { em: Date.now(), buildRecente: resultado?.config?.buildRecente ?? null };
    setMaisTarde(m);
    gravarMaisTarde(m);
  }, [resultado]);

  const atualizarAgora = useCallback(async () => {
    const abriu = await abrirPaginaNaLoja(identidade.plataforma, resultado?.config?.linkLoja ?? null);
    // Aviso opcional: sai da frente (volta na próxima checagem se o app não foi atualizado).
    if (abriu) setOpcionalFechado(true);
    return abriu;
  }, [identidade.plataforma, resultado]);

  const valor = useMemo(
    () => ({ tela, config: resultado?.config ?? null, plataforma: identidade.plataforma, maisTarde: dispensar, atualizarAgora }),
    [tela, resultado, identidade.plataforma, dispensar, atualizarAgora],
  );
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export const useAtualizacao = () => useContext(Contexto);
