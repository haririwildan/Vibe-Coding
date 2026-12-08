import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { tokens, users } from '../db/schema';

interface StoredUser {
  id: number;
  name: string;
  email: string;
  password: string;
}

interface StoredToken {
  id: number;
  token: string;
  userId: number;
}

const storedUsers: StoredUser[] = [];
const storedTokens: StoredToken[] = [];

function extractEmailParam(condition: unknown): string | undefined {
  if (!condition || typeof condition !== 'object') {
    return undefined;
  }
  const chunks = (condition as { queryChunks?: unknown[] }).queryChunks;
  if (!Array.isArray(chunks)) {
    return undefined;
  }
  for (const chunk of chunks) {
    if (
      chunk &&
      typeof chunk === 'object' &&
      'value' in chunk &&
      typeof (chunk as { value: unknown }).value === 'string'
    ) {
      return (chunk as { value: string }).value;
    }
  }
  return undefined;
}

mock.module('../db', () => ({
  checkDatabaseConnection: async () => ({ connected: true }),
  getDb: () => ({
    select: () => ({
      from: (table: unknown) => ({
        where: (condition: unknown) => ({
          limit: async () => {
            if (table === users) {
              const email = extractEmailParam(condition);
              return email
                ? storedUsers.filter((u) => u.email === email).slice(0, 1)
                : [];
            }
            return [];
          },
        }),
      }),
    }),
    insert: (table: unknown) => ({
      values: async (row: Record<string, unknown>) => {
        if (table === users) {
          const userRow = row as Omit<StoredUser, 'id'>;
          if (storedUsers.some((u) => u.email === userRow.email)) {
            const err = new Error('Duplicate entry') as Error & {
              code: string;
              errno: number;
            };
            err.code = 'ER_DUP_ENTRY';
            err.errno = 1062;
            throw err;
          }
          storedUsers.push({ id: storedUsers.length + 1, ...userRow });
        } else if (table === tokens) {
          const tokenRow = row as Omit<StoredToken, 'id'>;
          storedTokens.push({ id: storedTokens.length + 1, ...tokenRow });
        }
      },
    }),
  }),
}));

const { app } = await import('../index');

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function registerSampleUser() {
  return app.handle(
    new Request('http://localhost/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Wildan',
        email: 'wildan@localhost',
        password: 'rahasia',
      }),
    }),
  );
}

describe('POST /api/users', () => {
  beforeEach(() => {
    storedUsers.length = 0;
    storedTokens.length = 0;
  });

  it('registers a new user with bcrypt-hashed password', async () => {
    const response = await registerSampleUser();

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ data: 'OK' });
    expect(storedUsers).toHaveLength(1);
    expect(storedUsers[0]?.email).toBe('wildan@localhost');
    expect(storedUsers[0]?.password).not.toBe('rahasia');
    expect(
      await Bun.password.verify('rahasia', storedUsers[0]!.password),
    ).toBe(true);
  });

  it('returns error when email is already registered', async () => {
    await registerSampleUser();
    const duplicateResponse = await registerSampleUser();

    expect(duplicateResponse.status).toBe(409);
    expect(await duplicateResponse.json()).toEqual({
      error: 'Email sudah terdaftar',
    });
  });

  it('returns 400 when payload is invalid', async () => {
    const response = await app.handle(
      new Request('http://localhost/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: '',
          email: 'invalid-email',
          password: '',
        }),
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Input tidak valid' });
  });
});

describe('POST /api/users/login', () => {
  beforeEach(() => {
    storedUsers.length = 0;
    storedTokens.length = 0;
  });

  it('logs in user and returns a UUID token stored in tokens table', async () => {
    await registerSampleUser();

    const response = await app.handle(
      new Request('http://localhost/api/users/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'wildan@localhost',
          password: 'rahasia',
        }),
      }),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: string };
    expect(body.data).toMatch(UUID_REGEX);
    expect(storedTokens).toHaveLength(1);
    expect(storedTokens[0]?.token).toBe(body.data);
    expect(storedTokens[0]?.userId).toBe(storedUsers[0]!.id);
  });

  it('supports multiple active tokens for the same user', async () => {
    await registerSampleUser();

    const firstRes = await app.handle(
      new Request('http://localhost/api/users/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'wildan@localhost',
          password: 'rahasia',
        }),
      }),
    );
    const secondRes = await app.handle(
      new Request('http://localhost/api/users/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'wildan@localhost',
          password: 'rahasia',
        }),
      }),
    );

    const firstBody = (await firstRes.json()) as { data: string };
    const secondBody = (await secondRes.json()) as { data: string };

    expect(firstBody.data).not.toBe(secondBody.data);
    expect(storedTokens).toHaveLength(2);
  });

  it('returns 401 when email is not found', async () => {
    const response = await app.handle(
      new Request('http://localhost/api/users/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'unknown@localhost',
          password: 'rahasia',
        }),
      }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: 'Email atau password salah',
    });
  });

  it('returns 401 when password is wrong', async () => {
    await registerSampleUser();

    const response = await app.handle(
      new Request('http://localhost/api/users/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'wildan@localhost',
          password: 'salah',
        }),
      }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: 'Email atau password salah',
    });
  });

  it('returns 400 when login payload is invalid', async () => {
    const response = await app.handle(
      new Request('http://localhost/api/users/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'invalid-email',
          password: '',
        }),
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Input tidak valid' });
  });
});
