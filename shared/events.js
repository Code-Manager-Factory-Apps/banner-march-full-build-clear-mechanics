const listeners = new Map();

function send(type, data = {}) {
  const callbacks = listeners.get(type);
  if (!callbacks) return;
  for (const fn of [...callbacks]) fn(data);
}

function on(type, fn) {
  if (typeof fn !== 'function') throw new TypeError('Event listener must be a function');
  if (!listeners.has(type)) listeners.set(type, new Set());
  const callbacks = listeners.get(type);
  callbacks.add(fn);
  return () => {
    callbacks.delete(fn);
    if (callbacks.size === 0) listeners.delete(type);
  };
}

export { send, on };
