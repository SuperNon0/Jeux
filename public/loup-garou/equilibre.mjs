// Jauge d’équilibre d’une composition : une estimation simple, sans IA.
// Chaque rôle porte un poids (champ « equilibre » de son fichier) : positif s’il aide le village, négatif s’il aide la meute.
import { listeRoles, roles } from './roles/index.mjs';

const poids = id => roles[id].equilibre ?? (roles[id].camp === 'loups' ? -6 : 1);
const somme = composition => Object.entries(composition).reduce((total, [id, nombre]) => total + poids(id) * nombre, 0);
// Autour de zéro, les deux camps ont leurs chances. Cette marge laisse passer les tables classiques.
const marge = 5;

// Un seul changement qui ramène la table vers l’équilibre, à nombre de joueurs égal.
// À résultat proche, mieux vaut ajouter un rôle qu’en retirer un. La Voyante, cœur du jeu, n’est jamais retirée.
function meilleurChangement(composition, score) {
  const total = Object.values(composition).reduce((a, b) => a + b, 0);
  const libres = composition.villageois ?? 0;
  const essais = [];
  const essayer = (id, ecart, preference, texte) => {
    const nouvelle = { ...composition, [id]: (composition[id] ?? 0) + ecart, villageois: libres - ecart };
    if (nouvelle.villageois >= 0) essais.push({ texte, preference, distance: Math.abs(somme(nouvelle)) });
  };
  if ((composition.loups + 1) * 2 < total) essayer('loups', 1, 1, 'ajoute un Loup-Garou');
  if (composition.loups > 1) essayer('loups', -1, 1, 'retire un Loup-Garou');
  for (const { id, nom, multiple } of listeRoles) {
    if (multiple) continue;
    if (!composition[id]) essayer(id, 1, 0, `ajoute le rôle ${nom}`);
    else if (id !== 'voyante') essayer(id, -1, 2, `retire le rôle ${nom}`);
  }
  const meilleur = essais.sort((a, b) => Math.max(0, a.distance - marge) - Math.max(0, b.distance - marge) ||
    a.preference - b.preference || a.distance - b.distance)[0];
  return meilleur && meilleur.distance < Math.abs(score) ? meilleur.texte : null;
}

// position : 0 = tout pour les loups, 50 = équilibrée, 100 = tout pour le village.
export function equilibre(composition) {
  if ((composition.villageois ?? 0) < 0 || !(composition.loups >= 1)) return null;
  const score = somme(composition);
  const position = Math.max(4, Math.min(96, Math.round(50 + score * 4)));
  if (Math.abs(score) <= marge) {
    return { score, position, titre: 'Équilibrée', conseil: 'Les deux camps ont leurs chances.' };
  }
  const village = score > 0;
  const force = Math.abs(score) > 2 * marge ? 'Très' : 'Plutôt';
  const changement = meilleurChangement(composition, score);
  return { score, position, titre: `${force} facile pour ${village ? 'le village' : 'les loups'}`,
    conseil: changement ? `Pour rapprocher les deux camps : ${changement}.` : 'Change le nombre de joueurs pour rapprocher les deux camps.' };
}
