import { Component, EventEmitter, Output, OnDestroy, OnInit, NgZone } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpEventType } from '@angular/common/http';
import { Subject, Subscription } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { CallsService } from '../../../core/services/calls.service';
import { CallProcessingQueueService } from '../../../core/services/call-processing-queue.service';
import { Router } from '@angular/router';

interface ActiveUploadRow {
  file: File;
  phase: 'uploading' | 'processing' | 'done' | 'failed';
  uploadProgress: number;
  analysisProgress: number;
  detail: string;
  callId?: string;
}

@Component({
  selector: 'app-upload-modal',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="modal-overlay" (click)="close(false)">
      <div class="modal-content glass-card" (click)="$event.stopPropagation()">
        <div class="modal-header">
          <h2>Upload recordings</h2>
          <button class="close-btn" (click)="close(false)">×</button>
        </div>

        <div class="modal-body">
          <div
            class="upload-zone"
            [class.dragover]="isDragging"
            [class.has-file]="pendingFiles.length > 0 || activeUploads.length > 0"
            (dragover)="onDragOver($event)"
            (dragleave)="onDragLeave($event)"
            (drop)="onDrop($event)"
            (click)="fileInput.click()"
          >
            <input
              #fileInput
              type="file"
              accept="audio/*,video/mp4"
              multiple
              (change)="onFilesSelected($event)"
              style="display: none"
            />
            <div *ngIf="pendingFiles.length === 0 && activeUploads.length === 0" class="upload-prompt">
              <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                <polyline points="17 8 12 3 7 8"></polyline>
                <line x1="12" y1="3" x2="12" y2="15"></line>
              </svg>
              <p>Drag and drop one or more audio files</p>
              <p class="hint">or click to browse (multiple selection)</p>
              <p class="formats">Supported: MP3, MP4, WAV, M4A, WebM — each uploads and analyzes in parallel</p>
            </div>

            <div *ngIf="pendingFiles.length > 0" class="file-list" (click)="$event.stopPropagation()">
              <div class="file-list-title">Ready ({{ pendingFiles.length }})</div>
              <div *ngFor="let f of pendingFiles; let i = index" class="pending-row">
                <div class="pending-meta">
                  <span class="file-name" [title]="f.name">{{ f.name }}</span>
                  <span class="file-size">{{ formatFileSize(f.size) }}</span>
                </div>
                <button
                  type="button"
                  class="remove-file"
                  [disabled]="httpUploadInFlight"
                  (click)="removePending(i)"
                  title="Remove"
                >
                  ×
                </button>
              </div>
              <button
                type="button"
                class="btn-add-more"
                [disabled]="httpUploadInFlight"
                (click)="fileInput.click(); $event.stopPropagation()"
              >
                + Add more files
              </button>
            </div>

            <div *ngIf="activeUploads.length > 0" class="active-list" (click)="$event.stopPropagation()">
              <div class="file-list-title">In progress</div>
              <div *ngFor="let row of activeUploads" class="active-row">
                <div class="active-head">
                  <span class="file-name" [title]="row.file.name">{{ row.file.name }}</span>
                  <span class="phase-label">{{ phaseLabel(row) }}</span>
                </div>
                <div class="progress-bar progress-bar--compact">
                  <div class="progress-fill" [style.width.%]="rowCombinedProgress(row)"></div>
                </div>
                <p class="row-detail">{{ row.detail }}</p>
              </div>
            </div>

            <div *ngIf="selectionHint" class="hint-banner">{{ selectionHint }}</div>
            <div *ngIf="error" class="error-message">{{ error }}</div>
          </div>

          <div class="modal-actions">
            <button type="button" class="btn-secondary" (click)="close(false)">Close</button>
            <button
              class="btn-primary"
              (click)="uploadAll()"
              [disabled]="pendingFiles.length === 0 || httpUploadInFlight"
            >
              Analyze
              {{ pendingFiles.length > 1 ? 'all (' + pendingFiles.length + ')' : '' }}
            </button>
          </div>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .modal-overlay {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      background: rgba(0, 0, 0, 0.7);
      backdrop-filter: blur(4px);
      display: flex;
      justify-content: center;
      align-items: center;
      z-index: 2000;
      padding: 20px;
    }

    .modal-content {
      width: 100%;
      max-width: 520px;
      max-height: 90vh;
      overflow-y: auto;
    }

    .modal-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 24px;
    }

    .modal-header h2 {
      margin: 0;
      font-size: 20px;
      font-weight: 600;
      color: var(--text-primary);
    }

    .close-btn {
      background: none;
      border: none;
      color: var(--text-secondary);
      font-size: 32px;
      cursor: pointer;
      line-height: 1;
      padding: 0;
      width: 32px;
      height: 32px;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: var(--transition);
    }

    .close-btn:hover {
      color: var(--text-primary);
    }

    .upload-zone {
      border: 2px dashed var(--glass-border);
      border-radius: var(--radius);
      padding: 28px 20px 20px;
      text-align: center;
      cursor: pointer;
      transition: var(--transition);
      background: var(--glass-bg);
    }

    .upload-zone:hover,
    .upload-zone.dragover {
      border-color: var(--accent);
      background: var(--glass-bg-hover);
    }

    .upload-zone.has-file {
      border-color: rgba(var(--accent-rgb), 0.45);
      background: rgba(var(--accent-rgb), 0.06);
    }

    .upload-prompt svg {
      color: var(--text-secondary);
      margin-bottom: 16px;
    }

    .upload-prompt p {
      margin: 8px 0;
      color: var(--text-primary);
    }

    .upload-prompt .hint {
      font-size: 14px;
      color: var(--text-secondary);
    }

    .upload-prompt .formats {
      font-size: 12px;
      color: var(--text-muted);
      margin-top: 16px;
      line-height: 1.4;
    }

    .file-list,
    .active-list {
      text-align: left;
      margin-top: 8px;
    }

    .file-list-title {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-muted);
      margin-bottom: 10px;
    }

    .pending-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 12px;
      margin-bottom: 8px;
      background: var(--glass-bg-strong);
      border-radius: var(--radius-sm);
      border: 1px solid var(--glass-border);
    }

    .pending-meta {
      min-width: 0;
      flex: 1;
    }

    .pending-meta .file-name {
      display: block;
      font-weight: 600;
      font-size: 13px;
      color: var(--text-primary);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .file-size {
      font-size: 12px;
      color: var(--text-secondary);
    }

    .remove-file {
      flex-shrink: 0;
      width: 28px;
      height: 28px;
      border: none;
      border-radius: var(--radius-sm);
      background: rgba(248, 113, 113, 0.15);
      color: #fecaca;
      font-size: 18px;
      line-height: 1;
      cursor: pointer;
      transition: var(--transition);
    }

    .remove-file:hover:not(:disabled) {
      background: rgba(248, 113, 113, 0.28);
    }

    .remove-file:disabled {
      opacity: 0.35;
      cursor: not-allowed;
    }

    .btn-add-more {
      margin-top: 4px;
      width: 100%;
      padding: 8px;
      font-size: 13px;
      font-weight: 600;
      color: var(--accent-2);
      background: rgba(var(--accent-rgb), 0.1);
      border: 1px dashed rgba(var(--accent-rgb), 0.35);
      border-radius: var(--radius-sm);
      cursor: pointer;
      transition: var(--transition);
    }

    .btn-add-more:hover:not(:disabled) {
      background: rgba(var(--accent-rgb), 0.18);
    }

    .btn-add-more:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    .active-row {
      padding: 12px;
      margin-bottom: 10px;
      background: rgba(0, 0, 0, 0.2);
      border-radius: var(--radius-sm);
      border: 1px solid var(--glass-border);
    }

    .active-head {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 10px;
      margin-bottom: 8px;
    }

    .active-head .file-name {
      font-size: 13px;
      font-weight: 600;
      color: var(--text-primary);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
      flex: 1;
    }

    .phase-label {
      flex-shrink: 0;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--accent-2);
    }

    .progress-bar {
      width: 100%;
      height: 8px;
      background: var(--glass-bg-strong);
      border-radius: var(--radius-pill);
      overflow: hidden;
    }

    .progress-bar--compact {
      height: 6px;
      margin-bottom: 6px;
    }

    .progress-fill {
      height: 100%;
      background: var(--accent-gradient);
      transition: width 0.25s ease;
      border-radius: var(--radius-pill);
      min-width: 2px;
    }

    .row-detail {
      margin: 0;
      font-size: 12px;
      color: var(--text-secondary);
      line-height: 1.35;
      max-height: 3.2em;
      overflow: hidden;
    }

    .hint-banner {
      margin-top: 12px;
      padding: 10px 12px;
      font-size: 12px;
      color: var(--warning);
      background: rgba(251, 191, 36, 0.08);
      border-radius: var(--radius-sm);
      border: 1px solid rgba(251, 191, 36, 0.25);
      text-align: left;
    }

    .error-message {
      padding: 12px;
      background: rgba(239, 68, 68, 0.1);
      border: 1px solid rgba(239, 68, 68, 0.3);
      border-radius: var(--radius-sm);
      color: var(--danger);
      margin-top: 16px;
      font-size: 14px;
      text-align: left;
    }

    .modal-actions {
      display: flex;
      gap: 12px;
      justify-content: flex-end;
      margin-top: 24px;
    }

    button:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
  `],
})
export class UploadModalComponent implements OnInit, OnDestroy {
  /** Emits whether parent should refresh list/detail (false for Cancel / dismiss — avoids loading spinners). */
  @Output() closed = new EventEmitter<boolean>();

  pendingFiles: File[] = [];
  activeUploads: ActiveUploadRow[] = [];
  selectionHint: string | null = null;

  isDragging = false;
  error: string | null = null;
  /** True while any file is still in the HTTP upload phase. */
  httpUploadInFlight = false;
  private navigateOnCompleteCallId: string | null = null;
  private readonly batchTrackedIds = new Set<string>();
  private uploadSubs = new Subscription();
  private readonly destroy$ = new Subject<void>();
  private followJobNavigation = true;

  constructor(
    private callsService: CallsService,
    private router: Router,
    private ngZone: NgZone,
    private processingQueue: CallProcessingQueueService
  ) {}

  ngOnInit(): void {
    this.processingQueue.jobs$
      .pipe(takeUntil(this.destroy$))
      .subscribe((jobs) => {
        this.ngZone.run(() => {
          for (const row of this.activeUploads) {
            if (!row.callId || row.phase !== 'processing') continue;
            const j = jobs.find((x) => x.callId === row.callId);
            if (!j) continue;
            row.analysisProgress = Math.max(row.analysisProgress, j.progress);
            row.detail = j.message || row.detail;
            if (j.error) row.detail = j.error;
          }
        });
      });

    this.processingQueue.jobFinished$
      .pipe(takeUntil(this.destroy$))
      .subscribe(({ callId, status }) => {
        if (!this.followJobNavigation || !this.batchTrackedIds.has(callId)) return;
        this.batchTrackedIds.delete(callId);

        this.ngZone.run(() => {
          const row = this.activeUploads.find((r) => r.callId === callId);
          if (row) {
            row.phase = status === 'completed' ? 'done' : 'failed';
            row.detail =
              status === 'completed'
                ? 'Analysis complete'
                : row.detail || 'Analysis failed — open the call to retry or view logs.';
            row.analysisProgress = status === 'completed' ? 100 : row.analysisProgress;
          }

          const single = this.navigateOnCompleteCallId === callId;
          if (single) {
            this.navigateOnCompleteCallId = null;
            this.httpUploadInFlight = false;
            if (status === 'completed') {
              setTimeout(() => {
                this.close(false);
                this.router.navigate(['/calls', callId]);
              }, 400);
            } else {
              this.error = this.error || 'Analysis failed. You can retry from the call queue.';
              this.router.navigate(['/calls', callId]);
            }
            return;
          }

          if (this.batchTrackedIds.size === 0 && this.activeUploads.length > 0) {
            this.httpUploadInFlight = false;
          }
        });
      });
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDragging = true;
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDragging = false;
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDragging = false;
    const files = event.dataTransfer?.files;
    if (files?.length) this.addFiles(files);
  }

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files?.length) this.addFiles(input.files);
    input.value = '';
  }

  removePending(index: number): void {
    this.pendingFiles.splice(index, 1);
  }

  private addFiles(fileList: FileList): void {
    this.selectionHint = null;
    const skipped: string[] = [];
    const maxSize = 100 * 1024 * 1024;
    const seen = new Set(this.pendingFiles.map((f) => fileKey(f)));

    for (let i = 0; i < fileList.length; i++) {
      const file = fileList.item(i);
      if (!file) continue;
      const err = validateAudioFile(file, maxSize);
      if (err) {
        skipped.push(`${file.name}: ${err}`);
        continue;
      }
      const key = fileKey(file);
      if (seen.has(key)) continue;
      seen.add(key);
      this.pendingFiles.push(file);
    }

    if (skipped.length) {
      this.selectionHint = skipped.slice(0, 4).join(' · ');
      if (skipped.length > 4) this.selectionHint += ` (+${skipped.length - 4} more)`;
    }
    this.error = null;
  }

  uploadAll(): void {
    if (this.pendingFiles.length === 0 || this.httpUploadInFlight) return;

    this.followJobNavigation = true;
    this.clearUploadSubs();
    this.error = null;
    this.navigateOnCompleteCallId = null;

    const batch = [...this.pendingFiles];
    const navigateWhenOneFinishes = batch.length === 1;
    this.pendingFiles = [];

    for (const file of batch) {
      this.activeUploads.push({
        file,
        phase: 'uploading',
        uploadProgress: 2,
        analysisProgress: 0,
        detail: 'Uploading…',
      });
    }

    this.httpUploadInFlight = true;

    for (let i = 0; i < batch.length; i++) {
      const file = batch[i];
      const row = this.activeUploads.find((r) => r.file === file);
      if (!row) continue;

      const sub = this.callsService.uploadCallWithProgress(file).subscribe({
        next: (event) => {
          this.ngZone.run(() => {
            if (event.type === HttpEventType.UploadProgress && event.total) {
              const pct = Math.round((event.loaded / event.total) * 22);
              row.uploadProgress = Math.max(row.uploadProgress, Math.min(22, pct));
              row.detail = 'Uploading…';
            } else if (event.type === HttpEventType.Response) {
              const response = event.body;
              if (response?.success && response.data?.callId) {
                const callId = response.data.callId;
                row.callId = callId;
                row.uploadProgress = 25;
                row.phase = 'processing';
                row.detail = 'Processing…';
                row.analysisProgress = 0;
                this.batchTrackedIds.add(callId);
                this.processingQueue.startTracking(callId, file.name);
                if (navigateWhenOneFinishes) this.navigateOnCompleteCallId = callId;
              } else {
                row.phase = 'failed';
                row.detail = response?.error || 'Upload failed';
                this.finishHttpBatchIfAllUploadsSettled();
              }
            }
          });
        },
        error: (err) => {
          console.error('Upload error:', err);
          this.ngZone.run(() => {
            row.phase = 'failed';
            row.detail = err.error?.error || 'Failed to upload file';
            this.finishHttpBatchIfAllUploadsSettled();
          });
        },
      });
      this.uploadSubs.add(sub);
    }

    this.finishHttpBatchIfAllUploadsSettled();
  }

  /** HTTP upload phase done when every row has left "uploading" (success → processing, or failed). */
  private finishHttpBatchIfAllUploadsSettled(): void {
    const stillUploading = this.activeUploads.some((r) => r.phase === 'uploading');
    if (!stillUploading) {
      this.httpUploadInFlight = false;
    }
  }

  rowCombinedProgress(row: ActiveUploadRow): number {
    if (row.phase === 'uploading') return row.uploadProgress;
    if (row.phase === 'processing') {
      return Math.min(99, Math.round(25 + row.analysisProgress * 0.75));
    }
    if (row.phase === 'done') return 100;
    return row.uploadProgress;
  }

  phaseLabel(row: ActiveUploadRow): string {
    switch (row.phase) {
      case 'uploading':
        return 'Upload';
      case 'processing':
        return 'Analyze';
      case 'done':
        return 'Done';
      case 'failed':
        return 'Failed';
    }
  }

  private clearUploadSubs(): void {
    this.uploadSubs.unsubscribe();
    this.uploadSubs = new Subscription();
  }

  formatFileSize(bytes: number): string {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  close(refreshParent = false): void {
    this.followJobNavigation = false;
    this.navigateOnCompleteCallId = null;
    this.batchTrackedIds.clear();
    this.clearUploadSubs();
    this.closed.emit(refreshParent);
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
    this.clearUploadSubs();
  }
}

function fileKey(f: File): string {
  return `${f.name}-${f.size}-${f.lastModified}`;
}

function validateAudioFile(file: File, maxSize: number): string | null {
  const allowedTypes = [
    'audio/mpeg',
    'audio/mp4',
    'audio/wav',
    'audio/x-m4a',
    'audio/webm',
    'video/mp4',
  ];
  const extOk = /\.(mp3|wav|mp4|m4a|webm)$/i.test(file.name);
  const mimeOk = allowedTypes.some((type) => file.type.includes(type.split('/')[1]));
  if (!mimeOk && !extOk) return 'unsupported type';
  if (file.size > maxSize) return 'over 100MB';
  return null;
}
