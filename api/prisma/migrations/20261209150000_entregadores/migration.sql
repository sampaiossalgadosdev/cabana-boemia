-- Entregadores do Taaki (Etapa 1: base): perfil do entregador, histórico de online/offline,
-- configurações globais da plataforma, tabela de bairros do Taaki e "Aceita retirada no balcão".
-- Aditiva, menos dois CHECKs trocados: o do Usuario (ENTREGADOR também sem loja) e o da retirada
-- (deixa de exigir encomenda: o app e o site passam a ter retirada).

-- CreateEnum
CREATE TYPE "MotivoOfflineEntregador" AS ENUM ('MANUAL', 'SEM_ACEITE', 'RECUSAS');

-- AlterTable
ALTER TABLE "Loja" ADD COLUMN     "aceitaRetirada" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "Entregador" (
    "usuarioId" INTEGER NOT NULL,
    "telefone" VARCHAR(11) NOT NULL,
    "chavePix" VARCHAR(140) NOT NULL,
    "dataNascimento" DATE NOT NULL,
    "cnhCategoria" VARCHAR(2) NOT NULL,
    "cnhPrimeiraHabilitacao" DATE NOT NULL,
    "cursoMotofrete" BOOLEAN NOT NULL DEFAULT false,
    "colete" BOOLEAN NOT NULL DEFAULT false,
    "online" BOOLEAN NOT NULL DEFAULT false,
    "estadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "motivoOffline" "MotivoOfflineEntregador",
    "recusasSeguidas" INTEGER NOT NULL DEFAULT 0,
    "recusasDia" DATE,
    "chamadoDisponivelDesde" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Entregador_pkey" PRIMARY KEY ("usuarioId")
);

-- CreateTable
CREATE TABLE "HistoricoEstadoEntregador" (
    "id" SERIAL NOT NULL,
    "entregadorId" INTEGER NOT NULL,
    "online" BOOLEAN NOT NULL,
    "motivo" "MotivoOfflineEntregador",
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HistoricoEstadoEntregador_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConfiguracaoPlataforma" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "esperaChamadoMin" INTEGER NOT NULL DEFAULT 15,
    "offlineSemAceiteMin" INTEGER NOT NULL DEFAULT 15,
    "recusasSeguidasMax" INTEGER NOT NULL DEFAULT 5,
    "esperaClienteNaoAtendeuMin" INTEGER NOT NULL DEFAULT 5,
    "percentualEntregador" INTEGER NOT NULL DEFAULT 100,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConfiguracaoPlataforma_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaxaBairroTaaki" (
    "bairroId" INTEGER NOT NULL,
    "taxaCentavos" INTEGER NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaxaBairroTaaki_pkey" PRIMARY KEY ("bairroId")
);

-- CreateIndex
CREATE INDEX "HistoricoEstadoEntregador_entregadorId_criadoEm_idx" ON "HistoricoEstadoEntregador"("entregadorId", "criadoEm");

-- AddForeignKey
ALTER TABLE "Entregador" ADD CONSTRAINT "Entregador_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HistoricoEstadoEntregador" ADD CONSTRAINT "HistoricoEstadoEntregador_entregadorId_fkey" FOREIGN KEY ("entregadorId") REFERENCES "Entregador"("usuarioId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaxaBairroTaaki" ADD CONSTRAINT "TaxaBairroTaaki_bairroId_fkey" FOREIGN KEY ("bairroId") REFERENCES "Bairro"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ───────── CHECKs ─────────

-- ADMIN e ENTREGADOR (plataforma) não têm loja; os outros papéis sempre têm.
ALTER TABLE "Usuario" DROP CONSTRAINT "Usuario_loja_check";
ALTER TABLE "Usuario" ADD CONSTRAINT "Usuario_loja_check" CHECK (("papel" IN ('ADMIN', 'ENTREGADOR')) = ("lojaId" IS NULL));

-- Retirada no balcão: sem endereço e sem taxa (encomenda ou não: o app e o site também têm retirada).
ALTER TABLE "Pedido" DROP CONSTRAINT "Pedido_retirada_check";
ALTER TABLE "Pedido" ADD CONSTRAINT "Pedido_retirada_check"
  CHECK (NOT "retirarNoBalcao" OR ("enderecoTexto" IS NULL AND "taxaEntregaCentavos" = 0));

ALTER TABLE "Entregador" ADD CONSTRAINT "Entregador_cnh_categoria_check"
  CHECK ("cnhCategoria" IN ('A', 'B', 'C', 'D', 'E', 'AB', 'AC', 'AD', 'AE'));
ALTER TABLE "Entregador" ADD CONSTRAINT "Entregador_telefone_check" CHECK ("telefone" ~ '^[0-9]{11}$');
ALTER TABLE "Entregador" ADD CONSTRAINT "Entregador_chave_pix_check" CHECK (length(trim("chavePix")) > 0);
ALTER TABLE "Entregador" ADD CONSTRAINT "Entregador_recusas_check" CHECK ("recusasSeguidas" >= 0);
-- Online não tem motivo de offline.
ALTER TABLE "Entregador" ADD CONSTRAINT "Entregador_motivo_check" CHECK (NOT "online" OR "motivoOffline" IS NULL);
ALTER TABLE "HistoricoEstadoEntregador" ADD CONSTRAINT "HistoricoEstadoEntregador_motivo_check"
  CHECK (NOT "online" OR "motivo" IS NULL);

-- Configuração: uma linha só e faixas.
ALTER TABLE "ConfiguracaoPlataforma" ADD CONSTRAINT "ConfiguracaoPlataforma_faixas_check" CHECK (
  "id" = 1
  AND "esperaChamadoMin" BETWEEN 1 AND 120
  AND "offlineSemAceiteMin" BETWEEN 1 AND 120
  AND "recusasSeguidasMax" BETWEEN 1 AND 50
  AND "esperaClienteNaoAtendeuMin" BETWEEN 1 AND 60
  AND "percentualEntregador" BETWEEN 0 AND 100
);
INSERT INTO "ConfiguracaoPlataforma" ("id", "atualizadoEm") VALUES (1, CURRENT_TIMESTAMP);

ALTER TABLE "TaxaBairroTaaki" ADD CONSTRAINT "TaxaBairroTaaki_taxa_check" CHECK ("taxaCentavos" >= 0);
