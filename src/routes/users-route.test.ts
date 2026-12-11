import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { tokens, users } from '../db/schema';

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
let shouldDeleteTokenFail = false;

function extractStringParam(condition: unknown): string | undefined {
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
    select: (fields: Record<string, unknown>) => ({
      from: (table: unknown) => {
        const findRows = async (condition: unknown) => {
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

          if (!user) {
            return [];
          }

          const result = Object.fromEntries(
            Object.keys(fields).map((field) => [
              field,
              field === 'created_at'
                ? user!.createdAt
                : user![field as keyof StoredUser],
            ]),
          );
          return [result];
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
        if (table === users) {
          const userRow = row as Omit<StoredUser, 'id' | 'createdAt'>;
          if (storedUsers.some((u) => u.email === userRow.email)) {
            const err = new Error('Duplicate entry') as Error & {
              code: string;
              errno: number;
            };
            err.code = 'ER_DUP_ENTRY';
            err.errno = 1062;
            throw err;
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
        if (shouldDeleteTokenFail) {
          throw new Error('Database delete failed');
        }

        const value = extractStringParam(condition);
        const tokenIndex =
          table === tokens && value
            ? storedTokens.findIndex((storedToken) => storedToken.token === value)
            : -1;

        if (tokenIndex === -1) {
          return [{ affectedRows: 0 }, []];
        }

        storedTokens.splice(tokenIndex, 1);
        return [{ affectedRows: 1 }, []];
      },
    }),
  }),
}));

const { app } = await import('../index');

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function registerSampleUser(
  name = 'Wildan',
  email = 'wildan@localhost',
) {
  return app.handle(
    new Request('http://localhost/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        email,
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

  it('registers a user with a 255-character name', async () => {
    const name = 'N'.repeat(255);
    const response = await registerSampleUser(name, 'long-name@localhost');

    expect(response.status).toBe(201);
    expect(storedUsers).toHaveLength(1);
    expect(storedUsers[0]?.name).toBe(name);
  });

  it.each([256, 300])(
    'returns 400 and does not register a user when name has %i characters',
    async (length) => {
      const response = await registerSampleUser(
        'N'.repeat(length),
        `long-name-${length}@localhost`,
      );

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: 'Input tidak valid' });
      expect(storedUsers).toHaveLength(0);
    },
  );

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

});

describe('GET /api/users/current', () => {
  beforeEach(() => {
    storedUsers.length = 0;
    storedTokens.length = 0;
  });

  it('returns the authenticated user without their password', async () => {
    await registerSampleUser();

    const loginResponse = await app.handle(
      new Request('http://localhost/api/users/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'wildan@localhost',
          password: 'rahasia',
        }),
      }),
    );
    const { data: token } = (await loginResponse.json()) as { data: string };
    const response = await app.handle(
      new Request('http://localhost/api/users/current', {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: Record<string, unknown>;
    };
    expect(body.data).toEqual({
      id: 1,
      name: 'Wildan',
      email: 'wildan@localhost',
      created_at: expect.any(String),
    });
    expect(body.data).not.toHaveProperty('password');
  });

  it('returns 401 when the authorization header is missing', async () => {
    const response = await app.handle(
      new Request('http://localhost/api/users/current'),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
  });

  it.each(['Basic xyz', 'Bearer ', 'Bearer    '])(
    'returns 401 for malformed authorization header: %s',
    async (authorization) => {
      const response = await app.handle(
        new Request('http://localhost/api/users/current', {
          headers: { Authorization: authorization },
        }),
      );

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: 'Unauthorized' });
    },
  );

  it('returns 401 when the token is not found', async () => {
    const response = await app.handle(
      new Request('http://localhost/api/users/current', {
        headers: { Authorization: 'Bearer invalid-token' },
      }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
  });
});

describe('DELETE /api/users/logout', () => {
  beforeEach(() => {
    storedUsers.length = 0;
    storedTokens.length = 0;
    shouldDeleteTokenFail = false;
  });

  it('removes the active token and makes it unusable', async () => {
    await registerSampleUser();
    const loginResponse = await app.handle(
      new Request('http://localhost/api/users/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'wildan@localhost',
          password: 'rahasia',
        }),
      }),
    );
    const { data: token } = (await loginResponse.json()) as { data: string };

    const response = await app.handle(
      new Request('http://localhost/api/users/logout', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: 'OK' });
    expect(storedTokens).toHaveLength(0);

    const currentResponse = await app.handle(
      new Request('http://localhost/api/users/current', {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(currentResponse.status).toBe(401);
    expect(await currentResponse.json()).toEqual({ error: 'Unauthorized' });
  });

  it('returns 401 when the authorization header is missing', async () => {
    const response = await app.handle(
      new Request('http://localhost/api/users/logout', { method: 'DELETE' }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
  });

  it.each(['Basic xyz', 'Bearer ', 'Bearer    '])(
    'returns 401 for malformed authorization header: %s',
    async (authorization) => {
      const response = await app.handle(
        new Request('http://localhost/api/users/logout', {
          method: 'DELETE',
          headers: { Authorization: authorization },
        }),
      );

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: 'Unauthorized' });
    },
  );

  it('returns 401 when the token is not found', async () => {
    const response = await app.handle(
      new Request('http://localhost/api/users/logout', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer invalid-token' },
      }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
  });

  it('returns 500 when deleting the token fails unexpectedly', async () => {
    shouldDeleteTokenFail = true;

    const response = await app.handle(
      new Request('http://localhost/api/users/logout', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer valid-token' },
      }),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Terjadi kesalahan pada server',
    });
  });
});

describe('POST /api/users/login validation', () => {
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
