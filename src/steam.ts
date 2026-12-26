import { setTimeout as sleep } from 'node:timers/promises';

const QUERY_URL = 'https://api.steampowered.com/IStoreQueryService/Query/v1/';
const PAGE_SIZE = 1000;
const SORT_BY_APP_ID = 2;
const MAX_ATTEMPTS = 6;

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
  appid: number;
  name: string;
  release: SteamRelease;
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
              appid: item.appid,
              name: item.name ?? '',
              release: item.release ?? {},
            }));
          return { total, games };
        }
        problem = 'an incomplete response';
      } else {
        problem = `HTTP ${res.status}`;
        if (res.status !== 429 && res.status < 500) {
          throw new Error(`Steam rejected the request at offset ${start}: ${problem}`, {
            cause: 'fatal',
          });
        }
      }
    } catch (error) {
      if (error instanceof Error && error.cause === 'fatal') {
        throw error;
      }
      problem = String(error);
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
  concurrency = 4,
): Promise<{ total: number; games: SteamGame[] }> {
  const first = await fetchPage(0);
  const games = new Map(first.games.map((game) => [game.appid, game]));
  let next = PAGE_SIZE;
  onProgress(games.size, first.total);

  async function worker(): Promise<void> {
    while (next < first.total) {
      const start = next;
      next += PAGE_SIZE;
      const page = await fetchPage(start);
      for (const game of page.games) {
        games.set(game.appid, game);
      }
      onProgress(games.size, first.total);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return { total: first.total, games: [...games.values()] };
}
