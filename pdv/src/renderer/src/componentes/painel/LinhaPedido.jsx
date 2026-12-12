import { IconeMais, IconeStatus } from '../Icones.jsx';
import { formatarDataHora, formatarPreco, formatarTelefone, NOME_PAGAMENTO } from '../../lib/formatar.js';
import {
  aceiteAtrasado,
  aguardandoAceite,
  textoDoAceite,
  avisoDoPedido,
  estaAberto,
  faixaPagoOnline,
  minutosDeAtraso,
  minutosSemAceite,
  precisaAceite,
  seloEstorno,
  textoDoChamado,
  seloPagoOnline,
  seloOrigem,
  STATUS,
  textoRegistro,
  tituloDoPedido,
} from '../../lib/painel.js';
import { textoDistancia } from '@restaurante/shared/cupom';

/** Uma linha da lista "Entregas/Encomendas". O botão à direita abre as opções do pedido. */
export function LinhaPedido({ pedido, agora, novo, aoAbrir, aoVer }) {
  const status = STATUS[pedido.status] ?? { rotulo: pedido.status, classe: 'aberto' };
  const atraso = minutosDeAtraso(pedido, agora);
  const registrado = textoRegistro(pedido);
  const selo = seloOrigem(pedido);
  const faixa = faixaPagoOnline(pedido);
  const estorno = seloEstorno(pedido);
  const semAceite = precisaAceite(pedido);
  const atrasadoNoAceite = aceiteAtrasado(pedido, agora);
  const chamado = textoDoChamado(pedido, agora);
  const avisoFinal = avisoDoPedido(pedido);
  // Aceite manual: destaque até a loja aceitar ou recusar (o som toca a cada minuto).
  const esperando = aguardandoAceite(pedido);

  return (
    <li className={`linha-pedido ${novo ? 'linha-pedido--novo' : ''} ${atrasadoNoAceite ? 'linha-pedido--sem-aceite' : ''} ${esperando ? 'linha-pedido--aguardando-aceite' : ''}`}
      onPointerDown={novo ? aoVer : undefined}>
      <div className="linha-pedido__info">
        <p className="linha-pedido__titulo">
          {tituloDoPedido(pedido)}
          {selo && <span className={`selo selo--${selo.classe}`}>{selo.texto}</span>}
          {novo && <span className="selo selo--novo">Novo</span>}
        </p>
        <p className={`status-pedido status-pedido--${status.classe}`}>
          <IconeStatus status={status.classe} /> {status.rotulo}
          {pedido.pagoEm && <span className="selo selo--pago">Pago · {NOME_PAGAMENTO[pedido.formaPagamento]}</span>}
          {seloPagoOnline(pedido) && <span className="selo selo--pago">{seloPagoOnline(pedido)}</span>}
          {estorno && <span className="selo selo--estorno">{estorno}</span>}
        </p>
        {faixa && <p className="faixa-online">{faixa}</p>}
        {chamado && <p className={`chamado-entregador chamado-entregador--${chamado.classe}`}>{chamado.texto}</p>}
        {avisoFinal && <p className={`chamado-entregador chamado-entregador--${avisoFinal.classe}`}>{avisoFinal.texto}</p>}
        {esperando && <p className="aviso-aceite aviso-aceite--manual">{textoDoAceite(pedido, agora)}</p>}
        {semAceite && (
          <p className={`aviso-aceite ${atrasadoNoAceite ? 'aviso-aceite--atrasado' : ''}`}>
            Aguardando o aceite da loja{minutosSemAceite(pedido, agora) > 0 && ` · há ${minutosSemAceite(pedido, agora)} min`}
          </p>
        )}
        {pedido.enderecoTexto && (
          <p className="linha-pedido__texto">
            {pedido.enderecoTexto}
            {pedido.bairroNome && ` · ${pedido.bairroNome}`}
            {textoDistancia(pedido) && ` · ${textoDistancia(pedido)}`}
          </p>
        )}
        {pedido.telefone && <p className="linha-pedido__texto">Tel.: {formatarTelefone(pedido.telefone)}</p>}
        {pedido.encomenda ? (
          <p className="linha-pedido__tempo linha-pedido__tempo--agendado">
            P/ o dia {formatarDataHora(pedido.agendadoPara)}
            {atraso > 0 && <span className="linha-pedido__atraso"> ({atraso} minutos de atraso)</span>}
          </p>
        ) : (
          pedido.tempoEstimadoMin != null && (
            <p className="linha-pedido__tempo">
              Tempo informado: {pedido.tempoEstimadoMin} minutos
              {atraso > 0 && <span className="linha-pedido__atraso"> ({atraso} minutos de atraso)</span>}
            </p>
          )
        )}
        <p className="linha-pedido__registro">
          {registrado} em {formatarDataHora(pedido.criadoEm)}
        </p>
      </div>
      <div className="linha-pedido__lado">
        <p className="linha-pedido__valor">
          <span>Vlr. pedido:</span> <strong>{formatarPreco(pedido.totalCentavos)}</strong>
        </p>
        <button type="button" className="botao-icone" onClick={() => aoAbrir(pedido.id)}
          aria-label={`Opções do pedido ${pedido.numeroDia}`} title={estaAberto(pedido) ? 'Status, finalizar, imprimir, cancelar' : 'Ver e imprimir'}>
          <IconeMais />
        </button>
      </div>
    </li>
  );
}
