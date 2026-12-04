-- Métricas dos anúncios: só contagens somadas por anúncio, dia (Brasília) e
-- local, sem nada que identifique a pessoa (nem conta, nem IP, nem aparelho).
-- Só aditiva.
CREATE TYPE "LocalAnuncio" AS ENUM ('CARROSSEL', 'TELA_CHEIA');

CREATE TABLE "MetricaAnuncio" (
    "anuncioId" INTEGER NOT NULL,
    "dia" DATE NOT NULL,
    "local" "LocalAnuncio" NOT NULL,
    "exibicoes" INTEGER NOT NULL DEFAULT 0,
    "cliques" INTEGER NOT NULL DEFAULT 0,
    "atualizadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MetricaAnuncio_pkey" PRIMARY KEY ("anuncioId", "dia", "local")
);

CREATE INDEX "MetricaAnuncio_dia_idx" ON "MetricaAnuncio"("dia");

ALTER TABLE "MetricaAnuncio" ADD CONSTRAINT "MetricaAnuncio_anuncioId_fkey"
  FOREIGN KEY ("anuncioId") REFERENCES "Anuncio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "MetricaAnuncio" ADD CONSTRAINT "MetricaAnuncio_contagens_check"
  CHECK ("exibicoes" >= 0 AND "cliques" >= 0);
