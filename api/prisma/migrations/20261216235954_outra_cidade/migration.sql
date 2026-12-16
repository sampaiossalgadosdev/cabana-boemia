-- Outra cidade (Lote B, só aditiva): a entrada provisória de outra cidade na lista de bairros, o frete
-- grátis da loja em outra cidade (padrão: não vale), o desconto no frete (configuração, o valor no
-- pedido e os usos por telefone) e o crédito da loja no livro-razão. Nenhum dado existente muda.

ALTER TABLE "Bairro" ADD COLUMN "outraCidade" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Loja" ADD COLUMN "freteGratisOutraCidade" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "ConfiguracaoPlataforma" ADD COLUMN "descontoFreteAtivo" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "descontoFreteCentavos" INTEGER NOT NULL DEFAULT 500,
ADD COLUMN "descontoFreteCompras" INTEGER NOT NULL DEFAULT 2;
ALTER TABLE "ConfiguracaoPlataforma" ADD CONSTRAINT "ConfiguracaoPlataforma_desconto_frete_check"
  CHECK ("descontoFreteCentavos" BETWEEN 1 AND 10000 AND "descontoFreteCompras" BETWEEN 1 AND 20);

-- Desconto no frete gravado no pedido: o valor, qual compra do telefone e de quantas (os três juntos).
ALTER TABLE "Pedido" ADD COLUMN "descontoFreteCentavos" INTEGER,
ADD COLUMN "descontoFreteCompra" INTEGER,
ADD COLUMN "descontoFreteCompras" INTEGER;
ALTER TABLE "Pedido" ADD CONSTRAINT "Pedido_desconto_frete_check"
  CHECK (("descontoFreteCentavos" IS NULL AND "descontoFreteCompra" IS NULL AND "descontoFreteCompras" IS NULL)
      OR ("descontoFreteCentavos" IS NOT NULL AND "descontoFreteCompra" IS NOT NULL AND "descontoFreteCompras" IS NOT NULL
          AND "descontoFreteCentavos" > 0 AND "descontoFreteCompra" BETWEEN 1 AND "descontoFreteCompras"));

-- Usos do desconto (contagem pelo HMAC do telefone; cancelar apaga a linha).
CREATE TABLE "UsoDescontoFrete" (
    "id" SERIAL NOT NULL,
    "telefoneHash" VARCHAR(64) NOT NULL,
    "pedidoId" INTEGER NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UsoDescontoFrete_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "UsoDescontoFrete_pedidoId_key" ON "UsoDescontoFrete"("pedidoId");
CREATE INDEX "UsoDescontoFrete_telefoneHash_idx" ON "UsoDescontoFrete"("telefoneHash");
ALTER TABLE "UsoDescontoFrete" ADD CONSTRAINT "UsoDescontoFrete_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "Pedido"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UsoDescontoFrete" ADD CONSTRAINT "UsoDescontoFrete_hash_check" CHECK ("telefoneHash" ~ '^[0-9a-f]{64}$');

-- O crédito do desconto no frete também é um lançamento automático único por pedido.
DROP INDEX "LancamentoLoja_pedido_tipo_automatico_key";
CREATE UNIQUE INDEX "LancamentoLoja_pedido_tipo_automatico_key" ON "LancamentoLoja"("pedidoId", "tipo")
  WHERE "tipo" IN ('TAXA_ENTREGA_DINHEIRO', 'TAXA_ENTREGA_COMPLEMENTO', 'CREDITO_CAMPANHA', 'CREDITO_TAXA_ENTREGA_LOJA', 'CREDITO_DESCONTO_FRETE');
