import { Image } from 'expo-image';
import { LOGO_TAAKI } from '../tema/tema.js';

/**
 * Logo redonda do Taaki Delivery (disco azul com o anel; fora do círculo é transparente).
 * Só nas telas da plataforma (vitrine, login, aceite, nome, Sobre); dentro de uma loja
 * vale a logo dela.
 */
export function MarcaTaaki({ tamanho = 64, estilo }) {
  return (
    <Image
      source={LOGO_TAAKI}
      style={[{ width: tamanho, height: tamanho, borderRadius: tamanho / 2 }, estilo]}
      contentFit="cover"
      accessibilityLabel="Taaki Delivery"
    />
  );
}
