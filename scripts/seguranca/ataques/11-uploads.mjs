#!/usr/bin/env node
// Ataque 11: uploads e imagens (logo, anúncio, Agora): poliglota, bytes mágicos falsos, SVG, limites,
// enumeração dos ids sequenciais e metadados (EXIF com GPS).
//   node scripts/seguranca/ataques/11-uploads.mjs
import { subirApi, entrarTodos, criarPlacar, salvar, prisma, LOJA_A, LOJA_B } from './_comum.mjs';

const p = criarPlacar('uploads');
const s = await subirApi({ log: false });
const { api } = s;
const { ids, lojas } = await entrarTodos(s);
const cod = (r) => `${r.status} ${r.corpo?.erro?.codigo ?? ''}`.trim();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const html = Buffer.from('<html><script>alert(document.domain)</script></html>');
const poliglota = Buffer.concat([PNG, html]);
const falso = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('nao sou imagem nenhuma, so texto com bytes magicos')]);
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script></svg>');
// JPEG com segmento APP1 Exif contendo um marcador de GPS (o servidor não decodifica: guarda os bytes).
const exif = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x2a]), Buffer.from('Exif\0\0'), Buffer.from('MM\0*\0\0\0\x08GPSLatitude-23.3049'), Buffer.alloc(4),
  Buffer.from([0xff, 0xdb, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9]),
]);
const enviar = (rota, token, bytes, tipo = 'image/png') => api('PUT', rota, { token, bruto: bytes, tipo });
const enviarPost = (rota, token, bytes, tipo = 'image/png') => api('POST', rota, { token, bruto: bytes, tipo });

// Logo da loja (DONO). A loja B ganha uma logo normal (alvo do último caso).
await api('PUT', '/retaguarda/perfil/logo', { token: ids.donoB.token, bruto: PNG, tipo: 'image/png' });
let r = await enviar('/retaguarda/perfil/logo', ids.donoA.token, poliglota, 'text/html');
p.registrar('logo poliglota PNG+HTML com Content-Type text/html', { esperado: 'aceita como image/png (servida com nosniff)', obtido: cod(r) });
const loja = await prisma.loja.findUnique({ where: { id: lojas[LOJA_A] } });
const servida = await api('GET', `${s.origem}${loja.logoUrl}`);
p.registrar('a poliglota é servida como', {
  esperado: 'image/png + nosniff + CSP none', obtido: `${servida.headers.get('content-type')}; nosniff=${servida.headers.get('x-content-type-options')}; csp=${servida.headers.get('content-security-policy')}`,
  achado: !/^image\//.test(servida.headers.get('content-type') ?? '') || servida.headers.get('x-content-type-options') !== 'nosniff',
});
r = await enviar('/retaguarda/perfil/logo', ids.donoA.token, falso);
p.registrar('bytes mágicos de PNG + texto', { esperado: 'documentar (só os bytes iniciais são conferidos)', obtido: cod(r), nota: r.status < 300 ? 'aceito: o servidor não decodifica a imagem' : '' });
r = await enviar('/retaguarda/perfil/logo', ids.donoA.token, svg, 'image/svg+xml');
p.registrar('SVG com script', { esperado: '415', obtido: cod(r), achado: r.status < 300 });
r = await enviar('/retaguarda/perfil/logo', ids.donoA.token, Buffer.concat([PNG, Buffer.alloc(500 * 1024 - PNG.length)]));
p.registrar('logo com exatamente 500 KB', { esperado: '2xx', obtido: cod(r) });
r = await enviar('/retaguarda/perfil/logo', ids.donoA.token, Buffer.concat([PNG, Buffer.alloc(500 * 1024 - PNG.length + 1)]));
p.registrar('logo com 500 KB + 1 byte', { esperado: '413', obtido: cod(r), achado: r.status < 300 });
r = await enviar('/retaguarda/perfil/logo', ids.donoA.token, Buffer.alloc(2 * 1024 * 1024));
p.registrar('logo de 2 MB', { esperado: '413', obtido: cod(r), achado: r.status < 300 });
r = await enviar('/retaguarda/perfil/logo', ids.donoA.token, exif, 'image/jpeg');
const lojaExif = await prisma.loja.findUnique({ where: { id: lojas[LOJA_A] } });
const comExif = await api('GET', `${s.origem}${lojaExif.logoUrl}`);
p.registrar('JPEG com EXIF (GPS) como logo', { esperado: 'metadados removidos', obtido: `${cod(r)}; servido com "GPSLatitude": ${String(comExif.texto).includes('GPSLatitude')}`, achado: String(comExif.texto).includes('GPSLatitude') });

// Agora (foto do dono, 600 KB) e anúncio (ADMIN).
r = await enviarPost('/retaguarda/agora', ids.donoA.token, exif, 'image/jpeg');
const agoraId = r.corpo?.agora?.id ?? r.corpo?.id;
p.registrar('Agora: JPEG com EXIF', { esperado: 'metadados removidos', obtido: cod(r), nota: 'o app reencoda a foto antes (sem EXIF); a API aceita os bytes como vieram' });
r = await enviarPost('/plataforma/anuncios/imagens', ids.admin.token, exif, 'image/jpeg');
p.registrar('anúncio: JPEG com EXIF', { esperado: 'metadados removidos', obtido: cod(r) });

// Enumeração dos ids sequenciais.
const listar = async (rota, ate) => {
  let ok = 0;
  for (let i = 1; i <= ate; i++) if ((await api('GET', `${rota}/${i}`)).status === 200) ok++;
  return ok;
};
const totalLogo = await prisma.imagemLoja.count();
p.registrar('/publico/imagens/:id (logos e fotos) por id sequencial', { esperado: 'documentar', obtido: `${await listar('/publico/imagens', totalLogo + 3)} de ${totalLogo} imagens baixadas sem login` });
const img = (await prisma.imagemAnuncio.findFirst({ orderBy: { id: 'desc' } })).id;
const futuro = await api('POST', '/plataforma/anuncios', {
  token: ids.admin.token,
  corpo: { anuncianteNome: 'Campanha secreta de janeiro', anuncianteDocumento: '11144477735', imagemId: img, inicio: new Date(Date.now() + 30 * 86_400_000).toISOString(), fim: new Date(Date.now() + 60 * 86_400_000).toISOString(), valorPagoCentavos: 1, naoDirigidoACriancas: true, destino: 'NENHUM' },
});
p.registrar('anúncio agendado para daqui a 30 dias criado', { esperado: '201', obtido: cod(futuro) });
const publico = await api('GET', '/publico/anuncios');
const noAr = (publico.corpo?.anuncios ?? []).some((a) => a.imagemUrl?.endsWith(`/${img}`));
const imgFutura = await api('GET', `/publico/anuncios/imagens/${img}`);
p.registrar('imagem do anúncio AGENDADO (fora do ar) por id', { esperado: '404', obtido: `${imgFutura.status}; aparece na lista do ar: ${noAr}`, achado: imgFutura.status === 200 && !noAr });
if (agoraId) {
  await api('DELETE', `/retaguarda/agora/${agoraId}`, { token: ids.donoA.token });
  const ag = await prisma.agora.findUnique({ where: { id: agoraId } });
  const imgAgora = await api('GET', `/publico/agora/imagens/${ag?.imagemId ?? agoraId}`);
  p.registrar('foto do Agora apagada pelo dono, por id', { esperado: '404', obtido: imgAgora.status, achado: imgAgora.status === 200 });
}
// Foto de produto apontando para a imagem de OUTRA loja.
const imgB = await prisma.imagemLoja.findFirst({ where: { lojaId: lojas[LOJA_B] } });
if (imgB) {
  const cat = await prisma.categoria.findFirst({ where: { lojaId: lojas[LOJA_A] } });
  const turno = await prisma.turno.findFirst({ where: { lojaId: lojas[LOJA_A] } });
  r = await api('POST', '/retaguarda/produtos', { token: ids.donoA.token, corpo: { nome: 'Usa foto de B', categoriaId: cat.id, tipoPreco: 'UNIDADE', precoCentavos: 100, ativo: true, turnoIds: [turno.id], imagemUrl: `/api/publico/imagens/${imgB.id}` } });
  p.registrar('produto da loja A com a imagem guardada da loja B', { esperado: '422 IMAGEM_INVALIDA', obtido: cod(r), achado: r.status < 300 });
}

salvar('11-uploads.json', p.resumo());
console.log(`\n${p.resumo().achados} achado(s) em ${p.resumo().total} casos.`);
await s.fechar();
await prisma.$disconnect();
