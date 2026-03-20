import { Router, Request, Response, NextFunction } from 'express';
import { getPool } from '../db/pool';
import { upload, handleUploadError } from '../middleware/upload.middleware';
import { analysisService, progressEmitter } from '../services/analysis.service';
import { ApiResponse, CallListItem, CallsListPage, ProgressEvent } from '../types';
import fs from 'fs';
import path from 'path';

const router = Router();

const SORT_COLUMNS: Record<string, string> = {
  created_at: 'c.created_at',
  score: 'ca.overall_score',
  duration: 'c.duration_seconds',
  file_name: 'c.file_name',
  status: 'c.status',
};

function buildCallListWhere(query: Request['query']): { clause: string; params: unknown[] } {
  const conditions: string[] = [];
  const params: unknown[] = [];
  let i = 1;

  const search = typeof query.search === 'string' ? query.search.trim() : '';
  if (search) {
    conditions.push(`c.file_name ILIKE $${i}`);
    params.push(`%${search}%`);
    i++;
  }

  const statusRaw = typeof query.status === 'string' ? query.status : '';
  const statusParts = statusRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (statusParts.length) {
    conditions.push(`c.status = ANY($${i}::text[])`);
    params.push(statusParts);
    i++;
  }

  const sentiment = typeof query.sentiment === 'string' ? query.sentiment.trim() : '';
  if (sentiment) {
    conditions.push(`ca.sentiment = $${i}`);
    params.push(sentiment);
    i++;
  }

  const minScoreRaw = query.minScore;
  if (minScoreRaw !== undefined && minScoreRaw !== '') {
    const v = parseFloat(String(minScoreRaw));
    if (!Number.isNaN(v)) {
      conditions.push(`ca.overall_score >= $${i}`);
      params.push(v);
      i++;
    }
  }
  const maxScoreRaw = query.maxScore;
  if (maxScoreRaw !== undefined && maxScoreRaw !== '') {
    const v = parseFloat(String(maxScoreRaw));
    if (!Number.isNaN(v)) {
      conditions.push(`ca.overall_score <= $${i}`);
      params.push(v);
      i++;
    }
  }

  const needsReview = query.needsReview === 'true' || query.needsReview === '1';
  if (needsReview) {
    conditions.push(`c.status = 'completed'`);
    conditions.push(`ca.overall_score IS NOT NULL`);
    conditions.push(`ca.overall_score < 5`);
  }

  const negSent = query.negativeSentiment === 'true' || query.negativeSentiment === '1';
  if (negSent) {
    conditions.push(`ca.sentiment = 'negative'`);
  }

  const dateFrom = typeof query.dateFrom === 'string' ? query.dateFrom.trim() : '';
  if (dateFrom) {
    conditions.push(`c.created_at >= $${i}::timestamptz`);
    params.push(dateFrom);
    i++;
  }
  const dateTo = typeof query.dateTo === 'string' ? query.dateTo.trim() : '';
  if (dateTo) {
    conditions.push(`c.created_at <= $${i}::timestamptz`);
    params.push(dateTo);
    i++;
  }

  if (query.reviewed === 'true') {
    conditions.push(`c.reviewed_at IS NOT NULL`);
  } else if (query.reviewed === 'false') {
    conditions.push(`c.reviewed_at IS NULL`);
  }

  const clause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  return { clause, params };
}

/**
 * POST /api/v1/calls/upload
 * Upload audio file and trigger analysis pipeline
 */
router.post(
  '/upload',
  upload.single('audio'),
  handleUploadError,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) {
        res.status(400).json({
          success: false,
          error: 'No audio file provided',
        } as ApiResponse);
        return;
      }

      const pool = getPool();
      const filePath = req.file.path;
      const fileName = req.file.originalname;

      // Insert call record
      const result = await pool.query(
        `INSERT INTO calls (file_name, file_path, status)
         VALUES ($1, $2, $3)
         RETURNING id`,
        [fileName, filePath, 'pending']
      );

      const callId = result.rows[0].id;

      // Trigger analysis pipeline asynchronously (don't await)
      analysisService.analyzeCall(callId, filePath).catch((error) => {
        console.error(`Background analysis failed for call ${callId}:`, error);
      });

      res.json({
        success: true,
        data: { callId },
      } as ApiResponse);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/calls
 * Paginated list with optional filters: search, status, sentiment, minScore, maxScore,
 * needsReview, negativeSentiment, dateFrom, dateTo, reviewed, sort, order, page, pageSize
 */
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const pool = getPool();
    const { clause, params: whereParams } = buildCallListWhere(req.query);

    const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(String(req.query.pageSize ?? '25'), 10) || 25));
    const offset = (page - 1) * pageSize;

    const sortKey = typeof req.query.sort === 'string' ? req.query.sort : 'created_at';
    const sortCol = SORT_COLUMNS[sortKey] ?? SORT_COLUMNS.created_at;
    const orderDir = String(req.query.order).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS cnt
       FROM calls c
       LEFT JOIN call_analysis ca ON c.id = ca.call_id
       ${clause}`,
      whereParams
    );
    const total = countResult.rows[0]?.cnt ?? 0;

    const listParams = [...whereParams, pageSize, offset];
    const limitIdx = whereParams.length + 1;
    const offsetIdx = whereParams.length + 2;

    const result = await pool.query(
      `SELECT 
        c.id,
        c.file_name,
        c.duration_seconds,
        c.status,
        c.created_at,
        c.reviewed_at,
        c.failure_reason,
        ca.sentiment,
        ca.overall_score
      FROM calls c
      LEFT JOIN call_analysis ca ON c.id = ca.call_id
      ${clause}
      ORDER BY ${sortCol} ${orderDir} NULLS LAST
      LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      listParams
    );

    const items: CallListItem[] = result.rows.map((row) => ({
      id: row.id,
      file_name: row.file_name,
      duration_seconds: row.duration_seconds,
      status: row.status,
      sentiment: row.sentiment,
      overall_score: row.overall_score != null ? parseFloat(String(row.overall_score)) : null,
      created_at: row.created_at,
      reviewed_at: row.reviewed_at ?? null,
      failure_reason: row.failure_reason ?? null,
    }));

    const data: CallsListPage = { items, total, page, pageSize };

    res.json({
      success: true,
      data,
    } as ApiResponse);
  } catch (error) {
    next(error);
  }
});

/**
 * PATCH /api/v1/calls/:id
 * Reviewer fields: reviewer_notes (string), reviewed (boolean → sets/clears reviewed_at)
 */
router.patch('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const pool = getPool();
    const { id } = req.params;
    const body = req.body as { reviewer_notes?: string; reviewed?: boolean };

    const exists = await pool.query('SELECT id FROM calls WHERE id = $1', [id]);
    if (exists.rows.length === 0) {
      res.status(404).json({
        success: false,
        error: 'Call not found',
      } as ApiResponse);
      return;
    }

    const sets: string[] = [];
    const values: unknown[] = [];
    let i = 1;

    if ('reviewer_notes' in body && typeof body.reviewer_notes === 'string') {
      sets.push(`reviewer_notes = $${i++}`);
      values.push(body.reviewer_notes);
    }
    if ('reviewed' in body && typeof body.reviewed === 'boolean') {
      if (body.reviewed) {
        sets.push(`reviewed_at = NOW()`);
      } else {
        sets.push(`reviewed_at = NULL`);
      }
    }

    if (!sets.length) {
      res.status(400).json({
        success: false,
        error: 'Provide reviewer_notes and/or reviewed',
      } as ApiResponse);
      return;
    }

    sets.push(`updated_at = NOW()`);
    values.push(id);
    await pool.query(`UPDATE calls SET ${sets.join(', ')} WHERE id = $${i}`, values);

    const fresh = await pool.query(
      `SELECT 
        c.id,
        c.file_name,
        c.file_path,
        c.duration_seconds,
        c.status,
        c.failure_reason,
        c.created_at,
        c.updated_at,
        c.reviewer_notes,
        c.reviewed_at,
        ca.transcript,
        ca.summary,
        ca.sentiment,
        ca.overall_score,
        ca.agent_talk_percentage,
        ca.customer_talk_percentage,
        ca.keywords,
        ca.action_items,
        ca.positive_observations,
        ca.negative_observations,
        ca.agent_scores,
        ca.questionnaire_coverage,
        ca.customer_qa_pairs,
        ca.transcript_segments
      FROM calls c
      LEFT JOIN call_analysis ca ON c.id = ca.call_id
      WHERE c.id = $1`,
      [id]
    );

    const row = fresh.rows[0];
    const parseJsonb = <T>(val: unknown): T | null => {
      if (val == null) return null;
      if (typeof val === 'string') return JSON.parse(val) as T;
      return val as T;
    };

    const call = {
      id: row.id,
      file_name: row.file_name,
      file_path: row.file_path,
      duration_seconds: row.duration_seconds,
      status: row.status,
      failure_reason: row.failure_reason ?? null,
      created_at: row.created_at,
      updated_at: row.updated_at,
      reviewer_notes: row.reviewer_notes ?? null,
      reviewed_at: row.reviewed_at ?? null,
      transcript: row.transcript,
      summary: row.summary,
      sentiment: row.sentiment,
      overall_score: row.overall_score != null ? parseFloat(String(row.overall_score)) : null,
      agent_talk_percentage: row.agent_talk_percentage,
      customer_talk_percentage: row.customer_talk_percentage,
      keywords: parseJsonb<string[]>(row.keywords),
      action_items: parseJsonb<string[]>(row.action_items),
      positive_observations: parseJsonb<string[]>(row.positive_observations),
      negative_observations: parseJsonb<string[]>(row.negative_observations),
      agent_scores: parseJsonb<Record<string, number>>(row.agent_scores),
      questionnaire_coverage: parseJsonb<
        Array<{
          question: string;
          asked: boolean;
          segment_indices?: number[];
          evidence_snippet?: string;
        }>
      >(row.questionnaire_coverage),
      customer_qa_pairs: parseJsonb<
        Array<{
          customer_question: string;
          agent_reply: string;
          question_segment_indices?: number[];
          reply_segment_indices?: number[];
        }>
      >(row.customer_qa_pairs),
      transcript_segments: parseJsonb<
        Array<{ start: number; end: number; text: string; speaker: 'agent' | 'customer' }>
      >(row.transcript_segments),
    };

    res.json({
      success: true,
      data: call,
    } as ApiResponse);
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/v1/calls/:id/retry
 * Re-run analysis for a failed call (audio file must still exist on disk).
 */
router.post('/:id/retry', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const pool = getPool();
    const { id } = req.params;

    const rowResult = await pool.query(
      `SELECT id, file_name, file_path, status FROM calls WHERE id = $1`,
      [id]
    );
    if (rowResult.rows.length === 0) {
      res.status(404).json({
        success: false,
        error: 'Call not found',
      } as ApiResponse);
      return;
    }

    const row = rowResult.rows[0] as { id: string; file_name: string; file_path: string; status: string };
    if (row.status !== 'failed') {
      res.status(400).json({
        success: false,
        error: 'Only failed calls can be retried',
      } as ApiResponse);
      return;
    }

    const absPath = path.isAbsolute(row.file_path)
      ? row.file_path
      : path.resolve(process.cwd(), row.file_path);
    if (!fs.existsSync(absPath)) {
      res.status(410).json({
        success: false,
        error: 'Original audio file is no longer available on the server',
      } as ApiResponse);
      return;
    }

    await pool.query('DELETE FROM call_analysis WHERE call_id = $1', [id]);
    await pool.query(
      `UPDATE calls SET failure_reason = NULL, updated_at = NOW() WHERE id = $1`,
      [id]
    );

    analysisService.analyzeCall(id, absPath).catch((error) => {
      console.error(`Retry analysis failed for call ${id}:`, error);
    });

    res.json({
      success: true,
      data: { callId: id },
    } as ApiResponse);
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/v1/calls/:id/progress (SSE)
 * Registered before /:id so "progress" is not captured as an id.
 */
router.get('/:id/progress', (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id } = req.params;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');

    let closed = false;
    const safeWrite = (event: ProgressEvent) => {
      if (closed) return;
      try {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      } catch (e) {
        console.error('SSE write failed:', e);
      }
    };

    let statusInterval: ReturnType<typeof setInterval> | undefined;
    let unsubscribe: () => void = () => {};

    const finish = () => {
      if (closed) return;
      closed = true;
      if (statusInterval) clearInterval(statusInterval);
      unsubscribe();
      try {
        res.end();
      } catch {
        /* ignore */
      }
    };

    safeWrite({ step: 'connected', progress: 0, message: 'Connected' });

    unsubscribe = progressEmitter.subscribe(id, (event: ProgressEvent) => {
      safeWrite(event);
      if (event.step === 'complete' || event.step === 'error') {
        finish();
      }
    });

    const checkStatus = async () => {
      try {
        const pool = getPool();
        const result = await pool.query(
          'SELECT status, failure_reason FROM calls WHERE id = $1',
          [id]
        );
        if (result.rows.length === 0) return;
        const row = result.rows[0] as { status: string; failure_reason: string | null };
        if (row.status === 'completed') {
          safeWrite({ step: 'complete', progress: 100, message: 'Analysis complete!' });
          finish();
        } else if (row.status === 'failed') {
          const detail = row.failure_reason?.trim();
          const line =
            detail?.split(/\r?\n/).find((l: string) => l.trim().length > 0)?.slice(0, 500) ||
            'Analysis failed';
          safeWrite({ step: 'error', progress: 0, message: line });
          finish();
        }
      } catch (error) {
        console.error('Error checking status:', error);
      }
    };

    void checkStatus();
    statusInterval = setInterval(checkStatus, 2000);

    req.on('close', () => {
      if (statusInterval) clearInterval(statusInterval);
      unsubscribe();
      if (!closed) {
        closed = true;
        try {
          res.end();
        } catch {
          /* ignore */
        }
      }
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/v1/calls/:id
 * Get full call details with analysis
 */
router.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const pool = getPool();
    const { id } = req.params;

    const result = await pool.query(
      `SELECT 
        c.id,
        c.file_name,
        c.file_path,
        c.duration_seconds,
        c.status,
        c.failure_reason,
        c.created_at,
        c.updated_at,
        c.reviewer_notes,
        c.reviewed_at,
        ca.transcript,
        ca.summary,
        ca.sentiment,
        ca.overall_score,
        ca.agent_talk_percentage,
        ca.customer_talk_percentage,
        ca.keywords,
        ca.action_items,
        ca.positive_observations,
        ca.negative_observations,
        ca.agent_scores,
        ca.questionnaire_coverage,
        ca.customer_qa_pairs,
        ca.transcript_segments
      FROM calls c
      LEFT JOIN call_analysis ca ON c.id = ca.call_id
      WHERE c.id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      res.status(404).json({
        success: false,
        error: 'Call not found',
      } as ApiResponse);
      return;
    }

    const row = result.rows[0];

    const parseJsonb = <T>(val: unknown): T | null => {
      if (val == null) return null;
      if (typeof val === 'string') return JSON.parse(val) as T;
      return val as T;
    };

    const call = {
      id: row.id,
      file_name: row.file_name,
      file_path: row.file_path,
      duration_seconds: row.duration_seconds,
      status: row.status,
      failure_reason: row.failure_reason ?? null,
      created_at: row.created_at,
      updated_at: row.updated_at,
      reviewer_notes: row.reviewer_notes ?? null,
      reviewed_at: row.reviewed_at ?? null,
      transcript: row.transcript,
      summary: row.summary,
      sentiment: row.sentiment,
      overall_score: row.overall_score != null ? parseFloat(String(row.overall_score)) : null,
      agent_talk_percentage: row.agent_talk_percentage,
      customer_talk_percentage: row.customer_talk_percentage,
      keywords: parseJsonb<string[]>(row.keywords),
      action_items: parseJsonb<string[]>(row.action_items),
      positive_observations: parseJsonb<string[]>(row.positive_observations),
      negative_observations: parseJsonb<string[]>(row.negative_observations),
      agent_scores: parseJsonb<Record<string, number>>(row.agent_scores),
      questionnaire_coverage: parseJsonb<
        Array<{
          question: string;
          asked: boolean;
          segment_indices?: number[];
          evidence_snippet?: string;
        }>
      >(row.questionnaire_coverage),
      customer_qa_pairs: parseJsonb<
        Array<{
          customer_question: string;
          agent_reply: string;
          question_segment_indices?: number[];
          reply_segment_indices?: number[];
        }>
      >(row.customer_qa_pairs),
      transcript_segments: parseJsonb<
        Array<{ start: number; end: number; text: string; speaker: 'agent' | 'customer' }>
      >(row.transcript_segments),
    };

    res.json({
      success: true,
      data: call,
    } as ApiResponse);
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /api/v1/calls/:id
 * Delete call and associated analysis
 */
router.delete('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const pool = getPool();
    const { id } = req.params;

    // Get file path before deletion
    const callResult = await pool.query('SELECT file_path FROM calls WHERE id = $1', [id]);

    if (callResult.rows.length === 0) {
      res.status(404).json({
        success: false,
        error: 'Call not found',
      } as ApiResponse);
      return;
    }

    const filePath = callResult.rows[0].file_path;

    // Delete from database (cascade will delete analysis)
    await pool.query('DELETE FROM calls WHERE id = $1', [id]);

    // Delete file from disk
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    res.json({
      success: true,
      message: 'Call deleted',
    } as ApiResponse);
  } catch (error) {
    next(error);
  }
});

export default router;
