/**
 * Foto do Agora no aparelho: tirar com a câmera ou escolher da galeria (expo-image-picker) e reduzir
 * para caber em 1080 × 1920 e 600 KB (expo-image-manipulator, JPEG). Módulos carregados sob demanda
 * (como o mapa): sem eles no build, o "+" avisa em vez de quebrar.
 *
 * Permissões: a câmera pede permissão (texto em português no app.config.js); a galeria usa o seletor
 * do sistema (Android 13+ e iOS 14+: sem permissão de fotos; nos mais antigos o sistema pergunta).
 */
import { QUALIDADES, TAMANHO_MAX, tamanhoReduzido } from '../logica/agora.js';

function modulos() {
  try {
    return { picker: require('expo-image-picker'), manipulador: require('expo-image-manipulator') };
  } catch {
    return null;
  }
}

/** O build tem os módulos da foto? */
export const temFoto = () => modulos() !== null;

/**
 * Abre a câmera ou a galeria. Devolve `{ uri, largura, altura }`, `null` (cancelou) ou
 * `{ negado: 'camera' | 'galeria' }` (permissão negada).
 */
export async function escolherFoto(origem) {
  const m = modulos();
  if (!m) throw new Error('Esta versão do app ainda não posta fotos. Atualize o app.');
  const { picker } = m;
  const opcoes = { mediaTypes: ['images'], quality: 1, exif: false, allowsEditing: false };
  let r;
  if (origem === 'camera') {
    const p = await picker.requestCameraPermissionsAsync();
    if (!p.granted) return { negado: 'camera' };
    r = await picker.launchCameraAsync(opcoes);
  } else {
    r = await picker.launchImageLibraryAsync({ ...opcoes, allowsMultipleSelection: false, selectionLimit: 1 });
    // Aparelho antigo sem o seletor do sistema: a permissão negada vem como erro do pedido.
    if (r?.canceled && r?.assets == null && r?.errorCode === 'permission') return { negado: 'galeria' };
  }
  if (!r || r.canceled || !r.assets?.length) return null;
  const a = r.assets[0];
  return { uri: a.uri, largura: a.width, altura: a.height };
}

async function tamanhoDoArquivo(uri) {
  const resp = await fetch(uri);
  const blob = await resp.blob();
  return { blob, bytes: blob.size };
}

/**
 * Reduz a foto: cabe em 1080 × 1920 e o JPEG tenta as qualidades até ficar com até 600 KB; se nem
 * a menor couber, encolhe mais 20% e tenta de novo (até 3 vezes). Devolve `{ uri, blob, bytes }`.
 */
export async function reduzirFoto(foto) {
  const { manipulador } = modulos();
  let { largura, altura } = tamanhoReduzido(foto.largura, foto.altura);
  for (let rodada = 0; rodada < 4; rodada += 1) {
    for (const qualidade of QUALIDADES) {
      const contexto = manipulador.ImageManipulator.manipulate(foto.uri);
      contexto.resize({ width: largura, height: altura });
      const imagem = await contexto.renderAsync();
      const salvo = await imagem.saveAsync({ compress: qualidade, format: manipulador.SaveFormat.JPEG });
      const { blob, bytes } = await tamanhoDoArquivo(salvo.uri);
      if (bytes <= TAMANHO_MAX) return { uri: salvo.uri, blob, bytes };
    }
    largura = Math.round(largura * 0.8);
    altura = Math.round(altura * 0.8);
  }
  throw new Error('Não foi possível deixar a foto com até 600 KB. Tente outra foto.');
}
