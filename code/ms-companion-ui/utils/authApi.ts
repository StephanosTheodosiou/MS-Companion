import type { AuthResponse, LoginRequest, RegisterRequest, User } from '@/types/auth';
import { api } from '@/utils/apiClient';

/** Endpoints of `AuthController` (MSCompanion.Api/Controllers/AuthController.cs). */
export const authApi = {
  login: (request: LoginRequest) =>
    api.post<AuthResponse>('/api/auth/login', { ...request, rememberMe: true }, { auth: false }),

  register: (request: RegisterRequest) =>
    api.post<AuthResponse>('/api/auth/register', { ...request, rememberMe: true }, { auth: false }),

  me: () => api.get<User>('/api/auth/me'),

  deleteAccount: (password: string) => api.post<void>('/api/auth/delete-account', { password }),
};
