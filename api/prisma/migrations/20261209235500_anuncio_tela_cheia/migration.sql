-- Anúncio em tela cheia depois do pedido: segundos até o X ficar clicável
-- (configurável pelo ADMIN, padrão 3, de 1 a 15). Só aditiva.
ALTER TABLE "ConfiguracaoPlataforma" ADD COLUMN "anuncioTelaCheiaSegundos" INTEGER NOT NULL DEFAULT 3;
ALTER TABLE "ConfiguracaoPlataforma" ADD CONSTRAINT "ConfiguracaoPlataforma_anuncio_tela_cheia_check"
  CHECK ("anuncioTelaCheiaSegundos" BETWEEN 1 AND 15);
