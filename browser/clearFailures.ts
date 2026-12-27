import { rm } from 'node:fs/promises';
import { FAILURES } from './useSite.ts';

/** Runs once before all the browser tests, so only this run's failures have screenshots. */
export default async function clearFailures(): Promise<void> {
  await rm(FAILURES, { recursive: true, force: true });
}
