import { join } from 'node:path';

const root = join(import.meta.dirname, '..');

export const WEB_DIR = join(root, 'web');
export const DIST_DIR = join(root, 'dist');
export const DATA_DIR = join(root, 'data');
export const RAW_PATH = join(DATA_DIR, 'raw.db');
export const INDEX_DIR = join(DATA_DIR, 'index');
