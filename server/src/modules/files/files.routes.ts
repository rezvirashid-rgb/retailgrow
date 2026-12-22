import multer from 'multer';
import { badRequest } from '../../shared/errors';
import { defineRoutes, Raw } from '../../shared/http';
import { openFile, saveFile } from './files.service';

export const { router, route } = defineRoutes('/files');
router.post('/', multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }).single('file'));
route({ method: 'post', path: '/', tag: 'Files', summary: 'Upload an image or PDF (multipart field "file", 5 MB)', perm: ['catalog.write', 'complaints.manage', 'expenses.write', 'settings.write', 'purchases.invoice'], status: 201, handler: async ({ db, req }) => {
  const f = (req as any).file as Express.Multer.File | undefined;
  if (!f) throw badRequest('Choose a file');
  return saveFile(db, { name: f.originalname, data: f.buffer, entityType: 'UPLOAD' }); } });
route({ method: 'get', path: '/:token', tag: 'Files', summary: 'Download by signed link', auth: 'public', handler: async ({ raw }) => { const f = await openFile(raw.token); return new Raw((res) => { res.setHeader('Cache-Control', 'private, max-age=86400'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Content-Disposition', `inline; filename="${f.name}"`); res.type(f.mime).send(f.data); }); } });
