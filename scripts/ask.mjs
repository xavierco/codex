import { createInterface } from "node:readline";
import { Writable } from "node:stream";

/** Pregunta sin mostrar lo que se escribe. */
export function askHidden(question) {
  let hidden = false;
  const output = new Writable({
    write(chunk, encoding, done) {
      if (!hidden) process.stdout.write(chunk, encoding);
      done();
    },
  });
  const reader = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    reader.question(question, (answer) => {
      reader.close();
      process.stdout.write("\n");
      resolve(answer);
    });
    hidden = true;
  });
}
