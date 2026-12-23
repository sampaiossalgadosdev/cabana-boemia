import { linhasDaPizza } from '@restaurante/shared/pizza';

/** Embaixo do item: os sabores ("1/2 06 · Calabresa") e a borda ("Borda: Catupiry"), como no PDV. */
export function LinhasPizza({ pizza }) {
  if (!pizza) return null;
  return linhasDaPizza(pizza).map((linha) => (
    <small key={linha} className="item__extra item__pizza">
      {linha}
    </small>
  ));
}
