-- CreateTable
CREATE TABLE "ImagemCatalogo" (
    "id" SERIAL NOT NULL,
    "chave" VARCHAR(80) NOT NULL,
    "nome" VARCHAR(80) NOT NULL,
    "descricao" VARCHAR(500) NOT NULL,
    "termos" TEXT[],
    "mime" VARCHAR(20) NOT NULL,
    "dados" BYTEA NOT NULL,
    "hash" VARCHAR(64) NOT NULL,
    "fonte" VARCHAR(500) NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImagemCatalogo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ImagemCatalogo_chave_key" ON "ImagemCatalogo"("chave");

-- Banco de imagens: PNG/JPEG/WebP até 500 KB, nome e chave não vazios.
ALTER TABLE "ImagemCatalogo" ADD CONSTRAINT "ImagemCatalogo_mime_check" CHECK ("mime" IN ('image/png', 'image/jpeg', 'image/webp'));
ALTER TABLE "ImagemCatalogo" ADD CONSTRAINT "ImagemCatalogo_dados_check" CHECK (octet_length("dados") BETWEEN 1 AND 512000);
ALTER TABLE "ImagemCatalogo" ADD CONSTRAINT "ImagemCatalogo_nome_check" CHECK (btrim("nome") <> '' AND btrim("chave") <> '');
-- Busca pelo nome normalizado do produto ("cocacola2l").
CREATE INDEX "ImagemCatalogo_termos_idx" ON "ImagemCatalogo" USING GIN ("termos");
