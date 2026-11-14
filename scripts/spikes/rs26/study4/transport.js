// RS-26 study 4: the three channels under comparison, one interface:
//   t.send(msg), t.on(handler), t.openAudience(url) (presenter, pm needs the handle), t.kind
// bc: BroadcastChannel; pm: window.postMessage with the opener / window.open handle;
// st: localStorage "storage" events (the only channel that also stores the message).
export const now = () => performance.timeOrigin + performance.now();

export function makeTransport(kind, role) {
  const handlers = new Set();
  const emit = (m) => handlers.forEach((h) => h(m));
  const origin = location.origin;
  if (kind === "bc") {
    const bc = new BroadcastChannel("rs26-story");
    bc.onmessage = (e) => emit(e.data);
    return {
      kind,
      send: (m) => bc.postMessage(m),
      on: (h) => handlers.add(h),
      openAudience: (url) => window.open(url, "rs26-audience"),
      close: () => bc.close(),
    };
  }
  if (kind === "st") {
    const own = role === "presenter" ? "rs26:p2a" : "rs26:a2p";
    const listen =
      role === "presenter" ? ["rs26:p2a", "rs26:a2p"] : ["rs26:p2a"];
    addEventListener("storage", (e) => {
      if (listen.includes(e.key) && e.newValue) emit(JSON.parse(e.newValue).m);
    });
    return {
      kind,
      send: (m) =>
        localStorage.setItem(own, JSON.stringify({ m, n: Math.random() })),
      on: (h) => handlers.add(h),
      openAudience: (url) => window.open(url, "rs26-audience"),
      close() {},
    };
  }
  // pm
  let win = null;
  addEventListener("message", (e) => {
    if (e.origin !== origin || !e.data?.type) return;
    if (role === "presenter" && e.data.type === "hello") win = e.source;
    emit(e.data);
  });
  if (role === "presenter")
    setInterval(() => {
      if (win && win.closed) {
        win = null;
        emit({ type: "gone" });
      }
    }, 250);
  return {
    kind,
    send: (m) =>
      role === "presenter"
        ? win?.postMessage(m, origin)
        : window.opener?.postMessage(m, origin),
    on: (h) => handlers.add(h),
    openAudience: (url) => (win = window.open(url, "rs26-audience")),
    close() {},
  };
}
