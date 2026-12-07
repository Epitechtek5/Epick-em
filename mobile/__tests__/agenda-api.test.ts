import { listAgenda } from '../src/features/agenda/api';
import { configureSessionRequest } from '../src/lib/api';

const request = jest.fn();
const headers = { Authorization: 'Bearer access' };

beforeEach(() => {
  request.mockReset();
  configureSessionRequest(request);
});

afterEach(() => configureSessionRequest(null));

it('loads a single authenticated agenda page and preserves its continuation', async () => {
  const page = { items: [], next_cursor: '2090-01-01T10:00:00Z~id' };
  request.mockResolvedValue(page);
  await expect(listAgenda('access')).resolves.toBe(page);
  expect(request).toHaveBeenCalledWith('/agenda', { headers });
});

it('uses the same encoded cache key for equivalent filters and skips absent values', async () => {
  const cursor = '2090-01-01T10:00:00Z~id';
  await listAgenda('access', {
    mine: false,
    predictable: true,
    cursor,
    status: undefined,
  });
  await listAgenda('access', { cursor, predictable: true, mine: false });
  expect(request.mock.calls[0]).toEqual(request.mock.calls[1]);
  const [path] = request.mock.calls[0];
  const query = new URLSearchParams(path.split('?')[1]);
  expect(query.get('cursor')).toBe(cursor);
  expect(query.get('mine')).toBe('false');
  expect(query.get('predictable')).toBe('true');
  expect(query.has('status')).toBe(false);
});
