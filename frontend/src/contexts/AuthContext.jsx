/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { clearStoredAuth, isTokenExpired } from './authUtils';

const AuthContext = createContext(null);

const readStoredUser = () => {
  try {
    const token = localStorage.getItem('token');

    if (!token) return null;

    if (isTokenExpired(token)) {
      clearStoredAuth();
      //localStorage.removeItem('mustChangePassword');
      return null;
    }

    return {
      token,
      role: localStorage.getItem('role'),
      fullName: localStorage.getItem('fullName'),
      userId: localStorage.getItem('userId'),
      mustChangePassword: localStorage.getItem('mustChangePassword') === 'true',
    };
  } catch {
    return null;
  }
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(readStoredUser);

  useEffect(() => {
    const handleStorage = (event) => {
      if (event.key === null || event.key === 'token' || event.key === 'mustChangePassword') {
        setUser(readStoredUser());
      }
    };

    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const login = useCallback((userData) => {
    const normalizedUser = {
      token: userData?.token || '',
      role: userData?.role || '',
      fullName: userData?.fullName || userData?.name || 'User',
      userId: userData?.userId || userData?.id || null,
      mustChangePassword: Boolean(userData?.mustChangePassword),
    };

    if (normalizedUser.token) {
      localStorage.setItem('token', normalizedUser.token);
      localStorage.setItem('role', normalizedUser.role);
      localStorage.setItem('fullName', normalizedUser.fullName);
      localStorage.setItem('userId', String(normalizedUser.userId ?? ''));
      localStorage.setItem('mustChangePassword', String(normalizedUser.mustChangePassword));
    }

    setUser(normalizedUser);
    return normalizedUser;
  }, []);

  const completePasswordChange = useCallback((newToken) => {
    localStorage.setItem('mustChangePassword', 'false');
    if (newToken) {
      localStorage.setItem('token', newToken);
    }
    setUser((prev) =>
      prev
        ? {
            ...prev,
            token: newToken || prev.token,
            mustChangePassword: false,
          }
        : null
    );
  }, []);

  const logout = useCallback(() => {
    //localStorage.removeItem('mustChangePassword');
    clearStoredAuth();
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({
      user,
      token: user?.token || null,
      role: user?.role || null,
      isAuthenticated: Boolean(user?.token),
      mustChangePassword: Boolean(user?.mustChangePassword),
      login,
      completePasswordChange,
      logout,
    }),
    [user, login, completePasswordChange, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }

  return context;
}