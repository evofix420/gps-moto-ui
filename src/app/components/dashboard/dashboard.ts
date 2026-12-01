import {
  Component,
  signal,
  computed,
  effect,
  inject,
  ViewChild,
  ElementRef,
  AfterViewInit,
  OnDestroy
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Router } from '@angular/router';
import * as L from 'leaflet';
import { environment } from '../../../environments/environment';

export interface MotoUnidad {
  id: number;
  codigo_dispositivo: string;
  placa: string;
  modelo?: string;
  telegram_chat_id?: string;
  latitud: number;
  longitud: number;
  velocidad: number;
  rumbo?: number;
  bateria_telefono: number;
  voltaje_bateria: number | null;
  motor_bloqueado: boolean;
  impacto_detectado?: boolean;
  ultima_actualizacion?: string;
  en_linea?: boolean;
}

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './dashboard.html',
  styleUrls: ['./dashboard.css']
})
export class Dashboard implements AfterViewInit, OnDestroy {
  @ViewChild('mapContainer', { static: true }) mapContainer!: ElementRef<HTMLDivElement>;

  private http = inject(HttpClient);
  private router = inject(Router);
  private apiUrl = environment.apiUrl;

  // Signals de estado de datos
  unidades = signal<MotoUnidad[]>([]);
  unidadSeleccionada = signal<MotoUnidad | null>(null);
  filtroBusqueda = signal<string>('');
  cargando = signal<boolean>(false);
  procesandoComando = signal<boolean>(false);
  guardandoTelegram = signal<boolean>(false);

  // Signals de UI responsiva
  menuAbierto = signal<boolean>(false);
  modalNuevaMotoAbierto = signal<boolean>(false);

  // Formulario nueva moto
  nuevaPlaca = signal<string>('');
  nuevoCodigo = signal<string>('');
  nuevoModelo = signal<string>('');
  nuevoTelegramChatId = signal<string>('');

  // Edición de Chat ID en unidad seleccionada
  telegramInputDetalle = signal<string>('');

  // Registro de últimas coordenadas para detectar transmisión activa en vivo
  private ultimasCoords = new Map<string, { lat: number; lng: number; vistoEn: number }>();

  unidadesFiltradas = computed(() => {
    const q = this.filtroBusqueda().trim().toLowerCase();
    if (!q) return this.unidades();
    return this.unidades().filter(
      m =>
        (m.placa && m.placa.toLowerCase().includes(q)) ||
        m.codigo_dispositivo.toLowerCase().includes(q) ||
        (m.modelo && m.modelo.toLowerCase().includes(q))
    );
  });

  private map?: L.Map;
  private markers = new Map<string, L.Marker>();
  private pollingInterval?: ReturnType<typeof setInterval>;
  private resizeObserver?: ResizeObserver;

  constructor() {
    effect(() => {
      this.menuAbierto();
      setTimeout(() => this.map?.invalidateSize(), 310);
    });
  }

  ngAfterViewInit(): void {
    this.inicializarMapa();
    this.cargarUnidades();

    this.resizeObserver = new ResizeObserver(() => {
      this.map?.invalidateSize();
    });
    this.resizeObserver.observe(this.mapContainer.nativeElement);

    this.pollingInterval = setInterval(() => this.cargarUnidades(false), 4000);
  }

  private getHeaders(): HttpHeaders {
    const token = localStorage.getItem('token') || '';
    return new HttpHeaders({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    });
  }

  private inicializarMapa(): void {
    this.map = L.map(this.mapContainer.nativeElement, {
      center: [-13.1631, -74.2236],
      zoom: 14,
      zoomControl: false
    });

    L.control.zoom({ position: 'bottomright' }).addTo(this.map);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19
    }).addTo(this.map);
  }

  private parsearFechaUtc(fechaStr: string): number {
    // Si PostgreSQL devuelve timestamp sin zona horaria, forzar interpretación UTC
    const limpia = fechaStr.includes('T') ? fechaStr : fechaStr.replace(' ', 'T');
    const conZona = /(Z|[+-]\d{2}:?\d{2})$/.test(limpia) ? limpia : `${limpia}Z`;
    return new Date(conZona).getTime();
  }

  cargarUnidades(mostrarLoader = true): void {
    if (mostrarLoader) this.cargando.set(true);

    this.http
      .get<any>(`${this.apiUrl}/motos`, { headers: this.getHeaders() })
      .subscribe({
        next: (resp) => {
          const lista: any[] = Array.isArray(resp) ? resp : (resp.motos || resp.data || []);
          const ahora = Date.now();

          const procesadas: MotoUnidad[] = lista.map(m => {
            const lat = Number(m.latitud ?? m.ultima_latitud ?? 0);
            const lng = Number(m.longitud ?? m.ultima_longitud ?? 0);
            const vel = Number(m.velocidad ?? m.ultima_velocidad ?? 0);
            const batTel = Number(m.bateria_telefono ?? m.bateria ?? 100);
            const voltMoto = m.voltaje_bateria != null ? Number(m.voltaje_bateria) : null;
            const fechaStr = m.ultima_actualizacion || m.updated_at || m.fecha_actualizacion;
            const chatId = m.telegram_chat_id || m.chat_id_telegram || m.chat_id || '';

            // Detectar movimiento/actualización en tiempo real en sesión
            const prev = this.ultimasCoords.get(m.codigo_dispositivo);
            if (lat !== 0 && lng !== 0) {
              if (!prev || prev.lat !== lat || prev.lng !== lng) {
                this.ultimasCoords.set(m.codigo_dispositivo, { lat, lng, vistoEn: ahora });
              }
            }

            const lastTime = fechaStr ? this.parsearFechaUtc(fechaStr) : 0;
            const activoPorFecha = lastTime > 0 && Math.abs(ahora - lastTime) < 180000; // 3 min
            const activoPorCambio = (this.ultimasCoords.get(m.codigo_dispositivo)?.vistoEn ?? 0) > (ahora - 120000);
            const enLinea = Boolean(m.en_linea || m.online || activoPorFecha || activoPorCambio);

            return {
              ...m,
              telegram_chat_id: chatId,
              latitud: isNaN(lat) ? 0 : lat,
              longitud: isNaN(lng) ? 0 : lng,
              velocidad: isNaN(vel) ? 0 : vel,
              bateria_telefono: isNaN(batTel) ? 100 : batTel,
              voltaje_bateria: voltMoto !== null && !isNaN(voltMoto) ? voltMoto : null,
              en_linea: enLinea
            };
          });

          this.unidades.set(procesadas);
          this.actualizarMarcadoresMapa(procesadas);

          const actual = this.unidadSeleccionada();
          if (actual) {
            const actualizada = procesadas.find(u => u.codigo_dispositivo === actual.codigo_dispositivo);
            if (actualizada) this.unidadSeleccionada.set(actualizada);
          }

          if (mostrarLoader) this.cargando.set(false);
        },
        error: (err) => {
          if (mostrarLoader) this.cargando.set(false);
          if (err.status === 401 || err.status === 403) {
            this.cerrarSesion();
          }
        }
      });
  }

  private actualizarMarcadoresMapa(lista: MotoUnidad[]): void {
    if (!this.map) return;

    lista.forEach((moto) => {
      if (!moto.latitud || !moto.longitud || (moto.latitud === 0 && moto.longitud === 0)) return;

      const colorPin = moto.motor_bloqueado
        ? '#EF4444'
        : moto.en_linea
          ? '#10B981'
          : '#64748B';

      const iconHtml = `
        <div style="
          background: ${colorPin};
          width: 34px;
          height: 34px;
          border-radius: 50%;
          border: 3px solid #0B1120;
          box-shadow: 0 0 12px ${colorPin};
          display: flex;
          align-items: center;
          justify-content: center;
          color: #0B1120;
          font-weight: 800;
          font-size: 14px;
        ">🏍️</div>
      `;

      const customIcon = L.divIcon({
        html: iconHtml,
        className: 'mev-moto-marker',
        iconSize: [34, 34],
        iconAnchor: [17, 17]
      });

      const existente = this.markers.get(moto.codigo_dispositivo);
      if (existente) {
        existente.setLatLng([moto.latitud, moto.longitud]);
        existente.setIcon(customIcon);
      } else {
        const marker = L.marker([moto.latitud, moto.longitud], { icon: customIcon })
          .addTo(this.map!)
          .on('click', () => this.seleccionarUnidad(moto, false));
        this.markers.set(moto.codigo_dispositivo, marker);
      }
    });
  }

  seleccionarUnidad(moto: MotoUnidad, centrar = true): void {
    this.unidadSeleccionada.set(moto);
    this.telegramInputDetalle.set(moto.telegram_chat_id || '');
    this.menuAbierto.set(false);
    if (centrar && this.map && moto.latitud !== 0 && moto.longitud !== 0) {
      this.map.flyTo([moto.latitud, moto.longitud], 17, { duration: 0.8 });
    }
  }

  guardarTelegramUnidad(moto: MotoUnidad): void {
    const chatId = this.telegramInputDetalle().trim();
    this.guardandoTelegram.set(true);

    this.http
      .put(
        `${this.apiUrl}/motos/${moto.id}`,
        { telegram_chat_id: chatId || null },
        { headers: this.getHeaders() }
      )
      .subscribe({
        next: () => {
          this.guardandoTelegram.set(false);
          this.cargarUnidades(false);
          alert('Chat ID de Telegram actualizado.');
        },
        error: () => {
          // Respaldo PATCH por si tu ruta backend usa PATCH en vez de PUT
          this.http
            .patch(
              `${this.apiUrl}/motos/${moto.id}`,
              { telegram_chat_id: chatId || null },
              { headers: this.getHeaders() }
            )
            .subscribe({
              next: () => {
                this.guardandoTelegram.set(false);
                this.cargarUnidades(false);
                alert('Chat ID de Telegram actualizado.');
              },
              error: (err) => {
                this.guardandoTelegram.set(false);
                alert(err.error?.error || 'No se pudo guardar el Chat ID de Telegram.');
              }
            });
        }
      });
  }

  alternarBloqueoMotor(moto: MotoUnidad): void {
    const nuevoEstado = !moto.motor_bloqueado;
    const accionTexto = nuevoEstado ? 'BLOQUEAR (apagar)' : 'DESBLOQUEAR';
    if (!confirm(`¿Seguro que deseas ${accionTexto} el motor de ${moto.placa || moto.codigo_dispositivo}?`)) {
      return;
    }

    this.procesandoComando.set(true);
    this.http
      .post(
        `${this.apiUrl}/motos/${moto.id}/bloquear`,
        { bloquear: nuevoEstado },
        { headers: this.getHeaders() }
      )
      .subscribe({
        next: () => {
          this.procesandoComando.set(false);
          this.cargarUnidades(false);
        },
        error: () => {
          this.procesandoComando.set(false);
          alert('No se pudo enviar el comando de bloqueo.');
        }
      });
  }

  registrarNuevaMoto(): void {
    const placa = this.nuevaPlaca().trim().toUpperCase();
    const codigo = this.nuevoCodigo().trim().toUpperCase();
    const modelo = this.nuevoModelo().trim();
    const telegramChatId = this.nuevoTelegramChatId().trim();

    if (!placa || !codigo) {
      alert('Ingresa al menos la placa y el código del dispositivo.');
      return;
    }

    this.http
      .post(
        `${this.apiUrl}/motos`,
        {
          placa,
          codigo_dispositivo: codigo,
          modelo,
          telegram_chat_id: telegramChatId || null
        },
        { headers: this.getHeaders() }
      )
      .subscribe({
        next: () => {
          this.nuevaPlaca.set('');
          this.nuevoCodigo.set('');
          this.nuevoModelo.set('');
          this.nuevoTelegramChatId.set('');
          this.modalNuevaMotoAbierto.set(false);
          this.cargarUnidades();
        },
        error: (err) => {
          alert(err.error?.error || 'Error al registrar motocicleta.');
        }
      });
  }

  toggleMenu(): void {
    this.menuAbierto.update(v => !v);
  }

  cerrarDetalle(): void {
    this.unidadSeleccionada.set(null);
  }

  cerrarSesion(): void {
    localStorage.removeItem('token');
    localStorage.removeItem('usuario');
    this.router.navigate(['/login']);
  }

  ngOnDestroy(): void {
    if (this.pollingInterval) clearInterval(this.pollingInterval);
    this.resizeObserver?.disconnect();
    this.map?.remove();
  }
}