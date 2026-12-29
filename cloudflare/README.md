# Nexus Cloudflare API

Le Worker Cloudflare fournit le backend privé de génération IA. Les clés des fournisseurs ne doivent jamais être ajoutées au dépôt, à la PWA ou aux variables publiques GitHub.

## Déploiement automatique

Ajouter ces deux secrets au dépôt GitHub (Settings → Secrets and variables → Actions) :

- `CLOUDFLARE_API_TOKEN` : token Cloudflare avec les droits de modification/déploiement Workers.
- `CLOUDFLARE_ACCOUNT_ID` : identifiant du compte Cloudflare.

Le workflow `Deploy Nexus Cloudflare API` publie `cloudflare/worker.js` sur le Worker `nexus-api` lorsqu'on le lance manuellement dans GitHub Actions (après avoir ajouté les deux secrets).

## Ajouter les clés IA dans Cloudflare

Dans Cloudflare → Workers & Pages → nexus-api → Settings → Variables and Secrets, créer les éléments suivants en type **Secret** :

- `GEMINI_API_KEY`
- `OPENAI_API_KEY`
- `GROQ_API_KEY`
- `ELEVENLABS_API_KEY`
- `MISTRAL_API_KEY`
- `OPENROUTER_API_KEY`
- `REQUESTY_API_KEY`

Ne pas les mettre dans `wrangler.toml`, dans GitHub, ni dans le code de l'application. Les clés ElevenLabs sont conservées pour les fonctions audio futures ; la génération d'animations utilise les fournisseurs LLM.

## Connecter la PWA au Worker

Après le premier déploiement, Cloudflare fournit une URL de type :

`https://nexus-api.<ton-sous-domaine>.workers.dev`

Copier cette URL dans le champ « URL du Worker Cloudflare » des paramètres Nexus. L'endpoint `/health` indique quels fournisseurs sont configurés sans révéler leurs clés.

## API

- `GET /health` — état du service et liste des fournisseurs configurés.
- `POST /api/generate` — génère un SVG complet et son code d'animation GSAP à partir d'un prompt, ou anime un SVG fourni.

Le Worker essaie les fournisseurs configurés dans l'ordre `PROVIDER_ORDER` et bascule vers le suivant en cas d'échec. Les modèles par défaut sont déclarés dans `wrangler.toml` et peuvent être changés sans toucher au code.

## Sécurité et limites

- Les secrets sont lus uniquement côté Worker.
- CORS autorise la PWA GitHub Pages et le développement local.
- Le Worker valide les entrées, limite la taille du SVG et applique une limite indicative par IP dans chaque instance.
- Cette limite en mémoire n'est pas un quota global : avant une ouverture publique large, créer aussi une règle Cloudflare WAF Rate Limiting sur `/api/*` (par exemple 10 requêtes/minute/IP), surveiller les coûts et définir les budgets chez chaque fournisseur.
- Le endpoint est public pour permettre à la PWA d'y accéder. CORS n'est pas un mécanisme d'authentification.

## Test

```bash
curl https://nexus-api.<ton-sous-domaine>.workers.dev/health
```

La génération requiert au moins une des six clés LLM. ElevenLabs est une clé de service audio et n'est pas utilisée pour générer le SVG.

## Activer les limites de trafic Cloudflare

Dans Security → WAF → Rate limiting rules, crée une règle sur le Worker `nexus-api` et le chemin `/api/generate`. Exemple de départ : 10 requêtes par minute par IP, avec blocage temporaire. Ajuste selon ton usage réel et surveille les coûts. Le petit compteur mémoire du Worker n'est qu'une protection complémentaire.
