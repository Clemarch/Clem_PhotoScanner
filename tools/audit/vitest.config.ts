// Audits hors app (jamais lancés par `npm test`) : `npx vitest run --config tools/audit/vitest.config.ts`.
// Ils lisent une sauvegarde de l'app (chemin dans PT_BACKUP) : jamais de photo, mais à ne pas mettre dans le dépôt.
import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { include: ['tools/audit/**/*.audit.ts'], environment: 'node', testTimeout: 6 * 3600_000 } });
