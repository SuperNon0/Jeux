# Jeux : règles pour Claude

Narrateur audio pour jeux en vrai (Loup-Garou d'abord). Serveur Node sans framework (`serveur.mjs`), page unique (`public/index.html` + `public/app.js`). Tout texte visible en français simple. Jamais d'`alert()`, `confirm()` ni `prompt()` du navigateur.

## Connexion : passerelle Authentik (super-nono.cc)

Le site est publié derrière la passerelle de Noë (Authentik), à **une seule adresse** : `https://jeux.super-nono.cc`. Guides complets : `passerelle/docs/brancher-un-projet.md` et `passerelle/docs/migrer-un-site.md` du dépôt SuperNon0/site.

- **Pas de page de connexion, pas de mot de passe, pas de Cloudflare Access** dans l'app. Authentik connecte les personnes avant qu'elles n'arrivent ici.
- **Le site ne lit aucune identité ni aucune clé** : pas de `X-Authentik-*`, pas de `PASSERELLE_CLE`, pas de kit `passerelle-auth`. Toute personne qui a passé la connexion est l'hôte et peut tout faire. Pas de rôles, de comptes ni de liste d'admins dans Jeux : qui peut entrer se règle dans le hub et dans Authentik.
- **La protection, c'est Authentik devant le site + le pare-feu Proxmox** qui n'ouvre le port 3000 qu'à l'IP de la passerelle.
- **Joueurs sous `/jouer`, ouvert sans connexion** : `/jouer/<salon>` (QR code), `/jouer` (taper un code), les fichiers de la page (`/jouer/app.js`, CSS, images, sons) et l'API des joueurs (`/jouer/api/configuration`, `/jouer/api/salons/<code>/<action>`). Pas de WebSocket : les téléphones interrogent le serveur. Avec `attente: true`, l’action `etat` garde la question ouverte (`dureeAttente`, 9 s, toujours sous `presenceValide`) et répond dès que la vue change ; toute nouvelle action qui change une vue sans passer par `sauvegarder()` doit appeler `prevenirAttentes()`.
- **Aucune action d'hôte sous `/jouer`** : `espaceJoueurs()` dans `serveur.mjs` est une liste fermée, et `actionsJoueurs` liste les seules actions de salon permises depuis `/jouer`. Une route ou une action non listée est côté hôte, jamais sous `/jouer`. Un chemin que la normalisation changerait (`/jouer/../api/admin`, `%2e%2e`) est refusé (400). Tout nouveau chemin public doit être ajouté dans le hub (Sites → jeux → Chemins ouverts sans connexion) et signalé à Noë.
- Chemins ouverts dans le hub : `/jouer`, `/sw.js$`, `/sante$`. Le hub ouvre toujours le manifeste et les icônes.
- **Appli sur l'écran d'accueil** (côté hôte) : `/manifest.webmanifest`, icônes dans `/icones/`, `/apple-touch-icon.png` et `/favicon.ico` à la racine, service worker `/sw.js` (réseau d'abord, cache seulement hors ligne). Ne déplace pas ces chemins, sinon le raccourci prend l'icône de la page de connexion. Section « Ajouter à l'écran d'accueil » : Plus → Réglages et écran d'accueil.
- Lien « Se déconnecter » : `/outpost.goauthentik.io/sign_out`.
- **Fichier d'environnement** : `/etc/jeux-passerelle.env`, une seule ligne `JEUX_URL=https://jeux.super-nono.cc` (lien du QR code). Aucune mise à jour, aucun script ni bouton ne doit le créer, l'écraser ni demander de valeur. Sans `JEUX_URL`, le QR code prend l'adresse de la requête ; avec, elle doit être en HTTPS ou le serveur refuse de démarrer.
- Anciennes adresses `hote-jeux.super-nono.cc` et `jouer.super-nono.cc` : redirigées vers l'adresse unique.
- Notifications : aucune aujourd'hui. Si un jour il en faut : BotPanel (`POST {BOTPANEL_URL}/api/notify`, adresse locale), jamais Discord en direct. Pas de MCP aujourd'hui ; s'il en faut un : guichet OAuth du kit (`passerelle/docs/mcp-oauth.md`).

## Panel : l’agent

- `passerelle.json` est la fiche lue par l’agent du panel (compte `jeux`, service `jeux`, commandes, `/sante` sur le port 3000, sauvegarde de `data`). `nouveautes.json` donne la version affichée dans le panel : la plus récente en tête (`tests/panel.test.mjs` vérifie tout ça).
- Le conteneur est une copie Git dans `/opt/jeux`. **Les données vivent dans `/opt/jeux/data`** (`JEUX_ETAT`), hors de Git : l’agent ne sauvegarde que ce qui est dans le dossier du site.
- `npm ci` garde son cache dans `/opt/jeux/.npm-cache` : un retour à la version d’avant marche même sans Internet.
- `install/jeux-install.sh` sert à tout : conteneur neuf, passage d’une ancienne installation, remise d’aplomb. Lancé par Noë, jamais par l’app. Le bouton « Mettre à jour » de l’administration n’apparaît que sur une ancienne installation.
- Pas de module `identite` dans la fiche : le hub donnerait une clé à Jeux, qui n’en lit aucune.

## Fichiers et cache

- Chaque lien vers un CSS ou JS porte `?v=<empreinte>`, calculée au démarrage à partir du contenu de `public/` (pas du commit). Les imports entre modules la reçoivent aussi (réécrits par `texteServi()`). Cache long seulement avec la bonne empreinte, sinon `Cache-Control: no-cache`.
- Images et polices ont leur propre empreinte (`empreinteMedias`), pour ne pas être retéléchargées à chaque mise à jour du code.
- Chaque illustration PNG a sa version `.webp` à côté (créée par `npm run image-role`, vérifiée par les tests). L'adresse reste en `.png` : le serveur envoie le WebP aux navigateurs qui le lisent.
- Textes et JSON voyagent compressés. `etat` renvoie une `signature` ; si le téléphone la renvoie et que rien n'a changé, la réponse est seulement `{ inchange, horloge }`. Toute donnée qui change sans arrêt (compteur, heure) doit rester hors de la signature.
- **Carnet** : `donnees/carnet.json`, réécrit seulement quand une partie finit (`noterPartiesFinies`) ou qu’on efface une personne. Lu et effacé par `/api/admin/carnet…`, jamais sous `/jouer`. Les salons finis depuis 30 jours s’effacent (`faireLeMenage`), leur résultat reste.
- Un nouveau fichier de code va sous `public/` : l’ancienne mise à jour (`install/jeux-update.sh`, encore utilisée tant que le conteneur n’est pas passé au panel) ne copie que `partie.mjs`, `regles.mjs`, `serveur.mjs`, `public/` et les `package*.json`. Ne supprime pas ce script : sans lui, ces installations refusent les nouvelles versions. Les modules de l’hôte (`equilibre`, `carnet`, `ambiance`) et `image-fin` se chargent à la demande, pour garder la page des joueurs légère.
- Sauvegarde illisible : le serveur la copie en `etat.json.illisible-<date>` et démarre quand même.
- Version : `package.json`, `package-lock.json` et une entrée en tête de `nouveautes.json`, à monter à chaque changement. Le serveur l'envoie dans `X-Jeux-Version` ; les pages se rechargent toutes seules après une mise à jour.
- `/sante` répond `ok` (utilisé par les scripts d'installation et de mise à jour).

## Style : ne rien changer

Le style actuel plaît tel quel : couleurs, polices, thèmes, mise en page. Ne copie pas le kit Encre du dépôt site, ne modifie aucune feuille de style existante (`encre.css`, `style.css`, `polices.css`). Ce qui est ajouté reprend les classes et composants déjà présents.

## Vérifier

`npm test` (le test d'import audio utilise `ffmpeg`).
