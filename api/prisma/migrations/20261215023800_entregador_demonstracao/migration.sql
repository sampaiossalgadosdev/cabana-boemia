-- Entregador de demonstração (revisores das lojas de apps): só chamados de loja escondida,
-- fora da contagem de disponíveis e sem o alarme de pedido real. Só aditiva.
ALTER TABLE "Entregador" ADD COLUMN "demonstracao" BOOLEAN NOT NULL DEFAULT false;
