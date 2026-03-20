import {
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  ViewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import {
  CallsService,
  CallDetail,
  CustomerAgentQaPair,
  TranscriptSegment,
} from '../../core/services/calls.service';
import { CallProcessingQueueService } from '../../core/services/call-processing-queue.service';
import { ScoreGaugeComponent } from '../../shared/components/score-gauge/score-gauge.component';
import { SentimentBadgeComponent } from '../../shared/components/sentiment-badge/sentiment-badge.component';
import { UploadModalComponent } from '../../shared/components/upload-modal/upload-modal.component';
import { environment } from '../../../environments/environment';
import { of, Subject } from 'rxjs';
import { switchMap, takeUntil } from 'rxjs/operators';

type QuestionnaireItem = NonNullable<CallDetail['questionnaire_coverage']>[number];

@Component({
  selector: 'app-call-detail',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    ScoreGaugeComponent,
    SentimentBadgeComponent,
    UploadModalComponent,
  ],
  template: `
    <div class="call-detail-container">
      <button class="back-btn" (click)="goBack()">← All Calls</button>

      <div *ngIf="isLoading" class="loading-state">
        <div class="skeleton-card glass-card" *ngFor="let i of [1, 2, 3]"></div>
      </div>

      <div *ngIf="error" class="error-state glass-card">
        <h2>Error</h2>
        <p>{{ error }}</p>
        <button class="btn-primary" (click)="loadCall()">Retry</button>
      </div>

      <section
        class="failure-log glass-card"
        *ngIf="!isLoading && !error && call && call.status === 'failed'"
      >
        <div class="failure-log-head">
          <h2 class="failure-log-title">Analysis failed</h2>
          <span class="failure-badge">Pipeline error</span>
        </div>
        <p class="failure-log-lead">
          The AI pipeline stopped before saving results. The log below may include API errors, validation
          messages, and a stack trace for debugging.
        </p>
        <pre class="failure-pre" #failurePre>{{
          call.failure_reason ||
            'No error details were stored for this run. Apply the latest database migration (failure_reason column) and retry the analysis.'
        }}</pre>
        <div class="failure-log-actions">
          <button type="button" class="btn-secondary" (click)="copyFailureLog(failurePre)">Copy log</button>
          <button
            type="button"
            class="btn-primary"
            (click)="retryAnalysisFromDetail()"
            [disabled]="detailRetryBusy"
          >
            {{ detailRetryBusy ? 'Starting…' : 'Re-run analysis' }}
          </button>
        </div>
        <p class="copy-hint" *ngIf="copyConfirmMsg">{{ copyConfirmMsg }}</p>
      </section>

      <nav class="detail-toc glass-card" *ngIf="!isLoading && !error && call">
        <span class="toc-label">On this page</span>
        <a href="#s-summary" (click)="scrollTo($event, 's-summary')">Summary</a>
        <a href="#s-coaching" (click)="scrollTo($event, 's-coaching')">Coaching</a>
        <a href="#s-agent" (click)="scrollTo($event, 's-agent')">Agent scores</a>
        <a href="#s-topics" (click)="scrollTo($event, 's-topics')">Topics &amp; actions</a>
        <a href="#s-transcript" (click)="scrollTo($event, 's-transcript')">Transcript</a>
        <a href="#s-qa" *ngIf="call.customer_qa_pairs?.length" (click)="scrollTo($event, 's-qa')">Q&amp;A</a>
        <a href="#s-discovery" *ngIf="call.questionnaire_coverage" (click)="scrollTo($event, 's-discovery')">Discovery</a>
      </nav>

      <div *ngIf="!isLoading && !error && call" class="detail-layout">
        <!-- Left Sidebar -->
        <aside class="sidebar glass-card">
          <h3 class="file-name" [title]="call.file_name">{{ call.file_name }}</h3>
          <p class="upload-date">{{ formatDate(call.created_at) }}</p>
          <p class="ai-disclaimer">
            AI-generated summary, scores, and speaker labels are estimates. Always verify against the recording.
          </p>

          <div class="status-section">
            <span class="status-badge" [ngClass]="'status-' + call.status">
              {{ call.status }}
            </span>
          </div>

          <div class="audio-player" *ngIf="call.file_path">
            <audio
              #audioPlayer
              controls
              [src]="getAudioUrl(call.file_path)"
              (timeupdate)="onAudioTimeUpdate()"
              (loadedmetadata)="onAudioLoaded()"
            ></audio>
            <div class="playback-rate">
              <label for="pb-rate">Playback speed</label>
              <select
                id="pb-rate"
                class="playback-select"
                [(ngModel)]="playbackRate"
                (ngModelChange)="applyPlaybackRate()"
              >
                <option [ngValue]="0.75">0.75×</option>
                <option [ngValue]="1">1×</option>
                <option [ngValue]="1.25">1.25×</option>
                <option [ngValue]="1.5">1.5×</option>
              </select>
            </div>
          </div>

          <div class="score-section">
            <h4>Overall Score</h4>
            <app-score-gauge
              [score]="call.overall_score"
              [max]="10"
            ></app-score-gauge>
          </div>

          <div class="sentiment-section">
            <h4>Sentiment</h4>
            <app-sentiment-badge [sentiment]="call.sentiment"></app-sentiment-badge>
          </div>

          <div class="talk-time-section" *ngIf="call.agent_talk_percentage !== null">
            <h4>Talk Time</h4>
            <div class="talk-time-bar">
              <div class="talk-time-item">
                <span class="talk-time-label">Agent</span>
                <div class="talk-time-visual">
                  <div
                    class="talk-time-fill agent"
                    [style.width.%]="call.agent_talk_percentage"
                  ></div>
                  <span class="talk-time-percentage">{{ call.agent_talk_percentage }}%</span>
                </div>
              </div>
              <div class="talk-time-item">
                <span class="talk-time-label">Customer</span>
                <div class="talk-time-visual">
                  <div
                    class="talk-time-fill customer"
                    [style.width.%]="call.customer_talk_percentage"
                  ></div>
                  <span class="talk-time-percentage">{{ call.customer_talk_percentage }}%</span>
                </div>
              </div>
            </div>
          </div>

          <div class="review-panel">
            <h4>Reviewer</h4>
            <label class="review-check">
              <input
                type="checkbox"
                [ngModel]="!!call.reviewed_at"
                (ngModelChange)="setReviewed($event)"
                [disabled]="reviewSaving"
              />
              Mark as reviewed
            </label>
            <textarea
              class="review-notes"
              rows="5"
              [(ngModel)]="reviewNotesDraft"
              (blur)="saveReviewNotes()"
              placeholder="Coaching notes (saved on blur)…"
              [disabled]="reviewSaving"
            ></textarea>
            <p class="keyboard-hint">Shortcuts: Space play/pause · ← / → skip 10s (when not typing)</p>
          </div>
        </aside>

        <!-- Right Main Content -->
        <main class="main-content">
          <!-- Call Summary -->
          <section id="s-summary" class="section glass-card">
            <h2>AI Summary</h2>
            <p class="summary-text">{{ call.summary || 'No summary available' }}</p>
          </section>

          <!-- Coaching: observations first for reviewer skim -->
          <div class="two-column" id="s-coaching" *ngIf="call.positive_observations || call.negative_observations">
            <section class="section glass-card glass-card-green" *ngIf="call.positive_observations?.length">
              <h2 class="positive-header">✓ What Went Well</h2>
              <ul class="observations-list">
                <li *ngFor="let obs of call.positive_observations">{{ obs }}</li>
              </ul>
            </section>

            <section class="section glass-card glass-card-red" *ngIf="call.negative_observations?.length">
              <h2 class="negative-header">⚠ Areas to Improve</h2>
              <ul class="observations-list">
                <li *ngFor="let obs of call.negative_observations">{{ obs }}</li>
              </ul>
            </section>
          </div>

          <!-- Agent Performance -->
          <section id="s-agent" class="section glass-card" *ngIf="call.agent_scores">
            <h2>Agent Performance Scores</h2>
            <div class="score-bars">
              <div
                *ngFor="let score of getAgentScoresArray()"
                class="score-bar-item"
              >
                <div class="score-bar-label">
                  <span>{{ score.label }}</span>
                  <span class="score-value">{{ score.value }}/10</span>
                </div>
                <div class="score-bar">
                  <div
                    class="score-bar-fill"
                    [style.width.%]="(score.value / 10) * 100"
                    [ngClass]="getScoreColorClass(score.value)"
                  ></div>
                </div>
              </div>
            </div>
          </section>

          <div id="s-topics" class="two-column">
            <section class="section glass-card" *ngIf="call.keywords">
              <h2>Key Topics</h2>
              <div class="keywords-list">
                <span
                  *ngFor="let keyword of call.keywords"
                  class="keyword-pill"
                >
                  {{ keyword }}
                </span>
              </div>
            </section>

            <section class="section glass-card" *ngIf="call.action_items">
              <h2>Follow-Up Actions</h2>
              <ul class="action-items-list">
                <li *ngFor="let item of call.action_items" class="action-item">
                  <span class="action-icon">☑</span>
                  {{ item }}
                </li>
              </ul>
            </section>
          </div>

          <!-- Transcript + timeline (timed segments; click to seek) -->
          <section
            id="s-transcript"
            class="section glass-card transcript-section"
            *ngIf="call.transcript_segments?.length || call.transcript"
          >
            <div class="transcript-header">
              <h2>Transcript</h2>
              <p class="transcript-hint" *ngIf="call.transcript_segments?.length">
                Click a line or the timeline to jump in the audio. Agent vs customer is AI-estimated.
              </p>
            </div>

            <div class="timeline-wrap" *ngIf="call.transcript_segments?.length">
              <div class="timeline-labels">
                <span>{{ formatTs(0) }}</span>
                <span>{{ formatTs(timelineTotalSec) }}</span>
              </div>
              <div
                class="timeline-bar"
                role="slider"
                [attr.aria-label]="'Call timeline, ' + formatTs(timelineTotalSec) + ' total'"
              >
                <button
                  type="button"
                  class="timeline-seg"
                  *ngFor="let seg of call.transcript_segments; let i = index"
                  [class.agent]="seg.speaker === 'agent'"
                  [class.customer]="seg.speaker === 'customer'"
                  [class.active-seg]="activeSegmentIndex === i"
                  [class.discovery-hint]="discoverySegmentHints.has(i)"
                  [style.width.%]="segmentWidthPercent(seg)"
                  (click)="seekToSegment(seg, i)"
                  [title]="
                    (discoverySegmentHints.has(i) ? 'Linked to discovery topic · ' : '') +
                    speakerLabel(seg.speaker) + ' · ' + formatTs(seg.start) + ' – ' + formatTs(seg.end)
                  "
                ></button>
              </div>
              <div class="timeline-scrub-wrap">
                <input
                  type="range"
                  class="timeline-scrub"
                  min="0"
                  [max]="scrubMax"
                  step="0.1"
                  [value]="currentAudioTime"
                  [style.--scrub-progress]="scrubProgressPercent + '%'"
                  (input)="onScrub($event)"
                  aria-label="Seek position in call recording"
                />
              </div>
              <div class="timeline-legend">
                <span><i class="dot agent"></i> Agent</span>
                <span><i class="dot customer"></i> Customer</span>
              </div>
            </div>

            <div class="transcript-lines" *ngIf="call.transcript_segments?.length; else plainTranscript">
              <button
                type="button"
                class="transcript-line"
                *ngFor="let seg of call.transcript_segments; let i = index"
                [attr.id]="'transcript-line-' + i"
                [class.agent]="seg.speaker === 'agent'"
                [class.customer]="seg.speaker === 'customer'"
                [class.active-line]="activeSegmentIndex === i"
                [class.discovery-line-hint]="discoverySegmentHints.has(i)"
                (click)="seekToSegment(seg, i)"
              >
                <span class="line-meta">
                  <span class="speaker-pill" [class.agent]="seg.speaker === 'agent'" [class.customer]="seg.speaker === 'customer'">
                    {{ speakerLabel(seg.speaker) }}
                  </span>
                  <span class="line-time">{{ formatTs(seg.start) }} – {{ formatTs(seg.end) }}</span>
                </span>
                <span class="line-text">{{ seg.text }}</span>
              </button>
            </div>
            <ng-template #plainTranscript>
              <p class="plain-transcript">{{ call.transcript }}</p>
            </ng-template>
          </section>

          <!-- Customer Q&A (from transcript analysis) -->
          <section id="s-qa" class="section glass-card qa-section" *ngIf="call.customer_qa_pairs?.length">
            <h2>Customer questions &amp; agent replies</h2>
            <p class="qa-intro" *ngIf="call.transcript_segments?.length">
              Identified from the transcript. Use the buttons to jump to that moment in the audio and transcript.
            </p>
            <p class="qa-intro" *ngIf="!call.transcript_segments?.length">
              Identified from the call transcript.
            </p>
            <div class="qa-list">
              <div class="qa-pair" *ngFor="let qa of call.customer_qa_pairs">
                <div class="qa-row qa-customer">
                  <span class="qa-label">Customer</span>
                  <p class="qa-text">{{ qa.customer_question }}</p>
                  <button
                    type="button"
                    class="btn-jump-qa"
                    *ngIf="canPlayQaPart(qa, 'question')"
                    (click)="jumpQaPart(qa, 'question')"
                  >
                    ▶ Play in transcript
                  </button>
                </div>
                <div class="qa-row qa-agent">
                  <span class="qa-label">Agent</span>
                  <p class="qa-text">{{ qa.agent_reply }}</p>
                  <button
                    type="button"
                    class="btn-jump-qa"
                    *ngIf="canPlayQaPart(qa, 'reply')"
                    (click)="jumpQaPart(qa, 'reply')"
                  >
                    ▶ Play in transcript
                  </button>
                </div>
              </div>
            </div>
          </section>

          <!-- Discovery Questionnaire (linked to transcript / timeline) -->
          <section id="s-discovery" class="section glass-card questionnaire-section" *ngIf="call.questionnaire_coverage">
            <h2>Discovery Questions Coverage</h2>
            <p class="questionnaire-intro" *ngIf="call.transcript_segments?.length">
              Topics marked as covered can jump to the matching moment in the transcript and timeline.
            </p>
            <div class="questionnaire-list">
              <div
                *ngFor="let item of call.questionnaire_coverage"
                class="questionnaire-item"
                [class.questionnaire-item--linked]="canJumpToQuestion(item)"
              >
                <span class="question-icon" [ngClass]="item.asked ? 'asked' : 'not-asked'">
                  {{ item.asked ? '✅' : '❌' }}
                </span>
                <div class="question-body">
                  <span class="question-text">{{ item.question }}</span>
                  <p class="evidence-snippet" *ngIf="item.evidence_snippet">{{ item.evidence_snippet }}</p>
                  <button
                    type="button"
                    class="btn-jump-transcript"
                    *ngIf="item.asked && call.transcript_segments?.length && canJumpToQuestion(item)"
                    (click)="jumpQuestionToTranscript(item); $event.stopPropagation()"
                  >
                    ▶ Play in transcript
                  </button>
                  <span
                    class="no-link-hint"
                    *ngIf="item.asked && call.transcript_segments?.length && !canJumpToQuestion(item)"
                  >
                    No exact segment match — check transcript manually.
                  </span>
                </div>
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>

    <app-upload-modal *ngIf="showUploadModal" (closed)="closeUpload($event)"></app-upload-modal>
  `,
  styles: [`
    .call-detail-container {
      max-width: 1400px;
      margin: 0 auto;
      padding: 24px;
    }

    .detail-toc {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px 14px;
      padding: 14px 18px;
      margin-bottom: 20px;
    }

    .toc-label {
      font-size: 12px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-muted);
      margin-right: 4px;
    }

    .detail-toc a {
      font-size: 13px;
      font-weight: 600;
      color: #bae6fd;
      text-decoration: none;
      padding: 4px 8px;
      border-radius: var(--radius-sm);
      transition: background 0.15s ease;
    }

    .detail-toc a:hover {
      background: rgba(var(--accent-rgb), 0.15);
    }

    .ai-disclaimer {
      font-size: 12px;
      line-height: 1.45;
      color: var(--text-muted);
      margin: 0 0 16px;
      padding: 10px 12px;
      background: rgba(255, 255, 255, 0.04);
      border-radius: var(--radius-sm);
      border-left: 3px solid rgba(250, 204, 21, 0.55);
    }

    .playback-rate {
      display: flex;
      align-items: center;
      gap: 10px;
      margin-top: 10px;
    }

    .playback-rate label {
      font-size: 12px;
      color: var(--text-secondary);
      font-weight: 600;
    }

    .playback-select {
      padding: 6px 10px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--glass-border);
      background: var(--glass-bg-strong);
      color: var(--text-primary);
      font-size: 13px;
    }

    .review-panel {
      margin-top: 20px;
      padding-top: 20px;
      border-top: 1px solid var(--glass-border);
    }

    .review-panel h4 {
      font-size: 13px;
      font-weight: 600;
      color: var(--text-secondary);
      margin: 0 0 10px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }

    .review-check {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 14px;
      color: var(--text-primary);
      margin-bottom: 12px;
      cursor: pointer;
    }

    .review-notes {
      width: 100%;
      box-sizing: border-box;
      padding: 12px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--glass-border);
      background: var(--glass-bg-strong);
      color: var(--text-primary);
      font-size: 13px;
      line-height: 1.5;
      resize: vertical;
      font-family: inherit;
    }

    .keyboard-hint {
      font-size: 11px;
      color: var(--text-muted);
      margin: 8px 0 0;
    }

    .back-btn {
      background: var(--glass-bg-strong);
      border: 1px solid var(--glass-border);
      border-radius: var(--radius-sm);
      color: var(--text-primary);
      padding: 8px 16px;
      cursor: pointer;
      margin-bottom: 24px;
      transition: var(--transition);
      font-size: 14px;
    }

    .back-btn:hover {
      background: var(--glass-bg-hover);
      border-color: var(--glass-border-hover);
    }

    .failure-log {
      margin-bottom: 20px;
      padding: 20px 22px;
      border: 1px solid rgba(248, 113, 113, 0.45);
      background: linear-gradient(
        145deg,
        rgba(248, 113, 113, 0.12) 0%,
        rgba(255, 255, 255, 0.03) 100%
      );
    }

    .failure-log-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
      margin-bottom: 10px;
    }

    .failure-log-title {
      margin: 0;
      font-size: 18px;
      font-weight: 650;
      color: #fecaca;
    }

    .failure-badge {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      padding: 4px 10px;
      border-radius: var(--radius-pill);
      background: rgba(248, 113, 113, 0.2);
      color: #fecaca;
      border: 1px solid rgba(248, 113, 113, 0.35);
    }

    .failure-log-lead {
      margin: 0 0 14px;
      font-size: 13px;
      line-height: 1.5;
      color: var(--text-secondary);
    }

    .failure-pre {
      margin: 0 0 16px;
      padding: 14px 16px;
      max-height: 320px;
      overflow: auto;
      border-radius: var(--radius-sm);
      background: rgba(0, 0, 0, 0.35);
      border: 1px solid var(--glass-border);
      color: #fecaca;
      font-size: 12px;
      line-height: 1.45;
      white-space: pre-wrap;
      word-break: break-word;
      font-family: ui-monospace, 'Cascadia Code', 'Segoe UI Mono', Menlo, monospace;
    }

    .failure-log-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      align-items: center;
    }

    .copy-hint {
      margin: 10px 0 0;
      font-size: 12px;
      color: var(--success);
    }

    .loading-state,
    .error-state {
      padding: 48px;
      text-align: center;
    }

    .skeleton-card {
      height: 200px;
      margin-bottom: 24px;
      animation: pulse 1.5s ease-in-out infinite;
    }

    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.5; }
    }

    .error-state h2 {
      color: var(--danger);
      margin-bottom: 16px;
    }

    .detail-layout {
      display: grid;
      grid-template-columns: 30% 1fr;
      gap: 24px;
    }

    .sidebar {
      position: sticky;
      top: 100px;
      height: fit-content;
    }

    .file-name {
      font-size: 16px;
      font-weight: 600;
      color: var(--text-primary);
      margin-bottom: 8px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .upload-date {
      font-size: 14px;
      color: var(--text-secondary);
      margin-bottom: 16px;
    }

    .status-section {
      margin-bottom: 24px;
    }

    .status-badge {
      display: inline-block;
      padding: 6px 12px;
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

    .audio-player {
      margin-bottom: 24px;
    }

    .audio-player audio {
      width: 100%;
    }

    .score-section,
    .sentiment-section,
    .talk-time-section {
      margin-bottom: 24px;
    }

    .score-section h4,
    .sentiment-section h4,
    .talk-time-section h4 {
      font-size: 14px;
      font-weight: 600;
      color: var(--text-secondary);
      margin-bottom: 12px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }

    .talk-time-bar {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .talk-time-item {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .talk-time-label {
      font-size: 12px;
      color: var(--text-secondary);
      font-weight: 500;
    }

    .talk-time-visual {
      position: relative;
      height: 24px;
      background: var(--glass-bg-strong);
      border-radius: var(--radius-sm);
      overflow: hidden;
    }

    .talk-time-fill {
      height: 100%;
      transition: width 0.3s ease;
    }

    .talk-time-fill.agent {
      background: var(--accent-gradient);
    }

    .talk-time-fill.customer {
      background: var(--info);
    }

    .talk-time-percentage {
      position: absolute;
      right: 8px;
      top: 50%;
      transform: translateY(-50%);
      font-size: 12px;
      font-weight: 600;
      color: white;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.3);
    }

    .main-content {
      display: flex;
      flex-direction: column;
      gap: 24px;
    }

    .section {
      padding: 24px;
      scroll-margin-top: 108px;
    }

    .section h2 {
      font-size: 18px;
      font-weight: 600;
      color: var(--text-primary);
      margin-bottom: 16px;
    }

    .summary-text {
      color: var(--text-primary);
      line-height: 1.6;
    }

    .transcript-section .transcript-header {
      margin-bottom: 16px;
    }

    .transcript-hint {
      font-size: 13px;
      color: var(--text-secondary);
      margin: 8px 0 0;
      line-height: 1.4;
    }

    .timeline-wrap {
      margin-bottom: 20px;
    }

    .timeline-labels {
      display: flex;
      justify-content: space-between;
      font-size: 11px;
      color: var(--text-muted);
      margin-bottom: 6px;
    }

    .timeline-bar {
      display: flex;
      width: 100%;
      height: 28px;
      border-radius: var(--radius-sm);
      overflow: hidden;
      border: 1px solid var(--glass-border);
      background: var(--glass-bg-strong);
    }

    .timeline-seg {
      border: none;
      padding: 0;
      margin: 0;
      cursor: pointer;
      min-width: 2px;
      flex-shrink: 0;
      box-sizing: border-box;
      transition: filter 0.15s ease, box-shadow 0.15s ease;
    }

    .timeline-seg.agent {
      background: linear-gradient(
        180deg,
        rgba(var(--accent-rgb), 0.85),
        rgba(var(--accent-rgb), 0.45)
      );
    }

    .timeline-seg.customer {
      background: linear-gradient(180deg, rgba(20, 184, 166, 0.85), rgba(20, 184, 166, 0.45));
    }

    .timeline-seg:hover {
      filter: brightness(1.15);
    }

    .timeline-seg.active-seg {
      box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.85);
    }

    .timeline-scrub-wrap {
      margin-top: 8px;
      padding: 8px 2px 4px;
      border-radius: var(--radius-sm);
      transition: background 0.2s ease;
    }

    .timeline-scrub-wrap:hover {
      background: rgba(255, 255, 255, 0.03);
    }

    .timeline-scrub {
      -webkit-appearance: none;
      appearance: none;
      width: 100%;
      height: 28px;
      margin: 0;
      background: transparent;
      cursor: pointer;
      --scrub-progress: 0%;
    }

    .timeline-scrub:focus {
      outline: none;
    }

    .timeline-scrub:focus-visible {
      outline: 2px solid rgba(var(--accent-rgb), 0.55);
      outline-offset: 6px;
      border-radius: 4px;
    }

    .timeline-scrub::-webkit-slider-runnable-track {
      height: 10px;
      border-radius: 999px;
      background: linear-gradient(
        to right,
        rgba(var(--accent-rgb), 0.95) 0%,
        rgba(6, 182, 212, 0.75) var(--scrub-progress),
        rgba(255, 255, 255, 0.09) var(--scrub-progress),
        rgba(255, 255, 255, 0.09) 100%
      );
      box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.4);
    }

    .timeline-scrub::-webkit-slider-thumb {
      -webkit-appearance: none;
      appearance: none;
      width: 20px;
      height: 20px;
      margin-top: -5px;
      border-radius: 50%;
      background: linear-gradient(155deg, #f0f9ff 0%, var(--accent) 55%, #0369a1 100%);
      border: 2px solid rgba(255, 255, 255, 0.95);
      box-shadow:
        0 2px 10px rgba(0, 0, 0, 0.5),
        0 0 0 1px rgba(var(--accent-rgb), 0.35),
        0 0 20px rgba(var(--accent-rgb), 0.25);
      transition: transform 0.18s ease, box-shadow 0.18s ease, filter 0.18s ease;
    }

    .timeline-scrub:hover::-webkit-slider-thumb {
      transform: scale(1.14);
      filter: brightness(1.08);
      box-shadow:
        0 4px 16px rgba(14, 165, 233, 0.45),
        0 0 0 1px rgba(255, 255, 255, 0.55),
        0 0 24px rgba(var(--accent-rgb), 0.4);
    }

    .timeline-scrub:active::-webkit-slider-thumb {
      transform: scale(1.06);
      box-shadow:
        0 2px 8px rgba(0, 0, 0, 0.55),
        0 0 0 2px rgba(255, 255, 255, 0.45);
    }

    .timeline-scrub::-moz-range-track {
      height: 10px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.09);
      box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.4);
    }

    .timeline-scrub::-moz-range-progress {
      height: 10px;
      border-radius: 999px;
      background: linear-gradient(
        to right,
        rgba(var(--accent-rgb), 0.95),
        rgba(6, 182, 212, 0.75)
      );
    }

    .timeline-scrub::-moz-range-thumb {
      width: 18px;
      height: 18px;
      border: none;
      border-radius: 50%;
      background: linear-gradient(155deg, #f0f9ff 0%, var(--accent) 55%, #0369a1 100%);
      box-shadow:
        0 2px 10px rgba(0, 0, 0, 0.5),
        0 0 0 2px rgba(255, 255, 255, 0.92),
        0 0 18px rgba(var(--accent-rgb), 0.28);
      transition: transform 0.18s ease, box-shadow 0.18s ease, filter 0.18s ease;
    }

    .timeline-scrub:hover::-moz-range-thumb {
      transform: scale(1.12);
      filter: brightness(1.08);
    }

    .timeline-legend {
      display: flex;
      gap: 20px;
      margin-top: 8px;
      font-size: 12px;
      color: var(--text-secondary);
    }

    .timeline-legend .dot {
      display: inline-block;
      width: 10px;
      height: 10px;
      border-radius: 2px;
      margin-right: 6px;
      vertical-align: middle;
    }

    .timeline-legend .dot.agent {
      background: rgba(var(--accent-rgb), 0.9);
    }

    .timeline-legend .dot.customer {
      background: rgba(20, 184, 166, 0.9);
    }

    .transcript-lines {
      display: flex;
      flex-direction: column;
      gap: 8px;
      max-height: 420px;
      overflow-y: auto;
      padding-right: 6px;
      scrollbar-width: thin;
      scrollbar-color: rgba(var(--accent-rgb), 0.5) rgba(255, 255, 255, 0.06);
    }

    .transcript-lines::-webkit-scrollbar {
      width: 9px;
    }

    .transcript-lines::-webkit-scrollbar-track {
      background: rgba(255, 255, 255, 0.04);
      border-radius: 999px;
      margin: 4px 0;
    }

    .transcript-lines::-webkit-scrollbar-thumb {
      background: linear-gradient(
        180deg,
        rgba(var(--accent-rgb), 0.75) 0%,
        rgba(20, 184, 166, 0.45) 100%
      );
      border-radius: 999px;
      border: 2px solid rgba(10, 10, 20, 0.85);
      background-clip: padding-box;
      min-height: 36px;
    }

    .transcript-lines::-webkit-scrollbar-thumb:hover {
      background: linear-gradient(
        180deg,
        rgba(var(--accent-rgb), 0.95) 0%,
        rgba(20, 184, 166, 0.65) 100%
      );
      border-color: rgba(10, 10, 20, 0.7);
    }

    .transcript-line {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 6px;
      text-align: left;
      width: 100%;
      padding: 12px 14px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--glass-border);
      background: var(--glass-bg);
      color: var(--text-primary);
      cursor: pointer;
      transition: var(--transition);
      font-family: inherit;
    }

    .transcript-line:hover {
      border-color: var(--glass-border-hover);
      background: var(--glass-bg-hover);
    }

    .transcript-line.active-line {
      border-color: rgba(var(--accent-rgb), 0.55);
      box-shadow: 0 0 0 1px rgba(var(--accent-rgb), 0.22);
    }

    .line-meta {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }

    .speaker-pill {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      padding: 3px 10px;
      border-radius: var(--radius-pill);
    }

    .speaker-pill.agent {
      background: rgba(var(--accent-rgb), 0.22);
      color: #7dd3fc;
    }

    .speaker-pill.customer {
      background: rgba(20, 184, 166, 0.25);
      color: #5eead4;
    }

    .line-time {
      font-size: 12px;
      color: var(--text-muted);
      font-variant-numeric: tabular-nums;
    }

    .line-text {
      font-size: 14px;
      line-height: 1.55;
      color: var(--text-primary);
    }

    .plain-transcript {
      white-space: pre-wrap;
      line-height: 1.6;
      color: var(--text-primary);
      font-size: 14px;
    }

    .qa-section .qa-intro {
      font-size: 13px;
      color: var(--text-secondary);
      margin: -8px 0 16px;
      line-height: 1.45;
    }

    .qa-list {
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .qa-pair {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 14px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--glass-border);
      background: var(--glass-bg-strong);
    }

    .qa-row {
      display: flex;
      flex-direction: column;
      gap: 8px;
      align-items: flex-start;
    }

    .qa-label {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-muted);
    }

    .qa-customer .qa-label {
      color: #5eead4;
    }

    .qa-agent .qa-label {
      color: #7dd3fc;
    }

    .qa-text {
      margin: 0;
      font-size: 14px;
      line-height: 1.55;
      color: var(--text-primary);
    }

    .btn-jump-qa {
      align-self: flex-start;
      background: rgba(var(--accent-rgb), 0.18);
      border: 1px solid rgba(var(--accent-rgb), 0.42);
      color: #bae6fd;
      font-size: 12px;
      font-weight: 600;
      padding: 6px 12px;
      border-radius: var(--radius-pill);
      cursor: pointer;
      transition: var(--transition);
    }

    .btn-jump-qa:hover {
      background: rgba(var(--accent-rgb), 0.3);
      border-color: rgba(var(--accent-rgb), 0.55);
    }

    .score-bars {
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .score-bar-item {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .score-bar-label {
      display: flex;
      justify-content: space-between;
      font-size: 14px;
      color: var(--text-primary);
    }

    .score-value {
      font-weight: 600;
      color: var(--text-secondary);
    }

    .score-bar {
      height: 8px;
      background: var(--glass-bg-strong);
      border-radius: var(--radius-pill);
      overflow: hidden;
    }

    .score-bar-fill {
      height: 100%;
      transition: width 0.3s ease;
      border-radius: var(--radius-pill);
    }

    .score-bar-fill.high {
      background: var(--success);
    }

    .score-bar-fill.medium {
      background: var(--warning);
    }

    .score-bar-fill.low {
      background: var(--danger);
    }

    .questionnaire-section .questionnaire-intro {
      font-size: 13px;
      color: var(--text-secondary);
      margin: -8px 0 16px;
      line-height: 1.45;
    }

    .questionnaire-list {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .questionnaire-item {
      display: flex;
      align-items: flex-start;
      gap: 12px;
      padding: 12px;
      background: var(--glass-bg-strong);
      border-radius: var(--radius-sm);
      border: 1px solid transparent;
      transition: border-color 0.2s ease;
    }

    .questionnaire-item--linked {
      border-color: rgba(var(--accent-rgb), 0.32);
    }

    .question-body {
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 8px;
      min-width: 0;
    }

    .question-icon {
      font-size: 18px;
      flex-shrink: 0;
      line-height: 1.4;
    }

    .question-icon.asked {
      color: var(--success);
    }

    .question-icon.not-asked {
      color: var(--danger);
    }

    .question-text {
      color: var(--text-primary);
      font-size: 14px;
      font-weight: 500;
    }

    .evidence-snippet {
      margin: 0;
      font-size: 13px;
      color: var(--text-secondary);
      line-height: 1.45;
      font-style: italic;
      padding-left: 10px;
      border-left: 2px solid rgba(var(--accent-rgb), 0.42);
    }

    .btn-jump-transcript {
      align-self: flex-start;
      background: rgba(var(--accent-rgb), 0.18);
      border: 1px solid rgba(var(--accent-rgb), 0.42);
      color: #bae6fd;
      font-size: 12px;
      font-weight: 600;
      padding: 6px 12px;
      border-radius: var(--radius-pill);
      cursor: pointer;
      transition: var(--transition);
    }

    .btn-jump-transcript:hover {
      background: rgba(var(--accent-rgb), 0.3);
      border-color: rgba(var(--accent-rgb), 0.55);
    }

    .no-link-hint {
      font-size: 12px;
      color: var(--text-muted);
    }

    .timeline-seg.discovery-hint {
      box-shadow: inset 0 -3px 0 rgba(250, 204, 21, 0.85);
    }

    .transcript-line.discovery-line-hint {
      border-color: rgba(250, 204, 21, 0.45);
    }

    .two-column {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 24px;
    }

    #s-coaching,
    #s-topics {
      scroll-margin-top: 108px;
    }

    .keywords-list {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }

    .keyword-pill {
      padding: 6px 14px;
      background: var(--glass-bg-strong);
      border: 1px solid var(--glass-border);
      border-radius: var(--radius-pill);
      font-size: 13px;
      color: var(--text-primary);
    }

    .action-items-list {
      list-style: none;
      padding: 0;
      margin: 0;
    }

    .action-item {
      display: flex;
      align-items: flex-start;
      gap: 12px;
      padding: 12px 0;
      color: var(--text-primary);
      font-size: 14px;
      border-bottom: 1px solid var(--glass-border);
    }

    .action-item:last-child {
      border-bottom: none;
    }

    .action-icon {
      color: var(--accent);
      font-size: 16px;
    }

    .positive-header {
      color: var(--success) !important;
    }

    .negative-header {
      color: var(--danger) !important;
    }

    .observations-list {
      list-style: none;
      padding: 0;
      margin: 0;
    }

    .observations-list li {
      padding: 8px 0;
      color: var(--text-primary);
      font-size: 14px;
      line-height: 1.6;
      padding-left: 20px;
      position: relative;
    }

    .observations-list li::before {
      content: '•';
      position: absolute;
      left: 0;
      color: var(--text-secondary);
    }

    @media (max-width: 1024px) {
      .detail-layout {
        grid-template-columns: 1fr;
      }

      .sidebar {
        position: static;
      }

      .two-column {
        grid-template-columns: 1fr;
      }
    }
  `],
})
export class CallDetailComponent implements OnInit, OnDestroy {
  call: CallDetail | null = null;
  isLoading = false;
  error: string | null = null;
  /** Navbar "Upload Call" dispatches `openUpload` on window; host modal here too (dashboard does the same). */
  showUploadModal = false;

  detailRetryBusy = false;
  copyConfirmMsg = '';

  playbackRate = 1;
  reviewNotesDraft = '';
  reviewSaving = false;

  /** Transcript/timeline segment indices tied to discovery topics (for highlight). */
  discoverySegmentHints = new Set<number>();

  /** Resolved segment indices per discovery question label (rebuilt with each call load). */
  private questionnaireResolvedIndices = new Map<string, number[]>();

  @ViewChild('audioPlayer') audioPlayer?: ElementRef<HTMLAudioElement>;
  activeSegmentIndex: number | null = null;
  currentAudioTime = 0;
  audioDuration = 0;

  private readonly destroy$ = new Subject<void>();

  /** Fallback when API did not store segment_indices (older analyses). */
  private readonly topicKeywordPatterns: Record<string, RegExp[]> = {
    'Budget Discussion': [/budget/i, /\bcost\b/i, /price/i, /afford/i, /payment/i, /quote/i],
    'Timeline Discussion': [/timeline/i, /when (do|you|are)/i, /schedule/i, /deadline/i, /how soon/i],
    'Decision Maker Identification': [
      /decision/i,
      /who (else )?(need|has)/i,
      /stakeholder/i,
      /approve/i,
      /your (manager|boss|director)/i,
    ],
    'Competitor Comparison': [/competitor/i, /competition/i, /\bvs\.?\b/i, /alternative(s)? to/i],
    'Pain Point Discovery': [/pain/i, /problem/i, /struggle/i, /challenge/i, /issue/i, /frustrat/i],
    'Product/Feature Fit': [/feature/i, /\bproduct\b/i, /solution/i, /fit(s)? (your|our)/i],
    'Next Steps Confirmation': [/next step/i, /follow[\s-]?up/i, /I'll (send|email|call)/i, /book/i],
    'Objection Handling': [/objection/i, /concern(ed)?/i, /worried/i, /not sure/i],
  };
  private readonly onOpenUploadFromNavbar = (): void => {
    this.showUploadModal = true;
  };

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private callsService: CallsService,
    private processingQueue: CallProcessingQueueService
  ) {}

  ngOnInit(): void {
    window.addEventListener('openUpload', this.onOpenUploadFromNavbar);
    this.loadCall();
  }

  ngOnDestroy(): void {
    window.removeEventListener('openUpload', this.onOpenUploadFromNavbar);
    this.destroy$.next();
    this.destroy$.complete();
  }

  closeUpload(shouldRefresh = false): void {
    this.showUploadModal = false;
    if (shouldRefresh) {
      setTimeout(() => this.loadCall(), 300);
    }
  }

  copyFailureLog(el: HTMLElement): void {
    const text = el.textContent?.trim() ?? '';
    if (!text) return;
    void navigator.clipboard.writeText(text).then(
      () => {
        this.copyConfirmMsg = 'Copied to clipboard.';
        setTimeout(() => (this.copyConfirmMsg = ''), 2500);
      },
      () => {
        this.copyConfirmMsg = 'Copy failed — select the text and copy manually.';
        setTimeout(() => (this.copyConfirmMsg = ''), 4000);
      }
    );
  }

  retryAnalysisFromDetail(): void {
    if (!this.call || this.call.status !== 'failed' || this.detailRetryBusy) return;
    this.detailRetryBusy = true;
    const id = this.call.id;
    const name = this.call.file_name;
    this.callsService.retryCallAnalysis(id).subscribe({
      next: (res) => {
        this.detailRetryBusy = false;
        if (res.success) {
          this.processingQueue.startTracking(id, name);
          this.loadCall();
        } else {
          alert(res.error || 'Could not start retry');
        }
      },
      error: (err: { error?: { error?: string } }) => {
        this.detailRetryBusy = false;
        alert(err?.error?.error || 'Could not start retry');
      },
    });
  }

  loadCall(): void {
    this.isLoading = true;
    this.error = null;
    this.call = null;

    this.route.paramMap
      .pipe(
        switchMap((params) => {
          const id = params.get('id');
          if (!id) {
            return of<{ success: boolean; data?: CallDetail; error?: string }>({
              success: false,
              error: 'Call ID is required',
            });
          }
          return this.callsService.getCallById(id);
        }),
        takeUntil(this.destroy$)
      )
      .subscribe({
        next: (response) => {
          if (response.success && response.data) {
            this.call = response.data;
            this.reviewNotesDraft = response.data.reviewer_notes ?? '';
            this.error = null;
            this.rebuildDiscoverySegmentHints();
          } else {
            this.error = response.error || 'Call not found';
            this.call = null;
            this.discoverySegmentHints.clear();
            this.questionnaireResolvedIndices.clear();
          }
          this.isLoading = false;
        },
        error: (error: { error?: { error?: string } }) => {
          console.error('Error loading call:', error);
          this.error = error.error?.error ?? 'Failed to load call';
          this.call = null;
          this.discoverySegmentHints.clear();
          this.questionnaireResolvedIndices.clear();
          this.isLoading = false;
        },
      });
  }

  goBack(): void {
    this.router.navigate(['/dashboard']);
  }

  scrollTo(ev: Event, id: string): void {
    ev.preventDefault();
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  applyPlaybackRate(): void {
    const el = this.audioPlayer?.nativeElement;
    if (el) {
      el.playbackRate = this.playbackRate;
    }
  }

  togglePlay(): void {
    const el = this.audioPlayer?.nativeElement;
    if (!el) return;
    if (el.paused) void el.play();
    else el.pause();
  }

  seekDelta(deltaSec: number): void {
    const el = this.audioPlayer?.nativeElement;
    if (!el) return;
    const max =
      Number.isFinite(el.duration) && el.duration > 0 ? el.duration : this.timelineTotalSec;
    el.currentTime = Math.max(0, Math.min(max, el.currentTime + deltaSec));
    this.currentAudioTime = el.currentTime;
    this.onAudioTimeUpdate();
  }

  setReviewed(done: boolean): void {
    if (!this.call) return;
    this.reviewSaving = true;
    this.callsService.patchCallReview(this.call.id, { reviewed: done }).subscribe({
      next: (res) => {
        if (res.success && res.data) {
          this.call = res.data;
          this.reviewNotesDraft = res.data.reviewer_notes ?? '';
        }
        this.reviewSaving = false;
      },
      error: () => {
        this.reviewSaving = false;
        alert('Could not update reviewed status');
      },
    });
  }

  saveReviewNotes(): void {
    if (!this.call) return;
    const prev = this.call.reviewer_notes ?? '';
    if (this.reviewNotesDraft === prev) return;
    this.reviewSaving = true;
    this.callsService
      .patchCallReview(this.call.id, { reviewer_notes: this.reviewNotesDraft })
      .subscribe({
        next: (res) => {
          if (res.success && res.data) {
            this.call = res.data;
            this.reviewNotesDraft = res.data.reviewer_notes ?? '';
          }
          this.reviewSaving = false;
        },
        error: () => {
          this.reviewSaving = false;
          alert('Could not save notes');
        },
      });
  }

  @HostListener('document:keydown', ['$event'])
  onDocKeydown(ev: KeyboardEvent): void {
    if (!this.call || this.isLoading) return;
    const t = ev.target as HTMLElement | null;
    if (
      t &&
      (t.tagName === 'INPUT' ||
        t.tagName === 'TEXTAREA' ||
        t.tagName === 'SELECT' ||
        t.isContentEditable)
    ) {
      return;
    }
    if (ev.code === 'Space') {
      ev.preventDefault();
      this.togglePlay();
    } else if (ev.code === 'ArrowLeft') {
      ev.preventDefault();
      this.seekDelta(-10);
    } else if (ev.code === 'ArrowRight') {
      ev.preventDefault();
      this.seekDelta(10);
    }
  }

  /** Segment indices for a discovery item (stored from AI or keyword fallback). */
  resolveQuestionSegmentIndices(item: QuestionnaireItem): number[] {
    return this.questionnaireResolvedIndices.get(item.question) ?? [];
  }

  canJumpToQuestion(item: QuestionnaireItem): boolean {
    return item.asked && this.resolveQuestionSegmentIndices(item).length > 0;
  }

  jumpQuestionToTranscript(item: QuestionnaireItem): void {
    const indices = this.resolveQuestionSegmentIndices(item);
    if (!this.call?.transcript_segments?.length || indices.length === 0) {
      return;
    }
    const first = indices[0];
    const seg = this.call.transcript_segments[first];
    this.seekToSegment(seg, first);
    setTimeout(() => {
      document.getElementById(`transcript-line-${first}`)?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }, 50);
  }

  canPlayQaPart(qa: CustomerAgentQaPair, part: 'question' | 'reply'): boolean {
    const idx =
      part === 'question'
        ? qa.question_segment_indices?.[0]
        : qa.reply_segment_indices?.[0];
    return (
      idx != null &&
      Number.isFinite(idx) &&
      !!this.call?.transcript_segments?.[idx as number]
    );
  }

  jumpQaPart(qa: CustomerAgentQaPair, part: 'question' | 'reply'): void {
    const idx =
      part === 'question'
        ? qa.question_segment_indices?.[0]
        : qa.reply_segment_indices?.[0];
    if (idx == null || !this.call?.transcript_segments?.[idx]) {
      return;
    }
    const seg = this.call.transcript_segments[idx];
    this.seekToSegment(seg, idx);
    setTimeout(() => {
      document.getElementById(`transcript-line-${idx}`)?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }, 50);
  }

  private guessSegmentIndicesForQuestion(topicLabel: string): number[] {
    const segs = this.call?.transcript_segments;
    if (!segs?.length) {
      return [];
    }
    const patterns = this.topicKeywordPatterns[topicLabel];
    if (!patterns?.length) {
      return [];
    }
    const out: number[] = [];
    for (let i = 0; i < segs.length; i++) {
      const t = segs[i].text;
      if (patterns.some((p) => p.test(t))) {
        out.push(i);
        if (out.length >= 4) {
          break;
        }
      }
    }
    return out;
  }

  private computeQuestionSegmentIndices(item: QuestionnaireItem): number[] {
    const segs = this.call?.transcript_segments;
    if (!segs?.length || !item.asked) {
      return [];
    }
    const fromApi = item.segment_indices?.filter(
      (i) => Number.isFinite(i) && i >= 0 && i < segs.length
    );
    if (fromApi?.length) {
      return [...new Set(fromApi)].sort((a, b) => a - b);
    }
    return this.guessSegmentIndicesForQuestion(item.question);
  }

  private rebuildDiscoverySegmentHints(): void {
    this.discoverySegmentHints.clear();
    this.questionnaireResolvedIndices.clear();
    const cov = this.call?.questionnaire_coverage;
    if (!cov?.length) {
      return;
    }
    for (const item of cov) {
      const indices = this.computeQuestionSegmentIndices(item);
      this.questionnaireResolvedIndices.set(item.question, indices);
      if (item.asked) {
        for (const idx of indices) {
          this.discoverySegmentHints.add(idx);
        }
      }
    }
  }

  /** Total timeline length in seconds (transcript end, file duration, or metadata) */
  get timelineTotalSec(): number {
    const fromSeg = this.call?.transcript_segments?.length
      ? Math.max(...this.call.transcript_segments.map((s) => s.end))
      : 0;
    return Math.max(fromSeg, this.audioDuration || 0, this.call?.duration_seconds || 0, 1);
  }

  get scrubMax(): number {
    return Math.max(this.timelineTotalSec, 1);
  }

  /** 0–100 for styling the scrub track fill (WebKit uses --scrub-progress). */
  get scrubProgressPercent(): number {
    const max = this.scrubMax;
    if (max <= 0) return 0;
    return Math.min(100, Math.max(0, (this.currentAudioTime / max) * 100));
  }

  onAudioLoaded(): void {
    const el = this.audioPlayer?.nativeElement;
    if (el?.duration != null && !Number.isNaN(el.duration) && el.duration > 0) {
      this.audioDuration = el.duration;
    }
    this.applyPlaybackRate();
  }

  onAudioTimeUpdate(): void {
    const el = this.audioPlayer?.nativeElement;
    if (!el) return;
    this.currentAudioTime = el.currentTime;
    const segs = this.call?.transcript_segments;
    if (!segs?.length) {
      return;
    }
    const t = el.currentTime;
    const idx = segs.findIndex((s) => t >= s.start && t < s.end);
    this.activeSegmentIndex = idx >= 0 ? idx : null;
  }

  seekToSegment(seg: TranscriptSegment, index: number): void {
    const el = this.audioPlayer?.nativeElement;
    if (!el) return;
    el.currentTime = Math.max(0, seg.start);
    this.currentAudioTime = el.currentTime;
    this.activeSegmentIndex = index;
    void el.play();
  }

  onScrub(ev: Event): void {
    const el = this.audioPlayer?.nativeElement;
    const input = ev.target as HTMLInputElement;
    const v = parseFloat(input.value);
    if (!el || Number.isNaN(v)) return;
    el.currentTime = v;
    this.currentAudioTime = v;
    this.onAudioTimeUpdate();
  }

  segmentWidthPercent(seg: TranscriptSegment): number {
    const total = this.timelineTotalSec || 1;
    return Math.max(0.15, ((seg.end - seg.start) / total) * 100);
  }

  formatTs(sec: number): string {
    if (sec == null || Number.isNaN(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  speakerLabel(s: 'agent' | 'customer'): string {
    return s === 'agent' ? 'Agent' : 'Customer';
  }

  getAudioUrl(filePath: string): string {
    // Extract filename from path
    const filename = filePath.split(/[/\\]/).pop();
    // Use environment API URL or fallback to localhost
    const baseUrl = environment.production 
      ? '' 
      : 'http://localhost:3000';
    return `${baseUrl}/uploads/${filename}`;
  }

  formatDate(dateString: string | null | undefined): string {
    if (!dateString) {
      return '—';
    }
    const date = new Date(dateString);
    if (Number.isNaN(date.getTime())) {
      return '—';
    }
    return date.toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  getAgentScoresArray(): Array<{ label: string; value: number }> {
    if (!this.call?.agent_scores) return [];
    return [
      { label: 'Communication Clarity', value: this.call.agent_scores.communication_clarity },
      { label: 'Politeness', value: this.call.agent_scores.politeness },
      { label: 'Business Knowledge', value: this.call.agent_scores.business_knowledge },
      { label: 'Problem Handling', value: this.call.agent_scores.problem_handling },
      { label: 'Listening Ability', value: this.call.agent_scores.listening_ability },
    ];
  }

  getScoreColorClass(score: number): string {
    if (score >= 7) return 'high';
    if (score >= 4) return 'medium';
    return 'low';
  }
}
