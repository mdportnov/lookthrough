import { createStressHandler, type WorkerRequest } from "./stress-protocol.ts";

type Scope = {
  postMessage(message: unknown): void;
  addEventListener(type: "message", listener: (e: MessageEvent<WorkerRequest>) => void): void;
};

const scope = globalThis as unknown as Scope;
const handle = createStressHandler();
scope.addEventListener("message", (e) => {
  const response = handle(e.data);
  if (response) scope.postMessage(response);
});
