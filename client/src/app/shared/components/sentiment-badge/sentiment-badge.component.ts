import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-sentiment-badge',
  standalone: true,
  imports: [CommonModule],
  template: `
    <span class="sentiment-badge" [ngClass]="getClass()">
      {{ sentiment || 'N/A' }}
    </span>
  `,
  styles: [`
    .sentiment-badge {
      display: inline-block;
      padding: 4px 12px;
      border-radius: var(--radius-pill);
      font-size: 12px;
      font-weight: 600;
      text-transform: capitalize;
    }

    .sentiment-badge.positive {
      background: rgba(16, 185, 129, 0.2);
      color: var(--success);
      border: 1px solid rgba(16, 185, 129, 0.3);
    }

    .sentiment-badge.neutral {
      background: rgba(255, 255, 255, 0.1);
      color: var(--text-secondary);
      border: 1px solid var(--glass-border);
    }

    .sentiment-badge.negative {
      background: rgba(239, 68, 68, 0.2);
      color: var(--danger);
      border: 1px solid rgba(239, 68, 68, 0.3);
    }
  `],
})
export class SentimentBadgeComponent {
  @Input() sentiment: 'positive' | 'neutral' | 'negative' | null = null;

  getClass(): string {
    return this.sentiment || 'neutral';
  }
}
