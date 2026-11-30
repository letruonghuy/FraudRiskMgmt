import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import axiosClient from '../api/axiosClient';
import AlertListPage from '../pages/AlertListPage';

vi.mock('../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    role: 'Officer',
    user: { userId: 10, fullName: 'Officer Nguyễn Văn A' },
  }),
}));

vi.mock('../pages/AlertDrawer', () => ({
  default: () => null,
}));

const MOCK_ALERTS_RESPONSE = {
  page: 1,
  pageSize: 10,
  totalCount: 3,
  items: [
    {
      alertId: 501,
      customerName: 'Phạm Minh Khoa',
      amount: 2000000,
      riskScore: 0.91,
      riskLevel: 'Critical',
      status: 'Assigned',
      assignedTo: 10,
      assignedToName: 'Officer Nguyễn Văn A',
      caseId: null,
      createAt: '2026-11-27T08:00:00Z',
    },
    {
      alertId: 502,
      customerName: 'Phạm Minh Khoa',
      amount: 1500000,
      riskScore: 0.86,
      riskLevel: 'High',
      status: 'Assigned',
      assignedTo: 10,
      assignedToName: 'Officer Nguyễn Văn A',
      caseId: null,
      createAt: '2026-11-27T08:05:00Z',
    },
    {
      alertId: 503,
      customerName: 'Đặng Thu Hà',
      amount: 500000,
      riskScore: 0.4,
      riskLevel: 'Low',
      status: 'New',
      assignedTo: null,
      assignedToName: null,
      caseId: null,
      createAt: '2026-11-27T08:10:00Z',
    },
  ],
};

describe('AlertListPage', () => {
  it('cho phép chọn nhiều cảnh báo được phân công, xem trước và xác nhận gộp thành Case', async () => {
    axiosClient.get.mockResolvedValue({ data: MOCK_ALERTS_RESPONSE });
    axiosClient.post.mockImplementation((url) => {
      if (url === '/Case/merge-preview') {
        return Promise.resolve({
          data: {
            isValid: true,
            mergePattern: 'SameCustomer',
            correlationKey: 'C19038811',
            primaryCustomerName: 'Phạm Minh Khoa',
            distinctCustomerCount: 1,
            alertCount: 2,
            totalAmount: 3500000,
            highestRiskScore: 0.91,
            highestRiskLevel: 'Critical',
            earliestTransactionTime: '2026-11-27T08:00:00Z',
            latestTransactionTime: '2026-11-27T08:05:00Z',
            alerts: [
              {
                alertId: 501,
                customerName: 'Phạm Minh Khoa',
                nameOrig: 'C19038811',
                nameDest: 'M111',
                amount: 2000000,
                transactionTime: '2026-11-27T08:00:00Z',
              },
              {
                alertId: 502,
                customerName: 'Phạm Minh Khoa',
                nameOrig: 'C19038811',
                nameDest: 'M222',
                amount: 1500000,
                transactionTime: '2026-11-27T08:05:00Z',
              },
            ],
          },
        });
      }
      return Promise.resolve({ data: { caseId: 88 } });
    });

    render(
      <MemoryRouter>
        <AlertListPage />
      </MemoryRouter>
    );

    expect(await screen.findByText('#501')).toBeInTheDocument();

    // Cảnh báo chưa phân công (#503) không được phép chọn gộp
    expect(screen.getByLabelText('Chọn cảnh báo 503 để gộp')).toBeDisabled();

    // Chọn 2 cảnh báo hợp lệ (#501 và #502)
    fireEvent.click(screen.getByLabelText('Chọn cảnh báo 501 để gộp'));
    fireEvent.click(screen.getByLabelText('Chọn cảnh báo 502 để gộp'));

    fireEvent.click(screen.getByRole('button', { name: /Xem trước & Gộp 2 cảnh báo/i }));

    expect(await screen.findByText('Xác nhận gộp 2 cảnh báo thành 1 Case')).toBeInTheDocument();

    // Nút xác nhận bị khóa khi chưa nhập đủ lý do tối thiểu 5 ký tự
    const confirmBtn = screen.getByRole('button', { name: /Xác nhận gộp hồ sơ/i });
    expect(confirmBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Lý do gộp hồ sơ/i), {
      target: { value: 'Cùng khách hàng thực hiện 2 giao dịch nghi vấn liên tiếp' },
    });
    expect(confirmBtn).not.toBeDisabled();

    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(axiosClient.post).toHaveBeenCalledWith('/Case/merge', {
        alertIds: [501, 502],
        reason: 'Cùng khách hàng thực hiện 2 giao dịch nghi vấn liên tiếp',
      });
    });
  });

  it('hiển thị thông báo lỗi rõ ràng khi API tải danh sách cảnh báo gặp sự cố', async () => {
    axiosClient.get.mockRejectedValueOnce({
      response: { data: { message: 'Dịch vụ cảnh báo tạm thời gián đoạn' } },
    });

    render(
      <MemoryRouter>
        <AlertListPage />
      </MemoryRouter>
    );

    expect(await screen.findByText('Không tải được danh sách cảnh báo')).toBeInTheDocument();
    expect(screen.getByText('Dịch vụ cảnh báo tạm thời gián đoạn')).toBeInTheDocument();
  });
});