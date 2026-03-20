import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiResponse } from './calls.service';

export interface DashboardStats {
  total_calls: number;
  avg_score: number;
  avg_duration_seconds: number;
  sentiment_split: {
    positive: number;
    neutral: number;
    negative: number;
  };
  sentiment_counts: {
    positive: number;
    neutral: number;
    negative: number;
  };
  total_action_items: number;
  top_keywords: string[];
  calls_per_day: { date: string; count: number }[];
  status_breakdown: { status: string; count: number }[];
  score_distribution: { range: string; count: number }[];
  high_score_calls: number;
  low_score_calls: number;
  analyses_count: number;
}

@Injectable({
  providedIn: 'root',
})
export class DashboardService {
  private apiUrl = environment.apiUrl;

  constructor(private http: HttpClient) {}

  /**
   * Get dashboard statistics
   */
  getStats(): Observable<ApiResponse<DashboardStats>> {
    return this.http.get<ApiResponse<DashboardStats>>(`${this.apiUrl}/dashboard/stats`);
  }
}
