-- Anúncios: destino WhatsApp do anunciante e "só imagem" (sem toque).
-- Só os valores do enum: precisam de commit antes de serem usados no CHECK
-- (a migration seguinte).
ALTER TYPE "DestinoAnuncio" ADD VALUE 'WHATSAPP';
ALTER TYPE "DestinoAnuncio" ADD VALUE 'NENHUM';
