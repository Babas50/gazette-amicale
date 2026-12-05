# La Gazette de l'Amicale (version web installable)

Application de préparation de la gazette d'une Amicale de locataires,
installable sur PC (Chrome ou Edge) et sur Android (Chrome).

## Installer
1. Ouvrir l'adresse GitHub Pages du dépôt dans Chrome ou Edge.
2. PC : cliquer sur l'icône « Installer » dans la barre d'adresse.
   Android : menu ⋮ puis « Ajouter à l'écran d'accueil » ou « Installer l'application ».

## Où sont les données ?
Jamais sur GitHub. Au premier lancement, l'appli propose :
- **Choisir un dossier** (recommandé sur PC) : par exemple le dossier kDrive `Gazette Amicale Données`.
  Les gazettes y sont ouvertes et enregistrées automatiquement (`gazettes.json`, `gazettes.json.bak`, `photos/`),
  au même format que l'appli PC 1.3.
- **Garder les gazettes dans ce navigateur** : les données restent sur l'appareil.
  Faire alors des sauvegardes régulières (menu ☰ Plus).

La clé API Claude est enregistrée dans le navigateur de chaque appareil et n'est envoyée qu'à l'API Anthropic.

## Sauvegardes
Menu ☰ Plus :
- « Faire une sauvegarde complète » : fichier `.zip` (gazettes et photos), enregistré dans le dossier de son choix
  (la fenêtre s'ouvre sur le dernier dossier utilisé). Une infobulle verte confirme la fin.
- « Restaurer une sauvegarde complète » : relit un `.zip` (aussi ceux de l'appli PC 1.3).
- « Envoyer une sauvegarde » (Android seulement) : partage du `.zip` vers kDrive, la messagerie…

## Précautions
- Ne pas ouvrir le même dossier dans deux appareils ou deux applis en même temps : la dernière écriture l'emporte.
- L'import des sauvegardes de l'ancien logiciel (`seb-gazette-dump`) reste dans l'appli PC 1.3.

## Contenu
`index.html`, `style.css`, `app.js` (interface, reprise de l'appli PC), `web-api.js` (stockage, photos,
sauvegardes, PDF), `ai.js` (appels à Claude), `sw.js` (hors connexion), `manifest.webmanifest`.
