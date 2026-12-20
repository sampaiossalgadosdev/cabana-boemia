-- Salão: categoria cujos itens vão para a cozinha sem papel (ex.: cerveja). Só aditiva.
ALTER TABLE "Categoria" ADD COLUMN "imprimirNoSalao" BOOLEAN NOT NULL DEFAULT true;
