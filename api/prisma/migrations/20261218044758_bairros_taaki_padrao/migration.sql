-- Tabela do Taaki com taxa padrão da cidade + exceções, e locais das lojas só para a loja que criou.
-- Só aditiva nos dados: nenhum bairro, área ou linha da tabela muda; todos os bairros que existem
-- continuam sendo da cidade (lojaId nulo).

-- Local criado por uma loja ("Outro local"): só ela vê.
ALTER TABLE "Bairro" ADD COLUMN "lojaId" INTEGER;
ALTER TABLE "Bairro" ADD CONSTRAINT "Bairro_lojaId_fkey" FOREIGN KEY ("lojaId") REFERENCES "Loja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- O nome deixa de ser único na tabela inteira: único entre os da cidade e, à parte, entre os locais
-- de cada loja (duas lojas podem ter cada uma o seu "Sítio São José").
DROP INDEX "Bairro_nome_key";
CREATE UNIQUE INDEX "Bairro_nome_cidade_key" ON "Bairro"("nome") WHERE "lojaId" IS NULL;
CREATE UNIQUE INDEX "Bairro_loja_nome_key" ON "Bairro"("lojaId", "nome") WHERE "lojaId" IS NOT NULL;

-- Taxa padrão da tabela do Taaki (todo bairro da cidade sem exceção).
ALTER TABLE "ConfiguracaoPlataforma" ADD COLUMN "taxaTaakiPadraoCentavos" INTEGER;
ALTER TABLE "ConfiguracaoPlataforma" ADD CONSTRAINT "ConfiguracaoPlataforma_taxa_taaki_padrao_check"
  CHECK ("taxaTaakiPadraoCentavos" IS NULL OR ("taxaTaakiPadraoCentavos" >= 0 AND "taxaTaakiPadraoCentavos" <= 100000));
