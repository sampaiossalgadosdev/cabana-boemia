import { linhasDaPizza } from '@restaurante/shared/pizza';

/**
 * Embaixo do item: os adicionais ("+ 2x Bacon extra", por unidade do item) e, na pizza, os
 * sabores e a borda ("- 1/2 06 · Calabresa", "- Borda: Catupiry"). Na comanda do salão, no
 * resumo do novo pedido, no detalhe do pedido do painel e na tela de receber.
 * `dentroDeBotao`: só `<span>` (uma lista não pode ficar dentro de um botão).
 */
export function ListaAdicionais({ adicionais, pizza = null, dentroDeBotao = false }) {
  const daPizza = pizza ? linhasDaPizza(pizza) : [];
  if (!adicionais?.length && !daPizza.length) return null;
  if (dentroDeBotao) {
    return (
      <>
        {daPizza.length > 0 && (
          <span className="item__adicionais item__pizza">
            {daPizza.map((t) => (
              <span key={t} className="item__adicional">
                - {t}
              </span>
            ))}
          </span>
        )}
        {adicionais?.length > 0 && (
          <span className="item__adicionais">
            {adicionais.map((a) => (
              <span key={a.adicionalId} className="item__adicional">
                + {a.quantidade}x {a.nome}
              </span>
            ))}
          </span>
        )}
      </>
    );
  }
  return (
    <>
      {daPizza.length > 0 && (
        <ul className="item__adicionais item__pizza" aria-label="Sabores e borda">
          {daPizza.map((t) => (
            <li key={t}>- {t}</li>
          ))}
        </ul>
      )}
      {adicionais?.length > 0 && (
        <ul className="item__adicionais" aria-label="Adicionais">
          {adicionais.map((a) => (
            <li key={a.adicionalId}>
              + {a.quantidade}x {a.nome}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
