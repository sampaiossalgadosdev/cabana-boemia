import { useEffect, useRef } from 'react';
import { formatarPreco } from '../lib/formatar.js';

/**
 * Escolha obrigatória do produto (ex.: "Suco de Abacaxi · Tamanho": Copo R$ 10,00 / Jarra
 * R$ 20,00). Um botão por opção (o primeiro já focado; as teclas 1 a 9 escolhem direto); Esc fecha
 * sem lançar. `aoEscolher({ opcaoId, nome })`.
 */
export function DialogoOpcao({ produto, aoEscolher, aoFechar }) {
  const dialogo = useRef(null);
  const opcoes = produto.opcoes?.itens ?? [];
  useEffect(() => {
    dialogo.current?.showModal();
    dialogo.current?.querySelector('[data-foco]')?.focus();
  }, []);

  const escolher = (o) => {
    aoEscolher({ opcaoId: o.id, nome: o.nome });
    dialogo.current?.close();
  };

  return (
    <dialog
      ref={dialogo}
      className="painel"
      aria-labelledby="titulo-opcao"
      onClose={(e) => e.target === e.currentTarget && aoFechar()}
      onKeyDown={(e) => {
        const n = Number(e.key);
        if (Number.isInteger(n) && n >= 1 && n <= opcoes.length) {
          e.preventDefault();
          escolher(opcoes[n - 1]);
        }
      }}
    >
      <div className="painel__corpo">
        <h2 id="titulo-opcao">
          {produto.nome} · {produto.opcoes.titulo}
        </h2>
        <p className="texto-suave">Escolha uma opção (teclas 1 a {Math.min(9, opcoes.length)}).</p>
        <div className="opcoes-produto" role="group" aria-label={produto.opcoes.titulo}>
          {opcoes.map((o, i) => (
            <button key={o.id} type="button" className="opcao-produto" onClick={() => escolher(o)} {...(i === 0 && { 'data-foco': true })}>
              <span className="opcao-produto__tecla" aria-hidden="true">
                {i + 1}
              </span>
              <span className="opcao-produto__nome">{o.nome}</span>
              <span className="opcao-produto__preco">{formatarPreco(o.precoCentavos)}</span>
            </button>
          ))}
        </div>
        <div className="painel__acoes">
          <button type="button" className="botao botao--contorno" onClick={() => dialogo.current?.close()}>
            Voltar
          </button>
        </div>
      </div>
    </dialog>
  );
}
