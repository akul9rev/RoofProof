import { rateLimit } from 'express-rate-limit';
import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { config } from './config.js';
import { initDb } from './db/init.js';
import usersRoutes from './routes/users.js';
import propertiesRoutes from './routes/properties.js';
import applicationsRoutes from './routes/applications.js';
import healthRoutes from './routes/health.js';
import pdfExtractRoutes from './routes/pdfExtract.js';
import uploadRoutes from './routes/upload.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

app.use(cors({
  origin: (_origin, callback) => callback(null, true),
  credentials: true,
}));

// Per-process limits. Configure Express trust proxy only for verified ingress hops.
function limitRequests(req, res, next) {
  if (req.method === 'OPTIONS' || req.path === '/health') return next();
  const now = Date.now();
  const sensitive = /(?:^|\/)(?:login|register|signup|signin|forgot-password|reset-password)\/?$/i.test(req.path);
  const key = (sensitive ? 'auth:' : 'api:') + (req.ip || req.socket.remoteAddress);
  const store = requestWindows;
  if (now >= sweepAt) {
    for (const [id, entry] of store) if (entry.until <= now) store.delete(id);
    sweepAt = now + 10000;
  }
  let row = store.get(key);
  if (!row || row.until <= now) {
    if (!row && store.size >= 20000) {
      return res.status(429).set('Retry-After', '10').json({ error: 'Please retry later.' });
    }
    row = { used: 0, until: now + 60000 };
    store.set(key, row);
  }
  if (++row.used > (sensitive ? 15 : 240)) {
    return res.status(429).set('Retry-After', String(Math.ceil((row.until - now) / 1000)))
      .json({ error: 'Too many requests. Please retry later.' });
  }
  return next();
}
const requestWindows = new Map();
let sweepAt = 0;
app.disable('x-powered-by');
app.use('/api', limitRequests);

app.use(express.json({ limit: '15mb' }));
app.use(morgan('dev'));

// API Routes
app.use('/api/health', healthRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/properties', propertiesRoutes);
app.use('/api/applications', applicationsRoutes);
app.use('/api/pdf', pdfExtractRoutes);
app.use('/api/form16', pdfExtractRoutes);
app.use('/api/upload', uploadRoutes);

// Monolithic Static Frontend Serving (When built for production deployment)
const frontendDistPath = path.resolve(__dirname, '../../../apps/frontend/dist');
const altFrontendDistPath = path.resolve(__dirname, '../../frontend/dist');

const activeDistPath = fs.existsSync(frontendDistPath)
  ? frontendDistPath
  : fs.existsSync(altFrontendDistPath)
  ? altFrontendDistPath
  : null;

if (activeDistPath) {
  console.log(`[RoofProof Monolith] Serving production React frontend from: ${activeDistPath}`);
  app.use(express.static(activeDistPath));

  // SPA Fallback for client-side routing (/tenant, /landlord, /privacy, etc.)
  app.get('*', rateLimit({ windowMs: 60_000, limit: 240, legacyHeaders: false }), (req, res, next) => {
    if (req.path.startsWith('/api')) {
      return next();
    }
    res.sendFile(path.join(activeDistPath, 'index.html'));
  });
}

// Global Error Handler
app.use((err, _req, res, _next) => {
  console.error('[Unhandled Express Error]', err);
  res.status(500).json({ success: false, error: err.message || 'Internal server error' });
});

const PORT = Number(process.env.PORT || config.port || 3001);

app.listen(PORT, '0.0.0.0', async () => {
  console.log(`[RoofProof Backend] Server running on 0.0.0.0:${PORT}`);
  console.log(`[RoofProof Backend] Midnight Preview Contract: ${config.midnight.contractAddress}`);

  // Automatically initialize tables & auto-seed if fresh database
  try {
    await initDb();
  } catch (err) {
    console.warn('[RoofProof DB] Auto-init skipped / connection pending:', err.message);
  }
});

export default app;
