-- Anúncios: o WhatsApp do anunciante (só dígitos com o 55: DDD + 8 ou 9 dígitos).
-- O app abre https://wa.me/<número> com a mensagem pronta. Só aditiva: os
-- anúncios existentes continuam como estão (LOJA ou LINK).
ALTER TABLE "Anuncio" ADD COLUMN "destinoWhatsapp" VARCHAR(13);

ALTER TABLE "Anuncio" ADD CONSTRAINT "Anuncio_whatsapp"
  CHECK ("destinoWhatsapp" IS NULL OR "destinoWhatsapp" ~ '^55[0-9]{10,11}$');

-- Um destino por anúncio: cada valor do enum com o seu campo, os outros vazios.
ALTER TABLE "Anuncio" DROP CONSTRAINT "Anuncio_destino";
ALTER TABLE "Anuncio" ADD CONSTRAINT "Anuncio_destino" CHECK (
  ("destino" = 'LOJA' AND "destinoLojaId" IS NOT NULL AND "destinoUrl" IS NULL AND "destinoWhatsapp" IS NULL)
  OR ("destino" = 'LINK' AND "destinoUrl" ~ '^https://' AND "destinoLojaId" IS NULL AND "destinoWhatsapp" IS NULL)
  OR ("destino" = 'WHATSAPP' AND "destinoWhatsapp" IS NOT NULL AND "destinoLojaId" IS NULL AND "destinoUrl" IS NULL)
  OR ("destino" = 'NENHUM' AND "destinoLojaId" IS NULL AND "destinoUrl" IS NULL AND "destinoWhatsapp" IS NULL)
);
