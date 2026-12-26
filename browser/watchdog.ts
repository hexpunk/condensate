/**
 * Waits for its input to close, then stops the Firefox using the profile it was given and deletes
 * the profile. site.ts starts it, and its input closes when that process ends, even if it's killed.
 * It finds Firefox by its profile, so it can't stop any other. Looking in /proc only works on Linux.
 */
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { basename } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const profile = process.argv[2] ?? '';
if (!basename(profile).startsWith('condensate-firefox-')) {
  throw new Error('Not a profile made by site.ts');
}

/** Processes started with the profile as one of their arguments, other than this one. */
function usingProfile(): number[] {
  return readdirSync('/proc')
    .map(Number)
    .filter((pid) => {
      if (!pid || pid === process.pid) {
        return false;
      }
      try {
        return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').includes(profile);
      } catch {
        // It ended in the meantime, or belongs to someone else.
        return false;
      }
    });
}

process.stdin.resume();
process.stdin.once('close', async () => {
  // Firefox may still be starting or closing, so keep looking until it's been gone for a while.
  for (let quiet = 0; quiet < 5; quiet++) {
    for (const pid of usingProfile()) {
      quiet = 0;
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // It ended in the meantime.
      }
    }
    await wait(200);
  }
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
