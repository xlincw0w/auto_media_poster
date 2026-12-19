import type { SourceConfig } from '../types.js';

/** Default source registry. Each source is fetched in isolation (one dead feed never fails a run). */
export const DEFAULT_SOURCES: SourceConfig[] = [
  {
    id: 'react-blog',
    name: 'React Blog',
    kind: 'rss',
    url: 'https://react.dev/rss.xml',
    weight: 5,
    topics: ['Software Engineering'],
    stack: ['react'],
  },
  {
    id: 'node-blog',
    name: 'Node.js Blog',
    kind: 'rss',
    url: 'https://nodejs.org/en/feed/blog.xml',
    weight: 5,
    topics: ['Software Engineering'],
    stack: ['node'],
  },
  {
    id: 'github-blog',
    name: 'GitHub Blog',
    kind: 'rss',
    url: 'https://github.blog/feed/',
    weight: 4,
    topics: ['Software Engineering', 'DevOps'],
    stack: ['node'],
  },
  {
    id: 'vercel-blog',
    name: 'Vercel Blog',
    kind: 'rss',
    url: 'https://vercel.com/atom',
    weight: 4,
    topics: ['Software Engineering', 'DevOps'],
    stack: ['react', 'node'],
  },
  {
    id: 'simon-willison',
    name: 'Simon Willison',
    kind: 'rss',
    url: 'https://simonwillison.net/atom/everything/',
    weight: 4,
    topics: ['Agentic AI'],
    stack: ['ai'],
  },
  {
    id: 'martin-fowler',
    name: 'Martin Fowler',
    kind: 'rss',
    url: 'https://martinfowler.com/feed.atom',
    weight: 4,
    topics: ['System Design', 'Software Engineering'],
    stack: [],
  },
  {
    id: 'thenewstack',
    name: 'The New Stack',
    kind: 'rss',
    url: 'https://thenewstack.io/feed/',
    weight: 3,
    topics: ['DevOps', 'System Design'],
    stack: [],
  },
  {
    id: 'infoq',
    name: 'InfoQ',
    kind: 'rss',
    url: 'https://feed.infoq.com/',
    weight: 3,
    topics: ['Software Engineering', 'System Design', 'DevOps'],
    stack: [],
  },
  {
    id: 'hn-react-node',
    name: 'Hacker News (React/Node)',
    kind: 'hackernews',
    query: 'react OR node.js',
    weight: 3,
    topics: ['Software Engineering'],
    stack: ['react', 'node'],
  },
  {
    id: 'hn-ai-agents',
    name: 'Hacker News (AI agents)',
    kind: 'hackernews',
    query: 'AI agents',
    weight: 3,
    topics: ['Agentic AI'],
    stack: ['ai'],
  },
  {
    id: 'hn-system-design',
    name: 'Hacker News (system design)',
    kind: 'hackernews',
    query: 'system design',
    weight: 3,
    topics: ['System Design'],
    stack: [],
  },
  {
    id: 'hn-devops',
    name: 'Hacker News (devops)',
    kind: 'hackernews',
    query: 'devops OR kubernetes',
    weight: 3,
    topics: ['DevOps'],
    stack: ['infra'],
  },
];

export function sourceWeights(sources: SourceConfig[] = DEFAULT_SOURCES): Record<string, number> {
  const weights: Record<string, number> = {};
  for (const source of sources) weights[source.id] = source.weight;
  return weights;
}
