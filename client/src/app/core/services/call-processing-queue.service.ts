import { Injectable, NgZone } from '@angular/core';
import { BehaviorSubject, Observable, Subject, Subscription } from 'rxjs';
import { CallsService } from './calls.service';

export interface ProcessingJob {
  callId: string;
  label: string;
  progress: number;
  message: string;
  error?: string;
}

export interface ProcessingJobFinished {
  callId: string;
  status: 'completed' | 'failed';
}

/**
 * Tracks in-flight analysis jobs (SSE + poll) so progress survives closing the upload modal
 * and can be shown on the dashboard.
 */
@Injectable({
  providedIn: 'root',
})
export class CallProcessingQueueService {
  private jobs = new Map<string, ProcessingJob>();
  private subs = new Map<string, Subscription>();
  private readonly jobsSubject = new BehaviorSubject<ProcessingJob[]>([]);
  private readonly jobFinishedSubject = new Subject<ProcessingJobFinished>();

  readonly jobs$: Observable<ProcessingJob[]> = this.jobsSubject.asObservable();
  readonly jobFinished$: Observable<ProcessingJobFinished> = this.jobFinishedSubject.asObservable();

  constructor(
    private calls: CallsService,
    private zone: NgZone
  ) {}

  startTracking(callId: string, label: string): void {
    this.stopTracking(callId);

    const initial: ProcessingJob = {
      callId,
      label,
      progress: 0,
      message: 'Connecting…',
    };
    this.jobs.set(callId, initial);
    this.emit();

    const composite = new Subscription();

    composite.add(
      this.calls.getProgress(callId).subscribe({
        next: (event: MessageEvent) => {
          this.mergeFromSse(callId, event.data as string);
        },
      })
    );

    composite.add(
      this.calls.pollCallUntilTerminal(callId).subscribe({
        next: (res) => {
          const status =
            res.success && res.data
              ? res.data.status === 'completed'
                ? 'completed'
                : 'failed'
              : 'failed';
          this.finishTrack(callId, composite, status);
        },
        error: () => {
          this.finishTrack(callId, composite, 'failed');
        },
      })
    );

    this.subs.set(callId, composite);
  }

  stopTracking(callId: string): void {
    const sub = this.subs.get(callId);
    if (sub) {
      sub.unsubscribe();
      this.subs.delete(callId);
    }
    this.jobs.delete(callId);
    this.emit();
  }

  getActiveJobs(): ProcessingJob[] {
    return [...this.jobs.values()];
  }

  private mergeFromSse(callId: string, raw: string): void {
    try {
      const data = JSON.parse(raw) as { step?: string; progress?: number; message?: string };
      this.zone.run(() => {
        const cur = this.jobs.get(callId);
        if (!cur) return;
        const next: ProcessingJob = {
          ...cur,
          progress: Math.max(cur.progress, data.progress ?? 0),
          message: data.message || cur.message,
        };
        if (data.step === 'error') {
          next.error = data.message || 'Analysis error';
        }
        this.jobs.set(callId, next);
        this.emit();
      });
    } catch {
      /* ignore */
    }
  }

  private finishTrack(callId: string, composite: Subscription, status: 'completed' | 'failed'): void {
    this.zone.run(() => {
      composite.unsubscribe();
      this.subs.delete(callId);
      this.jobs.delete(callId);
      this.emit();
      this.jobFinishedSubject.next({ callId, status });
    });
  }

  private emit(): void {
    const list = this.getActiveJobs();
    this.zone.run(() => this.jobsSubject.next(list));
  }
}
