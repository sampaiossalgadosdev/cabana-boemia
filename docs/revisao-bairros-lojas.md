# Conferir o frete das lojas depois do lote das cidades

Lembrete pedido pelo dono (20/12/2026). Feito a partir de uma leitura de produção (só leitura) antes do deploy. Depois do deploy, gere o retrato real com:

```
railway ssh -- "cd api && node scripts/relatorio-bairros-lojas.js"
```

## O que muda sozinho no deploy

- **Cidades criadas**: Abatiá (sede), Ribeirão do Pinhal e Santa Amelia (sem acento, como estava cadastrado; dá para corrigir o nome em Bairros e cidades).
- **As 3 entradas de outra cidade viram bairros dessas cidades**, sem mexer em endereço nem em taxa:
  - "Ribeirão do Pinhal" → **Centro** de Ribeirão do Pinhal (Taaki R$ 20,00; 2 endereços);
  - "Santa Amelia" → **Centro** de Santa Amelia (Taaki R$ 20,00; 3 endereços);
  - "Santa Amelia - Aldeia" → **Aldeia** de Santa Amelia (Taaki R$ 25,00; 1 endereço).
- **Todos os outros bairros ficam em Abatiá.** Os clientes de Abatiá não precisam fazer nada: o endereço continua apontando para o mesmo bairro, que agora está na cidade Abatiá.
- **Toda loja passa a entregar em todos os bairros ativos da cidade dela** (hoje, em Abatiá: "cidade/padrão" e Vila Rural). O bairro que a loja não tinha entra com o valor do Taaki.
- **Os valores que as lojas já tinham ficam** (como valor da loja, que não acompanha mais o Taaki).

## Loja por loja (o que conferir)

| Loja | Modo | O que muda |
|---|---|---|
| Cabana Boemia | motoboy próprio | **Vila Rural entra com R$ 5,00 (padrão do Taaki).** "cidade/padrão" continua R$ 3,00 (valor da loja; turno: R$ 2,00 e grátis). Conferir se a Cabana entrega na Vila Rural. |
| Sampaio's Salgados | motoboy próprio | Nada muda ("cidade/padrão" R$ 3,00 e Vila Rural R$ 3,00, da loja). |
| Top Pizza | híbrida | Nada muda: R$ 1,00 e Vila Rural R$ 5,00 (da loja); Ribeirão do Pinhal e Santa Amelia ficam ligadas, com Centro R$ 20,00 e Aldeia R$ 25,00 (da loja). |
| Farmácia Teste (inativa) | motoboy próprio | Vila Rural entra com R$ 5,00 (padrão do Taaki). |
| Parada Obrigatória | motoboy próprio | Nada muda ("cidade/padrão" e Vila Rural R$ 2,00, da loja). |
| Aki Pastéis | Taaki | Nada muda (taxas do Taaki: R$ 3,00 e Vila Rural R$ 5,00). Ribeirão do Pinhal e Santa Amelia ficam **ligadas**, porque hoje a tabela do Taaki já entrega lá (R$ 20,00 e R$ 25,00). Conferir se a loja quer entregar nessas cidades. |
| Milk Tad's | Taaki | Igual à Aki Pastéis (Ribeirão do Pinhal e Santa Amelia ligadas). |
| **Padaria Record** | híbrida | **Hoje não entrega em bairro nenhum. Passa a entregar em "cidade/padrão" (R$ 3,00) e Vila Rural (R$ 5,00), com os valores do Taaki.** Conferir com a loja antes do deploy. |
| **Empório Carlito's** | motoboy próprio | **Hoje não entrega em bairro nenhum. Passa a entregar em "cidade/padrão" (R$ 3,00) e Vila Rural (R$ 5,00), com os valores do Taaki.** Conferir com a loja antes do deploy. |

## Sugestões (não automáticas)

- O bairro principal de Abatiá se chama **"cidade/padrão"** (187 endereços). O cliente vê esse nome. Dá para renomear para "Centro" em Bairros e cidades (um clique; os endereços acompanham).
- Os bairros desativados de Abatiá (Matida, CENTRO ALMOÇO, Vitor Joaquim de Souza, Buriti, França) continuam desativados: nenhuma loja entrega neles.
- A taxa padrão do Taaki em Abatiá está vazia (só exceções por bairro). Bairro novo cadastrado em Abatiá entra **sem valor** até o Taaki definir a exceção ou a taxa padrão da cidade (e, sem valor, as lojas não entregam lá até o dono definir o dele).
