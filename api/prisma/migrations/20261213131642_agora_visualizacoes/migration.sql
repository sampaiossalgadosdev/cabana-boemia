-- Visualizações do Agora: só o total por foto (o app conta uma vez por aparelho e não manda quem viu).
-- Só aditiva: as fotos que já estão no ar começam em 0.
ALTER TABLE "Agora" ADD COLUMN "visualizacoes" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Agora" ADD CONSTRAINT "Agora_visualizacoes_check" CHECK ("visualizacoes" >= 0);
