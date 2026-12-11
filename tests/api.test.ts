import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { tokens, users } from '../src/db/schema';

interface StoredUser {
  id: number;
  name: string;
  email: string;
  password: string;
  createdAt: Date;
}

interface StoredToken {
  id: number;
  token: string;
  userId: number;
}

const storedUsers: StoredUser[] = [];
const storedTokens: StoredToken[] = [];
let databaseConnected = true;
let shouldSelectFail = false;
let shouldInsertFail = false;
let shouldDeleteFail = false;

function extractStringParam(condition: unknown): string | undefined {
  if (!condition || typeof condition !== 'object') return undefined;
  const chunks = (condition as { queryChunks?: unknown[] }).queryChunks;
  if (!Array.isArray(chunks)) return undefined;
  return chunks.find(
    (chunk): chunk is { value: string } =>
      !!chunk &&
      typeof chunk === 'object' &&
      'value' in chunk &&
      typeof (chunk as { value: unknown }).value === 'string',
  )?.value;
}

mock.module('../src/db', () => ({
  checkDatabaseConnection: async () =>
    databaseConnected
      ? { connected: true }
      : { connected: false, error: 'Database unavailable' },
  getDb: () => ({
    select: (fields: Record<string, unknown>) => ({
      from: (table: unknown) => {
        const findRows = async (condition: unknown) => {
          if (shouldSelectFail) throw new Error('Database select failed');
          const value = extractStringParam(condition);
          let user: StoredUser | undefined;

          if (table === users && value) {
            user = storedUsers.find((storedUser) => storedUser.email === value);
          } else if (table === tokens && value) {
            const token = storedTokens.find(
              (storedToken) => storedToken.token === value,
            );
            user = storedUsers.find(
              (storedUser) => storedUser.id === token?.userId,
            );
          }

          if (!user) return [];
          return [
            Object.fromEntries(
              Object.keys(fields).map((field) => [
                field,
                field === 'created_at'
                  ? user!.createdAt
                  : user![field as keyof StoredUser],
              ]),
            ),
          ];
        };

        return {
          where: (condition: unknown) => ({
            limit: () => findRows(condition),
          }),
          innerJoin: () => ({
            where: (condition: unknown) => ({
              limit: () => findRows(condition),
            }),
          }),
        };
      },
    }),
    insert: (table: unknown) => ({
      values: async (row: Record<string, unknown>) => {
        if (shouldInsertFail) throw new Error('Database insert failed');
        if (table === users) {
          const userRow = row as Omit<StoredUser, 'id' | 'createdAt'>;
          if (storedUsers.some((user) => user.email === userRow.email)) {
            const error = new Error('Duplicate entry') as Error & {
              code: string;
              errno: number;
            };
            error.code = 'ER_DUP_ENTRY';
            error.errno = 1062;
            throw error;
          }
          storedUsers.push({
            id: storedUsers.length + 1,
            ...userRow,
            createdAt: new Date(),
          });
        } else if (table === tokens) {
          const tokenRow = row as Omit<StoredToken, 'id'>;
          storedTokens.push({ id: storedTokens.length + 1, ...tokenRow });
        }
      },
    }),
    delete: (table: unknown) => ({
      where: async (condition: unknown) => {
        if (shouldDeleteFail) throw new Error('Database delete failed');
        const value = extractStringParam(condition);
        const tokenIndex =
          table === tokens && value
            ? storedTokens.findIndex((token) => token.token === value)
            : -1;
        if (tokenIndex === -1) return [{ affectedRows: 0 }, []];
        storedTokens.splice(tokenIndex, 1);
        return [{ affectedRows: 1 }, []];
      },
    }),
  }),
}));

const { app } = await import('../src/index');

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function makeRequest(
  path: string,
  options: {
    method?: string;
    body?: Record<string, unknown>;
    authorization?: string;
  } = {},
): Request {
  const headers = new Headers();
  if (options.body) headers.set('Content-Type', 'application/json');
  if (options.authorization) headers.set('Authorization', options.authorization);
  return new Request(`http://localhost${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
}

async function registerUser(
  name = 'Wildan',
  email = 'wildan@localhost',
  password = 'rahasia',
): Promise<Response> {
  return app.handle(
    makeRequest('/api/users', {
      method: 'POST',
      body: { name, email, password },
    }),
  );
}

async function seedUserAndToken() {
  storedUsers.push({
    id: 1,
    name: 'Wildan',
    email: 'wildan@localhost',
    password: 'hashed-password',
    createdAt: new Date('2025-01-01T00:00:00.000Z'),
  });
  storedTokens.push({ id: 1, token: 'valid-token', userId: 1 });
}

beforeEach(() => {
  storedUsers.length = 0;
  storedTokens.length = 0;
  databaseConnected = true;
  shouldSelectFail = false;
  shouldInsertFail = false;
  shouldDeleteFail = false;
});

describe('GET /', () => {
  it('returns the server status and message', async () => {
    const response = await app.handle(makeRequest('/'));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ok',
      message: 'ElysiaJS + Drizzle + MySQL backend is running',
    });
  });
});

describe('GET /health', () => {
  it('reports a connected database', async () => {
    const response = await app.handle(makeRequest('/health'));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ok',
      database: 'connected',
    });
  });

  it('reports an unavailable database', async () => {
    databaseConnected = false;
    const response = await app.handle(makeRequest('/health'));

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      status: 'error',
      database: 'disconnected',
      error: 'Database unavailable',
    });
  });
});

describe('POST /api/users', () => {
  it('registers a user with normalized name and email and hashed password', async () => {
    const response = await registerUser('  Wildan  ', 'WILdan@localhost');

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ data: 'OK' });
    expect(storedUsers).toHaveLength(1);
    expect(storedUsers[0]?.name).toBe('Wildan');
    expect(storedUsers[0]?.email).toBe('wildan@localhost');
    expect(storedUsers[0]?.password).not.toBe('rahasia');
    expect(await Bun.password.verify('rahasia', storedUsers[0]!.password)).toBe(
      true,
    );
  });

  it('accepts a name of exactly 255 characters', async () => {
    const name = 'N'.repeat(255);
    const response = await registerUser(name);

    expect(response.status).toBe(201);
    expect(storedUsers[0]?.name).toBe(name);
  });

  it.each([256, 300])('rejects a name of %i characters without storing it', async (length) => {
    const response = await registerUser('N'.repeat(length));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Input tidak valid' });
    expect(storedUsers).toHaveLength(0);
  });

  it.each([
    { name: '', email: 'user@localhost', password: 'secret' },
    { name: '   ', email: 'user@localhost', password: 'secret' },
    { name: 'Wildan', email: 'invalid-email', password: 'secret' },
    { name: 'Wildan', email: ' user@localhost ', password: 'secret' },
    { name: 'Wildan', email: 'user@localhost', password: '' },
  ])('rejects invalid registration input %#', async (body) => {
    const response = await app.handle(
      makeRequest('/api/users', { method: 'POST', body }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Input tidak valid' });
    expect(storedUsers).toHaveLength(0);
  });

  it('rejects a duplicate email after normalization', async () => {
    await registerUser('Wildan', 'user@localhost');
    const response = await registerUser('Another User', 'USER@LOCALHOST');

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'Email sudah terdaftar' });
    expect(storedUsers).toHaveLength(1);
  });

  it('returns a server error when database selection fails', async () => {
    shouldSelectFail = true;
    const response = await registerUser();

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Terjadi kesalahan pada server',
    });
    expect(storedUsers).toHaveLength(0);
  });

  it('returns a server error when database insertion fails', async () => {
    shouldInsertFail = true;
    const response = await registerUser();

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Terjadi kesalahan pada server',
    });
    expect(storedUsers).toHaveLength(0);
  });
});

describe('POST /api/users/login', () => {
  it('authenticates a user and stores a UUID token', async () => {
    await registerUser();
    const response = await app.handle(
      makeRequest('/api/users/login', {
        method: 'POST',
        body: { email: 'WILDAN@LOCALHOST', password: 'rahasia' },
      }),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: string };
    expect(body.data).toMatch(UUID_REGEX);
    expect(storedTokens).toHaveLength(1);
    expect(storedTokens[0]?.token).toBe(body.data);
    expect(storedTokens[0]?.userId).toBe(storedUsers[0]?.id);
  });

  it('creates separate active tokens for repeated logins', async () => {
    await registerUser();
    const firstResponse = await app.handle(
      makeRequest('/api/users/login', {
        method: 'POST',
        body: { email: 'wildan@localhost', password: 'rahasia' },
      }),
    );
    const secondResponse = await app.handle(
      makeRequest('/api/users/login', {
        method: 'POST',
        body: { email: 'wildan@localhost', password: 'rahasia' },
      }),
    );

    const firstToken = ((await firstResponse.json()) as { data: string }).data;
    const secondToken = ((await secondResponse.json()) as { data: string }).data;
    expect(firstToken).not.toBe(secondToken);
    expect(storedTokens).toHaveLength(2);
  });

  it('rejects an email that does not belong to a user', async () => {
    const response = await app.handle(
      makeRequest('/api/users/login', {
        method: 'POST',
        body: { email: 'missing@localhost', password: 'rahasia' },
      }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: 'Email atau password salah',
    });
  });

  it('rejects an incorrect password', async () => {
    await registerUser();
    const response = await app.handle(
      makeRequest('/api/users/login', {
        method: 'POST',
        body: { email: 'wildan@localhost', password: 'salah' },
      }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: 'Email atau password salah',
    });
  });

  it.each([
    { email: 'invalid-email', password: 'secret' },
    { email: 'user@localhost', password: '' },
  ])('rejects invalid login input %#', async (body) => {
    const response = await app.handle(
      makeRequest('/api/users/login', { method: 'POST', body }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Input tidak valid' });
    expect(storedTokens).toHaveLength(0);
  });

  it('returns a server error when database access fails', async () => {
    shouldSelectFail = true;
    const response = await app.handle(
      makeRequest('/api/users/login', {
        method: 'POST',
        body: { email: 'user@localhost', password: 'secret' },
      }),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Terjadi kesalahan pada server',
    });
  });

  it('returns a server error when saving the login token fails', async () => {
    await registerUser();
    shouldInsertFail = true;
    const response = await app.handle(
      makeRequest('/api/users/login', {
        method: 'POST',
        body: { email: 'wildan@localhost', password: 'rahasia' },
      }),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Terjadi kesalahan pada server',
    });
    expect(storedTokens).toHaveLength(0);
  });
});

describe('GET /api/users/current', () => {
  it('returns the authenticated user without their password', async () => {
    await seedUserAndToken();
    const response = await app.handle(
      makeRequest('/api/users/current', {
        authorization: 'Bearer valid-token',
      }),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Record<string, unknown> };
    expect(body.data).toEqual({
      id: 1,
      name: 'Wildan',
      email: 'wildan@localhost',
      created_at: '2025-01-01T00:00:00.000Z',
    });
    expect(body.data).not.toHaveProperty('password');
  });

  it.each([undefined, 'Basic abc', 'Bearer', 'Bearer    '])(
    'rejects missing or malformed authorization: %s',
    async (authorization) => {
      const response = await app.handle(
        makeRequest('/api/users/current', { authorization }),
      );

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: 'Unauthorized' });
    },
  );

  it('rejects a token that is not stored', async () => {
    const response = await app.handle(
      makeRequest('/api/users/current', {
        authorization: 'Bearer unknown-token',
      }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
  });

  it('returns a server error when database access fails', async () => {
    await seedUserAndToken();
    shouldSelectFail = true;
    const response = await app.handle(
      makeRequest('/api/users/current', {
        authorization: 'Bearer valid-token',
      }),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Terjadi kesalahan pada server',
    });
  });
});

describe('DELETE /api/users/logout', () => {
  it('removes the active token and makes it unusable', async () => {
    await seedUserAndToken();
    const response = await app.handle(
      makeRequest('/api/users/logout', {
        method: 'DELETE',
        authorization: 'Bearer valid-token',
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: 'OK' });
    expect(storedTokens).toHaveLength(0);

    const currentResponse = await app.handle(
      makeRequest('/api/users/current', {
        authorization: 'Bearer valid-token',
      }),
    );
    expect(currentResponse.status).toBe(401);
  });

  it.each([undefined, 'Basic abc', 'Bearer', 'Bearer    '])(
    'rejects missing or malformed authorization: %s',
    async (authorization) => {
      const response = await app.handle(
        makeRequest('/api/users/logout', { method: 'DELETE', authorization }),
      );

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: 'Unauthorized' });
    },
  );

  it('rejects a token that is not stored', async () => {
    const response = await app.handle(
      makeRequest('/api/users/logout', {
        method: 'DELETE',
        authorization: 'Bearer unknown-token',
      }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
  });

  it('returns a server error when deleting the token fails', async () => {
    await seedUserAndToken();
    shouldDeleteFail = true;
    const response = await app.handle(
      makeRequest('/api/users/logout', {
        method: 'DELETE',
        authorization: 'Bearer valid-token',
      }),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Terjadi kesalahan pada server',
    });
    expect(storedTokens).toHaveLength(1);
  });
});
