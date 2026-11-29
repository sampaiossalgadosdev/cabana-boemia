/**
 * Adicionais embaixo do item ("+ 2x Bacon extra"), por unidade do item: na
 * comanda do salão, no resumo do novo pedido e no detalhe do pedido do painel.
 * `dentroDeBotao`: só `<span>` (uma lista não pode ficar dentro de um botão).
 */
export function ListaAdicionais({ adicionais, dentroDeBotao = false }) {
  if (!adicionais?.length) return null;
  if (dentroDeBotao) {
    return (
      <span className="item__adicionais">
        {adicionais.map((a) => (
          <span key={a.adicionalId} className="item__adicional">
            + {a.quantidade}x {a.nome}
          </span>
        ))}
      </span>
    );
  }
  return (
    <ul className="item__adicionais" aria-label="Adicionais">
      {adicionais.map((a) => (
        <li key={a.adicionalId}>
          + {a.quantidade}x {a.nome}
        </li>
      ))}
    </ul>
  );
}
