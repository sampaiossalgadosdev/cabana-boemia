-- Ilhas de impressão (cozinhas) e impressoras da loja (USB ou rede). Só aditiva:
-- os trabalhos de impressão que já existem ficam sem ilha = impressora principal (como antes);
-- cada loja ganha a ilha padrão "Cozinha", sem impressora própria (nada muda na impressão).
-- CreateEnum
CREATE TYPE "TipoImpressora" AS ENUM ('USB', 'REDE');

-- AlterTable
ALTER TABLE "Categoria" ADD COLUMN     "ilhaId" INTEGER;

-- AlterTable
ALTER TABLE "ItemPedido" ADD COLUMN     "ilhaId" INTEGER;

-- AlterTable
ALTER TABLE "Produto" ADD COLUMN     "ilhaId" INTEGER;

-- AlterTable
ALTER TABLE "TrabalhoImpressao" ADD COLUMN     "ilhaId" INTEGER,
ADD COLUMN     "naPrincipal" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "IlhaImpressao" (
    "id" SERIAL NOT NULL,
    "lojaId" INTEGER NOT NULL,
    "nome" VARCHAR(40) NOT NULL,
    "padrao" BOOLEAN NOT NULL DEFAULT false,
    "ativa" BOOLEAN NOT NULL DEFAULT true,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IlhaImpressao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImpressoraLoja" (
    "id" SERIAL NOT NULL,
    "lojaId" INTEGER NOT NULL,
    "ilhaId" INTEGER,
    "tipo" "TipoImpressora" NOT NULL,
    "nomeWindows" VARCHAR(256),
    "ip" VARCHAR(45),
    "porta" INTEGER,
    "largura" INTEGER NOT NULL DEFAULT 48,
    "tabela" VARCHAR(10) NOT NULL DEFAULT 'cp860',
    "guilhotina" BOOLEAN NOT NULL DEFAULT true,
    "qrMapa" BOOLEAN NOT NULL DEFAULT true,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImpressoraLoja_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "IlhaImpressao_lojaId_nome_key" ON "IlhaImpressao"("lojaId", "nome");

-- CreateIndex
CREATE UNIQUE INDEX "ImpressoraLoja_ilhaId_key" ON "ImpressoraLoja"("ilhaId");

-- CreateIndex
CREATE INDEX "ImpressoraLoja_lojaId_idx" ON "ImpressoraLoja"("lojaId");

-- CreateIndex
CREATE INDEX "Categoria_ilhaId_idx" ON "Categoria"("ilhaId");

-- CreateIndex
CREATE INDEX "Produto_ilhaId_idx" ON "Produto"("ilhaId");

-- CreateIndex
CREATE INDEX "TrabalhoImpressao_ilhaId_idx" ON "TrabalhoImpressao"("ilhaId");

-- AddForeignKey
ALTER TABLE "Categoria" ADD CONSTRAINT "Categoria_ilhaId_fkey" FOREIGN KEY ("ilhaId") REFERENCES "IlhaImpressao"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Produto" ADD CONSTRAINT "Produto_ilhaId_fkey" FOREIGN KEY ("ilhaId") REFERENCES "IlhaImpressao"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemPedido" ADD CONSTRAINT "ItemPedido_ilhaId_fkey" FOREIGN KEY ("ilhaId") REFERENCES "IlhaImpressao"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrabalhoImpressao" ADD CONSTRAINT "TrabalhoImpressao_ilhaId_fkey" FOREIGN KEY ("ilhaId") REFERENCES "IlhaImpressao"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IlhaImpressao" ADD CONSTRAINT "IlhaImpressao_lojaId_fkey" FOREIGN KEY ("lojaId") REFERENCES "Loja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImpressoraLoja" ADD CONSTRAINT "ImpressoraLoja_lojaId_fkey" FOREIGN KEY ("lojaId") REFERENCES "Loja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImpressoraLoja" ADD CONSTRAINT "ImpressoraLoja_ilhaId_fkey" FOREIGN KEY ("ilhaId") REFERENCES "IlhaImpressao"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Uma ilha padrão por loja, sempre ativa.
CREATE UNIQUE INDEX "IlhaImpressao_uma_padrao" ON "IlhaImpressao"("lojaId") WHERE "padrao";
ALTER TABLE "IlhaImpressao" ADD CONSTRAINT "IlhaImpressao_padrao_ativa" CHECK (NOT "padrao" OR "ativa");
ALTER TABLE "IlhaImpressao" ADD CONSTRAINT "IlhaImpressao_nome_nao_vazio" CHECK (length(btrim("nome")) > 0);

-- Uma impressora principal por loja (a linha sem ilha).
CREATE UNIQUE INDEX "ImpressoraLoja_uma_principal" ON "ImpressoraLoja"("lojaId") WHERE "ilhaId" IS NULL;
ALTER TABLE "ImpressoraLoja" ADD CONSTRAINT "ImpressoraLoja_tipo_campos" CHECK (
  ("tipo" = 'USB' AND "nomeWindows" IS NOT NULL AND length(btrim("nomeWindows")) > 0 AND "ip" IS NULL AND "porta" IS NULL)
  OR ("tipo" = 'REDE' AND "ip" IS NOT NULL AND "porta" IS NOT NULL AND "porta" BETWEEN 1 AND 65535 AND "nomeWindows" IS NULL)
);
ALTER TABLE "ImpressoraLoja" ADD CONSTRAINT "ImpressoraLoja_largura" CHECK ("largura" IN (48, 32));
ALTER TABLE "ImpressoraLoja" ADD CONSTRAINT "ImpressoraLoja_tabela" CHECK ("tabela" IN ('cp860', 'cp850'));

-- "Imprimir na principal" só vale para documento de ilha.
ALTER TABLE "TrabalhoImpressao" ADD CONSTRAINT "TrabalhoImpressao_na_principal_com_ilha" CHECK (NOT "naPrincipal" OR "ilhaId" IS NOT NULL);

-- Ilha padrão de cada loja que já existe.
INSERT INTO "IlhaImpressao" ("lojaId", "nome", "padrao", "ativa", "ordem", "atualizadoEm")
SELECT "id", 'Cozinha', true, true, 0, CURRENT_TIMESTAMP FROM "Loja";
