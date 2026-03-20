import OpenAI from 'openai';
import fs from 'fs';
import {
  AnalysisResult,
  CustomerAgentQaPair,
  SpeakerAnalysis,
  TranscriptionVerboseResult,
  TranscriptSegment,
} from '../types';

/**
 * OpenAI service for transcription and analysis
 */
class OpenAIService {
  private client: OpenAI;
  private model: string;
  private fallbackModels: string[];

  constructor() {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error('OPENAI_API_KEY environment variable is not set');
    }
    this.client = new OpenAI({ apiKey });
    
    // Default to gpt-4o-mini (widely enabled); override with OPENAI_MODEL=gpt-4o if your org has access
    this.model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
    this.fallbackModels = [
      'gpt-4o',
      'gpt-4o-mini',
      'gpt-4-turbo',
      'gpt-4-turbo-preview',
      'gpt-4',
      'gpt-3.5-turbo',
    ];
  }

  /**
   * Transcribe audio file using Whisper
   */
  async transcribeAudio(filePath: string): Promise<string> {
    try {
      const transcription = await this.client.audio.transcriptions.create({
        file: fs.createReadStream(filePath) as any,
        model: 'whisper-1',
        response_format: 'text',
      });

      return transcription as unknown as string;
    } catch (error) {
      console.error('Whisper transcription error:', error);
      throw new Error(`Transcription failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Transcribe with per-segment timestamps (Whisper verbose_json) for transcript UI + timeline
   */
  async transcribeAudioVerbose(filePath: string): Promise<TranscriptionVerboseResult> {
    try {
      const transcription = await this.client.audio.transcriptions.create({
        file: fs.createReadStream(filePath) as any,
        model: 'whisper-1',
        response_format: 'verbose_json',
      });

      const json = transcription as unknown as {
        text?: string;
        segments?: Array<{ start?: number; end?: number; text?: string }>;
      };
      const text = (json.text ?? '').trim();
      const raw = json.segments ?? [];
      const segments = raw
        .map((s) => ({
          start: typeof s.start === 'number' ? s.start : 0,
          end: typeof s.end === 'number' ? s.end : 0,
          text: (s.text ?? '').trim(),
        }))
        .filter((s) => s.text.length > 0);

      if (segments.length === 0 && text) {
        return { text, segments: [{ start: 0, end: 0, text }] };
      }
      return { text, segments };
    } catch (error) {
      console.error('Whisper verbose transcription error:', error);
      throw new Error(`Transcription failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Label each timed segment as agent vs customer (batched for token limits)
   */
  async assignSpeakersToSegments(
    segments: Array<{ start: number; end: number; text: string }>
  ): Promise<Array<'agent' | 'customer'>> {
    if (segments.length === 0) return [];

    const batchSize = 25;
    const all: Array<'agent' | 'customer'> = [];

    for (let offset = 0; offset < segments.length; offset += batchSize) {
      const batch = segments.slice(offset, offset + batchSize);
      const lines = batch
        .map(
          (s, idx) =>
            `${idx}. [${s.start.toFixed(2)}s – ${s.end.toFixed(2)}s] ${s.text.replace(/\s+/g, ' ').trim()}`
        )
        .join('\n');

      const prompt = `This is a sales phone call transcript split into segments in chronological order.
For each segment, decide who is speaking:
- "agent" = sales representative / company caller
- "customer" = prospect / client / callee

Return ONLY valid JSON with this exact shape (no markdown):
{"speakers":["agent","customer",...]}

The "speakers" array MUST have exactly ${batch.length} entries in the same order as the segments below.

SEGMENTS:
${lines}`;

      const response = await this.tryModelWithFallback(
        (model) =>
          this.client.chat.completions.create({
            model,
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.2,
            response_format: { type: 'json_object' },
          }),
        this.model
      );

      const content = response.choices[0]?.message?.content;
      if (!content) {
        throw new Error('Empty response when labeling speakers');
      }

      const parsed = JSON.parse(content) as { speakers?: string[] };
      const arr = parsed.speakers ?? [];
      for (let j = 0; j < batch.length; j++) {
        const sp = arr[j] === 'customer' ? 'customer' : 'agent';
        all.push(sp);
      }
    }

    return all;
  }

  /**
   * Build final transcript_segments for storage + UI
   */
  buildTranscriptSegments(
    segments: Array<{ start: number; end: number; text: string }>,
    speakers: Array<'agent' | 'customer'>
  ): TranscriptSegment[] {
    return segments.map((s, i) => ({
      start: s.start,
      end: s.end,
      text: s.text,
      speaker: speakers[i] ?? 'agent',
    }));
  }

  /**
   * Try a model with fallback to alternatives
   */
  private async tryModelWithFallback<T>(
    createRequest: (model: string) => Promise<T>,
    modelName: string
  ): Promise<T> {
    const modelsToTry = [...new Set([modelName, ...this.fallbackModels])];
    let lastError: unknown;

    for (const model of modelsToTry) {
      try {
        return await createRequest(model);
      } catch (error: unknown) {
        lastError = error;
        const err = error as { status?: number; code?: string; message?: string };
        if (err.status === 401) {
          throw new Error(
            'OpenAI authentication failed (401). Check OPENAI_API_KEY in your root .env file.'
          );
        }
        const msg = typeof err.message === 'string' ? err.message : '';
        const tryNext =
          err.status === 403 ||
          err.status === 404 ||
          err.code === 'model_not_found' ||
          /does not have access to model/i.test(msg) ||
          /model.*not found/i.test(msg);
        console.warn(
          `Model ${model} failed (${err.status ?? 'no-status'} / ${err.code ?? 'no-code'}): ${msg || String(error)}. ${tryNext ? 'Trying next model...' : ''}`
        );
        if (tryNext) {
          continue;
        }
        throw error;
      }
    }

    const msg =
      lastError instanceof Error
        ? lastError.message
        : 'Unknown error';
    throw new Error(
      `None of the chat models worked (${modelsToTry.join(', ')}). Last error: ${msg}. ` +
        `Enable Chat Completions + billing for your API key: https://platform.openai.com/account/billing`
    );
  }

  /**
   * Analyze speaker talk time percentages
   */
  async analyzeSpeakers(transcript: string): Promise<SpeakerAnalysis> {
    try {
      const prompt = `Analyze this sales call transcript and estimate the percentage of talk time for each speaker. 
Identify which lines belong to the sales agent vs. the customer. 
Return ONLY a JSON object: { agent_percentage: number, customer_percentage: number } 
Both must sum to 100. No markdown, no explanation.

Transcript:
${transcript}`;

      const response = await this.tryModelWithFallback(
        (model) => this.client.chat.completions.create({
          model,
          messages: [
            {
              role: 'user',
              content: prompt,
            },
          ],
          temperature: 0.3,
          response_format: { type: 'json_object' },
        }),
        this.model
      );

      const content = response.choices[0]?.message?.content;
      if (!content) {
        throw new Error('Empty response from OpenAI (speaker estimation)');
      }

      const parsed = JSON.parse(content) as SpeakerAnalysis;

      // DB columns are INTEGER — model may return decimals (e.g. 66.67)
      let agent = Math.round(Number(parsed.agent_percentage) || 0);
      let customer = Math.round(Number(parsed.customer_percentage) || 0);
      if (agent < 0) agent = 0;
      if (customer < 0) customer = 0;
      const sum = agent + customer;
      if (sum === 0) {
        agent = 50;
        customer = 50;
      } else if (sum !== 100) {
        agent = Math.round((agent / sum) * 100);
        customer = 100 - agent;
      }

      const result: SpeakerAnalysis = {
        agent_percentage: agent,
        customer_percentage: customer,
      };

      return result;
    } catch (error) {
      console.error('Speaker analysis error:', error);
      throw new Error(`Speaker analysis failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Clamp questionnaire segment indices to valid range and dedupe.
   */
  private normalizeQuestionnaireCoverage(
    items: AnalysisResult['questionnaire_coverage'],
    segmentCount: number
  ): AnalysisResult['questionnaire_coverage'] {
    if (segmentCount <= 0) {
      return items.map(({ question, asked, evidence_snippet }) => ({
        question,
        asked,
        ...(typeof evidence_snippet === 'string' && evidence_snippet.trim()
          ? { evidence_snippet: evidence_snippet.trim().slice(0, 280) }
          : {}),
      }));
    }
    return items.map((item) => {
      let indices: number[] = [];
      if (Array.isArray(item.segment_indices)) {
        indices = item.segment_indices
          .map((i) => Math.floor(Number(i)))
          .filter((i) => Number.isFinite(i) && i >= 0 && i < segmentCount);
      }
      indices = [...new Set(indices)].sort((a, b) => a - b);
      if (indices.length > 4) {
        indices = indices.slice(0, 4);
      }
      const ev =
        typeof item.evidence_snippet === 'string' ? item.evidence_snippet.trim().slice(0, 280) : '';
      const base = {
        question: item.question,
        asked: item.asked,
        ...(ev ? { evidence_snippet: ev } : {}),
      };
      if (item.asked && indices.length > 0) {
        return { ...base, segment_indices: indices };
      }
      return base;
    });
  }

  private normalizeIndexList(
    val: unknown,
    segmentCount: number,
    maxLen: number
  ): number[] {
    if (!Array.isArray(val)) return [];
    const arr = val
      .map((i) => Math.floor(Number(i)))
      .filter((i) => Number.isFinite(i) && i >= 0 && i < segmentCount);
    return [...new Set(arr)].sort((a, b) => a - b).slice(0, maxLen);
  }

  /**
   * Clamp and dedupe customer ↔ agent Q&A pairs from the model (or empty array).
   */
  private normalizeCustomerQaPairs(
    items: unknown,
    segmentCount: number
  ): CustomerAgentQaPair[] {
    if (!Array.isArray(items)) return [];
    const out: CustomerAgentQaPair[] = [];
    for (const raw of items) {
      if (!raw || typeof raw !== 'object') continue;
      const o = raw as Record<string, unknown>;
      const q =
        typeof o.customer_question === 'string'
          ? o.customer_question.trim().slice(0, 2000)
          : '';
      const a =
        typeof o.agent_reply === 'string' ? o.agent_reply.trim().slice(0, 2000) : '';
      if (!q || !a) continue;
      const pair: CustomerAgentQaPair = { customer_question: q, agent_reply: a };
      if (segmentCount > 0) {
        const qi = this.normalizeIndexList(o.question_segment_indices, segmentCount, 3);
        const ri = this.normalizeIndexList(o.reply_segment_indices, segmentCount, 5);
        if (qi.length) pair.question_segment_indices = qi;
        if (ri.length) pair.reply_segment_indices = ri;
      }
      out.push(pair);
      if (out.length >= 12) break;
    }
    return out;
  }

  /**
   * When the model returns no Q&A rows, derive pairs from speaker-labeled segments (question → next agent turn).
   */
  private fallbackQaPairsFromSegments(segments: TranscriptSegment[]): CustomerAgentQaPair[] {
    const out: CustomerAgentQaPair[] = [];
    const n = segments.length;
    for (let i = 0; i < n - 1; i++) {
      const s = segments[i];
      if (s.speaker !== 'customer') continue;
      const t = s.text.replace(/\s+/g, ' ').trim();
      if (t.length < 4) continue;
      const looksLikeQuestion =
        /\?\s*$/.test(t) ||
        /^(what|when|where|who|why|how|can you|could you|would you|is there|are there|do you|does|are you|will you|have you|did you|can i|could i)\b/i.test(
          t
        );
      if (!looksLikeQuestion) continue;
      let j = i + 1;
      while (j < n && segments[j].speaker !== 'agent') j++;
      if (j >= n) continue;
      const reply = segments[j].text.replace(/\s+/g, ' ').trim();
      if (!reply) continue;
      out.push({
        customer_question: t,
        agent_reply: reply,
        question_segment_indices: [i],
        reply_segment_indices: [j],
      });
      if (out.length >= 12) break;
    }
    return out;
  }

  /**
   * Perform comprehensive call analysis.
   * When timed `segments` are provided, questionnaire items include transcript segment indices for UI linking.
   */
  async analyzeCall(transcript: string, segments?: TranscriptSegment[]): Promise<AnalysisResult> {
    try {
      const hasSegments = Array.isArray(segments) && segments.length > 0;

      const systemPrompt = `You are an expert sales call quality analyst with 20 years of experience. 
Analyze the sales call transcript provided and return a single valid JSON object. 
No markdown formatting. No explanation. JSON only.
${
  hasSegments
    ? `For questionnaire_coverage: each item must use the same fixed "question" strings as in the schema. If asked is true, set segment_indices to 1–4 zero-based indices from the TIMED SEGMENTS list (matching [n] labels) where that discovery topic is discussed; set evidence_snippet to a short verbatim quote. If asked is false, use segment_indices [] and evidence_snippet "".
For customer_qa_pairs: up to 12 items. Each item is a customer question (or clear information request phrased as a question) and the agent's substantive reply. Use question_segment_indices for the [n] index of the customer's line and reply_segment_indices for the agent's reply segment(s). Skip small talk with no real question.`
    : `For customer_qa_pairs: up to 12 items; each has customer_question and agent_reply text from the transcript.`
}`;
      const numberedSegments = hasSegments
        ? segments!
            .map((s, i) => {
              const line = s.text.replace(/\s+/g, ' ').trim();
              return `[${i}] ${s.start.toFixed(1)}s–${s.end.toFixed(1)}s ${s.speaker}: ${line}`;
            })
            .join('\n')
        : '';

      const questionnaireBlock = hasSegments
        ? `"questionnaire_coverage": [
    { "question": "Budget Discussion", "asked": boolean, "segment_indices": [number], "evidence_snippet": "string or empty" },
    { "question": "Timeline Discussion", "asked": boolean, "segment_indices": [number], "evidence_snippet": "string or empty" },
    { "question": "Decision Maker Identification", "asked": boolean, "segment_indices": [number], "evidence_snippet": "string or empty" },
    { "question": "Competitor Comparison", "asked": boolean, "segment_indices": [number], "evidence_snippet": "string or empty" },
    { "question": "Pain Point Discovery", "asked": boolean, "segment_indices": [number], "evidence_snippet": "string or empty" },
    { "question": "Product/Feature Fit", "asked": boolean, "segment_indices": [number], "evidence_snippet": "string or empty" },
    { "question": "Next Steps Confirmation", "asked": boolean, "segment_indices": [number], "evidence_snippet": "string or empty" },
    { "question": "Objection Handling", "asked": boolean, "segment_indices": [number], "evidence_snippet": "string or empty" }
  ]`
        : `"questionnaire_coverage": [
    { "question": "Budget Discussion", "asked": boolean },
    { "question": "Timeline Discussion", "asked": boolean },
    { "question": "Decision Maker Identification", "asked": boolean },
    { "question": "Competitor Comparison", "asked": boolean },
    { "question": "Pain Point Discovery", "asked": boolean },
    { "question": "Product/Feature Fit", "asked": boolean },
    { "question": "Next Steps Confirmation", "asked": boolean },
    { "question": "Objection Handling", "asked": boolean }
  ]`;

      const qaBlock = hasSegments
        ? `"customer_qa_pairs": [
    { "customer_question": "string", "agent_reply": "string", "question_segment_indices": [number], "reply_segment_indices": [number] }
  ]`
        : `"customer_qa_pairs": [
    { "customer_question": "string", "agent_reply": "string" }
  ]`;

      const segmentsSection = hasSegments
        ? `

TIMED SEGMENTS (use segment_indices referring to the [n] index; same order as the full transcript):
${numberedSegments}
`
        : '';

      const userPrompt = `Analyze this sales call transcript and return EXACTLY this JSON structure with no deviations:
{
  "summary": "string (2-3 sentence summary of the call purpose, topics, and outcome)",
  "sentiment": "positive" | "neutral" | "negative",
  "overall_score": number (0.0 to 10.0, one decimal place, based on customer satisfaction + agent quality),
  "agent_scores": {
    "communication_clarity": number (1-10, was agent clear and easy to understand),
    "politeness": number (1-10, was agent respectful and empathetic),
    "business_knowledge": number (1-10, did agent demonstrate product and industry knowledge),
    "problem_handling": number (1-10, did agent handle objections calmly and constructively),
    "listening_ability": number (1-10, did agent give customer space to speak)
  },
  "keywords": ["string"] (top 8 topics discussed, single words or short phrases),
  "action_items": ["string"] (all follow-up commitments or next steps mentioned),
  "positive_observations": ["string"] (3-5 things the agent did well),
  "negative_observations": ["string"] (3-5 areas where the agent could improve),
  ${questionnaireBlock},
  ${qaBlock}
}

Transcript:
${transcript}${segmentsSection}`;

      const response = await this.tryModelWithFallback(
        (model) => this.client.chat.completions.create({
          model,
          messages: [
            {
              role: 'system',
              content: systemPrompt,
            },
            {
              role: 'user',
              content: userPrompt,
            },
          ],
          temperature: 0.3,
          response_format: { type: 'json_object' },
        }),
        this.model
      );

      const content = response.choices[0]?.message?.content;
      if (!content) {
        throw new Error('Empty response from OpenAI model');
      }

      const result = JSON.parse(content) as AnalysisResult;

      // Validate and clamp scores
      if (result.overall_score < 0) result.overall_score = 0;
      if (result.overall_score > 10) result.overall_score = 10;
      result.overall_score = Math.round(result.overall_score * 10) / 10;

      // Validate agent scores
      Object.keys(result.agent_scores).forEach((key) => {
        const score = result.agent_scores[key as keyof typeof result.agent_scores];
        if (score < 1) result.agent_scores[key as keyof typeof result.agent_scores] = 1;
        if (score > 10) result.agent_scores[key as keyof typeof result.agent_scores] = 10;
      });

      if (Array.isArray(result.questionnaire_coverage)) {
        result.questionnaire_coverage = this.normalizeQuestionnaireCoverage(
          result.questionnaire_coverage,
          hasSegments ? segments!.length : 0
        );
      }

      result.customer_qa_pairs = this.normalizeCustomerQaPairs(
        (result as unknown as { customer_qa_pairs?: unknown }).customer_qa_pairs,
        hasSegments ? segments!.length : 0
      );
      if (hasSegments && result.customer_qa_pairs.length === 0) {
        result.customer_qa_pairs = this.fallbackQaPairsFromSegments(segments!);
      }

      return result;
    } catch (error) {
      console.error('Call analysis error:', error);
      throw new Error(`Call analysis failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }
}

export const openaiService = new OpenAIService();
