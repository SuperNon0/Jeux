import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';

async function lancer(t, etat) {
  const serveur = spawn(process.execPath, ['serveur.mjs'], {
    env: { ...process.env, PORT: '0', HOST: '127.0.0.1', JEUX_URL: '', ...(etat && { JEUX_ETAT: etat }) },
  });
  t.after(() => serveur.kill());
  let erreurs = '';
  serveur.stderr.on('data', morceau => { erreurs += morceau; });
  const [message] = await once(serveur.stdout, 'data');
  const port = Number(String(message).match(/port (\d+)/)[1]);
  // http.request et pas fetch : on veut voir les octets tels qu’ils voyagent.
  const appel = (chemin, { entetes = {}, donnees, brut, token } = {}) => new Promise((resolve, reject) => {
    const corps = brut ?? (donnees && JSON.stringify(donnees));
    const requete = request({ port, host: '127.0.0.1', path: chemin, method: corps === undefined ? 'GET' : 'POST',
      headers: { ...(corps !== undefined && { 'Content-Type': 'application/json' }), ...(token && { Authorization: `Bearer ${token}` }), ...entetes } },
    reponse => {
      const morceaux = [];
      reponse.on('data', morceau => morceaux.push(morceau));
      reponse.on('end', () => resolve({ status: reponse.statusCode, entetes: reponse.headers, corps: Buffer.concat(morceaux) }));
    });
    requete.on('error', reject).end(corps);
  });
  return { serveur, appel, erreurs: () => erreurs };
}

const regles = { nom: 'Hôte', total: 5, composition: { villageois: 4, loups: 1 } };
const lireJson = reponse => JSON.parse(reponse.entetes['content-encoding'] === 'gzip' ? gunzipSync(reponse.corps) : reponse.corps);

test('un téléphone à jour reçoit une ligne, et la vue complète dès que quelque chose change', async t => {
  const { appel } = await lancer(t);
  const hote = lireJson(await appel('/api/salons', { donnees: regles }));
  const room = `/api/salons/${hote.code}/`;
  const etat = signature => appel(room + 'etat', { token: hote.token, donnees: { signature } });
  const complet = lireJson(await etat());
  assert.ok(complet.signature);
  const reponse = await etat(complet.signature);
  assert.deepEqual(Object.keys(lireJson(reponse)), ['inchange', 'horloge']);
  assert.ok(reponse.corps.length < 60);
  assert.ok(lireJson(await etat('ancienne')).joueurs);

  const invite = lireJson(await appel(`/jouer${room}rejoindre`, { donnees: { nom: 'Invitée' } }));
  const apres = lireJson(await etat(complet.signature));
  assert.equal(apres.joueurs.length, 2);
  assert.notEqual(apres.signature, complet.signature);
  // Une déconnexion se voit aussi.
  await appel(`/jouer${room}absence`, { token: invite.token, donnees: {} });
  assert.equal(lireJson(await etat(apres.signature)).joueurs[1].enLigne, false);
});

test('textes et vues de partie voyagent compressés, avec le même contenu', async t => {
  const { appel } = await lancer(t);
  for (const fichier of ['/app.js', '/encre.css', '/style.css', '/icones.svg', '/loup-garou/roles/index.mjs']) {
    const clair = await appel(fichier);
    const br = await appel(fichier, { entetes: { 'Accept-Encoding': 'gzip, br' } });
    const gz = await appel(fichier, { entetes: { 'Accept-Encoding': 'gzip' } });
    assert.equal(clair.entetes['content-encoding'], undefined);
    assert.equal(br.entetes['content-encoding'], 'br');
    assert.equal(br.entetes.vary, 'Accept-Encoding');
    assert.ok(br.corps.length < clair.corps.length * 0.6, fichier);
    assert.deepEqual(brotliDecompressSync(br.corps), clair.corps);
    assert.deepEqual(gunzipSync(gz.corps), clair.corps);
  }
  const hote = lireJson(await appel('/api/salons', { donnees: regles }));
  const vue = await appel(`/api/salons/${hote.code}/etat`, { token: hote.token, donnees: {}, entetes: { 'Accept-Encoding': 'gzip' } });
  assert.equal(lireJson(vue).code, hote.code);
  const admin = await appel('/api/admin', { entetes: { 'Accept-Encoding': 'gzip' } });
  assert.equal(admin.entetes['content-encoding'], 'gzip');
  assert.ok(lireJson(admin).audios.length > 100);
});

test('chaque illustration a sa version légère, servie seulement aux navigateurs qui la lisent', async t => {
  const { appel } = await lancer(t);
  for (const dossier of ['', 'roles/']) {
    for (const nom of (await readdir(new URL(`../public/illustrations/${dossier}`, import.meta.url))).filter(nom => nom.endsWith('.png'))) {
      const legere = new URL(`../public/illustrations/${dossier}${nom.replace('.png', '.webp')}`, import.meta.url);
      assert.ok(existsSync(legere), `Il manque la version WebP de ${nom} (npm run image-role la crée).`);
      const chemin = `/illustrations/${dossier}${nom}`;
      const webp = await appel(chemin, { entetes: { Accept: 'image/avif,image/webp,*/*' } });
      const png = await appel(chemin, { entetes: { Accept: 'image/png' } });
      assert.equal(webp.entetes['content-type'], 'image/webp');
      assert.equal(webp.entetes.vary, 'Accept');
      assert.equal(png.entetes['content-type'], 'image/png');
      assert.ok(webp.corps.length * 5 < png.corps.length, nom);
      assert.notEqual(webp.entetes.etag, png.entetes.etag);
    }
  }
});

test('images et polices gardées longtemps, et jamais retéléchargées parce que leur date a changé', async t => {
  const { appel } = await lancer(t);
  const { medias } = lireJson(await appel('/api/configuration'));
  assert.match(medias, /^[0-9a-f]{12}$/);
  const polices = String((await appel('/jouer/polices.css')).corps);
  const police = polices.match(/url\((\/jouer\/polices\/[^)]+)\)/)[1];
  assert.ok(police.endsWith(`?v=${medias}`));
  assert.match((await appel(police)).entetes['cache-control'], /immutable/);
  assert.match(String((await appel('/style.css')).corps), new RegExp(`url\\('/illustrations/cartes-et-ambiances\\.png\\?v=${medias}'\\)`));
  const image = '/illustrations/medaillon-maire.png';
  assert.match((await appel(`${image}?v=${medias}`)).entetes['cache-control'], /immutable/);
  assert.equal((await appel(image)).entetes['cache-control'], 'no-cache');

  // Une mise à jour réécrit tous les fichiers avec une nouvelle date : l’étiquette ne bouge pas.
  const son = '/audio/loups.mp3';
  const { etag } = (await appel(son)).entetes;
  const fichier = new URL('../public/audio/loups.mp3', import.meta.url);
  await utimes(fichier, new Date(), new Date());
  assert.equal((await appel(son)).entetes.etag, etag);
  for (const recue of [etag, `W/${etag}`]) assert.equal((await appel(son, { entetes: { 'If-None-Match': recue } })).status, 304);
});

test('la page annonce tous les fichiers de rôles, avec leur empreinte', async t => {
  const { appel } = await lancer(t);
  for (const racine of ['', '/jouer']) {
    const page = String((await appel(racine || '/')).corps);
    const liens = [...page.matchAll(/rel="modulepreload" href="([^"]+)"/g)].map(([, lien]) => lien);
    const fichiers = (await readdir(new URL('../public/loup-garou/roles/', import.meta.url))).length;
    assert.equal(liens.length, fichiers);
    for (const lien of liens) {
      assert.ok(lien.startsWith(`${racine}/loup-garou/roles/`));
      assert.match((await appel(lien)).entetes['cache-control'], /immutable/);
    }
    assert.doesNotMatch(page, /__[A-Z]+__/);
  }
});

test('une requête abîmée reçoit un message en français, sans détail technique', async t => {
  const { appel } = await lancer(t);
  const hote = lireJson(await appel('/api/salons', { donnees: regles }));
  for (const reponse of [await appel('/api/salons', { brut: '{oups' }), await appel('/api/salons', { brut: 'null' }),
    await appel(`/api/salons/${hote.code}/qr`), await appel(`/api/salons/${hote.code}/qr?url=oups`)]) {
    assert.equal(reponse.status, 400);
    assert.match(lireJson(reponse).erreur, /^(?:Requête|Lien d’invitation) invalide\.$/);
  }
});

test('une sauvegarde abîmée est mise de côté, et les salons encore lisibles reprennent', async t => {
  const etat = await mkdtemp(join(tmpdir(), 'jeux-abime-'));
  t.after(() => rm(etat, { recursive: true, force: true }));
  const donnees = join(etat, 'donnees');
  const fichier = join(donnees, 'etat.json');
  const premier = await lancer(t, etat);
  const hote = lireJson(await premier.appel('/api/salons', { donnees: regles }));
  premier.serveur.kill('SIGTERM');
  await once(premier.serveur, 'exit');

  const archive = JSON.parse(await readFile(fichier, 'utf8'));
  archive.salons.unshift({ code: 'ABCDEF', partie: {} });
  await writeFile(fichier, JSON.stringify(archive));
  const deuxieme = await lancer(t, etat);
  assert.equal((await deuxieme.appel(`/api/salons/${hote.code}/etat`, { token: hote.token, donnees: {} })).status, 200);
  assert.match(deuxieme.erreurs(), /Salon ABCDEF illisible/);
  deuxieme.serveur.kill('SIGTERM');
  await once(deuxieme.serveur, 'exit');

  await writeFile(fichier, '{"version":1,"salons":[{"co');
  const troisieme = await lancer(t, etat);
  assert.equal(String((await troisieme.appel('/sante')).corps), 'ok');
  const gardes = (await readdir(donnees)).filter(nom => nom.includes('.illisible-'));
  assert.equal(gardes.length, 2);
  assert.ok((await Promise.all(gardes.map(nom => readFile(join(donnees, nom), 'utf8')))).some(texte => texte === '{"version":1,"salons":[{"co'));
});
