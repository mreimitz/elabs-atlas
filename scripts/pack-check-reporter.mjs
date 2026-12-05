/**
 * A test reporter `atlas pack check` runs beside Node's spec reporter. When the time limit ends
 * a check file, Node reports only the file; this names each test of it that had started and
 * not finished, which is the test that hung. It writes only those lines.
 */
export default async function* packCheckReporter(source) {
  const running = new Map();
  const key = (data) => `${data.file}\u0000${data.nesting}\u0000${data.name}`;
  for await (const { type, data } of source) {
    if (type === "test:dequeue") running.set(key(data), data);
    else if (type === "test:pass" || type === "test:fail") {
      running.delete(key(data));
      if (
        type === "test:fail" &&
        data.details?.error?.failureType === "testTimeoutFailure"
      ) {
        for (const [k, test] of running) {
          if (test.file !== data.file) continue;
          running.delete(k);
          yield `still running when the limit ended the file: ${test.file}: test "${test.name}"\n`;
        }
      }
    }
  }
}
