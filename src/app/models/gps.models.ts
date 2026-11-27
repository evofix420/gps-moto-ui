export type RolUsuario = 'super_admin' | 'admin' | 'supervisor';

export interface Usuario {
  id: number;
  nombre: string;
  email: string;
  rol: RolUsuario;
  admin_id: number | null;
  telegram_chat_id: string | null;
  activo?: boolean;
  created_at?: string;
}

export interface LoginResponse {
  token: string;
  usuario: Usuario;
}

export interface Moto {
  id: number;
  admin_id: number;
  codigo_dispositivo: string;
  placa: string;
  marca_modelo: string;
  color: string | null;
  conductor_nombre: string | null;
  conductor_telefono: string | null;
  modo_vigilancia: boolean;
  en_movimiento: boolean;
  motor_bloqueado: boolean;
  ultima_latitud: number | null;
  ultima_longitud: number | null;
  ultima_velocidad: number;
  voltaje_bateria: number | null;
  bateria_telefono: number | null;
  ultima_conexion: string | null;
  activo: boolean;
  created_at: string;
}