const events = new Map();
export function schedule(event) {
  const id = crypto.randomUUID();
  events.set(id, event);
  return id;
}
export function cancel(id) {
  events.delete(id);
}
