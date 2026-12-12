import { createContext, useContext, useEffect, useState } from 'react';
import { temaDaLoja } from '../lib/tema.js';
import logoTaaki from '../../../../../shared/assets/brand/png/taaki-logo-circulo-640.png';

/** Loja em que o PDV trabalha (identidade vinda do main, com a logo em data:). */
export const LojaContexto = createContext(null);
export const useLoja = () => useContext(LojaContexto);

/**
 * Logo da loja; sem logo (ou se a imagem falhar), o nome em texto. Sem loja
 * (login, ADMIN escolhendo): a logo redonda do Taaki Delivery.
 */
export function Logo({ className = '' }) {
  const loja = useLoja();
  const tema = temaDaLoja(loja);
  const src = tema.logo ?? (loja ? null : logoTaaki);
  const [falhou, setFalhou] = useState(false);
  useEffect(() => setFalhou(false), [src]);
  if (!src || falhou) return <span className={`logo logo--texto ${className}`}>{tema.nome}</span>;
  return <img className={`logo ${className}`} src={src} alt={tema.nome} onError={() => setFalhou(true)} />;
}
