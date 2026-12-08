# vibe-coding

Backend boilerplate menggunakan **Bun**, **ElysiaJS**, **Drizzle ORM**, dan **MySQL**.

## Prasyarat

- [Bun](https://bun.sh) (v1.x)
- MySQL server (lokal atau remote)

## Setup

1. Install dependencies:

```bash
bun install
```

2. Salin `.env.example` menjadi `.env` dan sesuaikan nilai koneksinya:

```bash
cp .env.example .env
```

```env
PORT=3000
DATABASE_URL=mysql://root:password@localhost:3306/vibe_coding
```

> Bun secara otomatis membaca file `.env` saat menjalankan aplikasi dan script.

## Database (Drizzle Kit)

- Generate file migrasi dari schema (`src/db/schema.ts`):

```bash
bun run db:generate
```

- Terapkan migrasi ke database MySQL:

```bash
bun run db:migrate
```

- Push perubahan schema langsung ke database (untuk development):

```bash
bun run db:push
```

- Buka Drizzle Studio:

```bash
bun run db:studio
```

## Menjalankan Server

- Mode development (hot-reload):

```bash
bun run dev
```

- Mode production:

```bash
bun run start
```

- Type check:

```bash
bun run typecheck
```

## Endpoints

- `GET /` — Informasi dasar status server
- `GET /health` — Health check server dan koneksi database MySQL

## Struktur Direktori

```text
├── drizzle.config.ts     # Konfigurasi Drizzle Kit (dialect MySQL)
├── .env.example          # Template environment variables
├── package.json
└── src/
    ├── index.ts          # Entry point server ElysiaJS
    ├── db/
    │   ├── index.ts      # Pool MySQL (mysql2) & instance Drizzle
    │   └── schema.ts     # Definisi schema tabel Drizzle
    └── routes/
        └── health.ts     # Route health check
```
