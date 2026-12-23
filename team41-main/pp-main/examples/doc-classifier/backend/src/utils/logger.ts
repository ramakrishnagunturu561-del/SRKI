// src/utils/logger.ts

import * as fs from 'fs';
import * as path from 'path';

/**
 * Write a message to the unified process log and also echo to console.
 * This mirrors the `logToProcess` helper used in the route file.
 */
export function logProcess(msg: string) {
  const timestamp = new Date().toISOString();
  const fullMsg = `[${timestamp}] ${msg}\n`;
  // Write logs outside frontend/public so confidential document info is never exposed via static hosting
  const logDir = path.join(process.cwd(), 'logs');
  const logPath = path.join(logDir, 'process.log');
  try {
    if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(logPath, fullMsg);
  } catch (e) {
    console.error('Failed to write to process.log', e);
  }
  console.log(msg);
}
