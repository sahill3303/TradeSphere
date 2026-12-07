import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import helmet from 'helmet';
import compression from 'compression';
import { rateLimit } from 'express-rate-limit';

import authRoutes from './routes/auth.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';
import clientRoutes from './routes/clients.routes.js';
import tradeRoutes from './routes/trades.routes.js';
import notesRoutes from './routes/notes.routes.js';
import botRoutes from './routes/bot.routes.js';
import newsRoutes from './routes/news.routes.js';
import screenerRoutes from './routes/screener.routes.js';
import watchlistRoutes from './routes/watchlist.routes.js';
import superadminRoutes from './routes/superadmin.routes.js';
import intelligenceRoutes from './routes/intelligence.routes.js';
import analysisNotesRoutes from './routes/analysisNotes.routes.js';
import paperTradeRoutes from './routes/paperTrade.routes.js';
import chartStateRoutes from './routes/chartState.routes.js';
import { runPipeline, cleanupOldSignals } from './intelligence/pipeline/PipelineOrchestrator.js';
import db from './config/db.js';

const app = express();

// Security and Performance Middlewares
app.use(helmet()); // Sets various security headers
app.use(compression()); // Compresses responses (gzip)
app.use(express.json({ limit: '1mb' }));
app.use(morgan('dev'));

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10000, // Temporarily increased to prevent dev friction
  message: { message: 'Too many requests from this IP, please try again after 15 minutes' }
});
app.use('/api/', limiter);

// CORS configuration - dynamic for local and production
const allowedOrigins = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174',
  'http://localhost:5175',
  'http://127.0.0.1:5175',
  'https://tradesphere.in',
  'https://www.tradesphere.in',
  process.env.CLIENT_URL
].filter(Boolean).map(url => url.replace(/\/$/, '')); // Remove trailing slashes

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (like mobile apps/curl)
    if (!origin) return callback(null, true);

    const normalizedOrigin = origin.replace(/\/$/, '');
    if (
      allowedOrigins.includes(normalizedOrigin) ||
      /\.vercel\.app$/.test(normalizedOrigin)
    ) {
      return callback(null, true);
    } else {
      console.warn(`CORS BLOCKED: ${origin}`);
      return callback(new Error(`CORS Policy: Origin ${origin} not allowed`), false);
    }
  },
  credentials: true
}));

// routes
app.use('/api/auth', authRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/clients', clientRoutes);
app.use('/api/trades', tradeRoutes);
app.use('/api/notes', notesRoutes);
app.use('/api/bot', botRoutes);
app.use('/api/news', newsRoutes);
app.use('/api/screener', screenerRoutes);
app.use('/api/watchlist', watchlistRoutes);
app.use('/api/superadmin', superadminRoutes);
app.use('/api/intelligence', intelligenceRoutes);
app.use('/api/analysis-notes', analysisNotesRoutes);
app.use('/api/paper-trades', paperTradeRoutes);
app.use('/api/chart-state', chartStateRoutes);



// ── Intelligence Pipeline Scheduler ────────────────────────────
// In serverless environments like Vercel, background setInterval and auto-scraping
// keep lambdas alive and rapidly exhaust active CPU limits (4h free limit).
const isServerless = Boolean(
  process.env.VERCEL ||
  process.env.AWS_LAMBDA_FUNCTION_NAME ||
  process.env.DISABLE_BACKGROUND_SCHEDULER === 'true'
);

if (!isServerless) {
  // Runs immediately on boot, then every 30 minutes (only in persistent environments like local, Docker, Render, VPS)
  (async () => {
    try {
      // Purge stale signals (>48h) on startup first
      await cleanupOldSignals();
      console.log('[Scheduler] Running initial intelligence pipeline...');
      await runPipeline();
      // Fetch new signals every 30 min
      setInterval(() => {
        runPipeline().catch(err => console.error('[Scheduler] Pipeline error:', err.message));
      }, 30 * 60 * 1000); // 30 min
      // Cleanup old signals (>48h) every 6 hours
      setInterval(() => {
        cleanupOldSignals().catch(err => console.error('[Cleanup] Error:', err.message));
      }, 6 * 60 * 60 * 1000); // 6 hours
    } catch (err) {
      console.error('[Scheduler] Initial pipeline failed:', err.message);
      // Still schedule future runs
      setInterval(() => {
        runPipeline().catch(e => console.error('[Scheduler] Pipeline error:', e.message));
      }, 30 * 60 * 1000);
      setInterval(() => {
        cleanupOldSignals().catch(e => console.error('[Cleanup] Error:', e.message));
      }, 6 * 60 * 60 * 1000);
    }
  })();
} else {
  console.log('[Scheduler] Serverless/Vercel environment detected. Continuous background timers disabled to preserve CPU limits.');
}

// testing route
app.get('/api/test', async (req, res) => {
  try {
    const [rows] = await db.query('SELECT 1 as connected');
    res.json({
      message: 'API working',
      database: 'Connected',
      db_check: rows[0].connected === 1
    });
  } catch (err) {
    res.status(500).json({
      message: 'API working, but Database FAILED',
      error: err.message
    });
  }
});

// Final Error Handler
app.use((err, req, res, next) => {
  console.error('SERVER ERROR:', err.stack);
  res.status(err.status || 500).json({
    success: false,
    message: err.message || 'Internal Server Error',
    error: process.env.NODE_ENV === 'development' ? err : {}
  });
});

export default app;

// there was a small issue that i have resolved, now it should work, the issue was both the projects i.e. backend and database both were in the different projects, because of which the database was unable to connect due to shared variable not fetching
