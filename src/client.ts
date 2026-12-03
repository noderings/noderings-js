import { type ClientOptions, Core, type RequestOptions, sleep } from "./core.js";
import { NotFoundError } from "./errors.js";
import type * as m from "./models.js";
import { Services } from "./services.js";

/** A wait helper gave up. `last` is the last state read. */
export class WaitTimeoutError<T = m.VirtualMachine> extends Error {
  override name = "WaitTimeoutError";
  constructor(
    message: string,
    readonly last?: T,
  ) {
    super(message);
  }
}

const FINAL_DOMAIN_ORDER_STATES = new Set<string>([
  "DOMAIN_ORDER_STATE_COMPLETED",
  "DOMAIN_ORDER_STATE_PARTIALLY_COMPLETED",
  "DOMAIN_ORDER_STATE_FAILED",
  "DOMAIN_ORDER_STATE_CANCELED",
  "DOMAIN_ORDER_STATE_EXPIRED",
]);

/** True when a domain order will not change any more (completed, partly completed, failed, canceled or expired). */
export function isFinalDomainOrder(order: m.DomainOrder): boolean {
  return FINAL_DOMAIN_ORDER_STATES.has(order.state ?? "");
}

/** Options of the wait helpers. */
export interface WaitOptions {
  /** Milliseconds between checks. Default 5 000. */
  interval?: number;
  /** Milliseconds for the whole wait. Default 900 000 (15 minutes). */
  timeout?: number;
  /** Abort the wait. */
  signal?: AbortSignal;
}

/**
 * A client for the NodeRings API.
 *
 * Every API area is a property (`virtualMachine`, `dnsZone`, `dnsRecord`, `firewall`,
 * `marketplace`, and so on). Each method calls one API operation; paged lists also have an
 * `...All` method, an async iterator over every result.
 *
 * ```ts
 * const client = new NodeRings(); // reads NODERINGS_TOKEN
 * for await (const vm of client.virtualMachine.listVirtualMachinesAll()) {
 *   console.log(vm.hostname, vm.operationStatus);
 * }
 * ```
 */
export class NodeRings extends Services {
  readonly #core: Core;

  constructor(options: ClientOptions = {}) {
    const core = new Core(options);
    super(core);
    this.#core = core;
  }

  /** The API endpoint. */
  get baseURL(): string {
    return this.#core.baseURL;
  }

  /** The organization requests are sent in, if set. */
  get organizationId(): string | undefined {
    return this.#core.organizationId;
  }

  /**
   * Call any API path, for operations the SDK does not cover yet, with the same authentication,
   * retries and errors. Returns the decoded JSON.
   */
  request<T = unknown>(method: string, path: string, req: { query?: object; body?: unknown } = {}, options?: RequestOptions): Promise<T> {
    return this.#core.request<T>(method, path, req, options);
  }

  /**
   * Poll a virtual machine until `until(vm)` is true and return it. Throws {@link WaitTimeoutError}
   * after `timeout`, and {@link NotFoundError} if the machine does not exist.
   */
  async waitForVirtualMachine(id: string, until: (vm: m.VirtualMachine) => boolean, options: WaitOptions = {}): Promise<m.VirtualMachine> {
    const interval = options.interval ?? 5_000;
    const deadline = Date.now() + (options.timeout ?? 900_000);
    for (;;) {
      const vm = await this.virtualMachine.getVirtualMachine(id, { signal: options.signal });
      if (until(vm)) return vm;
      if (Date.now() + interval > deadline) {
        throw new WaitTimeoutError(`waiting for virtual machine ${id}: timed out (last status ${vm.operationStatus ?? "unknown"})`, vm);
      }
      await sleep(interval, options.signal);
    }
  }

  /** Wait until the virtual machine is in one of `statuses`, for example `OperationStatus.STARTED`. */
  waitForVirtualMachineStatus(
    id: string,
    statuses: m.OperationStatus | m.OperationStatus[],
    options?: WaitOptions,
  ): Promise<m.VirtualMachine> {
    const want = new Set<string>(Array.isArray(statuses) ? statuses : [statuses]);
    return this.waitForVirtualMachine(id, (vm) => want.has(vm.operationStatus ?? ""), options);
  }

  /**
   * Poll a domain order until `until(order)` is true and return it. By default it waits until the
   * order is final: `COMPLETED`, `PARTIALLY_COMPLETED`, `FAILED`, `CANCELED` or `EXPIRED`. An order
   * in `IN_REVIEW` keeps waiting (the card is authorized and NodeRings reviews it by hand); pass
   * your own `until` to stop there. Throws {@link WaitTimeoutError} after `timeout`.
   */
  async waitForDomainOrder(
    id: string,
    until: (order: m.DomainOrder) => boolean = isFinalDomainOrder,
    options: WaitOptions = {},
  ): Promise<m.DomainOrder> {
    const interval = options.interval ?? 5_000;
    const deadline = Date.now() + (options.timeout ?? 900_000);
    for (;;) {
      const order = await this.domainOrder.getDomainOrder(id, { signal: options.signal });
      if (until(order)) return order;
      if (Date.now() + interval > deadline) {
        throw new WaitTimeoutError<m.DomainOrder>(
          `waiting for domain order ${id}: timed out (last state ${order.state ?? "unknown"})`,
          order,
        );
      }
      await sleep(interval, options.signal);
    }
  }

  /** Wait until the virtual machine is gone. */
  async waitForVirtualMachineDeleted(id: string, options?: WaitOptions): Promise<void> {
    try {
      await this.waitForVirtualMachine(id, (vm) => vm.operationStatus === "OPERATION_STATUS_DELETED", options);
    } catch (e) {
      if (e instanceof NotFoundError) return;
      throw e;
    }
  }
}
