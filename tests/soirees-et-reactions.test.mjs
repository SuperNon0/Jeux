import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Partie, verifierConfiguration } from '../partie.mjs';
import { statistiques } from '../public/loup-garou/carnet.mjs';
import { equilibre } from '../public/loup-garou/equilibre.mjs';
import { listeRoles } from '../public/loup-garou/roles/index.mjs';

async function lancer(t, etat) {
  const serveur = spawn(process.execPath, ['serveur.mjs'], {
    env: { ...process.env, PORT: '0', HOST: '127.0.0.1', JEUX_URL: '', JEUX_ETAT: etat ?? '' },
  });
  t.after(() => serveur.kill('SIGKILL'));
  const [message] = await once(serveur.stdout, 'data');
  const base = `http://127.0.0.1:${String(message).match(/port (\d+)/)[1]}`;
  const appel = async (chemin, donnees, token, options = {}) => {
    const reponse = await fetch(base + chemin, { ...options, ...(donnees && { method: 'POST', body: JSON.stringify(donnees) }),
      headers: { ...(donnees && { 'Content-Type': 'application/json' }), ...(token && { Authorization: `Bearer ${token}` }) } });
    return { status: reponse.status, corps: await reponse.json() };
  };
  return { serveur, base, appel };
}

const regles = { nom: 'Hôte', total: 5, composition: { villageois: 4, loups: 1 } };

async function dossierEtat(t) {
  const etat = await mkdtemp(join(tmpdir(), 'jeux-soirees-'));
  t.after(() => rm(etat, { recursive: true, force: true }));
  await mkdir(join(etat, 'donnees'));
  return etat;
}

// Une partie arrivée au dernier vote : si le village élimine Diane, il gagne.
function partieDeTest(cartes, couple) {
  const joueurs = Object.keys(cartes).map(nom => ({ id: `id-${nom}`, nom }));
  const composition = {};
  for (const role of Object.values(cartes)) composition[role] = (composition[role] ?? 0) + 1;
  const config = { ...verifierConfiguration(joueurs.length, composition), hote: joueurs[0].id };
  const partie = new Partie(joueurs, config);
  partie.cartes = new Map(joueurs.map(({ id, nom }) => [id, cartes[nom]]));
  partie.couple = couple?.map(nom => `id-${nom}`);
  partie.jour = 1;
  partie.moment = 'jour';
  return { partie, joueurs, config };
}
const village = { Noë: 'voyante', Clara: 'villageois', Enzo: 'villageois', Gabi: 'villageois', Diane: 'loups' };

function salonFini({ code = 'ABCDEF', activite = Date.now(), demo = false } = {}) {
  const { partie, joueurs, config } = partieDeTest(village);
  partie.eliminer([['id-Clara', 'loups']], 'debat');
  partie.eliminer([['id-Diane', 'vote']], 'nuit');
  return { code, total: 5, joueurs, config, demo, activite, prochainNumero: 0, sessions: [], demandes: [], partie: partie.sauvegarde() };
}
const sauvegarder = (etat, salons) => writeFile(join(etat, 'donnees', 'etat.json'), JSON.stringify({ version: 1, date: Date.now(), salons, compositions: [] }));
async function attendre(verifier, delai = 4000) {
  const fin = Date.now() + delai;
  for (;;) {
    const resultat = await verifier();
    if (resultat || Date.now() > fin) return resultat;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

test('une question laissée ouverte reçoit la réponse dès que le salon change', async t => {
  const { appel } = await lancer(t);
  const { corps: hote } = await appel('/api/salons', regles);
  const room = `/api/salons/${hote.code}/`;
  const { corps: vue } = await appel(room + 'etat', {}, hote.token);
  const debut = performance.now();
  let repondu = false;
  const question = appel(room + 'etat', { signature: vue.signature, attente: true }, hote.token).then(r => { repondu = true; return r; });
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.equal(repondu, false);
  await appel(`/jouer${room}rejoindre`, { nom: 'Invitée' });
  const { corps } = await question;
  assert.equal(corps.joueurs.length, 2);
  assert.ok(performance.now() - debut < 1000, 'la réponse suit le changement, sans attendre la seconde suivante');
  // Sans « attente », la réponse reste immédiate, comme avant.
  const { corps: inchange } = await appel(room + 'etat', { signature: corps.signature }, hote.token);
  assert.equal(inchange.inchange, true);
});

test('les questions ouvertes sont limitées par place, coupées avec le salon et libérées à l’arrêt', async t => {
  const { appel, serveur } = await lancer(t);
  const { corps: hote } = await appel('/api/salons', regles);
  const room = `/api/salons/${hote.code}/`;
  const { corps: vue } = await appel(room + 'etat', {}, hote.token);
  const question = () => appel(room + 'etat', { signature: vue.signature, attente: true }, hote.token);
  const ouvertes = [question(), question(), question()];
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal((await question()).corps.inchange, true);
  await appel(`/api/admin/salons/${hote.code}/supprimer`, { confirme: true });
  for (const { status } of await Promise.all(ouvertes)) assert.equal(status, 404);

  const { corps: autre } = await appel('/api/salons', regles);
  const { corps: sienne } = await appel(`/api/salons/${autre.code}/etat`, {}, autre.token);
  const derniere = appel(`/api/salons/${autre.code}/etat`, { signature: sienne.signature, attente: true }, autre.token);
  await new Promise(resolve => setTimeout(resolve, 200));
  const debut = performance.now();
  serveur.kill('SIGTERM');
  assert.equal((await derniere).corps.inchange, true);
  if (serveur.exitCode === null) await once(serveur, 'exit');
  assert.ok(performance.now() - debut < 3000);
});

test('le résultat dit qui a gagné, même pour un couple mixte ou un joueur mort', () => {
  const { partie } = partieDeTest(village, ['Diane', 'Gabi']);
  partie.eliminer([['id-Clara', 'loups']], 'debat');
  partie.eliminer([['id-Diane', 'vote']], 'nuit');
  assert.equal(partie.gagnant, 'village');
  const parNom = Object.fromEntries(partie.resultat().joueurs.map(j => [j.nom, j]));
  assert.equal(parNom.Clara.gagne, true);
  assert.equal(parNom.Clara.vivant, false);
  assert.equal(parNom.Clara.premierMort, true);
  assert.equal(parNom.Diane.gagne, false);
  assert.equal(parNom.Gabi.gagne, false, 'un couple mixte forme son propre camp');
  assert.deepEqual(partie.vue('id-Enzo').gagnants, ['id-Noë', 'id-Clara', 'id-Enzo']);
});

test('le carnet garde chaque partie finie une seule fois, pour l’hôte seulement, et sait effacer une personne', async t => {
  const etat = await dossierEtat(t);
  await sauvegarder(etat, [salonFini(), salonFini({ code: 'DEMDEM', demo: true })]);
  const { appel, serveur, base } = await lancer(t, etat);
  const carnet = await attendre(async () => {
    const { corps } = await appel('/api/admin/carnet');
    return corps.parties.length && corps;
  });
  assert.equal(carnet.parties.length, 1);
  const [partie] = carnet.parties;
  assert.equal(partie.gagnant, 'village');
  assert.equal(partie.chronique, undefined);
  assert.equal(partie.recit, true);
  assert.equal(JSON.stringify(partie).includes('id-Noë'), false);
  const { corps: detail } = await appel(`/api/admin/carnet/${partie.id}`);
  assert.ok(detail.chronique.some(({ texte }) => texte.includes('Clara')));
  // Rien de tout cela n’existe depuis la page des joueurs.
  for (const chemin of ['/jouer/api/admin/carnet', `/jouer/api/admin/carnet/${partie.id}`]) assert.equal((await fetch(base + chemin)).status, 404);
  assert.equal((await appel('/jouer/api/admin/carnet/effacer', { nom: 'Clara', confirme: true })).status, 404);

  assert.equal((await appel('/api/admin/carnet/effacer', { nom: 'Clara' })).status, 400);
  assert.equal((await appel('/api/admin/carnet/effacer', { nom: 'Personne', confirme: true })).status, 404);
  assert.equal((await appel('/api/admin/carnet/effacer', { nom: 'clara', confirme: true })).status, 200);
  assert.equal((await readFile(join(etat, 'donnees', 'carnet.json'), 'utf8')).includes('Clara'), false);
  serveur.kill('SIGTERM');
  await once(serveur, 'exit');

  // Après un redémarrage, la partie n’entre pas une seconde fois et la personne effacée ne revient pas.
  const suite = await lancer(t, etat);
  await new Promise(resolve => setTimeout(resolve, 1300));
  const { corps: relu } = await suite.appel('/api/admin/carnet');
  assert.equal(relu.parties.length, 1);
  assert.equal(statistiques(relu.parties).some(({ nom }) => nom === 'Clara'), false);
  assert.equal(statistiques(relu.parties).length, 4);
});

test('un carnet illisible est mis de côté et le site démarre', async t => {
  const etat = await dossierEtat(t);
  await writeFile(join(etat, 'donnees', 'carnet.json'), '{"version":1,"par');
  const { appel } = await lancer(t, etat);
  assert.deepEqual((await appel('/api/admin/carnet')).corps, { parties: [] });
});

test('un salon terminé s’efface après trente jours, un salon en attente ou récent reste', async t => {
  const etat = await dossierEtat(t);
  const ancien = Date.now() - 31 * 86_400_000;
  const ouvert = { ...salonFini({ code: 'UVWXYZ', activite: ancien }), partie: null };
  await sauvegarder(etat, [salonFini({ activite: ancien }), salonFini({ code: 'RECENT' }), ouvert,
    { ...ouvert, code: 'RETUUR', prochainNumero: 12 }, { ...ouvert, code: 'CLQSED', cloture: ancien }]);
  const { appel } = await lancer(t, etat);
  const codes = await attendre(async () => {
    const liste = (await appel('/api/admin')).corps.salons.map(({ code }) => code).sort();
    return liste.length === 2 && liste;
  });
  assert.deepEqual(codes, ['RECENT', 'UVWXYZ']);
  assert.equal((await appel('/api/admin/carnet')).corps.parties.length, 2, 'le résultat du salon effacé reste au carnet');
});

test('les statistiques comptent victoires, séries et titres sans les bots', () => {
  const partie = (gagnants, loup) => ({ joueurs: ['Noë', 'Clara', 'Enzo'].map(nom => ({ nom, role: nom === loup ? 'loups' : 'villageois',
    vivant: gagnants.includes(nom), gagne: gagnants.includes(nom) })).concat({ nom: 'Bot 1', role: 'villageois', bot: true, gagne: true, vivant: true }) });
  // La plus récente d’abord.
  const [premier, ...autres] = statistiques([partie(['Noë'], 'Noë'), partie(['Noë'], 'Noë'), partie(['Noë', 'Clara'], 'Enzo'), partie(['Enzo'], 'Enzo')]);
  assert.equal(premier.nom, 'Noë');
  assert.deepEqual([premier.parties, premier.victoires, premier.serie, premier.victoiresLoup], [4, 3, 3, 2]);
  assert.ok(premier.titres.includes('Loup redoutable') && premier.titres.includes('En pleine série'));
  assert.equal(autres.length, 2);
  assert.equal(autres.every(({ titres }) => titres.length === 0), true);
});

test('la jauge d’équilibre suit la composition et conseille un changement jouable', () => {
  for (const { id, equilibre: poids } of listeRoles) assert.ok(Number.isInteger(poids), id);
  const classique = { loups: 2, voyante: 1, sorciere: 1, chasseur: 1, villageois: 3 };
  assert.equal(equilibre(classique).titre, 'Équilibrée');
  const meute = equilibre({ loups: 3, villageois: 5 });
  assert.match(meute.titre, /loups/);
  assert.match(meute.conseil, /retire un Loup-Garou/);
  assert.ok(meute.position < 50);
  const facile = equilibre({ loups: 1, voyante: 1, sorciere: 1, chasseur: 1, villageois: 4 });
  assert.match(facile.titre, /village/);
  assert.match(facile.conseil, /ajoute un Loup-Garou/);
  assert.equal(equilibre({ loups: 1, villageois: -1 }), null);
});

test('le volume de l’ambiance s’enregistre à part, et les modules de la page sont servis', async t => {
  const { appel, base } = await lancer(t);
  const reglage = { evenement: 'loups', fichier: '', volume: 80 };
  assert.equal((await appel('/api/admin/son', { ...reglage, ambiance: 15 })).corps.ambiance, 15);
  // Une page plus ancienne n’envoie pas l’ambiance : elle garde son réglage.
  assert.equal((await appel('/api/admin/son', reglage)).corps.ambiance, 15);
  assert.equal((await appel('/api/admin/son', { ...reglage, ambiance: 101 })).status, 400);
  for (const racine of ['', '/jouer']) {
    for (const module of ['ambiance', 'carnet', 'equilibre', 'image-fin']) {
      assert.equal((await fetch(`${base}${racine}/loup-garou/${module}.mjs`)).status, 200, module);
    }
  }
  assert.equal((await fetch(`${base}/loup-garou/roles/../../serveur.mjs`)).status, 404);
});
