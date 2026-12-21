# Publicar o app Taaki Delivery (Google Play e App Store)

Passo a passo de build, envio, versão e dos formulários de privacidade das lojas. O login (Google Cloud, Apple, chaves) está em [`CONFIGURACAO_LOGIN.md`](CONFIGURACAO_LOGIN.md) e o mapa (chaves do Google Maps) em [`CONFIGURACAO_MAPAS.md`](CONFIGURACAO_MAPAS.md); faça os dois antes do envio.

> As respostas de privacidade abaixo são um **rascunho baseado no que o código coleta hoje** (versão 1.0.0, versionCode 5: inclui a **localização precisa** do pino do endereço e, desde 2026-12-03, as **contagens dos anúncios** e, desde 2026-12-04, as **fotos do Agora** postadas pelo dono da loja, as **denúncias** dessas fotos e as **contas de parceiro**). A política e os termos com o Agora estão publicados desde **4 de dezembro de 2026** (`DOCUMENTOS_APP.versao` `2026-12-04`: todo cliente aceita de novo no app); a revisão jurídica do texto inteiro continua pendente. As respostas do Google Play (seção 4) foram conferidas de novo contra o código em **16 de dezembro de 2026**, para a versão 1.0.0. Se o app passar a coletar outra coisa (analytics, SDK de anúncio, localização em segundo plano, envio de marketing), refaça os dois formulários **e** a política de privacidade (`/privacidade-app`, versão nova em `api/src/lib/controlador.js › DOCUMENTOS_APP`).

## 1. Versão (regra)

`app.config.js`, com `appVersionSource: local` no `eas.json` (o número vem do arquivo, não do EAS):

| Campo | O que é | Quando muda |
|---|---|---|
| `version` (hoje `1.0.1`) | versão que o cliente vê | a cada versão publicada (0.3.1 correção, 0.4.0 novidade) |
| `android.versionCode` (hoje `6`) | número interno do Play | **+1 a cada AAB enviado ao Play**, mesmo que o anterior tenha sido recusado ou só testado. O Play recusa número repetido ou menor. Nunca volta. |
| `ios.buildNumber` (hoje `"6"`) | número interno da App Store | **+1 a cada build enviado à App Store Connect** (mesma regra) |

Mude os três no mesmo commit (`chore(app): versão X (versionCode N, buildNumber N)`), junto com `"version"` do `app/package.json`.

Histórico: 1 = primeiro teste, 2 = multi-loja (0.2.0), 3 = anúncios, aceite e Sobre (0.3.0), 4 = código do erro no login com Google e manifesto (tela retrato e Wi-Fi não obrigatórios, sem AD_ID), 5 = pino do endereço no mapa e "Usar minha localização" (permissão de localização só com o app em uso; precisa da chave `GOOGLE_MAPS_ANDROID_KEY` no EAS) e o **controle de atualizações** (primeiro build com ele), publicado como 1.0.0, a versão do lançamento (OK do dono em 2026-12-15; no App Store Connect a versão também é 1.0.0), 6 = a cidade no endereço (o cliente escolhe a cidade e depois o bairro dela), o frete e as formas de pagamento por cidade e a maquininha da loja no app do entregador, **1.0.1** (OK do dono em 2026-12-20).

### Regras do iOS

- **`ios.buildNumber` nunca reinicia**: sempre sobe, mesmo quando a `version` muda (a Apple permitiria recomeçar a cada versão, mas o controle de atualizações compara pelo número de build; um número que volta faria o app novo parecer velho).
- **Depois que uma versão é aprovada na App Store, o próximo envio de iOS precisa de `version` maior** (ex.: 1.0.0 → 1.0.1): a App Store Connect não aceita build novo numa versão já aprovada.
- **Deixe o iOS em Silenciosa** no painel (retaguarda › plataforma › Atualizações do app) **enquanto houver build em revisão na Apple**: o revisor não pode cair num aviso nem num bloqueio.

## 1.1 Controle de atualizações (painel do ADMIN)

Retaguarda › plataforma › **Atualizações do app**: por plataforma (Android e iOS), o modo **Silenciosa** (o app não mostra nada), **Opcional** (abaixo do build mais recente, aviso com "Atualizar agora" e "Mais tarde"; o "Mais tarde" esconde por 24 horas ou até o build mais recente mudar) ou **Obrigatória** (abaixo do build mínimo, tela de bloqueio só com "Atualizar agora"; entre o mínimo e o mais recente, o aviso opcional). A mensagem do painel aparece embaixo do texto padrão (o título nunca muda). O iOS só sai de Silenciosa com o **ID da App Store** preenchido (os números do link `apps.apple.com/app/id…`).

- Os números são de **build** (`android.versionCode`, `ios.buildNumber`), não a `version` "1.0.0".
- Só vale para builds que têm o controle: **a partir do versionCode 5 no Android e do primeiro build de iOS**. O versionCode 4 (e os APKs de teste "5" gerados antes do controle) ignoram tudo.
- O entregador no meio de uma entrega (inclusive com dinheiro pendente) só vê uma faixa; quando termina, o app o deixa offline e bloqueia.
- Sem resposta da API (sem internet, mais de 4 s), vale a última configuração recebida, só para o bloqueio. A API responder com erro (ex.: 404 antes do deploy) = o app segue normal.

**Antes de marcar Obrigatória (ou Opcional):**

1. Confira no **Play Console** (Android) ou na **App Store Connect** (iOS) que o build que você vai pôr como mínimo (ou mais recente) **já está publicado e liberado para todos** na faixa em que os clientes estão (no teste fechado, só os testadores recebem). Com um número que a loja ainda não tem, ninguém consegue atualizar e todos ficam bloqueados.
2. No iOS, o link da App Store só funciona depois que o app estiver publicado na App Store.
3. Salve, abra o app num aparelho com o build antigo e confira o aviso ou o bloqueio. Para desfazer, volte para **Silenciosa** (vale na próxima abertura do app ou na volta do segundo plano depois de 30 min).

**Testar sem publicar**: no Expo Go ou no export web, `EXPO_PUBLIC_BUILD_TESTE=5` finge o build (nunca num build de loja); com a API de dev, troque o modo no painel e abra o app de novo. Num APK de teste (perfil `preview`, aponta para produção): ajuste o painel de produção por poucos minutos e volte a Silenciosa logo depois, conferindo antes que só aparelhos de teste têm build com o controle. O teste real do "Atualizar agora" é pelo teste fechado do Play (o APK instalado à mão tem outra assinatura e o Play não atualiza por cima dele).

## 2. Build

Na pasta `app/`, logado no EAS (`npx eas-cli@latest whoami` → `sampaio040826`):

```bash
# Android
npx eas-cli@latest build -p android --profile production   # AAB para o Play
npx eas-cli@latest build -p android --profile preview      # APK para instalar direto no celular (teste)

# iOS (precisa da conta Apple Developer paga e do cliente OAuth iOS)
GOOGLE_IOS_URL_SCHEME=com.googleusercontent.apps.XXXX npx eas-cli@latest build -p ios --profile production
```

- O build roda na nuvem do EAS; o link do arquivo aparece no fim (e em expo.dev › Builds).
- Todos os perfis (`base`) levam `EXPO_PUBLIC_API_URL=https://api.taakidelivery.com.br` (desde o versionCode 4). Até o versionCode 3 o app usava `https://cabana.managerpix.com.br`: o servidor atende os dois domínios, então **não tire o domínio da Cabana do Railway enquanto houver gente com o versionCode 3 ou anterior** (ver CLAUDE.md › Domínios).
- A chave de assinatura Android (keystore) está guardada no EAS desde o primeiro build. **Não apague** em expo.dev › Credentials: sem ela, não dá para atualizar o app no Play (a não ser pelo Play App Signing, ver abaixo).
- No iOS, a variável `GOOGLE_IOS_URL_SCHEME` liga o plugin do Google Sign-In; pode ficar em expo.dev › Project › Environment variables (ambiente production) para não digitar.

## 3. Envio

### Google Play

1. **O primeiro AAB vai à mão** (o Google exige): Play Console › Taaki Delivery › Testes › Teste interno (ou fechado) › Criar versão › enviar o `.aab` baixado do EAS. Aceite o **Play App Signing** (o Google guarda a chave final; a do EAS vira chave de upload).
2. Depois do primeiro, pelo EAS:
   ```bash
   npx eas-cli@latest submit -p android --latest
   ```
   Precisa de uma **conta de serviço** do Google Cloud com acesso ao Play Console (Play Console › Usuários e permissões › convidar o e-mail da conta de serviço com "Lançar apps em faixas de teste"). Guarde a chave JSON no EAS (`npx eas-cli@latest credentials -p android` › Google Service Account) — **nunca** no git. O `eas.json` manda para a faixa **interna, como rascunho**: a promoção para fechado/produção é feita no Play Console.
3. Depois do primeiro envio, cadastre o SHA-1 do **Play App Signing** no Google Cloud (passo 2 do `CONFIGURACAO_LOGIN.md`), senão o login com Google falha no app baixado do Play.

### App Store

```bash
npx eas-cli@latest submit -p ios --latest
```

O EAS pede o login da Apple (ou uma chave da App Store Connect API) e cria o app na App Store Connect se ainda não existir (`br.com.taaki.app`). O build cai no TestFlight; a revisão é pedida na App Store Connect.

## 4. Google Play Console (versão 1.0.0, versionCode 5)

Respostas conferidas contra o código em **2026-12-16**, para preencher **de novo** (não é preciso manter o que foi declarado no versionCode 4). Decisões do dono nesta revisão:

- **E-mail opcional** (quem entra pelo celular e paga na entrega não informa e-mail).
- **Mercado Pago declarado como compartilhamento**, por cautela (finalidade: funcionalidade do app, o pagamento), embora seja o processador do pagamento.
- **Nenhum dado com a finalidade "Publicidade ou marketing"** por enquanto: o interruptor de Perfil › Comunicações existe, mas nada é enviado. Quando os lembretes forem implementados, refazer o formulário (o mesmo critério usado na Apple).
- **Interações no app só com "Análise".**
- **Localização declarada mesmo com o build sem a chave do Maps** (sem a chave o app não mostra o mapa e não pede a localização; fica declarada para não refazer o formulário quando a chave entrar).

Mudou o que o app coleta (analytics, SDK de anúncio, localização em segundo plano, envio de marketing): refazer este formulário, o da Apple (seção 5) e a política (`/privacidade-app`, versão nova em `api/src/lib/controlador.js › DOCUMENTOS_APP`).

### 4.1 Segurança dos dados

**Visão geral**

- O app coleta ou compartilha algum dos tipos de dados do usuário? **Sim.**
- Todos os dados coletados são criptografados em trânsito? **Sim** (o app só fala com `https://api.taakidelivery.com.br`; não há tráfego sem criptografia).
- Você oferece uma forma de os usuários pedirem a exclusão dos dados? **Sim.**
- Contas: o app permite criar conta? **Sim.** Formas de login: **OAuth** (Google) e **número de telefone** (código por SMS); as contas de parceiro (dono de loja e entregador) entram com **e-mail e senha** e são criadas pela equipe do Taaki, não pelo app.
- Link para pedir a exclusão da conta: `https://api.taakidelivery.com.br/excluir-conta` (dentro do app: Perfil › Excluir minha conta; no login de parceiro: "Pedir exclusão da conta").
- Exclusão de parte dos dados sem excluir a conta: **Sim** (endereços, telefone e as comunicações pelo Perfil; o resto pelo formulário de `/excluir-conta`).

**Tipos de dados** (em todos: processado de forma temporária = **Não**)

- **Informações pessoais › Nome**: coletado; **compartilhado** (a loja e o entregador do pedido); **obrigatório**; finalidades: Funcionalidade do app, Gerenciamento da conta.
- **Informações pessoais › Endereço de e-mail**: coletado; **compartilhado** (Mercado Pago, no pagamento pelo app); **opcional**; finalidades da coleta: Funcionalidade do app, Gerenciamento da conta; finalidade do compartilhamento: Funcionalidade do app.
- **Informações pessoais › IDs do usuário**: coletado (id da conta e o id do Google ou da Apple); não compartilhado; **obrigatório**; finalidades: Gerenciamento da conta, Prevenção de fraudes, segurança e conformidade.
- **Informações pessoais › Endereço**: coletado; **compartilhado** (a loja e o entregador do pedido); **obrigatório**; finalidade: Funcionalidade do app.
- **Informações pessoais › Número de telefone**: coletado; **compartilhado** (a loja e o entregador do pedido); **obrigatório**; finalidades: Funcionalidade do app, Gerenciamento da conta, Prevenção de fraudes, segurança e conformidade (a verificação por SMS).
- **Informações pessoais › Outras informações**: coletado (a declaração "tenho 18 anos ou mais", com data e hora, nos pedidos com bebida alcoólica); não compartilhado; **opcional**; finalidades: Funcionalidade do app, Prevenção de fraudes, segurança e conformidade.
- **Informações financeiras › Histórico de compras**: coletado (itens, valores, forma de pagamento); **compartilhado** (a loja do pedido; o Mercado Pago recebe o valor, o número do pedido e o nome da loja quando o pagamento é pelo app); **obrigatório**; finalidade: Funcionalidade do app.
- **Local › Local exato**: coletado (o pino do endereço: busca, toque ou arrasto no mapa, ou "Usar minha localização", só ao tocar e com o app aberto); **compartilhado** (a loja do pedido); **opcional**; finalidade: Funcionalidade do app.
- **Local › Local aproximado**: as mesmas respostas do local exato (no Android 12+ a pessoa pode escolher "aproximada" no pedido de permissão e essa posição vira o pino).
- **Fotos e vídeos › Fotos**: coletado (**só do dono da loja**: as fotos que ele posta no Agora); não compartilhado (aparecem aos clientes dentro do app); **opcional**; finalidade: Funcionalidade do app.
- **Mensagens › Outro conteúdo gerado pelo usuário**: coletado (observações do item e do pedido; a denúncia de uma foto do Agora, com motivo e texto opcional, sem quem denunciou); **compartilhado** (as observações vão à loja do pedido); **opcional**; finalidade: Funcionalidade do app.
- **Atividade no app › Interações no app**: coletado (quantas vezes cada anúncio apareceu por 1 s ou mais e foi tocado, e quantas vezes cada foto do Agora foi vista; **só contagens somadas**, sem conta, aparelho, IP nem localização); não compartilhado (o anunciante e o dono da loja veem só os números somados); **obrigatório** (contado sozinho); finalidade: **Análise**.
- **IDs do dispositivo ou outros IDs**: coletado (o identificador de notificação do aparelho, do cliente que permitiu notificações e do entregador); não compartilhado (Expo e Firebase só entregam a notificação: prestadores de serviço); **opcional**; finalidade: Funcionalidade do app.

**Não coletados** (não marcar): informações de pagamento (o cartão é digitado no Mercado Pago, fora do app), localização em segundo plano, contatos, agenda, mensagens (não há chat), áudio, vídeos, arquivos, saúde e condicionamento físico, histórico de navegação, buscas, diagnósticos e falhas (não há Crashlytics nem analytics), ID de publicidade, outras ações no app. Os dados de cadastro do entregador (CNH, chave Pix, data de nascimento) **não entram**: são cadastrados pela equipe na retaguarda web, não pelo app.

**Com quem os dados vão** (para responder às perguntas do Google, se houver):

- **Lojas e entregadores**: recebem nome, telefone, endereço (com o pino), itens e observações do pedido que o próprio usuário fez. A Play não conta como compartilhamento o envio iniciado pelo usuário quando ele espera isso; fica declarado como compartilhado por cautela.
- **Mercado Pago**: e-mail, valor, número do pedido e nome da loja no pagamento pelo app. É o processador do pagamento; declarado como compartilhado por decisão do dono.
- **Prestadores de serviço** (a Play não conta como compartilhamento): Comtele (o celular e o texto do SMS do código), Expo e Firebase/Google (o identificador de notificação e o texto do aviso), Google Maps Platform (o texto do endereço e as posições para a distância), Railway (hospedagem nos Estados Unidos).
- **Google e Apple**: só o login que a pessoa escolhe.
- **Anunciantes**: só números somados, que não são dado de ninguém.
- **Endereço IP e data/hora** (registros de acesso do Marco Civil, 6 meses): a Play não tem um tipo "endereço IP"; o app não deduz localização pelo IP. Se o Google perguntar, a finalidade é "Prevenção de fraudes, segurança e conformidade".
- A senha das contas de parceiro é credencial de login (guardada só cifrada), não um tipo de dado do formulário.

### 4.2 Classificação de conteúdo (questionário IARC)

- E-mail de contato: o mesmo do `CONTATO_TITULAR_EMAIL`.
- Categoria: **Todos os outros tipos de app** (não é jogo, rede social nem app de notícias ou educação).
- Violência, medo, sexualidade, nudez, linguagem imprópria, humor grosseiro: **Não**.
- Apostas ou jogos de azar (simulados ou com dinheiro): **Não**.
- Substâncias controladas: **Sim para álcool** (o app mostra e permite encomendar bebida alcoólica das lojas, só para maiores de 18; tabaco e drogas: **Não**).
- Os usuários podem interagir ou trocar conteúdo? **Sim**: as lojas publicam fotos no Agora que os clientes veem. Não há chat nem mensagens entre usuários. Moderação a citar, se pedirem: denúncia em cada foto, alerta para a equipe do Taaki, remoção com motivo, contas de loja criadas só pela equipe e desativáveis.
- O app compartilha a localização física atual do usuário com outros usuários? **Não** (a loja recebe o endereço de entrega escolhido, não a posição ao vivo).
- O app permite comprar bens digitais? **Não** (só produtos físicos das lojas; o Pix e o cartão pelo Mercado Pago não são compras dentro do app).
- Acesso irrestrito à internet (navegador dentro do app)? **Não** (links de anúncios e o pagamento abrem no navegador do sistema).
- Resultado esperado: classificação mais alta por causa do álcool (no Brasil, em geral **18**).
- Bebida alcoólica: a política do Google Play permite vender álcool onde a lei permite, com restrição de idade. Medidas: o app pergunta "Você tem 18 anos ou mais?" antes da primeira bebida alcoólica na sacola, o pedido grava a declaração e a loja ou o entregador conferem documento com foto na entrega.

### 4.3 Público-alvo e conteúdo

- Faixas etárias do público-alvo: **só "18 anos ou mais"**. A política de privacidade diz que o app é destinado a maiores de 18 (`/privacidade-app`); os termos dizem isso só para a bebida alcoólica.
- O app pode atrair crianças sem querer? **Não.**
- Os anúncios não podem ser dirigidos a crianças (declaração obrigatória no cadastro de cada anúncio, na retaguarda).

### 4.4 Anúncios

- O app contém anúncios? **Sim.** Carrossel "Patrocinado" no Início e uma tela cheia depois do envio do pedido, de lojas e anunciantes locais, servidos pela própria API do Taaki. Sem SDK de anúncio de terceiros, sem ID de publicidade e iguais para todos (não personalizados).

### 4.5 ID de publicidade

- O app usa o ID de publicidade? **Não.** A permissão `com.google.android.gms.permission.AD_ID` está bloqueada no `app.config.js` (`blockedPermissions`) e nenhuma biblioteca a usa.

### 4.6 Acesso ao app (instruções para o revisor)

Marcar **"Todas ou algumas funcionalidades estão restritas"** e preencher os valores entre colchetes. Antes de enviar, conferir em produção: a loja dos revisores ativa, **escondida da vitrine**, com horário o dia todo, área de entrega e **motoboy próprio** (com os entregadores do Taaki o pedido do revisor é recusado por falta de entregador); o `PHONE_REVISOR` preenchido no Railway; o entregador marcado como "Conta de demonstração". Nunca informar a conta do ADMIN.

Português:

> O cardápio das lojas abre sem login. Para fazer um pedido: Perfil › Entrar com celular › número [NÚMERO DO REVISOR] › código [CÓDIGO] (não é enviado SMS para este número). Com essa conta aparece no início a loja de demonstração "[NOME DA LOJA]", escondida para os outros usuários. Monte a sacola, escolha o pagamento em dinheiro na entrega e envie: nada é cobrado.
> Dono de loja: Perfil › "Sou parceiro (loja ou entregador)" › e-mail [E-MAIL DO DONO] e senha [SENHA DO DONO]. Mostra o relatório do dia, os pedidos e o "+" para postar uma foto no Agora.
> Entregador: o mesmo caminho › e-mail [E-MAIL DO ENTREGADOR] e senha [SENHA DO ENTREGADOR]. Dá para ficar online ou offline e ver o extrato; a conta de demonstração não recebe chamados reais.

Inglês:

> Store menus open without login. To place an order: Profile (Perfil) › "Entrar com celular" (sign in with phone) › number [REVIEWER NUMBER] › code [CODE] (no SMS is sent to this number). With this account a demo store "[STORE NAME]", hidden from other users, appears on the home screen. Add items to the bag, choose cash on delivery ("Dinheiro") and send: nothing is charged.
> Store owner: Profile › "Sou parceiro (loja ou entregador)" (I'm a partner) › e-mail [OWNER E-MAIL] and password [OWNER PASSWORD]. It shows the daily report, the orders and the "+" to post a photo (Agora).
> Courier: same path › e-mail [COURIER E-MAIL] and password [COURIER PASSWORD]. The courier can go online or offline and see the earnings; the demo account does not receive real delivery requests.

### 4.7 Outras declarações do Console

- **Recursos financeiros**: o app não oferece recursos financeiros (o pagamento dos pedidos é pelo Mercado Pago, da loja).
- Apps de saúde, de governo e de notícias: **Não.**
- **Permissões sensíveis**: o app **não** declara localização em segundo plano, SMS ou chamadas, acesso a todos os arquivos, fotos e vídeos (`READ_MEDIA_IMAGES`/`READ_MEDIA_VIDEO`: a galeria usa o seletor do sistema), alarme exato (`SCHEDULE_EXACT_ALARM`/`USE_EXACT_ALARM`) nem intent em tela cheia (`USE_FULL_SCREEN_INTENT`). Nenhuma dessas declarações deve aparecer.
- **Serviço em primeiro plano**: só a `FOREGROUND_SERVICE` genérica (do WorkManager), sem tipo; o Console não deve pedir a declaração. Se pedir (por causa dos dois serviços de localização do expo-location, que o app não usa), não responder sem decidir: a correção é tirá-los do manifesto num build novo.
- Permissões que o usuário vê: localização (só com o app em uso, "Usar minha localização"), câmera (só o dono da loja, no Agora) e notificações.

### 4.8 Links do Console

- Política de privacidade: `https://api.taakidelivery.com.br/privacidade-app`.
- Exclusão de conta (Segurança dos dados): `https://api.taakidelivery.com.br/excluir-conta`.
- Site da ficha: `https://taakidelivery.com.br`.
- E-mail da ficha: o mesmo do `CONTATO_TITULAR_EMAIL`.
- **Nenhum link pode usar `cabana.managerpix.com.br`**: o domínio está desativado de propósito e responde como link quebrado.

## 5. App Store › Privacidade do app (rótulos)

App Store Connect › App › Privacidade do app:

- **Rastreamento**: **Não** (sem IDFA, sem SDK de terceiros, sem cruzar dados com outras empresas). Não precisa do pedido de permissão do App Tracking Transparency.
- **Dados vinculados a você** (todos ligados à conta):

| Categoria Apple | Dado | Finalidades |
|---|---|---|
| Informações de contato | Nome | Funcionalidade do app; Publicidade ou marketing do desenvolvedor* |
| Informações de contato | E-mail | Funcionalidade do app; Publicidade ou marketing do desenvolvedor* |
| Informações de contato | Número de telefone | Funcionalidade do app; Publicidade ou marketing do desenvolvedor* |
| Informações de contato | Endereço físico | Funcionalidade do app |
| Localização | Localização precisa (pino do endereço) | Funcionalidade do app |
| Identificadores | ID do usuário | Funcionalidade do app |
| Compras | Histórico de compras | Funcionalidade do app |
| Conteúdo do usuário | Outro conteúdo do usuário (observações; denúncia de foto do Agora) | Funcionalidade do app |
| Conteúdo do usuário | Fotos ou vídeos (só do dono da loja: fotos do Agora, vinculadas à loja e a quem postou; sem a localização nem os dados da câmera, descartados na redução) | Funcionalidade do app |
| Outros dados | Outros tipos de dados (IP e data/hora de login, renovação, pedido e exclusão: registro exigido pelo Marco Civil) | Funcionalidade do app (segurança e obrigação legal) |

\* Só com o consentimento de Perfil › Comunicações.

- **Denúncia de foto do Agora**: o motivo e o texto ficam sem identificar quem denunciou; o rascunho a mantém em "Outro conteúdo do usuário" (opção conservadora). Se a Apple aceitar, pode ir para "não vinculados".
- **Contas de parceiro** (dono de loja e entregador): nome, e-mail e telefone já estão nas linhas de "Informações de contato"; as fotos do dono, em "Fotos ou vídeos".
- **Dados não vinculados a você** (desde 2026-12-03): **Dados de uso › Dados de publicidade** (quantas vezes cada anúncio apareceu e foi tocado, só contagens somadas por anúncio e dia, sem nada da conta ou do aparelho), finalidade **Análise**.
- Os anúncios são próprios da plataforma e **não usam** dados do usuário para escolher o que mostrar: nada a declarar em "Publicidade de terceiros" nem em rastreamento.
- **URL da política de privacidade**: `https://api.taakidelivery.com.br/privacidade-app`.
- **Exclusão de conta**: dentro do app (exigência 5.1.1(v)), já feito; com conta Apple, o app revoga o "Entrar com Apple" se as variáveis `APPLE_*` estiverem no Railway.
- **Bebida alcoólica (desde 2026-12-13)**: no questionário de classificação, "Álcool, tabaco ou drogas: uso ou referências" = **frequente/intenso** ou a opção de venda de álcool, o que leva a **18+** (diretriz 1.4.3: venda de álcool exige restringir a idade; o app pergunta 18+ antes do primeiro pedido com álcool e o pedido grava a declaração). O resto como abaixo.
- **Classificação etária**: no questionário, conteúdo todo "nenhum", "Conteúdo gerado pelo usuário" = **sim** desde o Agora (as lojas postam fotos que os clientes veem; diretriz 1.2: denúncia em cada foto, remoção pela equipe com motivo, contas de loja criadas só pela equipe e desativáveis), "Anúncios" = sim.
- **Permissões (Agora)**: câmera ("O Taaki Delivery usa a câmera para você, dono da loja, tirar uma foto e postar no Agora da sua loja.") e fotos ("O Taaki Delivery acessa suas fotos só para você, dono da loja, escolher uma imagem e postar no Agora da sua loja."), só pedidas quando o dono toca no "+". Sem microfone.
- **Exclusão de conta dos parceiros**: as contas de loja e de entregador são criadas pela equipe, não pelo app; mesmo assim o login de parceiro tem o link "Pedir exclusão da conta" (`/excluir-conta`). Como a política e os termos dizem que o app é para maiores de 18, escolha a faixa **18+** na sobreposição de idade mínima (a Apple passou a ter 13+, 16+ e 18+), para ficar coerente com o texto.
- **Revisão**: em "Informações para a revisão", conta de teste (Apple ID de teste ou explicação de que o cardápio abre sem login) e a observação: "Pagamento feito na entrega, direto ao estabelecimento; o app não vende bens digitais" (evita a pergunta sobre compra dentro do app, diretriz 3.1.3(e)).

## 6. Textos da ficha

### Google Play

Texto revisado em 2026-12-16: vale com o Pix e o cartão pelo app ligados ou não, sem citar outra plataforma (nada de iPhone nem Apple na ficha do Android) e sem nomear cidades além de Abatiá.

**Nome do app** (até 30): `Taaki Delivery`

Embaixo do ícone do celular aparece só **"Taaki"** (`name` do `app.config.js`).

**Descrição curta** (até 80):

> Comida, bebida e outras lojas de Abatiá e região, entregues na sua casa.

**Descrição completa** (até 4000):

> O Taaki Delivery reúne as lojas de Abatiá e região num app só: restaurantes, lanchonetes, pizzarias, bebidas e outros comércios. Veja o cardápio de cada loja, monte sua sacola e receba em casa ou retire no balcão, quando a loja oferecer.
>
> COMO FUNCIONA
> • Escolha a loja: o início mostra quem está aberto agora e quando cada uma abre.
> • Monte a sacola, com observação em cada item ("sem cebola", "bem gelada").
> • Entre com sua conta Google ou com o número do seu celular (você recebe um código por SMS).
> • Escolha o endereço: o app mostra a taxa de entrega da loja para o seu bairro.
> • Envie e acompanhe a situação do pedido na aba Pedidos.
>
> PAGAMENTO
> Pague com Pix ou cartão pelo app, quando a loja aceitar, ou na entrega. O pagamento pelo app é feito pelo Mercado Pago: o app não guarda os dados do seu cartão.
>
> AGORA
> As lojas publicam fotos do dia no Agora: novidades, pratos prontos e promoções. Toque no círculo em volta da logo da loja para ver.
>
> PRÁTICO
> • Repita um pedido anterior com um toque.
> • Seus endereços ficam salvos para os próximos pedidos.
> • Frete grátis quando a loja oferece, com o quanto falta aparecendo na sacola.
> • Sem internet, o app mostra o último cardápio visto.
>
> BEBIDAS ALCOÓLICAS
> Vendidas só para maiores de 18 anos. A loja ou o entregador podem pedir um documento com foto na entrega.
>
> SEUS DADOS
> A loja recebe só o necessário para preparar e entregar o seu pedido (nome, telefone, endereço e itens). Você pode excluir sua conta pelo próprio app.
>
> Tem um comércio em Abatiá ou na região e quer entrar no app? Fale com a gente pelo contato da tela Sobre.

**Imagens**: ícone 512×512 = `app/assets/loja/icone-play-512.png`; destaque 1024×500 = `app/assets/loja/destaque-play-1024x500.png` (com a logo nova, gerados a partir de `shared/assets/brand/taaki-logo.svg` por `npm run marca -w shared`; subir os dois à mão na Play Console). Capturas de tela do celular: pelo menos 2 (vitrine com o carrossel, cardápio de uma loja, sacola, pedido enviado), 1080×1920 ou parecido, tiradas num celular real ou no emulador, **sem** a tela de login da Apple.

**Categoria**: Comidas e bebidas. **E-mail de contato**: o mesmo do `CONTATO_TITULAR_EMAIL`. **Site**: `https://taakidelivery.com.br`. **Política de privacidade**: `https://api.taakidelivery.com.br/privacidade-app`.

### App Store

- **Nome** (30): `Taaki Delivery`
- **Subtítulo** (30): `Abatiá e região na sua casa`
- **Palavras-chave** (100): `delivery,abatiá,região,lanche,pizza,marmita,bebida,restaurante,lanchonete,pedido,entrega,comida`
- **Texto promocional** (170): `Peça comida, bebida e mais dos comércios de Abatiá e região e pague na entrega, direto com a loja.`
- **Descrição**: a mesma do Google Play.
- **URL de suporte**: `https://api.taakidelivery.com.br/termos-app` (ou uma página de contato, quando houver).
- **Categoria**: Comida e bebida.
- Capturas: 6,9" (1320×2868) e 6,5" (1284×2778) no mínimo.
