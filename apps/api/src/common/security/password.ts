import { hash as argonHash, verify as argonVerify } from "@node-rs/argon2";
import { compare as bcryptCompare } from "bcryptjs";

const ARGON_OPTIONS = {
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
} as const;

export function hashPassword(password: string): Promise<string> {
  return argonHash(password, ARGON_OPTIONS);
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  if (hash.startsWith("$argon2")) {
    return argonVerify(hash, password);
  }
  return bcryptCompare(password, hash);
}
