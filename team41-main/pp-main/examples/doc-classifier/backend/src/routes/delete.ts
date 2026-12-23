import type { FastifyInstance, FastifyReply } from 'fastify';
import * as path from 'path';
import * as fs from 'fs';
import { resolveSafePath, safeErrorMessage } from '../utils/security.js';

export async function deleteRoute(fastify: FastifyInstance) {
  fastify.post('/api/delete-file', async (req: any, reply: FastifyReply) => {
    const { category, filename } = req.body || {};

    if (!category || !filename) {
      return reply.code(400).send({ error: 'Missing category or filename' });
    }

    const baseUploadsDir = path.join(process.cwd(), 'frontend', 'public', 'uploads');
    const filePath = resolveSafePath(baseUploadsDir, String(category), String(filename));
    if (!filePath) {
      return reply.code(400).send({ error: 'Invalid category or filename' });
    }

    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        return reply.send({ success: true, message: 'File deleted from server' });
      } else {
        return reply.code(404).send({ error: 'File not found on server' });
      }
    } catch (err: any) {
      console.error('Delete Error:', err);
      return reply.code(500).send({ error: safeErrorMessage(err, 'Failed to delete file') });
    }
  });
}
