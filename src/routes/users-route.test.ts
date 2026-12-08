import { beforeEach, describe, expect, it, mock } from 'bun:test';

interface StoredUser {
  id: number;
  name: string;
  email: string;
  password: string;
}

const storedUsers: StoredUser[] = [];

mock.module('../db', () => ({
  checkDatabaseConnection: async () => ({ connected: true }),
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [],
        }),
      }),
    }),
    insert: () => ({
      values: async (row: Omit<StoredUser, 'id'>) => {
        if (storedUsers.some((u) => u.email === row.email)) {
          const err = new Error('Duplicate entry') as Error & {
            code: string;
            errno: number;
          };
          err.code = 'ER_DUP_ENTRY';
          err.errno = 1062;
          throw err;
        }
        storedUsers.push({ id: storedUsers.length + 1, ...row });
      },
    }),
  }),
}));

const { app } = await import('../index');

describe('POST /api/users', () => {
  beforeEach(() => {
    storedUsers.length = 0;
  });

  it('registers a new user with bcrypt-hashed password', async () => {
    const response = await app.handle(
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
    await app.handle(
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

    const duplicateResponse = await app.handle(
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
