import { eq } from 'drizzle-orm';
import { getDb } from '../db';
import { tokens, users } from '../db/schema';

export interface RegisterUserInput {
  name: string;
  email: string;
  password: string;
}

export interface LoginUserInput {
  email: string;
  password: string;
}

export interface CurrentUser {
  id: number;
  name: string;
  email: string;
  created_at: Date;
}

export class EmailAlreadyExistsError extends Error {
  constructor(message = 'Email sudah terdaftar') {
    super(message);
    this.name = 'EmailAlreadyExistsError';
  }
}

export class InvalidCredentialsError extends Error {
  constructor(message = 'Email atau password salah') {
    super(message);
    this.name = 'InvalidCredentialsError';
  }
}

export class UnauthorizedError extends Error {
  constructor(message = 'Unauthorized') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

function isDuplicateEntryError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const record = error as { code?: unknown; errno?: unknown; cause?: unknown };
  if (record.code === 'ER_DUP_ENTRY' || record.errno === 1062) {
    return true;
  }

  return record.cause ? isDuplicateEntryError(record.cause) : false;
}

/**
 * Registers a new user with a bcrypt-hashed password, ensuring email uniqueness.
 */
export async function registerUser(input: RegisterUserInput): Promise<void> {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const db = getDb();

  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (existing.length > 0) {
    throw new EmailAlreadyExistsError();
  }

  const hashedPassword = await Bun.password.hash(input.password, {
    algorithm: 'bcrypt',
    cost: 10,
  });

  try {
    await db.insert(users).values({
      name,
      email,
      password: hashedPassword,
    });
  } catch (error) {
    if (isDuplicateEntryError(error)) {
      throw new EmailAlreadyExistsError();
    }
    throw error;
  }
}

/**
 * Authenticates a user by email and password, storing and returning a new UUID token.
 */
export async function loginUser(input: LoginUserInput): Promise<string> {
  const email = input.email.trim().toLowerCase();
  const db = getDb();

  const [user] = await db
    .select({
      id: users.id,
      password: users.password,
    })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (!user) {
    throw new InvalidCredentialsError();
  }

  const isPasswordValid = await Bun.password.verify(
    input.password,
    user.password,
  );
  if (!isPasswordValid) {
    throw new InvalidCredentialsError();
  }

  const token = crypto.randomUUID();
  await db.insert(tokens).values({
    token,
    userId: user.id,
  });

  return token;
}

export async function getCurrentUser(token: string): Promise<CurrentUser> {
  const normalizedToken = token.trim();
  if (!normalizedToken) {
    throw new UnauthorizedError();
  }

  const db = getDb();
  const [user] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      created_at: users.createdAt,
    })
    .from(tokens)
    .innerJoin(users, eq(tokens.userId, users.id))
    .where(eq(tokens.token, normalizedToken))
    .limit(1);

  if (!user) {
    throw new UnauthorizedError();
  }

  return user;
}

export async function logoutUser(token: string): Promise<void> {
  const normalizedToken = token.trim();
  if (!normalizedToken) {
    throw new UnauthorizedError();
  }

  const db = getDb();
  const [result] = await db
    .delete(tokens)
    .where(eq(tokens.token, normalizedToken));

  if (result.affectedRows === 0) {
    throw new UnauthorizedError();
  }
}
