# Auto Media Poster

Bot de veille tech en **français** pour **X.com**, avec un pipeline **deux processus** :
un agent **Rédacteur** (LLM) génère le fil, un agent **Réviseur** (règles déterministes + juge LLM indépendant)
le valide avant publication. Publication du **lundi au samedi** à **10:00 Europe/Paris** (dimanche = jour de repos, aucune publication).

Thèmes couverts : Software Engineering, Agentic AI, System Design, DevOps — orientés stack **React + Node**.

- **LLM** : `deepseek-v4.1-flash` via [Cheaper Inference](https://api.cheaperinference.com/v1) (API compatible OpenAI, SDK `openai`).
- **Publication** : X.com uniquement (OAuth 2.0 user context — Authorization Code + PKCE, refresh token, `POST /2/tweets`, fil auto-répondu).
- **Scheduler** : script « one-shot » idempotent à lancer du **lundi au samedi** par GitHub Actions, Kubernetes CronJob, Docker ou Task Scheduler Windows (voir `deploy/`). Dimanche = aucun run.

---

## Architecture — deux processus + orchestrateur

```
scheduler (10:00 Europe/Paris)
  └─ npm run post  (runner.ts — orchestrateur, aucune logique LLM)
       ├─ Processus A : generate.ts   ── LLM #1 « Rédacteur » (deepseek-v4.1-flash)
       │     collecte RSS/HN → dédoublonnage → sélection (déterministe)
       │     → copie FR par le LLM (JSON validé par zod, réparation unique)
       │     → assemblage déterministe du fil (les URLs viennent du code, jamais du LLM)
       │     → draft.aN.json + sources.aN.json
       ├─ Processus B : validate.ts   ── règles déterministes + LLM #2 « Réviseur » (température 0)
       │     règles : longueur pondérée X (twitter-text v3) <= 280, fil 1..6 tweets, URLs ⊆ sources,
       │              1 lien/tweet, pas de doublon d'URL, <= 2 hashtags, français, pas de shouting…
       │     juge : rubrique fidélité/français/ton → verdict.aN.json { decision, score, issues[] }
       ├─ runner : approve → Processus C publish.ts (fil X + état)
       │          revise  → retour au processus A avec les issues (max 2 révisions)
       │          reject/épuisé → fil de secours déterministe (banque d'astuces + gabarit)
       │          ou échec si STRICT_VALIDATION=true
       └─ audit.json par run (tentatives, verdicts, durées, usages, ids de requête, ids de tweets)
```

**Pourquoi deux processus ?**
- Chaque étape est **un processus OS séparé** (`node dist/bin.js generate|validate|publish`), avec son propre code de sortie — testable, débogable et relançable indépendamment (`npm run generate`, `npm run validate`, `npm run publish`).
- Le **contrat d'échange** est une boîte aux lettres fichiers : `data/runs/<dateKey>/{sources,draft,verdict}.a<N>.json` + `audit.json` (écritures atomiques).
- **Anti-hallucination de liens** : le LLM ne cite que des `sourceId` ; les URLs réelles sont injectées par le formateur depuis les sources collectées. Le validateur re-vérifie que chaque URL appartient aux sources.
- **Juge indépendant** : le validateur ne voit ni le prompt du rédacteur ni son raisonnement — seulement le fil assemblé + les sources. `VALIDATOR_MODEL` permet d'utiliser un autre modèle pour un avis réellement indépendant.
- **Appels LLM stateless (single-turn)** : la révision passe le feedback dans un nouveau message utilisateur (jamais en historique assistant), ce qui évite la contrainte DeepSeek `reasoning_content` en mode thinking.
- **Fallback déterministe** : si le LLM est indisponible ou si la boucle de révision est épuisée, un fil de secours (banque d'astuces FR + gabarit) passe les règles et est publié — ou le run échoue si `STRICT_VALIDATION=true`.

### Rotation des thèmes (heure de Paris)

| Jour | Thème |
|---|---|
| Lundi | ⚛️ React |
| Mardi | 🟢 Node.js |
| Mercredi | 🤖 Agentic AI |
| Jeudi | 🏗️ System Design |
| Vendredi | 🚀 DevOps |
| Samedi | 🗞️ Récap de la semaine |
| Dimanche | — (jour de repos, aucune publication) |

Chaque fil : tweet 1 = en-tête + accroche + 💡 astuce du jour, tweets 2..n = 📰 une actu par tweet (titre + « pourquoi c'est important » + lien), dernier tweet = 🏷️ hashtags (2 max, ou ajoutés au dernier tweet si budget épuisé).

**Français uniquement** : les titres des sources (souvent en anglais) ne sont jamais publiés tels quels — le rédacteur produit `copy.news[].title` en français et le formateur n'utilise que ce champ. Le validateur rejette tweet par tweet (`not_french`, y compris la seule ligne de titre) et champ par champ (`non_french_title`) toute phrase ou tout titre anglais ; seuls les noms propres, marques et termes techniques (React, Node.js, Kubernetes, API, LLM…) sont tolérés. Le gabarit de secours n'utilise ni titre ni résumé anglais : il bascule sur un titre français neutre. Dernier verrou : le publisher refuse de publier un tweet non français (même brouillon ancien ou `--force`).

### Décisions du validateur

- **Règles déterministes d'abord** (aucun appel LLM dépensé si un problème critique/majeur est détecté) :
  `draft_schema`, `thread_too_long`, `empty_tweet`, `tweet_too_long`, `multiple_urls`, `unknown_url`, `duplicate_url`, `too_many_hashtags`, `duplicate_item`, `too_few_items`, `too_few_news`, `unknown_source_id`, `uncovered_item`, `not_french`, `non_french_title`, `shouting`.
- **Juge LLM** (température 0) : score 0–100 + issues {critical, major, minor}.
- Seuils : `approve` si score >= `VALIDATION_THRESHOLD` (85) sans issue critique ; `revise` si score >= 60 ou issue majeure ; `reject` sinon.
- Les brouillons `template` (fil de secours) sont validés en **règles seules** (le juge LLM est ignoré).

---

## Installation

Prérequis : Node >= 22 (testé avec Node 24), npm.

```bash
npm install
cp .env.example .env   # puis renseigner les clés
```

### Variables d'environnement

| Variable | Défaut | Description |
|---|---|---|
| `LLM_BASE_URL` | `https://api.cheaperinference.com/v1` | Endpoint compatible OpenAI (Cheaper Inference) |
| `LLM_API_KEY` (ou `CHEAPER_INFERENCE_API_KEY`) | — | Clé `ci_live_…` |
| `LLM_MODEL` | `deepseek-v4.1-flash` | Modèle du rédacteur (épingler `deepseek-v4.1-flash-1214` pour la reproductibilité) |
| `VALIDATOR_MODEL` | = `LLM_MODEL` | Modèle du juge (option : autre modèle pour un avis indépendant) |
| `LLM_TIMEOUT_MS` | `60000` | Timeout des appels LLM |
| `MAX_REVISIONS` | `2` | Révisions max (tentatives LLM totales = 1 + MAX_REVISIONS) |
| `VALIDATION_THRESHOLD` | `85` | Score minimal du juge pour approuver |
| `STRICT_VALIDATION` | `false` | `true` = ne jamais publier le fil de secours (échec du run) |
| `X_CLIENT_ID`, `X_CLIENT_SECRET` | — | OAuth 2.0 (app X de type **Automated App / Bot**, Client ID + Secret) |
| `X_REFRESH_TOKEN` | — | Amorçage optionnel : refresh token obtenu par `npm run auth` (CI / volume neuf) |
| `X_TOKEN_FILE` | `data/x-oauth2.json` | Persistance des tokens OAuth 2.0 (access 2 h + refresh tourné à chaque usage) |
| `X_CALLBACK_URL` | `http://127.0.0.1:8765/callback` | Callback local de `npm run auth` (doit correspondre exactement à celui déclaré dans l'app) |
| `X_MAX_CHARS` | `280` | Longueur pondérée max par tweet, comptée comme X (twitter-text v3 : lien = 23, emoji = 2, accents/CJK = 1 ou 2). 280 = limite d'un compte sans X Premium ; un tweet trop long est tronqué (lien préservé) juste avant publication |
| `X_MAX_THREAD` | `6` | Nombre max de tweets dans le fil |
| `FORCE_THEME` | — | `react \| node \| agentic-ai \| system-design \| devops \| recap` |
| `STATE_FILE` | `data/state.json` | État persistant (garde « déjà publié aujourd'hui », historique 60 j, reprise de fil) |
| `RUNS_DIR` | `data/runs` | Boîte aux lettres / audit par date |
| `LOG_LEVEL` | `info` | `debug \| info \| warn \| error` (logs JSON ligne par ligne) |
| `DRY_RUN` | `false` | `true` = aperçu sans publication |

### Compte X / API (OAuth 2.0)

> OAuth 1.0a (API Key / Access Token) est **désactivé pour les apps X créées aujourd'hui** et sera retiré le **31 mars 2027** : ce projet publie avec un **OAuth 2.0 user context** (Authorization Code + PKCE) et un refresh token.

1. Créer une app sur [console.x.com](https://console.x.com) de type **Automated App / Bot** (client confidentiel).
2. Dans **User authentication settings** : callback URI `http://127.0.0.1:8765/callback`, website URL, scopes `tweet.read`, `tweet.write`, `users.read`, `offline.access`.
3. Renseigner `X_CLIENT_ID` et `X_CLIENT_SECRET` (Client ID + Secret de l'app).
4. Autoriser une fois le compte qui publie : `npm run auth` (affiche l'URL d'autorisation, capture le callback local, écrit `data/x-oauth2.json`).
5. Vérifier sans publier : `npm run auth -- --check` (rafraîchit le token et appelle `/2/users/me`).
6. Vérifier les limites de votre palier X (le fil quotidien ≈ 60–180 posts/mois).

L'access token X vit **2 h** : chaque run le rafraîchit avec le refresh token (scope `offline.access`) et **persiste le nouveau couple** dans `X_TOKEN_FILE` — X peut tourner le refresh token à chaque usage. Ce fichier est gitignoré : ne le commitez jamais et gardez-le sur un volume persistant (PVC, cache GitHub Actions, disque local). Si ce volume est perdu (cache évincé, nouveau runner), relancez `npm run auth` et mettez à jour `X_REFRESH_TOKEN` avec la nouvelle valeur : ce seed sert aussi de **secours automatique** quand le token du fichier est refusé.

Pour un `.env` autonome (CI, volume neuf) : `npm run auth -- --print-token` affiche directement la ligne `X_REFRESH_TOKEN=…` à coller dans `.env` ou dans un Secret.

### Compte Cheaper Inference

1. Créer un compte, créditer le wallet (minimum indiqué dans leur dashboard), créer une clé `ci_live_…`.
2. La renseigner dans `LLM_API_KEY`. Le modèle est résolu via le catalogue live (`GET /v1/models` avec la clé).

---

## Utilisation

```bash
# Pipeline complet (generate → validate → [révisions] → publish) avec aperçu sans publier
npm run post -- --dry-run

# Publication réelle (une seule fois par jour ; --force pour republier le même jour)
npm run post

# Étapes individuelles (processus séparés) — pratique pour déboguer un run dans data/runs/<dateKey>/
npm run generate -- --attempt 1
npm run validate -- --attempt 1
npm run publish  -- --attempt 1 --dry-run

# Autorisation X (une seule fois) puis vérification sans publier
npm run auth
npm run auth -- --check

# Options : --attempt N, --fallback (gabarit déterministe), --theme react, --force, --dry-run

# Mode daemon (processus vivant, cron interne 10:00 Europe/Paris via croner)
npm run daemon

# Qualité
npm test          # vitest (116 tests)
npm run typecheck
npm run build     # → dist/
npm run lint
```

### Codes de sortie du runner

| Code | Signification |
|---|---|
| 0 | Succès (publié, ou dry-run, ou « déjà publié aujourd'hui » → skip) |
| 1 | Erreur d'exécution (processus enfant en échec, erreur réseau/API) |
| 2 | Validation échouée (validation stricte ou fil de secours refusé) |
| 3 | Verrou actif (un run est déjà en cours) |
| 64 | Commande ou thème invalide |

### Comportement en cas d'incident

- **Une source RSS/HN morte** : isolée (`Promise.allSettled` + timeout 10 s), le run continue.
- **Juge LLM indisponible** : verdict `revise` avec issue `judge_error` → la tentative suivante bascule sur le gabarit déterministe si le rédacteur échoue aussi.
- **Crash en cours de fil** : l'état est sauvegardé après **chaque tweet** ; le run suivant **reprend** le fil en répondant au dernier tweet publié (aucun doublon), puis marque le fil `published`.
- **429 / 5xx X** : retry avec backoff exponentiel (respecte `x-rate-limit-reset`). **403 duplicate** : non réessayé, erreur explicite.
- **Refresh token X révoqué/expiré** (app modifiée, mot de passe changé, inactivité) : le run échoue avec un message explicite → relancer `npm run auth` pour réautoriser le compte.
- **Brouillon non français** : la publication est refusée et le tweet fautif est indiqué → relancer `npm run generate` (ou `npm run post`) pour régénérer un fil français.
- **Crédits X API épuisés (HTTP 402 « credits depleted »)** : message explicite → recharger le compte sur console.x.com (Billing), puis relancer 
pm run publish -- --attempt N (aucun tweet n'a été envoyé, rien à dédupliquer).
- **Double exécution le même jour** : bloquée par `lastPublishedDateKey` (date de Paris) + verrou `data/runs/<dateKey>/run.lock` ; `--force` l'outrepasse.
- **État corrompu** : mis en quarantaine (`state.json.corrupt-<ts>`) et état vide recréé.

### Données produites (gitignorées)

```
data/
  state.json                       # { lastPublishedDateKey, postedUrls (60 j), threads (30 derniers) }
  x-oauth2.json                    # tokens OAuth 2.0 X (access + refresh) — secret, ne pas partager
  runs/<YYYY-MM-DD>/
    sources.a1.json                # items sélectionnés (entrée du processus validate)
    draft.a1.json                  # fil assemblé (tweets + copie + generator)
    verdict.a1.json                # décision du validateur (score + issues)
    audit.json                     # trace du run (tentatives, décisions, statut)
    run.lock                       # verrou d'exécution
```

---

## Déploiement (lundi–samedi, 10:00 Europe/Paris)

Le script est **one-shot et idempotent** : choisissez un seul scheduler.

- **GitHub Actions** — `deploy/github-actions.yml` → copier en `.github/workflows/daily-post.yml`, ajouter les secrets. Le `schedule` accepte `timezone: 'Europe/Paris'` (DST-safe). Le répertoire `data/` est restauré/sauvegardé via `actions/cache` (runners éphémères). `workflow_dispatch` permet `dry_run`, `force`, `theme`.
- **Kubernetes CronJob** — `deploy/k8s-cronjob.yaml` : `schedule: "0 10 * * 1-6"` (lundi–samedi, dimanche = repos) + `timeZone: "Europe/Paris"`, `concurrencyPolicy: Forbid`, PVC pour `/app/data`, `fsGroup: 10001` (le conteneur tourne en uid 10001). Autorisation X **une seule fois** via `deploy/k8s-bootstrap-job.yaml` (voir ci-dessous).
- **Docker** — `docker build -f deploy/Dockerfile -t auto-media-poster .` puis `docker run --rm --env-file .env -v amp-data:/app/data auto-media-poster run`.
- **Windows Task Scheduler** — `deploy/task-scheduler.ps1` (enregistre une tâche du lundi au samedi à 10:00 ; le trigger suit le fuseau **local** de la machine — à exécuter sur un hôte réglé sur Europe/Paris).
- **Daemon intégré** — `npm run daemon` (croner, `timezone: 'Europe/Paris'`, `0 10 * * 1-6` = lundi–samedi), si vous préférez un processus toujours actif.

### Kubernetes — autorisation X (une seule fois)

L'autorisation OAuth 2.0 ne se refait **pas** à chaque déploiement : le refresh token vit sur le PVC (`/app/data/x-oauth2.json`) et le CronJob le rafraîchit automatiquement à chaque run.

```bash
# 1. Autoriser une fois en local (navigateur + callback 127.0.0.1:8765)
npm run auth

# 2. Créer/mettre à jour le Secret avec le refresh token obtenu
X_REFRESH_TOKEN=$(node -e "console.log(JSON.parse(require('fs').readFileSync('data/x-oauth2.json','utf8')).refreshToken)")
kubectl create secret generic auto-media-poster --from-env-file=.env \
  --from-literal=X_REFRESH_TOKEN="$X_REFRESH_TOKEN" \
  --dry-run=client -o yaml | kubectl apply -f -

# 3. Déposer les tokens sur le PVC (Job one-shot : rafraîchit et écrit le fichier, ne publie rien)
kubectl apply -f deploy/k8s-bootstrap-job.yaml
kubectl logs -f job/auto-media-poster-bootstrap   # attendu : « ✅ Token X valide — connecté en tant que @compte »

# 4. Planifier la publication (lundi au samedi)
kubectl apply -f deploy/k8s-cronjob.yaml
```

Si vous changez les scopes/permissions de l'app X, ou si le PVC est supprimé : refaire les étapes 1 → 3. Le Secret `X_REFRESH_TOKEN` peut devenir périmé après rotation — c'est sans conséquence (le fichier du PVC est prioritaire, et le code retombe sur le seed si le fichier est refusé).

> Le garde-fou « déjà publié aujourd'hui » utilise la date **Europe/Paris calculée dans le code** (`Intl.DateTimeFormat`), donc un déclenchement légèrement décalé ou deux schedulers actifs ne peuvent pas produire deux fils le même jour.

> Le **dimanche**, l'orchestrateur s'arrête immédiatement (jour de repos) : aucun appel LLM, aucune publication — même avec `--force`.

---

## Sources collectées (`src/sources/registry.ts`)

- Blogs officiels : React (`react.dev/rss.xml`), Node.js (`nodejs.org/en/feed/blog.xml`), GitHub Blog, Vercel.
- Veille : Simon Willison (Agentic AI), Martin Fowler (System Design), The New Stack, InfoQ.
- Hacker News (API Algolia, `points>50`, 48 h) : requêtes React/Node, AI agents, system design, devops.

Chaque source a un `weight` (1–5), des `topics` et un `stack` ; le score = poids + fraîcheur + mots-clés du thème + signaux stack/topic. La sélection privilégie la diversité des sources, puis complète par pertinence, et dédoublonne contre les URLs déjà publiées (60 jours) et les titres quasi identiques.

### Ajouter une source

Éditez `DEFAULT_SOURCES` dans `src/sources/registry.ts` (kind `rss` avec `url`, ou `hackernews` avec `query`).

### Astuce de secours

`src/tips/bank.ts` contient 20 astuces FR (4 par thème) utilisées par le gabarit déterministe ; le choix est déterministe par date+thème.

---

## Développement

```
src/
  bin.ts                  # CLI : run | generate | validate | publish | daemon
  runner.ts               # orchestrateur (spawn des processus, boucle de révision, audit)
  daemon.ts               # mode toujours actif (croner, Europe/Paris)
  config.ts               # env validé (zod), chargement .env natif Node
  time.ts                 # date de Paris (DST-safe), rotation des thèmes, libellé FR
  state.ts                # état persistant, purge 60 j, garde « déjà publié »
  xTokens.ts              # tokens OAuth 2.0 X (access 2 h, refresh tourné, écriture atomique)
  mailbox.ts              # boîte aux lettres par run + verrou
  fsutil.ts               # écriture JSON atomique
  themes.ts               # métadonnées des thèmes (labels, emojis, mots-clés, hashtags)
  tips/bank.ts            # 20 astuces FR de secours
  sources/                # rss.ts, hackernews.ts, registry.ts
  pipeline/               # collect.ts, dedupe.ts, rank.ts, select.ts, template.ts, normalize.ts
  llm/                    # client.ts (Cheaper Inference/OpenAI), json.ts (zod + réparation), prompts.ts
  formatters/xThread.ts   # comptage pondéré X (URL=23, emoji=2), assemblage du fil, clamp
  validation/             # rules.ts (règles déterministes), judge.ts (juge LLM), decide.ts (seuils)
  publishers/             # x.ts (fil OAuth 2.0 user context, reprise, retries), xAuth.ts (flux PKCE), interface.ts
  processes/              # generate.ts (Processus A), validate.ts (Processus B), publish.ts (Processus C)
```

Tests : `vitest` (116 tests) — comptage X, assemblage du fil (titres français), détection de langue (FR/EN, marques tolérées), garde français à la publication, règles, seuils, boucle de révision, reprise de fil, retries, tokens OAuth 2.0 (fraîcheur/rotation/secours env), flux PKCE (URL, callback loopback, state), état/verrous, dates DST, config.

```bash
npm test
npm run typecheck
npm run build
npm run lint
```

### Tester le pipeline LLM complet sans clé (mock local)

`tools/mock-llm.mjs` est un faux serveur compatible OpenAI (générateur + juge factices) pour valider
le chemin LLM, la boucle de révision et l'assemblage sans consommer de crédit :

```bash
# Terminal 1 — juge : score 70 (révision) puis 92 (approbation)
MOCK_JUDGE_SCORES=70,92 npm run mock-llm

# Terminal 2
LLM_BASE_URL=http://127.0.0.1:4010/v1 LLM_API_KEY=test npm run post -- --dry-run
```

Le `audit.json` du run montre alors 2 tentatives : `revise` (score 70) puis `approve` (score 92).


