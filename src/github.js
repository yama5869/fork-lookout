import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export class GitHubError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
  }
}

export async function findToken(env = process.env) {
  const fromEnv = env.GH_TOKEN || env.GITHUB_TOKEN;
  if (fromEnv) return fromEnv;
  try {
    const { stdout } = await promisify(execFile)('gh', ['auth', 'token'], { windowsHide: true });
    if (stdout.trim()) return stdout.trim();
  } catch {
    // gh is missing or signed out: explained below.
  }
  throw new GitHubError('No GitHub token. Run "gh auth login", or set GH_TOKEN.');
}

export function createClient({ token, env = process.env, timeoutMs = 20_000 }) {
  const api = env.GITHUB_API_URL || 'https://api.github.com';
  const graphqlUrl = env.GITHUB_GRAPHQL_URL || `${api}/graphql`;

  async function request(url, init = {}) {
    let res;
    let body;
    try {
      res = await fetch(url, {
        ...init,
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          'user-agent': 'fork-lookout',
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      body = await res.text();
    } catch (err) {
      throw new GitHubError(`Could not reach GitHub: ${err.cause?.code ?? err.message}`);
    }
    let json;
    try {
      json = JSON.parse(body);
    } catch {
      throw new GitHubError(`GitHub sent an unreadable answer (HTTP ${res.status})`, res.status);
    }
    if (!res.ok) throw new GitHubError(`GitHub: ${json.message ?? 'error'} (HTTP ${res.status})`, res.status);
    return json;
  }

  return {
    rest: (path) => request(api + path),
    graphql: (query, variables) =>
      request(graphqlUrl, { method: 'POST', body: JSON.stringify({ query, variables }) }),
  };
}
