-- Loja escondida da vitrine (a loja de demonstração para os revisores da Apple e do Google):
-- não aparece em GET /publico/lojas; o resto funciona como numa loja comum. Só aditiva.
ALTER TABLE "Loja" ADD COLUMN "oculta" BOOLEAN NOT NULL DEFAULT false;
