import { Injectable } from '@angular/core';
import { HttpClient, HttpEvent, HttpParams } from '@angular/common/http';
import { Observable, timer } from 'rxjs';
import { filter, switchMap, take } from 'rxjs/operators';
import { environment } from '../../../environments/environment';

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
  speaker: 'agent' | 'customer';
}

export interface CallListItem {
  id: string;
  file_name: string;
  duration_seconds: number | null;
  status: string;
  sentiment: 'positive' | 'neutral' | 'negative' | null;
  overall_score: number | null;
  created_at: string;
  reviewed_at: string | null;
  /** Server-stored pipeline error when status is failed. */
  failure_reason?: string | null;
}

export interface CallsListPage {
  items: CallListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CallListQueryParams {
  search?: string;
  status?: string;
  sentiment?: string;
  minScore?: number;
  maxScore?: number;
  needsReview?: boolean;
  negativeSentiment?: boolean;
  dateFrom?: string;
  dateTo?: string;
  reviewed?: 'true' | 'false';
  sort?: 'created_at' | 'score' | 'duration' | 'file_name' | 'status';
  order?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface CustomerAgentQaPair {
  customer_question: string;
  agent_reply: string;
  question_segment_indices?: number[];
  reply_segment_indices?: number[];
}

export interface CallDetail {
  id: string;
  file_name: string;
  file_path: string;
  duration_seconds: number | null;
  status: string;
  failure_reason?: string | null;
  created_at: string;
  updated_at: string;
  reviewer_notes: string | null;
  reviewed_at: string | null;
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
  agent_scores: {
    communication_clarity: number;
    politeness: number;
    business_knowledge: number;
    problem_handling: number;
    listening_ability: number;
  } | null;
  questionnaire_coverage: Array<{
    question: string;
    asked: boolean;
    /** 0-based indices into transcript_segments (new analyses). */
    segment_indices?: number[];
    evidence_snippet?: string;
  }> | null;
  /** Customer questions and agent replies (from AI + transcript). */
  customer_qa_pairs: CustomerAgentQaPair[] | null;
  transcript_segments: TranscriptSegment[] | null;
}

@Injectable({
  providedIn: 'root',
})
export class CallsService {
  private apiUrl = environment.apiUrl;

  constructor(private http: HttpClient) {}

  /**
   * Upload audio file with upload progress events (bytes sent → browser)
   */
  uploadCallWithProgress(
    file: File
  ): Observable<HttpEvent<ApiResponse<{ callId: string }>>> {
    const formData = new FormData();
    formData.append('audio', file);
    return this.http.post<ApiResponse<{ callId: string }>>(
      `${this.apiUrl}/calls/upload`,
      formData,
      {
        reportProgress: true,
        observe: 'events',
      }
    );
  }

  /**
   * Upload audio file (simple; no upload progress)
   */
  uploadCall(file: File): Observable<ApiResponse<{ callId: string }>> {
    const formData = new FormData();
    formData.append('audio', file);
    return this.http.post<ApiResponse<{ callId: string }>>(
      `${this.apiUrl}/calls/upload`,
      formData
    );
  }

  /**
   * Paginated call list with optional filters (server-side).
   */
  getCalls(params?: CallListQueryParams): Observable<ApiResponse<CallsListPage>> {
    let httpParams = new HttpParams();
    if (params) {
      if (params.search?.trim()) httpParams = httpParams.set('search', params.search.trim());
      if (params.status) httpParams = httpParams.set('status', params.status);
      if (params.sentiment) httpParams = httpParams.set('sentiment', params.sentiment);
      if (params.minScore != null) httpParams = httpParams.set('minScore', String(params.minScore));
      if (params.maxScore != null) httpParams = httpParams.set('maxScore', String(params.maxScore));
      if (params.needsReview) httpParams = httpParams.set('needsReview', 'true');
      if (params.negativeSentiment) httpParams = httpParams.set('negativeSentiment', 'true');
      if (params.dateFrom) httpParams = httpParams.set('dateFrom', params.dateFrom);
      if (params.dateTo) httpParams = httpParams.set('dateTo', params.dateTo);
      if (params.reviewed) httpParams = httpParams.set('reviewed', params.reviewed);
      if (params.sort) httpParams = httpParams.set('sort', params.sort);
      if (params.order) httpParams = httpParams.set('order', params.order);
      if (params.page != null) httpParams = httpParams.set('page', String(params.page));
      if (params.pageSize != null) httpParams = httpParams.set('pageSize', String(params.pageSize));
    }
    return this.http.get<ApiResponse<CallsListPage>>(`${this.apiUrl}/calls`, {
      params: httpParams.keys().length ? httpParams : undefined,
    });
  }

  /**
   * Update reviewer-only fields (notes + reviewed flag).
   */
  patchCallReview(
    id: string,
    body: { reviewer_notes?: string; reviewed?: boolean }
  ): Observable<ApiResponse<CallDetail>> {
    return this.http.patch<ApiResponse<CallDetail>>(`${this.apiUrl}/calls/${id}`, body);
  }

  /**
   * Get call by ID
   */
  getCallById(id: string): Observable<ApiResponse<CallDetail>> {
    return this.http.get<ApiResponse<CallDetail>>(`${this.apiUrl}/calls/${id}`);
  }

  /**
   * Poll until call reaches a terminal status (completed / failed).
   * Reliable fallback when SSE misses events or disconnects.
   */
  pollCallUntilTerminal(callId: string): Observable<ApiResponse<CallDetail>> {
    return timer(0, 1500).pipe(
      switchMap(() => this.getCallById(callId)),
      filter(
        (res) =>
          !!res.success &&
          !!res.data &&
          (res.data.status === 'completed' || res.data.status === 'failed')
      ),
      take(1)
    );
  }

  /**
   * Re-run AI analysis for a failed call (requires audio still on server).
   */
  retryCallAnalysis(id: string): Observable<ApiResponse<{ callId: string }>> {
    return this.http.post<ApiResponse<{ callId: string }>>(
      `${this.apiUrl}/calls/${id}/retry`,
      {}
    );
  }

  /**
   * Delete call
   */
  deleteCall(id: string): Observable<ApiResponse> {
    return this.http.delete<ApiResponse>(`${this.apiUrl}/calls/${id}`);
  }

  /**
   * Get progress events via SSE (may miss events if connection is late; use poll alongside)
   */
  getProgress(callId: string): Observable<MessageEvent> {
    return new Observable((observer) => {
      const token = localStorage.getItem('calliq_token');
      const base = `${this.apiUrl}/calls/${callId}/progress`;
      const url = token
        ? `${base}?token=${encodeURIComponent(token)}`
        : base;
      const eventSource = new EventSource(url);

      eventSource.onmessage = (event: MessageEvent) => {
        observer.next(event);
        try {
          const data = JSON.parse(event.data as string) as { step?: string };
          if (data.step === 'complete' || data.step === 'error') {
            eventSource.close();
            observer.complete();
          }
        } catch {
          /* ignore */
        }
      };

      eventSource.onerror = () => {
        // Do not complete with error — browsers fire this on reconnect / transient issues.
        // Polling will still complete the flow.
      };

      return () => {
        if (eventSource.readyState !== EventSource.CLOSED) {
          eventSource.close();
        }
      };
    });
  }
}
