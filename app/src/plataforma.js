/**
 * Liga a lógica pura (src/logica, sem React Native, testada no Node) aos
 * recursos do aparelho. Importado uma vez, no topo do layout raiz.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { usarArmazenamento, usarCofre } from './logica/armazenamento.js';
import { usarGeradorUuid } from './logica/uuid.js';
import { registrarTarefaDeRemocao } from './lib/notificacoes.js';
import { usarIdentidadeDoApp } from './lib/api.js';
import { identidadeDoAparelho } from './lib/versao.js';

usarArmazenamento(AsyncStorage);

// Tokens só no cofre do sistema (Keychain/Keystore). Depois do primeiro
// desbloqueio: o app abre e renova a sessão mesmo com a tela bloqueada.
usarCofre({
  getItem: (chave) => SecureStore.getItemAsync(chave),
  setItem: (chave, valor) => SecureStore.setItemAsync(chave, valor, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK }),
  removeItem: (chave) => SecureStore.deleteItemAsync(chave),
});

usarGeradorUuid(() => Crypto.randomUUID());

// Toda requisição à API leva o build e a plataforma (X-App-Build, X-App-Plataforma).
usarIdentidadeDoApp(identidadeDoAparelho());

// Push do chamado do entregador: a tarefa que apaga a notificação do pedido aceito por outro
// precisa ser definida aqui, no escopo do módulo carregado primeiro (mesmo com o app fechado).
registrarTarefaDeRemocao();
