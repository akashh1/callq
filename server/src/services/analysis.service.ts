import { getPool } from '../db/pool';
import { openaiService } from './openai.service';
import { AnalysisResult, SpeakerAnalysis, ProgressEvent } from '../types';
import fs from 'fs';
import path from 'path';

const FAILURE_REASON_MAX = 8000;

function serializeAnalysisError(error: unknown): string {
  if (error instanceof Error) {
    const stack = error.stack ? `\n\nStack:\n${error.stack}` : '';
    const text = `${error.message}${stack}`;
    return text.length > FAILURE_REASON_MAX ? text.slice(0, FAILURE_REASON_MAX) + '…' : text;
  }
  if (typeof error === 'string') {
    return error.length > FAILURE_REASON_MAX ? error.slice(0, FAILURE_REASON_MAX) + '…' : error;
  }
  try {
    const j = JSON.stringify(error, null, 2);
    return j.length > FAILURE_REASON_MAX ? j.slice(0, FAILURE_REASON_MAX) + '…' : j;
  } catch {
    const s = String(error);
    return s.length > FAILURE_REASON_MAX ? s.slice(0, FAILURE_REASON_MAX) + '…' : s;
  }
}

/**
 * Progress event emitter for SSE
 */
class ProgressEmitter {
  private listeners: Map<string, ((event: ProgressEvent) => void)[]> = new Map();
  /** Last event per call — replayed when SSE connects after pipeline already progressed */
  private lastEventByCallId: Map<string, ProgressEvent> = new Map();

  /**
   * Subscribe to progress events for a call
   */
  subscribe(callId: string, callback: (event: ProgressEvent) => void): () => void {
    if (!this.listeners.has(callId)) {
      this.listeners.set(callId, []);
    }
    this.listeners.get(callId)!.push(callback);

    const last = this.lastEventByCallId.get(callId);
    if (last) {
      try {
        callback(last);
      } catch (error) {
        console.error('Error in progress replay callback:', error);
      }
    }

    // Return unsubscribe function
    return () => {
      const callbacks = this.listeners.get(callId);
      if (callbacks) {
        const index = callbacks.indexOf(callback);
        if (index > -1) {
          callbacks.splice(index, 1);
        }
      }
    };
  }

  /**
   * Emit a progress event
   */
  emit(callId: string, event: ProgressEvent): void {
    this.lastEventByCallId.set(callId, event);
    const callbacks = this.listeners.get(callId);
    if (callbacks) {
      callbacks.forEach((callback) => {
        try {
          callback(event);
        } catch (error) {
          console.error('Error in progress callback:', error);
        }
      });
    }
  }

  /**
   * Remove all listeners for a call
   */
  clear(callId: string): void {
    this.listeners.delete(callId);
    // Allow late SSE clients to replay for a short window
    setTimeout(() => this.lastEventByCallId.delete(callId), 120_000);
  }
}

export const progressEmitter = new ProgressEmitter();

/**
 * Analysis service - orchestrates the full AI pipeline
 */
class AnalysisService {
  /**
   * Run the complete analysis pipeline for a call
   */
  async analyzeCall(callId: string, filePath: string): Promise<void> {
    const pool = getPool();

    try {
      // STEP 1: Update status to processing
      await pool.query(
        'UPDATE calls SET status = $1, updated_at = NOW() WHERE id = $2',
        ['processing', callId]
      );
      progressEmitter.emit(callId, {
        step: 'transcribing',
        progress: 30,
        message: 'Transcribing audio...',
      });

      // STEP 2: Transcribe audio (verbose = timed segments for transcript UI)
      const { text: transcript, segments: rawSegments } =
        await openaiService.transcribeAudioVerbose(filePath);
      progressEmitter.emit(callId, {
        step: 'analyzing_speakers',
        progress: 55,
        message: 'Analyzing speakers...',
      });

      // STEP 3: Analyze speakers (fallback if chat models are unavailable for this API key)
      let speakerAnalysis: SpeakerAnalysis;
      try {
        speakerAnalysis = await openaiService.analyzeSpeakers(transcript);
      } catch (speakerErr) {
        console.warn(
          `Speaker estimation failed for call ${callId}, using 50/50 split:`,
          speakerErr instanceof Error ? speakerErr.message : speakerErr
        );
        speakerAnalysis = { agent_percentage: 50, customer_percentage: 50 };
      }

      let speakerLabels: Array<'agent' | 'customer'>;
      try {
        speakerLabels = await openaiService.assignSpeakersToSegments(rawSegments);
        while (speakerLabels.length < rawSegments.length) {
          speakerLabels.push('agent');
        }
        speakerLabels = speakerLabels.slice(0, rawSegments.length);
      } catch (labelErr) {
        console.warn(
          `Per-segment speaker labeling failed for call ${callId}, using alternating speakers:`,
          labelErr instanceof Error ? labelErr.message : labelErr
        );
        speakerLabels = rawSegments.map((_, i) => (i % 2 === 0 ? 'agent' : 'customer'));
      }

      const transcriptSegments = openaiService.buildTranscriptSegments(rawSegments, speakerLabels);
      progressEmitter.emit(callId, {
        step: 'analyzing',
        progress: 80,
        message: 'Running AI analysis...',
      });

      // STEP 4: Comprehensive analysis
      const analysisResult: AnalysisResult = await openaiService.analyzeCall(
        transcript,
        transcriptSegments
      );
      progressEmitter.emit(callId, {
        step: 'saving',
        progress: 95,
        message: 'Saving results...',
      });

      // STEP 5: Save to database
      const durationSeconds =
        transcriptSegments.length > 0
          ? Math.max(
              0,
              ...transcriptSegments.map((s) => Math.ceil(s.end))
            )
          : null;

      await pool.query(
        `INSERT INTO call_analysis (
          call_id, transcript, summary, sentiment, overall_score,
          agent_talk_percentage, customer_talk_percentage,
          keywords, action_items, positive_observations, negative_observations,
          agent_scores, questionnaire_coverage, customer_qa_pairs, transcript_segments
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          callId,
          transcript,
          analysisResult.summary,
          analysisResult.sentiment,
          analysisResult.overall_score,
          speakerAnalysis.agent_percentage,
          speakerAnalysis.customer_percentage,
          JSON.stringify(analysisResult.keywords),
          JSON.stringify(analysisResult.action_items),
          JSON.stringify(analysisResult.positive_observations),
          JSON.stringify(analysisResult.negative_observations),
          JSON.stringify(analysisResult.agent_scores),
          JSON.stringify(analysisResult.questionnaire_coverage),
          JSON.stringify(analysisResult.customer_qa_pairs),
          JSON.stringify(transcriptSegments),
        ]
      );

      // Update call status + duration from transcript end times
      await pool.query(
        `UPDATE calls SET status = $1, updated_at = NOW(), duration_seconds = COALESCE($3, duration_seconds), failure_reason = NULL WHERE id = $2`,
        ['completed', callId, durationSeconds]
      );

      progressEmitter.emit(callId, {
        step: 'complete',
        progress: 100,
        message: 'Analysis complete!',
      });

      // Clean up progress listeners after a delay
      setTimeout(() => {
        progressEmitter.clear(callId);
      }, 5000);
    } catch (error) {
      console.error(`Analysis pipeline failed for call ${callId}:`, error);

      const failureDetail = serializeAnalysisError(error);
      const sseLine =
        failureDetail.split(/\r?\n/).find((l) => l.trim().length > 0)?.slice(0, 400) ||
        'Analysis failed';

      await pool.query(
        'UPDATE calls SET status = $1, updated_at = NOW(), failure_reason = $2 WHERE id = $3',
        ['failed', failureDetail, callId]
      );

      progressEmitter.emit(callId, {
        step: 'error',
        progress: 0,
        message: sseLine,
      });

      // Clean up after error
      setTimeout(() => {
        progressEmitter.clear(callId);
      }, 5000);

      throw error;
    }
  }
}

export const analysisService = new AnalysisService();
