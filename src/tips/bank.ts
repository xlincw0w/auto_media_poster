import type { ThemeId } from '../types.js';

export interface Tip {
  title: string;
  body: string;
}

/** Curated French tips used by the deterministic template fallback (bodies kept short to fit one tweet). */
export const TIP_BANK: Record<Exclude<ThemeId, 'recap'>, Tip[]> = {
  react: [
    {
      title: 'useTransition + useOptimistic',
      body: "Gardez l'UI réactive pendant les mutations async : useTransition marque un rendu non urgent, useOptimistic affiche le résultat attendu avant la réponse serveur.",
    },
    {
      title: 'Composition plutôt que props',
      body: "Préférez passer des composants en children ou en props plutôt qu'une dizaine de booléens : moins de re-renders et une API plus lisible.",
    },
    {
      title: 'Server Components par défaut',
      body: "Gardez les composants serveur par défaut et n'ajoutez 'use client' qu'au plus petit périmètre interactif : le bundle JS envoyé au navigateur fond.",
    },
    {
      title: 'Keys stables dans les listes',
      body: "N'utilisez jamais l'index d'un tableau comme key dans une liste réordonnable : React réutilise le mauvais état DOM et les bugs d'input apparaissent.",
    },
  ],
  node: [
    {
      title: 'AbortController natif',
      body: "fetch accepte un signal AbortSignal : annulez les requêtes sortantes et les timeouts avec AbortSignal.timeout(5000), sans dépendance externe.",
    },
    {
      title: 'node --env-file',
      body: "Plus besoin de dotenv : Node 20+ charge nativement un fichier .env avec node --env-file=.env, ou process.loadEnvFile() directement dans le code.",
    },
    {
      title: 'Streams et backpressure',
      body: "Utilisez pipeline() de node:stream/promises pour chaîner les flux : il gère la backpressure et propage proprement les erreurs.",
    },
    {
      title: 'Tests avec node:test',
      body: "node:test et node:assert suffisent pour des tests unitaires sans framework : lancez node --test et gardez zéro dépendance.",
    },
  ],
  'agentic-ai': [
    {
      title: 'Tool calling strict',
      body: "Définissez des schémas JSON stricts pour chaque outil et validez les arguments avant exécution : un agent ne doit jamais appeler un outil avec des paramètres devinés.",
    },
    {
      title: "Boucle d'agent bornée",
      body: "Fixez un nombre maximal d'itérations et un budget de tokens par exécution d'agent : sans garde-fou, une boucle d'outils peut tourner indéfiniment.",
    },
    {
      title: 'RAG avec citations',
      body: "Demandez au modèle de citer l'identifiant de chaque extrait utilisé : les réponses deviennent vérifiables et les hallucinations chutent.",
    },
    {
      title: 'Évaluation continue',
      body: "Constituez un jeu de 20 à 50 cas de test rejoués à chaque changement de prompt : c'est le seul moyen fiable de détecter une régression d'agent.",
    },
  ],
  'system-design': [
    {
      title: 'Idempotence des écritures',
      body: "Rendez chaque écriture idempotente avec une clé de requête : les retries réseau deviennent sans risque et les doublons disparaissent.",
    },
    {
      title: 'Cache-aside',
      body: "Cachez à la lecture avec un TTL court et invalidez à l'écriture : plus simple à raisonner qu'un write-through quand les lectures dominent.",
    },
    {
      title: 'Files et backpressure',
      body: "Découplez les traitements lents derrière une file : le producteur répond vite, le consommateur absorbe les pics à son rythme.",
    },
    {
      title: 'Timeout et retry',
      body: "Tout appel distant a un timeout, un nombre de tentatives et un jitter exponentiel : sans ça, une panne en aval devient une panne en cascade.",
    },
  ],
  devops: [
    {
      title: 'Rollback automatique',
      body: "Déployez en canary 5 % avec rollback automatique sur le taux d'erreur : vous récupérez en secondes au lieu de minutes.",
    },
    {
      title: 'Limites de ressources',
      body: "Définissez requests et limits CPU/mémoire pour chaque pod : le scheduler place mieux les charges et un pod ne peut plus asphyxier tout le nœud.",
    },
    {
      title: 'Alerter sur les SLO',
      body: "Alertez sur les SLO (latence p95, taux d'erreur) plutôt que sur l'utilisation CPU : vous ne réveillez plus personne pour rien.",
    },
    {
      title: 'Secrets hors du code',
      body: "Injectez les secrets au runtime (vault, secrets Kubernetes, OIDC en CI) et faites-les tourner : rien de sensible dans un dépôt git.",
    },
  ],
};

export function pickTip(themeId: ThemeId, dateKey: string): Tip {
  const bank = TIP_BANK[themeId === 'recap' ? 'react' : themeId];
  const hash = [...`${dateKey}:${themeId}`].reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0, 7);
  return bank[hash % bank.length]!;
}
