import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiResponse } from './calls.service';

const TOKEN_KEY = 'calliq_token';

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private apiUrl = environment.apiUrl;

  constructor(private http: HttpClient) {}

  getToken(): string | null {
    return localStorage.getItem(TOKEN_KEY);
  }

  isLoggedIn(): boolean {
    return !!this.getToken();
  }

  login(username: string, password: string): Observable<ApiResponse<{ token: string }>> {
    return this.http
      .post<ApiResponse<{ token: string }>>(`${this.apiUrl}/auth/login`, {
        username,
        password,
      })
      .pipe(
        tap((res) => {
          if (res.success && res.data?.token) {
            localStorage.setItem(TOKEN_KEY, res.data.token);
          }
        })
      );
  }

  logout(): void {
    localStorage.removeItem(TOKEN_KEY);
  }
}
