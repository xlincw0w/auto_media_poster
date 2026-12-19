export type ThemeId = 'react' | 'node' | 'agentic-ai' | 'system-design' | 'devops' | 'recap';
export type Topic = 'Software Engineering' | 'Agentic AI' | 'System Design' | 'DevOps';
export type StackTag = 'react' | 'node' | 'typescript' | 'ai' | 'infra';

export interface SourceConfig {
  id: string;
  name: string;
  kind: 'rss' | 'hackernews';
  /** Feed URL for rss sources. */
  url?: string;
  /** Search query for hackernews sources. */
  query?: string;
  /** Reliability/quality weight (1-5). */
  weight: number;
  topics: Topic[];
  stack: StackTag[];
  enabled?: boolean;
}

export interface ContentItem {
  /** Short deterministic id (hash of the canonical URL). */
  id: string;
  sourceId: string;
  sourceName: string;
  title: string;
  url: string;
  /** Plain-text excerpt (no HTML), max ~280 chars. */
  summary: string;
  publishedAt: string;
  topics: Topic[];
  stack: StackTag[];
  score?: number;
}

export interface SelectedSourceSnapshot {
  runId: string;
  dateKey: string;
  theme: ThemeId;
  attempt: number;
  createdAt: string;
  items: ContentItem[];
}

/** Copy written by the generator LLM (French). URLs are never part of the copy. */
export interface DraftNewsEntry {
  sourceId: string;
  /**
   * French headline written by the generator. Source titles are often English and
   * must never be published as-is (the thread is French-only).
   */
  title: string;
  whyItMatters: string;
}

export interface DraftCopy {
  hook: string;
  tip: { title: string; body: string };
  news: DraftNewsEntry[];
  hashtags: string[];
}

export interface Draft {
  runId: string;
  dateKey: string;
  theme: ThemeId;
  attempt: number;
  createdAt: string;
  /** Final assembled thread, one string per tweet (in posting order). */
  tweets: string[];
  /** Items actually referenced in the thread (ordered like the news tweets). */
  items: ContentItem[];
  copy: DraftCopy;
  generator: 'llm' | 'template';
}

export type IssueSeverity = 'critical' | 'major' | 'minor';

export interface VerdictIssue {
  code: string;
  severity: IssueSeverity;
  field?: string;
  message: string;
}

export interface Verdict {
  runId: string;
  dateKey: string;
  attempt: number;
  decision: 'approve' | 'revise' | 'reject';
  score: number;
  issues: VerdictIssue[];
  summary: string;
  judge: 'llm' | 'rules-only';
  createdAt: string;
}

export interface ThreadTweet {
  index: number;
  id?: string;
  text: string;
}

export interface ThreadRecord {
  dateKey: string;
  runId: string;
  status: 'publishing' | 'published';
  tweets: ThreadTweet[];
  rootId?: string;
  updatedAt: string;
}

export interface State {
  version: 1;
  lastPublishedDateKey?: string;
  /** Normalized URL -> dateKey of the day it was posted (kept 60 days). */
  postedUrls: Record<string, string>;
  threads: ThreadRecord[];
}

export interface AuditAttempt {
  attempt: number;
  generator: 'llm' | 'template';
  decision: Verdict['decision'];
  score: number;
  issues: number;
  tweets: number;
}

export interface AuditRecord {
  dateKey: string;
  startedAt: string;
  finishedAt?: string;
  status?: 'published' | 'dry-run' | 'rejected' | 'error';
  dryRun: boolean;
  published: boolean;
  attempts: AuditAttempt[];
  error?: string;
}
