# Nexus — animations SVG

Nexus partage une seule interface HTML/CSS/JavaScript entre le Web, la PWA et les applications natives iOS/Android.

## Web et PWA

La version Web reste publiée avec GitHub Pages depuis la branche `main`, dossier `/ (root)`. Pour lancer le projet sans compilation :

```bash
python3 -m http.server 8000
```

Ouvre ensuite `http://localhost:8000/`.

## Applications natives avec Capacitor

La couche native utilise Capacitor 9. Le dossier Web natif est généré dans `www/` par le script de build : les fichiers de l'application y sont copiés et le point d'entrée JavaScript est regroupé avec esbuild. La version GitHub Pages continue à utiliser directement les fichiers sources et son service worker ; le service worker est désactivé dans les conteneurs natifs.

### Prérequis

- Node.js 24 ou supérieur.
- Android : Android Studio et le SDK Android.
- iOS : macOS, Xcode et les outils en ligne de commande Xcode. La compilation et la signature d'une application iPhone distribuable nécessitent l'environnement Apple et un compte Apple Developer pour la distribution.

### Installer les dépendances

```bash
npm install
```

### Générer les projets natifs

```bash
npm run build
npx cap add android
npx cap add ios
npx cap sync
```

Les commandes `cap add` ne sont à exécuter qu'une seule fois par plateforme. Les dossiers `android/` et `ios/` sont créés localement par Capacitor.

### Ouvrir les projets

```bash
npx cap open android
npx cap open ios
```

Après une modification du code Web, exécute :

```bash
npm run cap:sync
``

Puis relance l'application depuis Android Studio ou Xcode.

### Construction Android

```bash
npm run build
npx cap sync android
cd android
./gradlew assembleDebug
```

L'APK de débogage est généré dans `android/app/build/outputs/apk/debug/app-debug.apk`.

### Construction iOS

Sur macOS :

```bash
npm run build
npx cap sync ios
npx cap open ios
```

Dans Xcode, sélectionne la cible `App`, configure la signature avec ton équipe Apple, puis lance sur un simulateur ou un iPhone connecté. Pour distribuer sur l'App Store, il faudra compléter les métadonnées, les icônes et la signature de distribution.

## Architecture

- `index.html`, `css/style.css` : interface partagée.
- `js/` : logique de l'application, IA, stockage local et export.
- `capacitor.config.ts` : identité et configuration du conteneur natif.
- `scripts/build.mjs` : préparation autonome du dossier Web natif.
- `www/` : sortie générée, non versionnée.
- `android/` et `ios/` : projets natifs générés par Capacitor, non versionnés par défaut.

Capacitor gère l'intégration avec les barres système et le clavier via ses plugins natifs. Les zones de sécurité iOS/Android sont prises en compte par les règles CSS dédiées à `html.capacitor-native`. Il s'agit d'une application Web embarquée dans un conteneur natif, et non d'une réécriture des écrans en Swift ou Kotlin.

## Données et sécurité

Les clés des fournisseurs IA sont stockées comme secrets dans Cloudflare Workers et ne sont jamais intégrées à la PWA. La génération passe par le Worker décrit dans `cloudflare/README.md`. Les SVG importés ou générés sont assainis dans le navigateur avant aperçu.

Les discussions restent stockées localement dans IndexedDB. Le endpoint Worker est public pour être appelé depuis la PWA ; CORS ne constitue pas une authentification. Une règle Cloudflare WAF Rate Limiting et des plafonds de dépenses chez les fournisseurs sont nécessaires avant une ouverture publique large.

Voir `cloudflare/README.md` pour le déploiement, la configuration des secrets et les tests.
