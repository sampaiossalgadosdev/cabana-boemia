import { useEffect, useRef, useState } from 'react';
import { alternarEscolha, gruposPendentes, somaDasEscolhas, textoDaRegra } from '@restaurante/shared/escolhas';
import { formatarPreco } from '../lib/formatar.js';
import { escolhasDaLinha } from '../lib/lancamento.js';

/**
 * Produto com outras escolhas (ex.: "Açúcar": Com / Sem / Adoçante + R$ 0,50), com ou sem a escolha
 * que define o preço (Copo/Jarra): cada grupo com a regra ("Escolha 1", "Escolha até 2"); máximo 1 =
 * troca a marcada. "Lançar" (ou Enter) só com o mínimo de cada grupo; Esc fecha sem lançar.
 * `aoConfirmar({ opcao: { opcaoId, nome } | null, escolhas: [{ opcaoId, grupo, nome, precoCentavos }] })`.
 */
export function DialogoEscolhas({ produto, aoConfirmar, aoFechar }) {
  const dialogo = useRef(null);
  const opcoes = produto.opcoes?.itens ?? [];
  const grupos = produto.escolhas ?? [];
  const [opcaoId, setOpcaoId] = useState(null);
  const [marcadas, setMarcadas] = useState([]);
  useEffect(() => {
    dialogo.current?.showModal();
    dialogo.current?.querySelector('[data-foco]')?.focus();
  }, []);

  const opcao = opcoes.find((o) => o.id === opcaoId) ?? null;
  const pendentes = gruposPendentes(grupos, marcadas);
  const falta = opcoes.length && !opcao ? produto.opcoes.titulo : pendentes[0]?.titulo ?? null;
  const escolhas = escolhasDaLinha(grupos, marcadas);
  const preco = (opcao ? opcao.precoCentavos : produto.precoCentavos) + somaDasEscolhas(escolhas);

  const confirmar = () => {
    if (falta) return;
    aoConfirmar({ opcao: opcao ? { opcaoId: opcao.id, nome: opcao.nome } : null, escolhas });
    dialogo.current?.close();
  };

  return (
    <dialog
      ref={dialogo}
      className="painel"
      aria-labelledby="titulo-escolhas"
      onClose={(e) => e.target === e.currentTarget && aoFechar()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') {
          e.preventDefault();
          confirmar();
        }
      }}
    >
      <div className="painel__corpo escolhas-produto">
        <h2 id="titulo-escolhas">{produto.nome}</h2>
        {opcoes.length > 0 && (
          <fieldset className="grupo-escolha">
            <legend>
              {produto.opcoes.titulo} <span className="grupo-escolha__regra">Escolha 1</span>
            </legend>
            <div className="opcoes-produto">
              {opcoes.map((o, i) => (
                <button
                  key={o.id}
                  type="button"
                  className={`opcao-produto${o.id === opcaoId ? ' opcao-produto--marcada' : ''}`}
                  aria-pressed={o.id === opcaoId}
                  onClick={() => setOpcaoId(o.id)}
                  {...(i === 0 && { 'data-foco': true })}
                >
                  <span className="opcao-produto__nome">{o.nome}</span>
                  <span />
                  <span className="opcao-produto__preco">{formatarPreco(o.precoCentavos)}</span>
                </button>
              ))}
            </div>
          </fieldset>
        )}
        {grupos.map((g, gi) => {
          const noGrupo = g.itens.filter((o) => marcadas.includes(o.id)).length;
          return (
            <fieldset key={g.id} className="grupo-escolha">
              <legend>
                {g.titulo} <span className="grupo-escolha__regra">{textoDaRegra(g)}</span>
              </legend>
              <div className="opcoes-produto">
                {g.itens.map((o, i) => {
                  const marcada = marcadas.includes(o.id);
                  const cheio = g.maximo > 1 && noGrupo >= g.maximo && !marcada;
                  return (
                    <button
                      key={o.id}
                      type="button"
                      className={`opcao-produto${marcada ? ' opcao-produto--marcada' : ''}`}
                      aria-pressed={marcada}
                      disabled={cheio}
                      onClick={() => setMarcadas((m) => alternarEscolha(m, g, o.id))}
                      {...(!opcoes.length && gi === 0 && i === 0 && { 'data-foco': true })}
                    >
                      <span className="opcao-produto__nome">{o.nome}</span>
                      <span />
                      <span className="opcao-produto__preco">{o.precoCentavos > 0 ? `+ ${formatarPreco(o.precoCentavos)}` : ''}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          );
        })}
        <div className="painel__acoes">
          <button type="button" className="botao botao--contorno" onClick={() => dialogo.current?.close()}>
            Voltar
          </button>
          <button type="button" className="botao botao--primario" disabled={Boolean(falta)} onClick={confirmar}>
            {falta ? `Escolha ${falta.toLowerCase()}` : `Lançar · ${formatarPreco(preco)}`}
          </button>
        </div>
      </div>
    </dialog>
  );
}
