import { Elysia, t } from 'elysia';
import {
  EmailAlreadyExistsError,
  InvalidCredentialsError,
  getCurrentUser,
  loginUser,
  logoutUser,
  registerUser,
  UnauthorizedError,
} from '../services/users-service';

const emailSchema = t.String({
  minLength: 3,
  pattern: '^[^\\s@]+@[^\\s@]+$',
});

export const usersRoute = new Elysia({ prefix: '/api/users' })
  .onError(({ code, set }) => {
    if (code === 'VALIDATION') {
      set.status = 400;
      return { error: 'Input tidak valid' };
    }
  })
  .get('/current', async ({ request, set }) => {
    const authorization = request.headers.get('authorization');
    const match = authorization?.match(/^Bearer\s+(.+)$/i);
    const token = match?.[1]?.trim();

    if (!token) {
      set.status = 401;
      return { error: 'Unauthorized' };
    }

    try {
      const user = await getCurrentUser(token);
      return { data: user };
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        set.status = 401;
        return { error: error.message };
      }

      console.error('Failed to get current user:', error);
      set.status = 500;
      return { error: 'Terjadi kesalahan pada server' };
    }
  })
  .post(
    '/',
    async ({ body, set }) => {
      if (!body.name.trim() || !body.password) {
        set.status = 400;
        return { error: 'Input tidak valid' };
      }

      try {
        await registerUser(body);
        set.status = 201;
        return { data: 'OK' };
      } catch (error) {
        if (error instanceof EmailAlreadyExistsError) {
          set.status = 409;
          return { error: error.message };
        }

        console.error('Failed to register user:', error);
        set.status = 500;
        return { error: 'Terjadi kesalahan pada server' };
      }
    },
    {
      body: t.Object({
        name: t.String({ minLength: 1 }),
        email: emailSchema,
        password: t.String({ minLength: 1 }),
      }),
    },
  )
  .post(
    '/login',
    async ({ body, set }) => {
      if (!body.password) {
        set.status = 400;
        return { error: 'Input tidak valid' };
      }

      try {
        const token = await loginUser(body);
        return { data: token };
      } catch (error) {
        if (error instanceof InvalidCredentialsError) {
          set.status = 401;
          return { error: error.message };
        }

        console.error('Failed to login user:', error);
        set.status = 500;
        return { error: 'Terjadi kesalahan pada server' };
      }
    },
    {
      body: t.Object({
        email: emailSchema,
        password: t.String({ minLength: 1 }),
      }),
    },
  )
  .delete('/logout', async ({ request, set }) => {
    const authorization = request.headers.get('authorization');
    const match = authorization?.match(/^Bearer\s+(.+)$/i);
    const token = match?.[1]?.trim();

    if (!token) {
      set.status = 401;
      return { error: 'Unauthorized' };
    }

    try {
      await logoutUser(token);
      return { data: 'OK' };
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        set.status = 401;
        return { error: error.message };
      }

      console.error('Failed to logout user:', error);
      set.status = 500;
      return { error: 'Terjadi kesalahan pada server' };
    }
  });
