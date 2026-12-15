import type { PictureInput } from '@/features/pictures/api';
export interface RegisterRequest {
  picture?: PictureInput;
  username: string;
  password: string;
  email: string;
  language?: 'fr' | 'en' | 'es';
}

export type LoginRequest = Pick<RegisterRequest, 'email' | 'password'>;

export interface User {
  /** Account UUID. */
  id: string;
  username: string;
  role: 'user' | 'admin' | 'watcher';
  picture_url?: string | null;
}

/** Private account data returned only by authenticated self-service routes. */
export interface AccountUser extends User {
  email?: string | null;
  pending_email?: string | null;
  email_verified_at?: string | null;
}

/** Registration creates an account without authenticating it. */
export type RegisterResponse = Pick<User, 'id' | 'username'>;

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
}
export interface StoredSession extends TokenResponse {
  expiresAt: number;
}

export interface MfaChallenge {
  mfa_required: true;
  mfa_token: string;
  expires_in: number;
}
export type LoginResponse = TokenResponse | MfaChallenge;
