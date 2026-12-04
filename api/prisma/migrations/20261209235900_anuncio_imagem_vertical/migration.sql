-- Anúncio: imagem vertical opcional (9:16) para a tela cheia depois do pedido.
-- Mesma tabela e mesma validação da imagem do carrossel. Só aditiva.
ALTER TABLE "Anuncio" ADD COLUMN "imagemVerticalId" INTEGER;
CREATE INDEX "Anuncio_imagemVerticalId_idx" ON "Anuncio"("imagemVerticalId");
ALTER TABLE "Anuncio" ADD CONSTRAINT "Anuncio_imagemVerticalId_fkey"
  FOREIGN KEY ("imagemVerticalId") REFERENCES "ImagemAnuncio"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
