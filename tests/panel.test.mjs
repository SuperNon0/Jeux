// Ce que l’agent du panel lit dans le dépôt : une erreur ici bloquerait les mises à jour ou les sauvegardes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const lire = nom => readFileSync(new URL(`../${nom}`, import.meta.url), 'utf8');
const installation = lire('install/jeux-install.sh');

test('nouveautes.json commence par la version du site', () => {
  const nouveautes = JSON.parse(lire('nouveautes.json'));
  const { version } = JSON.parse(lire('package.json'));
  const verrou = JSON.parse(lire('package-lock.json'));
  assert.equal(nouveautes[0].version, version);
  assert.equal(verrou.version, version);
  assert.equal(verrou.packages[''].version, version);
  assert.equal(new Set(nouveautes.map(entree => entree.version)).size, nouveautes.length);
  for (const entree of nouveautes) {
    assert.match(entree.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(entree.titre && entree.points.length + entree.corrections.length > 0, entree.version);
  }
  assert.deepEqual(nouveautes.map(entree => entree.date), nouveautes.map(entree => entree.date).sort().reverse());
});

test('passerelle.json correspond au service installé et sauvegarde toutes les données', () => {
  const fiche = JSON.parse(lire('passerelle.json'));
  assert.equal(fiche.format, 1);
  assert.deepEqual(fiche.service, { type: 'systemd', nom: 'jeux' });
  assert.match(installation, new RegExp(`^User=${fiche.utilisateur}$`, 'm'));
  assert.match(installation, /^application=\/opt\/jeux$/m);
  assert.match(installation, /^donnees=\$application\/data$/m);
  assert.match(installation, /^Environment=JEUX_ETAT=\$donnees$/m);
  assert.deepEqual(fiche.sauvegarde.chemins, ['data']);
  assert.ok(lire('.gitignore').split('\n').includes('/data/'), 'les données ne partent jamais sur GitHub');
  assert.equal(new URL(fiche.sante).pathname, '/sante');
  assert.match(installation, new RegExp(`port:-${new URL(fiche.sante).port}\\}`));
  // Jeux ne lit aucune identité : annoncer ce module lui ferait donner une clé par le hub.
  assert.ok(!fiche.modules.includes('identite'));
});

test('les scripts d’installation se lisent sans erreur et ne touchent pas au fichier d’environnement', () => {
  for (const nom of ['install/jeux-install.sh', 'install/jeux-update.sh', 'installer-proxmox.sh', 'ct/jeux.sh']) {
    execFileSync('bash', ['-n', new URL(`../${nom}`, import.meta.url).pathname]);
  }
  const lignes = installation.split('\n').filter(ligne => ligne.includes('jeux-passerelle.env'));
  assert.deepEqual(lignes, ['EnvironmentFile=-/etc/jeux-passerelle.env']);
  assert.ok(existsSync(new URL('../install/jeux-update.sh', import.meta.url)), 'les anciennes installations en ont besoin');
});
