import express from 'express';
import { verifyToken } from '../middleware/auth.middleware.js';
import { getChartState, saveChartState } from '../controllers/chartState.controller.js';

const router = express.Router();

// Every chart drawing and workspace preference belongs strictly to the authenticated user account
router.use(verifyToken);

router.get('/:symbol', getChartState);
router.put('/:symbol', saveChartState);

export default router;
