import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useCliente } from './Cliente.js';
import { useCarrinho } from './Carrinho.js';
import * as api from '../lib/api.js';
import { disponiveis } from '../logica/cupons.js';

const CuponsContexto = createContext(null);

/**
 * Carteira de cupons do cliente (aba "Cupons") e o cupom escolhido para a sacola atual. Logado: lê a
 * carteira ao entrar; sair esquece tudo. A escolha some quando a sacola esvazia (pedido enviado,
 * "Limpar") ou quando o cupom deixa de estar disponível na carteira.
 */
export function CuponsProvider({ children }) {
  const { status, chamar } = useCliente();
  const { itens, carregado } = useCarrinho();
  const [carteira, setCarteira] = useState(null);
  const [escolhidoId, setEscolhidoId] = useState(null);
  const [erro, setErro] = useState(false);
  const pedido = useRef(0);

  const carregar = useCallback(async () => {
    if (status !== 'logado') return;
    const meu = ++pedido.current;
    try {
      const r = await chamar((token) => api.listarCupons(token));
      if (meu === pedido.current) {
        setCarteira(r.cupons);
        setErro(false);
      }
    } catch (e) {
      if (meu === pedido.current && e?.status !== 401) setErro(true);
    }
  }, [status, chamar]);

  useEffect(() => {
    if (status === 'logado') carregar();
    else {
      setCarteira(null);
      setEscolhidoId(null);
    }
  }, [status, carregar]);

  // Sacola vazia: a escolha não vale mais.
  useEffect(() => {
    if (carregado && itens.length === 0) setEscolhidoId(null);
  }, [carregado, itens.length]);

  // O cupom escolhido saiu da carteira ou não está mais disponível: some a escolha.
  useEffect(() => {
    if (escolhidoId != null && carteira && !disponiveis(carteira).some((c) => c.id === escolhidoId)) setEscolhidoId(null);
  }, [carteira, escolhidoId]);

  /** Resgata pelo código; o cupom entra no topo da carteira. Erro = lança (a tela mostra). */
  const resgatar = useCallback(
    async (codigo) => {
      const r = await chamar((token) => api.resgatarCupom(token, codigo));
      setCarteira((atual) => [r.cupom, ...(atual ?? []).filter((c) => c.id !== r.cupom.id)]);
      return r.cupom;
    },
    [chamar],
  );

  const valor = useMemo(
    () => ({
      carteira,
      erro,
      carregar,
      resgatar,
      escolhidoId,
      escolher: setEscolhidoId,
      limparEscolha: () => setEscolhidoId(null),
    }),
    [carteira, erro, carregar, resgatar, escolhidoId],
  );
  return <CuponsContexto.Provider value={valor}>{children}</CuponsContexto.Provider>;
}

export function useCupons() {
  const v = useContext(CuponsContexto);
  if (!v) throw new Error('useCupons fora do CuponsProvider');
  return v;
}
