import { Injectable, inject, signal, computed } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { tap } from 'rxjs';
import { environment } from '../../environments/environment';
import { LoginResponse, Usuario } from '../models/gps.models';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);
  private router = inject(Router);
  private readonly TOKEN_KEY = 'mev_gps_token';
  private readonly USER_KEY = 'mev_gps_user';

  currentUser = signal<Usuario | null>(this.cargarUsuarioGuardado());
  isAuthenticated = computed(() => !!this.currentUser() && !!this.getToken());

  private cargarUsuarioGuardado(): Usuario | null {
    const raw = localStorage.getItem(this.USER_KEY);
    return raw ? JSON.parse(raw) : null;
  }

  getToken(): string | null {
    return localStorage.getItem(this.TOKEN_KEY);
  }

  login(email: string, password: string) {
    return this.http.post<LoginResponse>(`${environment.apiUrl}/auth/login`, { email, password }).pipe(
      tap(res => {
        localStorage.setItem(this.TOKEN_KEY, res.token);
        localStorage.setItem(this.USER_KEY, JSON.stringify(res.usuario));
        this.currentUser.set(res.usuario);
      })
    );
  }

  actualizarTelegramLocal(chatId: string | null) {
    const user = this.currentUser();
    if (!user) return;
    const actualizado = { ...user, telegram_chat_id: chatId };
    localStorage.setItem(this.USER_KEY, JSON.stringify(actualizado));
    this.currentUser.set(actualizado);
  }

  logout() {
    localStorage.removeItem(this.TOKEN_KEY);
    localStorage.removeItem(this.USER_KEY);
    this.currentUser.set(null);
    this.router.navigate(['/login']);
  }
}