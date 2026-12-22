import type { Router } from 'express';
import { router as auth } from './auth/auth.routes';
import { router as platform } from './platform/platform.routes';
import { router as files } from './files/files.routes';
import { router as settings } from './settings/settings.routes';
export const modules: [string, Router][] = [['/auth', auth], ['/platform', platform], ['/files', files], ['', settings]];
