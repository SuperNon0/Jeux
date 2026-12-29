// Statistiques du carnet des soirées, calculées à partir des parties finies (la plus récente d’abord).
import { roles } from './roles/index.mjs';

const nomRole = id => roles[id]?.nom ?? id;
const pluriel = (nombre, mot) => `${nombre} ${mot}${nombre > 1 ? 's' : ''}`;

export function statistiques(parties) {
  const personnes = new Map();
  // De la plus ancienne à la plus récente, pour compter les séries dans l’ordre.
  for (const partie of [...parties].reverse()) {
    for (const joueur of partie.joueurs) {
      if (joueur.bot || joueur.efface) continue;
      const cle = joueur.nom.toLocaleLowerCase('fr');
      if (!personnes.has(cle)) {
        personnes.set(cle, { nom: joueur.nom, parties: 0, victoires: 0, serie: 0, meilleureSerie: 0,
          survies: 0, loups: 0, victoiresLoup: 0, mairies: 0, premiersMorts: 0, roles: {}, titres: [] });
      }
      const p = personnes.get(cle);
      p.parties++;
      p.victoires += joueur.gagne ? 1 : 0;
      p.serie = joueur.gagne ? p.serie + 1 : 0;
      p.meilleureSerie = Math.max(p.meilleureSerie, p.serie);
      p.survies += joueur.vivant ? 1 : 0;
      p.mairies += joueur.maire ? 1 : 0;
      p.premiersMorts += joueur.premierMort ? 1 : 0;
      if (joueur.role === 'loups') {
        p.loups++;
        p.victoiresLoup += joueur.gagne ? 1 : 0;
      }
      p.roles[joueur.role] = (p.roles[joueur.role] ?? 0) + 1;
    }
  }
  const liste = [...personnes.values()];
  for (const p of liste) {
    const [prefere, fois] = Object.entries(p.roles).filter(([id]) => id !== 'villageois').sort((a, b) => b[1] - a[1])[0] ?? [];
    p.role = fois > 1 ? { nom: nomRole(prefere), fois } : null;
  }
  // Un titre va à une seule personne, et seulement si elle est seule en tête.
  const titre = (nom, mesure, minimum) => {
    const [premier, second] = [...liste].sort((a, b) => mesure(b) - mesure(a));
    if (premier && mesure(premier) >= minimum && (!second || mesure(second) < mesure(premier))) premier.titres.push(nom);
  };
  titre('Loup redoutable', p => p.victoiresLoup, 2);
  titre('Increvable', p => p.survies, 2);
  titre('Premier à partir', p => p.premiersMorts, 2);
  titre('Écharpe facile', p => p.mairies, 2);
  titre('En pleine série', p => p.serie, 3);
  return liste.sort((a, b) => b.victoires - a.victoires || a.parties - b.parties || a.nom.localeCompare(b.nom, 'fr'));
}

export function resumePersonne(p) {
  return [`${pluriel(p.victoires, 'victoire')} sur ${pluriel(p.parties, 'partie')}`,
    p.serie > 1 ? `${p.serie} d’affilée en ce moment` : p.meilleureSerie > 1 ? `meilleure série : ${p.meilleureSerie}` : '',
    p.role ? `${p.role.nom} ${p.role.fois} fois` : ''].filter(Boolean).join(' · ');
}
