// Image du résultat, dessinée par le téléphone : camp gagnant, prénoms et rôles, à enregistrer ou à envoyer.
const largeur = 1080;
const hauteur = 1350;
const bord = 72;
// Cases de l’illustration « cartes et ambiances » (3 × 2) qui servent de fond.
const fonds = { jour: [1, 1], nuit: [2, 1] };

function chargerImage(adresse) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('L’image de fin n’a pas pu être préparée. Réessaie.'));
    image.src = adresse;
  });
}

// Réduit la taille du texte jusqu’à ce qu’il tienne dans la place prévue.
function ecrire(dessin, texte, x, y, { taille, place, police, poids = 400, couleur }) {
  let corps = taille;
  do dessin.font = `${poids} ${corps}px ${police}`;
  while (dessin.measureText(texte).width > place && (corps -= 2) > 16);
  dessin.fillStyle = couleur;
  dessin.fillText(texte, x, y);
}

function etoile(dessin, x, y, rayon) {
  dessin.beginPath();
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + i * Math.PI / 5;
    const r = i % 2 ? rayon * 0.45 : rayon;
    dessin.lineTo(x + Math.cos(angle) * r, y + Math.sin(angle) * r);
  }
  dessin.fill();
}

export async function dessinerImageFin({ titre, sousTitre, pied, fond, joueurs, illustration, accent }) {
  const [image] = await Promise.all([chargerImage(illustration),
    document.fonts?.load('72px "DM Serif Display"', titre).catch(() => {}), document.fonts?.load('600 30px Archivo').catch(() => {})]);
  const toile = document.createElement('canvas');
  toile.width = largeur;
  toile.height = hauteur;
  const dessin = toile.getContext('2d');
  const titres = '"DM Serif Display", Georgia, serif';
  const textes = 'Archivo, system-ui, sans-serif';
  // Fond : le cœur de l’illustration, sans son cadre, assombri vers le bas pour que les prénoms se lisent.
  const [colonne, ligne] = fonds[fond] ?? fonds.nuit;
  const cote = image.naturalWidth / 3;
  const marge = cote * 0.07;
  dessin.fillStyle = '#0c0a1f';
  dessin.fillRect(0, 0, largeur, hauteur);
  dessin.drawImage(image, colonne * cote + marge, ligne * cote + marge, cote - 2 * marge, cote - 2 * marge, 0, 0, largeur, largeur);
  const voile = dessin.createLinearGradient(0, 0, 0, hauteur);
  for (const [position, teinte] of [[0, 'rgba(12,10,31,.35)'], [0.3, 'rgba(12,10,31,.72)'], [0.5, 'rgba(12,10,31,.9)'], [0.75, '#0c0a1f'], [1, '#0c0a1f']]) {
    voile.addColorStop(position, teinte);
  }
  dessin.fillStyle = voile;
  dessin.fillRect(0, 0, largeur, hauteur);
  dessin.strokeStyle = '#d9a866';
  dessin.lineWidth = 3;
  dessin.beginPath();
  if (dessin.roundRect) dessin.roundRect(28, 28, largeur - 56, hauteur - 56, 30);
  else dessin.rect(28, 28, largeur - 56, hauteur - 56);
  dessin.stroke();

  dessin.textBaseline = 'alphabetic';
  dessin.textAlign = 'center';
  ecrire(dessin, 'Loup-Garou', largeur / 2, 124, { taille: 40, place: 800, police: titres, couleur: '#e9c48f' });
  ecrire(dessin, titre, largeur / 2, 240, { taille: 92, place: largeur - 2 * bord, police: titres, couleur: '#ffffff' });
  if (sousTitre) ecrire(dessin, sousTitre, largeur / 2, 302, { taille: 34, place: largeur - 2 * bord, police: textes, couleur: '#ded8f5' });

  // Jusqu’à huit joueurs sur une colonne, deux colonnes au-delà.
  const colonnes = joueurs.length > 8 ? 2 : 1;
  const lignes = Math.ceil(joueurs.length / colonnes);
  const place = (largeur - 2 * bord - (colonnes - 1) * 28) / colonnes;
  const pas = Math.min(150, 880 / lignes);
  dessin.textAlign = 'left';
  joueurs.forEach(({ nom, role, vivant, gagne }, index) => {
    const x = bord + Math.floor(index / lignes) * (place + 28);
    const y = 356 + (index % lignes) * pas;
    dessin.fillStyle = gagne ? 'rgba(255,255,255,.13)' : 'rgba(255,255,255,.05)';
    dessin.beginPath();
    if (dessin.roundRect) dessin.roundRect(x, y, place, pas - 14, 18);
    else dessin.rect(x, y, place, pas - 14);
    dessin.fill();
    const milieu = y + (pas - 14) / 2;
    dessin.fillStyle = gagne ? accent : 'rgba(255,255,255,.22)';
    etoile(dessin, x + 44, milieu, 17);
    ecrire(dessin, nom, x + 82, milieu - 3, { taille: 36, place: place - 106, police: textes, poids: 600, couleur: vivant || gagne ? '#ffffff' : '#b9b3d2' });
    ecrire(dessin, vivant ? role : `${role} · éliminé`, x + 82, milieu + 32,
      { taille: 27, place: place - 106, police: textes, couleur: gagne ? '#e4dcff' : '#a49dc2' });
  });
  dessin.textAlign = 'center';
  ecrire(dessin, pied, largeur / 2, hauteur - 66, { taille: 28, place: largeur - 2 * bord, police: textes, couleur: '#b9b3d2' });
  return new Promise((resolve, reject) => toile.toBlob(blob => blob ? resolve(blob)
    : reject(new Error('L’image de fin n’a pas pu être préparée. Réessaie.')), 'image/png'));
}
