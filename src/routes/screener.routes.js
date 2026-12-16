import express from 'express';
import { analyzeStock } from '../controllers/screener.controller.js';
import { getMarketOverview } from '../controllers/marketOverview.controller.js';
import { getScreenerStocks } from '../controllers/stockScreener.controller.js';
import { fetchBatchPrices, fetchStockChart, isIndianMarketActiveIST } from '../services/screenerPrice.service.js';

const router = express.Router();

// GET /api/screener/market-overview?force=1
router.get('/market-overview', getMarketOverview);

// GET /api/screener/stocks?force=1
router.get('/stocks', getScreenerStocks);

// GET /api/screener/prices?symbols=RELIANCE,TCS
router.get('/prices', async (req, res) => {
    const { symbols } = req.query;
    if (!symbols) return res.json({ success: true, data: {} });
    try {
        const symbolArray = symbols.split(',').map(s => s.trim()).filter(Boolean);
        const priceMap = await fetchBatchPrices(symbolArray);
        const maxAge = isIndianMarketActiveIST() ? 45 : 600;
        res.set('Cache-Control', `private, max-age=${maxAge}`);
        res.json({ success: true, data: priceMap });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Failed to fetch prices' });
    }
});

// GET /api/screener/chart/:symbol?range=1D|1W|1M|6M|1Y|5Y|MAX
router.get('/chart/:symbol', async (req, res) => {
    try {
        const { symbol } = req.params;
        const { range = '1Y' } = req.query;
        const chartData = await fetchStockChart(symbol, range);
        if (!chartData) {
            return res.status(404).json({ success: false, message: 'Chart data unavailable for this symbol' });
        }
        const maxAge = chartData.intraday && isIndianMarketActiveIST() ? 45 : 600;
        res.set('Cache-Control', `private, max-age=${maxAge}`);
        res.json({ success: true, data: chartData });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Failed to load chart data' });
    }
});

// GET /api/screener/:symbol?horizon=intraday|swing|long-term
router.get('/:symbol', analyzeStock);

export default router;
