# Jeux · Loup-Garou

Crée un salon, invite tes amis par QR code et joue depuis un téléphone par personne. La partie est synchronisée par le serveur. Elle fonctionne avec 5 à 16 joueurs sur le même réseau.

## Proxmox VE avec les menus Community Scripts

Depuis le shell de l’hôte Proxmox, en tant que `root` :

```sh
bash -c "$(curl -fsSL https://raw.githubusercontent.com/SuperNon0/Jeux/main/ct/jeux.sh)"
```

Le script utilise le moteur de [Proxmox VE Helper-Scripts](https://community-scripts.org/) pour créer le conteneur LXC. Choisis les paramètres par défaut ou règle le stockage, le réseau et les ressources dans le menu avancé. Le conteneur télécharge ensuite le jeu et ses fichiers depuis ce dépôt. L’adresse sur le port `3000` s’affiche à la fin.

## Une seule adresse derrière la passerelle Authentik

Jeux est publié à **une seule adresse**, `https://jeux.super-nono.cc`, derrière la passerelle Authentik de super-nono.cc (dépôt [SuperNon0/site](https://github.com/SuperNon0/site), dossier `passerelle`). C’est la passerelle qui décide qui entre : le site ne lit aucune identité, aucun en-tête `X-Authentik-*` et aucune clé.

- **Tout le site demande la connexion**, sauf la page des joueurs. Toute personne qui a passé la connexion est l’hôte : créer et gérer un salon, place d’hôte et narration, Administration, mise à jour, démo, compositions partagées. Qui peut se connecter se règle dans le hub et dans Authentik, jamais dans Jeux.
- **Les joueurs vivent sous `/jouer`**, ouvert à tous sans connexion : `/jouer/<salon>` (où mène le QR code) et `/jouer` pour taper un code. Un joueur peut seulement rejoindre un salon existant, choisir son prénom et jouer sa place. Aucune action d’hôte n’existe sous `/jouer`.
- **La protection** vient d’Authentik devant le site et du pare-feu Proxmox du conteneur, qui n’ouvre le port 3000 qu’à l’IP de la passerelle.

### Dans le hub de la passerelle

Sites → Ajouter : sous-domaine `jeux`, cible `IP_DU_CONTENEUR:3000`. Dans **Chemins ouverts sans connexion**, remplace les valeurs par défaut (Jeux n’a ni MCP ni `/api/notify`) par :

```
/jouer
/sw.js$
/sante$
```

Le manifeste, les icônes, `/apple-touch-icon.png` et `/favicon.ico` sont toujours ouverts par le hub, rien à ajouter.

### Dans le conteneur : `/etc/jeux-passerelle.env`

Ce fichier contient une seule ligne. Il sert au lien du QR code. Ni l’installation ni les mises à jour ne le créent ni ne le modifient.

```ini
JEUX_URL=https://jeux.super-nono.cc
```

Le service le lit déjà dans les nouvelles installations (`EnvironmentFile=-/etc/jeux-passerelle.env`). Sur un conteneur plus ancien, lance `systemctl edit jeux.service` et mets ce bloc à la place de l’ancien :

```ini
[Service]
EnvironmentFile=/etc/jeux-passerelle.env
```

Applique avec `systemctl daemon-reload && systemctl restart jeux`, puis vérifie avec `curl -fsS http://127.0.0.1:3000/sante` (réponse `ok`).

- **Sans `JEUX_URL`**, le site marche pareil, et le QR code prend l’adresse de la page ouverte : pratique sur le Wi-Fi de la maison (`http://IP_DU_CONTENEUR:3000`, joueurs sur `http://IP_DU_CONTENEUR:3000/jouer/<salon>`).
- **Avec `JEUX_URL`**, l’adresse doit être en HTTPS, sans chemin. Sinon le service refuse de démarrer et l’explique dans `journalctl -u jeux`.
- **Anciennes adresses** : une requête qui arrive encore sur `hote-jeux.super-nono.cc` ou `jouer.super-nono.cc` (vieux favori, vieux QR code) est renvoyée vers `jeux.super-nono.cc` (`/jouer/<salon>` pour les joueurs).
- **Se déconnecter** : Plus → Se déconnecter, ou Plus → Réglages et écran d’accueil.

### Pare-feu Proxmox (obligatoire)

C’est la seule barrière si quelqu’un joint le conteneur en direct. Sur le conteneur Jeux : **Pare-feu → Options → Pare-feu : Oui**, politique d’entrée **DROP**, puis une règle **ACCEPT** depuis l’IP de la passerelle vers le port `3000` (et SSH depuis ton réseau si besoin).

### Sur l’écran d’accueil

Jeux s’installe comme une appli (manifeste, icônes, service worker). Les étapes pour iPhone, Android et ordinateur sont dans **Plus → Réglages et écran d’accueil**.

### Panneau d’administration

Une fois connecté par la passerelle, ouvre **Administration** pour voir tous les salons du serveur, y compris les salons en pause. Le panneau affiche leur état et le nombre de joueurs, sans afficher leurs cartes ni leurs votes.

- **Tous les salons** permet de terminer un salon et de garder son entrée dans le panneau. **Supprimer** retire définitivement le salon et les accès des joueurs. Un salon terminé s’efface tout seul après 30 jours sans visite. Un salon en attente ou en pause reste.
- **Carnet** (dans le menu, ou **Plus → Carnet des soirées**) garde chaque partie finie : date, joueurs, rôles, camp gagnant et récit complet, avec les victoires, les séries et quelques titres par prénom. Seul l’hôte le voit. La corbeille efface une personne de toutes les parties. Les démos ne comptent pas. Fichier : `/opt/jeux/data/donnees/carnet.json`.
- **Créer un salon → Compositions partagées** permet d’enregistrer une configuration pour la retrouver depuis un autre navigateur. Pour la modifier, charge-la dans **Composition rapide**, change les règles et choisis **Mettre à jour la composition**.
- **Essayer la démo** ouvre une partie privée avec quatre joueurs simulés, y compris l’élection du maire.
- **Annonces audio** permet d’écouter un fichier, de remplacer une annonce existante ou d’ajouter un MP3 à la bibliothèque. Taille maximale de 8 Mio. Dans **Son d’un événement**, tu peux aussi associer un MP3 à une étape du jeu, le préécouter, et régler le volume des annonces et celui de l’**ambiance sonore** (vent et grillons la nuit, brise et oiseaux le jour ; 0 la coupe). Les MP3 importés restent dans `/opt/jeux/data/audio` quand une mise à jour remplace le code.
- **Mise à jour** : elle se fait depuis le panel de super-nono.cc (**Sites → Jeux**), voir plus bas. Une fois la nouvelle version en ligne, toutes les pages ouvertes (administration, accueil et téléphones des joueurs) se rechargent d’elles-mêmes en moins de 20 secondes. Les parties et les sessions sauvegardées reprennent après reconnexion. Sur une installation d’avant la 0.12.0, le bouton **Mettre à jour** reste là tant que le passage au panel n’est pas fait.

L’autorisation avant traitement d’un fichier audio et son passage par un dossier temporaire reprennent un principe d’[Audiobookshelf](https://github.com/advplyr/audiobookshelf/blob/master/server/utils/fileUploadMiddleware.js).

### Passer au panel (une seule fois)

L’agent du panel met Jeux à jour, le sauvegarde et revient à la version d’avant si la nouvelle ne démarre pas. Il lit la fiche `passerelle.json` et les versions de `nouveautes.json`. Il a besoin d’une copie Git du dépôt, avec les données dans son dossier (`/opt/jeux/data`).

1. Lance cette commande **dans le conteneur de Jeux**, en `root` :

   ```sh
   script=$(curl -fsSL https://raw.githubusercontent.com/SuperNon0/Jeux/main/install/jeux-install.sh) && bash -c "$script"
   ```

   Elle prépare tout pendant que le jeu tourne, puis le coupe quelques secondes. Elle sauvegarde les données dans `/root/jeux-avant-panel-<date>.tar.gz`, les copie dans `/opt/jeux/data` et garde l’ancien code (`/opt/jeux.avant-panel-<date>`) et les anciennes données (`/var/lib/jeux`). Si la nouvelle version ne répond pas, l’ancienne repart toute seule. Le port est conservé et `/etc/jeux-passerelle.env` n’est pas touché. La commande se relance sans risque : après le passage, elle remet seulement Node.js et le service d’aplomb.

2. Dans le panel : **Sites → Jeux → Brancher l’agent**, avec le dossier `/opt/jeux` et la branche `main`, puis colle dans le conteneur la commande que le panel affiche.

## Installation autonome sur Proxmox VE

Proxmox utilise des conteneurs **LXC**. Le script crée un conteneur Debian 13 non privilégié et installe le jeu comme service `systemd`. Il choisit un identifiant disponible, réserve 2 cœurs, 1 Gio de RAM et 8 Gio de disque. Par défaut, il utilise le pont `vmbr0`, une adresse DHCP et le port `3000`. L’hôte et le conteneur ont besoin d’un accès Internet pour télécharger le modèle Debian, Node.js et les dépendances npm.

Pour préparer un installateur autonome depuis le dossier du projet :

```sh
bash installer-proxmox.sh --emballer /tmp/installer-jeux-proxmox.run
```

Après avoir copié le fichier sur l’hôte Proxmox, ouvre le shell de l’hôte en tant que `root` et lance :

```sh
bash /root/installer-jeux-proxmox.run
```

Le script affiche l’adresse du jeu à la fin. Depuis un téléphone connecté au même réseau, ouvre cette adresse pour créer un salon. Si tu utilises une configuration différente, indique les réglages avant la commande, par exemple `BRIDGE=vmbr1 STORAGE=local-lvm JEUX_PORT=8080 bash /root/installer-jeux-proxmox.run`. Les réglages facultatifs sont `CTID`, `CT_HOSTNAME`, `BRIDGE`, `STORAGE`, `TEMPLATE_STORAGE`, `JEUX_PORT` et `IP_CONFIG` (par exemple `192.168.1.50/24,gw=192.168.1.1`).

Pour remplacer une annonce, passe par **Administration → Annonces audio** : un fichier changé à la main dans `/opt/jeux/public` peut bloquer une mise à jour. Pour les journaux, lance `pct exec ID -- journalctl -u jeux -n 50` en remplaçant `ID` par le numéro du conteneur.

## Installation manuelle sur Linux

Avec Node.js 22 ou supérieur, depuis le dossier du projet :

```sh
npm ci
npm start
```

Ouvre `http://ADRESSE-IP-DE-LA-VM:3000` depuis un téléphone sur le même réseau. Le QR code reprend cette adresse, donc ouvre le jeu par l’adresse de la VM avant de partager le code. Pour choisir un autre port, lance par exemple `PORT=8080 npm start`. Après mise à jour du dépôt, relance `npm ci`, puis redémarre le serveur. Pour activer la sauvegarde lors d’une installation manuelle, lance par exemple `JEUX_ETAT=./var npm start` depuis le dossier du projet. Sur Proxmox, l’installateur active la sauvegarde.

## Lancer une partie

- L’hôte choisit une composition prête à jouer ou règle les rôles à la main. Les compositions favorites sont gardées sur le navigateur.
- Le formulaire règle les chronomètres en minutes. Par défaut, le débat dure 2 minutes, les votes et chaque choix de rôle 1 minute. Dans la démo, le débat dure 1 minute et le vote 0,75 minute. Indique 0 pour désactiver un chronomètre.
- Le son est requis au lancement. Le téléphone de l’hôte joue les annonces et les autres écrans affichent le texte de l’annonce en cours. Les commandes et leur minuteur apparaissent après cette annonce. Si la lecture est interrompue, l’hôte réactive le son pour reprendre.
- À la fin du délai, les bulletins manquants deviennent des abstentions. Un rôle individuel sans réponse passe son tour. Si le maire laisse expirer un départage, le jeu tire au sort parmi les personnes à égalité. Le débat peut être prolongé de 30 secondes.
- L’hôte et le co-hôte peuvent mettre le jeu en pause et passer les actions des personnes hors ligne après 15 secondes, et celles de tout le monde après 45 secondes.
- Quand le salon est plein, l’hôte peut activer la narration sur son téléphone puis lancer la partie.
- Avant le tirage, **Ajouter un bot** permet à l’hôte de remplir les places libres. Ouvre deux écrans et ajoute trois bots pour essayer une composition de cinq joueurs.
- L’hôte clique sur **Tirer les cartes**. Chaque joueur retourne sa carte et confirme **Je suis prêt**. L’hôte lance alors la partie, active le son et attend la fin du compte à rebours de 10 secondes.
- La Voyante choisit une cible, consulte sa carte en privé, puis confirme **J’ai vu la carte** avant l’annonce de fin de tour.
- L’élection du maire est activée par défaut. Au réveil de la première nuit, avant le débat, le village élit son maire. Son nom s’affiche sur tous les écrans pendant le débat. Le maire qui meurt désigne son successeur ; s’il ne choisit personne à temps, le sort désigne le nouveau maire parmi les vivants.
- L’hôte peut modifier la composition et tous les réglages avec **Modifier les réglages**, dans le salon, tant que les cartes ne sont pas tirées.
- Le vote d’élimination se clôt après réception de tous les bulletins ou à la fin du minuteur. Chaque joueur peut retourner la carte de la personne éliminée. L’hôte confirme le passage à la nuit avant l’annonce « Le village s’endort ».
- **Passer le vote** se règle à la création du salon : désactivé, à la majorité (plus de la moitié des joueurs en jeu), à l’unanimité, ou sur décision du maire (lui seul voit ce choix et sa décision clôt le vote ; sans maire, la majorité s’applique). Il vaut pour le premier vote de la partie ou pour tous les votes, toujours au premier tour. Si le seuil n’est pas atteint, les bulletins pour passer comptent comme des abstentions.
- Le **journal** liste les morts de la partie. Un joueur mort y voit aussi le suivi complet de la partie (cartes, potions, votes, chronique). L’hôte choisit depuis le journal, ou depuis Administration, si les joueurs voient la cause de chaque mort (loups, poison, vote, tir du Chasseur, chagrin).
- Dans **Administration**, **Suivre la partie** montre au meneur toutes les cartes, les potions restantes, la protection du Gardien, le couple, les choix en cours (votes, cibles des loups) et la chronique complète de la partie.
- Les annonces disent le prénom des joueurs de la liste (maire élu, résultat du vote, marque du Corbeau, mort de chagrin, Chasseur, départage). Un bot ou un autre prénom entend la phrase générale.
- Quand le Chasseur meurt, quelle qu’en soit la cause (vote, loups, poison ou chagrin d’amoureux), il tire aussitôt, avant le test de victoire. Tué la nuit, son choix s’ouvre au réveil, avant le débat. Si sa mort élimine déjà le dernier loup, le village gagne sans tir.
- **Équilibre** : sous la composition, une jauge estime si la table est plutôt facile pour les loups ou pour le village, avec un conseil. Chaque rôle porte un poids (`equilibre`) dans son fichier.
- **Répéter** (bloc Narration de l’hôte) redit la dernière annonce, chrono en pause pendant ce temps.
- Pendant la partie, les écrans restent allumés (iPhone : iOS 18.4 ou plus récent). Au début d’un vote, puis dix secondes avant sa fin, le téléphone de chaque votant vibre. Un iPhone ne sait pas vibrer depuis un site : son écran s’éclaire doucement à la place.
- À la fin, **Image de la partie** prépare une image du résultat à enregistrer ou à envoyer.
- Après sa révélation, la Voyante a 20 secondes pour confirmer qu’elle a vu la carte, puis la nuit continue.
- La Sorcière décide d’abord si elle utilise son soin quand il est disponible. Elle peut ensuite choisir une cible pour son poison ou le garder. Chaque choix dispose de son propre chronomètre.
- Après actualisation, le même navigateur retrouve automatiquement sa session. Si elle est perdue, ouvre à nouveau le QR et demande à reprendre ton ancien pseudo. L’hôte doit valider la demande.

Chaque loup voit le choix des autres et peut changer le sien. La victime est fixée dès que toute la meute vise la même personne. Sans accord à la fin du délai, le serveur tire au sort entre les cibles arrivées en tête. Sans maire, un vote d’élimination à égalité est relancé entre les candidats arrivés en tête. Si l’égalité persiste, l’hôte peut relancer le vote ou tirer au sort. Le village gagne une fois le dernier loup éliminé. Les loups gagnent lorsqu’ils sont au moins aussi nombreux que les autres survivants, sauf si un couple de camps opposés est encore en jeu.

### Rôles optionnels

Active ces rôles dans **Personnaliser les règles** à la création du salon. La composition **Village étendu** les réunit tous pour 14 joueurs.

| Rôle | Pouvoir |
| --- | --- |
| Cupidon | Lie deux personnes la première nuit, lui compris s’il le choisit. Chacune découvre sur son téléphone le nom et la carte de son partenaire. Cupidon retrouve le couple sous sa carte. Si l’une meurt, l’autre meurt de chagrin. Un couple de camps opposés gagne s’il forme les deux derniers survivants. |
| Gardien | Protège un joueur de l’attaque des loups, y compris lui-même, avec une cible différente d’une nuit consécutive à l’autre. Il peut passer son tour. Son identifiant technique reste `salvateur`. |
| Enfant sauvage | Choisit un modèle la première nuit. Si ce modèle meurt, il devient Loup-Garou en secret et rejoint la meute dès la nuit suivante. |
| Ivrogne | Chaque nuit, avant les loups, va dormir chez quelqu’un ou reste chez lui, jamais deux nuits de suite chez la même personne. Au réveil, le rôle de son hôte s’affiche sur son écran de partie et reste consultable sous sa carte. Absent, il échappe à une attaque contre sa maison. Il meurt s’il dort chez un Loup-Garou ou si la meute dévore son hôte. |
| Petite Fille | N’est jamais appelée et n’agit pas sur son téléphone. Elle a le droit d’entrouvrir les yeux la nuit, surtout pendant le tour des loups, au risque d’être surprise. |
| Ancien | Survit à la première attaque des loups qui l’atteint. Le narrateur ne l’annonce pas : seul l’Ancien l’apprend sur son téléphone. Le poison ou un vote peuvent l’éliminer. |
| Corbeau | Peut marquer un autre joueur chaque nuit, ou ne marquer personne. Si cette personne survit, la marque est annoncée le lendemain et ajoute deux voix contre elle au premier tour du vote d’élimination. |

## Retrouver un salon

« Mes salons » conserve les invitations et tes places sur ce navigateur. Si tout le monde ferme le jeu, le salon passe en pause après environ 15 secondes, avec ses rôles, ses votes et l’étape en cours. « Quitter l’écran » marque immédiatement ta place hors ligne. Rouvre le salon pour reprendre. Sur Proxmox, l’état est sauvegardé dans `/opt/jeux/data/donnees`. Tu peux rouvrir ta session après un redémarrage ou une mise à jour.

L’interface utilise le [kit Encre](https://github.com/SuperNon0/Biblioth-que-de-filme/tree/claude/project-thread-vegilo) avec ses icônes et ses polices locales.

## Remplacer les annonces

Les annonces fournies sont dans [public/audio](public/audio). Pour modifier une annonce, remplace le fichier par un autre MP3 du même nom. Par exemple, remplace `le-village-sendort.mp3` pour l’annonce de début de nuit ou `election-maire.mp3` pour l’ouverture de l’élection. Le serveur lit les fichiers sur disque et les navigateurs vérifient leur fraîcheur. Aucun service de synthèse n’est requis pendant les parties.

Une pause de 2 secondes sépare les annonces. Le mode discret joue les transitions communes et masque les appels individuels de nuit. Les consignes des rôles concernés restent disponibles sur leurs écrans privés.

### Pistes fournies

Les annonces utilisent la voix française Tom de Piper et un niveau sonore harmonisé. Le jeu fournit aussi un croassement synthétique. Une annonce importée ou associée dans Administration garde la priorité sur la piste fournie.

Dans les nouveaux salons, une élimination confirmée s’annonce en deux pistes : `deces-<prénom>.mp3` (« Noë a perdu la vie. ») puis `role-<rôle>.mp3` (« Son rôle était Corbeau. »). Pour un bot ou un prénom sans piste, seule la piste du rôle est jouée. Toutes les phrases figurent dans le [catalogue des annonces](public/annonces.json).

En narration classique, le Gardien mort n’est plus appelé dès que sa carte a été montrée à tous (annonce du rôle ou vote). Tant que sa mort reste secrète, il est appelé pour la forme comme les autres rôles. Les rôles de nuit qui sont morts ou sans pouvoir sont appelés pour la forme, puis se rendorment après 8 à 14 secondes. Le mode discret ne fait aucun appel individuel.

| Nom du fichier | Phrase ou son |
| --- | --- |
| `amoureux-lies.mp3` | Les amoureux découvrent leur lien sur leur téléphone. |
| `ancien-survit.mp3` | L’Ancien a survécu à la morsure des loups. (Plus utilisée : l’information reste privée.) |
| `aucun-vote-elimination.mp3` | Aucun vote n’a été reçu. Personne n’est éliminé. |
| `aucun-vote-maire.mp3` | Aucun vote n’a été reçu pour l’élection du maire. |
| `chasseur.mp3` | Le Chasseur a été éliminé. Dans un dernier souffle, il choisit qui il emporte avec lui. |
| `compte-a-rebours.mp3` | La partie commence dans dix secondes. |
| `corbeau.mp3` | Le Corbeau se réveille. Choisis la personne qui recevra deux voix contre elle au prochain vote d’élimination. |
| `cri-corbeau.mp3` | Croassement du Corbeau. (Plus utilisée : son silence trahissait un tour passé.) |
| `cupidon.mp3` | Cupidon se réveille. Choisis deux personnes qui seront liées pour toute la partie. |
| `debut-debat.mp3` | Le débat est ouvert. Qui soupçonnez-vous ? |
| `departage-maire.mp3` | Égalité ! C’est au maire de trancher. |
| `distribution.mp3` | Découvrez votre carte, puis gardez votre rôle secret. Quand vous êtes prêts, confirmez sur votre téléphone. |
| `egalite-election.mp3` | L’élection se termine sur une égalité. L’hôte peut relancer le vote ou lancer un tirage au sort. |
| `egalite-elimination.mp3` | Le vote se termine sur une égalité. |
| `egalite-vote-hote.mp3` | L’égalité persiste. Relancez le vote ou tirez au sort parmi les personnes à égalité. |
| `election-maire.mp3` | Le village doit élire son maire. Votez sur votre téléphone. |
| `fin-corbeau.mp3` | Le Corbeau se rendort. |
| `fin-cupidon.mp3` | Cupidon se rendort. |
| `fin-debat.mp3` | Le débat est terminé. Préparez-vous à voter. |
| `fin-loups.mp3` | Les Loups-Garous se rendorment. |
| `fin-salvateur.mp3` | Le Gardien se rendort. |
| `fin-sorciere.mp3` | La Sorcière se rendort. |
| `fin-voyante.mp3` | La Voyante se rendort. |
| `le-village-se-reveille.mp3` | Le village se réveille. |
| `le-village-sendort.mp3` | Le village s’endort. |
| `loups.mp3` | Les Loups-Garous se réveillent. Choisissez votre cible. |
| `maire-elu.mp3` | Le village a choisi son maire. |
| `marque-corbeau.mp3` | Le Corbeau a laissé une marque. La personne désignée commencera le prochain vote d’élimination avec deux voix contre elle. |
| `match-nul.mp3` | La partie se termine. Aucun camp ne survit. |
| `mort-amoureux.mp3` | Deux personnes étaient liées. La personne encore en jeu a été emportée avec l’autre. |
| `nouveau-maire.mp3` | Le village a un nouveau maire. |
| `nuit-avec-victimes.mp3` | Au lever du jour, le village découvre une terrible nouvelle. |
| `nuit-sans-victime.mp3` | Miracle : cette nuit, personne n’est mort. |
| `resultat-vote.mp3` | Le village a tranché. |
| `salvateur.mp3` | Le Gardien se réveille. Choisis la personne que tu veux protéger cette nuit. |
| `second-tour.mp3` | Le vote reprend. Choisissez parmi les candidats arrivés à égalité. |
| `sorciere.mp3` | La Sorcière se réveille. Tu peux utiliser tes potions ou les garder pour une autre nuit. |
| `succession-maire.mp3` | Le maire a été éliminé. Il doit désigner son successeur. |
| `tir-chasseur.mp3` | Un coup de fusil retentit. Le Chasseur a emporté quelqu’un avec lui. |
| `tirage-au-sort.mp3` | Le sort va départager les candidats à égalité. |
| `victoire-amoureux.mp3` | Les amoureux sont les derniers survivants. Ils remportent la partie ensemble. |
| `victoire-loups.mp3` | Les Loups-Garous ont pris le dessus. Ils remportent la partie. |
| `victoire-village.mp3` | Le village a éliminé tous les Loups-Garous. Le village remporte la partie. |
| `vote-elimination.mp3` | Le vote d’élimination est ouvert. Les joueurs encore en jeu peuvent voter sur leur téléphone. |
| `vote-passe.mp3` | Le village a choisi de passer le vote. Personne n’est éliminé. |
| `voyante.mp3` | La Voyante se réveille. Choisis la personne dont tu veux découvrir le rôle. |

## Voix du narrateur

Les annonces utilisent la voix française **Tom** de [Piper](https://github.com/OHF-Voice/piper1-gpl), au volume de -19 LUFS. L’action GitHub [Voix du narrateur](.github/workflows/voix.yml) crée les MP3 qui manquent dès qu’une phrase est ajoutée à `public/annonces.json`, sur `main` ou sur une branche `claude/…`, et les enregistre dans `public/audio`. Pour écouter une phrase avant de l’utiliser, écris-la dans `outils/essai.txt` : l’action produit `outils/essais/essai.mp3`.

Sur un ordinateur avec Python et FFmpeg :

```sh
pip install piper-tts==1.8.0
python3 -m piper.download_voices fr_FR-tom-medium --download-dir outils/voix
npm run voix                          # crée les MP3 manquants
npm run voix -- --forcer loups        # refait une phrase modifiée
```

## Ajouter un rôle

Chaque rôle tient dans un fichier de [public/loup-garou/roles](public/loup-garou/roles), lu à la fois par le serveur et par les téléphones : nom, camp, texte de la carte, image, place dans la nuit, phrases du narrateur et crochets du pouvoir (`agir`, `auReveil`, `surAttaque`, `surMort`, `surVote`, `victoire`).

```sh
npm run nouveau-role -- renard "Renard" --nuit --rang 25 --image "un renard roux au regard rusé"
```

Le script crée le fichier du rôle, l’inscrit dans le registre, ajoute ses phrases au catalogue, prépare `tests/renard.test.mjs` et écrit le prompt d’illustration pour ChatGPT dans `outils/prompts/renard.txt`. Il reste à coder le pouvoir, compléter les phrases (`npm run catalogue`) et le test, puis pousser : l’action GitHub crée les voix. Pour l’image, `npm run image-role -- renard image.png` la recadre en carré dans `public/illustrations/roles/` et crée sa version légère `.webp`.

## Vérifier

Le test d’import audio utilise `ffmpeg`.

```sh
npm test
```
- Dans les nouveaux salons, chaque personne choisit un prénom distinct parmi Noë, Julien, Maël, Marine, Batiste, Mélissa, Gabi, Enzo et Clara. Des bots peuvent occuper les places libres.
