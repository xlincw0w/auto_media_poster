import type { ThemeId, Topic } from './types.js';

export interface ThemeMeta {
  id: ThemeId;
  label: string;
  emoji: string;
  keywords: string[];
  defaultHashtags: string[];
  topics: Topic[];
}

export const THEMES: Record<ThemeId, ThemeMeta> = {
  react: {
    id: 'react',
    label: 'React',
    emoji: '⚛️',
    keywords: ['react', 'next.js', 'nextjs', 'jsx', 'hooks', 'remix', 'tanstack', 'vite', 'frontend', 'web'],
    defaultHashtags: ['React', 'TypeScript'],
    topics: ['Software Engineering'],
  },
  node: {
    id: 'node',
    label: 'Node.js',
    emoji: '🟢',
    keywords: ['node', 'node.js', 'nodejs', 'npm', 'express', 'fastify', 'nest', 'deno', 'bun', 'backend', 'api'],
    defaultHashtags: ['NodeJS', 'TypeScript'],
    topics: ['Software Engineering'],
  },
  'agentic-ai': {
    id: 'agentic-ai',
    label: 'Agentic AI',
    emoji: '🤖',
    keywords: ['agent', 'agents', 'agentic', 'llm', 'rag', 'mcp', 'openai', 'anthropic', 'claude', 'gpt', 'prompt', 'deepseek', 'tool calling', 'ia'],
    defaultHashtags: ['IA', 'Agents'],
    topics: ['Agentic AI'],
  },
  'system-design': {
    id: 'system-design',
    label: 'System Design',
    emoji: '🏗️',
    keywords: ['system design', 'architecture', 'scalability', 'distributed', 'database', 'caching', 'queue', 'microservice', 'event-driven', 'latency', 'throughput'],
    defaultHashtags: ['SystemDesign', 'Architecture'],
    topics: ['System Design'],
  },
  devops: {
    id: 'devops',
    label: 'DevOps',
    emoji: '🚀',
    keywords: ['devops', 'kubernetes', 'k8s', 'docker', 'ci/cd', 'terraform', 'observability', 'monitoring', 'sre', 'platform', 'github actions', 'argocd'],
    defaultHashtags: ['DevOps', 'Cloud'],
    topics: ['DevOps'],
  },
  recap: {
    id: 'recap',
    label: 'Récap de la semaine',
    emoji: '🗞️',
    keywords: ['react', 'node', 'agent', 'ai', 'architecture', 'devops', 'kubernetes', 'typescript', 'software', 'engineering'],
    defaultHashtags: ['Tech', 'Veille'],
    topics: ['Software Engineering', 'Agentic AI', 'System Design', 'DevOps'],
  },
};

export function matchesTheme(text: string, themeId: ThemeId): boolean {
  const lower = text.toLowerCase();
  return THEMES[themeId].keywords.some((keyword) => lower.includes(keyword));
}
