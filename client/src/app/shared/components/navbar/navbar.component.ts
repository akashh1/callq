import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';

@Component({
  selector: 'app-navbar',
  standalone: true,
  imports: [CommonModule, RouterLink],
  template: `
    <nav class="navbar">
      <div class="navbar-content">
        <a class="navbar-brand" routerLink="/dashboard">
          <h1 class="logo">CallIQ</h1>
          <span class="subtitle">Call Intelligence Platform</span>
        </a>
        <div class="nav-actions">
          <button type="button" class="btn-primary" (click)="openUpload()">Upload Call</button>
          <button type="button" class="btn-secondary" (click)="logout()">Log out</button>
        </div>
      </div>
    </nav>
  `,
  styles: [`
    .navbar {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      z-index: 1000;
      background: var(--glass-bg);
      backdrop-filter: var(--glass-blur);
      -webkit-backdrop-filter: var(--glass-blur);
      border-bottom: 1px solid var(--glass-border);
      box-shadow: 0 4px 20px rgba(0, 0, 0, 0.3);
    }

    .navbar-content {
      max-width: 1400px;
      margin: 0 auto;
      padding: 16px 24px;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }

    .navbar-brand {
      display: flex;
      flex-direction: column;
      gap: 4px;
      text-decoration: none;
      color: inherit;
      cursor: pointer;
    }

    .nav-actions {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .logo {
      font-size: 24px;
      font-weight: 700;
      background: var(--accent-gradient);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      background-clip: text;
      margin: 0;
      line-height: 1;
    }

    .subtitle {
      font-size: 12px;
      color: var(--text-secondary);
      font-weight: 400;
    }
  `],
})
export class NavbarComponent {
  constructor(
    private router: Router,
    private auth: AuthService
  ) {}

  openUpload(): void {
    const event = new CustomEvent('openUpload');
    window.dispatchEvent(event);
  }

  logout(): void {
    this.auth.logout();
    void this.router.navigate(['/login']);
  }
}
