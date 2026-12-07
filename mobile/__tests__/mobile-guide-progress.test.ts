import { authenticatedRequest } from '@/lib/api';
import { readProgress, saveProgress } from '@/features/guide/progress';
jest.mock('@/lib/api', () => ({ authenticatedRequest: jest.fn() }));
const mockStorage = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: (k: string) => Promise.resolve(mockStorage.get(k) ?? null),
  setItemAsync: (k: string, v: string) =>
    Promise.resolve(mockStorage.set(k, v)),
  deleteItemAsync: (k: string) => Promise.resolve(mockStorage.delete(k)),
}));
const request = jest.mocked(authenticatedRequest);
beforeEach(() => mockStorage.clear());
it('reads the authenticated account and acknowledges a step on the versioned endpoint', async () => {
  request.mockResolvedValueOnce({ step: 0 }).mockResolvedValueOnce({ step: 3 });
  expect(await readProgress('a', 'access')).toBe(0);
  expect(await saveProgress('a', 'access', 3)).toBe(3);
  expect(request.mock.calls[0][0]).toBe('/me/mobile-tour/v1');
  expect(request.mock.calls[1][1]).toMatchObject({
    method: 'PATCH',
    body: '{"step":3}',
  });
  expect(mockStorage.size).toBe(0);
});
it('keeps an offline skip for only its account and synchronizes it on reconnect', async () => {
  request.mockRejectedValueOnce(Error('offline'));
  await expect(saveProgress('a', 'token', 5)).rejects.toThrow('offline');
  request.mockResolvedValueOnce({ step: 0 });
  expect(await readProgress('b', 'other')).toBe(0);
  request.mockRejectedValueOnce(Error('offline'));
  expect(await readProgress('a', 'token')).toBe(5);
  request.mockResolvedValueOnce({ step: 5 });
  expect(await readProgress('a', 'token')).toBe(5);
  expect(mockStorage.size).toBe(0);
});
