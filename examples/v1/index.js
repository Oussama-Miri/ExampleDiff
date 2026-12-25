const events = new Map();
export function schedule(title, date) {
  const id = crypto.randomUUID();
  events.set(id, { title, date });
  return id;
}
export function cancel(id) {
  events.delete(id);
}
