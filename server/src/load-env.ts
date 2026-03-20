/**
 * Load environment variables before any other modules read process.env.
 * Prefers repo-root `.env`, then `server/.env`, then default dotenv behavior.
 */
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';

const rootEnv = path.resolve(__dirname, '../../.env');
const serverEnv = path.resolve(__dirname, '../.env');

if (fs.existsSync(rootEnv)) {
  dotenv.config({ path: rootEnv });
} else if (fs.existsSync(serverEnv)) {
  dotenv.config({ path: serverEnv });
} else {
  dotenv.config();
}
