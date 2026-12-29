#!/usr/bin/env bash
# Installe Jeux dans un conteneur Debian, en copie Git, pour que le panel de super-nono.cc le mette à jour
# et le sauvegarde (fiche : passerelle.json). À lancer en root DANS le conteneur :
#   script=$(curl -fsSL https://raw.githubusercontent.com/SuperNon0/Jeux/main/install/jeux-install.sh) && bash -c "$script"
#
# Conteneur neuf : installe tout. Ancienne installation (archive, données dans /var/lib/jeux) : la passe au nouveau
# modèle, une seule fois. Rien n’est effacé, et l’ancienne version repart toute seule au premier problème.
# Déjà passé : remet Node.js et le service d’aplomb, sans toucher au code ni aux données. Se relance sans risque.
set -Eeuo pipefail
export DEBIAN_FRONTEND=noninteractive
umask 022
[[ $EUID == 0 ]] || { echo 'Lance cette commande en root, dans le conteneur de Jeux.' >&2; exit 1; }
depot=${JEUX_DEPOT:-https://github.com/SuperNon0/Jeux.git}
branche=${JEUX_BRANCHE:-main}
application=/opt/jeux
donnees=$application/data
services=/etc/systemd/system
port=${1:-}
environnement=$(systemctl show jeux.service -p Environment --value 2>/dev/null || true)
valeur() { sed -nE "s/(^|.*[[:space:]])$1=([^[:space:]]+)([[:space:]].*|\$)/\2/p" <<< "$environnement"; }
port=${port:-$(valeur PORT)}
port=${port:-3000}
[[ $port =~ ^[1-9][0-9]{0,4}$ ]] && (( port >= 1024 && port <= 65535 )) ||
  { echo 'Indique le port du jeu (1024 à 65535).' >&2; exit 1; }
anciennes_donnees=$(valeur JEUX_ETAT)
anciennes_donnees=${anciennes_donnees:-/var/lib/jeux}

exec 9>/run/lock/jeux-deploiement.lock
flock -n 9 || { echo 'Une mise à jour ou une installation de Jeux est en cours. Recommence dans une minute.' >&2; exit 1; }

if [[ -e $application/.git ]]; then mode=deja
elif [[ -d $application ]]; then mode=passage
else mode=neuf
fi

printf '1. Outils et Node.js\n'
apt-get -o Acquire::Retries=5 -qq update
apt-get -o Acquire::Retries=5 -qq install -y --no-install-recommends ca-certificates curl git xz-utils iproute2 ffmpeg

case $(uname -m) in
  x86_64) arch=x64; sha=6c172a9ab6718f7b801fb5a7bd486af2ee5e32758086a04b84fcce2aa77095e6 ;;
  aarch64) arch=arm64; sha=dbabf7a1cbf947e6059ffad2c27b80041db97dea1e553b62afdee7f13fca336e ;;
  *) echo 'Architecture Node.js non prise en charge.' >&2; exit 1 ;;
esac
version=v24.22.1
archive="node-$version-linux-$arch.tar.xz"
date=$(date +%Y%m%d-%H%M%S)
tmp=$(mktemp -d /opt/.jeux-install.XXXXXX)
nouvelle="$tmp/nouvelle"
ancienne="$application.avant-panel-$date"
bascule=0
repond() {
  local essai
  for essai in {1..15}; do
    if curl --fail --silent --noproxy '*' --max-time 3 -o /dev/null "http://127.0.0.1:$port/sante"; then return 0; fi
    sleep 1
  done
  return 1
}
terminer() {
  local code=$?
  trap - EXIT
  if (( code != 0 && bascule )); then
    echo 'Problème : remise en place de ce qui tournait avant.' >&2
    journalctl -u jeux.service -n 15 --no-pager >&2 2>/dev/null || true
    systemctl stop jeux.service || true
    if [[ $mode != deja && -d $application && ( $mode == neuf || -d $ancienne ) ]]; then
      mv -T -- "$application" "$tmp/echec" || true
    fi
    if [[ $mode == passage && -d $ancienne ]] && ! mv -T -- "$ancienne" "$application"; then
      echo "L’ancienne version est gardée dans $ancienne." >&2
      exit "$code"
    fi
    if [[ -f $tmp/jeux.service ]]; then cp -- "$tmp/jeux.service" "$services/jeux.service"
    else rm -f -- "$services/jeux.service"; fi
    systemctl daemon-reload || true
    if [[ $mode != neuf ]]; then
      systemctl start jeux.service || true
      if [[ $mode == passage && -f $services/jeux-update.path ]]; then systemctl start jeux-update.path || true; fi
      if repond; then echo 'L’ancienne version est relancée, avec ses données. Rien n’a été perdu.' >&2
      else echo 'L’ancienne version est remise en place, mais elle ne répond pas : journalctl -u jeux -n 50' >&2; fi
    fi
  fi
  rm -rf -- "$tmp"
  exit "$code"
}
trap terminer EXIT

if [[ $(/opt/jeux-node/bin/node -v 2>/dev/null || true) != "$version" ]]; then
  curl --fail --silent --show-error --location --retry 4 --retry-connrefused --max-time 180 \
    --proto '=https' --proto-redir '=https' -o "$tmp/$archive" "https://nodejs.org/dist/$version/$archive"
  printf '%s  %s\n' "$sha" "$tmp/$archive" | sha256sum --check -
  install -d -m 0755 /opt/jeux-node
  tar -xJf "$tmp/$archive" -C /opt/jeux-node --strip-components=1 --no-same-owner
fi
export PATH="/opt/jeux-node/bin:$PATH"
id -u jeux >/dev/null 2>&1 || useradd --system --user-group --no-create-home --shell /usr/sbin/nologin jeux

# Tout ce qui est long se prépare pendant que le jeu tourne encore : la coupure ne dure que quelques secondes.
if [[ $mode != deja ]]; then
  printf '2. Copie du code (branche %s)\n' "$branche"
  git clone --quiet --branch "$branche" --single-branch -- "$depot" "$nouvelle"
  cd "$nouvelle"
  npm ci --omit=dev --ignore-scripts --no-audit --no-fund --no-update-notifier --cache .npm-cache
  node --check serveur.mjs
  node --check public/app.js
  cd /
  install -d -m 0700 "$nouvelle/data"
fi

if [[ -f $services/jeux.service ]]; then cp -- "$services/jeux.service" "$tmp/jeux.service"; fi
if [[ $mode == passage ]]; then
  printf '3. Arrêt du jeu et sauvegarde de tes données\n'
  systemctl stop jeux-update.path 2>/dev/null || true
  bascule=1
  systemctl stop jeux.service
  if [[ -d $anciennes_donnees ]]; then
    sauvegarde="/root/jeux-avant-panel-$date.tar.gz"
    ( umask 077; tar -czf "$sauvegarde" -C "$anciennes_donnees" . )
    for dossier in donnees audio; do
      if [[ -d $anciennes_donnees/$dossier ]]; then
        cp -a -- "$anciennes_donnees/$dossier" "$nouvelle/data/$dossier"
        diff -rq -- "$anciennes_donnees/$dossier" "$nouvelle/data/$dossier"
      fi
    done
  fi
  mv -T -- "$application" "$ancienne"
fi
bascule=1
if [[ $mode != deja ]]; then
  install -d -m 0700 "$nouvelle/data/donnees"
  install -d -m 0750 "$nouvelle/data/audio"
  chown -R jeux:jeux "$nouvelle"
  mv -T -- "$nouvelle" "$application"
fi

printf '4. Service et démarrage\n'
cat > "$services/jeux.service" <<UNIT
[Unit]
Description=Jeux - Loup-Garou
After=network.target

[Service]
Type=simple
User=jeux
Group=jeux
WorkingDirectory=$application
Environment=NODE_ENV=production
Environment=HOST=0.0.0.0
Environment=PORT=$port
Environment=JEUX_ETAT=$donnees
# Adresse publique (JEUX_URL), écrite une fois à la main. Ni l’installation ni les mises à jour n’y touchent.
EnvironmentFile=-/etc/jeux-passerelle.env
ExecStart=/opt/jeux-node/bin/node $application/serveur.mjs
Restart=on-failure
RestartSec=3
NoNewPrivileges=yes

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
environnement=$(systemctl show jeux.service -p Environment --value)
[[ $(valeur JEUX_ETAT) == "$donnees" ]] ||
  { echo "Un réglage de $services/jeux.service.d change JEUX_ETAT : retire-le, puis recommence." >&2; exit 1; }
systemctl enable --quiet jeux.service
systemctl restart jeux.service
repond || { echo 'La nouvelle version ne répond pas.' >&2; exit 1; }
systemctl is-active --quiet jeux.service
bascule=0

# L’ancien bouton « Mettre à jour » : le panel fait ce travail maintenant.
if [[ $mode != neuf ]]; then
  systemctl disable --now --quiet jeux-update.path 2>/dev/null || true
  rm -f -- "$services/jeux-update.path" "$services/jeux-update.service"
  rm -rf -- /usr/local/lib/jeux
  systemctl daemon-reload
fi

printf '\nJeux %s tourne sur le port %s.\n' "$(node -p "require('$application/package.json').version")" "$port"
if [[ $mode == passage ]]; then
  if [[ -d $anciennes_donnees ]]; then
    printf 'Tes salons, ton carnet et tes annonces sont maintenant dans %s.\n' "$donnees"
    printf 'Rien n’est effacé : sauvegarde dans %s, anciennes données dans %s, ancien code dans %s.\n' \
      "$sauvegarde" "$anciennes_donnees" "$ancienne"
  else
    printf 'Ancien code gardé dans %s.\n' "$ancienne"
  fi
fi
if [[ $port != 3000 ]]; then
  printf 'Attention : le panel vérifie Jeux sur le port 3000 (ligne « sante » de passerelle.json), pas sur le port %s.\n' "$port"
fi
if ! systemctl is-active --quiet passerelle-agent.service; then
  printf 'Il reste à brancher l’agent : dans le panel, Sites, Jeux, « Brancher l’agent » (dossier %s, branche %s).\n' \
    "$application" "$branche"
fi
