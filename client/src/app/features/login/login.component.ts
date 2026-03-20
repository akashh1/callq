import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  template: `
    <div class="login-page">
      <div class="login-card glass-card">
        <div class="brand">
          <h1 class="logo">CallIQ</h1>
          <p class="subtitle">Call Intelligence Platform</p>
        </div>
        <form (ngSubmit)="submit()" #f="ngForm">
          <label class="field">
            <span>Username</span>
            <input
              name="username"
              [(ngModel)]="username"
              type="text"
              autocomplete="username"
              placeholder="Enter your username"
              required
            />
          </label>
          <label class="field">
            <span>Password</span>
            <input
              name="password"
              [(ngModel)]="password"
              type="password"
              autocomplete="current-password"
              placeholder="Enter your password"
              required
            />
          </label>
          <p class="error" *ngIf="error">{{ error }}</p>
          <button class="btn-primary btn-block" type="submit" [disabled]="loading || !f.valid">
            {{ loading ? 'Signing in…' : 'Sign in' }}
          </button>
        </form>
      </div>
    </div>
  `,
  styles: [`
    .login-page {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }

    .login-card {
      width: 100%;
      max-width: 400px;
      padding: 40px 36px;
    }

    .brand {
      text-align: center;
      margin-bottom: 32px;
    }

    .logo {
      font-size: 32px;
      font-weight: 700;
      background: var(--accent-gradient);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      background-clip: text;
      margin: 0 0 8px;
    }

    .subtitle {
      font-size: 14px;
      color: var(--text-secondary);
      margin: 0;
    }

    .field {
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin-bottom: 20px;
      font-size: 13px;
      color: var(--text-secondary);
    }

    .field input {
      background: var(--glass-bg-strong);
      border: 1px solid var(--glass-border);
      border-radius: var(--radius-sm);
      color: var(--text-primary);
      padding: 12px 14px;
      font-size: 15px;
      outline: none;
      transition: var(--transition);
    }

    .field input:focus {
      border-color: rgba(var(--accent-rgb), 0.55);
      box-shadow: 0 0 0 3px rgba(var(--accent-rgb), 0.14);
    }

    .btn-block {
      width: 100%;
      margin-top: 8px;
      padding: 12px;
    }

    .error {
      color: var(--danger);
      font-size: 13px;
      margin: 0 0 12px;
    }
  `],
})
export class LoginComponent {
  username = '';
  password = '';
  loading = false;
  error: string | null = null;

  constructor(
    private auth: AuthService,
    private router: Router
  ) {}

  submit(): void {
    this.error = null;
    this.loading = true;
    this.auth.login(this.username, this.password).subscribe({
      next: (res) => {
        this.loading = false;
        if (res.success) {
          void this.router.navigate(['/dashboard']);
        } else {
          this.error = res.error || 'Login failed';
        }
      },
      error: (err: { error?: { error?: string } }) => {
        this.loading = false;
        this.error = err.error?.error || 'Login failed';
      },
    });
  }
}
