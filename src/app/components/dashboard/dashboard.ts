import { Component, OnInit, OnDestroy, AfterViewInit, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import * as L from 'leaflet';
import { AuthService } from '../../services/auth.service';
import { GpsService } from '../../services/gps.service';
import { Moto, Usuario } from '../../models/gps.models';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.css',
})
export class Dashboard implements OnInit, AfterViewInit, OnDestroy {
  authService = inject(AuthService);
  private gpsService = inject(GpsService);

  usuario = this.authService.currentUser;
  puedeGestionar = computed(() => ['super_admin', 'admin'].includes(this.usuario()?.rol || ''));

  motos = signal<Moto[]>([]);
  motoSeleccionada = signal<Moto | null>(null);
  usuariosLista = signal<Usuario[]>([]);
  listaAdmins = computed(() => this.usuariosLista().filter(u => u.rol === 'admin'));

  // Modales
  modalMotoAbierto = signal(false);
  modalUsuariosAbierto = signal(false);
  modalTelegramAbierto = signal(false);

  motoEditando: Moto | null = null;
  formMoto: any = {};
  formUser: any = { nombre: '', email: '', password: '', rol: 'supervisor', admin_id: null, telegram_chat_id: '' };
  telegramChatInput = '';

  private map!: L.Map;
  private markersMap = new Map<number, L.Marker>();
  private pollingInterval: any;

  ngOnInit() {
    this.cargarMotos(true);
    if (this.puedeGestionar()) {
      this.cargarUsuarios();
    }
    this.pollingInterval = setInterval(() => this.cargarMotos(false), 4000);
  }

  ngAfterViewInit() {
    this.map = L.map('map').setView([-13.1588, -74.2239], 14);

   L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '&copy; OpenStreetMap contributors',
  maxZoom: 19,
}).addTo(this.map);
  }

  ngOnDestroy() {
    if (this.pollingInterval) clearInterval(this.pollingInterval);
    if (this.map) this.map.remove();
  }

  cargarMotos(centrarPrimera: boolean) {
    this.gpsService.getMotos().subscribe({
      next: (lista) => {
        this.motos.set(lista);
        this.actualizarMarcadoresMapa(lista, centrarPrimera);
      },
    });
  }

  private actualizarMarcadoresMapa(lista: Moto[], centrarPrimera: boolean) {
    if (!this.map) return;

    const idsActivos = new Set<number>();

    lista.forEach((moto) => {
      if (moto.ultima_latitud == null || moto.ultima_longitud == null) return;
      idsActivos.add(moto.id);

      const esAlerta = moto.modo_vigilancia && moto.en_movimiento;
      const colorPin = esAlerta ? '#EF4444' : moto.modo_vigilancia ? '#10B981' : '#DC2626';

      const icono = L.divIcon({
        className: 'custom-moto-pin',
        html: `<div style="background:${colorPin};color:#fff;padding:4px 8px;border-radius:6px;font-weight:800;font-size:11px;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.8);white-space:nowrap;">🏍️ ${moto.placa}</div>`,
        iconSize: [80, 28],
        iconAnchor: [40, 14],
      });

     const popupHtml = `
        <div style="min-width:190px;">
          <strong style="color:#DC2626;font-size:14px;">${moto.placa}</strong> (${moto.codigo_dispositivo})<br>
          <span>${moto.marca_modelo}</span><br>
          <hr style="border-color:#374151;margin:5px 0;">
          <b>Velocidad:</b> ${Number(moto.ultima_velocidad).toFixed(1)} km/h<br>
          <b>Batería Moto:</b> ${moto.voltaje_bateria ? moto.voltaje_bateria + ' V' : 'N/D'}<br>
          <b>Batería GPS:</b> ${moto.bateria_telefono !== null ? moto.bateria_telefono + '%' : 'N/D'}<br>
          <b>Vigilancia:</b> ${moto.modo_vigilancia ? 'ACTIVA' : 'Inactiva'}<br>
          <b>Motor:</b> ${moto.motor_bloqueado ? 'BLOQUEADO' : 'Normal'}
        </div>
      `;

      const coords: L.LatLngExpression = [moto.ultima_latitud, moto.ultima_longitud];

      if (this.markersMap.has(moto.id)) {
        const marker = this.markersMap.get(moto.id)!;
        marker.setLatLng(coords);
        marker.setIcon(icono);
        marker.setPopupContent(popupHtml);
      } else {
        const marker = L.marker(coords, { icon: icono }).addTo(this.map).bindPopup(popupHtml);
        this.markersMap.set(moto.id, marker);
      }
    });

    this.markersMap.forEach((marker, id) => {
      if (!idsActivos.has(id)) {
        this.map.removeLayer(marker);
        this.markersMap.delete(id);
      }
    });

    if (centrarPrimera && lista.length > 0) {
      const primeraConGps = lista.find(m => m.ultima_latitud != null && m.ultima_longitud != null);
      if (primeraConGps) {
        this.map.setView([primeraConGps.ultima_latitud!, primeraConGps.ultima_longitud!], 15);
      }
    }
  }

  seleccionarMoto(moto: Moto) {
    this.motoSeleccionada.set(moto);
    if (moto.ultima_latitud != null && moto.ultima_longitud != null) {
      this.map.flyTo([moto.ultima_latitud, moto.ultima_longitud], 17);
      this.markersMap.get(moto.id)?.openPopup();
    }
  }

  toggleVigilancia(moto: Moto) {
    this.gpsService.cambiarVigilancia(moto.id, !moto.modo_vigilancia).subscribe(() => {
      this.cargarMotos(false);
    });
  }

  toggleCorteMotor(moto: Moto) {
    const accion = moto.motor_bloqueado ? 'REACTIVAR el encendido' : 'CORTAR EL MOTOR remotamente';
    if (!confirm(`¿Confirmas ${accion} de la unidad ${moto.placa}?`)) return;

    this.gpsService.cambiarBloqueoMotor(moto.id, !moto.motor_bloqueado).subscribe(() => {
      this.cargarMotos(false);
    });
  }

  abrirModalMoto(moto?: Moto) {
    this.motoEditando = moto || null;
    this.formMoto = moto
      ? { ...moto }
      : { admin_id: null, codigo_dispositivo: '', placa: '', marca_modelo: '', color: '', conductor_nombre: '', conductor_telefono: '' };
    this.modalMotoAbierto.set(true);
  }

  guardarMoto() {
    const obs = this.motoEditando
      ? this.gpsService.actualizarMoto(this.motoEditando.id, this.formMoto)
      : this.gpsService.crearMoto(this.formMoto);

    obs.subscribe({
      next: () => {
        this.modalMotoAbierto.set(false);
        this.cargarMotos(false);
      },
      error: (err) => alert(err.error?.error || 'Error al guardar motocicleta'),
    });
  }

  eliminarMoto(moto: Moto) {
    if (!confirm(`¿Eliminar definitivamente la moto ${moto.placa}?`)) return;
    this.gpsService.eliminarMoto(moto.id).subscribe(() => this.cargarMotos(false));
  }

  cargarUsuarios() {
    this.gpsService.getUsuarios().subscribe(lista => this.usuariosLista.set(lista));
  }

  abrirModalUsuarios() {
    this.cargarUsuarios();
    this.formUser = {
      nombre: '',
      email: '',
      password: '',
      rol: this.usuario()?.rol === 'super_admin' ? 'admin' : 'supervisor',
      admin_id: null,
      telegram_chat_id: '',
    };
    this.modalUsuariosAbierto.set(true);
  }

  crearUsuario() {
    this.gpsService.crearUsuario(this.formUser).subscribe({
      next: () => {
        this.formUser.nombre = '';
        this.formUser.email = '';
        this.formUser.password = '';
        this.formUser.telegram_chat_id = '';
        this.cargarUsuarios();
      },
      error: (err) => alert(err.error?.error || 'Error al crear usuario'),
    });
  }

  eliminarUsuario(id: number) {
    if (!confirm('¿Eliminar este usuario?')) return;
    this.gpsService.eliminarUsuario(id).subscribe(() => this.cargarUsuarios());
  }

  abrirModalTelegram() {
    this.telegramChatInput = this.usuario()?.telegram_chat_id || '';
    this.modalTelegramAbierto.set(true);
  }

  guardarTelegram() {
    const user = this.usuario();
    if (!user) return;
    this.gpsService.actualizarTelegram(user.id, this.telegramChatInput || null).subscribe({
      next: (res) => {
        this.authService.actualizarTelegramLocal(res.telegram_chat_id);
        this.modalTelegramAbierto.set(false);
      },
      error: (err) => alert(err.error?.error || 'Error al guardar Telegram Chat ID'),
    });
  }

  formatearTiempo(fechaIso: string | null): string {
    if (!fechaIso) return 'Sin señal GPS';
    const diffSeg = Math.floor((Date.now() - new Date(fechaIso).getTime()) / 1000);
    if (diffSeg < 15) return 'Hace unos seg';
    if (diffSeg < 60) return `Hace ${diffSeg}s`;
    if (diffSeg < 3600) return `Hace ${Math.floor(diffSeg / 60)}m`;
    return new Date(fechaIso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
}