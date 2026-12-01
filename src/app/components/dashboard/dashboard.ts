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
  templateUrl: './dashboard.component.html',
  styleUrls: ['./dashboard.component.css']
})
export class DashboardComponent implements AfterViewInit, OnDestroy {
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

  // Signals de UI responsiva
  menuAbierto = signal<boolean>(false);
  modalNuevaMotoAbierto = signal<boolean>(false);

  // Formulario nueva moto
  nuevaPlaca = signal<string>('');
  nuevoCodigo = signal<string>('');
  nuevoModelo = signal<string>('');

  // Lista filtrada reactiva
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
    // Recalcula el tamaño del mapa Leaflet tras abrir/cerrar el cajón móvil
    effect(() => {
      this.menuAbierto();
      setTimeout(() => this.map?.invalidateSize(), 310);
    });
  }

  ngAfterViewInit(): void {
    this.inicializarMapa();
    this.cargarUnidades();

    // Observador para redimensionar mapa automáticamente al girar el celular
    this.resizeObserver = new ResizeObserver(() => {
      this.map?.invalidateSize();
    });
    this.resizeObserver.observe(this.mapContainer.nativeElement);

    // Actualización en vivo cada 4 segundos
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
      center: [-13.1631, -74.2236], // Ayacucho, Perú
      zoom: 14,
      zoomControl: false
    });

    L.control.zoom({ position: 'bottomright' }).addTo(this.map);

    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      attribution: '&copy; OpenStreetMap &copy; CARTO',
      maxZoom: 19
    }).addTo(this.map);
  }

  cargarUnidades(mostrarLoader = true): void {
    if (mostrarLoader) this.cargando.set(true);

    this.http
      .get<any>(`${this.apiUrl}/motos`, { headers: this.getHeaders() })
      .subscribe({
        next: (resp) => {
          const lista: MotoUnidad[] = Array.isArray(resp) ? resp : (resp.motos || resp.data || []);
          const ahora = Date.now();

          const procesadas = lista.map(m => {
            const lastTime = m.ultima_actualizacion ? new Date(m.ultima_actualizacion).getTime() : 0;
            const enLinea = lastTime > 0 && (ahora - lastTime) < 60000;
            return { ...m, en_linea: enLinea };
          });

          this.unidades.set(procesadas);
          this.actualizarMarcadoresMapa(procesadas);

          // Actualizar unidad seleccionada si está abierta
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
          ? '#06B6D4'
          : '#64748B';

      const iconHtml = `
        <div style="
          background: ${colorPin};
          width: 32px;
          height: 32px;
          border-radius: 50%;
          border: 3px solid #0B1120;
          box-shadow: 0 0 12px ${colorPin};
          display: flex;
          align-items: center;
          justify-content: center;
          color: #0B1120;
          font-weight: 800;
          font-size: 13px;
        ">🏍️</div>
      `;

      const customIcon = L.divIcon({
        html: iconHtml,
        className: 'mev-moto-marker',
        iconSize: [32, 32],
        iconAnchor: [16, 16]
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
    this.menuAbierto.set(false);
    if (centrar && this.map && moto.latitud && moto.longitud) {
      this.map.flyTo([moto.latitud, moto.longitud], 17, { duration: 0.8 });
    }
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

    if (!placa || !codigo) {
      alert('Ingresa al menos la placa y el código del dispositivo.');
      return;
    }

    this.http
      .post(
        `${this.apiUrl}/motos`,
        { placa, codigo_dispositivo: codigo, modelo },
        { headers: this.getHeaders() }
      )
      .subscribe({
        next: () => {
          this.nuevaPlaca.set('');
          this.nuevoCodigo.set('');
          this.nuevoModelo.set('');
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