import { rm } from 'node:fs/promises';

/** Runs once before all the browser tests, so only this run's failures have screenshots. */
export default async function clearFailures(): Promise<void> {
  await rm('browser/failures', { recursive: true, force: true });
}
