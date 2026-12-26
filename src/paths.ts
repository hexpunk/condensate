import { join } from 'node:path';

const root = join(import.meta.dirname, '..');

export const WEB_DIR = join(root, 'web');
export const DIST_DIR = join(root, 'dist');
export const DATA_DIR = join(root, 'data');
export const BRONZE_PATH = join(DATA_DIR, 'bronze.db');
export const SILVER_PATH = join(DATA_DIR, 'silver.db');
export const GOLD_DIR = join(DATA_DIR, 'gold');

/** Folders of the site whose names change with their contents, so they never need checking again. */
export const IMMUTABLE_FOLDERS = ['assets', 'data'];
export const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';
