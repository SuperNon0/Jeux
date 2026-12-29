// Ambiance sonore de la partie, fabriquée par le téléphone de l’hôte : rien à télécharger.
// La nuit : vent et grillons. Le jour : brise légère et quelques oiseaux. Elle baisse quand le narrateur parle.
const pendantLaVoix = 0.2;
const reglages = {
  nuit: { frequence: 420, vent: 1, attente: [450, 1350], cri: 'grillon' },
  jour: { frequence: 760, vent: 0.45, attente: [1800, 5200], cri: 'oiseau' },
};
const entre = (min, max) => min + Math.random() * (max - min);

export function creerAmbiance(contexte) {
  const sortie = contexte.createGain();
  const force = contexte.createGain();
  const filtre = contexte.createBiquadFilter();
  sortie.gain.value = 0;
  sortie.connect(contexte.destination);
  filtre.type = 'bandpass';
  filtre.Q.value = 0.7;
  filtre.connect(force).connect(sortie);
  let tampon, vent, houle, moment = null, minuterie, arret, reglee = '';

  // Le vent : un bruit doux, en boucle, dont la couleur change lentement.
  function souffler() {
    if (vent) return;
    if (!tampon) {
      tampon = contexte.createBuffer(1, contexte.sampleRate * 4, contexte.sampleRate);
      const donnees = tampon.getChannelData(0);
      const raccord = Math.floor(contexte.sampleRate / 2);
      let brun = 0;
      for (let i = 0; i < donnees.length; i++) {
        brun = (brun + 0.02 * entre(-1, 1)) / 1.02;
        donnees[i] = brun * 3.5;
      }
      // La fin de la boucle glisse vers son début, sinon on entend un petit clic toutes les quatre secondes.
      for (let i = 0; i < raccord; i++) {
        const part = i / raccord;
        const j = donnees.length - raccord + i;
        donnees[j] = donnees[j] * (1 - part) + donnees[0] * part;
      }
    }
    vent = contexte.createBufferSource();
    vent.buffer = tampon;
    vent.loop = true;
    vent.connect(filtre);
    houle = contexte.createOscillator();
    const ampleur = contexte.createGain();
    houle.frequency.value = 0.11;
    ampleur.gain.value = 200;
    houle.connect(ampleur).connect(filtre.frequency);
    vent.start();
    houle.start();
  }

  function note(debut, duree, de, vers, volume, panoramique) {
    const oscillateur = contexte.createOscillator();
    const gain = contexte.createGain();
    oscillateur.frequency.setValueAtTime(de, debut);
    oscillateur.frequency.linearRampToValueAtTime(vers, debut + duree);
    gain.gain.setValueAtTime(0, debut);
    gain.gain.linearRampToValueAtTime(volume, debut + duree * 0.3);
    gain.gain.linearRampToValueAtTime(0, debut + duree);
    oscillateur.connect(gain).connect(panoramique);
    oscillateur.start(debut);
    oscillateur.stop(debut + duree + 0.01);
    oscillateur.onended = () => gain.disconnect();
  }

  function crier() {
    const { attente, cri } = reglages[moment];
    const debut = contexte.currentTime + 0.02;
    const panoramique = contexte.createStereoPanner?.() ?? contexte.createGain();
    if (panoramique.pan) panoramique.pan.value = entre(-0.8, 0.8);
    panoramique.connect(sortie);
    if (cri === 'grillon') {
      const hauteur = entre(3900, 4400);
      for (let i = 0; i < 4; i++) note(debut + i * 0.055, 0.045, hauteur, hauteur, 0.05, panoramique);
    } else {
      const hauteur = entre(2300, 3400);
      const notes = 2 + Math.floor(Math.random() * 4);
      for (let i = 0; i < notes; i++) note(debut + i * 0.13, 0.09, hauteur, hauteur * entre(1.05, 1.35), 0.035, panoramique);
    }
    setTimeout(() => panoramique.disconnect(), 1500);
    minuterie = setTimeout(crier, entre(...attente));
  }

  function taire() {
    clearTimeout(minuterie);
    moment = null;
    arret ??= setTimeout(() => {
      arret = null;
      vent?.stop();
      houle?.stop();
      vent = houle = null;
    }, 2500);
  }

  return {
    // voulu : 'nuit', 'jour' ou null pour le silence. volume : de 0 à 100. parle : le narrateur est en train de parler.
    regler(voulu, volume, parle) {
      const actif = voulu && volume > 0 ? voulu : null;
      const cle = `${actif} ${volume} ${parle}`;
      if (cle === reglee) return;
      reglee = cle;
      const instant = contexte.currentTime;
      // La voix passe devant vite ; l’ambiance remonte doucement après.
      sortie.gain.setTargetAtTime(actif ? volume / 100 * (parle ? pendantLaVoix : 1) : 0, instant, parle || !actif ? 0.25 : 0.9);
      if (!actif) { if (moment) taire(); return; }
      clearTimeout(arret);
      arret = null;
      souffler();
      if (actif === moment) return;
      moment = actif;
      filtre.frequency.setTargetAtTime(reglages[actif].frequence, instant, 1.5);
      force.gain.setTargetAtTime(reglages[actif].vent, instant, 1.5);
      clearTimeout(minuterie);
      crier();
    },
  };
}
