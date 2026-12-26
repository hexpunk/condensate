import { join } from 'node:path';

const root = join(import.meta.dirname, '..');

export const WEB_DIR = join(root, 'web');
export const DIST_DIR = join(root, 'dist');
export const DATA_DIR = join(root, 'data');
export const BRONZE_PATH = join(DATA_DIR, 'bronze.db');
export const SILVER_PATH = join(DATA_DIR, 'silver.db');
export const GOLD_DIR = join(DATA_DIR, 'gold');
