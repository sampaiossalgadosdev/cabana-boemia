-- Agora: fotos que o dono posta pela área da loja no app (stories), 24 h no ar, até 5 ativas por
-- loja (conferido no service, com trava). Imagens no banco (como a logo e os anúncios), já
-- reduzidas no aparelho: PNG/JPEG/WebP até 600 KB. Denúncia de cliente (sem identificar quem) vira
-- alerta para o ADMIN, que remove com motivo; o story denunciado fica guardado 30 dias. Só aditiva.

CREATE TABLE "ImagemAgora" (
    "id" SERIAL NOT NULL,
    "lojaId" INTEGER NOT NULL,
    "mime" VARCHAR(20) NOT NULL,
    "dados" BYTEA NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ImagemAgora_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ImagemAgora_mime_check" CHECK ("mime" IN ('image/png', 'image/jpeg', 'image/webp')),
    CONSTRAINT "ImagemAgora_tamanho_check" CHECK (octet_length("dados") BETWEEN 1 AND 614400)
);
CREATE INDEX "ImagemAgora_lojaId_idx" ON "ImagemAgora"("lojaId");
ALTER TABLE "ImagemAgora" ADD CONSTRAINT "ImagemAgora_lojaId_fkey"
  FOREIGN KEY ("lojaId") REFERENCES "Loja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "Agora" (
    "id" SERIAL NOT NULL,
    "lojaId" INTEGER NOT NULL,
    "imagemId" INTEGER NOT NULL,
    "criadoPorId" INTEGER NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "denunciadoEm" TIMESTAMP(3),
    "denuncias" INTEGER NOT NULL DEFAULT 0,
    "removidoEm" TIMESTAMP(3),
    "removidoPorId" INTEGER,
    "motivoRemocao" VARCHAR(200),
    CONSTRAINT "Agora_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Agora_prazo_check" CHECK ("expiraEm" > "criadoEm"),
    CONSTRAINT "Agora_denuncias_check" CHECK ("denuncias" >= 0 AND (("denuncias" = 0) = ("denunciadoEm" IS NULL))),
    -- Removido: quando, quem e o motivo, sempre juntos.
    CONSTRAINT "Agora_remocao_check" CHECK (
      ("removidoEm" IS NULL AND "removidoPorId" IS NULL AND "motivoRemocao" IS NULL)
      OR ("removidoEm" IS NOT NULL AND "removidoPorId" IS NOT NULL AND length(trim("motivoRemocao")) > 0)
    )
);
CREATE UNIQUE INDEX "Agora_imagemId_key" ON "Agora"("imagemId");
CREATE INDEX "Agora_lojaId_expiraEm_idx" ON "Agora"("lojaId", "expiraEm");
ALTER TABLE "Agora" ADD CONSTRAINT "Agora_lojaId_fkey"
  FOREIGN KEY ("lojaId") REFERENCES "Loja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Agora" ADD CONSTRAINT "Agora_imagemId_fkey"
  FOREIGN KEY ("imagemId") REFERENCES "ImagemAgora"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Agora" ADD CONSTRAINT "Agora_criadoPorId_fkey"
  FOREIGN KEY ("criadoPorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Agora" ADD CONSTRAINT "Agora_removidoPorId_fkey"
  FOREIGN KEY ("removidoPorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Denúncias: o motivo escolhido e o texto opcional, sem quem denunciou (nem conta, nem IP).
CREATE TABLE "DenunciaAgora" (
    "id" SERIAL NOT NULL,
    "agoraId" INTEGER NOT NULL,
    "motivo" VARCHAR(20) NOT NULL,
    "detalhe" VARCHAR(300),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DenunciaAgora_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DenunciaAgora_motivo_check" CHECK ("motivo" IN ('IMPROPRIO', 'ENGANOSO', 'OFENSIVO', 'OUTRO'))
);
CREATE INDEX "DenunciaAgora_agoraId_idx" ON "DenunciaAgora"("agoraId");
ALTER TABLE "DenunciaAgora" ADD CONSTRAINT "DenunciaAgora_agoraId_fkey"
  FOREIGN KEY ("agoraId") REFERENCES "Agora"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- O alerta da denúncia aponta para o story (um aberto por story); apagar o story solta o alerta.
ALTER TABLE "AlertaPlataforma" ADD COLUMN "agoraId" INTEGER;
CREATE INDEX "AlertaPlataforma_agoraId_idx" ON "AlertaPlataforma"("agoraId");
ALTER TABLE "AlertaPlataforma" ADD CONSTRAINT "AlertaPlataforma_agoraId_fkey"
  FOREIGN KEY ("agoraId") REFERENCES "Agora"("id") ON DELETE SET NULL ON UPDATE CASCADE;
