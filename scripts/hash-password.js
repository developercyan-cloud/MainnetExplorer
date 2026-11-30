import { randomBytes, scryptSync } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
const rl = createInterface({ input: stdin, output: stdout });
try {
  const password = await rl.question('Admin password (minimum 14 characters): ');
  if (password.length < 14) throw new Error('Use at least 14 characters.');
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  console.log('\nADMIN_PASSWORD_HASH=scrypt$' + salt.toString('hex') + '$' + hash.toString('hex'));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  rl.close();
}