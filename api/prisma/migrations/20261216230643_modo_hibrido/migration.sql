-- Modo HÍBRIDO (só aditiva): o termo aceito pelo dono e a chamada do entregador do Taaki no pedido.
-- Nenhuma loja muda de modo: as atuais continuam PROPRIO ou PLATAFORMA.

-- Termo do modo híbrido (retaguarda, aceito pelo dono): quem, quando e a versão do texto.
ALTER TABLE "Loja" ADD COLUMN "termoHibridoVersao" VARCHAR(20),
ADD COLUMN "termoHibridoAceitoEm" TIMESTAMP(3),
ADD COLUMN "termoHibridoAceitoPorId" INTEGER;
ALTER TABLE "Loja" ADD CONSTRAINT "Loja_termoHibridoAceitoPorId_fkey" FOREIGN KEY ("termoHibridoAceitoPorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Loja" ADD CONSTRAINT "Loja_termo_hibrido_check"
  CHECK (("termoHibridoVersao" IS NULL AND "termoHibridoAceitoEm" IS NULL AND "termoHibridoAceitoPorId" IS NULL)
      OR ("termoHibridoVersao" IS NOT NULL AND "termoHibridoAceitoEm" IS NOT NULL AND "termoHibridoAceitoPorId" IS NOT NULL));

-- A loja chamou o entregador do Taaki neste pedido: os dois juntos e só com a entrega pelo Taaki
-- gravada (origem da taxa e a divisão; IS NOT NULL explícito, como nos outros CHECKs).
ALTER TABLE "Pedido" ADD COLUMN "taakiChamadoEm" TIMESTAMP(3),
ADD COLUMN "taakiChamadoPorId" INTEGER;
ALTER TABLE "Pedido" ADD CONSTRAINT "Pedido_taakiChamadoPorId_fkey" FOREIGN KEY ("taakiChamadoPorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Pedido" ADD CONSTRAINT "Pedido_taaki_chamado_check"
  CHECK (("taakiChamadoEm" IS NULL AND "taakiChamadoPorId" IS NULL)
      OR ("taakiChamadoEm" IS NOT NULL AND "taakiChamadoPorId" IS NOT NULL AND "origemTaxaEntrega" IS NOT NULL));
