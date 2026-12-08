import { Elysia, t } from 'elysia';
import {
  EmailAlreadyExistsError,
  registerUser,
} from '../services/users-service';

export const usersRoute = new Elysia({ prefix: '/api/users' })
  .onError(({ code, set }) => {
    if (code === 'VALIDATION') {
      set.status = 400;
      return { error: 'Input tidak valid' };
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
        email: t.String({ minLength: 3, pattern: '^[^\\s@]+@[^\\s@]+$' }),
        password: t.String({ minLength: 1 }),
      }),
    },
  );
