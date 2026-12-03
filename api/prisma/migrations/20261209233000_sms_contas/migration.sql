-- Verificação por SMS (Comtele) e contas: só aditiva.
-- Código gerado pela API (só HMACs), contador global de SMS (custo), marca "só pagamento online"
-- por telefone, registro do "Desvincular telefone" do ADMIN, "Sair de todos os aparelhos" e o
-- interruptor "Exigir telefone verificado para pedir" (nasce DESLIGADO, decisão do dono).

-- AlterTable
ALTER TABLE "Cliente" ADD COLUMN     "sessoesValidasDesde" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ConfiguracaoPlataforma" ADD COLUMN     "exigirTelefoneVerificado" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "CodigoTelefone" (
    "telefoneHash" VARCHAR(64) NOT NULL,
    "codigoHash" VARCHAR(64) NOT NULL,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CodigoTelefone_pkey" PRIMARY KEY ("telefoneHash")
);

-- CreateTable
CREATE TABLE "UsoSms" (
    "periodo" VARCHAR(13) NOT NULL,
    "envios" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "UsoSms_pkey" PRIMARY KEY ("periodo")
);

-- CreateTable
CREATE TABLE "TelefoneSomenteOnline" (
    "telefoneHash" VARCHAR(64) NOT NULL,
    "marcadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pedidoId" INTEGER,
    "clienteId" INTEGER,

    CONSTRAINT "TelefoneSomenteOnline_pkey" PRIMARY KEY ("telefoneHash")
);

-- CreateTable
CREATE TABLE "DesvinculoTelefone" (
    "id" SERIAL NOT NULL,
    "clienteId" INTEGER NOT NULL,
    "telefone" VARCHAR(11) NOT NULL,
    "usuarioId" INTEGER NOT NULL,
    "motivo" VARCHAR(300) NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DesvinculoTelefone_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CodigoTelefone_expiraEm_idx" ON "CodigoTelefone"("expiraEm");

-- CreateIndex
CREATE INDEX "DesvinculoTelefone_clienteId_idx" ON "DesvinculoTelefone"("clienteId");

-- CreateIndex
CREATE INDEX "DesvinculoTelefone_telefone_idx" ON "DesvinculoTelefone"("telefone");

-- AddForeignKey
ALTER TABLE "DesvinculoTelefone" ADD CONSTRAINT "DesvinculoTelefone_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Regras que o Prisma não declara
ALTER TABLE "CodigoTelefone" ADD CONSTRAINT "CodigoTelefone_hashes_check"
  CHECK ("telefoneHash" ~ '^[0-9a-f]{64}$' AND "codigoHash" ~ '^[0-9a-f]{64}$');
ALTER TABLE "CodigoTelefone" ADD CONSTRAINT "CodigoTelefone_tentativas_check"
  CHECK ("tentativas" BETWEEN 0 AND 5);
ALTER TABLE "UsoSms" ADD CONSTRAINT "UsoSms_envios_check" CHECK ("envios" >= 0);
ALTER TABLE "UsoSms" ADD CONSTRAINT "UsoSms_periodo_check"
  CHECK ("periodo" ~ '^\d{4}-\d{2}-\d{2}(T\d{2})?$');
ALTER TABLE "TelefoneSomenteOnline" ADD CONSTRAINT "TelefoneSomenteOnline_hash_check"
  CHECK ("telefoneHash" ~ '^[0-9a-f]{64}$');
ALTER TABLE "DesvinculoTelefone" ADD CONSTRAINT "DesvinculoTelefone_telefone_check" CHECK ("telefone" ~ '^\d{11}$');
ALTER TABLE "DesvinculoTelefone" ADD CONSTRAINT "DesvinculoTelefone_motivo_check" CHECK (length(trim("motivo")) > 0);
