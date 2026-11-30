import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import axiosClient from '../api/axiosClient';
import AdminAuditLogsPage from '../pages/AdminAuditLogsPage';

vi.mock('../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
  },
}));

const MOCK_SUMMARY = {
  counts: { all: 32, user: 10, policy: 5, ops: 17 },
  actors: [{ userId: 1, fullName: 'Admin Hệ Thống', email: 'admin@bank.local' }],
  actions: ['ApproveProposal', 'ExportAuditLogs'],
};

const MOCK_LOGS_PAGE_1 = {
  totalCount: 32,
  page: 1,
  pageSize: 15,
  items: [
    {
      auditLogId: 101,
      createdAt: '2026-11-27T08:30:00Z',
      userId: 1,
      actorName: 'Admin Hệ Thống',
      actorEmail: 'admin@bank.local',
      actorRole: 'Admin',
      entityType: 'Proposal',
      entityId: 12,
      action: 'ApproveProposal',
      oldStatus: 'Pending',
      newStatus: 'Approved',
      reason: 'Đồng ý phong tỏa tài khoản nghi vấn',
      details: null,
    },
  ],
};

describe('AdminAuditLogsPage', () => {
  it('lọc theo nhóm nhật ký và chuyển trang đúng tham số API', async () => {
    axiosClient.get.mockImplementation((url) => {
      if (url === '/admin/audit-logs/summary') {
        return Promise.resolve({ data: MOCK_SUMMARY });
      }
      return Promise.resolve({ data: MOCK_LOGS_PAGE_1 });
    });

    render(<AdminAuditLogsPage />);

    expect(await screen.findByText('#101')).toBeInTheDocument();
    expect(screen.getByText('Phê duyệt đề xuất')).toBeInTheDocument();

    // Lọc sang tab Nghiệp vụ & Hệ thống (scope = ops)
    fireEvent.click(screen.getByRole('button', { name: /Nghiệp vụ & Hệ thống/i }));

    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith(
        '/admin/audit-logs',
        expect.objectContaining({
          params: expect.objectContaining({ page: 1, pageSize: 15, scope: 'ops' }),
        })
      );
    });

    // Chuyển sang trang 2
    fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }));

    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith(
        '/admin/audit-logs',
        expect.objectContaining({
          params: expect.objectContaining({ page: 2, pageSize: 15, scope: 'ops' }),
        })
      );
    });
  });

  it('xuất dữ liệu nhật ký ra tệp CSV và hiển thị thông báo thành công', async () => {
    axiosClient.get.mockImplementation((url) => {
      if (url === '/admin/audit-logs/summary') {
        return Promise.resolve({ data: MOCK_SUMMARY });
      }
      if (url === '/admin/audit-logs/export') {
        return Promise.resolve({
          data: 'AuditLogId,Action\n101,ApproveProposal',
          headers: {
            'x-export-truncated': 'false',
            'x-export-count': '32',
          },
        });
      }
      return Promise.resolve({ data: MOCK_LOGS_PAGE_1 });
    });

    const createObjectUrlSpy = vi.fn(() => 'blob:mock-csv-url');
    const revokeObjectUrlSpy = vi.fn();
    window.URL.createObjectURL = createObjectUrlSpy;
    window.URL.revokeObjectURL = revokeObjectUrlSpy;
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<AdminAuditLogsPage />);
    expect(await screen.findByText('#101')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Xuất CSV/i }));

    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith(
        '/admin/audit-logs/export',
        expect.objectContaining({ responseType: 'blob' })
      );
    });

    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText('Đã xuất thành công 32 bản ghi ra tệp CSV (múi giờ UTC+7).')
    ).toBeInTheDocument();

    anchorClickSpy.mockRestore();
  });

  it('hiển thị thông báo lỗi khi API thất bại và tải lại được khi bấm Thử lại', async () => {
    let failNext = true;
    axiosClient.get.mockImplementation((url) => {
      if (url === '/admin/audit-logs/summary') {
        return Promise.resolve({ data: MOCK_SUMMARY });
      }
      if (failNext) {
        failNext = false;
        return Promise.reject({
          response: { data: { message: 'Không thể kết nối máy chủ kiểm toán' } },
        });
      }
      return Promise.resolve({ data: MOCK_LOGS_PAGE_1 });
    });

    render(<AdminAuditLogsPage />);

    expect(await screen.findByText('Không tải được nhật ký kiểm toán')).toBeInTheDocument();
    expect(screen.getByText('Không thể kết nối máy chủ kiểm toán')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));

    expect(await screen.findByText('#101')).toBeInTheDocument();
  });
});