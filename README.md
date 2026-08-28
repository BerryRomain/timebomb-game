# Time Bomb — 4 joueurs 💣

Adaptation web multijoueur en temps réel du jeu de société *Time Bomb*,
optimisée pour 4 joueurs. Backend Node.js/Express/Socket.io, frontend en
HTML/CSS/JS vanilla, ambiance "table en feutrine sous une lampe de bureau".

## Lancer en local

```bash
npm install
npm start
```

Puis ouvre `http://localhost:3000` dans 4 onglets/navigateurs (ou partage
l'URL avec 3 autres personnes sur le même réseau via `http://TON_IP:3000`).

## Déployer sur Render

1. Pousse ce dossier sur un dépôt Git (GitHub/GitLab).
2. Sur [render.com](https://render.com) : **New +** → **Web Service**, connecte
   le dépôt.
3. Réglages :
   - **Build Command** : `npm install`
   - **Start Command** : `npm start`
   - **Environment** : Node
   - Aucune variable d'environnement requise (Render fournit `PORT`
     automatiquement, déjà géré par `server.js`).
4. Déploie. Le service tient sur le plan gratuit (un seul process, pas de
   base de données — l'état des salons vit en mémoire).

⚠️ En mémoire signifie que si Render redémarre le service (mise en veille du
plan gratuit après inactivité, redeploy...), tous les salons en cours sont
perdus. Pour un prototype entre amis c'est très bien ; pour de la prod, il
faudrait un store externe (Redis) si tu passes à plusieurs instances.

## Comment jouer

1. Un joueur crée un salon (code à 4 chiffres), les 3 autres le rejoignent.
2. L'hôte choisit 1 ou 2 Terroristes, puis lance la partie.
3. Chaque joueur reçoit 4 cartes câbles face cachée devant lui. **Chacun voit
   le contenu de ses propres cartes** (via une icône discrète), mais pas
   celui des cartes des autres.
4. À son tour, le joueur actif clique sur une carte face cachée d'un
   adversaire pour la retourner :
   - **Bombe** → explosion immédiate, les Terroristes gagnent.
   - **Désamorçage** → écarté ; si tous ceux de la manche sont trouvés, les
     Enquêteurs gagnent.
   - **Neutre** → rien ne se passe.
   - Dans tous les cas, le tour passe au joueur dont la carte a été retournée.
5. Le jeu dure au maximum 4 manches. Si une manche s'achève sans bombe ni
   désamorçage complet, une nouvelle manche démarre avec une carte de
   désamorçage en moins (tension croissante). Si la 4e manche s'achève sans
   vainqueur, les Terroristes gagnent par défaut (le temps a joué pour eux).

## Choix de règles assumés

Le document de brief laissait quelques zones d'ombre par rapport au jeu de
plateau original ; voici les décisions prises pour avoir une boucle de jeu
cohérente et jouable, à ajuster facilement dans `server.js` si tu veux une
autre variante :

- **Nombre de tours par manche** : fixé à 4 (`MAX_TURNS_PER_ROUND`). Une
  manche se termine soit par une victoire, soit après 4 cartes retournées.
- **Désamorçages par manche** : décroissant `[4, 3, 2, 1]`
  (`DEFUSAL_SCHEDULE`) au fil des manches pour faire monter la tension.
- **Visibilité de ses propres cartes** : suivant la formulation du brief
  ("claires ou repérables pour soi"), chaque joueur voit le contenu de sa
  propre main. C'est une variante du jeu original (où personne ne voit ses
  propres cartes) — facile à inverser si tu préfères le huis clos total :
  il suffit de ne plus envoyer `type` pour les cartes non révélées, même au
  propriétaire, dans `Room.viewFor()`.
- **Rotation du joueur actif entre les manches** : le premier joueur d'une
  manche est déterminé par rotation (`(round - 1) % 4`) pour équilibrer qui
  commence.
- **Terroristes multiples** : s'ils sont 2, ils se connaissent entre eux dès
  le début (affiché dans le badge de rôle), comme dans le jeu original.

## Structure du projet

```
timebomb-game/
├── server.js          # Logique de jeu autoritaire + Socket.io
├── package.json
└── public/
    ├── index.html      # Écrans : accueil, lobby, table, fin de partie
    ├── style.css        # Feutrine sombre, halo de lampe, cartes 3D
    └── script.js        # Rendu de la table + interactions socket
```
