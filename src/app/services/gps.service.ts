import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../environments/environment';
import { Moto, Usuario } from '../models/gps.models';

@Injectable({ providedIn: 'root' })
export class GpsService {
  private http = inject(HttpClient);
  private apiUrl = environment.apiUrl;

  // --- MOTOS ---
  getMotos() {
    return this.http.get<Moto[]>(`${this.apiUrl}/motos`);
  }

  crearMoto(data: Partial<Moto>) {
    return this.http.post<Moto>(`${this.apiUrl}/motos`, data);
  }

  actualizarMoto(id: number, data: Partial<Moto>) {
    return this.http.put<Moto>(`${this.apiUrl}/motos/${id}`, data);
  }

  eliminarMoto(id: number) {
    return this.http.delete(`${this.apiUrl}/motos/${id}`);
  }

  cambiarVigilancia(id: number, modo_vigilancia: boolean) {
    return this.http.patch<Moto>(`${this.apiUrl}/motos/${id}/vigilancia`, { modo_vigilancia });
  }

  cambiarBloqueoMotor(id: number, motor_bloqueado: boolean) {
    return this.http.patch<Moto>(`${this.apiUrl}/motos/${id}/bloqueo-motor`, { motor_bloqueado });
  }

  // --- USUARIOS ---
  getUsuarios() {
    return this.http.get<Usuario[]>(`${this.apiUrl}/usuarios`);
  }

  crearUsuario(data: any) {
    return this.http.post<Usuario>(`${this.apiUrl}/usuarios`, data);
  }

  eliminarUsuario(id: number) {
    return this.http.delete(`${this.apiUrl}/usuarios/${id}`);
  }

  actualizarTelegram(userId: number, telegram_chat_id: string | null) {
    return this.http.patch<Usuario>(`${this.apiUrl}/usuarios/${userId}/telegram`, { telegram_chat_id });
  }
}