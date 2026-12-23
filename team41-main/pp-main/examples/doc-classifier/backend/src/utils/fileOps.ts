// src/utils/fileOps.ts

import * as fs from 'fs/promises';
import * as path from 'path';

/**
 * Safely move a file, handling cross‑device EXDEV errors.
 * Tries a simple rename first; if it fails with EXDEV, falls back to copy + unlink.
 */
export async function safeMove(src: string, dest: string): Promise<void> {
  try {
    await fs.rename(src, dest);
  } catch (err: any) {
    if (err.code === 'EXDEV') {
      // Ensure destination directory exists
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.copyFile(src, dest);
      await fs.unlink(src);
    } else {
      throw err;
    }
  }
}
