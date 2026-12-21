import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { pinValido } from '@restaurante/shared/mapa';
import { PLACEHOLDER_COMPLEMENTO, PLACEHOLDER_REFERENCIA } from '@restaurante/shared/endereco';
import { useCliente } from '../estado/Cliente.js';
import * as api from '../lib/api.js';
import { errosPorCampo, validarEndereco } from '../logica/checkout.js';
import { corpoDoEndereco, mudouOLugar, pinDoEndereco } from '../logica/mapa.js';
import { Botao } from './basicos.js';
import { Campo, Opcao, TextoErro, Titulo } from './formulario.js';
import { MapaPino, temMapa } from './MapaPino.js';
import { agruparPorCidade, cidadeDoFormulario, detalheDaCidade, detalheDaTaxa, nomeDoBairro, nomeDoLugar } from '../logica/outraCidade.js';

/**
 * Endereço novo (POST) ou edição (`endereco` presente → PUT, sem mexer no
 * "principal"). Usado no checkout (bairros onde a loja entrega, com a taxa
 * dela) e no Perfil (bairros da cidade, sem taxa: o endereço vale para qualquer loja).
 *
 * Pino no mapa (quando o build tem mapa): o texto é obrigatório e é o que a pessoa
 * escreveu; o pino é a posição exata. Mudar rua, número ou bairro apaga o pino
 * marcado (apontaria para o lugar antigo). Salvar sem pino busca uma vez e pede
 * para conferir, sem bloquear ("Salvar sem marcar no mapa").
 *
 * Cidades (lote das cidades): com bairros de mais de uma cidade na lista, o formulário pergunta
 * primeiro a CIDADE (com a faixa das taxas) e depois mostra os bairros dela. Com uma cidade só, a lista
 * de bairros como antes.
 */
export function FormEndereco({ bairros, endereco = null, titulo, onSalvo, onCancelar }) {
  const { chamar } = useCliente();
  const comMapa = useMemo(() => temMapa(), []);
  const bairroAtivo = endereco && bairros.some((b) => b.id === endereco.bairro.id);
  const [dados, setDados] = useState({
    rua: endereco?.rua ?? '',
    numero: endereco?.numero ?? '',
    complemento: endereco?.complemento ?? '',
    referencia: endereco?.referencia ?? '',
    bairroId: bairroAtivo ? endereco.bairro.id : null,
  });
  const [pino, setPino] = useState(pinDoEndereco(endereco));
  // Rua/número/bairro de quando o pino foi marcado (mudou = o pino deixa de valer).
  const [lugarDoPino, setLugarDoPino] = useState(pinDoEndereco(endereco) ? { ...dados } : null);
  const [conferindoPino, setConferindoPino] = useState(false);
  const grupos = useMemo(() => agruparPorCidade(bairros), [bairros]);
  const temCidades = grupos.length > 1;
  // Cidade: sem toque da pessoa, a do bairro escolhido; sem bairro, a primeira (a da loja).
  const [cidadeTocada, setCidadeTocada] = useState(undefined);
  const cidade = cidadeTocada !== undefined ? cidadeTocada : dados.bairroId != null ? cidadeDoFormulario(bairros, dados.bairroId) : (grupos[0]?.cidadeId ?? null);
  const grupo = grupos.find((g) => g.cidadeId === cidade) ?? (temCidades ? null : grupos[0]) ?? null;
  const [erros, setErros] = useState({});
  const [salvando, setSalvando] = useState(false);

  const mudar = (campo) => (valor) => {
    const novos = { ...dados, [campo]: valor };
    setDados(novos);
    if (pino && mudouOLugar(lugarDoPino, novos)) {
      setPino(null);
      setLugarDoPino(null);
    }
  };
  const marcarPino = (p) => {
    setPino(p);
    setLugarDoPino(p ? { ...dados } : null);
  };

  /** Busca do texto digitado no mapa (o bairro vai pelo id; a cidade, pelo servidor). */
  const buscarNoMapa = async () => {
    const faltando = validarEndereco(dados, { completo: false });
    if (Object.keys(faltando).length) {
      setErros(faltando);
      throw new Error('Preencha a rua, o número e o bairro para buscar no mapa.');
    }
    return chamar((token) => api.geocodificarEndereco(token, dados));
  };

  /** Troca a cidade: o bairro escolhido de outra cidade sai (a pessoa escolhe um desta). */
  const escolherCidade = (valor) => {
    setCidadeTocada(valor);
    if (dados.bairroId != null && cidadeDoFormulario(bairros, dados.bairroId) !== valor) mudar('bairroId')(null);
    setErros((e) => ({ ...e, bairroId: undefined }));
  };

  const salvar = async ({ semPino = false } = {}) => {
    const novos = validarEndereco(dados);
    if (temCidades && !grupo && novos.bairroId) novos.bairroId = 'Escolha a cidade';
    setErros(novos);
    if (Object.keys(novos).length) return;
    // Sem pino e com mapa: primeiro pede para conferir no mapa (uma vez; não bloqueia).
    if (comMapa && !pinValido(pino) && !semPino && !conferindoPino) {
      setConferindoPino(true);
      return;
    }
    setSalvando(true);
    try {
      const corpo = corpoDoEndereco(dados, pino);
      const r = endereco
        ? await chamar((token) => api.atualizarEndereco(token, endereco.id, corpo))
        : await chamar((token) => api.criarEndereco(token, corpo));
      onSalvo(r.endereco);
    } catch (erro) {
      setErros(errosPorCampo(erro));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <View>
      <Titulo>{titulo ?? 'Endereço de entrega'}</Titulo>
      <Campo rotulo="Rua" value={dados.rua} onChangeText={mudar('rua')} maxLength={120} autoComplete="street-address" textContentType="streetAddressLine1" erro={erros.rua} />
      <Campo rotulo="Número" value={dados.numero} onChangeText={mudar('numero')} maxLength={20} keyboardType="numbers-and-punctuation" erro={erros.numero} />
      {temCidades && (
        <>
          <Text style={{ marginTop: 12, fontWeight: '700' }}>Cidade</Text>
          {grupos.map((g) => (
            <Opcao
              key={g.cidadeId ?? 'sem-cidade'}
              titulo={g.cidade ?? 'Cidade'}
              detalhe={detalheDaCidade(g)}
              marcada={grupo?.cidadeId === g.cidadeId}
              onPress={() => escolherCidade(g.cidadeId)}
            />
          ))}
        </>
      )}
      {grupo && (
        <>
          <Text style={{ marginTop: 12, fontWeight: '700' }}>{temCidades ? `Bairro em ${grupo.cidade}` : 'Bairro'}</Text>
          {grupo.bairros.map((b) => (
            <Opcao key={b.id} titulo={nomeDoBairro(b)} detalhe={detalheDaTaxa(b)} marcada={dados.bairroId === b.id} onPress={() => mudar('bairroId')(b.id)} />
          ))}
        </>
      )}
      {!grupos.length && <TextoErro>Nenhum bairro disponível no momento.</TextoErro>}
      {endereco && !bairroAtivo && <TextoErro>{`${nomeDoLugar(endereco.bairro)} não está disponível. Escolha ${temCidades ? 'a cidade e o bairro' : 'outro bairro'}.`}</TextoErro>}
      <TextoErro>{erros.bairroId}</TextoErro>
      <Campo
        rotulo="Complemento"
        value={dados.complemento}
        onChangeText={mudar('complemento')}
        maxLength={120}
        placeholder={PLACEHOLDER_COMPLEMENTO}
        erro={erros.complemento}
      />
      <Campo
        rotulo="Ponto de referência"
        value={dados.referencia}
        onChangeText={mudar('referencia')}
        maxLength={200}
        placeholder={PLACEHOLDER_REFERENCIA}
        erro={erros.referencia}
      />

      {comMapa && (
        <>
          <Text style={{ marginTop: 16, fontWeight: '700' }}>Onde fica no mapa</Text>
          {conferindoPino && !pinValido(pino) ? (
            <TextoErro>Marque no mapa onde fica a sua porta: ajuda a entrega a chegar certinho.</TextoErro>
          ) : null}
          <MapaPino key={conferindoPino ? 'conferir' : 'mapa'} pino={pino} aoMudar={marcarPino} aoBuscar={buscarNoMapa} buscarAoAbrir={conferindoPino} />
        </>
      )}

      <TextoErro>{erros.geral ?? erros.latitude}</TextoErro>
      <Botao titulo={salvando ? 'Salvando…' : 'Salvar endereço'} onPress={() => salvar()} carregando={salvando} bloco estilo={{ marginTop: 16 }} />
      {conferindoPino && !pinValido(pino) && (
        <Botao titulo="Salvar sem marcar no mapa" variante="texto" onPress={() => salvar({ semPino: true })} bloco estilo={{ marginTop: 4 }} />
      )}
      {onCancelar && <Botao titulo="Cancelar" variante="texto" onPress={onCancelar} bloco estilo={{ marginTop: 4 }} />}
    </View>
  );
}
