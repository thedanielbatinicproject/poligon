import bcrypt from 'bcrypt';

const COST = 12;

/** A real hash of a random value, compared against when the user does not exist (timing parity). */
const DUMMY_HASH = bcrypt.hashSync(crypto.randomUUID(), COST);

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, COST);
}

/** Compares against a dummy hash when there is no stored hash, so response time does not reveal it. */
export async function verifyPassword(
  password: string,
  hash: string | null | undefined,
): Promise<boolean> {
  const ok = await bcrypt.compare(password, hash ?? DUMMY_HASH);
  return ok && hash != null;
}
