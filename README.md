# Look and drive

Un petit jeu de voiture et de ski pour téléphone, à piloter avec les yeux, la voix, un doigt devant la caméra ou au toucher. Seul ou jusqu'à 8 joueurs, sans compte.

## Mettre en ligne avec GitHub Pages

Dans le dépôt : **Settings → Pages → Source : Deploy from a branch → `main`, dossier `/ (root)` → Save**. Le site est prêt après une minute ou deux. Avec un compte GitHub gratuit, le dépôt doit être public.

## Essayer sur son ordinateur

```
python3 -m http.server 8000
```

Puis ouvrir http://localhost:8000. Sur un téléphone, la caméra et le micro exigent une adresse `https`, comme celle de GitHub Pages.

## Les fichiers

- `index.html`, `style.css`, `game.js` : la page et le jeu
- `scene.js` : l'image 3D (Three.js) ; si le téléphone est trop lent, le jeu baisse la définition, puis revient à l'image 2D
- `net.js` : les parties privées entre téléphones
- `models/car.bin` : la voiture, adaptée de « Car Concept » (Khronos Group / Darmstadt Graphics Group, par Eric Chadwick, licence CC BY 4.0)
- `vendor/` : les bibliothèques et modèles hébergés avec le jeu ; leurs licences sont dans `vendor/licences/`
  - MediaPipe Tasks Vision 0.10.14 et ses modèles Hand Landmarker et Face Landmarker (Google, Apache 2.0)
  - PeerJS 1.5.4 (MIT)
  - Three.js r170 (MIT)
  - Police Lexend (SIL OFL 1.1)

## Vie privée

- L'image et le son sont analysés sur l'appareil et ne sont jamais envoyés. La caméra et le micro s'éteignent en pause et à la fin de chaque partie.
- En multijoueur, les joueurs d'une partie reçoivent le prénom, la position, la vitesse et la distance des autres.
- Les téléphones sont reliés directement : les joueurs d'une même partie peuvent techniquement voir leur adresse IP. Le service public PeerJS les met en relation, et un serveur de Google (STUN) les aide à trouver leur adresse. Si la liaison directe est impossible, les données chiffrées passent par un relais PeerJS.
- Rien n'empêche un joueur de tricher sur sa distance : à jouer entre amis.
