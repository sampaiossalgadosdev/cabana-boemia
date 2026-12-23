import { useCallback, useEffect, useState } from 'react';

/** Telas de uma loja (caminho sob /admin). A primeira é a inicial. */
export const TELAS_LOJA = [
  { caminho: 'cardapio-do-dia', titulo: 'Cardápio do dia' },
  { caminho: 'relatorio', titulo: 'Relatório do dia' },
  { caminho: 'produtos', titulo: 'Produtos' },
  { caminho: 'lote', titulo: 'Alterar em lote' },
  { caminho: 'categorias', titulo: 'Categorias' },
  { caminho: 'pizza', titulo: 'Tamanhos de pizza' },
  { caminho: 'adicionais', titulo: 'Adicionais' },
  { caminho: 'ilhas', titulo: 'Ilhas de impressão' },
  { caminho: 'estoque', titulo: 'Estoque' },
  { caminho: 'turnos', titulo: 'Turnos e horários' },
  { caminho: 'bairros', titulo: 'Frete por bairro/cidade' },
  { caminho: 'equipe', titulo: 'Equipe' },
  { caminho: 'perfil', titulo: 'Perfil da loja' },
  { caminho: 'pagamento-online', titulo: 'Pagamento online' },
  { caminho: 'fechamento', titulo: 'Fechamento' },
  { caminho: 'configuracoes', titulo: 'Configurações' },
  { caminho: 'conta', titulo: 'Minha conta' },
];

/** Telas da plataforma (só ADMIN, sem loja escolhida). */
export const TELAS_PLATAFORMA = [
  { caminho: 'lojas', titulo: 'Lojas' },
  { caminho: 'bairros-cidade', titulo: 'Bairros e cidades' },
  { caminho: 'entregadores', titulo: 'Entregadores' },
  { caminho: 'entregas', titulo: 'Entregas' },
  { caminho: 'pagamento-entregadores', titulo: 'Pagamento dos entregadores' },
  { caminho: 'anuncios', titulo: 'Anúncios' },
  { caminho: 'agora', titulo: 'Agora' },
  { caminho: 'clientes', titulo: 'Clientes' },
  { caminho: 'exclusoes', titulo: 'Exclusão de contas' },
  { caminho: 'alertas', titulo: 'Alertas' },
  { caminho: 'pagamentos', titulo: 'Pagamentos online' },
  { caminho: 'financeiro', titulo: 'Financeiro' },
  { caminho: 'cupons', titulo: 'Cupons' },
  { caminho: 'cupom-lancamento', titulo: 'Cupom de lançamento' },
  { caminho: 'atualizacao-app', titulo: 'Atualizações do app' },
  { caminho: 'config-plataforma', titulo: 'Configurações da plataforma' },
  { caminho: 'conta', titulo: 'Minha conta' },
];

/** Todas (para reconhecer o caminho). */
export const TELAS = [...TELAS_LOJA, ...TELAS_PLATAFORMA].filter((t, i, todas) => todas.findIndex((o) => o.caminho === t.caminho) === i);

/**
 * Telas do menu: DONO = as da loja; ADMIN sem loja = as da plataforma; ADMIN
 * numa loja = as da loja (volta à plataforma pelo seletor).
 */
export function telasDoMenu(papel, lojaAberta) {
  if (papel === 'ADMIN' && !lojaAberta) return TELAS_PLATAFORMA;
  return TELAS_LOJA;
}

/** A tela pedida, se está no menu; senão a primeira do menu. */
export function telaPermitida(tela, menu) {
  return menu.some((t) => t.caminho === tela) ? tela : menu[0].caminho;
}

const BASE = import.meta.env.BASE_URL ?? '/admin/'; // "/admin/"

/** "/admin/produtos" → "produtos"; desconhecido → a primeira tela. */
export function telaDoCaminho(pathname) {
  const resto = pathname.startsWith(BASE) ? pathname.slice(BASE.length) : pathname.replace(/^\//, '');
  const caminho = resto.split('/')[0];
  return TELAS.some((t) => t.caminho === caminho) ? caminho : TELAS[0].caminho;
}

/** Roteador mínimo com a History API (sem biblioteca). */
export function useRota() {
  const [tela, setTela] = useState(() => telaDoCaminho(window.location.pathname));
  useEffect(() => {
    const aoVoltar = () => setTela(telaDoCaminho(window.location.pathname));
    window.addEventListener('popstate', aoVoltar);
    return () => window.removeEventListener('popstate', aoVoltar);
  }, []);
  const ir = useCallback((caminho) => {
    if (`${BASE}${caminho}` !== window.location.pathname) window.history.pushState(null, '', `${BASE}${caminho}`);
    setTela(caminho);
    window.scrollTo(0, 0);
  }, []);
  return [tela, ir];
}
