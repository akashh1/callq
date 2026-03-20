import { Component, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { AgCharts } from 'ag-charts-angular';
import type { AgChartOptions } from 'ag-charts-community';
import {
  CallsService,
  CallListItem,
  CallListQueryParams,
} from '../../core/services/calls.service';
import {
  CallProcessingQueueService,
  ProcessingJob,
} from '../../core/services/call-processing-queue.service';
import { DashboardService, DashboardStats } from '../../core/services/dashboard.service';
import { UploadModalComponent } from '../../shared/components/upload-modal/upload-modal.component';
import { SentimentBadgeComponent } from '../../shared/components/sentiment-badge/sentiment-badge.component';
import { ScoreGaugeComponent } from '../../shared/components/score-gauge/score-gauge.component';
import { forkJoin, of, Subject } from 'rxjs';
import { finalize, map, switchMap, takeUntil } from 'rxjs/operators';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    UploadModalComponent,
    SentimentBadgeComponent,
    ScoreGaugeComponent,
    AgCharts,
  ],
  template: `
    <div class="dashboard-container">
      <header class="dash-hero glass-card dash-hero--with-tabs">
        <div class="dash-hero-top">
          <div class="dash-hero-text">
            <h1>Dashboard</h1>
            <p *ngIf="dashTab === 'calls'">Review and triage your call queue.</p>
            <p *ngIf="dashTab === 'analytics'">Pipeline health, sentiment, and activity.</p>
          </div>
          <button type="button" class="btn-primary dash-hero-cta" (click)="openUpload()">+ New upload</button>
        </div>
        <div class="dash-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            class="dash-tab"
            [class.dash-tab--active]="dashTab === 'calls'"
            (click)="setDashTab('calls')"
          >
            Calls
          </button>
          <button
            type="button"
            role="tab"
            class="dash-tab"
            [class.dash-tab--active]="dashTab === 'analytics'"
            (click)="setDashTab('analytics')"
          >
            Analytics
          </button>
        </div>
      </header>

      <div *ngIf="dashTab === 'calls'" class="calls-workbench glass-card">
        <div class="workbench-header">
          <h2 class="workbench-title">Call queue</h2>
          <span class="workbench-meta" *ngIf="!isLoading">{{ totalCalls }} total</span>
        </div>

        <div class="processing-strip" *ngIf="activeProcessingJobs.length > 0">
          <div class="processing-strip-head">
            <span class="processing-pulse" aria-hidden="true"></span>
            <h3 class="processing-strip-title">Processing now</h3>
            <span class="processing-strip-count">{{ activeProcessingJobs.length }} active</span>
          </div>
          <p class="processing-strip-hint">
            Uploads keep running in the background if you close the dialog. Open a call for full detail.
          </p>
          <div class="processing-cards">
            <div class="processing-card" *ngFor="let job of activeProcessingJobs">
              <div class="processing-card-row">
                <span class="processing-file" [title]="job.label">{{ job.label }}</span>
                <button type="button" class="btn-secondary btn-compact" (click)="navigateToCall(job.callId)">
                  Open
                </button>
              </div>
              <p class="processing-status">{{ job.error || job.message || 'Working…' }}</p>
              <div class="processing-bar">
                <div class="processing-fill" [style.width.%]="clampProgress(job.progress)"></div>
              </div>
            </div>
          </div>
        </div>

        <div class="filter-toolbar">
          <input
            type="search"
            class="filter-search"
            placeholder="Search file name…"
            [(ngModel)]="filterSearch"
            (ngModelChange)="onFiltersChange()"
          />
          <select class="filter-select" [(ngModel)]="filterStatus" (ngModelChange)="onFiltersChange()">
            <option value="">Any status</option>
            <option value="pending">Pending</option>
            <option value="processing">Processing</option>
            <option value="completed">Completed</option>
            <option value="failed">Failed</option>
          </select>
          <select class="filter-select" [(ngModel)]="filterSentiment" (ngModelChange)="onFiltersChange()">
            <option value="">Any sentiment</option>
            <option value="positive">Positive</option>
            <option value="neutral">Neutral</option>
            <option value="negative">Negative</option>
          </select>
          <select class="filter-select" [(ngModel)]="filterReviewed" (ngModelChange)="onFiltersChange()">
            <option value="">Reviewed: any</option>
            <option value="false">Not reviewed</option>
            <option value="true">Reviewed</option>
          </select>
          <input
            type="date"
            class="filter-date"
            [(ngModel)]="filterDateFrom"
            (ngModelChange)="onFiltersChange()"
          />
          <span class="filter-date-sep">–</span>
          <input
            type="date"
            class="filter-date"
            [(ngModel)]="filterDateTo"
            (ngModelChange)="onFiltersChange()"
          />
          <button type="button" class="btn-secondary btn-compact" (click)="clearFilters()">Clear</button>
          <button type="button" class="btn-secondary btn-compact" (click)="exportCsv()" [disabled]="exportingCsv">
            {{ exportingCsv ? 'Exporting…' : 'Export CSV' }}
          </button>
        </div>

        <div class="quick-filters">
          <span class="quick-label">Quick:</span>
          <button type="button" class="chip" [class.chip--on]="qfNeedsReview" (click)="toggleQuick('needs')">
            Needs review (&lt;5)
          </button>
          <button type="button" class="chip" [class.chip--on]="qfNegative" (click)="toggleQuick('neg')">
            Negative sentiment
          </button>
          <button type="button" class="chip" [class.chip--on]="qfFailed" (click)="toggleQuick('failed')">
            Failed
          </button>
          <button type="button" class="chip" [class.chip--on]="qfInProgress" (click)="toggleQuick('progress')">
            In progress
          </button>
          <button type="button" class="chip" [class.chip--on]="qfUnreviewed" (click)="toggleQuick('unreviewed')">
            Not reviewed
          </button>
        </div>

        <div *ngIf="isLoading" class="loading-state">
          <div class="skeleton-row" *ngFor="let i of [1, 2, 3, 4]">
            <div class="skeleton-cell"></div>
            <div class="skeleton-cell"></div>
            <div class="skeleton-cell"></div>
            <div class="skeleton-cell"></div>
            <div class="skeleton-cell"></div>
            <div class="skeleton-cell"></div>
          </div>
        </div>

        <div *ngIf="!isLoading && calls.length === 0" class="empty-state empty-state--compact">
          <div class="empty-icon">📭</div>
          <h3>No matching calls</h3>
          <p>Adjust filters or upload a new recording.</p>
          <button class="btn-primary" (click)="openUpload()">Upload Call</button>
        </div>

        <div class="table-wrap" *ngIf="!isLoading && calls.length > 0">
          <table class="calls-table">
            <thead>
              <tr>
                <th class="sortable" (click)="toggleSort('file_name')">File {{ sortHint('file_name') }}</th>
                <th class="sortable" (click)="toggleSort('duration')">Duration {{ sortHint('duration') }}</th>
                <th class="sortable" (click)="toggleSort('created_at')">Date {{ sortHint('created_at') }}</th>
                <th>Sentiment</th>
                <th class="sortable" (click)="toggleSort('score')">Score {{ sortHint('score') }}</th>
                <th class="sortable" (click)="toggleSort('status')">Status {{ sortHint('status') }}</th>
                <th>Reviewed</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              <tr
                *ngFor="let call of calls"
                (click)="navigateToCall(call.id)"
                class="table-row"
              >
                <td class="file-name" [title]="call.file_name">{{ call.file_name }}</td>
                <td>{{ formatDuration(call.duration_seconds) }}</td>
                <td>{{ formatDate(call.created_at) }}</td>
                <td>
                  <app-sentiment-badge [sentiment]="call.sentiment"></app-sentiment-badge>
                </td>
                <td>
                  <span *ngIf="call.overall_score !== null">{{ call.overall_score.toFixed(1) }}</span>
                  <span *ngIf="call.overall_score === null" class="no-data">-</span>
                </td>
                <td class="status-cell">
                  <span
                    class="status-badge"
                    [ngClass]="'status-' + call.status"
                    [title]="
                      call.status === 'failed' && call.failure_reason
                        ? call.failure_reason
                        : ''
                    "
                  >
                    {{ call.status }}
                  </span>
                  <p class="failure-preview" *ngIf="call.status === 'failed' && call.failure_reason">
                    {{ failurePreview(call.failure_reason) }}
                  </p>
                </td>
                <td>
                  <span class="reviewed-pill" *ngIf="call.reviewed_at">Yes</span>
                  <span class="no-data" *ngIf="!call.reviewed_at">—</span>
                </td>
                <td (click)="$event.stopPropagation()" class="actions-cell">
                  <button class="btn-view" (click)="navigateToCall(call.id)">View</button>
                  <button
                    *ngIf="call.status === 'failed'"
                    type="button"
                    class="btn-retry"
                    (click)="retryFailedCall(call, $event)"
                    [disabled]="retryBusyId === call.id"
                  >
                    {{ retryBusyId === call.id ? '…' : 'Retry' }}
                  </button>
                  <button
                    class="btn-delete"
                    (click)="deleteCall(call.id, $event)"
                    title="Delete"
                  >
                    🗑️
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="pagination" *ngIf="!isLoading && totalCalls > 0">
          <button type="button" class="btn-secondary btn-compact" [disabled]="page <= 1" (click)="goPage(page - 1)">
            Previous
          </button>
          <span class="pagination-info">Page {{ page }} of {{ totalPages }} ({{ pageSize }} / page)</span>
          <button
            type="button"
            class="btn-secondary btn-compact"
            [disabled]="page >= totalPages"
            (click)="goPage(page + 1)"
          >
            Next
          </button>
        </div>
      </div>

      <ng-container *ngIf="dashTab === 'analytics'">
        <ng-container *ngIf="statsLoading && !stats">
          <div class="stats-grid stats-grid--skeleton">
            <div class="stat-card glass-card skeleton-stat-card" *ngFor="let _ of statsSkeletonSlots">
              <div class="skeleton-line skeleton-stat-icon"></div>
              <div class="skeleton-line skeleton-stat-value"></div>
              <div class="skeleton-line skeleton-stat-label"></div>
            </div>
          </div>
          <div class="charts-section charts-section--skeleton">
            <div class="chart-card glass-card chart-skeleton-card" *ngFor="let _ of chartSkeletonSlots">
              <div class="skeleton-line skeleton-chart-title-line"></div>
              <div class="skeleton-chart-body"></div>
            </div>
          </div>
        </ng-container>

      <!-- KPI strip -->
      <div class="stats-grid" *ngIf="stats">
        <div class="stat-card glass-card">
          <div class="stat-icon">📞</div>
          <div class="stat-value">{{ stats.total_calls }}</div>
          <div class="stat-label">Completed calls</div>
        </div>
        <div class="stat-card glass-card">
          <div class="stat-icon">📊</div>
          <div class="stat-value">{{ stats.analyses_count }}</div>
          <div class="stat-label">Scored analyses</div>
        </div>
        <div class="stat-card glass-card">
          <div class="stat-label">Avg score</div>
          <app-score-gauge [score]="stats.avg_score" [max]="10"></app-score-gauge>
        </div>
        <div class="stat-card glass-card">
          <div class="stat-icon">⏱️</div>
          <div class="stat-value">{{ formatDuration(stats.avg_duration_seconds) }}</div>
          <div class="stat-label">Avg duration</div>
        </div>
        <div class="stat-card glass-card">
          <div class="stat-icon">✅</div>
          <div class="stat-value">{{ stats.total_action_items }}</div>
          <div class="stat-label">Action items</div>
        </div>
        <div class="stat-card glass-card">
          <div class="stat-icon">🌟</div>
          <div class="stat-value">{{ stats.high_score_calls }}</div>
          <div class="stat-label">High scores (≥8)</div>
        </div>
        <div class="stat-card glass-card">
          <div class="stat-icon">⚡</div>
          <div class="stat-value">{{ stats.low_score_calls }}</div>
          <div class="stat-label">Needs review (&lt;5)</div>
        </div>
        <div class="stat-card glass-card stat-keywords">
          <div class="stat-label">Top keywords</div>
          <div class="keywords-list">
            <span *ngFor="let keyword of (stats.top_keywords || []).slice(0, 6)" class="keyword-pill">
              {{ keyword }}
            </span>
            <span *ngIf="!(stats.top_keywords || []).length" class="no-data">No keywords yet</span>
          </div>
        </div>
      </div>

      <!-- AG Charts -->
      <div class="charts-section" *ngIf="stats">
        <div class="chart-card glass-card">
          <h3 class="chart-title">Sentiment mix</h3>
          <div class="chart-host">
            <ag-charts [options]="sentimentChartOptions"></ag-charts>
          </div>
        </div>
        <div class="chart-card glass-card">
          <h3 class="chart-title">Uploads (14 days)</h3>
          <div class="chart-host chart-host--tall">
            <ag-charts [options]="activityChartOptions"></ag-charts>
          </div>
        </div>
        <div class="chart-card glass-card">
          <h3 class="chart-title">Score bands</h3>
          <div class="chart-host chart-host--bar">
            <ag-charts [options]="scoreChartOptions"></ag-charts>
          </div>
        </div>
        <div class="chart-card glass-card">
          <h3 class="chart-title">Call status</h3>
          <div class="chart-host chart-host--bar">
            <ag-charts [options]="statusChartOptions"></ag-charts>
          </div>
        </div>
      </div>
      </ng-container>
    </div>

    <app-upload-modal *ngIf="showUploadModal" (closed)="closeUpload($event)"></app-upload-modal>
  `,
  styles: [`
    .dashboard-container {
      max-width: 1400px;
      margin: 0 auto;
      padding: 24px;
    }

    .dash-hero {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 20px;
      margin-bottom: 24px;
      padding: 28px 28px;
    }

    .dash-hero--with-tabs {
      flex-direction: column;
      align-items: stretch;
      gap: 16px;
    }

    .dash-hero-top {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 20px;
    }

    .dash-tabs {
      display: flex;
      gap: 8px;
      padding-top: 4px;
      border-top: 1px solid var(--glass-border);
    }

    .dash-tab {
      background: transparent;
      border: 1px solid transparent;
      color: var(--text-secondary);
      padding: 10px 18px;
      border-radius: var(--radius-sm);
      cursor: pointer;
      font-size: 14px;
      font-weight: 600;
      transition: var(--transition);
    }

    .dash-tab:hover {
      color: var(--text-primary);
      background: var(--glass-bg-hover);
    }

    .dash-tab--active {
      color: var(--text-primary);
      background: var(--glass-bg-strong);
      border-color: var(--glass-border);
    }

    .calls-workbench {
      padding: 24px;
      margin-bottom: 24px;
    }

    .processing-strip {
      margin-bottom: 18px;
      padding: 16px 18px;
      border-radius: var(--radius);
      border: 1px solid rgba(var(--accent-rgb), 0.35);
      background: linear-gradient(
        135deg,
        rgba(var(--accent-rgb), 0.12) 0%,
        rgba(255, 255, 255, 0.04) 100%
      );
      box-shadow: 0 12px 40px rgba(0, 0, 0, 0.25);
    }

    .processing-strip-head {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }

    .processing-pulse {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: var(--accent-2);
      box-shadow: 0 0 0 0 rgba(34, 211, 238, 0.5);
      animation: processing-pulse 1.6s ease-out infinite;
    }

    @keyframes processing-pulse {
      0% {
        box-shadow: 0 0 0 0 rgba(34, 211, 238, 0.45);
      }
      70% {
        box-shadow: 0 0 0 10px rgba(34, 211, 238, 0);
      }
      100% {
        box-shadow: 0 0 0 0 rgba(34, 211, 238, 0);
      }
    }

    .processing-strip-title {
      margin: 0;
      font-size: 15px;
      font-weight: 650;
      color: var(--text-primary);
      flex: 1;
      min-width: 120px;
    }

    .processing-strip-count {
      font-size: 12px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--accent-2);
    }

    .processing-strip-hint {
      margin: 8px 0 14px;
      font-size: 12px;
      color: var(--text-secondary);
      line-height: 1.45;
    }

    .processing-cards {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .processing-card {
      padding: 12px 14px;
      border-radius: var(--radius-sm);
      background: var(--glass-bg-strong);
      border: 1px solid var(--glass-border);
    }

    .processing-card-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }

    .processing-file {
      font-size: 13px;
      font-weight: 600;
      color: var(--text-primary);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }

    .processing-status {
      margin: 8px 0 10px;
      font-size: 12px;
      color: var(--text-secondary);
      line-height: 1.4;
    }

    .processing-bar {
      height: 6px;
      border-radius: var(--radius-pill);
      background: rgba(255, 255, 255, 0.08);
      overflow: hidden;
    }

    .processing-fill {
      height: 100%;
      border-radius: var(--radius-pill);
      background: var(--accent-gradient);
      transition: width 0.35s ease;
      min-width: 4%;
    }

    .workbench-header {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 20px;
    }

    .workbench-title {
      margin: 0;
      font-size: 20px;
      font-weight: 600;
      color: var(--text-primary);
    }

    .workbench-meta {
      font-size: 14px;
      color: var(--text-secondary);
    }

    .filter-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      margin-bottom: 14px;
    }

    .filter-search {
      flex: 1 1 200px;
      min-width: 160px;
      padding: 10px 14px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--glass-border);
      background: var(--glass-bg-strong);
      color: var(--text-primary);
      font-size: 14px;
    }

    .filter-select,
    .filter-date {
      padding: 8px 10px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--glass-border);
      background: var(--glass-bg-strong);
      color: var(--text-primary);
      font-size: 13px;
    }

    /* Native <select> lists use OS styling; force dark popup + readable options (esp. Windows/Chrome). */
    .filter-select {
      color-scheme: dark;
      accent-color: var(--accent);
    }

    .filter-select option {
      background-color: var(--bg-surface);
      color: var(--text-primary);
    }

    .filter-select option:checked,
    .filter-select option:hover {
      background-color: rgba(var(--accent-rgb), 0.35);
      color: #fff;
    }

    .filter-date-sep {
      color: var(--text-muted);
      font-size: 13px;
    }

    .btn-compact {
      padding: 8px 14px;
      font-size: 13px;
    }

    .quick-filters {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      margin-bottom: 20px;
    }

    .quick-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--text-secondary);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }

    .chip {
      background: var(--glass-bg);
      border: 1px solid var(--glass-border);
      color: var(--text-secondary);
      padding: 6px 12px;
      border-radius: var(--radius-pill);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: var(--transition);
    }

    .chip:hover {
      border-color: var(--glass-border-hover);
      color: var(--text-primary);
    }

    .chip--on {
      border-color: rgba(var(--accent-rgb), 0.55);
      background: rgba(var(--accent-rgb), 0.14);
      color: #bae6fd;
    }

    .table-wrap {
      overflow-x: auto;
      margin-bottom: 12px;
    }

    .sortable {
      cursor: pointer;
      user-select: none;
    }

    .sortable:hover {
      color: var(--text-primary);
    }

    .reviewed-pill {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      padding: 4px 10px;
      border-radius: var(--radius-pill);
      background: rgba(16, 185, 129, 0.2);
      color: var(--success);
    }

    .pagination {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 16px;
      padding-top: 16px;
      border-top: 1px solid var(--glass-border);
    }

    .pagination-info {
      font-size: 14px;
      color: var(--text-secondary);
    }

    .empty-state--compact {
      padding: 40px 24px;
    }

    .empty-state--compact .empty-icon {
      font-size: 48px;
    }

    .dash-hero h1 {
      font-size: 28px;
      font-weight: 700;
      margin: 0 0 6px;
      letter-spacing: -0.02em;
    }

    .dash-hero p {
      margin: 0;
      color: var(--text-secondary);
      font-size: 15px;
    }

    .dash-hero-cta {
      white-space: nowrap;
    }

    .charts-section {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 20px;
      margin-bottom: 28px;
    }

    @media (max-width: 1100px) {
      .charts-section {
        grid-template-columns: 1fr;
      }
    }

    .chart-card {
      padding: 20px 20px 12px;
      min-height: 0;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .chart-title {
      font-size: 15px;
      font-weight: 600;
      color: var(--text-primary);
      margin: 0 0 8px;
      flex-shrink: 0;
    }

    /* ag-charts is the library container — it must fill a box with explicit height */
    .chart-host {
      position: relative;
      width: 100%;
      height: 260px;
      flex-shrink: 0;
      overflow: hidden;
      contain: layout style;
    }

    .chart-host--tall {
      height: 280px;
    }

    .chart-host ag-charts {
      display: block;
      width: 100%;
      height: 100%;
    }

    /* Narrow plot + axis padding keeps single bars from spanning the whole card */
    .chart-host--bar {
      max-width: min(100%, 420px);
      margin-inline: auto;
    }

    .stat-keywords .keywords-list {
      justify-content: center;
    }

    .stats-grid--skeleton .skeleton-stat-card {
      text-align: center;
      padding: 24px;
      pointer-events: none;
    }

    .skeleton-line {
      background: var(--glass-bg-strong);
      border-radius: var(--radius-sm);
      animation: pulse 1.5s ease-in-out infinite;
    }

    .skeleton-stat-icon {
      width: 40px;
      height: 40px;
      margin: 0 auto 12px;
      border-radius: 12px;
    }

    .skeleton-stat-value {
      height: 28px;
      width: 56%;
      margin: 0 auto 10px;
    }

    .skeleton-stat-label {
      height: 14px;
      width: 72%;
      margin: 0 auto;
      opacity: 0.85;
    }

    .charts-section--skeleton .chart-skeleton-card {
      min-height: 0;
      padding: 20px 20px 16px;
      display: flex;
      flex-direction: column;
      pointer-events: none;
    }

    .skeleton-chart-title-line {
      height: 15px;
      width: 42%;
      margin-bottom: 14px;
    }

    .skeleton-chart-body {
      height: 260px;
      border-radius: var(--radius-sm);
      background: var(--glass-bg-strong);
      animation: pulse 1.5s ease-in-out infinite;
    }

    .charts-section--skeleton .chart-skeleton-card:nth-child(2) .skeleton-chart-body {
      height: 280px;
    }

    .stats-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 16px;
      margin-bottom: 24px;
    }

    .stat-card {
      text-align: center;
      padding: 24px;
    }

    .stat-icon {
      font-size: 32px;
      margin-bottom: 12px;
    }

    .stat-value {
      font-size: 32px;
      font-weight: 700;
      color: var(--text-primary);
      margin-bottom: 8px;
    }

    .stat-label {
      font-size: 14px;
      color: var(--text-secondary);
      font-weight: 500;
      margin-bottom: 16px;
    }

    .keywords-list {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      justify-content: center;
      margin-top: 12px;
    }

    .keyword-pill {
      padding: 4px 12px;
      background: var(--glass-bg-strong);
      border: 1px solid var(--glass-border);
      border-radius: var(--radius-pill);
      font-size: 12px;
      color: var(--text-primary);
    }

    .calls-section {
      margin-top: 32px;
    }

    .section-header {
      margin-bottom: 24px;
    }

    .section-header h2 {
      margin: 0;
      font-size: 20px;
      font-weight: 600;
      color: var(--text-primary);
    }

    .loading-state {
      padding: 24px;
    }

    .skeleton-row {
      display: flex;
      gap: 16px;
      margin-bottom: 12px;
    }

    .skeleton-cell {
      flex: 1;
      height: 40px;
      background: var(--glass-bg-strong);
      border-radius: var(--radius-sm);
      animation: pulse 1.5s ease-in-out infinite;
    }

    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.5; }
    }

    .empty-state {
      text-align: center;
      padding: 64px 24px;
    }

    .empty-icon {
      font-size: 64px;
      margin-bottom: 16px;
    }

    .empty-state h3 {
      font-size: 20px;
      color: var(--text-primary);
      margin-bottom: 8px;
    }

    .empty-state p {
      color: var(--text-secondary);
      margin-bottom: 24px;
    }

    .calls-table {
      width: 100%;
      border-collapse: collapse;
    }

    .calls-table thead {
      border-bottom: 1px solid var(--glass-border);
    }

    .calls-table th {
      text-align: left;
      padding: 12px;
      font-size: 12px;
      font-weight: 600;
      color: var(--text-secondary);
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }

    .table-row {
      cursor: pointer;
      transition: var(--transition);
      border-bottom: 1px solid var(--glass-border);
    }

    .table-row:hover {
      background: var(--glass-bg-hover);
    }

    .calls-table td {
      padding: 16px 12px;
      font-size: 14px;
      color: var(--text-primary);
    }

    .file-name {
      font-weight: 500;
      max-width: 200px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .status-badge {
      display: inline-block;
      padding: 4px 12px;
      border-radius: var(--radius-pill);
      font-size: 12px;
      font-weight: 600;
      text-transform: capitalize;
    }

    .status-badge.status-pending {
      background: rgba(255, 255, 255, 0.1);
      color: var(--text-secondary);
    }

    .status-badge.status-processing {
      background: rgba(59, 130, 246, 0.2);
      color: var(--info);
    }

    .status-badge.status-completed {
      background: rgba(16, 185, 129, 0.2);
      color: var(--success);
    }

    .status-badge.status-failed {
      background: rgba(239, 68, 68, 0.2);
      color: var(--danger);
    }

    .actions-cell {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .btn-retry {
      padding: 6px 12px;
      font-size: 12px;
      font-weight: 600;
      border-radius: var(--radius-sm);
      border: 1px solid rgba(251, 191, 36, 0.45);
      background: rgba(251, 191, 36, 0.12);
      color: #fcd34d;
      cursor: pointer;
      transition: var(--transition);
    }

    .btn-retry:hover:not(:disabled) {
      border-color: rgba(251, 191, 36, 0.65);
      background: rgba(251, 191, 36, 0.2);
      color: #fef3c7;
    }

    .btn-retry:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }

    .status-cell {
      max-width: 220px;
    }

    .failure-preview {
      margin: 6px 0 0;
      font-size: 11px;
      line-height: 1.35;
      color: #fecaca;
      opacity: 0.95;
      display: -webkit-box;
      -webkit-line-clamp: 3;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }

    .btn-view {
      background: var(--glass-bg-strong);
      border: 1px solid var(--glass-border);
      border-radius: var(--radius-sm);
      color: var(--text-primary);
      padding: 6px 12px;
      font-size: 12px;
      cursor: pointer;
      margin-right: 8px;
      transition: var(--transition);
    }

    .btn-view:hover {
      background: var(--glass-bg-hover);
    }

    .btn-delete {
      background: none;
      border: none;
      font-size: 16px;
      cursor: pointer;
      padding: 4px 8px;
      transition: var(--transition);
      opacity: 0.6;
    }

    .btn-delete:hover {
      opacity: 1;
    }

    .no-data {
      color: var(--text-muted);
      font-style: italic;
    }
  `],
})
export class DashboardComponent implements OnInit, OnDestroy {
  /** Shown only while `!stats` so refresh does not flash over real KPI/charts. */
  statsLoading = true;
  readonly statsSkeletonSlots = Array.from({ length: 8 }, (_, i) => i);
  readonly chartSkeletonSlots = Array.from({ length: 4 }, (_, i) => i);

  dashTab: 'calls' | 'analytics' = 'calls';

  calls: CallListItem[] = [];
  totalCalls = 0;
  page = 1;
  pageSize = 20;

  filterSearch = '';
  filterStatus = '';
  filterSentiment = '';
  filterReviewed: '' | 'true' | 'false' = '';
  filterDateFrom = '';
  filterDateTo = '';

  qfNeedsReview = false;
  qfNegative = false;
  qfFailed = false;
  qfInProgress = false;
  qfUnreviewed = false;

  sortColumn: NonNullable<CallListQueryParams['sort']> = 'created_at';
  sortOrder: 'asc' | 'desc' = 'desc';

  exportingCsv = false;

  stats: DashboardStats | null = null;
  isLoading = false;
  showUploadModal = false;
  activeProcessingJobs: ProcessingJob[] = [];
  retryBusyId: string | null = null;

  sentimentChartOptions: AgChartOptions = { data: [], series: [] };
  activityChartOptions: AgChartOptions = { data: [], series: [] };
  scoreChartOptions: AgChartOptions = { data: [], series: [] };
  statusChartOptions: AgChartOptions = { data: [], series: [] };
  private destroy$ = new Subject<void>();
  private readonly onOpenUploadFromNavbar = (): void => {
    this.openUpload();
  };

  constructor(
    private callsService: CallsService,
    private dashboardService: DashboardService,
    private router: Router,
    private processingQueue: CallProcessingQueueService
  ) {}

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.totalCalls / this.pageSize));
  }

  ngOnInit(): void {
    window.addEventListener('openUpload', this.onOpenUploadFromNavbar);
    this.activeProcessingJobs = this.processingQueue.getActiveJobs();
    this.processingQueue.jobs$
      .pipe(takeUntil(this.destroy$))
      .subscribe((jobs) => {
        this.activeProcessingJobs = jobs;
      });
    this.processingQueue.jobFinished$
      .pipe(takeUntil(this.destroy$))
      .subscribe(() => {
        this.loadCalls();
        this.loadStats();
      });
    this.loadData();
  }

  ngOnDestroy(): void {
    window.removeEventListener('openUpload', this.onOpenUploadFromNavbar);
    this.destroy$.next();
    this.destroy$.complete();
  }

  setDashTab(tab: 'calls' | 'analytics'): void {
    this.dashTab = tab;
  }

  loadData(): void {
    this.loadCalls();
    this.loadStats();
  }

  private loadStats(): void {
    if (!this.stats) {
      this.statsLoading = true;
    }
    this.dashboardService
      .getStats()
      .pipe(
        takeUntil(this.destroy$),
        finalize(() => {
          this.statsLoading = false;
        })
      )
      .subscribe({
        next: (response) => {
          if (response.success && response.data) {
            this.stats = response.data;
            this.buildChartOptions(response.data);
          }
        },
        error: (error) => {
          console.error('Error loading stats:', error);
        },
      });
  }

  loadCalls(): void {
    this.isLoading = true;
    this.callsService
      .getCalls(this.buildListQuery())
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (response) => {
          if (response.success && response.data) {
            this.calls = response.data.items;
            this.totalCalls = response.data.total;
            this.page = response.data.page;
            this.pageSize = response.data.pageSize;
          }
          this.isLoading = false;
        },
        error: (error) => {
          console.error('Error loading calls:', error);
          this.isLoading = false;
        },
      });
  }

  private buildListQuery(overrides: Partial<CallListQueryParams> = {}): CallListQueryParams {
    const q: CallListQueryParams = {
      page: this.page,
      pageSize: this.pageSize,
      sort: this.sortColumn,
      order: this.sortOrder,
      ...overrides,
    };

    const search = this.filterSearch.trim();
    if (search) q.search = search;

    if (this.qfFailed) {
      q.status = 'failed';
    } else if (this.qfInProgress) {
      q.status = 'pending,processing';
    } else if (this.filterStatus) {
      q.status = this.filterStatus;
    }

    if (this.filterSentiment) {
      q.sentiment = this.filterSentiment as 'positive' | 'neutral' | 'negative';
    }

    if (this.qfNeedsReview) q.needsReview = true;
    if (this.qfNegative) q.negativeSentiment = true;

    if (this.qfUnreviewed) {
      q.reviewed = 'false';
    } else if (this.filterReviewed === 'true' || this.filterReviewed === 'false') {
      q.reviewed = this.filterReviewed;
    }

    if (this.filterDateFrom) {
      q.dateFrom = `${this.filterDateFrom}T00:00:00.000Z`;
    }
    if (this.filterDateTo) {
      q.dateTo = `${this.filterDateTo}T23:59:59.999Z`;
    }

    return q;
  }

  onFiltersChange(): void {
    this.page = 1;
    this.loadCalls();
  }

  clearFilters(): void {
    this.filterSearch = '';
    this.filterStatus = '';
    this.filterSentiment = '';
    this.filterReviewed = '';
    this.filterDateFrom = '';
    this.filterDateTo = '';
    this.qfNeedsReview = false;
    this.qfNegative = false;
    this.qfFailed = false;
    this.qfInProgress = false;
    this.qfUnreviewed = false;
    this.page = 1;
    this.loadCalls();
  }

  toggleQuick(
    kind: 'needs' | 'neg' | 'failed' | 'progress' | 'unreviewed'
  ): void {
    if (kind === 'needs') this.qfNeedsReview = !this.qfNeedsReview;
    if (kind === 'neg') this.qfNegative = !this.qfNegative;
    if (kind === 'failed') {
      this.qfFailed = !this.qfFailed;
      if (this.qfFailed) this.qfInProgress = false;
    }
    if (kind === 'progress') {
      this.qfInProgress = !this.qfInProgress;
      if (this.qfInProgress) this.qfFailed = false;
    }
    if (kind === 'unreviewed') {
      this.qfUnreviewed = !this.qfUnreviewed;
      if (this.qfUnreviewed) this.filterReviewed = '';
    }
    this.page = 1;
    this.loadCalls();
  }

  toggleSort(col: NonNullable<CallListQueryParams['sort']>): void {
    if (this.sortColumn === col) {
      this.sortOrder = this.sortOrder === 'asc' ? 'desc' : 'asc';
    } else {
      this.sortColumn = col;
      this.sortOrder = col === 'file_name' || col === 'status' ? 'asc' : 'desc';
    }
    this.page = 1;
    this.loadCalls();
  }

  sortHint(col: NonNullable<CallListQueryParams['sort']>): string {
    if (this.sortColumn !== col) return '';
    return this.sortOrder === 'asc' ? '▲' : '▼';
  }

  goPage(p: number): void {
    if (p < 1 || p > this.totalPages) return;
    this.page = p;
    this.loadCalls();
  }

  exportCsv(): void {
    this.exportingCsv = true;
    const base = this.buildListQuery({ page: 1, pageSize: 100 });
    this.callsService
      .getCalls(base)
      .pipe(
        takeUntil(this.destroy$),
        switchMap((first) => {
          if (!first.success || !first.data) return of<CallListItem[]>([]);
          const page0 = first.data;
          const { total } = page0;
          const chunk = 100;
          const pages = Math.min(50, Math.max(1, Math.ceil(total / chunk)));
          if (pages === 1) return of(page0.items);
          const rest = Array.from({ length: pages - 1 }, (_, i) =>
            this.callsService.getCalls(this.buildListQuery({ page: i + 2, pageSize: chunk }))
          );
          return forkJoin(rest).pipe(
            map((responses) => {
              const rows = [...page0.items];
              for (const r of responses) {
                if (r.success && r.data) rows.push(...r.data.items);
              }
              return rows;
            })
          );
        }),
        finalize(() => {
          this.exportingCsv = false;
        })
      )
      .subscribe({
        next: (rows) => {
          const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
          const header = [
            'file_name',
            'duration_seconds',
            'created_at',
            'sentiment',
            'overall_score',
            'status',
            'failure_reason',
            'reviewed',
          ];
          const lines = [
            header.join(','),
            ...rows.map((r) =>
              [
                esc(r.file_name),
                r.duration_seconds ?? '',
                esc(r.created_at),
                r.sentiment ?? '',
                r.overall_score ?? '',
                r.status,
                esc(r.failure_reason ?? ''),
                r.reviewed_at ? 'yes' : 'no',
              ].join(',')
            ),
          ];
          const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `calliq-calls-${new Date().toISOString().slice(0, 10)}.csv`;
          a.click();
          URL.revokeObjectURL(a.href);
        },
        error: () => {
          this.exportingCsv = false;
        },
      });
  }

  openUpload(): void {
    this.showUploadModal = true;
  }

  closeUpload(shouldRefresh = false): void {
    this.showUploadModal = false;
    // Only refresh when modal asks (e.g. future flows). Cancel/dismiss must not reload — avoids loading flash.
    if (shouldRefresh) {
      setTimeout(() => this.loadData(), 300);
    }
  }

  navigateToCall(id: string): void {
    this.router.navigate(['/calls', id]);
  }

  deleteCall(id: string, event: Event): void {
    event.stopPropagation();
    if (confirm('Are you sure you want to delete this call?')) {
      this.callsService.deleteCall(id).subscribe({
        next: () => {
          this.loadData();
        },
        error: (error) => {
          console.error('Error deleting call:', error);
          alert('Failed to delete call');
        },
      });
    }
  }

  clampProgress(p: number): number {
    return Math.min(100, Math.max(0, p));
  }

  failurePreview(text: string, max = 140): string {
    const line = text.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() ?? text.trim();
    const oneLine = line.replace(/\s+/g, ' ');
    return oneLine.length <= max ? oneLine : oneLine.slice(0, max) + '…';
  }

  retryFailedCall(call: CallListItem, event: Event): void {
    event.stopPropagation();
    if (call.status !== 'failed' || this.retryBusyId === call.id) return;
    this.retryBusyId = call.id;
    this.callsService.retryCallAnalysis(call.id).subscribe({
      next: (res) => {
        this.retryBusyId = null;
        if (res.success) {
          this.processingQueue.startTracking(call.id, call.file_name);
          this.loadCalls();
        } else {
          alert(res.error || 'Could not retry analysis');
        }
      },
      error: (err) => {
        this.retryBusyId = null;
        const msg = err?.error?.error || 'Could not retry analysis';
        alert(msg);
      },
    });
  }

  formatDuration(seconds: number | null): string {
    if (seconds === null) return 'N/A';
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  }

  formatDate(dateString: string): string {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }

  private buildChartOptions(s: DashboardStats): void {
    const labelColor = 'rgba(148, 163, 184, 0.95)';
    const theme = { baseTheme: 'ag-default-dark' as const };
    const tooltipChart = { enabled: true, delay: 0 };
    const crosshair = {
      enabled: true,
      snap: true,
      stroke: 'rgba(148, 163, 184, 0.45)',
      strokeWidth: 1,
      label: { enabled: true },
    };

    const sc = s.sentiment_counts;
    const sentTotal = sc.positive + sc.neutral + sc.negative;
    this.sentimentChartOptions = {
      theme,
      background: { fill: 'transparent' },
      padding: { top: 4, right: 8, bottom: 4, left: 8 },
      seriesArea: { padding: { top: 8, right: 8, bottom: 8, left: 8 } },
      tooltip: tooltipChart,
      highlight: { range: 'node' },
      data:
        sentTotal > 0
          ? [
              { label: 'Positive', count: sc.positive },
              { label: 'Neutral', count: sc.neutral },
              { label: 'Negative', count: sc.negative },
            ]
          : [{ label: 'No data', count: 1 }],
      series: [
        {
          type: 'pie',
          angleKey: 'count',
          angleName: 'Calls',
          calloutLabelKey: 'label',
          innerRadiusRatio: 0.58,
          outerRadiusRatio: 0.85,
          calloutLabel: { enabled: false },
          sectorLabel: { enabled: false },
          cursor: 'pointer',
          fills: sentTotal > 0 ? ['#34d399', '#94a3b8', '#f87171'] : ['#334155'],
          strokes: ['transparent'],
          highlightStyle: {
            item: { fillOpacity: 0.85 },
          },
        },
      ],
      legend: {
        enabled: sentTotal > 0,
        position: 'bottom',
        spacing: 12,
      },
    } as unknown as AgChartOptions;

    this.activityChartOptions = {
      theme,
      background: { fill: 'transparent' },
      padding: { top: 12, right: 12, bottom: 12, left: 12 },
      seriesArea: { clip: true },
      tooltip: tooltipChart,
      highlight: { range: 'node' },
      data: s.calls_per_day.map((d) => ({
        day: d.date.slice(5),
        count: Number(d.count) || 0,
      })),
      series: [
        {
          type: 'line',
          xKey: 'day',
          yKey: 'count',
          xName: 'Date',
          yName: 'Uploads',
          stroke: '#0ea5e9',
          strokeWidth: 2,
          marker: {
            enabled: true,
            fill: '#7dd3fc',
            size: 6,
            strokeWidth: 0,
            itemStyler: (params: { highlighted?: boolean }) => ({
              size: params.highlighted ? 9 : 6,
              fill: params.highlighted ? '#f8fafc' : '#7dd3fc',
            }),
          },
          highlightStyle: {
            series: { strokeWidth: 3, dimOpacity: 0.85 },
          },
        },
      ],
      axes: [
        {
          type: 'category',
          position: 'bottom',
          label: { color: labelColor },
          crosshair,
        },
        {
          type: 'number',
          position: 'left',
          min: 0,
          nice: true,
          label: { color: labelColor },
          crosshair,
        },
      ],
    } as unknown as AgChartOptions;

    const scoreRows = s.score_distribution.filter((x) => x.range !== 'unknown');
    const scorePad = this.barCategoryAxisPadding(scoreRows.length || 1);
    this.scoreChartOptions = {
      theme,
      background: { fill: 'transparent' },
      padding: { top: 12, right: 12, bottom: 12, left: 12 },
      seriesArea: { clip: true },
      tooltip: tooltipChart,
      highlight: { range: 'node' },
      data: scoreRows.length
        ? scoreRows.map((r) => ({ range: r.range, count: Number(r.count) || 0 }))
        : [{ range: '—', count: 0 }],
      series: [
        {
          type: 'bar',
          xKey: 'range',
          yKey: 'count',
          xName: 'Score band',
          yName: 'Calls',
          fill: '#0284c7',
          strokeWidth: 0,
          cornerRadius: 6,
          cursor: 'pointer',
          itemStyler: (params: { highlighted?: boolean }) => ({
            fill: params.highlighted ? '#38bdf8' : '#0284c7',
          }),
          highlightStyle: {
            item: { strokeWidth: 0 },
          },
        },
      ],
      axes: [
        {
          type: 'category',
          position: 'bottom',
          label: { color: labelColor },
          paddingInner: scorePad.paddingInner,
          paddingOuter: scorePad.paddingOuter,
          crosshair,
        },
        {
          type: 'number',
          position: 'left',
          min: 0,
          nice: true,
          label: { color: labelColor },
          crosshair,
        },
      ],
    } as unknown as AgChartOptions;

    const statusRows = s.status_breakdown;
    const statusPad = this.barCategoryAxisPadding(statusRows.length || 1);
    this.statusChartOptions = {
      theme,
      background: { fill: 'transparent' },
      padding: { top: 12, right: 12, bottom: 12, left: 12 },
      seriesArea: { clip: true },
      tooltip: tooltipChart,
      highlight: { range: 'node' },
      data: statusRows.map((r) => ({
        status: r.status,
        count: Number(r.count) || 0,
      })),
      series: [
        {
          type: 'bar',
          xKey: 'status',
          yKey: 'count',
          xName: 'Status',
          yName: 'Calls',
          fill: '#22d3ee',
          strokeWidth: 0,
          cornerRadius: 6,
          cursor: 'pointer',
          itemStyler: (params: { highlighted?: boolean }) => ({
            fill: params.highlighted ? '#67e8f9' : '#22d3ee',
          }),
          highlightStyle: {
            item: { strokeWidth: 0 },
          },
        },
      ],
      axes: [
        {
          type: 'category',
          position: 'bottom',
          label: { color: labelColor },
          paddingInner: statusPad.paddingInner,
          paddingOuter: statusPad.paddingOuter,
          crosshair,
        },
        {
          type: 'number',
          position: 'left',
          min: 0,
          nice: true,
          label: { color: labelColor },
          crosshair,
        },
      ],
    } as unknown as AgChartOptions;
  }

  private barCategoryAxisPadding(categoryCount: number): { paddingInner: number; paddingOuter: number } {
    if (categoryCount <= 1) {
      return { paddingInner: 0.35, paddingOuter: 0.42 };
    }
    if (categoryCount === 2) {
      return { paddingInner: 0.45, paddingOuter: 0.26 };
    }
    return { paddingInner: 0.35, paddingOuter: 0.2 };
  }
}
