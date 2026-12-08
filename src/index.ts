import { Elysia } from 'elysia';
import { healthRoutes } from './routes/health';
import { usersRoute } from './routes/users-route';

const port = Number(process.env.PORT ?? 3000);

export const app = new Elysia()
  .get('/', () => ({
    status: 'ok',
    message: 'ElysiaJS + Drizzle + MySQL backend is running',
  }))
  .use(healthRoutes)
  .use(usersRoute);

if (import.meta.main) {
  app.listen(port);
  console.log(
    `Server running at http://${app.server?.hostname ?? 'localhost'}:${app.server?.port ?? port}`,
  );
}
