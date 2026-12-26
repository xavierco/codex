// Cola en memoria por clave (clínica:teléfono): lo de un mismo chat va de uno en uno; chats distintos, en paralelo.
export class KeyedQueue {
  private tails = new Map<string, Promise<unknown>>();
  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const result = (this.tails.get(key) ?? Promise.resolve()).then(task);
    const tail: Promise<void> = result.then(() => {}, () => {}).then(() => { if (this.tails.get(key) === tail) this.tails.delete(key); });
    this.tails.set(key, tail);
    return result;
  }
}
