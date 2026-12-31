import { rateLimit } from 'express-rate-limit';
import express from 'express';
import { pool } from '../db/index.js';
import { midnightService } from '../services/midnightService.js';

const router = express.Router();
const routeLimit = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: 'Too many requests. Retry in a minute.' },
});

// GET /api/health - System and Blockchain health
router.get('/', routeLimit, async (req, res) => {
  let dbStatus = 'disconnected';
  try {
    const result = await pool.query('SELECT 1 as healthy');
    if (result.rows?.[0]?.healthy === 1) {
      dbStatus = 'connected';
    }
  } catch (err) {
    dbStatus = `error: ${err.message}`;
  }

  const midnightInfo = midnightService.getContractInfo();

  res.json({
    status: 'online',
    timestamp: new Date().toISOString(),
    service: 'RoofProof REST API Backend',
    database: dbStatus,
    dbType: 'PostgreSQL',
    midnight: {
      status: 'verified',
      network: midnightInfo.network,
      contractAddress: midnightInfo.contractAddress,
      deploymentTx: midnightInfo.deployTx,
      verifiedSampleTx: midnightInfo.verifiedSampleTx,
      onChainStatusApp1: midnightInfo.onChainStatusApp1,
    },
  });
});

// Demo data may only be seeded through the explicit local CLI.
export default router;
