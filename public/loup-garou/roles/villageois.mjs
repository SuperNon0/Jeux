// Rôle d’origine : son pouvoir est codé dans partie.mjs. Ce fichier décrit le reste.
export default {
  id: 'villageois',
  nom: 'Villageois',
  camp: 'village',
  equilibre: 1,
  multiple: true,
  pouvoir: 'Observe, débats et vote pour démasquer les Loups-Garous.',
  art: { image: 'cartes-et-ambiances.png', taille: '300% auto', position: 'center top' },
  phrases: {
    role: 'Son rôle était Villageois.',
  },
};
