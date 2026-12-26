import { setTimeout as sleep } from 'node:timers/promises';

const QUERY_URL = 'https://api.steampowered.com/IStoreQueryService/Query/v1/';
const PAGE_SIZE = 1000;
const SORT_BY_APP_ID = 2;
const MAX_ATTEMPTS = 6;
const CONCURRENCY = 4;

/** Release info exactly as Steam sends it. Every field is optional. Times are Unix seconds. */
export interface SteamRelease {
  steam_release_date?: number;
  original_release_date?: number;
  original_steam_release_date?: number;
  release_from_early_access_date?: number;
  is_coming_soon?: boolean;
  is_early_access?: boolean;
  coming_soon_display?: string;
  custom_release_date_message?: string;
}

export interface SteamGame {
  appId: number;
  name: string;
  release: SteamRelease;
}

// Steam's store pages show dates in Pacific time.
const storeDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The date on the game's store page as YYYY-MM-DD, or null if it isn't out as of `now`. */
export function releaseDate(release: SteamRelease, now: number): string | null {
  const time = release.steam_release_date;
  if (!time || release.is_coming_soon || time > now) {
    return null;
  }
  return storeDate.format(time * 1000);
}

interface QueryResponse {
  response?: {
    metadata?: { total_matching_records?: number };
    store_items?: { appid: number; name?: string; success: number; release?: SteamRelease }[];
  };
}

async function fetchPage(start: number): Promise<{ total: number; games: SteamGame[] }> {
  const input = {
    query: {
      start,
      count: PAGE_SIZE,
      sort: SORT_BY_APP_ID,
      filters: { type_filters: { include_games: true } },
    },
    context: { language: 'english', country_code: 'US' },
    data_request: { include_release: true },
  };
  const url = `${QUERY_URL}?input_json=${encodeURIComponent(JSON.stringify(input))}`;

  for (let attempt = 1; ; attempt++) {
    let problem: string;
    let retryable = true;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (res.ok) {
        const body = (await res.json()) as QueryResponse;
        const total = body.response?.metadata?.total_matching_records;
        const items = body.response?.store_items ?? [];
        // Steam can answer 200 with an empty body when it is struggling.
        if (total !== undefined && (items.length > 0 || start >= total)) {
          const games = items
            .filter((item) => item.success === 1)
            .map((item) => ({
              appId: item.appid,
              name: item.name ?? '',
              release: item.release ?? {},
            }));
          return { total, games };
        }
        problem = 'an incomplete response';
      } else {
        problem = `HTTP ${res.status}`;
        retryable = res.status === 429 || res.status >= 500;
      }
    } catch (error) {
      problem = String(error);
    }
    if (!retryable) {
      throw new Error(`Steam rejected the request at offset ${start}: ${problem}`);
    }
    if (attempt === MAX_ATTEMPTS) {
      throw new Error(`Steam kept failing at offset ${start}: ${problem}`);
    }
    await sleep(1000 * 2 ** (attempt - 1));
  }
}

/** Fetches every game listed on the Steam store, including unreleased ones. */
export async function fetchAllGames(
  onProgress: (fetched: number, total: number) => void,
): Promise<{ total: number; games: SteamGame[] }> {
  const first = await fetchPage(0);
  const games = new Map(first.games.map((game) => [game.appId, game]));
  let next = PAGE_SIZE;
  onProgress(games.size, first.total);

  async function worker(): Promise<void> {
    while (next < first.total) {
      const start = next;
      next += PAGE_SIZE;
      const page = await fetchPage(start);
      for (const game of page.games) {
        games.set(game.appId, game);
      }
      onProgress(games.size, first.total);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return { total: first.total, games: [...games.values()] };
}
