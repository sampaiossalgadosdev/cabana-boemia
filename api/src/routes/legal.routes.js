import { Router } from 'express';
import { documento, escapar, responderPagina } from '../lib/paginaPublica.js';
import { CONTROLADOR, DOCUMENTOS_APP, emailDoTitular, identificacaoDoControlador } from '../lib/controlador.js';
import { RETENCAO_MESES } from '../services/registroAcesso.service.js';

/**
 * Política de privacidade e termos de uso do APP Taaki Delivery, em nome da
 * plataforma (controladora dos dados; ver lib/controlador.js). Páginas
 * públicas da API, fora do site (o site continua com /privacidade e /termos da
 * Cabana Boemia). São os links do app, do Play Console e da App Store.
 *
 * RASCUNHO: precisa de revisão jurídica antes da produção (ver CLAUDE.md).
 */
export const CAMINHO_PRIVACIDADE_APP = '/privacidade-app';
export const CAMINHO_TERMOS_APP = '/termos-app';

/**
 * Data de vigência dos dois textos. Mudou o texto: atualizar `DOCUMENTOS_APP`
 * (lib/controlador.js), versão e vigência: o app pede o aceite de novo.
 */
export const VIGENCIA = DOCUMENTOS_APP.vigencia;

/** Canal do titular: o e-mail (quando configurado) e o formulário de /excluir-conta. */
export function contatoHtml(email) {
  const linhaEmail = email
    ? `<li>E-mail: <a href="mailto:${escapar(email)}">${escapar(email)}</a></li>`
    : '';
  return `<ul>${linhaEmail}<li>Formulário em <a href="/excluir-conta">/excluir-conta</a> (exclusão da conta e outros pedidos sobre seus dados: escreva na observação).</li></ul>
  <p class="nota">Dúvidas sobre um pedido (atraso, troca, cancelamento) são com a loja, pelo WhatsApp que aparece na tela do pedido enviado.</p>`;
}

const rodape = (outro) => `Vigente desde ${VIGENCIA}. ${outro} · <a href="/excluir-conta">Excluir minha conta</a>`;

/** Bloco do controlador e do encarregado. */
function controladorHtml(c = CONTROLADOR) {
  const encarregado = c.pequenoPorte
    ? '<p>Como agente de tratamento de pequeno porte (Resolução CD/ANPD nº 2/2022), não há encarregado (DPO) nomeado: o canal de contato da seção "Contato" cumpre essa função.</p>'
    : '';
  return `<p>Controlador dos dados: <strong>${escapar(identificacaoDoControlador(c))}</strong>.</p>${encarregado}`;
}

export function paginaPrivacidade(email, c = CONTROLADOR, origem = undefined) {
  return documento({
    titulo: 'Política de privacidade',
    descricao:
      'Como o Taaki Delivery, app de pedidos das lojas de Abatiá-PR, coleta, usa e protege os seus dados pessoais, de acordo com a LGPD.',
    caminho: CAMINHO_PRIVACIDADE_APP,
    origem,
    rodape: rodape('<a href="/termos-app">Termos de uso</a>'),
    corpo: `
<section>
  <p>Esta política explica como o <strong>Taaki Delivery</strong>, plataforma de pedidos das lojas de Abatiá-PR, trata os seus dados pessoais no app Taaki Delivery. O Taaki Delivery é o <strong>controlador</strong> desses dados, nos termos da Lei Geral de Proteção de Dados (Lei 13.709/2018, LGPD).</p>
  ${controladorHtml(c)}
</section>
<section>
  <h2>1. Dados que coletamos</h2>
  <ul>
    <li><strong>Conta</strong>: nome e e-mail, recebidos do Google ou da Apple quando você entra com eles, ou o seu celular, quando você entra com o celular. Com a Apple, o e-mail pode ser um endereço de retransmissão criado por ela. Se a conta não tem e-mail, pedimos o e-mail uma vez quando você escolhe pagar pelo app (Pix ou cartão), porque o processador de pagamentos exige o e-mail de quem paga, e o guardamos na sua conta.</li>
    <li><strong>Celular</strong>, que você informa para receber o pedido e para entrar no app. Para confirmar que o número é seu, enviamos por SMS um código de 6 números; guardamos que o celular foi confirmado e quando. O código fica guardado só de forma embaralhada (não em texto), vale por 10 minutos e é apagado depois de usado ou vencido. Se o mesmo número já estiver confirmado em outra conta sua, as duas contas viram uma só.</li>
    <li><strong>Endereços de entrega</strong>: rua, número, complemento, ponto de referência e bairro.</li>
    <li><strong>Localização do endereço no mapa</strong> (latitude e longitude do pino), que você confirma no app: pela busca do endereço digitado, tocando ou arrastando o pino no mapa, ou pelo botão <strong>"Usar minha localização"</strong>. Nesse caso o app lê a localização do aparelho (GPS) <strong>uma vez, só quando você toca no botão</strong> e só com o app aberto, para posicionar o pino; nunca em segundo plano, e não guardamos o histórico de onde você esteve.</li>
    <li><strong>Histórico de pedidos</strong>: itens (com as escolhas de cada um), observações, valores, forma de pagamento, troco, data e hora, endereço (com a localização do pino no momento do pedido), loja e a distância da loja até o endereço.</li>
    <li><strong>Declaração de maioridade</strong>: nos pedidos com bebida alcoólica, a data e a hora em que você declarou ter 18 anos ou mais. O app também guarda, só no seu celular, que você já respondeu, para não perguntar de novo.</li>
    <li><strong>Registros de acesso</strong>: endereço IP e data e hora de quando você entra na conta, quando o app renova a sua sessão, quando envia um pedido e quando exclui a conta.</li>
    <li><strong>Seus aceites e escolhas</strong>: a versão destes documentos que você aceitou e quando, e se você quer receber ofertas e novidades (com data e endereço IP de cada escolha).</li>
    <li><strong>Identificador de notificação do aparelho</strong>, se você permitir as notificações: usado só para avisar sobre o andamento do seu pedido (aceito, recusado ou cancelado porque a loja não respondeu a tempo).</li>
  </ul>
  <p>Não coletamos a localização do aparelho em segundo plano, contatos nem dados de cartão, e do cliente não coletamos fotos (só as lojas publicam fotos, no Agora: ver a seção 5), e o app não usa identificador de publicidade nem rastreia você em outros apps ou sites. O pagamento pode ser feito pelo app (Pix ou cartão, pelo Mercado Pago) ou na entrega (em dinheiro ou, nas lojas com motoboy próprio, também na maquininha).</p>
</section>
<section>
  <h2>2. Para que usamos</h2>
  <ul>
    <li>Criar e manter a sua conta e identificar você nos próximos pedidos (execução do contrato).</li>
    <li>Enviar o pedido à loja, para ela preparar, entregar e falar com você sobre ele (execução do contrato).</li>
    <li>Mostrar o seu histórico e permitir repetir pedidos (execução do contrato).</li>
    <li>Marcar no mapa o lugar exato da entrega e calcular a distância da loja até o endereço, para a entrega chegar ao lugar certo (execução do contrato).</li>
    <li>Avisar você, por notificação no celular, sobre o andamento do pedido (execução do contrato).</li>
    <li>Receber o pagamento feito pelo app e conferir com o processador de pagamentos se ele foi aprovado, expirou ou foi devolvido (execução do contrato).</li>
    <li>Confirmar que o celular é seu, para entrar no app e para pedir, e fazer o cupom de lançamento e o frete grátis valerem uma vez por número (execução do contrato e legítimo interesse de prevenir fraude).</li>
    <li>Cumprir obrigações legais, como a guarda de registros de acesso e de registros fiscais e a proibição de vender bebida alcoólica a menores de 18 anos (obrigação legal).</li>
    <li>Proteger a plataforma contra fraude e abuso, por exemplo limitando tentativas de login (legítimo interesse).</li>
    <li>Guardar a prova do seu aceite destes documentos e das suas escolhas de comunicação (obrigação legal e exercício de direitos).</li>
    <li><strong>Somente se você autorizar</strong> (consentimento, opcional): enviar ofertas e novidades das lojas e do Taaki Delivery. Você liga ou desliga isso quando quiser em <strong>Perfil › Comunicações</strong>; desligar não afeta seus pedidos.</li>
  </ul>
  <p>Não vendemos seus dados e não os usamos para publicidade direcionada.</p>
</section>
<section>
  <h2>3. Com quem compartilhamos</h2>
  <ul>
    <li><strong>A loja do seu pedido</strong> recebe somente o seu <strong>nome, telefone, endereço de entrega e os itens do pedido</strong> (com a localização do endereço no mapa e a distância, as observações e a forma de pagamento escolhida), com o <strong>único fim de preparar e entregar aquele pedido</strong>. A loja <strong>não pode usar esses dados para nenhuma outra finalidade</strong>, como propaganda ou cadastro próprio.</li>
    <li><strong>Entregadores do Taaki</strong>: quando a loja usa os entregadores do Taaki, o entregador que aceitar o seu pedido recebe, depois do aceite, o seu <strong>nome, telefone e endereço de entrega</strong> (com complemento e ponto de referência), o valor a cobrar, o troco e a observação do pedido, com o único fim de buscar o pedido na loja e entregá-lo a você, inclusive para falar com você por ligação ou WhatsApp se precisar. Antes do aceite, os entregadores veem só a loja, o bairro e o valor da entrega. Os entregadores não podem usar esses dados para outra finalidade.</li>
    <li><strong>Google ou Apple</strong>, apenas para confirmar a sua identidade no login.</li>
    <li><strong>Envio do SMS (Comtele)</strong>: o código de confirmação do celular é enviado pela Comtele, empresa brasileira de envio de SMS, que recebe apenas o número do seu celular e a mensagem com o código (sem nome, e-mail, endereço ou pedidos).</li>
    <li><strong>Pagamento pelo app (Mercado Pago)</strong>: quando você paga com Pix ou cartão pelo app, o Mercado Pago, processador dos pagamentos, recebe o <strong>seu e-mail</strong>, o valor, o número do pedido e o nome da loja, para cobrar e confirmar o pagamento. Os dados do cartão você digita diretamente no Mercado Pago; nós não os recebemos nem guardamos. O Mercado Pago trata esses dados conforme a política de privacidade dele. Pagamentos feitos na entrega não passam pelo Mercado Pago.</li>
    <li><strong>Google (Google Maps Platform)</strong>, para mostrar o mapa no app, achar no mapa o endereço digitado (enviamos só rua, número, bairro e cidade, sem nome nem telefone) e calcular a distância pelas ruas entre a loja e o endereço (enviamos só as duas posições). O Google trata esses dados conforme a política de privacidade dele.</li>
    <li><strong>Serviço de notificações</strong>: o identificador do aparelho e o texto do aviso passam pelo serviço de notificações da Expo, nos Estados Unidos, que entrega pelo Google (Android) ou pela Apple (iPhone).</li>
    <li><strong>Hospedagem</strong>: os dados ficam em servidores da Railway (Railway Corporation) nos <strong>Estados Unidos</strong> (região US East). Isso é uma <strong>transferência internacional de dados</strong>, feita para executar o contrato com você e com as garantias do art. 33 da LGPD (contrato com o provedor, que se obriga a proteger os dados, comunicação criptografada e acesso restrito).</li>
    <li><strong>Autoridades</strong>, quando houver obrigação legal ou ordem judicial.</li>
  </ul>
</section>
<section>
  <h2>4. Anúncios</h2>
  <p>O app mostra anúncios marcados como <strong>"Patrocinado"</strong>, de lojas ou de outros anunciantes: no início do app e numa tela cheia logo depois que você envia um pedido (o pedido já está registrado quando o anúncio aparece). Os anúncios são os mesmos para todos: <strong>não usamos seus dados para escolher anúncios</strong> e <strong>nenhum dado seu é enviado aos anunciantes</strong>.</p>
  <p>Para mostrar resultados aos anunciantes, o app conta quantas vezes cada anúncio apareceu na tela (por pelo menos 1 segundo) e quantas vezes foi tocado. São <strong>só contagens somadas por anúncio e por dia</strong>: não guardamos quem viu ou tocou, nem a sua conta, o seu aparelho, o seu endereço IP ou a sua localização junto com essas contagens, e elas não servem para identificar ninguém.</p>
  <p>Tocar num anúncio abre o WhatsApp do anunciante (com uma mensagem já escrita, que você decide se envia), a loja no app ou o site do anunciante. Fora do app vale a política de privacidade do serviço aberto; no WhatsApp, a conversa é entre você e o anunciante. Não aceitamos anúncios dirigidos a crianças.</p>
</section>
<section>
  <h2>5. Fotos das lojas (Agora), denúncias e parceiros</h2>
  <p><strong>Fotos do Agora.</strong> As lojas podem publicar fotos no Agora, que ficam visíveis a todos os usuários do app por 24 horas. As fotos são enviadas pelo dono da loja, que é responsável pelo conteúdo. A foto é reduzida no aparelho antes do envio e não guardamos os dados de localização ou do aparelho que vêm na foto (os metadados são descartados na redução).</p>
  <p><strong>Denúncias.</strong> Você pode denunciar uma foto do Agora. Guardamos o motivo escolhido e o texto que você escrever, sem identificar quem denunciou. A equipe do Taaki confere a denúncia e pode remover a foto. Uma foto denunciada ou removida fica guardada por até 30 dias depois de sair do ar, só para consulta da equipe, e depois é apagada. Fotos sem denúncia são apagadas quando saem do ar.</p>
  <p><strong>Visualizações do Agora.</strong> Para mostrar ao dono da loja quantas pessoas viram cada foto, o app conta uma visualização por aparelho quando a foto fica na tela por pelo menos 1 segundo. O próprio celular lembra quais fotos já contou; para nós vai só o aviso de que a foto foi vista, sem a sua conta, o seu aparelho, o seu endereço IP ou a sua localização. Guardamos <strong>só o total de cada foto</strong>, que só o dono da loja vê e que é apagado junto com a foto.</p>
  <p><strong>Parceiros.</strong> Para donos de loja e entregadores, tratamos o nome, o e-mail e a senha (guardada só cifrada) da conta criada pela equipe do Taaki, os registros de acesso e, no caso do dono, as fotos que ele publica. Para pedir a exclusão de uma conta de parceiro, use o formulário de exclusão de conta.</p>
  <p><strong>Entregadores.</strong> Do entregador, a equipe do Taaki cadastra também o celular, a chave Pix (para o pagamento das entregas), a data de nascimento, a categoria da CNH e a data da primeira habilitação, e se ele fez o curso de motofrete e tem o colete (exigências da Lei 12.009/2009). No app guardamos quando ele fica online ou offline, os pedidos que aceitou, recusou e entregou, os valores ganhos e os pagamentos feitos a ele, e o identificador de notificação do aparelho dele, para avisar dos pedidos disponíveis. A loja do pedido vê o nome e o celular do entregador que aceitou.</p>
</section>
<section>
  <h2>6. Por quanto tempo guardamos</h2>
  <ul>
    <li><strong>Conta, telefone e endereços</strong> (com a localização no mapa): enquanto a conta existir. Ao excluir, são apagados na hora (pelo app) ou em até 15 dias (pelo formulário).</li>
    <li><strong>Pedidos</strong>: valores, itens e datas pelo prazo exigido pela legislação fiscal e de defesa do consumidor. Se você excluir a conta, os pedidos ficam <strong>sem</strong> seu nome, telefone, endereço e localização.</li>
    <li><strong>Registros de acesso</strong>: ${RETENCAO_MESES} meses, como exige o Marco Civil da Internet (Lei 12.965/2014, art. 15), mesmo depois da exclusão da conta. Passado esse prazo, são apagados automaticamente.</li>
    <li><strong>Aceites e escolhas de comunicação</strong>: enquanto a conta existir; são apagados com ela.</li>
    <li><strong>Identificador de notificação</strong>: até você sair da conta neste aparelho, sair de todos os aparelhos ou excluir a conta. O do aparelho do entregador, até ele sair do app.</li>
    <li><strong>Códigos derivados do celular</strong>: para que o cupom de lançamento e a campanha de frete grátis valham uma vez por número, e para manter a marca de "só pagamento online" (depois de uma entrega em que o cliente não atendeu), guardamos um código irreversível do número (não o número), que <strong>continua guardado depois da exclusão da conta</strong>, sem ligação com nome, e-mail ou endereço. O número não pode ser obtido a partir dele.</li>
    <li><strong>Pedidos de exclusão feitos pelo formulário</strong>: até serem atendidos e pelo tempo necessário para comprovar o atendimento.</li>
  </ul>
</section>
<section>
  <h2>7. Seus direitos</h2>
  <p>Pela LGPD (art. 18), você pode pedir: confirmação de que tratamos seus dados; acesso a eles; correção de dados incompletos ou errados (nome, telefone e endereços também se corrigem no app, em Perfil); anonimização, bloqueio ou eliminação de dados desnecessários; portabilidade; informação sobre com quem compartilhamos; eliminação dos dados e revogação do consentimento, quando for o caso. Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).</p>
</section>
<section>
  <h2>8. Como excluir sua conta</h2>
  <ul>
    <li>No app: <strong>Perfil › Excluir minha conta</strong>. A exclusão é imediata. Se um pedido seu ainda está sendo preparado ou entregue (feito nas últimas 3 horas), ela fica liberada quando ele for entregue ou 3 horas depois do pedido.</li>
    <li>Sem o app: pelo formulário em <a href="/excluir-conta">/excluir-conta</a>.</li>
  </ul>
</section>
<section>
  <h2>9. Segurança</h2>
  <p>A comunicação entre o app e os servidores é criptografada (HTTPS). A sessão fica guardada na área segura do aparelho (Keychain no iPhone, Keystore no Android). O acesso aos dados é restrito a quem precisa deles para operar a plataforma e as lojas.</p>
</section>
<section>
  <h2>10. Crianças</h2>
  <p>O app é destinado a maiores de 18 anos. A venda de bebida alcoólica é proibida para menores de 18 anos: antes do primeiro pedido com bebida alcoólica o app pergunta se você tem 18 anos ou mais, e o entregador ou a loja podem pedir um documento com foto na entrega.</p>
</section>
<section>
  <h2>11. Contato</h2>
  ${contatoHtml(email)}
</section>
<section>
  <h2>12. Mudanças nesta política</h2>
  <p>Se esta política mudar, a nova versão será publicada aqui com a nova data de vigência, e o app pedirá que você leia e aceite a nova versão antes de continuar.</p>
</section>`,
  });
}

export function paginaTermos(email, c = CONTROLADOR, origem = undefined) {
  return documento({
    titulo: 'Termos de uso',
    descricao:
      'Regras de uso do app Taaki Delivery: conta, pedidos às lojas de Abatiá-PR, pagamento, cancelamento e responsabilidades da plataforma e das lojas.',
    caminho: CAMINHO_TERMOS_APP,
    origem,
    rodape: rodape('<a href="/privacidade-app">Política de privacidade</a>'),
    corpo: `
<section>
  <p>Estes termos valem para o uso do app <strong>Taaki Delivery</strong>, plataforma que reúne o cardápio de lojas de Abatiá-PR e envia os seus pedidos a elas. Ao usar o app, você concorda com estes termos e com a <a href="/privacidade-app">política de privacidade</a>.</p>
  <p>Responsável pela plataforma: <strong>${escapar(identificacaoDoControlador(c))}</strong>.</p>
</section>
<section>
  <h2>1. O que é a plataforma</h2>
  <p>O Taaki Delivery intermedeia o pedido entre você e a loja. <strong>Cada loja é responsável</strong> pelos produtos, preços, preparo, entrega, troca e emissão de documentos fiscais dos pedidos feitos a ela. A loja recebe só os dados necessários para preparar e entregar o pedido e não pode usá-los para outra finalidade.</p>
</section>
<section>
  <h2>2. Conta</h2>
  <ul>
    <li>Para pedir, você entra com Google ou Apple e informa um celular válido.</li>
    <li>Mantenha seus dados de contato e endereços corretos: a loja usa esses dados para entregar.</li>
    <li>Você pode excluir a conta quando quiser (Perfil › Excluir minha conta, ou <a href="/excluir-conta">/excluir-conta</a>).</li>
  </ul>
</section>
<section>
  <h2>3. Pedidos</h2>
  <ul>
    <li>O cardápio, os preços e a disponibilidade são da loja e podem mudar. O total é conferido no envio: se algum preço mudou, o app avisa e pede nova confirmação antes de criar o pedido.</li>
    <li>O pedido está feito quando o app mostra "Pedido nº … recebido!" ou, nas lojas que confirmam cada pedido, quando a loja aceita. Essas lojas têm até 15 minutos para aceitar; se recusarem (com o motivo) ou não responderem nesse prazo, o pedido é cancelado e o valor pago pelo app volta integralmente pelo Mercado Pago. O tempo de entrega informado é uma estimativa.</li>
    <li>Pedidos só são aceitos no horário de funcionamento da loja e enquanto houver estoque.</li>
    <li><strong>Bebida alcoólica</strong> só é vendida para maiores de 18 anos. Ao pedir, você declara ter 18 anos ou mais; o entregador ou a loja podem pedir um documento com foto na entrega e não entregar a bebida se a idade não for comprovada.</li>
  </ul>
</section>
<section>
  <h2>4. Pagamento</h2>
  <p>O pagamento pode ser feito <strong>pelo app</strong> (Pix ou cartão, pelo Mercado Pago, na hora do pedido) ou <strong>na entrega</strong> (em dinheiro ou, nas lojas com motoboy próprio, também na maquininha), pelo valor confirmado no app. Os dados do cartão são digitados no Mercado Pago: a plataforma não os recebe nem guarda.</p>
</section>
<section>
  <h2>5. Cancelamento</h2>
  <p>Para cancelar, fale com a loja pelo WhatsApp (o link aparece na tela do pedido enviado). O cancelamento depende de o pedido ainda não ter saído para entrega.</p>
</section>
<section>
  <h2>6. Uso adequado</h2>
  <p>Não é permitido fazer pedidos falsos, usar dados de outra pessoa ou tentar burlar o funcionamento do app. Nesses casos a conta pode ser bloqueada.</p>
  <p><strong>Conteúdo publicado pelas lojas.</strong> A loja é responsável pelas fotos que publica no Agora. É proibido publicar conteúdo ilegal, ofensivo, enganoso, sexual, violento, que viole direitos de terceiros ou que não tenha relação com a loja. A equipe do Taaki pode remover qualquer foto e suspender a conta da loja que descumprir estas regras. Se você vir uma foto imprópria, use o botão "Denunciar" na própria foto.</p>
</section>
<section>
  <h2>7. Anúncios e comunicações</h2>
  <p>O app pode mostrar anúncios, sempre identificados como "Patrocinado", inclusive numa tela cheia depois do envio do pedido, que pode ser fechada depois de alguns segundos e não altera o pedido. O anunciante é o responsável pelo que anuncia; a oferta de uma loja anunciada vale nas condições do cardápio dela no app. Ofertas e novidades por mensagem só são enviadas se você autorizar em Perfil › Comunicações, e você pode desligar quando quiser.</p>
</section>
<section>
  <h2>8. Disponibilidade</h2>
  <p>O app pode ficar fora do ar para manutenção ou por falhas de rede. Sem conexão, o app mostra o último cardápio salvo, mas não envia pedidos.</p>
</section>
<section>
  <h2>9. Mudanças nestes termos</h2>
  <p>Se os termos mudarem, a nova versão será publicada aqui com a nova data de vigência, e o app pedirá o seu aceite antes de continuar. Se não concordar, você pode sair da conta ou excluí-la.</p>
</section>
<section>
  <h2>10. Lei aplicável</h2>
  <p>Valem as leis brasileiras, em especial o Código de Defesa do Consumidor. Fica eleito o foro do domicílio do consumidor.</p>
</section>
<section>
  <h2>11. Contato</h2>
  ${contatoHtml(email)}
</section>`,
  });
}

/** `origem` = https://<domínio principal do Taaki> (canonical e link do início). */
export function criarRotasLegais({ email = emailDoTitular(), origem = undefined } = {}) {
  const r = Router();
  r.get(CAMINHO_PRIVACIDADE_APP, (req, res) => responderPagina(res, 200, paginaPrivacidade(email, CONTROLADOR, origem), { indexar: true }));
  r.get(CAMINHO_TERMOS_APP, (req, res) => responderPagina(res, 200, paginaTermos(email, CONTROLADOR, origem), { indexar: true }));
  return r;
}
