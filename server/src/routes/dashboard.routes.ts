import { Router, Request, Response, NextFunction } from 'express';
import { getPool } from '../db/pool';
import { ApiResponse, DashboardStats } from '../types';

const router = Router();

/**
 * GET /api/v1/dashboard/stats
 * Get aggregate dashboard statistics
 */
router.get('/stats', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const pool = getPool();

    // Get total calls
    const totalCallsResult = await pool.query(
      'SELECT COUNT(*) as count FROM calls WHERE status = $1',
      ['completed']
    );
    const totalCalls = parseInt(totalCallsResult.rows[0].count, 10);

    // Get average score
    const avgScoreResult = await pool.query(
      'SELECT AVG(overall_score) as avg FROM call_analysis WHERE overall_score IS NOT NULL'
    );
    const avgScore = avgScoreResult.rows[0].avg
      ? parseFloat(avgScoreResult.rows[0].avg)
      : 0;

    // Get average duration
    const avgDurationResult = await pool.query(
      'SELECT AVG(duration_seconds) as avg FROM calls WHERE duration_seconds IS NOT NULL AND status = $1',
      ['completed']
    );
    const avgDurationSeconds = avgDurationResult.rows[0].avg
      ? Math.round(parseFloat(avgDurationResult.rows[0].avg))
      : 0;

    // Get sentiment split
    const sentimentResult = await pool.query(
      `SELECT 
        sentiment,
        COUNT(*) as count
      FROM call_analysis
      WHERE sentiment IS NOT NULL
      GROUP BY sentiment`
    );

    const sentimentCounts: Record<string, number> = { positive: 0, neutral: 0, negative: 0 };
    let totalWithSentiment = 0;

    sentimentResult.rows.forEach((row) => {
      const sentiment = row.sentiment;
      const count = parseInt(row.count, 10);
      if (sentimentCounts.hasOwnProperty(sentiment)) {
        sentimentCounts[sentiment] = count;
        totalWithSentiment += count;
      }
    });

    const sentimentSplit = {
      positive: totalWithSentiment > 0 ? Math.round((sentimentCounts.positive / totalWithSentiment) * 100) : 0,
      neutral: totalWithSentiment > 0 ? Math.round((sentimentCounts.neutral / totalWithSentiment) * 100) : 0,
      negative: totalWithSentiment > 0 ? Math.round((sentimentCounts.negative / totalWithSentiment) * 100) : 0,
    };

    const sentimentCountsRaw = {
      positive: sentimentCounts.positive,
      neutral: sentimentCounts.neutral,
      negative: sentimentCounts.negative,
    };

    // Get total action items
    const actionItemsResult = await pool.query(
      'SELECT action_items FROM call_analysis WHERE action_items IS NOT NULL'
    );
    let totalActionItems = 0;
    actionItemsResult.rows.forEach((row) => {
      const items = typeof row.action_items === 'string' 
        ? JSON.parse(row.action_items) 
        : row.action_items;
      if (Array.isArray(items)) {
        totalActionItems += items.length;
      }
    });

    // Get top keywords
    const keywordsResult = await pool.query(
      'SELECT keywords FROM call_analysis WHERE keywords IS NOT NULL'
    );
    const keywordCounts: Record<string, number> = {};
    keywordsResult.rows.forEach((row) => {
      const keywords = typeof row.keywords === 'string' 
        ? JSON.parse(row.keywords) 
        : row.keywords;
      if (Array.isArray(keywords)) {
        keywords.forEach((keyword: string) => {
          const normalized = keyword.toLowerCase().trim();
          keywordCounts[normalized] = (keywordCounts[normalized] || 0) + 1;
        });
      }
    });

    // Sort and get top 8
    const topKeywords = Object.entries(keywordCounts)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 8)
      .map(([keyword]) => keyword);

    const analysesCountResult = await pool.query(
      'SELECT COUNT(*)::int AS c FROM call_analysis WHERE overall_score IS NOT NULL'
    );
    const analysesCount = parseInt(analysesCountResult.rows[0].c, 10) || 0;

    const highLowResult = await pool.query(
      `SELECT 
        COUNT(*) FILTER (WHERE overall_score >= 8)::int AS high_cnt,
        COUNT(*) FILTER (WHERE overall_score < 5)::int AS low_cnt
       FROM call_analysis WHERE overall_score IS NOT NULL`
    );
    const highScoreCalls = parseInt(highLowResult.rows[0]?.high_cnt ?? '0', 10) || 0;
    const lowScoreCalls = parseInt(highLowResult.rows[0]?.low_cnt ?? '0', 10) || 0;

    const statusResult = await pool.query(
      'SELECT status, COUNT(*)::int AS cnt FROM calls GROUP BY status ORDER BY status'
    );
    const statusBreakdown = statusResult.rows.map((r) => ({
      status: String(r.status),
      count: parseInt(r.cnt, 10),
    }));

    const perDayResult = await pool.query(
      `SELECT 
        to_char(date_trunc('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
        COUNT(*)::int AS cnt
       FROM calls
       WHERE created_at >= (NOW() AT TIME ZONE 'UTC' - INTERVAL '14 days')
       GROUP BY 1
       ORDER BY 1 ASC`
    );
    const dayMap = new Map<string, number>();
    perDayResult.rows.forEach((r) => {
      dayMap.set(String(r.day), parseInt(r.cnt, 10));
    });
    const callsPerDay: { date: string; count: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - i);
      const key = d.toISOString().slice(0, 10);
      callsPerDay.push({ date: key, count: dayMap.get(key) ?? 0 });
    }

    const scoreBucketResult = await pool.query(
      `SELECT 
        CASE 
          WHEN overall_score IS NULL THEN 'unknown'
          WHEN overall_score < 4 THEN '0–4'
          WHEN overall_score < 7 THEN '4–7'
          ELSE '7–10'
        END AS bucket,
        COUNT(*)::int AS cnt
       FROM call_analysis
       GROUP BY 1
       ORDER BY 1`
    );
    const scoreDistribution = scoreBucketResult.rows.map((r) => ({
      range: String(r.bucket),
      count: parseInt(r.cnt, 10),
    }));

    const stats: DashboardStats = {
      total_calls: totalCalls,
      avg_score: Math.round(avgScore * 10) / 10,
      avg_duration_seconds: avgDurationSeconds,
      sentiment_split: sentimentSplit,
      sentiment_counts: sentimentCountsRaw,
      total_action_items: totalActionItems,
      top_keywords: topKeywords,
      calls_per_day: callsPerDay,
      status_breakdown: statusBreakdown,
      score_distribution: scoreDistribution,
      high_score_calls: highScoreCalls,
      low_score_calls: lowScoreCalls,
      analyses_count: analysesCount,
    };

    res.json({
      success: true,
      data: stats,
    } as ApiResponse);
  } catch (error) {
    next(error);
  }
});

export default router;
