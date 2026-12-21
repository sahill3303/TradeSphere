import express from 'express';
import { verifyToken } from '../middleware/auth.middleware.js';
import {
  getFeedHandler,
  getItemHandler,
  getPipelineStatusHandler,
  triggerPipelineHandler,
  searchIntelligence,
} from '../controllers/intelligence.controller.js';

const router = express.Router();

// ── Feed endpoints ────────────────────────────────────────────
// GET /api/intelligence/feed?page=1&limit=20&category=Macro&direction=Bullish&horizon=Swing&min_score=55
router.get('/feed', getFeedHandler);

// GET /api/intelligence/search
router.get('/search', searchIntelligence);

// GET /api/intelligence/feed/:id
router.get('/feed/:id', getItemHandler);

// ── Pipeline management ───────────────────────────────────────
// GET /api/intelligence/pipeline/status
router.get('/pipeline/status', getPipelineStatusHandler);

// POST /api/intelligence/pipeline/run  (authenticated trigger)
router.post('/pipeline/run', verifyToken, triggerPipelineHandler);

export default router;
