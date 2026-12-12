-- Aceite manual dos pedidos: só os valores novos dos enums (precisam de commit antes do uso).
-- Pedido do cliente numa loja com aceite manual: espera "Aceitar" ou "Recusar" no PDV.
ALTER TYPE "StatusPedido" ADD VALUE 'AGUARDANDO_ACEITE';
-- A loja não aceitou nem recusou em 15 min: o pedido foi cancelado sozinho (alerta para o ADMIN).
ALTER TYPE "TipoAlerta" ADD VALUE 'PEDIDO_SEM_RESPOSTA';
