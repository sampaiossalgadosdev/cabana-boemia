import { test } from 'node:test';
import assert from 'node:assert/strict';
import config from '../app.config.js';
import { tirarModosSemUso } from '../plugins/semBuscaEmSegundoPlano.js';

/** Configuração do iOS conferida antes do primeiro envio à App Store. */

test('Info.plist: só tira o "fetch" sem uso; outros modos ficam; vazio some', () => {
  assert.deepEqual(tirarModosSemUso({ UIBackgroundModes: ['fetch'] }), {});
  assert.deepEqual(tirarModosSemUso({ UIBackgroundModes: ['fetch', 'remote-notification'] }), { UIBackgroundModes: ['remote-notification'] });
  assert.deepEqual(tirarModosSemUso({ CFBundleName: 'Taaki' }), { CFBundleName: 'Taaki' });
  assert.ok(config.plugins.some((p) => typeof p === 'function' && p.name === 'semBuscaEmSegundoPlano'));
});

test('iOS: bundle, build, iPhone só, sem criptografia própria, Entrar com Apple e push de produção', () => {
  assert.equal(config.ios.bundleIdentifier, 'br.com.taaki.app');
  assert.equal(config.ios.supportsTablet, false);
  assert.equal(config.ios.usesAppleSignIn, true);
  assert.equal(config.ios.infoPlist.ITSAppUsesNonExemptEncryption, false);
  const push = config.plugins.find((p) => Array.isArray(p) && p[0] === 'expo-notifications');
  assert.equal(push[1].mode, 'production');
});

test('manifesto de privacidade: sem rastreamento e um motivo para cada API "required reason"', () => {
  const m = config.ios.privacyManifests;
  assert.equal(m.NSPrivacyTracking, false);
  const tipos = Object.fromEntries(m.NSPrivacyAccessedAPITypes.map((t) => [t.NSPrivacyAccessedAPIType, t.NSPrivacyAccessedAPITypeReasons]));
  for (const t of ['UserDefaults', 'FileTimestamp', 'SystemBootTime', 'DiskSpace']) {
    assert.ok(tipos[`NSPrivacyAccessedAPICategory${t}`]?.length, t);
  }
});

test('permissões do iOS em português e específicas; sem microfone, sem localização "sempre"', () => {
  const loc = config.plugins.find((p) => Array.isArray(p) && p[0] === 'expo-location')[1];
  assert.match(loc.locationWhenInUsePermission, /Usar minha localização/);
  assert.match(loc.locationWhenInUsePermission, /não é usada em segundo plano/);
  assert.equal(loc.locationAlwaysPermission, false);
  const fotos = config.plugins.find((p) => Array.isArray(p) && p[0] === 'expo-image-picker')[1];
  assert.match(fotos.cameraPermission, /câmera/);
  assert.match(fotos.photosPermission, /fotos/);
  assert.equal(fotos.microphonePermission, false);
});

test('eas.json: perfil de produção e o envio para a App Store (o ascAppId entra quando o app existir no App Store Connect)', async () => {
  const { readFile } = await import('node:fs/promises');
  const eas = JSON.parse(await readFile(new URL('../eas.json', import.meta.url), 'utf8'));
  assert.equal(eas.build.production.extends, 'base');
  assert.equal(eas.build.base.env.EXPO_PUBLIC_API_URL, 'https://api.taakidelivery.com.br');
  assert.equal(eas.submit.production.ios.appleTeamId, 'J36HQZXQ84');
  // Só identificadores públicos: nenhuma credencial (e-mail, senha, chave) no arquivo.
  assert.deepEqual(Object.keys(eas.submit.production.ios).sort(), ['appleTeamId', 'ascAppId']);
  const id = eas.submit.production.ios.ascAppId;
  assert.ok(id === 'PREENCHER_COM_O_APPLE_ID_DO_APP' || /^\d{6,12}$/.test(id), id);
});
