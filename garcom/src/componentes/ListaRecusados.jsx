import { useState } from 'react';
import { linhasDaPizza } from '@restaurante/shared/pizza';
import { ABRIR } from '../lib/fila.js';

/** "2× Pizza Grande (8 fatias): 1/2 06 · Calabresa, 1/2 17 · Portuguesa (motivo)". */
const nomeDoItem = (i) => (i.pizza ? `${i.nome}: ${linhasDaPizza(i.pizza).join(', ')}` : i.nome);

const descricao = (e) =>
  e.tipo === ABRIR
    ? `Abrir comanda de ${e.dados.nomeCliente}`
    : (e.dados.itens ?? []).map((i) => `${i.quantidade}× ${nomeDoItem(i)}${i.motivo ? ` (${i.motivo})` : ''}`).join(', ');

/** Envios recusados pela API: o motivo, "Tentar de novo" (outro envio) ou "Descartar". */
export function ListaRecusados({ entradas, acoes }) {
  const [ocupado, setOcupado] = useState(null);
  if (!entradas.length) return null;
  async function fazer(id, fn) {
    setOcupado(id);
    try {
      await fn(id);
    } finally {
      setOcupado(null);
    }
  }
  return (
    <section className="recusados" aria-label="Envios recusados">
      {entradas.map((e) => (
        <div key={e.id} className="recusado">
          <p className="recusado__titulo">
            <span className="selo selo--recusado">Recusado</span> {descricao(e)}
          </p>
          <p className="recusado__motivo">{e.motivo}</p>
          <div className="recusado__botoes">
            <button type="button" className="botao" disabled={ocupado === e.id} onClick={() => fazer(e.id, acoes.tentarDeNovo)}>
              Tentar de novo
            </button>
            <button
              type="button"
              className="botao botao--perigo"
              disabled={ocupado === e.id}
              onClick={() => window.confirm('Descartar este envio? Ele não vai para a comanda.') && fazer(e.id, acoes.descartar)}
            >
              Descartar
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
