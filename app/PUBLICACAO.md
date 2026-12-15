# Publicar o app Taaki Delivery (Google Play e App Store)

Passo a passo de build, envio, versão e dos formulários de privacidade das lojas. O login (Google Cloud, Apple, chaves) está em [`CONFIGURACAO_LOGIN.md`](CONFIGURACAO_LOGIN.md) e o mapa (chaves do Google Maps) em [`CONFIGURACAO_MAPAS.md`](CONFIGURACAO_MAPAS.md); faça os dois antes do envio.

> As respostas de privacidade abaixo são um **rascunho baseado no que o código coleta hoje** (versão 1.0.0, versionCode 5: inclui a **localização precisa** do pino do endereço e, desde 2026-12-03, as **contagens dos anúncios** e, desde 2026-12-04, as **fotos do Agora** postadas pelo dono da loja, as **denúncias** dessas fotos e as **contas de parceiro**). A política e os termos com o Agora estão publicados desde **4 de dezembro de 2026** (`DOCUMENTOS_APP.versao` `2026-12-04`: todo cliente aceita de novo no app); a revisão jurídica do texto inteiro continua pendente. Se o app passar a coletar outra coisa (notificações, analytics, SDK de anúncio, localização em segundo plano), refaça os dois formulários **e** a política de privacidade (`/privacidade-app`, versão nova em `api/src/lib/controlador.js › DOCUMENTOS_APP`).

## 1. Versão (regra)

`app.config.js`, com `appVersionSource: local` no `eas.json` (o número vem do arquivo, não do EAS):

| Campo | O que é | Quando muda |
|---|---|---|
| `version` (hoje `1.0.0`) | versão que o cliente vê | a cada versão publicada (0.3.1 correção, 0.4.0 novidade) |
| `android.versionCode` (hoje `5`) | número interno do Play | **+1 a cada AAB enviado ao Play**, mesmo que o anterior tenha sido recusado ou só testado. O Play recusa número repetido ou menor. Nunca volta. |
| `ios.buildNumber` (hoje `"5"`) | número interno da App Store | **+1 a cada build enviado à App Store Connect** (mesma regra) |

Mude os três no mesmo commit (`chore(app): versão X (versionCode N, buildNumber N)`), junto com `"version"` do `app/package.json`.

Histórico: 1 = primeiro teste, 2 = multi-loja (0.2.0), 3 = anúncios, aceite e Sobre (0.3.0), 4 = código do erro no login com Google e manifesto (tela retrato e Wi-Fi não obrigatórios, sem AD_ID), 5 = pino do endereço no mapa e "Usar minha localização" (permissão de localização só com o app em uso; precisa da chave `GOOGLE_MAPS_ANDROID_KEY` no EAS) e o **controle de atualizações** (primeiro build com ele), publicado como 1.0.0, a versão do lançamento (OK do dono em 2026-12-15; no App Store Connect a versão também é 1.0.0).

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

## 4. Google Play › Segurança dos dados (rascunho)

**Visão geral**

| Pergunta | Resposta |
|---|---|
| O app coleta ou compartilha dados do usuário? | Sim |
| Todos os dados são criptografados em trânsito? | Sim (só HTTPS) |
| Oferece um jeito de pedir a exclusão dos dados? | Sim: no app (Perfil › Excluir minha conta) e em `https://api.taakidelivery.com.br/excluir-conta` |
| O app contém anúncios? (pergunta separada, em "Anúncios") | **Sim**: carrossel "Patrocinado" no Início e tela cheia depois do pedido. Sem SDK de anúncio, sem ID de publicidade, igual para todos |

**Tipos de dados**

| Tipo (categoria do Play) | Coletado | Compartilhado | Obrigatório? | Finalidades |
|---|---|---|---|---|
| Informações pessoais › Nome | Sim | Sim (a loja do pedido) | Obrigatório | Funcionalidade do app; Gerenciamento da conta; Publicidade ou marketing* |
| Informações pessoais › Endereço de e-mail | Sim | Não | Obrigatório | Gerenciamento da conta; Publicidade ou marketing* |
| Informações pessoais › IDs do usuário | Sim (id da conta, id do Google/Apple) | Não | Obrigatório | Gerenciamento da conta; Prevenção de fraude e segurança |
| Informações pessoais › Endereço | Sim | Sim (a loja do pedido) | Obrigatório | Funcionalidade do app |
| Local › Local aproximado | Sim (mesmo pino, quando a pessoa escolhe "aproximada" no Android 12+) | Sim (a loja do pedido) | Opcional | Funcionalidade do app |
| Local › Local exato | Sim (pino do endereço: busca, toque/arrasto no mapa ou "Usar minha localização", só ao tocar e com o app aberto) | Sim (a loja do pedido) | Opcional | Funcionalidade do app |
| Informações pessoais › Número de telefone | Sim | Sim (a loja do pedido) | Obrigatório | Funcionalidade do app; Publicidade ou marketing* |
| Informações financeiras › Histórico de compras | Sim (pedidos: itens, valores, forma de pagamento) | Sim (a loja do pedido) | Obrigatório | Funcionalidade do app |
| Mensagens/Conteúdo › Outro conteúdo gerado pelo usuário | Sim (observações do item e do pedido; a denúncia de uma foto do Agora: motivo e texto opcional, **sem** quem denunciou) | Sim (a loja do pedido) | Opcional | Funcionalidade do app |
| Fotos e vídeos › Fotos | Sim (desde o lote do login de parceiro: **só do dono da loja**, as fotos que ele posta no Agora pela área da loja; 24 h no ar, guardadas 30 dias se denunciadas ou removidas) | Não (aparecem para os clientes dentro do app, não vão a terceiros) | Opcional | Funcionalidade do app |
| Atividade no app › Interações no app | Sim (desde 2026-12-03: quantas vezes cada anúncio apareceu por 1 s ou mais e foi tocado, **só contagens somadas** por anúncio, dia e local, sem conta, aparelho, IP nem localização) | Não (o anunciante recebe só os números somados, que não são dado de ninguém) | Obrigatório (contado sozinho; não há como desligar) | Publicidade ou marketing (medir o desempenho dos anúncios); Análise |

\* Só para quem ligou **Perfil › Comunicações** (opcional, desligado por padrão). Hoje o app não envia mensagens de marketing; deixe marcado para não precisar refazer o formulário quando enviar.

Observações para decidir com calma:

- **"Compartilhado" com a loja**: o Play não conta como compartilhamento o que vai a um terceiro por ação do usuário quando ele espera isso (fazer o pedido numa loja). Mesmo assim, o rascunho marca "compartilhado" para nome, telefone, endereço, compras e observações: é a opção conservadora (declarar a mais não gera problema; declarar a menos, sim).
- **Endereço IP e data/hora** (registros de acesso do Marco Civil, guardados 6 meses): o Play não tem um tipo "endereço IP". Como o app **não** deduz localização pelo IP, não marque "Localização aproximada". Se o Google questionar, a finalidade é "Prevenção de fraude, segurança e conformidade".
- **Localização** (versionCode 5): marque **Local exato**, coletado, **opcional** (o endereço funciona sem pino), finalidade **Funcionalidade do app**. Marque também **Local aproximado** com as mesmas respostas: no Android 12+ a pessoa pode escolher "aproximada" no pedido de permissão e essa posição vira o pino (opção conservadora, como a do "compartilhado"). Na pergunta sobre localização em segundo plano: **não** (o app bloqueia `ACCESS_BACKGROUND_LOCATION`). O Google Maps Platform recebe o texto do endereço e as posições como **prestador de serviço** (processa em nome do app), o que o Play não conta como compartilhamento.
- **Não coletados**: localização em segundo plano, contatos, fotos do cliente (só o dono da loja envia fotos, no Agora), arquivos, áudio, saúde, dados de cartão, identificadores do aparelho/ID de publicidade, histórico de navegação, diagnósticos/falhas (não há Crashlytics nem analytics), outras atividades no app (telas visitadas, buscas).
- **Métricas dos anúncios** (2026-12-03): o app manda à API só "anúncio X, dia Y, carrossel ou tela cheia: N exibições, M cliques", em lote. O servidor não guarda nada de quem mandou (nem a conta, nem o IP; o IP só passa pelo limite de envios na memória). Mesmo assim, o rascunho declara **Interações no app** como coletado: é a opção conservadora (os números saem do aparelho), como a do "compartilhado" com a loja. Se o Google aceitar que dados agregados e anônimos não precisam ser declarados, dá para tirar; declarar a mais não gera problema.
- **Login com Google/Apple**: os provedores recebem só o pedido de login; não é compartilhamento pelo app.
- **Fotos do Agora** (2026-12-04): marque **Fotos e vídeos › Fotos** como coletado, **opcional** (só quem é dono de loja posta, e só se quiser), finalidade **Funcionalidade do app**, **não** compartilhado (as fotos aparecem para os clientes dentro do próprio app; não vão a terceiros). A foto é reduzida e recomprimida no aparelho, então a localização e os dados da câmera (EXIF) não chegam ao servidor: **não** marque localização por causa das fotos. Guarda: 24 h no ar; denunciada ou removida, até 30 dias depois de sair do ar; sem denúncia, apagada ao sair do ar.
- **Denúncias** (2026-12-04): o motivo e o texto opcional (até 300 caracteres) entram em **Mensagens/Conteúdo › Outro conteúdo gerado pelo usuário** (já na tabela). Não guardamos quem denunciou (nem conta, nem aparelho, nem IP), então não é dado vinculado a ninguém; o texto livre pode conter algo que a pessoa escreveu, por isso fica declarado.
- **Contas de parceiro** (dono de loja e entregador, 2026-12-04): nome e e-mail já estão em **Informações pessoais › Nome** e **Endereço de e-mail**; a senha não é um tipo de dado do Play (credencial de login, guardada só cifrada). O entregador também tem o telefone e o token de notificação do aparelho (para o chamado): o telefone já está declarado; o token de push é identificador do app para entregar a notificação, não do aparelho para publicidade, e não precisa de linha própria (se o Google pedir, **IDs do aparelho ou outros IDs**, Funcionalidade do app, não compartilhado).
- **Câmera e galeria** (Agora): o Play não pergunta sobre a permissão de câmera no formulário de dados, mas a ficha deve citar que o dono da loja pode postar fotos (texto da seção 6). A galeria usa o seletor do sistema (sem permissão de fotos no Android 13+).

**Outros formulários do Play Console**

- **Público-alvo**: 18 anos ou mais (a política diz que o app é para maiores de 18). Não marque faixas infantis: o app não é para crianças e os anúncios não podem ser dirigidos a elas (declaração obrigatória no cadastro do anúncio).
- **Anúncios**: "Sim, meu app contém anúncios".
- **Classificação de conteúdo** (questionário IARC): categoria "Todos os outros tipos de app"; sem violência, sexo, linguagem, drogas; **sem** compras no app (o pagamento é na entrega); usuários **não** interagem entre si; compartilha dados com terceiros (a loja) = sim; anúncios = sim.
- **Acesso ao app**: as telas de pedido exigem login. Crie uma conta Google de teste para o revisor, ou explique: "O cardápio de todas as lojas abre sem login. Para pedir, toque em Continuar com Google".
- **Contas de demonstração (login de parceiro, decisão do dono 2026-12-03)**: informar nas instruções de acesso do Play e nas "Informações para a revisão" da Apple:
  - **Cliente**: o número do `PHONE_REVISOR` com o código fixo (Perfil › Entrar com celular).
  - **Dono de loja**: e-mail e senha do dono da **loja escondida dos revisores** (Lojas › "Escondida da vitrine": não aparece na vitrine; criar a loja, o dono e um cardápio pequeno pela retaguarda). Caminho: Perfil › "Sou parceiro (loja ou entregador)". Mostra o Início com o relatório do dia, os Pedidos (só leitura) e o "+" do Agora.
  - **Entregador**: um entregador de demonstração (retaguarda › Entregadores), pelo mesmo "Sou parceiro".
  - Nunca a conta do ADMIN.
- **Bebida alcoólica (desde 2026-12-13)**: as lojas podem vender bebida alcoólica pelo app (categoria marcada "+18" na retaguarda). No questionário IARC, responder **sim** em "o app permite comprar/encomendar álcool" (ou "refere-se a álcool"): a classificação sobe (no Brasil, em geral 18 anos). Medidas a citar: o app pergunta "Você tem 18 anos ou mais?" antes do primeiro pedido com bebida alcoólica, o pedido grava a declaração e o entregador/a loja conferem documento com foto na entrega. Conferir também a política do Google Play para "Bebidas alcoólicas" (vendas de álcool são permitidas onde a lei permite, com restrição de idade).
- **Conteúdo gerado pelo usuário (Agora)**: no questionário de classificação, "os usuários compartilham conteúdo" = **sim** (as lojas postam fotos que os clientes veem). Medidas a citar: o cliente denuncia cada foto (motivo e texto), a denúncia vira alerta para a equipe do Taaki, que remove com motivo; a loja que abusa tem o dono desativado (retaguarda › Lojas) e a loja inativada. Contas de loja não se criam pelo app: só a equipe do Taaki cria.
- **Política de privacidade**: `https://api.taakidelivery.com.br/privacidade-app`. (A ficha atual da Play Console ainda pode estar com os links de `cabana.managerpix.com.br`: trocar política e exclusão de conta pelos do domínio do Taaki.)
- **App de serviços financeiros / saúde / governo / notícias**: não.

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

**Nome do app** (até 30): `Taaki Delivery`

Embaixo do ícone do celular aparece só **"Taaki"** (`name` do `app.config.js`).

**Descrição curta** (até 80):

> Comida, bebida e outros comércios de Abatiá e região. Pague na entrega.

**Descrição completa** (até 4000):

> O Taaki Delivery reúne os comércios de Abatiá e das cidades vizinhas num app só: restaurantes, lanchonetes, pizzarias, bebidas e outras lojas da região. Veja o cardápio de cada loja, monte sua sacola e receba em casa. O pagamento é feito na entrega, direto com a loja.
>
> COMO FUNCIONA
> • Escolha a loja: o início mostra quem está aberto agora e quando cada uma abre.
> • Monte a sacola, com observação em cada item ("sem cebola", "bem gelada").
> • Entre com sua conta Google (ou Apple, no iPhone) e informe seu celular.
> • Escolha o endereço: o app mostra a taxa de entrega de cada loja para o seu bairro.
> • Envie e acompanhe o número do pedido e a previsão de entrega.
>
> PRÁTICO
> • Repita o último pedido com um toque.
> • Seus endereços ficam salvos para os próximos pedidos.
> • Frete grátis quando a loja oferece, com o quanto falta aparecendo na sacola.
> • Sem internet, o app mostra o último cardápio visto.
>
> PAGAMENTO NA ENTREGA
> O app não pede dados de pagamento. Você paga a loja quando o pedido chega, numa das formas que ela aceita. Para cancelar, fale com a loja pelo WhatsApp: o link aparece na tela do pedido.
>
> SEUS DADOS
> A loja recebe só o necessário para preparar e entregar o seu pedido (nome, telefone, endereço e itens). Receber ofertas é opcional e pode ser desligado no Perfil. Você pode excluir sua conta pelo próprio app.
>
> Tem um comércio em Abatiá ou na região e quer entrar no app? Fale com a gente pelo contato da tela Sobre.

**Imagens**: ícone 512×512 = `app/assets/loja/icone-play-512.png`; destaque 1024×500 = `app/assets/loja/destaque-play-1024x500.png` (com a logo nova, gerados a partir de `shared/assets/brand/taaki-logo.svg` por `npm run marca -w shared`; subir os dois à mão na Play Console). Capturas de tela do celular: pelo menos 2 (vitrine com o carrossel, cardápio de uma loja, sacola, pedido enviado), 1080×1920 ou parecido, tiradas num celular real ou no emulador.

**Categoria**: Comidas e bebidas. **E-mail de contato**: o mesmo do `CONTATO_TITULAR_EMAIL`.

### App Store

- **Nome** (30): `Taaki Delivery`
- **Subtítulo** (30): `Abatiá e região na sua casa`
- **Palavras-chave** (100): `delivery,abatiá,região,lanche,pizza,marmita,bebida,restaurante,lanchonete,pedido,entrega,comida`
- **Texto promocional** (170): `Peça comida, bebida e mais dos comércios de Abatiá e região e pague na entrega, direto com a loja.`
- **Descrição**: a mesma do Google Play.
- **URL de suporte**: `https://api.taakidelivery.com.br/termos-app` (ou uma página de contato, quando houver).
- **Categoria**: Comida e bebida.
- Capturas: 6,9" (1320×2868) e 6,5" (1284×2778) no mínimo.
