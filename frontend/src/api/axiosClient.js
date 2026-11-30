import axios from 'axios';
import { clearStoredAuth } from '../contexts/authUtils';

const axiosClient = axios.create({
  baseURL: import.meta.env.VITE_API_URL || 'https://localhost:44324/api', //'https://localhost:7129/api',
  headers: {
    'Content-Type': 'application/json',
  },
});

axiosClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');

  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  return config;
});

axiosClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const isLoginRequest = error.config?.url?.toLowerCase().includes('/auth/login');

    if (error.response?.status === 401 && !isLoginRequest) {
      const authReason = error.response.headers?.['x-auth-reason'];

      // Đang dùng mật khẩu tạm: giữ lại token để gọi /Auth/change-password và chuyển sang trang đổi MK
      if (authReason === 'must-change-password') {
        localStorage.setItem('mustChangePassword', 'true');
        if (window.location.pathname !== '/change-password') {
          window.location.assign('/change-password');
        }
        return Promise.reject(error);
      }

      // Token hết hạn / không hợp lệ / tài khoản bị khóa: xóa phiên và về trang đăng nhập
      clearStoredAuth();
      //localStorage.removeItem('mustChangePassword');

      if (window.location.pathname !== '/login') {
        const reason = authReason === 'account-changed' ? 'locked' : 'expired';
        const from = encodeURIComponent(window.location.pathname + window.location.search);
        window.location.assign(`/login?reason=${reason}&from=${from}`);
      }
    }

    return Promise.reject(error);
  }
);

export default axiosClient;