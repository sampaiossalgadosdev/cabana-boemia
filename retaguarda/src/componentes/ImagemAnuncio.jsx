import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { idDaImagemDeAnuncio } from '../lib/anuncios.js';

/**
 * Imagem de anúncio na retaguarda: pela rota do ADMIN (a pública só serve a de anúncio no ar, e a
 * prévia mostra também a agendada, a encerrada e a recém-enviada).
 */
export function ImagemAnuncio({ url, ...props }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    const id = idDaImagemDeAnuncio(url);
    if (!id) {
      setSrc(url ?? null);
      return undefined;
    }
    let vivo = true;
    setSrc(null);
    api.plataforma.anuncios
      .imagem(id)
      .then((r) => vivo && setSrc(`data:${r.mime};base64,${r.base64}`))
      .catch(() => vivo && setSrc(null));
    return () => {
      vivo = false;
    };
  }, [url]);
  return src ? <img src={src} {...props} /> : null;
}
