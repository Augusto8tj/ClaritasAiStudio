// /src/features/auth/hooks/use-auth.tsx
'use client';

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useRef,
} from 'react';
import {
  type ClaritasUser,
  changePasswordGas,
  getStoredSession,
  loginGas,
  logoutGas,
  registerSelfGas,
  requestPasswordResetGas,
  saveStoredSession,
  updateProfileGas,
  verifySessionGas,
} from '@/services/gasApi';
import { clearAllUserLocalCaches, syncAllUserData } from '@/services/gasStore';

export type InactivityOption = 0 | 10 | 15 | 20 | 30;

const INACTIVITY_KEY = 'claritas_inactivity_min_v1';

interface AuthContextType {
  user: ClaritasUser | null;
  token: string | null;
  loading: boolean;
  isAdmin: boolean;
  needsPasswordChange: boolean;
  isLocked: boolean;
  inactivityMinutes: InactivityOption;
  remainingSeconds: number;
  setInactivityMinutes: (mins: InactivityOption) => void;
  lockScreen: () => void;
  unlockScreen: (password: string) => Promise<{ success: boolean; error?: string }>;
  login: (
    loginId: string,
    password: string
  ) => Promise<{ success: boolean; precisaTrocarSenha?: boolean; error?: string }>;
  logout: () => Promise<void>;
  register: (payload: {
    nome: string;
    login: string;
    senha: string;
    grupoOuSetor?: string;
    cargoOuFuncao?: string;
  }) => Promise<{ success: boolean; message?: string; error?: string }>;
  requestPasswordReset: (
    loginId: string
  ) => Promise<{ success: boolean; message?: string; error?: string }>;
  changePassword: (
    currentPassword: string,
    newPassword: string
  ) => Promise<{ success: boolean; message?: string; error?: string }>;
  updateProfile: (
    nome: string,
    preferencias?: Record<string, unknown>
  ) => Promise<{ success: boolean; error?: string }>;
  updateUser: (updatedUser: ClaritasUser) => void;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  token: null,
  loading: true,
  isAdmin: false,
  needsPasswordChange: false,
  isLocked: false,
  inactivityMinutes: 15,
  remainingSeconds: 900,
  setInactivityMinutes: () => {},
  lockScreen: () => {},
  unlockScreen: async () => ({ success: false }),
  login: async () => ({ success: false }),
  logout: async () => {},
  register: async () => ({ success: false }),
  requestPasswordReset: async () => ({ success: false }),
  changePassword: async () => ({ success: false }),
  updateProfile: async () => ({ success: false }),
  updateUser: () => {},
});

function readSavedInactivity(): InactivityOption {
  if (typeof window === 'undefined') return 15;
  const rawStr = window.localStorage.getItem(INACTIVITY_KEY);
  if (rawStr === null) return 15;
  const raw = Number(rawStr);
  if (raw === 0 || raw === 10 || raw === 15 || raw === 20 || raw === 30) return raw;
  return 15;
}

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUser] = useState<ClaritasUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsPasswordChange, setNeedsPasswordChange] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [inactivityMinutes, setInactivityMinutesState] = useState<InactivityOption>(15);
  const [remainingSeconds, setRemainingSeconds] = useState(15 * 60);

  const lastActivityRef = useRef<number>(Date.now());
  const inactivityMinRef = useRef<InactivityOption>(15);

  const setInactivityMinutes = useCallback((mins: InactivityOption) => {
    setInactivityMinutesState(mins);
    inactivityMinRef.current = mins;
    lastActivityRef.current = Date.now();
    setRemainingSeconds(mins * 60);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(INACTIVITY_KEY, String(mins));
    }
  }, []);

  // Carrega sessão armazenada e valida no servidor em background
  useEffect(() => {
    const savedMins = readSavedInactivity();
    setInactivityMinutesState(savedMins);
    inactivityMinRef.current = savedMins;
    setRemainingSeconds(savedMins * 60);

    let active = true;
    const init = async () => {
      const stored = getStoredSession();
      if (!stored) {
        if (active) setLoading(false);
        return;
      }
      if (active) {
        setUser(stored.user);
        setToken(stored.token);
        setNeedsPasswordChange(Boolean(stored.user.precisaTrocarSenha));
      }

      const check = await verifySessionGas();
      if (!active) return;

      if (check.valid && check.user) {
        setUser(check.user);
        setNeedsPasswordChange(Boolean(check.user.precisaTrocarSenha));
        void syncAllUserData(check.user.id);
      } else {
        clearAllUserLocalCaches();
        setUser(null);
        setToken(null);
        setNeedsPasswordChange(false);
      }
      setLoading(false);
    };

    void init();
    return () => {
      active = false;
    };
  }, []);

  // Monitora atividade do usuário e executa contagem regressiva de inatividade
  useEffect(() => {
    if (!user || isLocked) return;

    if (inactivityMinutes === 0) {
      setRemainingSeconds(0);
      return;
    }

    lastActivityRef.current = Date.now();
    setRemainingSeconds(inactivityMinRef.current * 60);

    const resetActivity = () => {
      lastActivityRef.current = Date.now();
    };

    const events: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'keydown',
      'scroll',
      'touchstart',
    ];
    events.forEach((ev) => window.addEventListener(ev, resetActivity, { passive: true }));

    const interval = setInterval(() => {
      if (inactivityMinRef.current === 0) return;
      const elapsedSec = Math.floor((Date.now() - lastActivityRef.current) / 1000);
      const totalSec = inactivityMinRef.current * 60;
      const left = Math.max(0, totalSec - elapsedSec);
      setRemainingSeconds(left);
      if (left <= 0) {
        setIsLocked(true);
      }
    }, 1000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, resetActivity));
      clearInterval(interval);
    };
  }, [user, isLocked, inactivityMinutes]);

  const login = useCallback(async (loginId: string, password: string) => {
    // Limpa caches de eventual conta anterior antes de entrar na nova
    clearAllUserLocalCaches();
    const res = await loginGas(loginId, password);
    if (!res.success || !res.user || !res.token) {
      return { success: false, error: res.error || 'Falha ao fazer login.' };
    }
    setUser(res.user);
    setToken(res.token);
    setIsLocked(false);
    setNeedsPasswordChange(Boolean(res.precisaTrocarSenha));
    lastActivityRef.current = Date.now();
    setRemainingSeconds(inactivityMinRef.current * 60);
    void syncAllUserData(res.user.id, true);
    return { success: true, precisaTrocarSenha: Boolean(res.precisaTrocarSenha) };
  }, []);

  const logout = useCallback(async () => {
    await logoutGas();
    clearAllUserLocalCaches();
    setUser(null);
    setToken(null);
    setIsLocked(false);
    setNeedsPasswordChange(false);
  }, []);

  const lockScreen = useCallback(() => {
    if (user) setIsLocked(true);
  }, [user]);

  const unlockScreen = useCallback(
    async (password: string) => {
      if (!user) return { success: false, error: 'Sessão não encontrada.' };
      const res = await loginGas(user.login, password);
      if (!res.success || !res.user || !res.token) {
        return { success: false, error: res.error || 'Senha incorreta.' };
      }
      setUser(res.user);
      setToken(res.token);
      setIsLocked(false);
      lastActivityRef.current = Date.now();
      setRemainingSeconds(inactivityMinRef.current * 60);
      return { success: true };
    },
    [user]
  );

  const register = useCallback(
    async (payload: {
      nome: string;
      login: string;
      senha: string;
      grupoOuSetor?: string;
      cargoOuFuncao?: string;
    }) => {
      const res = await registerSelfGas(payload);
      return { success: res.success, message: res.message, error: res.error };
    },
    []
  );

  const requestPasswordReset = useCallback(async (loginId: string) => {
    const res = await requestPasswordResetGas(loginId);
    return { success: res.success, message: res.message, error: res.error };
  }, []);

  const changePassword = useCallback(async (currentPassword: string, newPassword: string) => {
    const res = await changePasswordGas(currentPassword, newPassword);
    if (res.success) {
      setNeedsPasswordChange(false);
      setUser((prev) => {
        if (!prev) return null;
        const updated = { ...prev, precisaTrocarSenha: false };
        const session = getStoredSession();
        if (session) saveStoredSession({ ...session, user: updated });
        return updated;
      });
    }
    return { success: res.success, message: res.message, error: res.error };
  }, []);

  const updateProfile = useCallback(
    async (nome: string, preferencias?: Record<string, unknown>) => {
      const res = await updateProfileGas(nome, preferencias);
      if (res.success && res.user) {
        setUser(res.user);
        return { success: true };
      }
      return { success: false, error: res.error };
    },
    []
  );

  const updateUser = useCallback((updatedUser: ClaritasUser) => {
    setUser(updatedUser);
    const session = getStoredSession();
    if (session) {
      saveStoredSession({ ...session, user: updatedUser });
    }
  }, []);

  const isAdmin = user?.nivel === 'ADMIN';

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        loading,
        isAdmin,
        needsPasswordChange,
        isLocked,
        inactivityMinutes,
        remainingSeconds,
        setInactivityMinutes,
        lockScreen,
        unlockScreen,
        login,
        logout,
        register,
        requestPasswordReset,
        changePassword,
        updateProfile,
        updateUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
export type { ClaritasUser };
