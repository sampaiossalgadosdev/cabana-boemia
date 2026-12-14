-- Controle de atualizações do app (ADMIN): uma linha por plataforma, as duas nascendo em
-- SILENCIOSA (o app não mostra nada). Só aditiva. Regras em shared/src/atualizacao.js.

-- CreateEnum
CREATE TYPE "PlataformaApp" AS ENUM ('ANDROID', 'IOS');

-- CreateEnum
CREATE TYPE "ModoAtualizacao" AS ENUM ('SILENCIOSA', 'OPCIONAL', 'OBRIGATORIA');

-- CreateTable
CREATE TABLE "VersaoApp" (
    "plataforma" "PlataformaApp" NOT NULL,
    "modo" "ModoAtualizacao" NOT NULL DEFAULT 'SILENCIOSA',
    "buildMinimo" INTEGER,
    "buildRecente" INTEGER,
    "mensagem" VARCHAR(200),
    "appStoreId" VARCHAR(12),
    "atualizadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoPorId" INTEGER,

    CONSTRAINT "VersaoApp_pkey" PRIMARY KEY ("plataforma")
);

-- AddForeignKey
ALTER TABLE "VersaoApp" ADD CONSTRAINT "VersaoApp_atualizadoPorId_fkey" FOREIGN KEY ("atualizadoPorId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Builds de 1 ao máximo do Google Play; o mais recente nunca abaixo do mínimo.
ALTER TABLE "VersaoApp" ADD CONSTRAINT "VersaoApp_builds_check" CHECK (
  ("buildMinimo" IS NULL OR "buildMinimo" BETWEEN 1 AND 2100000000)
  AND ("buildRecente" IS NULL OR "buildRecente" BETWEEN 1 AND 2100000000)
  AND ("buildMinimo" IS NULL OR "buildRecente" IS NULL OR "buildRecente" >= "buildMinimo")
);

-- Cada modo com o seu número: obrigatória com o mínimo, opcional com o mais recente.
ALTER TABLE "VersaoApp" ADD CONSTRAINT "VersaoApp_modo_check" CHECK (
  ("modo" <> 'OBRIGATORIA' OR "buildMinimo" IS NOT NULL)
  AND ("modo" <> 'OPCIONAL' OR "buildRecente" IS NOT NULL)
);

-- ID da App Store: só no iOS, só números; avisar ou bloquear no iOS exige o ID (sem ele não há
-- link para a loja).
ALTER TABLE "VersaoApp" ADD CONSTRAINT "VersaoApp_app_store_check" CHECK (
  ("appStoreId" IS NULL OR ("plataforma" = 'IOS' AND "appStoreId" ~ '^[0-9]{6,12}$'))
  AND ("plataforma" <> 'IOS' OR "modo" = 'SILENCIOSA' OR "appStoreId" IS NOT NULL)
);

-- As duas plataformas começam em SILENCIOSA.
INSERT INTO "VersaoApp" ("plataforma") VALUES ('ANDROID'), ('IOS');
