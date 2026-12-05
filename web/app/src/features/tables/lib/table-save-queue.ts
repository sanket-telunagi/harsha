export class TableSaveQueue {
  private readonly tails = new Map<string, Promise<void>>();

  enqueue(tableId: string, save: () => Promise<void>): Promise<void> {
    const previous = this.tails.get(tableId) ?? Promise.resolve();
    const operation = previous.catch(() => undefined).then(save);
    const tail = operation.then(
      () => undefined,
      () => undefined,
    );
    this.tails.set(tableId, tail);
    void tail.then(() => {
      if (this.tails.get(tableId) === tail) this.tails.delete(tableId);
    });
    return operation;
  }
}
