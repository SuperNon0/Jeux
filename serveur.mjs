import { createServer } from 'node:http';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { copyFileSync, createReadStream, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants as zlib, gzip } from 'node:zlib';
import QRCode from 'qrcode';
import { Partie, verifierConfiguration } from './partie.mjs';
import { listeRoles } from './public/loup-garou/roles/index.mjs';
import { modesPassage, porteesPassage, prenoms, votePasse } from './regles.mjs';

const version = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
const indexModele = readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');
// Empreinte des fichiers du site, calculée au démarrage à partir de leur contenu : elle change à chaque mise à jour.
const empreinte = (() => {
  const hachage = createHash('sha256');
  const dossier = new URL('./public/', import.meta.url);
  for (const nom of readdirSync(dossier, { recursive: true }).filter(nom => /\.(?:css|m?js|html|svg|webmanifest)$/.test(nom)).sort()) {
    hachage.update(`${nom}\0`).update(readFileSync(new URL(nom, dossier))).update('\0');
  }
  return hachage.digest('hex').slice(0, 12);
})();
// Empreinte des images et des polices : à part, pour qu’une mise à jour du code ne les fasse pas retélécharger.
const empreinteMedias = (() => {
  const hachage = createHash('sha256');
  for (const dossier of ['illustrations', 'polices']) {
    const base = new URL(`./public/${dossier}/`, import.meta.url);
    for (const nom of readdirSync(base, { recursive: true }).filter(nom => /\.(?:png|webp|woff2)$/.test(nom)).sort()) {
      hachage.update(`${dossier}/${nom}\0`).update(readFileSync(new URL(nom, base))).update('\0');
    }
  }
  return hachage.digest('hex').slice(0, 12);
})();
let adresseSite;
try { adresseSite = configurerAdresse(process.env); }
catch (incident) {
  console.error(`Jeux ne démarre pas : ${incident.message}`);
  process.exit(1);
}
const executerFichier = promisify(execFile);
const compresserBrotli = promisify(brotliCompress);
const compresserGzip = promisify(gzip);
const audioInclus = new URL('./public/audio/', import.meta.url);
const sousTitres = JSON.parse(readFileSync(new URL('./public/annonces.json', import.meta.url), 'utf8'));
const etatLocal = process.env.JEUX_ETAT ? resolve(process.env.JEUX_ETAT) : null;
const dossierDonnees = etatLocal && resolve(etatLocal, 'donnees');
const fichierDonnees = dossierDonnees && resolve(dossierDonnees, 'etat.json');
const fichierCarnet = dossierDonnees && resolve(dossierDonnees, 'carnet.json');
const dossierAudio = etatLocal && resolve(etatLocal, 'audio');
const dossierMaintenance = etatLocal && resolve(etatLocal, 'maintenance');
const dossierCommandes = dossierMaintenance && resolve(dossierMaintenance, 'commandes');
const demandeMiseAJour = dossierCommandes && resolve(dossierCommandes, 'demande');
const fichierStatut = dossierMaintenance && resolve(dossierMaintenance, 'statut.json');
const nomAudio = /^[a-z0-9]+(?:-[a-z0-9]+)*\.mp3$/;
const listePrenoms = Object.values(prenoms);
const tailleMaxAudio = 8 * 1024 * 1024;
const erreurHttp = (status, message) => Object.assign(new Error(message), { status });

// Une seule adresse : la passerelle Authentik protège tout le site, sauf /jouer (ouvert aux joueurs).
// Le site ne lit aucune identité : toute requête hors de /jouer est celle de l’hôte.
function configurerAdresse({ JEUX_URL }) {
  if (!JEUX_URL) return null;
  let adresse;
  try { adresse = new URL(JEUX_URL); } catch { adresse = null; }
  if (!adresse || adresse.protocol !== 'https:' || adresse.href !== adresse.origin + '/') {
    throw new Error(`JEUX_URL doit être une adresse HTTPS sans chemin, par exemple https://jeux.super-nono.cc (reçu : ${JEUX_URL}).`);
  }
  return adresse;
}

const anciennesAdresses = { 'hote-jeux.super-nono.cc': 'hote', 'jouer.super-nono.cc': 'jouer' };
const adresseParDefaut = 'https://jeux.super-nono.cc';
const codeSalon = /^[A-HJ-NP-Z2-9]{6}$/;

function nomRecu(req) {
  const valeur = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0].trim().toLowerCase();
  return valeur.replace(/:\d+$/, '');
}

// Vieux favori ou vieux QR code : on renvoie vers l’adresse unique, en gardant le salon.
function ancienneAdresse(req, url) {
  const type = anciennesAdresses[nomRecu(req)];
  if (!type || nomRecu(req) === adresseSite?.hostname) return null;
  const cible = adresseSite?.origin ?? adresseParDefaut;
  if (type === 'hote') return cible + url.pathname + url.search;
  const salon = (url.searchParams.get('salon') ?? '').toUpperCase();
  return cible + (codeSalon.test(salon) ? `/jouer/${salon}` : '/jouer');
}

function verifierEnvoi(req) {
  if (!['POST', 'PUT'].includes(req.method)) return;
  const type = req.headers['content-type'] ?? '';
  const typeAttendu = req.method === 'POST' ? /^application\/json(?:;|$)/i : /^(audio\/mpeg|application\/octet-stream)(?:;|$)/i;
  const origine = req.headers.origin;
  let origineValide = !origine;
  if (origine) {
    try {
      const recue = new URL(origine);
      origineValide = recue.origin === adresseSite?.origin || recue.host.toLowerCase() === String(req.headers.host ?? '').toLowerCase() ||
        recue.host.toLowerCase() === String(req.headers['x-forwarded-host'] ?? '').split(',')[0].trim().toLowerCase();
    } catch { origineValide = false; }
  }
  if (!origineValide || !typeAttendu.test(type)) throw erreurHttp(403, 'Origine ou format de requête invalide.');
}

const salons = new Map();
const presenceValide = 15_000;
const dureeDebatDemo = 60;
const dureeRoleDefaut = 60;
const dureeReprise = 10 * 60_000;
// Une question « etat » sans rien de neuf attend jusque-là la prochaine nouveauté. Plus court que presenceValide :
// un téléphone en attente reste « en ligne », et un téléphone disparu se voit toujours en 15 secondes.
const dureeAttente = 9_000;
const attentesParPlace = 3;
const joursAvantMenage = 30;
const annoncesDisponibles = (await readdir(audioInclus))
  .filter(nom => nomAudio.test(nom)).sort().map(nom => nom.slice(0, -4));
let son = { associations: {}, volume: 100, ambiance: 40 };
let compositions = [];
let dernierEnregistrement = Date.now();

function sauvegarder() {
  prevenirAttentes();
  noterPartiesFinies();
  if (!fichierDonnees) return;
  const date = Date.now();
  const donnees = [...salons.values()].map(({ sessions, demandes, presence, partie, ...salon }) => ({
    ...salon, sessions: [...sessions], demandes: [...demandes], partie: partie?.sauvegarde() ?? null,
  }));
  const temporaire = `${fichierDonnees}.tmp`;
  try {
    writeFileSync(temporaire, JSON.stringify({ version: 1, date, salons: donnees, son, compositions }), { mode: 0o600, flush: true });
    renameSync(temporaire, fichierDonnees);
    dernierEnregistrement = date;
  } catch (incident) {
    try { rmSync(temporaire, { force: true }); } catch {}
    console.error('Échec de sauvegarde :', incident.code);
    throw erreurHttp(503, 'Le serveur ne parvient pas à sauvegarder les parties.');
  }
}

function charger() {
  if (!fichierDonnees) return;
  mkdirSync(dossierDonnees, { recursive: true, mode: 0o700 });
  let contenu;
  try { contenu = readFileSync(fichierDonnees, 'utf8'); }
  catch (incident) { if (incident.code === 'ENOENT') return; throw incident; }
  let archive;
  try { archive = JSON.parse(contenu); }
  catch {
    // Fichier abîmé (disque plein, coupure) : on le met de côté sans le perdre, et le site démarre quand même.
    const copie = mettreDeCote();
    console.error(`Sauvegarde illisible, gardée dans ${copie}. Jeux démarre sans les anciens salons.`);
    return;
  }
  if (archive?.version !== 1 || !Array.isArray(archive.salons)) throw new Error('Version de sauvegarde Jeux inconnue.');
  son = { ...son, ...archive.son };
  compositions = archive.compositions ?? compositions;
  let copie;
  for (const enregistre of archive.salons) {
    try { chargerSalon(enregistre, archive.date); }
    catch (incident) {
      // Un seul salon abîmé ne doit pas empêcher les autres de reprendre.
      copie ??= mettreDeCote();
      console.error(`Salon ${enregistre?.code ?? 'inconnu'} illisible, gardé dans ${copie} : ${incident.message}`);
    }
  }
}

function mettreDeCote(fichier = fichierDonnees) {
  const copie = `${fichier}.illisible-${Date.now()}`;
  // Un lien ne prend aucune place, même disque plein, et chaque sauvegarde crée un fichier neuf : l’ancien reste intact.
  try { linkSync(fichier, copie); } catch { copyFileSync(fichier, copie); }
  return copie;
}

function chargerSalon({ sessions, demandes, partie, ...entree }, date) {
  entree.config.narration = false;
  entree.config.roleSecondes ??= dureeRoleDefaut;
  if (entree.demo) {
    entree.config.maire = true;
    if (!entree.config.debatSecondes) entree.config.debatSecondes = dureeDebatDemo;
  }
  const salon = { ...entree, presence: new Map(), sessions: new Map(sessions), demandes: new Map(demandes),
    partie: partie ? Partie.charger(partie, entree.joueurs, entree.config) : null };
  if (entree.demo && salon.partie?.tour.type === 'debat' && !partie.tour.echeance && !partie.tour.preparation) {
    salon.partie.tour.echeance = (partie.pauseDepuis ?? date) + dureeDebatDemo * 1000;
  }
  salon.partie?.geler('absence', date);
  salons.set(salon.code, salon);
}

// Carnet des soirées : le résultat de chaque partie finie, gardé à part des salons, pour l’hôte seulement.
// Son fichier n’est réécrit que lorsqu’une partie se termine ou qu’on efface une personne.
let carnet = [];
const carnetMax = 2000;
const chroniquesMax = 200;

function chargerCarnet() {
  if (!fichierCarnet) return;
  let contenu;
  try { contenu = readFileSync(fichierCarnet, 'utf8'); }
  catch (incident) { if (incident.code === 'ENOENT') return; throw incident; }
  try {
    const archive = JSON.parse(contenu);
    if (archive?.version !== 1 || !Array.isArray(archive.parties)) throw new Error('format inconnu');
    carnet = archive.parties;
  } catch (incident) {
    console.error(`Carnet illisible, gardé dans ${mettreDeCote(fichierCarnet)} : ${incident.message}`);
  }
}

function sauvegarderCarnet(nouveau) {
  if (fichierCarnet) {
    const temporaire = `${fichierCarnet}.tmp`;
    try {
      writeFileSync(temporaire, JSON.stringify({ version: 1, parties: nouveau }), { mode: 0o600, flush: true });
      renameSync(temporaire, fichierCarnet);
    } catch (incident) {
      try { rmSync(temporaire, { force: true }); } catch {}
      console.error('Échec de sauvegarde du carnet :', incident.code);
      throw erreurHttp(503, 'Le serveur ne parvient pas à sauvegarder le carnet.');
    }
  }
  carnet = nouveau;
}

// Chaque partie finie entre une seule fois au carnet, dès l’annonce de la victoire. Les démos n’y vont pas.
function noterPartiesFinies() {
  for (const { partie, demo, bots = [], code } of salons.values()) {
    if (demo || !partie?.gagnant || partie.auCarnet) continue;
    if (!carnet.some(({ id }) => id === partie.id)) {
      const { joueurs, ...resultat } = partie.resultat();
      const entree = { ...resultat, code, joueurs: joueurs.map(({ id, ...joueur }) => ({ ...joueur, ...(bots.includes(id) && { bot: true }) })) };
      const parties = [...carnet, entree].slice(-carnetMax);
      // Le récit complet des plus anciennes s’efface ; leur résultat reste.
      if (parties.length > chroniquesMax) delete parties[parties.length - chroniquesMax - 1].chronique;
      // Un disque plein ne doit pas bloquer la partie : on réessaie à la sauvegarde suivante.
      try { sauvegarderCarnet(parties); } catch { continue; }
    }
    partie.auCarnet = true;
  }
}

const memeNom = (a, b) => a.toLocaleLowerCase('fr') === b.toLocaleLowerCase('fr');

// Efface une personne : ses parties restent pour les autres, mais son prénom disparaît partout, récits compris.
function effacerPersonne(nom) {
  if (typeof nom !== 'string' || !carnet.some(partie => partie.joueurs.some(joueur => !joueur.bot && memeNom(joueur.nom, nom)))) {
    throw erreurHttp(404, 'Cette personne n’est pas dans le carnet.');
  }
  const remplacement = 'Quelqu’un';
  const mot = new RegExp(`(?<![\\p{L}\\p{N}])${nom.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu');
  sauvegarderCarnet(carnet.map(partie => partie.joueurs.some(joueur => !joueur.bot && memeNom(joueur.nom, nom)) ? {
    ...partie,
    joueurs: partie.joueurs.map(joueur => !joueur.bot && memeNom(joueur.nom, nom) ? { ...joueur, nom: remplacement, efface: true } : joueur),
    ...(partie.chronique && { chronique: partie.chronique.map(ligne => ({ ...ligne, texte: ligne.texte.replace(mot, remplacement) })) }),
  } : partie));
}

// Le récit reste au serveur tant qu’on n’ouvre pas la partie : le carnet entier voyage léger.
const carnetSansRecits = () => ({ parties: carnet.map(({ chronique, ...partie }) => ({ ...partie, recit: Boolean(chronique?.length) })).reverse() });

// Un salon clôturé, ou dont la dernière partie est finie, s’efface après trente jours sans visite.
function faireLeMenage(maintenant = Date.now()) {
  let efface = false;
  for (const salon of salons.values()) {
    const fini = salon.cloture || (salon.partie ? salon.partie.gagnant && (salon.demo || salon.partie.auCarnet) : salon.prochainNumero > 0);
    if (!fini || maintenant - Math.max(salon.activite, salon.cloture || 0) < joursAvantMenage * 86_400_000) continue;
    salons.delete(salon.code);
    efface = true;
  }
  return efface;
}

const estBot = (salon, id) => salon.bots?.includes(id) === true;

function enLigne(salon, id, maintenant = Date.now()) {
  return estBot(salon, id) || maintenant - (salon.presence.get(id) ?? 0) < presenceValide;
}

function choixDuBot(salon, bot, type, cibles) {
  if (type === 'voyante' && salon.partie.tour.revelationAttendue) return 'confirmer';
  if (type === 'sorciere') return { soin: false, poison: null };
  if (type === 'loups') {
    const choixHumain = [...salon.partie.tour.reponses].find(([id, cible]) => !estBot(salon, id) && cible != null)?.[1];
    if (choixHumain) return choixHumain;
  }
  if (type === 'cupidon') return [...cibles.filter(id => estBot(salon, id)),
    ...cibles.filter(id => !estBot(salon, id))].slice(0, 2);
  return cibles.find(id => id !== bot && estBot(salon, id))
    ?? cibles.find(id => id !== bot && id !== salon.config.hote) ?? cibles.find(id => id !== bot) ?? cibles[0] ?? null;
}

function actualiserPartie(salon, maintenant = Date.now()) {
  const partie = salon.partie;
  if (salon.cloture || !partie || (partie.gagnant && !partie.tour.preparation)) return false;
  if (!enLigne(salon, salon.config.hote, maintenant)) salon.config.narration = false;
  if (![...salon.presence.values()].some(date => maintenant - date < presenceValide)) {
    return partie.geler('absence', maintenant);
  }
  const sonRequis = salon.config.narrationObligatoire && !['distribution', 'lancement'].includes(partie.tour.type);
  if (sonRequis && partie.pause !== 'manuelle') {
    if (!partie.pause && partie.tour.preparation?.limite <= maintenant) salon.config.narration = false;
    if (!salon.config.narration) return partie.geler('son', maintenant);
  }
  let change = ['absence', 'son'].includes(partie.pause) && partie.reprendre(maintenant);
  if (partie.pause) return change;
  if (!salon.config.narration && partie.demarrerChrono(null, maintenant)) change = true;
  if (partie.actualiserTemps(maintenant)) change = true;
  if (salon.bots?.length) {
    for (let i = 0; i < 64 && !partie.gagnant; i++) {
      if (partie.tour.preparation) break;
      const { acteurs, cibles, type, numero, reponses } = partie.tour;
      const choixHumain = type === 'loups'
        ? [...reponses].find(([id, cible]) => !estBot(salon, id) && cible != null)?.[1] : undefined;
      const bot = acteurs.find(id => estBot(salon, id) &&
        (!reponses.has(id) || (choixHumain !== undefined && reponses.get(id) !== choixHumain)));
      if (!bot) break;
      let choix;
      // Les bots suivent les humains pour passer le vote ; ils ne décident jamais à la place du maire.
      if (partie.peutPasserVote() && partie.modePassage() !== 'maire') {
        const humains = acteurs.filter(id => !estBot(salon, id));
        const voixPourPasser = humains.filter(id => reponses.get(id) === votePasse).length;
        const enAttente = humains.filter(id => !reponses.has(id)).length;
        const seuil = partie.modePassage() === 'unanimite' ? humains.length - 0.5 : humains.length / 2;
        if (humains.length && voixPourPasser > seuil) choix = votePasse;
        else if (humains.length && voixPourPasser + enAttente > seuil) break;
      }
      partie.agir(bot, numero, choix ?? choixDuBot(salon, bot, type, cibles));
      change = true;
    }
  }
  return change;
}

charger();
chargerCarnet();
let prochainMenage = 0;
setInterval(() => {
  try {
    const maintenant = Date.now();
    let change = false;
    if (maintenant >= prochainMenage) {
      prochainMenage = maintenant + 3_600_000;
      noterPartiesFinies();
      change = faireLeMenage(maintenant);
    }
    for (const salon of salons.values()) if (actualiserPartie(salon, maintenant)) change = true;
    if (change || (maintenant - dernierEnregistrement >= 30_000 &&
        [...salons.values()].some(salon => salon.activite > dernierEnregistrement))) sauvegarder();
  } catch (incident) { console.error(incident.message); }
  // Ce qui change avec le temps seul (joueur parti, « passer les absents ») se voit ici, une fois par seconde.
  repondreAttentes();
}, 1000).unref();

function pointer(salon, id) {
  salon.activite = Date.now();
  salon.presence.set(id, salon.activite);
}

function resume(salon, id) {
  const enLigneNombre = salon.cloture ? 0 : salon.joueurs.filter(j => enLigne(salon, j.id)).length;
  const statut = salon.cloture ? 'cloturee' : salon.partie?.gagnant ? 'terminee'
    : salon.partie?.pause || enLigneNombre === 0 ? 'pause'
    : salon.partie ? 'en-cours' : 'ouvert';
  return {
    code: salon.code, statut, demo: salon.demo, activite: salon.activite, enLigne: enLigneNombre,
    joueurs: salon.joueurs.length, total: salon.total, jour: salon.partie?.jour ?? 0,
    nom: salon.joueurs.find(j => j.id === id)?.nom,
  };
}
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const jeton = () => randomBytes(32).toString('base64url');

function session(salon, joueur, connecter = true) {
  const token = jeton();
  salon.sessions.set(token, joueur.id);
  if (connecter) pointer(salon, joueur.id);
  return token;
}

function ajouter(salon, nom) {
  if (typeof nom !== 'string' || !nom.trim() || nom.trim().length > 24) {
    throw new Error('Saisis un pseudo de 1 à 24 caractères.');
  }
  const propre = nom.trim();
  if (salon.joueurs.some(j => j.nom.toLowerCase() === propre.toLowerCase())) {
    throw new Error('Ce prénom est déjà utilisé dans le salon.');
  }
  const joueur = { id: randomUUID(), nom: propre };
  salon.joueurs.push(joueur);
  return joueur;
}

function identiteJoueur(data, listeImposee = false) {
  if (!listeImposee && !Object.hasOwn(data, 'prenom')) return data.nom;
  const valeur = data.prenom ?? data.nom;
  const prenom = typeof valeur === 'string' ? valeur.normalize('NFC') : '';
  if (!listePrenoms.includes(prenom)) throw erreurHttp(400, 'Choisis un prénom dans la liste.');
  return prenom;
}

function modifierBots(salon, action, id) {
  if (salon.partie) throw erreurHttp(409, 'Les bots se règlent avant le tirage des cartes.');
  const joueurs = salon.joueurs.slice();
  const bots = salon.bots ?? [];
  if (action === 'ajouterbot') {
    if (joueurs.length >= salon.total) throw erreurHttp(409, 'Le salon est complet.');
    let numero = 1;
    while (joueurs.some(joueur => joueur.nom.toLowerCase() === `bot ${numero}`)) numero++;
    salon.bots = [...bots, ajouter(salon, `Bot ${numero}`).id];
  } else {
    if (!estBot(salon, id)) throw erreurHttp(404, 'Ce bot n’existe plus.');
    salon.joueurs = joueurs.filter(joueur => joueur.id !== id);
    salon.bots = bots.filter(bot => bot !== id);
  }
  try { sauvegarder(); }
  catch (incident) { salon.joueurs = joueurs; salon.bots = bots; throw incident; }
}

function duree(valeur = 0) {
  if (!Number.isInteger(valeur) || (valeur !== 0 && (valeur < 15 || valeur > 900))) {
    throw new Error('Indique entre 0,25 et 15 minutes, ou 0 pour désactiver le chronomètre.');
  }
  return valeur;
}

function reglagePartie(data) {
  const regles = verifierConfiguration(data.total, data.composition, data.ordre);
  const passageVote = data.passageVote ?? 'majorite';
  const passagePortee = data.passagePortee ?? 'premier';
  if (!Object.hasOwn(modesPassage, passageVote) || !Object.hasOwn(porteesPassage, passagePortee)) {
    throw new Error('Choisis comment le village peut passer le vote.');
  }
  return { ...regles, maire: data.maire === true, discret: data.discret === true, passageVote, passagePortee,
    debatSecondes: duree(data.debatSecondes ?? 120), voteSecondes: duree(data.voteSecondes ?? 60),
    roleSecondes: duree(data.roleSecondes ?? dureeRoleDefaut) };
}

function creer(data, demo = false) {
  if (salons.size >= 500) throw erreurHttp(503, 'Le serveur a atteint sa capacité. Supprime des salons depuis Administration.');
  const config = reglagePartie(data);
  if (Object.hasOwn(data, 'prenom')) config.annoncesEliminations = true;
  let code;
  do { code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join(''); }
  while (salons.has(code));
  const salon = {
    code, total: data.total, joueurs: [], sessions: new Map(), demandes: new Map(), partie: null,
    presence: new Map(), activite: Date.now(), prochainNumero: 0, config, demo,
  };
  const hote = ajouter(salon, identiteJoueur(data));
  salon.config.hote = hote.id;
  const cle = session(salon, hote);
  if (demo) {
    salon.bots = ['Alice (bot)', 'Camille (bot)', 'Sam (bot)', 'Lou (bot)'].map(nom => ajouter(salon, nom).id);
    config.narrationObligatoire = true;
    salon.partie = new Partie(salon.joueurs, config, 0);
    const voyante = salon.joueurs.find(({ id }) => salon.partie.cartes.get(id) === 'voyante').id;
    salon.partie.cartes.set(voyante, salon.partie.cartes.get(hote.id));
    salon.partie.cartes.set(hote.id, 'voyante');
    actualiserPartie(salon);
  }
  salons.set(code, salon);
  try { sauvegarder(); }
  catch (incident) { salons.delete(code); throw incident; }
  return { code, token: cle };
}

function animateur(salon, id) {
  return id === salon.config.hote || id === salon.config.cohote;
}

function passerDisponibles(salon) {
  if (!salon.partie || ['distribution', 'lancement', 'debat', 'attenteNuit', 'egaliteElection', 'egaliteVote'].includes(salon.partie.tour.type)) return [];
  return salon.partie.absents(id => enLigne(salon, id));
}

function vue(salon, joueur) {
  const hote = joueur === salon.config.hote;
  const anime = animateur(salon, joueur);
  const partie = salon.cloture ? null : salon.partie?.vue(joueur);
  if (partie && anime) partie.peutPasser = passerDisponibles(salon).length > 0;
  if (partie?.annonceLue) partie.sousTitre = partie.messageEliminationLue ?? sousTitres[partie.annonceLue];
  const etat = {
    code: salon.code, version, total: salon.total, joueur, hote, anime, hoteId: salon.config.hote, cohoteId: salon.config.cohote,
    demo: salon.demo, horloge: Date.now(), son,
    joueurs: salon.joueurs.map(j => ({ ...j, bot: estBot(salon, j.id), enLigne: !salon.cloture && enLigne(salon, j.id) })),
    resume: resume(salon, joueur),
    config: { composition: salon.config.composition, ordre: salon.config.ordre, maire: salon.config.maire, discret: salon.config.discret,
      passageVote: salon.config.passageVote ?? 'majorite', passagePortee: salon.config.passagePortee ?? 'premier',
      debatSecondes: salon.config.debatSecondes, voteSecondes: salon.config.voteSecondes, roleSecondes: salon.config.roleSecondes,
      causesVisibles: salon.config.causesVisibles === true },
    partie: partie ?? null,
    demandes: hote && !salon.cloture ? [...salon.demandes.values()].filter(d => d.statut === 'attente' && Date.now() - d.date <= dureeReprise).map(({ id, joueur }) => ({
      id, nom: salon.joueurs.find(j => j.id === joueur).nom,
    })) : [],
  };
  // Signature de tout ce qui s’affiche, sans l’heure ni la dernière activité, qui changent à chaque appel.
  const { horloge, resume: { activite, ...resumeStable }, ...stable } = etat;
  etat.signature = createHash('sha1').update(JSON.stringify([stable, resumeStable])).digest('base64url');
  return etat;
}

// Le téléphone envoie la signature qu’il affiche déjà : si rien n’a bougé, la réponse tient en une ligne.
function vueSiChangee(salon, joueur, connue) {
  const etat = vue(salon, joueur);
  return connue && connue === etat.signature ? { inchange: true, horloge: etat.horloge } : etat;
}

// Écrans qui réagissent tout de suite : le téléphone laisse sa question ouverte, le serveur répond dès que sa vue change.
const attentes = new Set();
let reveilPrevu = false;

function prevenirAttentes() {
  if (reveilPrevu || !attentes.size) return;
  reveilPrevu = true;
  // Une seule vérification par lot de changements, une fois la requête en cours terminée.
  setImmediate(() => { reveilPrevu = false; repondreAttentes(); });
}

function repondreAttentes(tout = false) {
  for (const attente of [...attentes]) attente.verifier(tout);
}

function attendreChangement(res, salon, token, signature) {
  if ([...attentes].filter(attente => attente.token === token).length >= attentesParPlace) return null;
  return new Promise((resolve, reject) => {
    const finir = (suite, valeur) => {
      if (!attentes.delete(attente)) return;
      clearTimeout(attente.minuterie);
      res.off('close', attente.abandon);
      suite(valeur);
    };
    const attente = {
      token,
      abandon: () => finir(resolve, null),
      verifier(tout) {
        try {
          const joueur = salon.sessions.get(token);
          if (salons.get(salon.code) !== salon) throw erreurHttp(404, 'Ce salon n’existe plus.');
          if (!joueur) throw erreurHttp(401, 'Session expirée. Demande à reprendre ta place.');
          const vue = vueSiChangee(salon, joueur, signature);
          if (tout || !vue.inchange) finir(resolve, vue);
        } catch (incident) { finir(reject, incident); }
      },
    };
    attente.minuterie = setTimeout(() => attente.verifier(true), dureeAttente);
    res.on('close', attente.abandon);
    attentes.add(attente);
  });
}

// Seules actions possibles depuis /jouer. Tout le reste (lancer, réglages, bots, co-hôte, reprises, narration…) est côté hôte.
// Les actions d’animation (pause, passer…) restent réservées à l’hôte ou au co-hôte qu’il a désigné : vérifié plus bas.
const actionsJoueurs = new Set(['rejoindre', 'recuperer', 'reprise', 'apercu', 'etat', 'absence', 'agir',
  'chronometre', 'pause', 'reprendre', 'passer', 'prolonger']);

function gerer(salon, action, data, token, mode) {
  if (mode === 'invite' && !actionsJoueurs.has(action)) throw erreurHttp(403, 'Cette action est réservée à l’hôte.');
  if (salon.demo && (mode !== 'hote' || !salon.sessions.has(token))) throw erreurHttp(404, 'Cette démo est réservée à son administrateur.');
  if (!salon.demo && mode === 'invite' && (salon.sessions.get(token) === salon.config.hote ||
      (action === 'recuperer' && data.joueur === salon.config.hote))) {
    throw erreurHttp(403, 'La place de l’hôte s’ouvre depuis l’espace hôte, pas depuis la page des joueurs.');
  }
  if (mode === 'hote' && action === 'rejoindre') {
    throw erreurHttp(403, 'Rejoins la partie avec le lien des joueurs (/jouer).');
  }
  if (salon.cloture && !['apercu', 'etat', 'absence'].includes(action)) {
    throw erreurHttp(410, 'Cette partie a été terminée par l’administration.');
  }
  if (action === 'rejoindre') {
    if (salon.partie || salon.joueurs.length >= salon.total) throw new Error('Ce salon est complet ou la partie a commencé.');
    const activite = salon.activite;
    const nouveau = ajouter(salon, identiteJoueur(data, salon.config.annoncesEliminations));
    const cle = session(salon, nouveau);
    try { sauvegarder(); }
    catch (incident) {
      salon.joueurs.pop();
      salon.sessions.delete(cle);
      salon.presence.delete(nouveau.id);
      salon.activite = activite;
      throw incident;
    }
    return { code: salon.code, token: cle };
  }
  if (action === 'recuperer') {
    if (estBot(salon, data.joueur) || !salon.joueurs.some(j => j.id === data.joueur)) throw new Error('Cette place n’existe plus.');
    const maintenant = Date.now();
    for (const [secret, demande] of salon.demandes) {
      if (maintenant - demande.date > dureeReprise) salon.demandes.delete(secret);
    }
    if (salon.demandes.size >= 40) throw new Error('Trop de demandes de reprise. Réessaie plus tard.');
    const secret = jeton();
    salon.demandes.set(secret, { id: randomUUID(), joueur: data.joueur, statut: 'attente', date: maintenant });
    sauvegarder();
    return { secret };
  }
  if (action === 'reprise') {
    const demande = salon.demandes.get(token);
    if (!demande || Date.now() - demande.date > dureeReprise) throw new Error('La demande a expiré.');
    if (mode === 'invite' && demande.joueur === salon.config.hote) {
      throw erreurHttp(403, 'La place de l’hôte s’ouvre depuis l’espace hôte, pas depuis la page des joueurs.');
    }
    return { statut: demande.statut, token: demande.token };
  }
  const joueur = salon.sessions.get(token);
  if (!joueur) throw Object.assign(new Error('Session expirée. Demande à reprendre ta place.'), { status: 401 });
  if (action === 'apercu') return resume(salon, joueur);
  if (salon.cloture) return action === 'etat' ? vueSiChangee(salon, joueur, data.signature) : resume(salon, joueur);
  if (action === 'absence') {
    salon.presence.delete(joueur);
    prevenirAttentes();
    if (joueur === salon.config.hote) salon.config.narration = false;
    if (actualiserPartie(salon)) sauvegarder();
    return resume(salon, joueur);
  }
  pointer(salon, joueur);
  if (actualiserPartie(salon)) sauvegarder();
  if (action === 'etat') return vueSiChangee(salon, joueur, data.signature);
  if (action === 'agir') {
    if (!salon.partie) throw new Error('La partie n’a pas commencé.');
    const precedent = fichierDonnees && structuredClone(salon.partie.sauvegarde());
    try {
      salon.partie.agir(joueur, data.numero, data.choix);
      actualiserPartie(salon);
      sauvegarder();
    } catch (incident) {
      if (precedent) salon.partie = Partie.charger(precedent, salon.joueurs, salon.config);
      throw incident;
    }
    return vue(salon, joueur);
  }
  if (action === 'narration') {
    if (joueur !== salon.config.hote) throw erreurHttp(403, 'La narration utilise le téléphone de l’hôte.');
    salon.config.narration = data.active === true;
    const partie = salon.partie;
    prevenirAttentes();
    if (data.active === true && partie?.pause === 'son' && partie.tour.preparation) {
      partie.tour.preparation.limite = Date.now() + 90_000;
    }
    if (actualiserPartie(salon)) sauvegarder();
    return { active: salon.config.narration };
  }
  if (action === 'chronometre') {
    if (!animateur(salon, joueur)) throw erreurHttp(403, 'Action réservée à l’animateur du salon.');
    if (data.annonce !== undefined && joueur !== salon.config.hote) {
      throw erreurHttp(403, 'La narration utilise le téléphone de l’hôte.');
    }
    const partie = salon.partie;
    if (partie && partie.id === data.partieId) {
      if (data.lecture === true) {
        if (salon.config.narration && joueur === salon.config.hote) {
          partie.suivreAnnonce(data.annonce);
          prevenirAttentes();
        }
      } else if ((Number.isInteger(data.annonce) || (!salon.config.narrationObligatoire && data.phase === partie.tour.numero)) &&
        partie.demarrerChrono(data.annonce)) {
        actualiserPartie(salon);
        sauvegarder();
      }
    }
    return { ok: true };
  }
  if (['pause', 'reprendre', 'passer', 'prolonger'].includes(action)) {
    if (!animateur(salon, joueur)) throw erreurHttp(403, 'Action réservée à l’animateur du salon.');
    if (!salon.partie || salon.partie.gagnant) throw new Error('La partie est terminée ou n’a pas commencé.');
    if (action === 'pause') salon.partie.geler('manuelle');
    if (action === 'reprendre') {
      if (salon.partie.pause === 'son') throw erreurHttp(409, 'L’hôte doit réactiver le son.');
      salon.partie.reprendre();
    }
    if (action === 'passer') salon.partie.passer(passerDisponibles(salon));
    if (action === 'prolonger') salon.partie.prolonger();
    actualiserPartie(salon);
    sauvegarder();
    return vue(salon, joueur);
  }
  if (joueur !== salon.config.hote) throw Object.assign(new Error('Cette action est réservée à l’hôte.'), { status: 403 });
  if (['ajouterbot', 'retirerbot'].includes(action)) {
    modifierBots(salon, action, data.joueur);
    return vue(salon, joueur);
  }
  if (action === 'reglages') {
    if (salon.partie) throw erreurHttp(409, 'Modifie les réglages avant le tirage des cartes.');
    if (salon.demo) throw new Error('La démo garde ses réglages.');
    if (!Number.isInteger(data.total) || data.total < salon.joueurs.length) {
      throw new Error(`Le salon compte déjà ${salon.joueurs.length} joueurs : retire des bots ou garde au moins ${salon.joueurs.length} places.`);
    }
    const avant = { config: salon.config, total: salon.total };
    salon.config = { ...salon.config, ...reglagePartie(data) };
    salon.total = data.total;
    try { sauvegarder(); }
    catch (incident) { Object.assign(salon, avant); throw incident; }
    return vue(salon, joueur);
  }
  if (action === 'causes') {
    salon.config.causesVisibles = data.visibles === true;
    sauvegarder();
    return vue(salon, joueur);
  }
  if (action === 'cohote') {
    const id = data.joueur;
    if (id !== null && (id === salon.config.hote || estBot(salon, id) || !salon.joueurs.some(j => j.id === id))) {
      throw new Error('Choisis un invité du salon.');
    }
    if (salon.demo) throw new Error('La démo se joue en solo.');
    if (salon.partie) salon.partie.changerCohote(id);
    else salon.config.cohote = id;
  } else if (action === 'decision') {
    const demande = [...salon.demandes.values()].find(d => d.id === data.id && d.statut === 'attente' && Date.now() - d.date <= dureeReprise);
    if (!demande) throw new Error('Cette demande a expiré.');
    demande.statut = data.accepte === true ? 'acceptee' : 'refusee';
    if (demande.statut === 'acceptee') {
      for (const [cle, place] of salon.sessions) if (place === demande.joueur) salon.sessions.delete(cle);
      salon.presence.delete(demande.joueur);
      for (const autre of salon.demandes.values()) {
        if (autre !== demande && autre.joueur === demande.joueur && autre.statut === 'attente') autre.statut = 'refusee';
      }
      demande.token = session(salon, { id: demande.joueur }, false);
    }
  } else if (action === 'lancer') {
    if (salon.partie || salon.joueurs.length !== salon.total) throw new Error('Toutes les places doivent être occupées.');
    if (!salon.joueurs.every(j => enLigne(salon, j.id))) throw new Error('Attends que tous les joueurs soient de retour.');
    salon.config.narrationObligatoire = true;
    salon.partie = new Partie(salon.joueurs, salon.config, salon.prochainNumero);
    actualiserPartie(salon);
  } else if (action === 'retour') {
    if (salon.partie?.tour.type !== 'fin' || salon.partie.tour.preparation) throw new Error('Attends la fin de la partie.');
    salon.prochainNumero = salon.partie.numero;
    if (salon.demo) {
      salon.partie = new Partie(salon.joueurs, salon.config, salon.prochainNumero);
      const voyante = salon.joueurs.find(({ id }) => salon.partie.cartes.get(id) === 'voyante').id;
      salon.partie.cartes.set(voyante, salon.partie.cartes.get(joueur));
      salon.partie.cartes.set(joueur, 'voyante');
      actualiserPartie(salon);
    } else salon.partie = null;
  } else throw Object.assign(new Error('Action inconnue.'), { status: 404 });
  sauvegarder();
  return vue(salon, joueur);
}

async function statutMaintenance() {
  if (!dossierCommandes || !(await stat(dossierCommandes).catch(() => null))?.isDirectory()) return { actif: false };
  const precedent = await readFile(fichierStatut, 'utf8').then(JSON.parse).catch(() => ({}));
  const demande = Boolean(await stat(demandeMiseAJour).catch(() => null));
  return { ...precedent, actif: true, statut: demande && precedent.statut !== 'en-cours' ? 'en-attente' : precedent.statut ?? 'pret' };
}

async function planifierMiseAJour(confirme) {
  if (!confirme) throw erreurHttp(400, 'Confirme le redémarrage avant de lancer la mise à jour.');
  const maintenance = await statutMaintenance();
  if (!maintenance.actif) throw erreurHttp(503, 'Le service de mise à jour n’est pas installé dans ce conteneur.');
  if (['en-attente', 'en-cours'].includes(maintenance.statut)) throw erreurHttp(409, 'Une mise à jour est déjà en cours.');
  try { await writeFile(demandeMiseAJour, '', { flag: 'wx', mode: 0o600 }); }
  catch (incident) {
    if (incident.code === 'EEXIST') throw erreurHttp(409, 'Une mise à jour est déjà en cours.');
    throw erreurHttp(503, 'Impossible de transmettre la demande au service système.');
  }
  return { ...maintenance, statut: 'en-attente' };
}

async function audiosAdmin() {
  const inclus = await readdir(audioInclus);
  const personnalises = dossierAudio ? await readdir(dossierAudio).catch(() => []) : [];
  return [...new Set([...inclus, ...personnalises])].filter(nom => nomAudio.test(nom)).sort()
    .map(nom => ({ nom, fourni: inclus.includes(nom), personnalise: personnalises.includes(nom) }));
}

async function enregistrerAudio(req, nom) {
  if (!dossierAudio) throw erreurHttp(503, 'Le dossier des audios personnalisés est indisponible.');
  if (!nomAudio.test(nom) || nom.length > 80) throw erreurHttp(400, 'Utilise un nom MP3 en minuscules, avec des tirets.');
  if (Number(req.headers['content-length']) > tailleMaxAudio) throw erreurHttp(413, 'Le fichier doit faire au plus 8 Mio.');
  const morceaux = [];
  let taille = 0;
  for await (const morceau of req.iterator({ destroyOnReturn: false })) {
    taille += morceau.length;
    if (taille > tailleMaxAudio) {
      req.resume();
      throw erreurHttp(413, 'Le fichier doit faire au plus 8 Mio.');
    }
    morceaux.push(morceau);
  }
  if (!taille) throw erreurHttp(400, 'Sélectionne un fichier MP3.');
  const temporaire = await mkdtemp(resolve(dossierAudio, '.import-'));
  try {
    const chemin = resolve(temporaire, 'annonce.mp3');
    await writeFile(chemin, Buffer.concat(morceaux), { mode: 0o600 });
    try {
      await executerFichier('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-f', 'mp3', '-i', chemin,
        '-map', '0:a:0', '-f', 'null', '-'], { timeout: 12_000, maxBuffer: 32_768 });
    } catch {
      throw erreurHttp(422, 'Le fichier est illisible ou n’est pas un MP3 valide.');
    }
    await rename(chemin, resolve(dossierAudio, nom));
  } finally { await rm(temporaire, { recursive: true, force: true }); }
  return { nom };
}

function modifierSalon(code, action, data) {
  const salon = salons.get(code);
  if (!salon) throw erreurHttp(404, 'Ce salon n’existe plus.');
  if (data.confirme !== true) throw erreurHttp(400, 'Confirme cette action.');
  if (action === 'terminer') {
    if (salon.cloture) return;
    salon.cloture = Date.now();
    try { sauvegarder(); }
    catch (incident) { delete salon.cloture; throw incident; }
  } else {
    salons.delete(code);
    try { sauvegarder(); }
    catch (incident) { salons.set(code, salon); throw incident; }
  }
}

function enregistrerComposition(data) {
  const nom = typeof data.nom === 'string' ? data.nom.trim() : '';
  if (!nom || nom.length > 35) throw erreurHttp(400, 'Saisis un nom de 1 à 35 caractères.');
  const ancienne = data.id === undefined ? null : compositions.find(composition => composition.id === data.id);
  if (data.id !== undefined && !ancienne) throw erreurHttp(404, 'Cette composition n’existe plus.');
  if (compositions.some(composition => composition !== ancienne && composition.nom.toLowerCase() === nom.toLowerCase())) {
    throw erreurHttp(409, 'Ce nom de composition est déjà utilisé.');
  }
  const nouvelle = { id: ancienne?.id ?? randomUUID(), nom, total: data.total, ...reglagePartie(data) };
  const avant = compositions;
  compositions = ancienne ? compositions.map(composition => composition === ancienne ? nouvelle : composition) : [...compositions, nouvelle];
  try { sauvegarder(); }
  catch (incident) { compositions = avant; throw incident; }
  return { composition: nouvelle, compositions };
}

// Administration : uniquement appelée depuis l’espace hôte (jamais sous /jouer).
async function admin(req, res, chemin) {
  if (req.method === 'GET' && chemin === '/api/admin') {
    const liste = [...salons.values()].map(salon => {
      const { nom, ...infos } = resume(salon, salon.config.hote);
      return { ...infos, hote: nom };
    }).sort((a, b) => b.activite - a.activite);
    return json(res, 200, { salons: liste, compositions, audios: await audiosAdmin(), stockageAudio: Boolean(dossierAudio), version, son, annonces: annoncesDisponibles, maintenance: await statutMaintenance() });
  }
  const suivi = chemin.match(/^\/api\/admin\/salons\/([A-HJ-NP-Z2-9]{6})\/suivi$/);
  if (req.method === 'GET' && suivi) {
    const salon = salons.get(suivi[1]);
    if (!salon) throw erreurHttp(404, 'Ce salon n’existe plus.');
    return json(res, 200, { code: salon.code, partie: salon.partie?.suivi() ?? null });
  }
  const causes = chemin.match(/^\/api\/admin\/salons\/([A-HJ-NP-Z2-9]{6})\/causes$/);
  if (req.method === 'POST' && causes) {
    const salon = salons.get(causes[1]);
    if (!salon) throw erreurHttp(404, 'Ce salon n’existe plus.');
    salon.config.causesVisibles = (await lire(req)).visibles === true;
    sauvegarder();
    return json(res, 200, { code: salon.code, partie: salon.partie?.suivi() ?? null });
  }
  if (req.method === 'GET' && chemin === '/api/admin/carnet') return json(res, 200, carnetSansRecits());
  const recit = chemin.match(/^\/api\/admin\/carnet\/([0-9a-f-]{36})$/);
  if (req.method === 'GET' && recit) {
    const partie = carnet.find(({ id }) => id === recit[1]);
    if (!partie) throw erreurHttp(404, 'Cette partie n’est plus dans le carnet.');
    return json(res, 200, partie);
  }
  if (req.method === 'POST' && chemin === '/api/admin/carnet/effacer') {
    const { nom, confirme } = await lire(req);
    if (confirme !== true) throw erreurHttp(400, 'Confirme cette action.');
    effacerPersonne(nom);
    return json(res, 200, carnetSansRecits());
  }
  const gestion = chemin.match(/^\/api\/admin\/salons\/([A-HJ-NP-Z2-9]{6})\/(terminer|supprimer)$/);
  if (req.method === 'POST' && gestion) {
    modifierSalon(gestion[1], gestion[2], await lire(req));
    return json(res, 200, { ok: true });
  }
  if (req.method === 'POST' && chemin === '/api/admin/compositions') {
    return json(res, 200, enregistrerComposition(await lire(req)));
  }
  if (req.method === 'POST' && chemin === '/api/admin/son') {
    const { evenement, fichier, volume, ambiance = son.ambiance } = await lire(req);
    if ([volume, ambiance].some(niveau => !Number.isInteger(niveau) || niveau < 0 || niveau > 100) ||
        !annoncesDisponibles.includes(evenement) ||
        (fichier !== '' && !(await audiosAdmin()).some(audio => audio.nom === fichier))) {
      throw erreurHttp(400, 'Sélectionne une annonce, un MP3 disponible et un volume entre 0 et 100.');
    }
    const associations = { ...son.associations };
    if (fichier) associations[evenement] = fichier;
    else delete associations[evenement];
    son = { volume, ambiance, associations };
    sauvegarder();
    return json(res, 200, son);
  }
  if (req.method === 'POST' && chemin === '/api/admin/miseajour') {
    return json(res, 202, await planifierMiseAJour((await lire(req)).confirme === true));
  }
  const fichier = chemin.match(/^\/api\/admin\/audio\/([a-z0-9-]+\.mp3)$/);
  if (req.method === 'PUT' && fichier) return json(res, 200, await enregistrerAudio(req, fichier[1]));
  return json(res, 404, { erreur: 'Action inconnue.' });
}

async function lire(req) {
  let texte = '';
  for await (const morceau of req.setEncoding('utf8')) {
    texte += morceau;
    if (texte.length > 8192) throw Object.assign(new Error('Requête trop grande.'), { status: 413 });
  }
  let data;
  try { data = texte ? JSON.parse(texte) : {}; } catch { throw erreurHttp(400, 'Requête invalide.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Requête invalide.');
  return data;
}

function json(res, status, objet) {
  const entetes = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Jeux-Version': version };
  const contenu = Buffer.from(JSON.stringify(objet));
  // Une vue de partie pèse 3 à 17 Ko : compressée, quatre à six fois moins. Les petites réponses partent telles quelles.
  if (contenu.length < 1400 || !/\bgzip\b/.test(res.req.headers['accept-encoding'] ?? '')) {
    res.writeHead(status, { ...entetes, 'Content-Length': contenu.length });
    return res.end(contenu);
  }
  compresserGzip(contenu, { level: 5 }).then(compresse => {
    res.writeHead(status, { ...entetes, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', 'Content-Length': compresse.length });
    res.end(compresse);
  }).catch(() => res.destroy());
}

const formats = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', png: 'image/png', svg: 'image/svg+xml', woff2: 'font/woff2', mp3: 'audio/mpeg', ico: 'image/x-icon', webmanifest: 'application/manifest+json; charset=utf-8', webp: 'image/webp' };
const lienDeconnexion = '/outpost.goauthentik.io/sign_out';
// Fichiers utiles à tout le monde : servis à la racine (hôte) et sous /jouer (joueurs).
const fichierCommun = /^\/(?:(?:style|encre|polices)\.css|app\.js|icones\.svg|favicon\.ico|polices\/[a-z0-9-]+\.woff2|illustrations\/(?:roles\/)?[a-z-]+\.png|loup-garou\/(?:roles\/)?[a-z-]+\.mjs|audio\/[a-z0-9-]+\.mp3)$/;
// Appli sur l’écran d’accueil : côté hôte seulement, aux chemins que le hub laisse toujours passer.
const fichierHote = /^\/(?:manifest\.webmanifest|sw\.js|apple-touch-icon\.png|icones\/icone-(?:192|512|512-maskable)\.png)$/;
const textesCalcules = new Map();

function pageIndex(racine) {
  const appli = racine ? '' : `<link rel="manifest" href="/manifest.webmanifest">
  <link rel="icon" type="image/png" sizes="192x192" href="/icones/icone-192.png">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">`;
  // Les rôles sont annoncés tout de suite : sans ça, le navigateur les découvre un par un après app.js.
  const modules = listeRoles.map(({ id }) => `/loup-garou/roles/${id}.mjs`).concat('/loup-garou/roles/index.mjs')
    .map(fichier => `<link rel="modulepreload" href="${racine}${fichier}?v=${empreinte}">`).join('\n  ');
  return indexModele.replaceAll('__JEUX_VERSION__', version).replaceAll('__EMPREINTE__', empreinte)
    .replaceAll('__MEDIAS__', empreinteMedias).replace('__MODULES__', modules)
    .replaceAll('__RACINE__', racine).replace('__APPLI__', appli);
}
const pages = { '': pageIndex(''), '/jouer': pageIndex('/jouer') };

// Les CSS et JS sont servis avec « ?v=<empreinte> » : leurs imports aussi, pour ne jamais rester bloqués en cache.
function texteServi(fichier, racine) {
  const cle = racine + fichier;
  if (textesCalcules.has(cle)) return textesCalcules.get(cle);
  let texte = readFileSync(new URL(`./public${fichier}`, import.meta.url), 'utf8');
  if (/\.m?js$/.test(fichier)) {
    texte = texte.replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"?]+\.m?js)\2/g, `$1$2$3?v=${empreinte}$2`);
  }
  // Images et polices des CSS : bon préfixe, et empreinte des médias pour le cache long.
  if (fichier.endsWith('.css')) {
    texte = texte.replace(/url\((['"]?)\/?((?:illustrations|polices)\/[^'")?]+)\1\)/g, `url($1${racine}/$2?v=${empreinteMedias}$1)`);
  }
  if (fichier === '/sw.js') texte = texte.replaceAll('__JEUX_SW_VERSION__', `${version}-${empreinte}`);
  const contenu = Buffer.from(texte);
  const resultat = { contenu, etiquette: `"${createHash('sha256').update(contenu).digest('base64url').slice(0, 22)}"`, encodages: new Map() };
  textesCalcules.set(cle, resultat);
  return resultat;
}

// Texte compressé une seule fois par format, puis gardé en mémoire : app.js passe de 114 à 31 Ko.
function contenuCompresse(texte, accepte) {
  const format = /\bbr\b/.test(accepte) ? 'br' : /\bgzip\b/.test(accepte) ? 'gzip' : null;
  if (!format) return null;
  if (!texte.encodages.has(format)) {
    texte.encodages.set(format, format === 'br'
      ? compresserBrotli(texte.contenu, { params: { [zlib.BROTLI_PARAM_QUALITY]: 9, [zlib.BROTLI_PARAM_SIZE_HINT]: texte.contenu.length } })
      : compresserGzip(texte.contenu, { level: 9 }));
  }
  return texte.encodages.get(format).then(contenu => ({ format, contenu }));
}

// Étiquette tirée du contenu : une mise à jour change la date de tous les fichiers, pas ce qu’ils contiennent.
const etiquettes = new Map();
async function etiquetteFichier(local, infos) {
  const cle = String(local);
  const connue = etiquettes.get(cle);
  if (connue?.date === infos.mtimeMs && connue.taille === infos.size) return connue.etiquette;
  const etiquette = `"${createHash('sha256').update(await readFile(local)).digest('base64url').slice(0, 22)}"`;
  etiquettes.set(cle, { date: infos.mtimeMs, taille: infos.size, etiquette });
  return etiquette;
}

function configuration(mode) {
  return { mode, version, medias: empreinteMedias, adresseJoueurs: adresseSite?.origin ?? null, son, prenoms: listePrenoms,
    ...(mode === 'hote' && { compositions, deconnexion: lienDeconnexion }) };
}

function envoyerPage(req, res, racine) {
  const page = pages[racine];
  res.writeHead(200, { 'Content-Type': formats.html, 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(page) });
  return res.end(req.method === 'GET' ? page : undefined);
}

// La passerelle peut affaiblir l’étiquette (« W/ ») quand elle compresse : on compare sans ce préfixe.
const memeEtiquette = (req, etiquette) => String(req.headers['if-none-match'] ?? '').split(',')
  .some(recue => recue.trim().replace(/^W\//, '') === etiquette);

async function servirFichier(req, res, url, fichier, racine) {
  const extension = fichier.split('.').at(-1);
  const texte = ['css', 'js', 'mjs', 'svg', 'webmanifest'].includes(extension);
  const cacheLong = url.searchParams.get('v') === (['png', 'woff2'].includes(extension) ? empreinteMedias : empreinte);
  const entetes = { 'Content-Type': formats[extension], 'Cache-Control': cacheLong ? 'public, max-age=31536000, immutable' : 'no-cache' };
  if (texte) {
    const servi = texteServi(fichier, racine);
    entetes.ETag = servi.etiquette;
    entetes.Vary = 'Accept-Encoding';
    if (memeEtiquette(req, servi.etiquette)) { res.writeHead(304, entetes); return res.end(); }
    const compresse = await contenuCompresse(servi, req.headers['accept-encoding'] ?? '');
    const contenu = compresse?.contenu ?? servi.contenu;
    if (compresse) entetes['Content-Encoding'] = compresse.format;
    res.writeHead(200, { ...entetes, 'Content-Length': contenu.length });
    return res.end(req.method === 'GET' ? contenu : undefined);
  }
  let local = new URL(`./public${fichier}`, import.meta.url);
  let infos;
  if (dossierAudio && fichier.startsWith('/audio/')) {
    const remplacement = resolve(dossierAudio, fichier.slice('/audio/'.length));
    infos = await stat(remplacement).catch(() => null);
    if (infos?.isFile()) local = remplacement;
  }
  // Illustrations : la version WebP, huit fois plus légère, si le navigateur la lit. Le PNG reste pour les autres.
  if (fichier.startsWith('/illustrations/')) {
    entetes.Vary = 'Accept';
    if (/\bimage\/webp\b/.test(req.headers.accept ?? '')) {
      const legere = new URL(`./public${fichier.replace(/\.png$/, '.webp')}`, import.meta.url);
      infos = await stat(legere).catch(() => null);
      if (infos?.isFile()) {
        local = legere;
        entetes['Content-Type'] = formats.webp;
      }
    }
  }
  if (!infos?.isFile()) infos = await stat(local).catch(() => null);
  if (!infos?.isFile()) return json(res, 404, { erreur: 'Fichier introuvable.' });
  entetes.ETag = await etiquetteFichier(local, infos);
  if (!req.headers.range && memeEtiquette(req, entetes.ETag)) { res.writeHead(304, entetes); return res.end(); }
  let debut = 0;
  let fin = infos.size - 1;
  let status = 200;
  if (extension === 'mp3') {
    entetes['Accept-Ranges'] = 'bytes';
    if (req.headers.range) {
      const plage = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      if (plage?.[1]) {
        debut = Number(plage[1]);
        if (plage[2]) fin = Math.min(Number(plage[2]), fin);
      } else if (plage?.[2]) {
        debut = Math.max(0, infos.size - Number(plage[2]));
      }
      if (!plage || (!plage[1] && !plage[2]) || debut > fin) {
        res.writeHead(416, { ...entetes, 'Content-Range': `bytes */${infos.size}` });
        return res.end();
      }
      entetes['Content-Range'] = `bytes ${debut}-${fin}/${infos.size}`;
      status = 206;
    }
  }
  res.writeHead(status, { ...entetes, 'Content-Length': fin - debut + 1 });
  if (req.method === 'HEAD') return res.end();
  createReadStream(local, { start: debut, end: fin }).on('error', () => res.destroy()).pipe(res);
}

// Routes d’un salon. mode « invite » = appel venu de /jouer : les règles de gerer() y refusent toute action d’hôte.
async function routeSalon(req, res, url, code, action, mode) {
  const salon = salons.get(code);
  if (!salon) throw erreurHttp(404, 'Ce salon n’existe plus.');
  if (salon.demo && req.method === 'GET') return json(res, 404, { erreur: 'Cette démo est privée.' });
  if (salon.cloture && req.method === 'GET') throw erreurHttp(410, 'Cette partie a été terminée par l’administration.');
  if (req.method === 'GET' && action === 'joueurs') {
    const joueurs = salon.joueurs.filter(j => !estBot(salon, j.id) && (mode !== 'invite' || j.id !== salon.config.hote));
    return json(res, 200, { joueurs });
  }
  if (req.method === 'GET' && action === 'qr') {
    const lien = url.searchParams.get('url') ?? '';
    const invitation = URL.canParse(lien) ? new URL(lien) : null;
    if (!invitation || !['http:', 'https:'].includes(invitation.protocol) || invitation.pathname !== `/jouer/${code}` ||
        invitation.search || invitation.hash || invitation.username || invitation.password || invitation.href.length > 250 ||
        (adresseSite && invitation.origin !== adresseSite.origin)) throw new Error('Lien d’invitation invalide.');
    const png = await QRCode.toBuffer(invitation.href, { width: 240, margin: 2 });
    // Le même lien donne toujours la même image : inutile de la refaire à chaque arrivée d’un joueur.
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600' });
    return res.end(png);
  }
  if (req.method !== 'POST') return json(res, 405, { erreur: 'Méthode invalide.' });
  const data = await lire(req);
  if (salons.get(code) !== salon) throw erreurHttp(404, 'Ce salon n’existe plus.');
  const token = req.headers.authorization?.replace(/^Bearer /, '');
  let resultat = gerer(salon, action, data, token, mode);
  if (action === 'etat' && resultat.inchange && data.attente === true) {
    resultat = await attendreChangement(res, salon, token, data.signature) ?? resultat;
    if (res.destroyed) return;
  }
  return json(res, 200, resultat);
}

// Espace des joueurs : tout ce qui est sous /jouer, ouvert sans connexion par la passerelle.
// Liste fermée : rejoindre un salon existant, y jouer sa place, et les fichiers de la page. Rien d’autre.
async function espaceJoueurs(req, res, url, chemin) {
  const lecture = ['GET', 'HEAD'].includes(req.method);
  const page = chemin.match(/^\/(?:([A-Za-z2-9]{6})\/?)?$/);
  if (lecture && page) {
    if (page[1] && page[1] !== page[1].toUpperCase()) {
      res.writeHead(301, { Location: `/jouer/${page[1].toUpperCase()}` });
      return res.end();
    }
    return envoyerPage(req, res, '/jouer');
  }
  if (req.method === 'GET' && chemin === '/api/configuration') return json(res, 200, configuration('invite'));
  const route = chemin.match(/^\/api\/salons\/([A-HJ-NP-Z2-9]{6})\/([a-z]+)$/);
  if (route) return await routeSalon(req, res, url, route[1], route[2], 'invite');
  if (lecture && fichierCommun.test(chemin)) return await servirFichier(req, res, url, chemin, '/jouer');
  return json(res, 404, { erreur: 'Page introuvable.' });
}

// Espace de l’hôte : tout le reste, derrière la connexion de la passerelle.
async function espaceHote(req, res, url, chemin) {
  if (chemin === '/api/admin' || chemin.startsWith('/api/admin/')) return await admin(req, res, chemin);
  if (req.method === 'GET' && chemin === '/api/configuration') return json(res, 200, configuration('hote'));
  if (req.method === 'POST' && chemin === '/api/demo') {
    await lire(req);
    return json(res, 201, creer({ nom: 'Toi', total: 5,
      composition: { villageois: 2, loups: 1, voyante: 1, sorciere: 1 }, maire: true, debatSecondes: dureeDebatDemo, voteSecondes: 45 }, true));
  }
  if (req.method === 'POST' && chemin === '/api/salons') return json(res, 201, creer(await lire(req)));
  const route = chemin.match(/^\/api\/salons\/([A-HJ-NP-Z2-9]{6})\/([a-z]+)$/);
  if (route) return await routeSalon(req, res, url, route[1], route[2], 'hote');
  if (!['GET', 'HEAD'].includes(req.method)) return json(res, 404, { erreur: 'Page introuvable.' });
  if (chemin === '/' || chemin === '/index.html') return envoyerPage(req, res, '');
  if (fichierCommun.test(chemin) || fichierHote.test(chemin)) return await servirFichier(req, res, url, chemin, '');
  return json(res, 404, { erreur: 'Page introuvable.' });
}

const serveur = createServer(async (req, res) => {
  try {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const url = new URL(req.url, 'http://localhost');
    // La passerelle choisit « ouvert » ou « connexion » sur le chemin brut : on refuse tout chemin que la
    // normalisation changerait (/jouer/../api/admin, %2e%2e, \…), sinon il sortirait de /jouer une fois ici.
    if (!req.url.startsWith('/') || req.url.split('?')[0] !== url.pathname) return json(res, 400, { erreur: 'Adresse invalide.' });
    const redirection = ancienneAdresse(req, url);
    if (redirection) {
      res.writeHead(['GET', 'HEAD'].includes(req.method) ? 301 : 308, { Location: redirection, 'Cache-Control': 'no-store' });
      return res.end();
    }
    const chemin = url.pathname;
    if (['GET', 'HEAD'].includes(req.method) && chemin === '/sante') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Jeux-Version': version });
      return res.end(req.method === 'GET' ? 'ok' : undefined);
    }
    verifierEnvoi(req);
    if (chemin === '/jouer' || chemin.startsWith('/jouer/')) return await espaceJoueurs(req, res, url, chemin.slice('/jouer'.length) || '/');
    return await espaceHote(req, res, url, chemin);
  } catch (error) {
    if (!res.headersSent) json(res, error.status ?? 400, { erreur: error.message });
    else res.destroy();
  }
});

serveur.listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? '0.0.0.0', () => {
  console.log(`Jeux écoute sur le port ${serveur.address().port}.`);
});


process.once('SIGTERM', () => {
  try { sauvegarder(); }
  catch { process.exitCode = 1; }
  // Les téléphones en attente sont libérés tout de suite, sinon l’arrêt durerait jusqu’à leur réponse.
  repondreAttentes(true);
  serveur.close();
  setTimeout(() => serveur.closeIdleConnections(), 200);
});
