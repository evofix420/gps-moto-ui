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
  usuario_id?: number | null;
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

export interface UsuarioSistema {
  id: number;
  nombre: string;
  email: string;
  rol: string;
  activo?: boolean;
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

  // Datos principales
  unidades = signal<MotoUnidad[]>([]);
  usuarios = signal<UsuarioSistema[]>([]);
  usuarioActual = signal<UsuarioSistema | null>(null);
  unidadSeleccionada = signal<MotoUnidad | null>(null);

  // Filtros y estados
  filtroBusqueda = signal<string>('');
  cargando = signal<boolean>(false);
  procesandoComando = signal<boolean>(false);
  guardandoTelegram = signal<boolean>(false);
  guardandoForm = signal<boolean>(false);

  // Control de paneles y modales
  menuAbierto = signal<boolean>(false);
  modalMotoAbierto = signal<boolean>(false);
  modalUsuariosAbierto = signal<boolean>(false);
  modalPerfilAbierto = signal<boolean>(false);

  // Formulario Moto (Crear / Editar)
  motoEditandoId = signal<number | null>(null);
  formMotoPlaca = signal<string>('');
  formMotoCodigo = signal<string>('');
  formMotoModelo = signal<string>('');
  formMotoTelegram = signal<string>('');
  formMotoUsuarioId = signal<number | null>(null);

  // Edición rápida de Telegram en tarjeta de mapa
  telegramInputDetalle = signal<string>('');

  // Formulario Usuario (Crear / Editar)
  usuarioEditandoId = signal<number | null>(null);
  formUserNombre = signal<string>('');
  formUserEmail = signal<string>('');
  formUserPassword = signal<string>('');
  formUserRol = signal<string>('cliente');

  // Formulario Cambio de Contraseña (Perfil)
  passActual = signal<string>('');
  passNueva = signal<string>('');
  passConfirmar = signal<string>('');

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

  esSuperAdmin = computed(() => {
    const rol = (this.usuarioActual()?.rol || '').toLowerCase();
    return rol === 'superadmin' || rol === 'admin' || rol === 'administrador';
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
    this.cargarPerfilLocal();
    this.inicializarMapa();
    this.cargarUnidades();
    this.cargarUsuarios();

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

  private cargarPerfilLocal(): void {
    try {
      const raw = localStorage.getItem('usuario');
      if (raw) {
        const u = JSON.parse(raw);
        this.usuarioActual.set({
          id: u.id || 1,
          nombre: u.nombre || u.name || 'Administrador',
          email: u.email || u.correo || 'admin@movilevolution.com',
          rol: u.rol || u.role || 'admin'
        });
      } else {
        this.usuarioActual.set({
          id: 1,
          nombre: 'Super Admin',
          email: 'admin@movilevolution.com',
          rol: 'admin'
        });
      }
    } catch {
      // Ignorar si no hay JSON válido
    }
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
    const limpia = fechaStr.includes('T') ? fechaStr : fechaStr.replace(' ', 'T');
    const conZona = /(Z|[+-]\d{2}:?\d{2})$/.test(limpia) ? limpia : `${limpia}Z`;
    return new Date(conZona).getTime();
  }

  // =========================================================================
  // 1. GESTIÓN DE MOTOCICLETAS (LISTAR, CREAR, EDITAR, ELIMINAR, BLOQUEO)
  // =========================================================================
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

            const prev = this.ultimasCoords.get(m.codigo_dispositivo);
            if (lat !== 0 && lng !== 0) {
              if (!prev || prev.lat !== lat || prev.lng !== lng) {
                this.ultimasCoords.set(m.codigo_dispositivo, { lat, lng, vistoEn: ahora });
              }
            }

            const lastTime = fechaStr ? this.parsearFechaUtc(fechaStr) : 0;
            const activoPorFecha = lastTime > 0 && Math.abs(ahora - lastTime) < 180000;
            const activoPorCambio = (this.ultimasCoords.get(m.codigo_dispositivo)?.vistoEn ?? 0) > (ahora - 120000);
            const enLinea = Boolean(m.en_linea || m.online || activoPorFecha || activoPorCambio);

            return {
              ...m,
              telegram_chat_id: chatId,
              usuario_id: m.usuario_id ?? m.user_id ?? null,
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
            const actualizada = procesadas.find(u => u.id === actual.id);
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

    // Eliminar marcadores de motos borradas
    const idsVigentes = new Set(lista.map(m => m.codigo_dispositivo));
    this.markers.forEach((marker, codigo) => {
      if (!idsVigentes.has(codigo)) {
        marker.remove();
        this.markers.delete(codigo);
      }
    });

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

  abrirModalNuevaMoto(): void {
    this.motoEditandoId.set(null);
    this.formMotoPlaca.set('');
    this.formMotoCodigo.set('');
    this.formMotoModelo.set('');
    this.formMotoTelegram.set('');
    this.formMotoUsuarioId.set(this.usuarioActual()?.id ?? null);
    this.modalMotoAbierto.set(true);
  }

  abrirModalEditarMoto(moto: MotoUnidad, event?: Event): void {
    event?.stopPropagation();
    this.motoEditandoId.set(moto.id);
    this.formMotoPlaca.set(moto.placa || '');
    this.formMotoCodigo.set(moto.codigo_dispositivo || '');
    this.formMotoModelo.set(moto.modelo || '');
    this.formMotoTelegram.set(moto.telegram_chat_id || '');
    this.formMotoUsuarioId.set(moto.usuario_id ?? null);
    this.modalMotoAbierto.set(true);
  }

  guardarMoto(): void {
    const placa = this.formMotoPlaca().trim().toUpperCase();
    const codigo = this.formMotoCodigo().trim().toUpperCase();
    const modelo = this.formMotoModelo().trim();
    const telegramChatId = this.formMotoTelegram().trim();
    const usuarioId = this.formMotoUsuarioId();

    if (!placa || !codigo) {
      alert('Ingresa al menos la placa y el código del dispositivo.');
      return;
    }

    const payload = {
      placa,
      codigo_dispositivo: codigo,
      modelo,
      telegram_chat_id: telegramChatId || null,
      usuario_id: usuarioId ? Number(usuarioId) : null
    };

    this.guardandoForm.set(true);
    const idEdit = this.motoEditandoId();

    const peticion$ = idEdit
      ? this.http.put(`${this.apiUrl}/motos/${idEdit}`, payload, { headers: this.getHeaders() })
      : this.http.post(`${this.apiUrl}/motos`, payload, { headers: this.getHeaders() });

    peticion$.subscribe({
      next: () => {
        this.guardandoForm.set(false);
        this.modalMotoAbierto.set(false);
        this.cargarUnidades();
      },
      error: (err) => {
        this.guardandoForm.set(false);
        alert(err.error?.error || 'Error al guardar la motocicleta.');
      }
    });
  }

  eliminarMoto(moto: MotoUnidad): void {
    if (!confirm(`¿Eliminar definitivamente la unidad ${moto.placa || moto.codigo_dispositivo}?`)) {
      return;
    }

    this.http
      .delete(`${this.apiUrl}/motos/${moto.id}`, { headers: this.getHeaders() })
      .subscribe({
        next: () => {
          if (this.unidadSeleccionada()?.id === moto.id) {
            this.unidadSeleccionada.set(null);
          }
          this.modalMotoAbierto.set(false);
          this.cargarUnidades();
        },
        error: (err) => {
          alert(err.error?.error || 'No se pudo eliminar la motocicleta.');
        }
      });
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
          alert('Chat ID de Telegram guardado.');
        },
        error: () => {
          this.guardandoTelegram.set(false);
          alert('No se pudo actualizar el Chat ID.');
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

  // =========================================================================
  // 2. GESTIÓN DE USUARIOS (LISTAR, CREAR, EDITAR, ELIMINAR)
  // =========================================================================
  cargarUsuarios(): void {
    this.http
      .get<any>(`${this.apiUrl}/usuarios`, { headers: this.getHeaders() })
      .subscribe({
        next: (resp) => {
          const lista: any[] = Array.isArray(resp) ? resp : (resp.usuarios || resp.data || []);
          this.usuarios.set(
            lista.map(u => ({
              id: u.id,
              nombre: u.nombre || u.name || 'Sin nombre',
              email: u.email || u.correo || '',
              rol: u.rol || u.role || 'cliente',
              activo: u.activo ?? true
            }))
          );
        },
        error: () => {
          // Si el rol actual no tiene permiso para listar usuarios, mantener lista vacía
        }
      });
  }

  abrirModalUsuarios(): void {
    this.limpiarFormularioUsuario();
    this.cargarUsuarios();
    this.modalUsuariosAbierto.set(true);
  }

  limpiarFormularioUsuario(): void {
    this.usuarioEditandoId.set(null);
    this.formUserNombre.set('');
    this.formUserEmail.set('');
    this.formUserPassword.set('');
    this.formUserRol.set('cliente');
  }

  editarUsuario(user: UsuarioSistema): void {
    this.usuarioEditandoId.set(user.id);
    this.formUserNombre.set(user.nombre);
    this.formUserEmail.set(user.email);
    this.formUserPassword.set('');
    this.formUserRol.set(user.rol);
  }

  guardarUsuario(): void {
    const nombre = this.formUserNombre().trim();
    const email = this.formUserEmail().trim().toLowerCase();
    const password = this.formUserPassword().trim();
    const rol = this.formUserRol();
    const idEdit = this.usuarioEditandoId();

    if (!nombre || !email) {
      alert('Completa el nombre y correo del usuario.');
      return;
    }
    if (!idEdit && !password) {
      alert('Ingresa una contraseña inicial para el nuevo usuario.');
      return;
    }

    const payload: any = { nombre, email, rol };
    if (password) payload.password = password;

    this.guardandoForm.set(true);
    const peticion$ = idEdit
      ? this.http.put(`${this.apiUrl}/usuarios/${idEdit}`, payload, { headers: this.getHeaders() })
      : this.http.post(`${this.apiUrl}/usuarios`, payload, { headers: this.getHeaders() });

    peticion$.subscribe({
      next: () => {
        this.guardandoForm.set(false);
        this.limpiarFormularioUsuario();
        this.cargarUsuarios();
        alert(idEdit ? 'Usuario actualizado.' : 'Usuario creado correctamente.');
      },
      error: (err) => {
        this.guardandoForm.set(false);
        alert(err.error?.error || 'Error al guardar el usuario.');
      }
    });
  }

  eliminarUsuario(user: UsuarioSistema): void {
    if (user.id === this.usuarioActual()?.id) {
      alert('No puedes eliminar tu propio usuario en sesión.');
      return;
    }
    if (!confirm(`¿Eliminar la cuenta de ${user.nombre} (${user.email})?`)) {
      return;
    }

    this.http
      .delete(`${this.apiUrl}/usuarios/${user.id}`, { headers: this.getHeaders() })
      .subscribe({
        next: () => {
          this.cargarUsuarios();
        },
        error: (err) => {
          alert(err.error?.error || 'No se pudo eliminar el usuario.');
        }
      });
  }

  // =========================================================================
  // 3. PERFIL Y CAMBIO DE CONTRASEÑA
  // =========================================================================
  abrirModalPerfil(): void {
    this.passActual.set('');
    this.passNueva.set('');
    this.passConfirmar.set('');
    this.modalPerfilAbierto.set(true);
  }

  cambiarContrasena(): void {
    const actual = this.passActual().trim();
    const nueva = this.passNueva().trim();
    const confirmar = this.passConfirmar().trim();

    if (!actual || !nueva) {
      alert('Ingresa tu contraseña actual y la nueva contraseña.');
      return;
    }
    if (nueva.length < 6) {
      alert('La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (nueva !== confirmar) {
      alert('La confirmación de la nueva contraseña no coincide.');
      return;
    }

    this.guardandoForm.set(true);
    this.http
      .post(
        `${this.apiUrl}/auth/cambiar-password`,
        { password_actual: actual, password_nueva: nueva },
        { headers: this.getHeaders() }
      )
      .subscribe({
        next: () => {
          this.guardandoForm.set(false);
          this.modalPerfilAbierto.set(false);
          alert('Contraseña actualizada exitosamente.');
        },
        error: (err) => {
          this.guardandoForm.set(false);
          alert(err.error?.error || 'Contraseña actual incorrecta o error en el servidor.');
        }
      });
  }

  // =========================================================================
  // UTILIDADES UI
  // =========================================================================
  seleccionarUnidad(moto: MotoUnidad, centrar = true): void {
    this.unidadSeleccionada.set(moto);
    this.telegramInputDetalle.set(moto.telegram_chat_id || '');
    this.menuAbierto.set(false);
    if (centrar && this.map && moto.latitud !== 0 && moto.longitud !== 0) {
      this.map.flyTo([moto.latitud, moto.longitud], 17, { duration: 0.8 });
    }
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