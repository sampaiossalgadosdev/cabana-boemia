import { resumoDosAdicionais } from '@restaurante/shared/adicionais';
import { LinhasPizza } from './LinhasPizza.jsx';
import { chaveDaLinha, formatarDinheiro, mudarQuantidade, remover, valorDaLinhaDaSacola } from '../lib/sacola.js';

/**
 * Itens da sacola (escolhidos e ainda não enviados) com − e +; `comRemover` mostra também "Remover"
 * (revisão pelo catálogo). Usada na tela da comanda e na revisão do catálogo. Linha com produto
 * bloqueado por insumo do dia (`bloqueios`, de bloqueiosDaSacola) ganha o aviso e o "Remover".
 */
export function ListaSacola({ sacola, aoMudar, comRemover = false, bloqueios = new Map() }) {
  return (
    <ul className="itens">
      {sacola.map((l) => {
        const bloqueio = bloqueios.get(chaveDaLinha(l));
        return (
        <li key={chaveDaLinha(l)} className={`item item--sacola${bloqueio ? ' item--bloqueado' : ''}`}>
          <span className="item__nome">
            {l.nome}
            <LinhasPizza pizza={l.pizza} />
            {l.adicionais?.length > 0 && <small className="item__extra">+ {resumoDosAdicionais(l.adicionais)}</small>}
            {l.observacao && <small className="item__extra">OBS: {l.observacao}</small>}
            <small className="item__extra">{formatarDinheiro(valorDaLinhaDaSacola(l))}</small>
            {bloqueio && <small className="item__bloqueio">{bloqueio}</small>}
            {(comRemover || bloqueio) && (
              <button type="button" className="link-remover" onClick={() => aoMudar(remover(sacola, chaveDaLinha(l)))}>
                Remover
              </button>
            )}
          </span>
          <span className="contador">
            <button type="button" className="contador__botao" aria-label={`Menos ${l.nome}`} onClick={() => aoMudar(mudarQuantidade(sacola, chaveDaLinha(l), -1))}>
              −
            </button>
            <span className="contador__valor">{l.quantidade}</span>
            <button type="button" className="contador__botao" aria-label={`Mais ${l.nome}`} onClick={() => aoMudar(mudarQuantidade(sacola, chaveDaLinha(l), 1))}>
              +
            </button>
          </span>
        </li>
        );
      })}
    </ul>
  );
}
