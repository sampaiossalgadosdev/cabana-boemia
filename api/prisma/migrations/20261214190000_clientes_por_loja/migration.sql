-- Auditoria de segurança (A1, 14/12/2026): a base de clientes era aberta à equipe de qualquer loja.
-- Só aditiva. Cria o vínculo cliente × loja, o dono do cadastro feito no PDV, o escopo do endereço
-- digitado pela loja e o endereço usado em cada pedido; preenche tudo a partir dos pedidos.

-- Vínculo: a loja já atendeu o cliente (pedido), cadastrou no PDV ou buscou pelo telefone completo.
CREATE TABLE "ClienteLoja" (
    "clienteId" INTEGER NOT NULL,
    "lojaId" INTEGER NOT NULL,
    "observacao" VARCHAR(300),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClienteLoja_pkey" PRIMARY KEY ("clienteId", "lojaId")
);
CREATE INDEX "ClienteLoja_lojaId_idx" ON "ClienteLoja"("lojaId");
ALTER TABLE "ClienteLoja" ADD CONSTRAINT "ClienteLoja_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClienteLoja" ADD CONSTRAINT "ClienteLoja_lojaId_fkey" FOREIGN KEY ("lojaId") REFERENCES "Loja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Cadastro feito pela loja no PDV (sem conta no app): só ela edita nome, telefone e e-mail.
ALTER TABLE "Cliente" ADD COLUMN "criadoPorLojaId" INTEGER;
ALTER TABLE "Cliente" ADD CONSTRAINT "Cliente_criadoPorLojaId_fkey" FOREIGN KEY ("criadoPorLojaId") REFERENCES "Loja"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Endereço digitado pela loja (lojaId preenchido): vale para os pedidos daquela loja e não aparece
-- na conta do app. NULL = endereço da conta do cliente.
ALTER TABLE "Endereco" ADD COLUMN "lojaId" INTEGER;
ALTER TABLE "Endereco" ADD CONSTRAINT "Endereco_lojaId_fkey" FOREIGN KEY ("lojaId") REFERENCES "Loja"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Endereco_clienteId_lojaId_idx" ON "Endereco"("clienteId", "lojaId");

-- Endereço usado no pedido (o texto continua sendo o retrato; isto só diz qual endereço foi).
ALTER TABLE "Pedido" ADD COLUMN "enderecoId" INTEGER;
ALTER TABLE "Pedido" ADD CONSTRAINT "Pedido_enderecoId_fkey" FOREIGN KEY ("enderecoId") REFERENCES "Endereco"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Pedido_enderecoId_idx" ON "Pedido"("enderecoId");

-- Pedidos antigos: o endereço do cliente cujo texto é o do pedido (mesma montagem do pedido.service).
UPDATE "Pedido" p SET "enderecoId" = m."id"
FROM (
  SELECT DISTINCT ON (p2."id") p2."id" AS "pedidoId", e."id"
  FROM "Pedido" p2
  JOIN "Endereco" e ON e."clienteId" = p2."clienteId"
  JOIN "Bairro" b ON b."id" = e."bairroId"
  WHERE p2."enderecoTexto" IS NOT NULL
    AND p2."bairroNome" = b."nome"
    AND p2."enderecoTexto" = e."rua" || ', ' || e."numero"
        || COALESCE(' - ' || NULLIF(e."complemento", ''), '')
        || COALESCE(' (Ref.: ' || NULLIF(e."referencia", '') || ')', '')
  ORDER BY p2."id", e."id"
) m
WHERE p."id" = m."pedidoId";

-- Vínculos dos pedidos que já existem.
INSERT INTO "ClienteLoja" ("clienteId", "lojaId", "criadoEm")
SELECT "clienteId", "lojaId", MIN("criadoEm") FROM "Pedido" WHERE "clienteId" IS NOT NULL
GROUP BY "clienteId", "lojaId";

-- Cadastro do PDV: cliente sem conta no app cujo primeiro pedido foi lançado pela equipe.
UPDATE "Cliente" c SET "criadoPorLojaId" = prim."lojaId"
FROM (
  SELECT DISTINCT ON ("clienteId") "clienteId", "lojaId", "canal"
  FROM "Pedido" WHERE "clienteId" IS NOT NULL
  ORDER BY "clienteId", "criadoEm", "id"
) prim
WHERE prim."clienteId" = c."id" AND prim."canal" = 'WHATSAPP'
  AND c."googleId" IS NULL AND c."appleId" IS NULL AND c."telefoneVerificado" = false;

-- A anotação da equipe (era uma só para todas as lojas) fica com as lojas que lançaram pedido no PDV.
UPDATE "ClienteLoja" cl SET "observacao" = c."observacao"
FROM "Cliente" c
WHERE c."id" = cl."clienteId" AND c."observacao" IS NOT NULL
  AND EXISTS (SELECT 1 FROM "Pedido" p WHERE p."clienteId" = cl."clienteId" AND p."lojaId" = cl."lojaId" AND p."canal" = 'WHATSAPP');
