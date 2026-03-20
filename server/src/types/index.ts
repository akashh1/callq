/**
 * Database entity types
 */
export interface Call {
  id: string;
  file_name: string;
  file_path: string;
  duration_seconds: number | null;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  /** Populated when status is failed: pipeline / API error detail. */
  failure_reason: string | null;
  reviewer_notes: string | null;
  reviewed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface CallAnalysis {
  id: string;
  call_id: string;
  transcript: string | null;
  summary: string | null;
  sentiment: 'positive' | 'neutral' | 'negative' | null;
  overall_score: number | null;
  agent_talk_percentage: number | null;
  customer_talk_percentage: number | null;
  keywords: string[] | null;
  action_items: string[] | null;
  positive_observations: string[] | null;
  negative_observations: string[] | null;
  agent_scores: AgentScores | null;
  questionnaire_coverage: QuestionnaireItem[] | null;
  customer_qa_pairs: CustomerAgentQaPair[] | null;
  created_at: Date;
  updated_at: Date;
}

/**
 * Analysis result types
 */
export interface AgentScores {
  communication_clarity: number;
  politeness: number;
  business_knowledge: number;
  problem_handling: number;
  listening_ability: number;
}

export interface QuestionnaireItem {
  question: string;
  asked: boolean;
  /** 0-based indices into timed transcript segments where this topic appears (when asked is true). */
  segment_indices?: number[];
  /** Short quote from the call supporting the assessment (optional). */
  evidence_snippet?: string;
}

/** Customer question + agent reply extracted from the transcript (optional segment links for UI). */
export interface CustomerAgentQaPair {
  customer_question: string;
  agent_reply: string;
  question_segment_indices?: number[];
  reply_segment_indices?: number[];
}

export interface AnalysisResult {
  summary: string;
  sentiment: 'positive' | 'neutral' | 'negative';
  overall_score: number;
  agent_scores: AgentScores;
  keywords: string[];
  action_items: string[];
  positive_observations: string[];
  negative_observations: string[];
  questionnaire_coverage: QuestionnaireItem[];
  customer_qa_pairs: CustomerAgentQaPair[];
}

export interface SpeakerAnalysis {
  agent_percentage: number;
  customer_percentage: number;
}

/** Whisper segment + speaker label for UI timeline */
export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
  speaker: 'agent' | 'customer';
}

export interface TranscriptionVerboseResult {
  text: string;
  segments: Array<{ start: number; end: number; text: string }>;
}

/**
 * API response types
 */
export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

export interface CallListItem {
  id: string;
  file_name: string;
  duration_seconds: number | null;
  status: string;
  sentiment: string | null;
  overall_score: number | null;
  created_at: Date;
  /** Set when a reviewer marks the call as reviewed (PATCH). */
  reviewed_at: string | null;
  /** When status is failed, last error message from the analysis pipeline. */
  failure_reason: string | null;
}

/** Paginated list returned by GET /calls */
export interface CallsListPage {
  items: CallListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface DashboardStats {
  total_calls: number;
  avg_score: number;
  avg_duration_seconds: number;
  sentiment_split: {
    positive: number;
    neutral: number;
    negative: number;
  };
  /** Raw call counts by sentiment (for charts). */
  sentiment_counts: {
    positive: number;
    neutral: number;
    negative: number;
  };
  total_action_items: number;
  top_keywords: string[];
  /** Calls created per calendar day (last 14 days, zero-filled). */
  calls_per_day: { date: string; count: number }[];
  /** Row counts by pipeline status. */
  status_breakdown: { status: string; count: number }[];
  /** Quality score histogram (completed analyses). */
  score_distribution: { range: string; count: number }[];
  /** Count of analyses with score >= 8. */
  high_score_calls: number;
  /** Count of analyses with score < 5. */
  low_score_calls: number;
  /** Total completed analyses used for averages. */
  analyses_count: number;
}

export interface ProgressEvent {
  step: string;
  progress: number;
  message: string;
}
