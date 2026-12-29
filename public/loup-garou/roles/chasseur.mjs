// Rôle d’origine : son pouvoir est codé dans partie.mjs. Ce fichier décrit le reste.
export default {
  id: 'chasseur',
  nom: 'Chasseur',
  camp: 'village',
  equilibre: 3,
  classique: true,
  pouvoir: 'Quand tu meurs, quelle qu’en soit la cause, tu emportes aussitôt une personne avec toi.',
  art: { image: 'sorciere-et-chasseur.png', taille: '200% 100%', position: 'right top' },
  phrases: {
    role: 'Son rôle était Chasseur.',
  },
};
