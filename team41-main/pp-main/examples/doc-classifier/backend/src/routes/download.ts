import type { FastifyInstance, FastifyReply } from 'fastify';
import * as path from 'path';
import * as fs from 'fs';
import AdmZip from 'adm-zip';
import { resolveSafePath, sanitizePathSegment } from '../utils/security.js';

export async function downloadRoute(fastify: FastifyInstance) {
  fastify.get('/api/download-media/:category', async (req: any, reply: FastifyReply) => {
    const { category } = req.params;
    const baseUploadsDir = path.join(process.cwd(), 'frontend', 'public', 'uploads');
    const uploadsDir = resolveSafePath(baseUploadsDir, String(category || ''));

    if (!uploadsDir || !fs.existsSync(uploadsDir)) {
      return reply.code(404).send({ error: 'Category folder not found' });
    }

    const zip = new AdmZip();
    const files = fs.readdirSync(uploadsDir);

    if (files.length === 0) {
      return reply.code(404).send({ error: 'No files found in this category' });
    }

    files.forEach(file => {
      const filePath = resolveSafePath(uploadsDir, file);
      if (filePath && fs.statSync(filePath).isFile()) {
        zip.addLocalFile(filePath);
      }
    });

    const zipBuffer = zip.toBuffer();
    const fileName = `Aurora_${sanitizePathSegment(String(category || 'Media')).replace(/\s+/g, '_')}_Media.zip`;

    reply.header('Content-Type', 'application/zip');
    reply.header('Content-Disposition', `attachment; filename="${fileName}"`);
    return reply.send(zipBuffer);
  });
}
