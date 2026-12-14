const PAGE_SIZE = 100;

export function createClient({ token, repository, apiUrl = 'https://api.github.com' }) {
  async function get(path) {
    if (!token) throw new Error('GITHUB_TOKEN is not set');
    const res = await fetch(`${apiUrl}/repos/${repository}${path}`, {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
      },
    });
    if (!res.ok) throw new Error(`GitHub API ${path} answered ${res.status}`);
    return res.json();
  }

  return {
    // Login of whoever added `label` last, or null if the events do not show it.
    async labelActor(prNumber, label) {
      let last = null;
      for (let page = 1; ; page++) {
        const events = await get(`/issues/${prNumber}/events?per_page=${PAGE_SIZE}&page=${page}`);
        for (const e of events) {
          if (e.event === 'labeled' && e.label?.name === label) last = e.actor?.login ?? null;
        }
        if (events.length < PAGE_SIZE) return last;
      }
    },

    async hasMergedPull(sha) {
      const pulls = await get(`/commits/${sha}/pulls`);
      return pulls.some((p) => p.merged_at);
    },
  };
}
