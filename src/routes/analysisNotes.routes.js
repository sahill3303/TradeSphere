import express from 'express';
import { verifyToken } from '../middleware/auth.middleware.js';
import {
    getNotes,
    createNote,
    updateNote,
    deleteNote,
    bulkCreateNotes
} from '../controllers/analysisNotes.controller.js';

const router = express.Router();

// Enforce strict authentication and tenant isolation
router.use(verifyToken);

router.get('/', getNotes);
router.post('/', createNote);
router.post('/bulk', bulkCreateNotes);
router.put('/:id', updateNote);
router.delete('/:id', deleteNote);

export default router;
