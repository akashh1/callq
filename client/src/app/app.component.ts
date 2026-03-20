import { Component } from '@angular/core';
import { RouterOutlet, Router, NavigationEnd } from '@angular/router';
import { filter } from 'rxjs/operators';
import { NavbarComponent } from './shared/components/navbar/navbar.component';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, NavbarComponent, CommonModule],
  template: `
    <app-navbar *ngIf="showNavbar"></app-navbar>
    <main
      class="app-shell"
      [class.app-shell--nav]="showNavbar"
      [class.app-shell--full]="!showNavbar"
    >
      <router-outlet></router-outlet>
    </main>
  `,
  styles: [`
    .app-shell {
      min-height: 100vh;
    }
    .app-shell--nav {
      padding-top: 80px;
    }
    .app-shell--full {
      padding-top: 0;
    }
  `],
})
export class AppComponent {
  title = 'CallIQ';
  showNavbar = true;

  constructor(private router: Router) {
    this.showNavbar = !this.router.url.startsWith('/login');
    this.router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe(() => {
        this.showNavbar = !this.router.url.startsWith('/login');
      });
  }
}
