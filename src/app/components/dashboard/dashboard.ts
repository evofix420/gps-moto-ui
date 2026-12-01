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
  admin_id: number;
  codigo_dispositivo: string;
  placa: string;
  marca_modelo: string;
  color?: string | null;
  conductor_nombre?: string | null;
  conductor_telefono?: string | null;
  ultima_latitud: number;
  ultima_longitud: number;
  ultima_velocidad: number;
  bateria_telefono: number;
  voltaje_bateria: number | null;
  modo_vigilancia: boolean;
  motor_bloqueado: boolean;
  en_movimiento: boolean;
  ultima_conexion?: string | null;
  en_linea?: boolean;
}

export interface UsuarioSistema {
  id: number;
  nombre: string;
  email: string;
  rol: string;
  admin_id?: number | null;
  telegram_chat_id?: string | null;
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

  unidades = signal<MotoUnidad[]>([]);
  usuarios = signal<UsuarioSistema[]>([]);
  usuarioActual = signal<UsuarioSistema | null>(null);
  unidadSeleccionada = signal<MotoUnidad | null>(null);

  filtroBusqueda = signal<string>('');
  cargando = signal<boolean>(false);
  procesandoComando = signal<boolean>(false);
  guardandoForm = signal<boolean>(false);

  menuAbierto = signal<boolean>(false);
  modalMotoAbierto = signal<boolean>(false);
  modalUsuariosAbierto = signal<boolean>(false);
  modalPerfilAbierto = signal<boolean>(false);

  // Formulario Moto
  motoEditandoId = signal<number | null>(null);
  formMotoCodigo = signal<string>('');
  formMotoPlaca = signal<string>('');
  formMotoMarcaModelo = signal<string>('');
  formMotoColor = signal<string>('');
  formMotoConductor = signal<string>('');
  formMotoTelefono = signal<string>('');
  formMotoAdminId = signal<number | null>(null);

  // Formulario Usuario
  usuarioEditandoId = signal<number | null>(null);
  formUserNombre = signal<string>('');
  formUserEmail = signal<string>('');
  formUserPassword = signal<string>('');
  formUserRol = signal<string>('supervisor');
  formUserTelegram = signal<string>('');
  formUserAdminId = signal<number | null>(null);

  // Formulario Perfil
  perfilTelegramInput = signal<string>('');
  passActual = signal<string>('');
  passNueva = signal<string>('');
  passConfirmar = signal<string>('');

  unidadesFiltradas = computed(() => {
    const q = this.filtroBusqueda().trim().toLowerCase();
    if (!q) return this.unidades();
    return this.unidades().filter(
      m =>
        (m.placa && m.placa.toLowerCase().includes(q)) ||
        m.codigo_dispositivo.toLowerCase().includes(q) ||
        (m.marca_modelo && m.marca_modelo.toLowerCase().includes(q)) ||
        (m.conductor_nombre && m.conductor_nombre.toLowerCase().includes(q))
    );
  });

  esSuperAdmin = computed(() => this.usuarioActual()?.rol === 'super_admin');
  puedeAdministrar = computed(() => {
    const rol = this.usuarioActual()?.rol;
    return rol === 'super_admin' || rol === 'admin';
  });

  adminsDisponibles = computed(() =>
    this.usuarios().filter(u => u.rol === 'admin')
  );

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
    this.cargarPerfilDesdeApi();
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

  private cargarPerfilDesdeApi(): void {
    const raw = localStorage.getItem('usuario');
    if (raw) {
      try {
        const u = JSON.parse(raw);
        this.usuarioActual.set(u);
        this.perfilTelegramInput.set(u.telegram_chat_id || '');
      } catch {}
    }

    this.http
      .get<UsuarioSistema>(`${this.apiUrl}/auth/perfil`, { headers: this.getHeaders() })
      .subscribe({
        next: (perfil) => {
          this.usuarioActual.set(perfil);
          this.perfilTelegramInput.set(perfil.telegram_chat_id || '');
          localStorage.setItem('usuario', JSON.stringify(perfil));
        },
        error: (err) => {
          if (err.status === 401 || err.status === 403) this.cerrarSesion();
        }
      });
  }

  cargarUnidades(mostrarLoader = true): void {
    if (mostrarLoader) this.cargando.set(true);

    this.http
      .get<any[]>(`${this.apiUrl}/motos`, { headers: this.getHeaders() })
      .subscribe({
        next: (lista) => {
          const ahora = Date.now();

          const procesadas: MotoUnidad[] = (lista || []).map(m => {
            const lat = Number(m.ultima_latitud ?? 0);
            const lng = Number(m.ultima_longitud ?? 0);
            const vel = Number(m.ultima_velocidad ?? 0);
            const batTel = m.bateria_telefono != null ? Number(m.bateria_telefono) : 100;
            const voltMoto = m.voltaje_bateria != null ? Number(m.voltaje_bateria) : null;

            const lastConn = m.ultima_conexion ? new Date(m.ultima_conexion).getTime() : 0;
            const enLinea = lastConn > 0 && (ahora - lastConn) < 90000;

            return {
              ...m,
              ultima_latitud: isNaN(lat) ? 0 : lat,
              ultima_longitud: isNaN(lng) ? 0 : lng,
              ultima_velocidad: isNaN(vel) ? 0 : vel,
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
          if (err.status === 401 || err.status === 403) this.cerrarSesion();
        }
      });
  }

  private actualizarMarcadoresMapa(lista: MotoUnidad[]): void {
    if (!this.map) return;

    const vigentes = new Set(lista.map(m => m.codigo_dispositivo));
    this.markers.forEach((marker, codigo) => {
      if (!vigentes.has(codigo)) {
        marker.remove();
        this.markers.delete(codigo);
      }
    });

    lista.forEach((moto) => {
      if (!moto.ultima_latitud || !moto.ultima_longitud || (moto.ultima_latitud === 0 && moto.ultima_longitud === 0)) {
        return;
      }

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
        existente.setLatLng([moto.ultima_latitud, moto.ultima_longitud]);
        existente.setIcon(customIcon);
      } else {
        const marker = L.marker([moto.ultima_latitud, moto.ultima_longitud], { icon: customIcon })
          .addTo(this.map!)
          .on('click', () => this.seleccionarUnidad(moto, false));
        this.markers.set(moto.codigo_dispositivo, marker);
      }
    });
  }

  abrirModalNuevaMoto(): void {
    this.motoEditandoId.set(null);
    this.formMotoCodigo.set('');
    this.formMotoPlaca.set('');
    this.formMotoMarcaModelo.set('');
    this.formMotoColor.set('');
    this.formMotoConductor.set('');
    this.formMotoTelefono.set('');
    const primerAdmin = this.adminsDisponibles()[0]?.id ?? this.usuarioActual()?.id ?? null;
    this.formMotoAdminId.set(primerAdmin);
    this.modalMotoAbierto.set(true);
  }

  abrirModalEditarMoto(moto: MotoUnidad, event?: Event): void {
    event?.stopPropagation();
    this.motoEditandoId.set(moto.id);
    this.formMotoCodigo.set(moto.codigo_dispositivo || '');
    this.formMotoPlaca.set(moto.placa || '');
    this.formMotoMarcaModelo.set(moto.marca_modelo || '');
    this.formMotoColor.set(moto.color || '');
    this.formMotoConductor.set(moto.conductor_nombre || '');
    this.formMotoTelefono.set(moto.conductor_telefono || '');
    this.formMotoAdminId.set(moto.admin_id ?? null);
    this.modalMotoAbierto.set(true);
  }

  guardarMoto(): void {
    const codigo = this.formMotoCodigo().trim().toUpperCase();
    const placa = this.formMotoPlaca().trim().toUpperCase();
    const marcaModelo = this.formMotoMarcaModelo().trim();

    if (!codigo || !placa || !marcaModelo) {
      alert('Código de dispositivo, placa y marca/modelo son obligatorios.');
      return;
    }

    const payload: any = {
      codigo_dispositivo: codigo,
      placa,
      marca_modelo: marcaModelo,
      color: this.formMotoColor().trim() || null,
      conductor_nombre: this.formMotoConductor().trim() || null,
      conductor_telefono: this.formMotoTelefono().trim() || null
    };

    if (this.esSuperAdmin()) {
      payload.admin_id = Number(this.formMotoAdminId());
    }

    this.guardandoForm.set(true);
    const idEdit = this.motoEditandoId();

    const req$ = idEdit
      ? this.http.put(`${this.apiUrl}/motos/${idEdit}`, payload, { headers: this.getHeaders() })
      : this.http.post(`${this.apiUrl}/motos`, payload, { headers: this.getHeaders() });

    req$.subscribe({
      next: () => {
        this.guardandoForm.set(false);
        this.modalMotoAbierto.set(false);
        this.cargarUnidades();
      },
      error: (err) => {
        this.guardandoForm.set(false);
        alert(err.error?.error || 'Error al guardar motocicleta.');
      }
    });
  }

  eliminarMoto(): void {
    const idEdit = this.motoEditandoId();
    if (!idEdit) return;
    if (!confirm(`¿Eliminar definitivamente la unidad ${this.formMotoPlaca()}?`)) return;

    this.http
      .delete(`${this.apiUrl}/motos/${idEdit}`, { headers: this.getHeaders() })
      .subscribe({
        next: () => {
          if (this.unidadSeleccionada()?.id === idEdit) {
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

  alternarVigilancia(moto: MotoUnidad): void {
    this.procesandoComando.set(true);
    this.http
      .patch(
        `${this.apiUrl}/motos/${moto.id}/vigilancia`,
        { modo_vigilancia: !moto.modo_vigilancia },
        { headers: this.getHeaders() }
      )
      .subscribe({
        next: () => {
          this.procesandoComando.set(false);
          this.cargarUnidades(false);
        },
        error: (err) => {
          this.procesandoComando.set(false);
          alert(err.error?.error || 'Error al cambiar modo vigilancia.');
        }
      });
  }

  alternarBloqueoMotor(moto: MotoUnidad): void {
    const nuevoEstado = !moto.motor_bloqueado;
    const texto = nuevoEstado ? 'BLOQUEAR (apagar)' : 'DESBLOQUEAR';
    if (!confirm(`¿Confirmas ${texto} el motor de ${moto.placa}?`)) return;

    this.procesandoComando.set(true);
    this.http
      .patch(
        `${this.apiUrl}/motos/${moto.id}/bloqueo-motor`,
        { motor_bloqueado: nuevoEstado },
        { headers: this.getHeaders() }
      )
      .subscribe({
        next: () => {
          this.procesandoComando.set(false);
          this.cargarUnidades(false);
        },
        error: (err) => {
          this.procesandoComando.set(false);
          alert(err.error?.error || 'No se pudo enviar orden de bloqueo.');
        }
      });
  }

  cargarUsuarios(): void {
    if (!this.puedeAdministrar()) return;

    this.http
      .get<UsuarioSistema[]>(`${this.apiUrl}/usuarios`, { headers: this.getHeaders() })
      .subscribe({
        next: (lista) => this.usuarios.set(lista || []),
        error: () => {}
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
    this.formUserRol.set(this.esSuperAdmin() ? 'admin' : 'supervisor');
    this.formUserTelegram.set('');
    this.formUserAdminId.set(this.adminsDisponibles()[0]?.id ?? null);
  }

  editarUsuario(user: UsuarioSistema): void {
    this.usuarioEditandoId.set(user.id);
    this.formUserNombre.set(user.nombre);
    this.formUserEmail.set(user.email);
    this.formUserPassword.set('');
    this.formUserRol.set(user.rol);
    this.formUserTelegram.set(user.telegram_chat_id || '');
    this.formUserAdminId.set(user.admin_id ?? null);
  }

  guardarUsuario(): void {
    const nombre = this.formUserNombre().trim();
    const email = this.formUserEmail().trim().toLowerCase();
    const password = this.formUserPassword().trim();
    const rol = this.esSuperAdmin() ? this.formUserRol() : 'supervisor';
    const telegramChatId = this.formUserTelegram().trim();
    const idEdit = this.usuarioEditandoId();

    if (!nombre || !email) {
      alert('Nombre y correo son obligatorios.');
      return;
    }
    if (!idEdit && !password) {
      alert('Ingresa una contraseña para el nuevo usuario.');
      return;
    }

    const payload: any = {
      nombre,
      email,
      rol,
      telegram_chat_id: telegramChatId || null
    };
    if (password) payload.password = password;
    if (this.esSuperAdmin() && rol === 'supervisor') {
      payload.admin_id = Number(this.formUserAdminId());
    }

    this.guardandoForm.set(true);
    const req$ = idEdit
      ? this.http.put(`${this.apiUrl}/usuarios/${idEdit}`, payload, { headers: this.getHeaders() })
      : this.http.post(`${this.apiUrl}/usuarios`, payload, { headers: this.getHeaders() });

    req$.subscribe({
      next: () => {
        this.guardandoForm.set(false);
        this.limpiarFormularioUsuario();
        this.cargarUsuarios();
        alert(idEdit ? 'Usuario actualizado.' : 'Usuario creado correctamente.');
      },
      error: (err) => {
        this.guardandoForm.set(false);
        alert(err.error?.error || 'Error al guardar usuario.');
      }
    });
  }

  eliminarUsuario(user: UsuarioSistema): void {
    if (user.id === this.usuarioActual()?.id) {
      alert('No puedes eliminar tu propia cuenta.');
      return;
    }
    if (!confirm(`¿Eliminar al usuario ${user.nombre}?`)) return;

    this.http
      .delete(`${this.apiUrl}/usuarios/${user.id}`, { headers: this.getHeaders() })
      .subscribe({
        next: () => this.cargarUsuarios(),
        error: (err) => alert(err.error?.error || 'No se pudo eliminar usuario.')
      });
  }

  abrirModalPerfil(): void {
    this.perfilTelegramInput.set(this.usuarioActual()?.telegram_chat_id || '');
    this.passActual.set('');
    this.passNueva.set('');
    this.passConfirmar.set('');
    this.modalPerfilAbierto.set(true);
  }

  guardarTelegramPerfil(): void {
    const user = this.usuarioActual();
    if (!user) return;
    const chatId = this.perfilTelegramInput().trim();

    this.guardandoForm.set(true);
    this.http
      .patch(
        `${this.apiUrl}/usuarios/${user.id}/telegram`,
        { telegram_chat_id: chatId || null },
        { headers: this.getHeaders() }
      )
      .subscribe({
        next: () => {
          this.guardandoForm.set(false);
          this.cargarPerfilDesdeApi();
          alert('Chat ID de Telegram guardado para alertas de tu flota.');
        },
        error: (err) => {
          this.guardandoForm.set(false);
          alert(err.error?.error || 'Error al guardar Chat ID.');
        }
      });
  }

  cambiarContrasena(): void {
    const actual = this.passActual().trim();
    const nueva = this.passNueva().trim();
    const confirmar = this.passConfirmar().trim();

    if (!actual || !nueva) {
      alert('Completa la contraseña actual y la nueva.');
      return;
    }
    if (nueva.length < 6) {
      alert('La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (nueva !== confirmar) {
      alert('Las contraseñas nuevas no coinciden.');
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
          this.passActual.set('');
          this.passNueva.set('');
          this.passConfirmar.set('');
          alert('Contraseña actualizada correctamente.');
        },
        error: (err) => {
          this.guardandoForm.set(false);
          alert(err.error?.error || 'Contraseña actual incorrecta.');
        }
      });
  }

  seleccionarUnidad(moto: MotoUnidad, centrar = true): void {
    this.unidadSeleccionada.set(moto);
    this.menuAbierto.set(false);
    if (centrar && this.map && moto.ultima_latitud !== 0 && moto.ultima_longitud !== 0) {
      this.map.flyTo([moto.ultima_latitud, moto.ultima_longitud], 17, { duration: 0.8 });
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