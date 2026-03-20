import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-score-gauge',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="gauge-container">
      <svg class="gauge" viewBox="0 0 120 120">
        <circle
          class="gauge-background"
          cx="60"
          cy="60"
          r="50"
          fill="none"
          stroke="var(--glass-border)"
          stroke-width="8"
        />
        <circle
          class="gauge-progress"
          [attr.stroke]="getColor()"
          cx="60"
          cy="60"
          r="50"
          fill="none"
          stroke-width="8"
          [attr.stroke-dasharray]="circumference"
          [attr.stroke-dashoffset]="getOffset()"
          transform="rotate(-90 60 60)"
        />
        <text
          x="60"
          y="65"
          text-anchor="middle"
          class="gauge-text"
        >
          {{ score !== null ? score.toFixed(1) : 'N/A' }}
        </text>
      </svg>
    </div>
  `,
  styles: [`
    .gauge-container {
      display: flex;
      justify-content: center;
      align-items: center;
    }

    .gauge {
      width: 100%;
      height: 100%;
      max-width: 120px;
      max-height: 120px;
    }

    .gauge-background {
      opacity: 0.3;
    }

    .gauge-progress {
      stroke-linecap: round;
      transition: stroke-dashoffset 0.5s ease, stroke 0.3s ease;
    }

    .gauge-text {
      font-size: 20px;
      font-weight: 700;
      fill: var(--text-primary);
    }
  `],
})
export class ScoreGaugeComponent {
  @Input() score: number | null = null;
  @Input() max: number = 10;
  @Input() size: number = 120;

  get circumference(): number {
    return 2 * Math.PI * 50;
  }

  getOffset(): number {
    if (this.score === null) return this.circumference;
    const percentage = (this.max - this.score) / this.max;
    return this.circumference * percentage;
  }

  getColor(): string {
    if (this.score === null) return 'var(--text-muted)';
    if (this.score >= 7) return 'var(--success)';
    if (this.score >= 4) return 'var(--warning)';
    return 'var(--danger)';
  }
}
