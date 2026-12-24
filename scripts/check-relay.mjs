// Asks an installed relay like a browser does, while the option is off: it must answer "closed".
//   node scripts/check-relay.mjs path/to/cipher-bridge.exe
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import process from "node:process";

const question = Buffer.from('{"type":"hello"}');
const length = Buffer.alloc(4);
length.writeUInt32LE(question.length);
const { stdout, status, error } = spawnSync(process.argv[2], [], {
  input: Buffer.concat([length, question]),
  timeout: 20_000,
});
const answer = stdout?.subarray(4).toString();
if (error || status !== 0 || answer !== '{"type":"state","state":"closed"}') {
  console.error(`Relay check failed: ${error?.message ?? `code ${status}, answer "${answer}"`}`);
  process.exit(1);
}
console.log("Relay check: answers, and says that Cipher is closed.");
